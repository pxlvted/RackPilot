"""Offline CPU training with the tiny fixture in a disposable directory."""
import os, tempfile, subprocess, sys, json
os.environ['CUDA_VISIBLE_DEVICES']=''
from hf_worker import Stage

with tempfile.TemporaryDirectory() as folder:
    os.environ['RACK_TEST_MODEL']=folder
    subprocess.run([sys.executable,'tiny_fixture.py',folder],check=True)
    turns=[dict(role=role,content=content) for role,content in
           [('user','a'),('assistant','b'),('user','c'),('assistant','a b')]]
    def setup(rank,count):
        s=Stage()
        s.init(dict(count=count,allowCPU=True,repo='rackpilot/tiny-test',chatTraining=True))
        s.prepare()
        s.memory()
        s.load(dict(rank=rank,layers=[rank*2,4 if count==1 else rank*2+2],text=json.dumps(turns)))
        return s
    a,b=setup(0,2),setup(1,2)
    assert len(a.examples)==2
    assert a.example('job-0')!=a.example('job-1')
    ids,start=a.example('job-0')
    assert ids[-1]==31
    packet=a.forward(dict(sample='job-0'))
    assert packet['ids']==[-100]*start+ids[start:]
    out=b.forward(packet)
    a.backward(out)
    a.step()
    b.step()
    assert out['loss']>0
    assert any(p.abs().sum()>0 for k,p in a.adapters.items() if 'lora_B' in k)
    solo=setup(0,1)
    assert solo.example('job-1')==a.example('job-1')
    losses=[]
    for _ in range(10):
        losses.append(solo.forward(dict(sample='job-1'))['loss'])
        solo.step()
    assert 0 < losses[-1] < losses[0]
    solo.tok.chat_template="{% for m in messages %}{{ m['content'] }} {% endfor %}{% if add_generation_prompt %}c{% endif %}"
    templated=list(solo.conversations(json.dumps(turns),31))
    assert templated[0]==([1,3,2,31],2)
    assert templated[1]==([1,2,3,3,1,2,31],4)
    print('Solo and split chat training passed')
