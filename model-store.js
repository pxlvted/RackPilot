const {read,save}=require('./common')
const open=require('./channel')
const config=read('model-store.json',{pin:'',keep:[]})
function settings(nodes,pin){
 const store=nodes.find(n=>n.pin===config.pin)
 return {pin:config.pin,name:store?.name,keep:config.keep.includes(pin)}
}
function configure(nodes,n,a){
 if(typeof a.keep!=='boolean'&&typeof a.server!=='boolean')throw Error('Choose model storage settings')
 const next={pin:config.pin,keep:config.keep.filter(pin=>pin!==n.pin)}
 if(a.server===true)next.pin=n.pin
 else if(a.server===false&&next.pin===n.pin)next.pin=''
 if(a.keep===true||a.keep===undefined&&config.keep.includes(n.pin))next.keep.push(n.pin)
 save('model-store.json',next)
 Object.assign(config,next)
 return settings(nodes,n.pin)
}
function server(nodes){
 if(!config.pin)return null
 const node=nodes.find(n=>n.pin===config.pin)
 if(!node)throw Error('Choose a new model storage server.')
 return node
}
async function distribute(run,store,active,workers,connect,sessions,probe,boundary){
 run.status='Checking model storage'
 const targets=[...new Set([store,...active])]
 const reports=await Promise.all(targets.map(n=>probe(n,{op:'status'})))
 if(reports.some(r=>!r.modelRelay))throw Error('Update the storage server and compute workers for model sharing.')
 const sourceSessions=new Set()
 const linked={add(c){sessions.add(c);sourceSessions.add(c)}}
 try{
  const request=await open(store,run,connect,linked,null,'source',reports[0].resumable)
  run.status='Preparing model on '+store.name
  const {files,revision}=await request({op:'resolve',repo:run.repo,revision:run.revision})
  boundary()
  if(!files||!revision||run.revision&&revision!==run.revision)throw Error('Storage server returned an invalid revision')
  run.revision=revision
  const copies=[]
  for(const [i,n] of active.entries()){
   const worker=workers[i]
   const {ready}=await worker({op:'snapshot',action:'borrow',repo:run.repo,revision,files,keep:n===store||config.keep.includes(n.pin)})
   if(!ready)copies.push(worker)
  }
  if(!copies.length)return
  const total=Object.values(files).reduce((sum,n)=>sum+n,0)
  let done=0
  for(const [name,size] of Object.entries(files)){
   let offset=0
   do{
    boundary()
    run.status='Copying model · '+Math.floor(100*done/Math.max(total,1))+'%'
    const {data}=await request({op:'read',name,offset})
    const bytes=Buffer.byteLength(data,'base64')
    if((!bytes&&size)||offset+bytes>size)throw Error('Storage model changed during transfer')
    await Promise.all(copies.map(w=>w({op:'snapshot',action:'write',name,offset,data})))
    offset+=bytes;done+=bytes
   }while(offset<size)
  }
  await Promise.all(copies.map(w=>w({op:'snapshot',action:'finish'})))
 }finally{
  for(const c of sourceSessions){sessions.delete(c);c.end()}
 }
}
module.exports={settings,configure,server,distribute}
