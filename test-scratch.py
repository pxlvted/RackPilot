"""Offline training, checkpoint recovery and llama.cpp compatibility check."""
from contextlib import closing
import base64
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import torch
from llama_cpp import Llama
from scratch import ScratchModel, token_ids

torch.set_num_threads(1)
sample = b"Hello from Rackpilot! " * 3
batch = [list(sample[:49])] * 8


def step(resume=None):
    with subprocess.Popen([sys.executable, '-u', 'trainer.py', '--worker'],
                          env={**os.environ, 'CUDA_VISIBLE_DEVICES': ''},
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as proc:
        def call(op, **args):
            print(json.dumps(dict(op=op, **args)), file=proc.stdin, flush=True)
            line = proc.stdout.readline()
            assert 0 < len(line) < 16000000
            return json.loads(line)

        try:
            ready = call('init', leader=True, scratch='q4', resume=resume)
            assert ready['scratch']
            if resume:
                assert ready['weights'] == resume['weights']
            result = call('batch', weights=ready['weights'], data=batch)
            saved = call('update', gradient=result['gradient'])
            assert saved['weights'] != ready['weights']
            assert all(m['step'] == (2 if resume else 1) for m in saved['moments'])
            return saved, base64.b64decode(call('save')['checkpoint'])
        finally:
            proc.stdin.close()


saved, _ = step()
saved, data = step(saved)
model = ScratchModel()
weights = torch.frombuffer(bytearray(base64.b64decode(saved['weights'])), dtype=torch.float32)
torch.nn.utils.vector_to_parameters(weights, model.parameters())
with tempfile.TemporaryDirectory() as tmp:
    path = Path(tmp)/'model.gguf'
    path.write_bytes(data)
    with closing(Llama(model_path=str(path), n_ctx=128, n_threads=1, logits_all=True, verbose=False)) as llm:
        assert llm.metadata['general.file_type'] == '2'
        prompt = 'Hello world!\nHei \u00f8'.encode()
        ids = llm.tokenize(prompt, add_bos=False)
        assert ids == token_ids(torch.tensor(list(prompt))).tolist()
        assert llm.detokenize(ids) == prompt
        llm.eval(ids)
        logits = torch.tensor(llm.scores[:len(ids)].copy())
        similarity = torch.cosine_similarity(logits, model(torch.tensor([ids]))[0])
        assert similarity.mean() > 0.95
        print('Q4_0 recovery and llama.cpp inference passed', len(data), 'bytes')

