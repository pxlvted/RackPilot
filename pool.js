const crypto=require('node:crypto'),disk=require('./recovery')
const hash=b=>crypto.createHash('sha256').update(b).digest('hex')
const path=require('node:path')
const catalog=disk.read('objects')||{}
const autonomous=new WeakSet()
const links=new Map(),offline=new Map(),folders=new Map()
let nodes,connect,run
function init(list,open,probe){nodes=list;connect=open;run=probe}
function invalidate(pin){folders.delete(pin)}
async function localFolder(pin,category){
 const n=nodes.find(n=>n.pin===pin)
 if(!n)throw Error('Worker no longer paired')
 if(!folders.has(pin)){
  const promise=run(n,{op:'inventory'}).then(info=>{
   if(!info.storage?.locations)throw Error('Update the worker to enable local storage')
   return info
  }).catch(e=>{invalidate(pin);throw e})
  folders.set(pin,promise)
 }
 const {drives,storage}=await folders.get(pin)
 const row=storage.locations[category]
 if(row.error)throw Error(row.error)
 if(row.drive)return {pin,drive:row.drive,folder:row.folder}
 const paths=path.win32.isAbsolute(row.path)&&!row.path.startsWith('/')?path.win32:path.posix
 for(const volume of [...drives].sort((a,b)=>b.path.length-a.path.length)){
  const folder=paths.relative(volume.path,row.path)
  if(folder&&!paths.isAbsolute(folder)&&folder.split(paths.sep)[0]!=='..')return {pin,drive:volume.id,folder:folder.split(paths.sep).join('/')}
 }
 throw Error('Choose a writable '+category+' folder on this worker')
}
async function transfer(target,mode,obj={},body){
 const n=nodes.find(n=>n.pin===target.pin)
 if(!n)throw Error('Worker is no longer paired')
 if(offline.get(n.pin)>Date.now()&&mode!=='probe'&&mode!=='get'&&mode!=='checkRun')throw Error('Server unavailable')
 if(!links.has(n)){
  const p=connect(n).then(c=>{
   c.once('close',()=>{if(links.get(n)===p)links.delete(n)})
   return c
  }).catch(e=>{links.delete(n);offline.set(n.pin,Date.now()+10000);throw e})
  links.set(n,p)
 }
 const c=await links.get(n)
 offline.delete(n.pin)
 const {id,name,size,hash:digest}=obj
 return new Promise((resolve,reject)=>{
  let channel,done=false
  const finish=(err,b)=>{
   if(done)return
   done=true;clearTimeout(timer);c.removeListener('close',closed)
   if(err){channel?.close();reject(err)}else resolve(b)
  }
  const closed=()=>finish(Error('Storage connection closed'))
  const timer=setTimeout(()=>finish(Error('Storage transfer timed out')),120000)
  c.once('close',closed)
  c.exec(JSON.stringify({op:'vault',mode,target,id,name,size,hash:digest}),(e,s)=>{
   if(e)return finish(e)
   if(done)return s.close()
   channel=s
   const chunks=[]
   let length=0
   s.on('error',finish).once('close',closed).on('data',b=>{
    if(!done)timer.refresh()
    length+=b.length
    if(length>(mode==='get'?size:0)+8192)return finish(Error('Invalid storage response'))
    chunks.push(b)
   }).on('end',()=>{
    try{
     const b=Buffer.concat(chunks),line=b.indexOf(10)
     if(line<0)throw Error('Update the worker first')
     const reply=JSON.parse(b.subarray(0,line))
     if((mode==='checkRun'||mode==='removeRun')&&!reply.cleanup&&(!reply.error||reply.error==='Invalid storage object'))throw Error('Update this worker to delete trained models.')
     if(!reply.ok)throw Error(reply.error||'Storage unavailable')
     const data=b.subarray(line+1)
     if(mode==='get'&&(data.length!==size||hash(data)!==digest))throw Error('Damaged replica')
     finish(null,data)
    }catch(e){finish(e)}
   })
   if(body)require('./bandwidth').write(s,body,n,()=>{if(done)return false;timer.refresh();return true}).catch(finish)
  })
 })
}
function failure(message){return Object.assign(Error(message),{checkpoint:true})}
async function get(id,name){
 const obj=catalog[id+'/'+name]
 if(!obj)throw failure('Missing file: '+name)
 for(const target of obj.locations){
  try{return await transfer(target,'get',obj)}catch{}
 }
 throw failure('Cannot read '+name+'. Reconnect a worker holding this file.')
}
async function put(job,name,data,meta={}){
 const {id}=job
 const obj={local:true,id,name,size:data.length,hash:hash(data),date:Date.now(),meta}
 const k=id+'/'+name,old=catalog[k]
 const category=name==='corpus.txt'?'data':'output'
 const deadline=Date.now()+90000
 const transient=/connection closed|disconnected|offline|timed out|ECONN|EHOST|ENET|socket|not connected|channel open failure|server unavailable|interrupted upload|tunnel closed/i
 // Retry the same content-addressed write only if no worker acknowledged it.
 const attempt=()=>Promise.allSettled(job.pins.map(async pin=>{
  try{
   const target=await localFolder(pin,category)
   await transfer(target,'put',obj,data)
   return target
  }catch(e){invalidate(pin);throw e}
 }))
 let writes=await attempt()
 while(job.active&&(autonomous.has(job)||Date.now()<deadline)&&writes.every(w=>w.status==='rejected')&&
       writes.some(w=>transient.test(w.reason?.message))){
  await new Promise(resolve=>setTimeout(resolve,3000))
  if(!job.active)break
  writes=await attempt()
 }
 obj.locations=writes.filter(w=>w.status==='fulfilled').map(w=>w.value)
 if(!obj.locations.length)throw failure('Cannot save '+name+' on the selected workers. '+(writes[0]?.reason.message||'No worker available'))
 job.storageWarning=obj.locations.length<job.pins.length?'Some workers could not save '+name+'. '+writes.find(w=>w.status==='rejected').reason.message:''
 if(old&&name!=='chat.json'){
  const known=new Set(obj.locations.map(t=>JSON.stringify(t)))
  obj.former=[...(old.former||[]),...old.locations].filter(t=>{
   const key=JSON.stringify(t)
   if(known.has(key))return false
   known.add(key)
   return true
  })
 }
 catalog[k]=obj
 try{disk.metadata('objects',catalog)}catch(e){if(old)catalog[k]=old;else delete catalog[k];throw e}
 if(old?.local&&old.hash!==obj.hash)for(const t of old.locations){
  if(obj.locations.some(x=>x.pin===t.pin&&x.drive===t.drive&&x.folder===t.folder))transfer(t,'remove',old).catch(()=>{})
 }
 return 'workers://'+k
}
async function deleteRuns(ids,exports,begin){
 const work=[],keys=[]
 for(const [key,obj] of Object.entries(catalog)){
  if(!ids.has(obj.id)||obj.name==='chat.json')continue
  keys.push(key)
  for(const target of [...obj.locations,...(obj.former||[])])work.push({target,obj})
 }
 for(const {id,pin,target} of exports){
  if(!ids.has(id))throw Error('Invalid export record')
  if(!target)invalidate(pin)
  work.push({target:target||await localFolder(pin,'models'),obj:{id,name:'exports'}})
 }
 for(const mode of ['checkRun','removeRun']){
  if(mode==='removeRun')begin()
  for(const {target,obj} of work){
   try{await transfer(target,mode,obj)}
   catch(e){
    const worker=nodes.find(n=>n.pin===target.pin)
    throw Error('Could not clean up '+(worker?.name||'a missing worker')+'. '+e.message+' Reconnect the worker and drive, then retry deletion.')
   }
  }
 }
 const next={...catalog}
 for(const key of keys)delete next[key]
 disk.metadata('objects',next)
 for(const key of keys)delete catalog[key]
}
module.exports={deleteRuns,localFolder,autonomous,init,invalidate,put,get,objects:()=>Object.values(catalog)}
