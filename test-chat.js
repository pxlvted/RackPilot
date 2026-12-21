const {spawn,execFileSync}=require('child_process'),fs=require('fs'),os=require('os'),assert=require('assert')
const solo=process.argv.includes('--solo')
const root=fs.mkdtempSync(os.tmpdir()+'/train-'),url='http://127.0.0.1:13180',children=[]
function launch(name,port,re){
 const p=spawn(process.execPath,[name+'.js'],{env:{...process.env,RACK_TEST_MODEL:require('path').resolve('.test-model'),RACK_HOME:root+'/'+port,BIND:'127.0.0.1',AGENT_PORT:String(port),PORT:'13180'}})
 children.push(p);p.stderr.pipe(process.stderr)
 return new Promise(resolve=>p.stdout.on('data',b=>{const m=b.toString().match(re);if(m)resolve(m[0])}))
}
async function api(op,args={}){return (await fetch(url+'/api',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})).json()}
async function test(){
 if(!process.argv[2]||solo)execFileSync('python',['tiny_fixture.py','.test-model']);await launch('dashboard',13180,/http/)
 const pins=[]
 for(const port of solo?[17921]:[17921,17922]){
 const key=await launch('join-cluster',port,/127\.0\.0\.1:\d+\/\S+/)
 const {pin,error}=await api('pair',{key});assert(pin,error);pins.push(pin)
 }
 const args={pins,repo:(!solo&&process.argv[2])||'rackpilot/tiny-test',allowCPU:true,steps:3,text:'a b c '.repeat(100)}
 assert((await api('train',{...args,pins:[pins[0],pins[0]]})).error)
 assert((await api('train',{...args,pins:[]})).error)
 assert((await api('chat:load',{pins:[],repo:args.repo})).error)
 const remote=await require('./test-pool-helper')(api,root,pins)
 let r=await api('train',args);assert(r.active,r.error)
 while(r.active){await new Promise(resolve=>setTimeout(resolve,500));r=await api('progress');if(r.status!=='Checking model and tokenizer')console.log(r.status,r.step,r.loss,r.reason||'')}
 assert.equal(r.status,'Completed');assert.equal(r.devices.length,pins.length)
 console.log(execFileSync('python',['verify_adapter.py',remote('adapter')],{encoding:'utf8',env:{...process.env,PYTHONIOENCODING:'utf-8'}}).slice(0,60))
 await new Promise(resolve=>setTimeout(resolve,1200))
 const adapters=await api('chat:adapters')
 assert.equal(adapters.length,1)
 let state=await api('chat:load',{pins,adapter:adapters[0].id,allowCPU:true})
 const id=state.id
 async function ready(){
  while(state.active&&state.status!=='Ready'){
   await new Promise(resolve=>setTimeout(resolve,500))
   state=await api('chat:state')
  }
  assert.equal(state.status,'Ready',JSON.stringify(state))
 }
 await ready()
 assert.equal(state.stages.length,pins.length)
 console.log(state.stages)
 for(const text of ['a b c','b c a']){
  state=await api('chat:send',{id,text,temperature:0,maxTokens:8})
  await ready()
  console.log(state.tokens,state.messages.at(-1),state.reason)
 }
 assert.equal(state.messages.length,4)
 assert.equal((await api('chat:clear',{id})).messages.length,0)
 assert.equal((await api('chat:unload',{id})).status,'Unloaded')
 console.log('Adapter inference, two turns, clear and unload passed')
}
const timer=setTimeout(()=>{children.forEach(p=>p.kill());process.exit(1)},350000)
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timer);children.forEach(p=>p.kill())})



