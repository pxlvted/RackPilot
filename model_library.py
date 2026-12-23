"""Manage Hugging Face repository caches in the worker's selected cache only."""
import os, sys, json, re, hashlib, shutil
from pathlib import Path

ROOT = Path(os.environ['HF_HUB_CACHE']).resolve()
REPO = re.compile(r'[\w-][\w.-]*/[\w-][\w.-]*', re.ASCII)
SUPPORTED = {'llama','mistral','qwen2','qwen3'}

def valid(repo):
    return bool(REPO.fullmatch(repo)) and '..' not in repo and '--' not in repo and len(repo)<=160

def cached_name(repo):
    return valid(repo) or bool(re.fullmatch(r'[\w-][\w.-]*',repo) and '..' not in repo and '--' not in repo)

def regular_dir(p):
    return not p.is_symlink() and not getattr(p,'is_junction',lambda:False)() and p.is_dir()

def inspect(folder):
    repo=folder.name[8:].replace('--','/')
    if not cached_name(repo) or not regular_dir(folder) or folder.resolve().parent!=ROOT:
        return
    snapshots=folder/'snapshots'
    blobs=folder/'blobs'
    if not (regular_dir(snapshots) or regular_dir(blobs)):
        return
    size=0
    digest=hashlib.sha256(str(folder).encode())
    for base,dirs,files in os.walk(folder):
        dirs[:]=sorted(d for d in dirs if regular_dir(Path(base)/d))
        for name in sorted(files):
            p=Path(base)/name
            stat=p.lstat()
            if not p.is_symlink(): size+=stat.st_size
            digest.update(str((str(p),stat.st_size,stat.st_mtime_ns)).encode())
    result=dict(repo=repo,bytes=size,key=digest.hexdigest(),revisions=[],reason='Incomplete or unsupported cache')
    if not regular_dir(snapshots): return result
    def safe(p):
        return p.resolve().is_relative_to(folder) and p.is_file() and p.stat().st_size>0
    if not valid(repo): return result
    for snap in sorted(snapshots.iterdir(), key=lambda p:p.lstat().st_mtime,reverse=True):
        if not re.fullmatch('[a-f0-9]{40,64}',snap.name) or not regular_dir(snap): continue
        try:
            if not safe(snap/'config.json'): continue
            config=json.loads((snap/'config.json').read_text(encoding='utf8'))
            if config.get('model_type') not in SUPPORTED or config.get('quantization_config'):
                result['reason']='Unsupported architecture or quantization'
                continue
            index=snap/'model.safetensors.index.json'
            if not safe(snap/'model.safetensors'):
                if not safe(index): continue
                shards=set(json.loads(index.read_text(encoding='utf8'))['weight_map'].values())
                if not shards or not all(Path(x).name==x and safe(snap/x) for x in shards): continue
            if not any(safe(snap/x) for x in ('tokenizer.json','tokenizer.model','vocab.json','spiece.model')): continue
            result['revisions'].append(snap.name)
        except (ValueError,KeyError,AttributeError,TypeError,OSError,RuntimeError):
            continue
    return result

def download(repo,revision=None,progress=True):
    if not valid(repo): raise ValueError('Use a Hugging Face owner/model ID')
    import rack_bandwidth
    rack_bandwidth.install()
    from huggingface_hub import model_info,hf_hub_download
    info=model_info(repo,revision=revision,files_metadata=True)
    def fetch(name):
        return Path(hf_hub_download(repo,name,revision=info.sha,cache_dir=str(ROOT)))
    cfg=json.loads(fetch('config.json').read_text(encoding='utf8'))
    if cfg.get('model_type') not in SUPPORTED or cfg.get('quantization_config'):
        raise ValueError('Choose an unquantized Llama, Mistral, Qwen2 or Qwen3 model.')
    files={s.rfilename:s.size or 0 for s in info.siblings if re.fullmatch(r'[\w-][\w.-]*\.(json|model|txt|jinja|tiktoken)',s.rfilename)}
    sizes={s.rfilename:s.size or 0 for s in info.siblings}
    if 'model.safetensors' in sizes:
        weights=['model.safetensors']
    elif 'model.safetensors.index.json' in files:
        weights=sorted(set(json.loads(fetch('model.safetensors.index.json').read_text())['weight_map'].values()))
    else: raise ValueError('This repository has no supported safetensors weights.')
    for name in weights:
        if not re.fullmatch(r'[\w-][\w.-]*\.safetensors',name) or name not in sizes: raise ValueError('Invalid weight index')
        files[name]=sizes[name]
    done=0
    for i,(name,size) in enumerate(files.items()):
        if progress: print(json.dumps(dict(file=name,index=i+1,count=len(files),done=done,total=sum(files.values()))),flush=True)
        fetch(name)
        done+=size
    row=inspect(ROOT/('models--'+repo.replace('/','--')))
    if not row or info.sha not in row['revisions']: raise ValueError('Missing tokenizer or weights. Check the model repository.')

    return info.sha

VARIANTS = ('F16', 'Q4_K_M', 'Q8_0')

def export_path(run):
    if not re.fullmatch('[a-f0-9-]{36}', run):
        raise ValueError('Invalid export ID')
    parent = ROOT/'rackpilot-exports'
    parent.mkdir(mode=0o700, exist_ok=True)
    if not regular_dir(parent) or os.path.ismount(parent):
        raise ValueError('Unsafe export folder')
    return parent/run

def artifacts(folder):
    if not folder.exists():
        return {}
    if not regular_dir(folder) or os.path.ismount(folder):
        raise ValueError('Unsafe export')
    result = {}
    for variant in VARIANTS:
        path = folder/(variant+'.gguf')
        if path.is_symlink() or not path.is_file() or path.stat().st_size < 24:
            raise ValueError('Incomplete GGUF export')
        with path.open('rb') as f:
            if f.read(4) != b'GGUF':
                raise ValueError('Invalid GGUF output')
        result[variant] = path
    return result

def convert(snap, adapter, dest):
    import subprocess, tempfile
    base = Path(os.environ.get('RACK_LLAMA_CPP','/opt/llama.cpp'))
    converter = base/'convert_hf_to_gguf.py'
    quantize = shutil.which('llama-quantize') or str(base/'build'/'bin'/('llama-quantize.exe' if os.name=='nt' else 'llama-quantize'))
    if not converter.is_file() or not Path(quantize).is_file():
        raise ValueError('Install llama.cpp converter and llama-quantize on model storage. Check RACK_LLAMA_CPP.')
    import torch
    from safetensors.torch import load
    from transformers import AutoModelForCausalLM, AutoTokenizer
    opts = dict(local_files_only=True, trust_remote_code=False)
    with tempfile.TemporaryDirectory(dir=dest.parent) as tmp, torch.no_grad():
        merged = Path(tmp)/'merged'
        out = Path(tmp)/'output'
        out.mkdir()
        model = AutoModelForCausalLM.from_pretrained(snap, use_safetensors=True, dtype=torch.float16, **opts)
        weights = load(bytes(adapter))
        for i, layer in enumerate(model.model.layers):
            for name in ('q_proj','v_proj'):
                key = f'base_model.model.model.layers.{i}.self_attn.{name}.lora_'
                a, b = weights.pop(key+'A.weight'), weights.pop(key+'B.weight')
                target = getattr(layer.self_attn,name).weight
                if a.shape != (8,target.shape[1]) or b.shape != (target.shape[0],8):
                    raise ValueError('Invalid adapter dimensions')
                # Match hf_worker.Adapter.forward (alpha 16, rank 8).
                target.copy_(target.float().addmm(b.float(),a.float(),alpha=2))
        if weights:
            raise ValueError('Unexpected adapter layers')
        model.save_pretrained(merged)
        AutoTokenizer.from_pretrained(snap, **opts).save_pretrained(merged)
        del model, layer, target
        full = out/'F16.gguf'
        def invoke(args, stage):
            result = subprocess.run(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if result.returncode:
                raise ValueError(stage+' failed. Check llama.cpp dependencies, model compatibility and disk space.')
        invoke([sys.executable,converter,merged,'--outfile',full,'--outtype','f16'],'F16 conversion')
        for variant in VARIANTS[1:]:
            invoke([quantize,full,out/(variant+'.gguf'),variant],variant)
        artifacts(out)
        out.rename(dest)

def serve():
    # Only files in the selected, validated snapshot may cross the SSH channel.
    files={}
    adapter=bytearray()
    for line in sys.stdin:
        m=json.loads(line)
        if m['op']=='resolve':
            repo=m['repo']
            revision=m.get('revision')
            if not valid(repo) or (revision and not re.fullmatch('[a-f0-9]{40,64}',revision)):
                raise ValueError('Invalid model or revision')
            folder=ROOT/('models--'+repo.replace('/','--'))
            row=inspect(folder)
            revisions=row['revisions'] if row else []
            if revision not in revisions:
                if not revision and revisions:
                    revision=revisions[0]
                else:
                    if folder.is_symlink(): raise ValueError('Invalid repository folder')
                    revision=download(repo,revision,False)
            snap=folder/'snapshots'/revision
            files={}
            for p in snap.iterdir():
                if not re.fullmatch(r'[\w-][\w.-]*\.(json|model|txt|jinja|tiktoken|safetensors)',p.name): continue
                real=p.resolve()
                if real.parent not in (snap,folder/'blobs') or not real.is_file():
                    raise ValueError('Unsafe model file')
                files[p.name]=real
            result=dict(revision=revision,files={k:p.stat().st_size for k,p in files.items()})
        elif m['op']=='adapter':
            import base64
            adapter.extend(base64.b64decode(m['data'],validate=True))
            result={}
        elif m['op']=='convert':
            convert(snap,adapter,export_path(m['id']))
            result=dict(ready=True)
        elif m['op']=='artifact':
            files=artifacts(export_path(m['id']))
            result=dict(ready=bool(files))
            if m.get('variant') in files:
                result['size']=files[m['variant']].stat().st_size
        elif m['op']=='read':
            import base64
            with files[m['name']].open('rb') as f:
                f.seek(m['offset'])
                result=dict(data=base64.b64encode(f.read(4*1024*1024)).decode())
        else: raise ValueError('Invalid transfer')
        print(json.dumps(result),flush=True)

def main():
    op=sys.argv[1]
    if op=='serve': serve()
    elif op=='describe':
        repo,rev,mode=sys.argv[2:5]
        if not valid(repo) or not re.fullmatch('main|[a-f0-9]{40,64}|fixture',rev):
            raise ValueError('Invalid model or revision')
        if repo=='rackpilot/tiny-test' and os.getenv('RACK_TEST_MODEL'):
            path=Path(os.environ['RACK_TEST_MODEL'])/'config.json'
        else:
            from huggingface_hub import hf_hub_download
            path=Path(hf_hub_download(repo,'config.json',revision=rev,cache_dir=str(ROOT),local_files_only=mode=='local'))
            if not path.resolve().is_relative_to(ROOT):
                raise ValueError('Invalid config location')
        if path.stat().st_size>2**20:
            raise ValueError('Model config too large')
        cfg=json.loads(path.read_text(encoding='utf8'))
        if cfg.get('model_type') not in SUPPORTED or cfg.get('quantization_config'):
            raise ValueError('Choose a supported unquantized model')
        heads=cfg['num_attention_heads']
        hidden=cfg['hidden_size']
        dims=dict(layers=cfg['num_hidden_layers'],context=cfg['max_position_embeddings'],hidden=hidden,
                  heads=heads,kv=cfg.get('num_key_value_heads') or heads,dim=cfg.get('head_dim') or hidden//heads,
                  vocab=cfg['vocab_size'],width=cfg['intermediate_size'])
        if not all(type(v)==int and v>0 for v in dims.values()):
            raise ValueError('Invalid model dimensions')
        print(json.dumps(dict(**dims,tied=bool(cfg.get('tie_word_embeddings')))))
    elif op=='list':
        rows=[inspect(p) for p in ROOT.glob('models--*')]
        print(json.dumps([r for r in rows if r]))
    elif op=='download': download(sys.argv[2])
    elif op=='delete':
        repo,key=sys.argv[2:4]
        if not cached_name(repo): raise ValueError('Invalid repository')
        folder=ROOT/('models--'+repo.replace('/','--'))
        row=inspect(folder)
        if not row or row['key']!=key: raise ValueError('Cache changed. Refresh before deleting.')
        allowed={'refs','snapshots','blobs','.no_exist'}
        if any(p.name not in allowed or not regular_dir(p) or os.path.ismount(p) for p in folder.iterdir()):
            raise ValueError('Unexpected files in this cache. Inspect the folder before deleting.')
        shutil.rmtree(folder)
        print('{}')
    else: raise ValueError('Unknown model action')

if __name__=='__main__':
    try: main()
    except Exception as exc:
        message=str(exc) if type(exc)==ValueError else 'Check Hub access, disk space, permissions and Python dependencies ('+type(exc).__name__+').'
        print(json.dumps(dict(error=message[:240])),flush=True)
        sys.exit(1)
