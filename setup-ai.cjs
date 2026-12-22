const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto')
const {execFileSync}=require('node:child_process')
const win=process.platform==='win32',root=__dirname
const files={
 'win32-x64':['x86_64-pc-windows-msvc','4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f'],
 'linux-x64':['x86_64-unknown-linux-gnu','5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9'],
 'linux-arm64':['aarch64-unknown-linux-gnu','8c02faed8eca1fba99194a9ee56c4795ff78d894bb28559cc2898257d7a88fef'],
 'darwin-arm64':['aarch64-apple-darwin','9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1'],
 'darwin-x64':['x86_64-apple-darwin','07fdb9ee2c47f75a690aa112499a47795d16f4d4c6003e1fb039d129a7f75f45']
}
function run(exe,...args){
 execFileSync(exe,args,{stdio:'inherit',cwd:root,windowsHide:true})
}
async function installAI(){
 const [target,digest]=files[process.platform+'-'+process.arch]
 const archive='uv-'+target+(win?'.zip':'.tar.gz')
 const uv=path.join(root,win?'uv.exe':'uv')
 console.log('Downloading the Python environment manager…')
 const res=await fetch('https://github.com/astral-sh/uv/releases/download/0.14.0/'+archive,{signal:AbortSignal.timeout(180000)})
 if(!res.ok)throw Error('uv download failed: '+res.status)
 const bytes=Buffer.from(await res.arrayBuffer())
 if(crypto.createHash('sha256').update(bytes).digest('hex')!==digest)throw Error('uv checksum mismatch')
 const tmp=fs.mkdtempSync(path.join(root,'download-'))
 const file=path.join(tmp,archive)
 fs.writeFileSync(file,bytes)
 run(win?'tar.exe':'tar','-xf',file,'-C',tmp)
 fs.copyFileSync(path.join(tmp,win?'uv.exe':'uv-'+target+'/uv'),uv)
 if(!win)fs.chmodSync(uv,0o700)
 fs.rmSync(tmp,{recursive:true,force:true})
 const venv=path.join(root,'ai'),python=path.join(venv,win?'Scripts/python.exe':'bin/python')
 process.env.UV_PYTHON_INSTALL_DIR=path.join(root,'python')
 process.env.UV_NO_CONFIG='1'
 console.log('Installing private Python 3.12 and PyTorch. Downloads may take several GB.')
 run(uv,'python','install','3.12','--no-bin')
 if(!fs.existsSync(python))run(uv,'venv','--managed-python','--python','3.12',venv)
 const args=['pip','install','--python',python]
 const backend=process.platform==='darwin'?[]:['--torch-backend=auto']
 run(uv,...args,...backend,'torch')
 const requirements=Buffer.from('__REQ__','base64').toString().trim().split(/\r?\n/)
 run(uv,...args,...requirements)
 run(python,'-c',"import torch,numpy,accelerate,sentencepiece,safetensors; from transformers import AutoTokenizer,LlamaForCausalLM; print('PyTorch',torch.__version__,'Device:',torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CPU')")
}
async function main(){
 const alpine=process.argv[2]==='--alpine'
 if(!alpine)await installAI()
 else{
  const nativePython=path.join(root,'native-ai/bin/python')
  const python=fs.existsSync(nativePython)?nativePython:'/usr/bin/python3'
  try{
   run(python,'-c','import torch,numpy,accelerate,sentencepiece,safetensors; from transformers import AutoTokenizer,LlamaForCausalLM')
  }catch{
   console.warn('Native Alpine AI dependencies unavailable. Training and hosting require PyTorch and requirements-hf.txt in the worker native-ai environment.')
  }
 }
 const agent=path.join(root,'join-cluster.cjs')
 fs.writeFileSync(agent+'.new',Buffer.from('__AGENT__','base64'),{mode:0o600})
 fs.renameSync(agent+'.new',agent)
 fs.writeFileSync(path.join(root,'start-agent.cjs'),`
const p=require('node:path')
process.env.RACK_HOME=__dirname
const nativePython=p.join(__dirname,'native-ai/bin/python')
process.env.RACK_PYTHON=${alpine}
 ? (require('node:fs').existsSync(nativePython)?nativePython:'/usr/bin/python3')
 : p.join(__dirname,'ai',process.platform==='win32'?'Scripts/python.exe':'bin/python')
process.env.PATH=[__dirname,p.dirname(process.env.RACK_PYTHON),process.env.PATH].join(p.delimiter)
process.env.RACK_SERVICE='1'
process.chdir(__dirname)
require('./join-cluster.cjs')
`,{mode:0o600})
 if(!alpine)console.log('AI environment verified.')
 // CONTROLLER_LINK
}
main().catch(e=>{console.error(e.message,e.cause?.message||'');process.exitCode=1})
