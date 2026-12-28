const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const delay=require('node:timers/promises').setTimeout
const sha=b=>crypto.createHash('sha256').update(b).digest('hex')
function release(){
 const read=f=>fs.readFileSync(path.join(__dirname,'..',f))
 const bundle=read('dist/join-cluster.js'),helper=read('worker/update-worker.cjs')
 const data=Buffer.concat([helper,bundle])
 return {version:JSON.parse(read('worker/worker-version.json')),data,header:{op:'update',size:data.length,
  offset:helper.length,digest:sha(data),sha:sha(bundle)}}
}
function request(c,msg,data,node){
 return new Promise((resolve,reject)=>{
  let result=''
  const finish=(err,value)=>{
   clearTimeout(timer);c.removeListener('close',closed)
   if(err)reject(err);else resolve(value)
  }
  const closed=()=>finish(Error('Disconnected'))
  const timer=setTimeout(()=>finish(Error('Transfer timed out')),95000)
  c.once('close',closed)
  c.exec(JSON.stringify(msg),(err,s)=>{
   if(err)return finish(err)
   function parse(){
    try{const r=JSON.parse(result);finish(r.error?Error(r.error):null,r)}
    catch{finish(Error('Invalid update reply'))}
   }
   s.on('error',finish).on('data',b=>{result+=b;if(data&&result.includes('\n'))parse()}).on('end',parse)
   if(data)require('../worker/bandwidth').write(s,data,node).catch(finish)
  })
 })
}

// Older agents only accept shell jobs. Each chunk uses the existing job lock.
// All variable command fragments are generated locally and shell-safe.
async function legacy(c,r,item,windows,allowed){
 const id='update-'+crypto.randomUUID()
 const prefix="const fs=require('fs'),p=require('path'),d=p.join(process.env.RACK_HOME||p.join(require('os').homedir(),'.rackpilot'),'"+id+"'),f=p.join(d,'payload');"
 const payload=require('node:zlib').gzipSync(r.data).toString('base64')
 const size=windows?6600:24000
 async function start(code,final=false){
  if(!allowed())throw Error('Worker is no longer available for update')
  const name='Rackpilot update '+id.slice(-8)
  await request(c,{op:'start',name,command:'node -e "' +prefix+code+'"'})
  if(final)return
  for(let i=0;i<150;i++){
   await delay(80)
   const state=await request(c,{op:'logs'})
   if(state.job?.name!==name)throw Error('Another job started')
   if(!state.job.running){
    if(state.job.exit!==0)throw Error(state.log?.slice(-500)||'Staging failed')
    return
   }
  }
  throw Error('Staging timed out')
 }
 for(let i=0;i<payload.length;i+=size){
  item.detail='First upgrade '+Math.floor(100*i/payload.length)+'%'
  await start((i?'':"fs.mkdirSync(d,{mode:448});")+"fs.appendFileSync(f,Buffer.from('"+payload.slice(i,i+size)+"','base64'),{mode:384})")
 }
 const h=r.header
 await start("const b=require('zlib').gunzipSync(fs.readFileSync(f));if(require('crypto').createHash('sha256').update(b).digest('hex')!=='"+h.digest+"')throw Error('Bad checksum');"+
 "const u=p.join(d,'update-worker.cjs'),j=p.join(d,'join-cluster.js');fs.writeFileSync(u,b.subarray(0,"+h.offset+"));fs.writeFileSync(j,b.subarray("+h.offset+"));fs.unlinkSync(f);process.argv=[process.execPath,u,j,'"+h.sha+"'];require(u)",true)
}
module.exports=function updates(nodes,run,connect,inTerminal){
 let state={active:false,items:[]}
 async function update(n,item,r){
  const set=(status,detail='')=>Object.assign(item,{status,detail})
  const allowed=()=>nodes.includes(n)&&!inTerminal(n)
  set('Checking')
  let info
  try{info=await run(n,{op:'status'})}catch{return set('Offline','Retry when connected')}
  if(info.workerVersion===r.version)return set('Current',r.version)
  if(!allowed()||info.job?.running)return set('Busy','Retry after jobs and terminal sessions finish')
  set('Transferring')
  const c=await connect(n)
  try{
   if(!allowed())return set('Busy')
   if(info.workerVersion)await request(c,r.header,r.data,n)
   else await legacy(c,r,item,/windows/i.test(info.platform),allowed)
  }finally{c.end()}
  return verify(n,item,r.version)
 }
 async function verify(n,item,version){
  const set=(status,detail='')=>Object.assign(item,{status,detail})
  set('Restarting','Waiting for verified reconnect')
  const deadline=Date.now()+75000
  while(Date.now()<deadline){
   await delay(1500)
   let check
   try{check=await run(n,{op:'logs'})}catch{continue}
   if(check.workerVersion===version)return set('Updated',version)
   if(check.job?.updating===true&&check.job.name==='Worker update'&&!check.job.running&&check.log?.trim()==='RACKPILOT_RESTART_REQUIRED'){
    item.canRestart=!!n.tunnel
    item.version=version
    return set('Restart required',n.tunnel?'Update staged. Restart this older Docker worker once using the server login.':'Update staged. Restart the rackpilot-worker container on the host, then check for updates again.')
   }
   if(check.job?.exit&&!check.job.running)return set('Failed',check.log?.slice(-500)||'Updater exited')
  }
  set('Failed','Could not confirm the new version. Check worker status before retrying.')
 }
 async function restart(pin,password){
  if(state.active)throw Error('Updates are already running')
  const item=state.items.find(i=>i.pin===pin&&i.canRestart&&i.status==='Restart required')
  const n=nodes.find(n=>n.pin===pin)
  if(!item||!n?.tunnel||inTerminal(n))throw Error('Check for updates again after closing the terminal.')
  state.active=true
  item.status='Restarting';item.detail='Checking worker'
  let requested=false
  try{
   const check=await run(n,{op:'logs'})
   if(check.workerVersion===item.version){
    item.status='Updated';item.detail=item.version;return state
   }
   if(inTerminal(n)||!nodes.includes(n)||check.job?.running||!check.job?.updating||check.job?.name!=='Worker update'||check.log?.trim()!=='RACKPILOT_RESTART_REQUIRED')throw Error('Worker state changed. Check for updates again.')
   await require('./restart-container')(n,password)
   requested=true
   verify(n,item,item.version).catch(()=>{item.status='Failed';item.detail='Reconnect failed'}).finally(()=>{state.active=false})
   return state
  }catch(e){
   item.status='Restart required';item.detail=e.message;throw e
  }finally{if(!requested)state.active=false}
 }
 function start(){
  if(state.active)return state
  const r=release(),queue=nodes.slice()
  const items=queue.map(({name,pin})=>({name,pin,status:'Queued'}))
  state={active:true,items}
  let cursor=0
  async function next(){
   while(cursor<queue.length){
    const i=cursor++
    try{await update(queue[i],items[i],r)}
    catch(e){Object.assign(items[i],{status:'Failed',detail:e.message})}
   }
  }
  Promise.all([next(),next(),next()]).finally(()=>{state.active=false})
  return state
 }
 return {start,restart,status:()=>state,locked:pin=>state.active&&state.items.some(x=>x.pin===pin&&['Transferring','Restarting'].includes(x.status))}
}
