// Run with node test-resume.js. Substitute a counting subprocess for Python
// in the disposable agent only, retaining real SSH and worker job handling.
if(process.env.RACK_RESUME_FIXTURE==='agent'){
 const cp=require('child_process'),spawn=cp.spawn
 cp.spawn=function(file,args,opts){
  if(args?.includes?.('--worker')||args?.includes?.('serve'))return spawn(process.execPath,['-e',`
   let count=0
   require('readline').createInterface({input:process.stdin}).on('line',line=>{
    const msg=JSON.parse(line)
    require('fs').writeFileSync(process.env.RACK_HOME+'/count',String(++count))
    setTimeout(()=>console.log(JSON.stringify({count,pid:process.pid})),msg.delay)
   })
  `],opts)
  return spawn(file,args,opts)
 }
 require('./agent')
}else{
 const assert=require('node:assert/strict'),fs=require('fs'),path=require('path'),os=require('os')
 const {Client,utils}=require('ssh2'),sleep=require('timers/promises').setTimeout
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'rack-resume-'))
 process.env.RACK_HOME=root
 const {keys,hash,save}=require('./common'),key=keys('controller'),host=keys('host')
 save('owner',key.public)
 const pin=hash(utils.parseKey(host.public).getPublicSSH())
 const agent=require('child_process').spawn(process.execPath,[__filename],{env:{...process.env,RACK_RESUME_FIXTURE:'agent',HF_HUB_CACHE:path.join(root,'hub'),BIND:'127.0.0.1',AGENT_PORT:'18879'}})
 agent.stderr.pipe(process.stderr)
 const sessions=new Set(),node={name:'test',host:'127.0.0.1'}
 let last,blocked=false
 function connect(){
  if(blocked)throw Error('offline')
  return new Promise((resolve,reject)=>{
   const c=last=new Client()
   c.on('error',reject).once('ready',()=>resolve(c))
   c.connect({host:node.host,port:18879,username:'pilot',privateKey:key.private,hostVerifier:b=>hash(b)===pin})
  })
 }
 async function status(action={op:"status"}){
  const c=await connect()
  try{return await new Promise((resolve,reject)=>c.exec(JSON.stringify(action),(err,s)=>{
   if(err)return reject(err)
   let data=''
   s.on('data',b=>data+=b).on('end',()=>resolve(JSON.parse(data)))
  }))}finally{c.end()}
 }
 async function test(){
  await require('events').once(agent.stdout,'data')
  assert((await status()).resumable)
  const send=await require('./channel')(node,{id:'fixture',active:true,name:'test'},connect,sessions,null,null,true)
  const first=await send({delay:0})
  const pending=send({delay:500})
  for(let i=0;i<100&&fs.readFileSync(path.join(root,'count'),'utf8')!=='2';i++)await sleep(20)
  assert.equal(fs.readFileSync(path.join(root,'count'),'utf8'),'2')
  blocked=true
  last.destroy()
  await sleep(2200)
  blocked=false
  assert.deepEqual(await pending,{pid:first.pid,count:2})
  last.destroy()
  await sleep(200)
  assert.deepEqual(await send({delay:0}),{pid:first.pid,count:3})
  for(const s of sessions)s.end()
  await sleep(500)
  assert.equal((await status()).job.running,false)
  const source=await require('./channel')(node,{id:'fixture',active:true,repo:'fixture'},connect,sessions,null,'source',true)
  const before=await source({delay:0})
  last.destroy()
  await sleep(100)
  assert.deepEqual(await source({delay:0}),{pid:before.pid,count:2})
  for(const s of sessions)s.end()
  const custom=await status({op:'start',command:'node -e "setTimeout(()=>console.log(12345),500)"'})
  assert(custom.job.running)
  blocked=true
  await sleep(1600)
  blocked=false
  const result=await status({op:'logs'})
  assert.equal(result.job.exit,0)
  assert.match(result.log,/12345/)
  console.log('Shared model source reconnect and independent command completion passed')
  console.log('SSH loss during work, reply replay, idle reconnect and stop passed')
 }
 const timeout=setTimeout(()=>{agent.kill();process.exit(1)},25000)
 test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  clearTimeout(timeout)
  for(const s of sessions)s.end()
  agent.kill()
 })
}

