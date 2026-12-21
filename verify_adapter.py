import sys, os, json
from safetensors.torch import load_file
folder=sys.argv[1]
t=load_file(os.path.join(folder,'adapter_model.safetensors'))
assert len(t)>=8 and len(t)%4==0
for i in range(len(t)//4):
    assert t[f'base_model.model.model.layers.{i}.self_attn.v_proj.lora_B.weight'].abs().sum()>0
print('All adapter layers updated')

