const {Server,utils}=require('ssh2'),{save,read,keys,hash}=require('./common'),os=require('os'),cp=require('child_process'),si=require('systeminformation'),crypto=require('crypto')
const host=keys('host'),port=Number(process.env.AGENT_PORT||7822),win=process.platform==='win32'
let owner=read('owner'),code=crypto.randomBytes(16).toString('base64url'),expiry=Date.now()+900000
if(process.argv.includes('--reset')){save('owner',null);owner=null}
let job=null,log='',metrics={workerVersion:require('./worker-version.json'),name:os.hostname(),platform:os.type(),cores:os.cpus().length,total:os.totalmem()}
const bandwidth=require('./bandwidth'),link=bandwidth.monitor()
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
 Object.assign(metrics,{cpu:Math.round(load.currentLoad),used:mem.active,disk:Number.isFinite(disks[0]?.use)?Math.round(disks[0].use):null})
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
 const p=await storage.paths()
 return {...process.env,RACK_OUTPUT:p.output,RACK_DATA:p.data,RACK_CACHE:p.cache,
  TMPDIR:p.cache,TEMP:p.cache,TMP:p.cache}
}
function action(a,env){
 if(a.op==='status')link.feedback(a.handshake)
 if(a.op==='start'){
 if(job?.running)throw Error('A job is already running')
 if(!a.command?.trim())throw Error('Enter a command')
 let p=cp.spawn(a.command,{env,shell:true,detached:!win,windowsHide:true,stdio:['ignore','pipe','pipe']})
 job={name:a.name||'Shell job',running:true,start:Date.now(),process:p};log=''
 const append=b=>log=(log+b).slice(-16000)
 p.stdout.on('data',append);p.stderr.on('data',append);p.on('error',e=>append(e.message));p.on('close',(exit,signal)=>{job.running=false;job.exit=signal||exit})
 }else if(a.op==='stop'&&job?.running){if(job.updating)throw Error('Update in progress');terminate(job.process)}
 return {...metrics,uptime:os.uptime(),job:job&&{...job,process:undefined},log:a.op==='logs'?log:undefined}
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
  const env=a.op==='start'?await jobEnv():undefined
  if(stream.destroyed||stream.writableEnded)return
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



