// Only reachable on an authenticated SSH session. Never accept destination paths.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {home}=require('./common')
module.exports=function receive(stream,a,job,log){
 let chunks=[],length=0,done=false,launched=false
 const timer=setTimeout(()=>fail('Transfer timed out'),90000)
 function fail(reason){
  if(done)return
  done=true;clearTimeout(timer)
  job.running=false;job.exit=1;log(reason)
  if(!stream.destroyed)stream.end(JSON.stringify({error:reason}))
 }
 stream.once('close',()=>{if(!launched)fail('Transfer interrupted')})
 if(!Number.isSafeInteger(a.size)||a.size<1||a.size>16000000)return fail('Invalid update size')
 if(!Number.isSafeInteger(a.offset)||a.offset<1||a.offset>=a.size)return fail('Invalid update boundary')
 stream.on('data',b=>{
  if(done||launched)return
  length+=b.length
  if(length>a.size)return fail('Oversized update')
  chunks.push(b)
  if(length!==a.size)return
  try{
   const bytes=Buffer.concat(chunks)
   if(crypto.createHash('sha256').update(bytes).digest('hex')!==a.digest)throw Error('Update checksum mismatch')
   if(crypto.createHash('sha256').update(bytes.subarray(a.offset)).digest('hex')!==a.sha)throw Error('Worker checksum mismatch')
   const dir=fs.mkdtempSync(path.join(home,'update-'))
   const helper=path.join(dir,'update-worker.cjs'),bundle=path.join(dir,'join-cluster.js')
   fs.writeFileSync(helper,bytes.subarray(0,a.offset),{mode:0o600})
   fs.writeFileSync(bundle,bytes.subarray(a.offset),{mode:0o600})
   const managed=process.env.RACK_SERVICE==='1'&&process.platform==='linux'
   const child=require('node:child_process').spawn(process.execPath,[helper,bundle,a.sha],{
    detached:true,windowsHide:true,stdio:managed?['ignore','ignore','pipe','ipc']:['ignore','ignore','pipe']})
   launched=true;clearTimeout(timer)
   job.process=child
   let error=''
   if(managed)child.once('message',message=>{
    // The verified helper has already atomically replaced the launcher.
    // Exit nonzero for systemd Restart=on-failure and Docker unless-stopped.
    if(!done&&message?.restart===true&&job.running&&job.process===child)process.exit(1)
   })
   child.stderr.on('data',b=>error=(error+b).slice(-1000))
   child.on('error',e=>fail(e.message))
   child.on('close',(code,signal)=>fail(error||'Update helper stopped before restart ('+(signal||'exit '+code)+')'))
   stream.write(JSON.stringify({staged:true})+'\n')
  }catch(e){fail(e.message)}
 })
}
