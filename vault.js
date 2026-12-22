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
// Only unlink run-owned, regular files. Retrying after a partial cleanup is safe.
async function cleanRun(root,a){
 if(!/^[a-f0-9-]{36}$/.test(a.id))throw Error('Invalid run')
 const remove=a.mode==='removeRun'
 const device=(await fs.stat(root)).dev
 let dir=root,files
 if(a.name==='exports'){
  for(const part of ['rackpilot-exports',a.id]){
   dir=path.join(dir,part)
   const stat=await fs.lstat(dir).catch(e=>{if(e.code!=='ENOENT')throw e})
   if(!stat)return
   if(!stat.isDirectory()||stat.isSymbolicLink()||stat.dev!==device)throw Error('Unsafe export directory')
  }
  files=(await fs.readdir(dir)).filter(f=>['F16.gguf','Q4_K_M.gguf','Q8_0.gguf'].includes(f))
 }else{
  if(!['corpus.txt','checkpoint.json','model.pt','model.gguf','adapter_model.safetensors','adapter_config.json'].includes(a.name))
   throw Error('Invalid run file')
  files=(await fs.readdir(dir)).filter(f=>f.startsWith(a.id+'-')&&/^[a-f0-9]{64}$/.test(f.slice(37,101))&&f.slice(101)==='-'+a.name)
 }
 for(const name of files){
  const file=path.join(dir,name)
  const stat=await fs.lstat(file)
  if(!stat.isFile()||stat.dev!==device)throw Error('Unsafe training file')
  if(remove)await fs.unlink(file)
 }
 if(remove&&a.name==='exports')await fs.rmdir(dir).catch(e=>{if(!['ENOENT','ENOTEMPTY'].includes(e.code))throw e})
}
async function serve(stream,a){
 let tmp,handle
 try{
  const dir=await volume(a,a.mode==='put'||a.mode==='probe')
  if(a.mode==='checkRun'||a.mode==='removeRun'){
   await cleanRun(dir,a)
   return stream.end(JSON.stringify({ok:true,cleanup:true})+'\n')
  }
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
