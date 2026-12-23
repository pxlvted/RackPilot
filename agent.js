const {Server,utils}=require('ssh2'),{save,read,keys,hash}=require('./common'),os=require('os'),cp=require('child_process'),si=require('systeminformation'),crypto=require('crypto')
const host=keys('host'),port=Number(process.env.AGENT_PORT||7822),win=process.platform==='win32'
let owner=read('owner'),code=crypto.randomBytes(16).toString('base64url'),expiry=Date.now()+900000
if(process.argv.includes('--reset')){save('owner',null);owner=null}
let attached,job=null,log='',metrics={resumable:true,modelRelay:true,workerVersion:require('./worker-version.json'),elastic:true,scratchChat:true,chatPipeline:true,hfPipeline:true,sharedTraining:true,name:os.hostname(),platform:os.type(),cores:os.cpus().length,total:os.totalmem()}
const bandwidth=require('./bandwidth'),link=bandwidth.monitor()
const rateFile=require('path').join(require('./common').home,'transfer-rate')
let savedRate
async function measure(){
 let rows=[]
 try{rows=await si.networkStats('*')}catch{}
 const report=metrics.bandwidth=link.sample(rows)
 bandwidth.setRate(bandwidth.local,report.limit)
 if(report.limit!==savedRate){
  try{save('transfer-rate',report.limit);savedRate=report.limit}catch{}
 }
 setTimeout(measure,5000)
}
measure()
async function sample(){
 try{
 const [load,mem,disks]=await Promise.all([si.currentLoad(),si.mem(),si.fsSize()])
 Object.assign(metrics,{cpu:Math.round(load.currentLoad),used:mem.active,disk:Math.round(disks[0]?.use||0)})
 }catch(e){console.error(e.message)}
 cp.execFile('nvidia-smi',['--query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu','--format=csv,noheader,nounits'],{timeout:3500},(err,out)=>{
 metrics.gpus=err?[]:out.trim().split(/\r?\n/).map(row=>{let [name,busy,used,total,temp]=row.split(', ');return {name,busy:+busy,used:+used,total:+total,temp:+temp}})
 })
 setTimeout(sample,5000)
}
sample()
function terminate(p){if(win)cp.execFile('taskkill',['/PID',String(p.pid),'/T','/F'],()=>{});else try{process.kill(-p.pid,'SIGTERM')}catch{}}
const storage=require('./storage')
async function jobEnv(){
 const p=await storage.paths(),path=require('path')
 return {...process.env,RACK_RATE_FILE:rateFile,RACK_OUTPUT:p.output,RACK_DATA:p.data,RACK_MODELS:p.models,RACK_CACHE:p.cache,
  HF_HUB_CACHE:p.models,HUGGINGFACE_HUB_CACHE:p.models,HF_DATASETS_CACHE:p.data,
  HF_XET_CACHE:path.join(p.cache,'xet'),HF_ASSETS_CACHE:path.join(p.cache,'assets'),
  TORCH_HOME:path.join(p.cache,'torch'),TMPDIR:p.cache,TEMP:p.cache,TMP:p.cache}
}
let readers=0
const sources=new Map()
function source(stream,env,a){
 if(a.resume){
  const session=sources.get(a.session)
  if(!session||session.id!==a.id)return stream.end('{"error":"Worker disconnected"}\n')
  return session.attach(stream)
 }
 if(job?.running&&(job.library||job.updating))throw Error('Storage server is busy')
 const p=cp.spawn(process.env.RACK_PYTHON||(win?'python':'python3'),['-u',require('path').join(__dirname,'model_library.py'),'serve'],{windowsHide:true,env,stdio:['pipe','pipe','ignore']})
 readers++
 if(a.session){
  const session={id:a.id,...require('./resumable-worker')(p)}
  sources.set(a.session,session)
  p.stdin.on('error',()=>{})
  p.on('error',()=>session.finish('Cannot start model server Python'))
  p.once('close',()=>{readers--;sources.delete(a.session);session.finish()})
  return session.attach(stream)
 }
 stream.pipe(p.stdin);p.stdout.pipe(stream,{end:false})
 p.stdin.on('error',()=>{})
 p.on('error',()=>stream.end(JSON.stringify({error:'Cannot start model server Python'})+'\n'))
 stream.once('close',()=>{if(p.exitCode===null)p.kill()})
 p.once('close',()=>{readers--;stream.end()})
}
function worker(stream,a,env){
 if(a.resume){
  if(!attached||attached.key!==a.session||job?.shared!==a.id)return stream.end('{"error":"Worker disconnected"}\n')
  return attached.attach(stream)
 }
 if(job?.running)return stream.end(JSON.stringify({error:'Node is busy'})+'\n')
 if(a.borrow&&a.hf){
  const fs=require('fs');fs.mkdirSync(env.HF_HUB_CACHE,{recursive:true})
  env.RACK_BORROW=fs.mkdtempSync(require('path').join(env.HF_HUB_CACHE,'.rackpilot-job-'))
 }else delete env.RACK_BORROW
 const p=cp.spawn(process.env.RACK_PYTHON||(win?'python':'python3'),['-u',require('path').join(__dirname,a.hf?'hf_worker.py':'trainer.py'),'--worker'],{windowsHide:true,env})
 job={name:a.name,shared:a.id,running:true,start:Date.now(),process:p}
 log=a.chat?'Sharded inference · open Chat for controls.':'Shared training · see the cluster progress panel.\n'
 p.stderr.on('data',b=>log=(log+b).slice(-16000))
 p.on('error',e=>log+=e.message)
 p.stdin.on('error',()=>{})
 if(a.session){
  attached={key:a.session,...require('./resumable-worker')(p,!a.chat)}
  attached.attach(stream)
 }else{
  stream.pipe(p.stdin);p.stdout.pipe(stream,{end:false})
  stream.on('close',()=>{if(p.exitCode===null)p.kill()})
 }
 p.on('close',async exit=>{
  if(env.RACK_BORROW)try{await require('fs/promises').rm(env.RACK_BORROW,{recursive:true,force:true,maxRetries:3})}catch{log+='Temporary model cleanup failed'}
  job.running=false;job.exit=exit
  if(attached){attached.finish(exit?log.slice(-800):'');attached=null;return}
  if(exit&&!stream.destroyed)stream.stderr.write(log.slice(-800))
  stream.end()
 })
}
function action(a,env){
 if(a.op==='status')link.feedback(a.handshake)
 if(a.op==='start'){
 if(job?.running)throw Error('A job is already running')
 if(!a.command?.trim())throw Error('Enter a command')
 let p=cp.spawn(a.command,{env,shell:true,detached:!win,windowsHide:true,stdio:['ignore','pipe','pipe']})
 job={name:a.name||'Training',running:true,start:Date.now(),process:p};log=''
 const append=b=>log=(log+b).slice(-16000)
 p.stdout.on('data',append);p.stderr.on('data',append);p.on('error',e=>append(e.message));p.on('close',(exit,signal)=>{job.running=false;job.exit=signal||exit})
 }else if(a.op==='stop'&&job?.running){if(job.library)throw Error('Model operation in progress');if(job.updating)throw Error('Update in progress');if(job.shared)job.process.kill();else terminate(job.process)}
 return {...metrics,transferring:readers>0,uptime:os.uptime(),job:job&&{...job,process:undefined},log:a.op==='logs'?log:undefined}
}
new Server({hostKeys:[host.private]},client=>{
 client.on('error',()=>{})
 let paired=false
 client.on('authentication',ctx=>{
 if(!owner&&Date.now()<expiry&&ctx.method==='password'&&ctx.password===code&&/^ssh-ed25519 [A-Za-z0-9+/=]+$/.test(ctx.username)){
 const k=utils.parseKey(ctx.username);if(k instanceof Error)return ctx.reject()
 save('owner',ctx.username);owner=ctx.username;paired=true
 if(process.env.RACK_SERVICE)save('agent-status','Paired and running.')
 return ctx.accept()
 }
 if(owner&&ctx.method==='publickey'){
 const k=utils.parseKey(owner)
 if(k.getPublicSSH().equals(ctx.key.data)&&(!ctx.signature||k.verify(ctx.blob,ctx.signature)===true)){paired=!!ctx.signature;return ctx.accept()}
 }
 ctx.reject()
 }).on('ready',()=>{
 if(!paired)return client.end()
 client.on('session',accept=>{
 const session=accept()
 session.on('exec',async (accept,reject,info)=>{
 const stream=accept();stream.on('error',()=>{})
 try{
  const a=JSON.parse(info.command)
  if(readers&&['models:delete','models:download','storage','update'].includes(a.op))throw Error('Model transfer in progress')
  if(a.op==='model:describe')return stream.end(JSON.stringify(await require('./model-library')(a,await jobEnv())))
  if(a.op==='model:source')return source(stream,a.resume?undefined:await jobEnv(),a)
  if(['models:list','models:delete','models:download'].includes(a.op)){
   const env=await jobEnv()
   let task
   if(a.op!=='models:list'){
    if(job?.running)throw Error('Worker is busy. Stop the job or unload the model first.')
    task=job={name:a.op==='models:delete'?'Removing model':'Downloading '+a.repo,running:true,library:true,start:Date.now()}
    log='Open Models to see progress.'
   }
   const result=await require('./model-library')(a,env,task)
   return stream.end(JSON.stringify(result))
  }
  if(a.op==='vault')return require('./vault')(stream,a)
  if(a.op==='volumes'){
   stream.end(JSON.stringify({home:require('./common').home,drives:await require('./inventory').drives()}))
   return
  }
  if(a.op==='update'){
   if(job?.running)return stream.end(JSON.stringify({error:'Worker busy'}))
   const task=job={name:'Worker update',running:true,start:Date.now(),updating:true}
   log=''
   return require('./receive-update')(stream,a,task,b=>log=(log+b).slice(-16000))
  }
  const env=['train','start'].includes(a.op)&&!a.resume?await jobEnv():undefined
  if(stream.destroyed||stream.writableEnded)return
  if(a.op==='train')return worker(stream,a,env)
  const result=a.op==='inventory'?{...await require('./inventory').inventory(),storage:await storage.settings()}:
   a.op==='storage'?await storage.configure(a.storage):action(a,env)
  stream.write(JSON.stringify(result))
 }catch(e){stream.write(JSON.stringify({error:e.message})+'\n')}
 stream.exit(0);stream.end()
 }).on('pty',accept=>accept?.()).on('shell',accept=>{
 const stream=accept(),p=win?cp.spawn('powershell.exe',['-NoLogo','-NoProfile','-NoExit','-Command','-'],{windowsHide:true}):cp.spawn('python3',['-c','import os,pty;pty.spawn(os.environ.get("SHELL","/bin/sh"))'],{detached:true,env:{...process.env,TERM:'xterm-256color',COLUMNS:'100',LINES:'28'}})
 p.stdout.pipe(stream,{end:false});p.stderr.pipe(stream,{end:false});p.stdin.on('error',()=>{})
 stream.on('data',d=>{if(win)stream.write(d.toString().replace(/\r/g,'\r\n'));p.stdin.write(win?d.toString().replace(/\r/g,'\n'):d)})
 stream.on('error',()=>{});stream.on('close',()=>{if(p.exitCode===null&&p.pid)terminate(p)})
 p.on('error',e=>stream.end(e.message));p.on('close',()=>stream.end())
 })
 })
 })
}).listen(port,process.env.BIND||'0.0.0.0',()=>{
 process.emit('rackpilot-ready')
 console.log('Rackpilot agent on port',port)
 const keys=Object.values(os.networkInterfaces()).flat()
  .filter(n=>n.family==='IPv4'&&(!n.internal||process.env.BIND==='127.0.0.1'))
  .map(n=>n.address+':'+port+'/'+hash(utils.parseKey(host.public).getPublicSSH())+'/'+code)
 const status=owner?'Paired. Run with --reset to change controllers.':'Paste one reachable address key within 15 minutes:\n'+keys.join('\n')
 if(process.env.RACK_SERVICE){
  save('agent-status',status)
  if(!owner)setTimeout(()=>{if(!owner)save('agent-status','Invitation expired. Restart the worker service to refresh it.')},900000).unref()
 }else console.log(status)
})



