"""Small causal Llama model and self-contained GGUF v3 Q4_0 export."""
import struct
import torch
from torch import nn
from torch.nn import functional as F

WIDTH, HEADS, DEPTH, FF, CONTEXT = 128, 4, 2, 256, 512
HEAD = WIDTH // HEADS
EPS = 1e-5
# SentencePiece byte fallback, with an explicit whitespace marker.
TOKENS = ['<unk>', '<s>', '</s>'] + [f'<0x{i:02X}>' for i in range(256)] + ['\u2581']


def token_ids(data):
    return torch.where(data == 32, 259, data + 3)


class Block(nn.Module):
    def __init__(self):
        super().__init__()
        self.attn_norm = nn.RMSNorm(WIDTH, eps=EPS)
        self.ffn_norm = nn.RMSNorm(WIDTH, eps=EPS)
        for name in ('attn_q', 'attn_k', 'attn_v', 'attn_output'):
            setattr(self, name, nn.Linear(WIDTH, WIDTH, bias=False))
        self.ffn_up = nn.Linear(WIDTH, FF, bias=False)
        self.ffn_gate = nn.Linear(WIDTH, FF, bias=False)
        self.ffn_down = nn.Linear(FF, WIDTH, bias=False)

    def forward(self, x, cos, sin):
        b, n, _ = x.shape
        h = self.attn_norm(x)

        def heads(proj):
            return proj(h).view(b, n, HEADS, HEAD).transpose(1, 2)

        def rotate(t):
            # llama.cpp uses interleaved real and imaginary components.
            a, b = t[..., ::2], t[..., 1::2]
            return torch.stack((a*cos-b*sin, a*sin+b*cos), dim=-1).flatten(-2)

        y = F.scaled_dot_product_attention(rotate(heads(self.attn_q)), rotate(heads(self.attn_k)),
                                           heads(self.attn_v), is_causal=True)
        x = x + self.attn_output(y.transpose(1, 2).reshape(b, n, WIDTH))
        h = self.ffn_norm(x)
        return x + self.ffn_down(F.silu(self.ffn_gate(h)) * self.ffn_up(h))


class ScratchModel(nn.Module):
    def __init__(self):
        super().__init__()
        self.token_embd = nn.Embedding(len(TOKENS), WIDTH)
        self.blk = nn.ModuleList(Block() for _ in range(DEPTH))
        self.output_norm = nn.RMSNorm(WIDTH, eps=EPS)
        self.output = nn.Linear(WIDTH, len(TOKENS), bias=False)
        theta = torch.outer(torch.arange(CONTEXT), 10000 ** (-torch.arange(0, HEAD, 2).float()/HEAD))
        self.register_buffer('cos', theta.cos(), persistent=False)
        self.register_buffer('sin', theta.sin(), persistent=False)

    def forward(self, x):
        h = self.token_embd(x)
        for layer in self.blk:
            h = layer(h, self.cos[:x.size(1)], self.sin[:x.size(1)])
        return self.output(self.output_norm(h))


def q4(t):
    # ggml block_q4_0: half scale followed by 16 pairs of signed, biased nibbles.
    blocks = t.reshape(-1, 32)
    scale = blocks.gather(1, blocks.abs().argmax(1, keepdim=True)) / -8
    codes = (blocks / torch.where(scale == 0, 1., scale) + 8.5).clamp(0, 15).byte()
    packed = codes[:, :16] | (codes[:, 16:] << 4)
    return torch.cat((scale.half().view(torch.uint8), packed), 1).numpy().tobytes()


def gguf(model, layout=None):
    def pack(fmt, *values):
        return struct.pack('<' + fmt, *values)

    def string(s):
        raw = s.encode()
        return pack('Q', len(raw)) + raw

    meta = []

    def field(key, kind, data):
        meta.append(string(key) + pack('I', kind) + data)

    for key, value in [('general.architecture', 'llama'), ('general.name', 'Rackpilot Scratch'),
                       ('tokenizer.ggml.model', 'llama')]:
        field(key, 8, string(value))
    for key, value in {'general.file_type': 2, 'general.quantization_version': 2,
                       'llama.context_length': CONTEXT, 'llama.embedding_length': WIDTH,
                       'llama.block_count': DEPTH, 'llama.feed_forward_length': FF,
                       'llama.attention.head_count': HEADS, 'llama.attention.head_count_kv': HEADS,
                       'llama.rope.dimension_count': HEAD, 'tokenizer.ggml.bos_token_id': 1,
                       'tokenizer.ggml.eos_token_id': 2, 'tokenizer.ggml.unknown_token_id': 0}.items():
        field(key, 4, pack('I', value))
    field('llama.attention.layer_norm_rms_epsilon', 6, pack('f', EPS))
    for key in ('add_bos_token', 'add_eos_token', 'add_space_prefix'):
        field('tokenizer.ggml.' + key, 7, b'\0')
    field('tokenizer.ggml.tokens', 9, pack('IQ', 8, len(TOKENS)) + b''.join(map(string, TOKENS)))
    field('tokenizer.ggml.scores', 9, pack('IQ', 6, len(TOKENS)) + bytes(4*len(TOKENS)))
    types = [2, 3, 3] + [6]*256 + [1]
    field('tokenizer.ggml.token_type', 9, pack('IQ', 5, len(types)) + pack('i'*len(types), *types))
    info, data = [], bytearray()
    for name, param in model.named_parameters():
        t = param.detach().cpu().contiguous()
        if not torch.isfinite(t).all():
            raise ValueError('Non-finite model weights')
        kind = 2 if t.ndim == 2 else 0
        if layout is not None:
            layout.append((param, len(data), kind))
        info.append(string(name) + pack('I', t.ndim) + pack('Q'*t.ndim, *reversed(t.shape))
                    + pack('IQ', kind, len(data)))
        data.extend(q4(t) if kind else t.numpy().tobytes())
        data.extend(bytes(-len(data) % 32))
    header = b'GGUF' + pack('IQQ', 3, len(info), len(meta)) + b''.join(meta + info)
    header += bytes(-len(header) % 32)
    if layout is not None:
        return header, len(data)
    return header + data


@torch.no_grad()
def load_export(raw):
    """Accept only the exact tensor layout and tokenizer written above."""
    model = ScratchModel()
    layout = []
    header, size = gguf(model, layout)
    start = len(header)
    if len(raw) != start + size or raw[:start] != header:
        raise ValueError('Unsupported Rackpilot scratch export')
    for param, offset, kind in layout:
        if kind == 2:
            blocks = torch.frombuffer(raw, dtype=torch.uint8, offset=start+offset,
                                      count=param.numel() // 32 * 18).view(-1, 18)
            scales = blocks[:, :2].contiguous().view(torch.float16).float()
            packed = blocks[:, 2:]
            values = (torch.cat((packed & 15, packed >> 4), 1).float() - 8) * scales
        else:
            values = torch.frombuffer(raw, dtype=torch.float32, offset=start+offset, count=param.numel())
        param.copy_(values.view_as(param))
    return model
