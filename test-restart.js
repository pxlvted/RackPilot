const {spawn,execFileSync}=require('child_process'),fs=require('fs'),os=require('os'),assert=require('assert')
const root=fs.mkdtempSync(os.tmpdir()+'/train-'),url='http://127.0.0.1:13980',children=[]
function launch(name,port,re){
 const p=spawn(process.execPath,[name+'.js'],{env:{...process.env,RACK_TEST_MODEL:root+'/fixture',HF_HUB_CACHE:root+'/'+port+'/hub',RACK_HOME:root+'/'+port,BIND:'127.0.0.1',AGENT_PORT:String(port),PORT:'13980'}})
 p.on('error',e=>{throw e});children.push(p);p.stderr.pipe(process.stderr)
 return new Promise(resolve=>p.stdout.on('data',b=>{const m=b.toString().match(re);if(m)resolve(m[0])}))
}
async function api(op,args={}){return (await fetch(url+'/api',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})).json()}
async function test(){
 if(!fs.existsSync('.test-model/config.json'))execFileSync('python',['tiny_fixture.py','.test-model']);fs.cpSync('.test-model',root+'/fixture',{recursive:true});await launch('dashboard',13980,/http/)
 const pins=[]
 for(const port of [17991,17992]){
 const key=await launch('join-cluster',port,/127\.0\.0\.1:\d+\/\S+/)
 const {pin,error}=await api('pair',{key});assert(pin,error);pins.push(pin)
 }


 const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
 let controller=children[0]
 async function crash(){
  await new Promise(resolve=>{controller.once('exit',resolve);controller.kill()})
  await launch('dashboard',13980,/http/)
  controller=children.at(-1)
 }
 async function until(op,check){
  let last=''
  for(let i=0;i<3000;i++){
   const r=await api(op)
   if(r.status!==last){console.log(op,r.status,r.step??r.tokens,r.reason||'');last=r.status}
   if(check(r))return r
   assert(r.active,JSON.stringify(r))
   await delay(60)
  }
  throw Error('Timed out')
 }
 const remote=await require('./test-pool-helper')(api,root,pins)
 const path=require('path')
 const repo='rackpilot/tiny-test'
 const train=await api('train',{pins,repo,steps:45,text:'a b c '.repeat(100),allowCPU:true})
 assert(train.active,train.error)
 const before=await until('progress',r=>r.step>=2)
 assert(before.step<45)
 await crash()
 const after=await until('progress',s=>s.restored)
 assert(after.restored&&after.id===before.id&&after.step>=before.step)
 const result=await until('progress',r=>r.status==='Completed')
 assert.equal(result.step,45)
 assert.equal(fs.readFileSync(remote('corpus.txt',1),'utf8'),'a b c '.repeat(100))
 const verify=path.join(root,'verify');fs.mkdirSync(verify)
 for(const file of ['adapter_model.safetensors','adapter_config.json']){
  assert.deepEqual(fs.readFileSync(remote(file)),fs.readFileSync(remote(file,1)))
  fs.copyFileSync(remote(file,1),path.join(verify,file))
 }
 assert((await api('chat:adapters')).some(x=>x.id===result.id))
 execFileSync('python',['verify_adapter.py',verify])
 console.log('LoRA resumed and exported')
 assert(!fs.existsSync(root+'/13980/models')&&!fs.existsSync(root+'/13980/data'))
 await delay(1200)
 const c=await api('chat:load',{pins,repo,adapter:result.id,allowCPU:true})
 assert(c.active,c.error)
 const id=c.id
 await until('chat:state',s=>s.status==='Ready')
 await api('chat:send',{id,text:'a b c',temperature:0,maxTokens:96})
 const partial=await until('chat:state',s=>s.tokens>=2)
 assert.equal(partial.status,'Generating')
 await crash()
 const restored=await until('chat:state',s=>s.restored)
 assert(restored.restored&&restored.id===id&&restored.tokens>=partial.tokens)
 const reply=await until('chat:state',s=>s.status==='Ready')
 assert.equal(reply.messages.length,2)
 assert(reply.messages[1].content.startsWith(partial.messages[1].content))
 assert(reply.tokens>partial.tokens)
 console.log('Reply resumed',partial.tokens,reply.tokens)
 await crash()
 const idle=await until('chat:state',s=>s.status==='Ready')
 assert.deepEqual(idle.messages,reply.messages)
 assert.equal((await api('chat:unload',{id})).status,'Unloaded')
 await crash()
 assert.equal((await api('chat:state')).status,'Unloaded')
 assert.equal((await api('progress')).status,'Completed')
 console.log('Idle hosting restored. Explicit unload and completed training stayed stopped.')
}
const timer=setTimeout(()=>{children.forEach(p=>p.kill());process.exit(1)},650000)
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timer);children.forEach(p=>p.kill())})

