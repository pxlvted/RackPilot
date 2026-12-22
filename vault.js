// A paired controller can address only Rackpilot objects under validated drive folders.
const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto')
const inventory=require('./inventory')
async function volume(a,create){
 const {drive,folder}=a.target
 if(!drive||!folder)throw Error('Select a mounted drive and folder')
 const resolver=require('./storage').storage({home:require('./common').home,read:()=>({root:{drive,folder}})},inventory.drivePath,'vault')
 const row=(create?await resolver.prepare():await resolver.settings()).locations.root
 if(row.error)throw Error(row.error)
 return row.path
}
async function serve(stream,a){
 let tmp,handle
 try{
  const dir=await volume(a,a.mode==='put'||a.mode==='probe')
  if(a.mode==='probe')return stream.end('{"ok":true}\n')
  if(!/^[a-f0-9]{64}$/.test(a.hash)||!/^[a-f0-9-]{36}$/.test(a.id)||
    !['base.part','base.json','corpus.txt','model.pt','model.gguf','adapter_model.safetensors','adapter_config.json','checkpoint.json','chat.json'].includes(a.name))
   throw Error('Invalid storage object')
  const file=path.join(dir,a.id+'-'+a.hash+'-'+a.name)
  if(a.mode==='put'){
   if(!Number.isSafeInteger(a.size)||a.size<1||a.size>2147483647)throw Error('Invalid object size')
   tmp=file+'.'+crypto.randomUUID()+'.tmp'
   handle=await fs.open(tmp,'wx',0o600)
   const digest=crypto.createHash('sha256')
   let size=0
   await new Promise((resolve,reject)=>{
    const fail=()=>reject(Error('Interrupted upload'))
    stream.once('close',fail)
    stream.once('end',()=>{if(size!==a.size)fail()})
    stream.on('data',b=>{
     stream.pause()
     size+=b.length
     if(size>a.size)return fail()
     digest.update(b)
     handle.writeFile(b).then(()=>size===a.size?resolve():stream.resume(),reject)
    })
   })
   if(digest.digest('hex')!==a.hash)throw Error('Storage checksum mismatch')
   await handle.sync();await handle.close();handle=null
   await fs.rename(tmp,file);tmp=null
   return stream.end('{"ok":true}\n')
  }
  const stat=await fs.lstat(file)
  if(!stat.isFile()||stat.size!==a.size)throw Error('Missing or incomplete object')
  if(a.mode==='get'){
   const data=await fs.readFile(file)
   stream.write('{"ok":true}\n');await require('./bandwidth').write(stream,data);return stream.end()
  }
  if(a.mode==='remove')await fs.unlink(file)
  if(a.mode==='verify'){
   const hash=crypto.createHash('sha256')
   for await(const b of require('node:fs').createReadStream(file))hash.update(b)
   if(hash.digest('hex')!==a.hash)throw Error('Damaged replica')
  }
  stream.end('{"ok":true}\n')
 }catch(e){if(!stream.destroyed)stream.end(JSON.stringify({error:e.message})+'\n')}
 finally{if(handle)await handle.close().catch(()=>{});if(tmp)await fs.unlink(tmp).catch(()=>{})}
}
module.exports=serve
