"""Rackpilot byte language model. Run with a checkpoint and a prompt to generate text."""
import base64, json, sys, io
import torch
from torch import nn

torch.set_num_threads(1)
class LanguageModel(nn.Module):
    def __init__(self):
        super().__init__()
        self.embedding = nn.Embedding(256, 32)
        self.rnn = nn.GRU(32, 48, batch_first=True)
        self.output = nn.Linear(48, 256)

    def forward(self, x):
        return self.output(self.rnn(self.embedding(x))[0])

def pack(tensor):
    t = tensor.detach().cpu().contiguous()
    try:
        raw = t.numpy().tobytes()
    except RuntimeError:
        # Standalone GRU installations may have PyTorch without NumPy.
        raw = bytes(t.view(torch.uint8).flatten().tolist())
    return base64.b64encode(raw).decode()

def unpack(value, device):
    return torch.frombuffer(bytearray(base64.b64decode(value)), dtype=torch.float32).to(device)

def worker():
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    scratch = False
    opt = None
    for line in sys.stdin:
        msg = json.loads(line)
        if msg['op'] == 'host':
            settings = msg.get('settings', {})
            if settings.get('device') == 'cpu':
                device = 'cpu'
            if 'threads' in settings:
                torch.set_num_threads(settings['threads'])
            raw = bytearray(base64.b64decode(msg['checkpoint']))
            scratch = msg['format'] == 'gguf'
            if scratch:
                from scratch import load_export, CONTEXT
                model = load_export(raw)
            else:
                model = LanguageModel()
                model.load_state_dict(torch.load(io.BytesIO(raw), map_location='cpu', weights_only=True))
            model.to(device).eval()
            result = {'device': device, 'loadSettings': True}
        elif msg['op'] == 'prompt':
            data = '\n'.join(m['content'] for m in msg['messages']).encode()
            result = {'ids': list(data[-(CONTEXT if scratch else 48):])}
        elif msg['op'] == 'infer':
            history = ([] if msg['reset'] else history) + msg['ids']
            history = history[-(CONTEXT if scratch else 48):]
            with torch.inference_mode():
                x = torch.tensor([history], device=device)
                if scratch:
                    from scratch import token_ids
                    logits = model(token_ids(x))[0, -1]
                    scores = logits[3:259].clone()
                    scores[32] = logits[259]
                else:
                    scores = model(x)[0, -1]
                temp = msg['temperature']
                token = torch.multinomial((scores / temp).softmax(0), 1) if temp else scores.argmax()
                result = {'token': token.item()}
        elif msg['op'] == 'detokenize':
            result = {'text': bytes(msg['ids']).decode(errors='replace'), 'done': False}
        elif msg['op'] == 'init':
            scratch = msg.get('scratch') == 'q4'
            if scratch:
                from scratch import ScratchModel, token_ids, gguf
                model = ScratchModel().to(device)
            else:
                model = LanguageModel().to(device)
            params = list(model.parameters())
            result = {'scratch': scratch, 'device': torch.cuda.get_device_name() if device == 'cuda' else 'CPU'}
            if msg['leader']:
                opt = torch.optim.AdamW(params, lr=0.001 if scratch else 0.005)
                if msg.get('resume'):
                    saved=msg['resume']
                    nn.utils.vector_to_parameters(unpack(saved['weights'],device),params)
                    for p, state in zip(params,saved['moments']):
                        opt.state[p]={'step':torch.tensor(float(state['step'])),
                                      'exp_avg':unpack(state['m'],device).view_as(p),
                                      'exp_avg_sq':unpack(state['v'],device).view_as(p)}
                result['weights'] = pack(nn.utils.parameters_to_vector(params))
        elif msg['op'] == 'batch':
            nn.utils.vector_to_parameters(unpack(msg['weights'], device), params)
            model.zero_grad(set_to_none=True)
            data = torch.tensor(msg['data'], dtype=torch.long, device=device)
            if scratch:
                data = token_ids(data)
            logits = model(data[:, :-1])
            loss = nn.functional.cross_entropy(logits.flatten(0, 1), data[:, 1:].reshape(-1))
            loss.backward()
            result = {'loss': loss.item(), 'gradient': pack(torch.cat([p.grad.flatten() for p in params]))}
        elif msg['op'] == 'update':
            grad = unpack(msg['gradient'], device)
            for p, g in zip(params, grad.split([p.numel() for p in params])):
                p.grad = g.view_as(p)
            nn.utils.clip_grad_norm_(params, 1.0, error_if_nonfinite=True)
            opt.step()
            result = {'weights': pack(nn.utils.parameters_to_vector(params)),
                      'moments':[dict(step=int(opt.state[p]['step'].item()),
                                      m=pack(opt.state[p]['exp_avg'].flatten()),
                                      v=pack(opt.state[p]['exp_avg_sq'].flatten())) for p in params]}
        elif msg['op'] == 'save' and scratch:
            result = {'checkpoint': base64.b64encode(gguf(model)).decode()}
        elif msg['op'] == 'save':
            buf = io.BytesIO()
            torch.save(model.cpu().state_dict(), buf)
            result = {'checkpoint': base64.b64encode(buf.getvalue()).decode()}
        else:
            raise ValueError('Unknown operation')
        print(json.dumps(result, allow_nan=False), flush=True)

if __name__ == '__main__':
    if sys.argv[1] == '--worker':
        worker()
    else:
        model = LanguageModel()
        model.load_state_dict(torch.load(sys.argv[1], map_location='cpu', weights_only=True))
        model.eval()
        data = list((sys.argv[2] if len(sys.argv)>2 else ' ').encode() or b' ')
        with torch.no_grad():
            for _ in range(200):
                logits = model(torch.tensor([data[-48:]]))[0, -1]
                data.append(torch.multinomial((logits / 0.8).softmax(0), 1).item())
        print(bytes(data).decode(errors='replace'))
