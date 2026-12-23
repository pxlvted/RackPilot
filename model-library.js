const {spawn}=require('node:child_process'),path=require('node:path')
let last=null
function invoke(env,args,progress){
 return new Promise((resolve,reject)=>{
  const child=spawn(process.env.RACK_PYTHON||(process.platform==='win32'?'python':'python3'),
   ['-u',path.join(__dirname,'model_library.py'),...args],{env,windowsHide:true,stdio:['ignore','pipe','ignore']})
  child.on('error',()=>reject(Error('Cannot start the worker Python interpreter')))
  let buffer='',result
  child.stdout.setEncoding('utf8').on('data',chunk=>{
   buffer+=chunk
   let index
   while((index=buffer.indexOf('\n'))!==-1){
    const line=buffer.slice(0,index)
    buffer=buffer.slice(index+1)
    try{result=JSON.parse(line);if(progress&&result.file)progress(result)}catch{}
   }
  })
  child.on('close',code=>{
   if(code||result?.error)return reject(Error(result?.error||'Worker model operation failed'))
   resolve(result)
  })
 })
}
async function library(a,env,job){
 if(a.op==='model:describe')return invoke(env,['describe',a.repo,a.revision||'main',a.localOnly?'local':'online'])
 if(a.op==='models:list'){
  const rows=await invoke(env,['list'])
  if(!Array.isArray(rows))throw Error('Unable to read model cache')
  return {rows,task:last}
 }
 if(a.op==='models:delete'){
  try{
   if(!/^[a-f0-9]{64}$/.test(a.key)||typeof a.repo!=='string')throw Error('Select a model first')
   await invoke(env,['delete',a.repo,a.key])
   if(last?.repo===a.repo)last=null
   return {deleted:true}
  }finally{job.running=false}
 }
 if(typeof a.repo!=='string'||!/^[\w-][\w.-]*\/[\w-][\w.-]*$/.test(a.repo)||a.repo.length>160||a.repo.includes('..')||a.repo.includes('--')){
  job.running=false;throw Error('Enter a Hugging Face owner/model ID')
 }
 const task=last={repo:a.repo,status:'Downloading',active:true}
 invoke(env,['download',a.repo],p=>Object.assign(task,p)).then(()=>{
  task.status='Downloaded';job.exit=0
 }).catch(e=>{task.status=e.message;job.exit=1}).finally(()=>{task.active=false;job.running=false})
 return {task}
}
module.exports=library
