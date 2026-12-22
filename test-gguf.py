"""Offline merge check. The external llama.cpp binaries are simulated."""
import os, sys, tempfile, json
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace

sys.modules['torchvision'] = sys.modules['torchaudio'] = None
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp)
    os.environ['HF_HUB_CACHE'] = tmp
    os.environ['RACK_LLAMA_CPP'] = tmp
    import model_library as library
    from transformers import AutoModelForCausalLM
    from safetensors.torch import save
    import torch, runpy
    base = root/'fixture'
    sys.argv = ['tiny_fixture.py',str(base)]
    runpy.run_path('tiny_fixture.py')
    before = AutoModelForCausalLM.from_pretrained(base,local_files_only=True)
    weights = {}
    for i,layer in enumerate(before.model.layers):
        for name in ('q_proj','v_proj'):
            prefix = f'base_model.model.model.layers.{i}.self_attn.{name}.lora_'
            weights[prefix+'A.weight'] = torch.ones(8,16)
            weights[prefix+'B.weight'] = torch.ones(16,8)/16
    converter = root/'convert_hf_to_gguf.py'
    converter.touch()
    quantizer = root/'build'/'bin'/('llama-quantize.exe' if os.name=='nt' else 'llama-quantize')
    quantizer.parent.mkdir(parents=True)
    quantizer.touch()
    def invoke(args, **kwargs):
        if args[1] == converter:
            merged = AutoModelForCausalLM.from_pretrained(args[2],local_files_only=True)
            for a,b in zip(before.model.layers,merged.model.layers):
                for name in ('q_proj','v_proj'):
                    expected = (getattr(a.self_attn,name).weight.half().float()+1).half()
                    assert torch.equal(expected,getattr(b.self_attn,name).weight.half())
            path = args[4]
        else:
            path = args[2]
            assert args[3] == path.stem
        path.write_bytes(b'GGUF'+bytes(24))
        return SimpleNamespace(returncode=0)
    dest = library.export_path('a'*36)
    with patch('subprocess.run',invoke):
        library.convert(base,save(weights),dest)
    assert len(library.artifacts(dest))==3
    print('Tiny LoRA merge and staged output checks passed')
