import sys, os
sys.modules['torchaudio']=sys.modules['torchvision']=None
from transformers import LlamaConfig,LlamaForCausalLM,PreTrainedTokenizerFast
from tokenizers import Tokenizer,models,pre_tokenizers
import torch
torch.manual_seed(12)
m=LlamaForCausalLM(LlamaConfig(vocab_size=32,eos_token_id=31,hidden_size=16,intermediate_size=32,num_hidden_layers=4,num_attention_heads=2,num_key_value_heads=2))
folder=sys.argv[1]
m.save_pretrained(folder)
t=Tokenizer(models.WordLevel({'[UNK]':0,'a':1,'b':2,'c':3,**{f'word{i}':i for i in range(4,32)}},unk_token='[UNK]'))
t.pre_tokenizer=pre_tokenizers.Whitespace()
PreTrainedTokenizerFast(tokenizer_object=t,unk_token='[UNK]').save_pretrained(folder)

