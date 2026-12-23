"""Single stage of a sequential model-parallel LoRA run over the paired SSH channel."""
import sys, os, json, base64, random, math
# This text-only worker does not need optional audio or vision extensions.
sys.modules['torchaudio'] = sys.modules['torchvision'] = None
import rack_bandwidth
rack_bandwidth.install()
import torch
from torch import nn
from transformers import AutoConfig, AutoTokenizer, AutoModelForCausalLM
from huggingface_hub import model_info

torch.set_num_threads(2)
class Adapter(nn.Module):
    def __init__(self, base):
        super().__init__()
        self.base = base
        self.A = nn.Linear(base.in_features, 8, bias=False, device=base.weight.device)
        self.B = nn.Linear(8, base.out_features, bias=False, device=base.weight.device)
        nn.init.zeros_(self.B.weight)

    def forward(self, x):
        return self.base(x) + self.B(self.A(x.float())).to(x.dtype) * 2

def encode(t):
    return base64.b64encode(t.detach().float().cpu().contiguous().numpy().tobytes()).decode()

def decode(s, like):
    return torch.frombuffer(bytearray(base64.b64decode(s)),dtype=torch.float32).reshape_as(like).to(like)

class Stage:
    def init(self, m):
        self.count = m['count']
        settings = m.get('settings', {}) if m.get('chat') else {}
        if 'threads' in settings:
            torch.set_num_threads(settings['threads'])
        cpu_only = settings.get('device') == 'cpu'
        self.device = 'cuda' if not cpu_only and torch.cuda.is_available() else 'cpu'
        if self.device == 'cpu' and not cpu_only and not m['allowCPU']:
            raise ValueError('CUDA unavailable. Install CUDA PyTorch or enable CPU fallback.')
        self.dtype = torch.float32 if self.device=='cpu' else (torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16)
        precision = settings.get('precision', 'auto')
        if self.device == 'cuda' and precision != 'auto':
            if precision == 'bfloat16' and not torch.cuda.is_bf16_supported():
                raise ValueError('This GPU does not support BF16. Choose automatic precision.')
            self.dtype = {'float32':torch.float32,'float16':torch.float16,'bfloat16':torch.bfloat16}[precision]
        self.attention = settings.get('attention', 'eager')
        repo = m['repo']
        fixture = os.environ.get('RACK_TEST_MODEL') if repo=='rackpilot/tiny-test' else None
        revision = m.get('revision') or ('fixture' if fixture else model_info(repo).sha)
        if not fixture and os.path.isdir(repo):
            raise ValueError('Repository ID conflicts with a local directory')
        self.repo,self.revision=repo,revision
        self.source = getattr(self,'restored_source',None) or fixture or repo
        self.opts = dict(trust_remote_code=False, revision=revision, local_files_only=bool(m.get('localOnly')))
        config = AutoConfig.from_pretrained(self.source, **self.opts)
        if config.model_type not in ('llama','mistral','qwen2','qwen3') or getattr(config,'quantization_config',None):
            raise ValueError('Expected unquantized Llama, Mistral, Qwen2 or Qwen3 causal LM safetensors')
        n = config.num_hidden_layers
        if n < self.count:
            raise ValueError('Fewer decoder layers than workers')
        self.hidden = config.hidden_size
        self.chat = m.get('chat', False)
        self.sft = m.get('chatTraining', False)
        self.window = min(512, config.max_position_embeddings) if self.sft else 64
        if self.sft and self.count>1:
            # Leave room for JSON and targets under the 16 MB channel limit.
            self.window=min(self.window, 15_000_000*3//(16*self.hidden))
        self.adapter = m.get('adapter', False)
        self.batch = settings.get('batch',32)
        self.limit = min(settings.get('context',4096), config.max_position_embeddings)
        return dict(revision=revision,device=torch.cuda.get_device_name() if self.device=='cuda' else 'CPU',
                    loadSettings=True,contextLimit=self.limit,maxBatch=max(1,15_000_000*3//(16*self.hidden)),
                    numLayers=n,architecture=config.model_type,placement=1,chatTraining=True)

    def prepare(self):
        self.model = AutoModelForCausalLM.from_pretrained(self.source, **self.opts, use_safetensors=True,
                    dtype=self.dtype, device_map={'':'cpu'}, attn_implementation=self.attention)
        self.model.requires_grad_(False)
        return {'ready':True}

    def memory(self):
        core = self.model.model
        cfg = core.config
        def size(module):
            return sum(t.numel()*t.element_size() for t in module.parameters())
        # Budget the largest decoder block so any contiguous range will fit the estimate.
        weights = max(size(layer) for layer in core.layers)
        adapter_params = max(sum(8*(p.in_features+p.out_features)
                              for p in (layer.self_attn.q_proj,layer.self_attn.v_proj))
                             for layer in core.layers)
        head_dim = getattr(cfg,'head_dim',None) or self.hidden//cfg.num_attention_heads
        kv = cfg.num_key_value_heads * head_dim
        width = self.model.dtype.itemsize
        if self.chat:
            runtime = 2*self.limit*kv*width + (4*adapter_params if self.adapter else 0)
            logits = cfg.vocab_size*8
            # Eager attention materializes scores and FP32 softmax for one batch.
            workspace = min(self.limit, self.batch)*self.limit*cfg.num_attention_heads*12
        else:
            # FP32 LoRA weights, gradients, Adam moments and optimizer workspace.
            runtime = 24*adapter_params + self.window*4*(12*self.hidden+5*cfg.intermediate_size)
            runtime += self.window**2*cfg.num_attention_heads*8
            logits = self.window*cfg.vocab_size*12
        free = torch.cuda.mem_get_info()[0] if self.device=='cuda' else None
        return dict(free=free,workspace=workspace if self.chat else 0,layerBytes=weights+runtime,firstBytes=size(core.embed_tokens),
                    lastBytes=size(core.norm)+size(self.model.lm_head)+logits)

    def load(self,m):
        self.rank=m['rank']
        self.last=self.rank==self.count-1
        self.start,self.end=m['layers']
        model=self.model
        del self.model
        if not 0 <= self.start < self.end <= len(model.model.layers):
            raise ValueError('Invalid layer range')
        if self.rank==0:
            tok=AutoTokenizer.from_pretrained(self.source, **self.opts)
            self.tok = tok
            if self.sft:
                self.examples=list(self.conversations(m['text'],model.generation_config.eos_token_id))
                self.epoch=None
            elif not self.chat:
                self.tokens=tok.encode(m.get('text',''),add_special_tokens=False)
                if len(self.tokens)<3:
                    raise ValueError('Supply at least three tokens of training text')
        if self.device=='cuda' and torch.cuda.mem_get_info()[0] < m['required']:
            raise ValueError('Free VRAM dropped during placement. Free GPU memory and retry.')
        ends = model.generation_config.eos_token_id
        self.ends = set(ends if isinstance(ends,list) else [ends])
        core = model.model
        core.layers = core.layers[self.start:self.end]
        if getattr(core.config,'layer_types',None):
            core.config.layer_types = core.config.layer_types[self.start:self.end]
        if self.rank:
            core.embed_tokens = None
        if not self.last:
            core.norm = nn.Identity()
        self.head = model.lm_head if self.last else None
        del model
        self.core=core.to(self.device).train()
        if self.last:
            self.head.to(self.device)
        if self.chat:
            core.eval()
            core.config.num_hidden_layers=len(core.layers)
            for i,layer in enumerate(core.layers):
                layer.self_attn.layer_idx=i
            if not self.adapter:
                return {'ready':True}
        self.adapters={}
        for index,layer in enumerate(core.layers,self.start):
            for name in ('q_proj','v_proj'):
                adapted=Adapter(getattr(layer.self_attn,name))
                setattr(layer.self_attn,name,adapted)
                key=f'base_model.model.model.layers.{index}.self_attn.{name}.lora_'
                self.adapters[key+'A.weight']=adapted.A.weight
                self.adapters[key+'B.weight']=adapted.B.weight
        if not self.chat:
            self.opt=torch.optim.AdamW(self.adapters.values(),lr=0.0002)
        return {'ready':True}

    @torch.no_grad()
    def restore(self,m):
        keys=[k for k in self.adapters if f".layers.{m['layer']}." in k]
        if len(keys)!=4:
            raise ValueError('Invalid adapter layer')
        for k in keys:
            p=self.adapters[k]
            p.copy_(decode(m['weights'][k],p))
        return {}

    def conversations(self, text, ends):
        end=self.tok.eos_token_id
        if end is None:
            end=ends[0] if isinstance(ends,list) and ends else ends
        if not isinstance(end,int):
            raise ValueError('Chat training requires an end token')
        for number,line in enumerate(text.split('\n'),1):
            turns=json.loads(line)
            for i,turn in enumerate(turns):
                if turn['role']!='assistant':
                    continue
                prefix=self.prompt_ids(turns[:i])
                answer=self.tok.encode(turn['content'],add_special_tokens=False)
                if not prefix or not answer:
                    raise ValueError(f'Empty prompt or reply in conversation {number}')
                if answer[-1]!=end:
                    answer.append(end)
                if len(prefix)+len(answer)-1>self.window:
                    raise ValueError(f'Shorten conversation {number} to {self.window} tokens including chat formatting')
                yield prefix+answer,len(prefix)

    def example(self,sample):
        job,step=sample.rsplit('-',1)
        epoch,index=divmod(int(step),len(self.examples))
        if self.epoch!=(job,epoch):
            self.order=list(range(len(self.examples)))
            random.Random(f'{job}-{epoch}').shuffle(self.order)
            self.epoch=(job,epoch)
        return self.examples[self.order[index]]

    def prompt_ids(self,turns):
        if self.tok.chat_template:
            text=self.tok.apply_chat_template(turns, tokenize=False, add_generation_prompt=True,
                                               enable_thinking=False)
            ids=self.tok.encode(text,add_special_tokens=False)
        else:
            text=''.join(t['role'].capitalize()+': '+t['content']+'\n' for t in turns)
            ids=self.tok.encode(text+'Assistant:')
        return ids

    def prompt(self,m):
        ids=self.prompt_ids(m['messages'])
        if not ids or len(ids)+m['maxTokens']>self.limit:
            return {'problem':f'Context limit is {self.limit} tokens. Shorten your message or start a new chat.'}
        return {'ids':ids}

    @torch.inference_mode()
    def infer(self,m):
        if m['reset']:
            self.cache=None
        if self.rank:
            shape=torch.empty((1,m['length'],self.hidden),device=self.device,dtype=self.dtype)
            x=decode(m['activation'],shape)
        else:
            x=self.core.embed_tokens(torch.tensor([m['ids']],device=self.device))
        out=self.core(inputs_embeds=x,past_key_values=self.cache,use_cache=True,return_dict=True)
        self.cache=out.past_key_values
        if not self.last:
            return {'activation':encode(out.last_hidden_state)}
        logits=self.head(out.last_hidden_state[:,-1,:]).float()
        if m['temperature']>0:
            values,indices=logits.topk(min(40,logits.size(-1)))
            token=indices.gather(1,torch.multinomial((values/m['temperature']).softmax(-1),1)).item()
        else:
            token=logits.argmax().item()
        return {'token':token,'done':token in self.ends}

    def detokenize(self,m):
        return {'text':self.tok.decode(m['ids'],skip_special_tokens=True),
                'done':m['ids'][-1]==self.tok.eos_token_id}

    def forward(self,m):
        self.opt.zero_grad(set_to_none=True)
        if not self.rank:
            if self.sft:
                ids,start=self.example(m['sample'])
            else:
                length=min(65,len(self.tokens))
                offset=random.Random(m['sample']).randint(0,len(self.tokens)-length)
                ids=self.tokens[offset:offset+length]
            x=self.core.embed_tokens(torch.tensor([ids[:-1]],device=self.device))
            # Downstream stages only use ids for sequence length and shifted targets.
            if self.sft:
                ids=[-100]*start+ids[start:]
        else:
            ids=m['ids']
            shape=torch.empty((1,len(ids)-1,self.hidden),device=self.device,dtype=self.dtype)
            x=decode(m['activation'],shape).requires_grad_()
        self.x=x
        self.y=self.core(inputs_embeds=x,use_cache=False,return_dict=True).last_hidden_state
        if not self.last:
            return {'activation':encode(self.y),'ids':ids}
        logits=self.head(self.y).float()
        loss=nn.functional.cross_entropy(logits[0],torch.tensor(ids[1:],device=self.device))
        if not math.isfinite(loss.item()):
            raise ValueError('Non-finite loss')
        loss.backward()
        return {'loss':loss.item(),'gradient':encode(x.grad) if self.rank else None}

    def backward(self,m):
        self.y.backward(decode(m['gradient'],self.y))
        return {'gradient':encode(self.x.grad)} if self.rank else {}

    def step(self):
        nn.utils.clip_grad_norm_(self.adapters.values(),1,error_if_nonfinite=True)
        self.opt.step()
        self.x=self.y=None
        return {}

    def export(self,m):
        return {key:{'shape':list(t.shape),'data':encode(t)} for key,t in self.adapters.items()
                if f".layers.{m['layer']}." in key}

    @torch.no_grad()
    def recovery(self,m):
        result={}
        for name,p in self.adapters.items():
            if f".layers.{m['layer']}." not in name:
                continue
            state=self.opt.state[p]
            if 'snapshot' in m:
                item=m['snapshot'][name]
                p.copy_(decode(item['weight'],p))
                state['step']=torch.tensor(float(item['step']))
                for key in ('exp_avg','exp_avg_sq'):
                    state[key]=decode(item[key],p)
            else:
                result[name]=dict(weight=encode(p),step=int(state['step'].item()),
                                  exp_avg=encode(state['exp_avg']),exp_avg_sq=encode(state['exp_avg_sq']))
        return result

if __name__=='__main__':
    s=Stage()
    for line in sys.stdin:
        try:
            m=json.loads(line)
            op=m['op']
            if op=='snapshot':
                from snapshot import snapshot
                result=snapshot(s,m)
            elif op in ('step','prepare','memory'):
                result=getattr(s,op)()
            elif op in ('init','load','forward','backward','export','infer','prompt','detokenize','restore','recovery'):
                result=getattr(s,op)(m)
            else:
                raise ValueError('Unknown operation')
            print(json.dumps(result),flush=True)
        except Exception as e:
            print(json.dumps({'error':str(e)[:1000]}),flush=True)
            break
