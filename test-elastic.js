const {spawn,execFileSync}=require('child_process'),fs=require('fs'),os=require('os'),assert=require('assert')
const root=fs.mkdtempSync(os.tmpdir()+'/train-'),url='http://127.0.0.1:13580',children=[]
function launch(name,port,re){
 const p=spawn(process.execPath,[name+'.js'],{env:{...process.env,RACK_TEST_MODEL:require('path').resolve('.test-model'),RACK_HOME:root+'/'+port,BIND:'127.0.0.1',AGENT_PORT:String(port),PORT:'13580'}})
 p.on('error',e=>{throw e});children.push(p);p.stderr.pipe(process.stderr)
 return new Promise(resolve=>p.stdout.on('data',b=>{const m=b.toString().match(re);if(m)resolve(m[0])}))
}
async function api(op,args={}){return (await fetch(url+'/api',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})).json()}
async function test(){
 if(!fs.existsSync('.test-model/config.json'))execFileSync('python',['tiny_fixture.py','.test-model']);await launch('dashboard',13580,/http/)
 const pins=[]
 for(const port of [17951,17952]){
 const key=await launch('join-cluster',port,/127\.0\.0\.1:\d+\/\S+/)
 const {pin,error}=await api('pair',{key});assert(pin,error);pins.push(pin)
 }

 const args={pins,repo:'rackpilot/tiny-test',allowCPU:true,steps:25,text:'a b c '.repeat(100)}
 const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
 const remote=await require('./test-pool-helper')(api,root,pins)
 let r=await api('train',args),old=0,killed=false,status=''
 assert(r.active,r.error)
 while(r.active){
  await delay(35)
  r=await api('progress')
  assert(r.step>=old);old=r.step
  if(r.status!==status){console.log('train',r.status,r.step,r.reason);status=r.status}
  if(!killed&&r.step>=2){children[2].kill();killed=true;console.log('Lost worker at',r.step)}
 }
 assert.equal(r.status,'Completed');assert.equal(r.step,25);assert(r.recoveries>0);assert.equal(r.stages.length,1)
 execFileSync('python',['verify_adapter.py',remote('adapter')])
 async function add(port){
  const key=await launch('join-cluster',port,/127\.0\.0\.1:\d+\/\S+/)
  const {pin,error}=await api('pair',{key});assert(pin,error);return pin
 }
 const third=await add(17953)
 let s=await api('chat:load',{pins:[pins[0],third],repo:args.repo,allowCPU:true})
 const id=s.id
 async function waitFor(predicate){
  while(!predicate(s)){
   assert(s.active,JSON.stringify(s))
   await delay(35);s=await api('chat:state')
   if(status!==s.status){status=s.status;console.log('chat',status,s.tokens,s.reason)}
  }
 }
 await waitFor(s=>s.status==='Ready')
 s=await api('chat:send',{id,text:'a b c',temperature:0,maxTokens:128})
 await waitFor(s=>s.tokens>=2||s.status==='Ready')
 assert(s.tokens>=2,'Tiny model ended early')
 const prefix=s.messages[1].content
 children[3].kill()
 await waitFor(s=>s.recoveries>0&&s.status==='Ready')
 assert(s.messages[1].content.startsWith(prefix));assert.equal(s.messages.length,2)
 console.log('Recovered reply',s.tokens)
 const messages=s.messages
 await add(17954)
 await waitFor(s=>s.stages?.length===2&&s.status==='Ready')
 assert.deepEqual(s.messages,messages)
 assert.equal((await api('chat:unload',{id})).status,'Unloaded')
 console.log('Training, in-flight chat and hot-add recovery passed')
}
const timer=setTimeout(()=>{children.forEach(p=>p.kill());process.exit(1)},600000)
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timer);children.forEach(p=>p.kill())})



