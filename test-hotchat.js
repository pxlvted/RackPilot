const {spawn,execFileSync}=require('child_process'),fs=require('fs'),os=require('os'),assert=require('assert')
const root=fs.mkdtempSync(os.tmpdir()+'/train-'),url='http://127.0.0.1:13880',children=[]
function launch(name,port,re){
 const p=spawn(process.execPath,[name+'.js'],{env:{...process.env,RACK_TEST_MODEL:require('path').resolve('.test-model'),RACK_HOME:root+'/'+port,BIND:'127.0.0.1',AGENT_PORT:String(port),PORT:'13880'}})
 p.on('error',e=>{throw e});children.push(p);p.stderr.pipe(process.stderr)
 return new Promise(resolve=>p.stdout.on('data',b=>{const m=b.toString().match(re);if(m)resolve(m[0])}))
}
async function api(op,args={}){return (await fetch(url+'/api',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})).json()}
async function test(){
 if(!fs.existsSync('.test-model/config.json'))execFileSync('python',['tiny_fixture.py','.test-model']);await launch('dashboard',13880,/http/)
 const pins=[]
 for(const port of [17981,17982]){
 const key=await launch('join-cluster',port,/127\.0\.0\.1:\d+\/\S+/)
 const {pin,error}=await api('pair',{key});assert(pin,error);pins.push(pin)
 }

 async function add(port){
  const key=await launch('join-cluster',port,/127\.0\.0\.1:\d+\/\S+/)
  const {pin,error}=await api('pair',{key});assert(pin,error);return pin
 }
 const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms)); let status=''
 const remote=await require('./test-pool-helper')(api,root,pins)
 let s=await api('chat:load',{pins,repo:'rackpilot/tiny-test',allowCPU:true})
 const id=s.id
 async function waitFor(predicate){
  while(!predicate(s)){
   assert(s.active,JSON.stringify(s))
   await delay(35);s=await api('chat:state')
   if(status!==s.status){status=s.status;console.log('chat',status,s.tokens,s.reason)}
  }
 }
 await waitFor(s=>s.status==='Ready')
 s=await api('chat:send',{id,text:'a b c',temperature:0,maxTokens:16})
 await waitFor(s=>s.status==='Ready')
 assert.equal(s.messages.length,2)
 const messages=s.messages
 await add(17984)
 await waitFor(s=>s.stages?.length===3&&s.status==='Ready')
 assert.deepEqual(s.messages,messages)
 assert.equal((await api('chat:unload',{id})).status,'Unloaded')
 console.log('Chat hot-add passed')
}
const timer=setTimeout(()=>{children.forEach(p=>p.kill());process.exit(1)},600000)
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timer);children.forEach(p=>p.kill())})




