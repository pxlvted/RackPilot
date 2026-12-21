const {spawn,execFileSync}=require('child_process'),fs=require('fs'),os=require('os'),assert=require('assert')
const root=fs.mkdtempSync(os.tmpdir()+'/train-'),url='http://127.0.0.1:13180',children=[]
function launch(name,port,re){
 const p=spawn(process.execPath,[name+'.js'],{env:{...process.env,RACK_TEST_MODEL:require('path').resolve('.test-model'),RACK_HOME:root+'/'+port,BIND:'127.0.0.1',AGENT_PORT:String(port),PORT:'13180'}})
 children.push(p);p.stderr.pipe(process.stderr)
 return new Promise(resolve=>p.stdout.on('data',b=>{const m=b.toString().match(re);if(m)resolve(m[0])}))
}
async function api(op,args={}){return (await fetch(url+'/api',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})).json()}
async function test(){
 if(!process.argv[2])execFileSync('python',['tiny_fixture.py','.test-model']);await launch('dashboard',13180,/http/)
 const pins=[]
 for(const port of [17921,17922]){
 const key=await launch('join-cluster',port,/127\.0\.0\.1:\d+\/\S+/)
 const {pin,error}=await api('pair',{key});assert(pin,error);pins.push(pin)
 }
 const args={pins,repo:process.argv[2]||'rackpilot/tiny-test',allowCPU:true,steps:3,text:'a b c '.repeat(100)}
 assert((await api('train',{...args,pins:[pins[0],pins[0]]})).error)
 const remote=await require('./test-pool-helper')(api,root,pins)
 let r=await api('train',args);assert(r.active,r.error)
 while(r.active){await new Promise(resolve=>setTimeout(resolve,500));r=await api('progress');if(r.status!=='Checking model and tokenizer')console.log(r.status,r.step,r.loss,r.reason||'')}
 assert.equal(r.status,'Completed');assert.equal(r.devices.length,2)
 console.log(execFileSync('python',['verify_adapter.py',remote('adapter')],{encoding:'utf8',env:{...process.env,PYTHONIOENCODING:'utf-8'}}).slice(0,60))
 const second=await api('train',args)
 assert.equal((await api('cancel',{id:second.id})).status,'Stopped')
}
const timer=setTimeout(()=>{children.forEach(p=>p.kill());process.exit(1)},350000)
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timer);children.forEach(p=>p.kill())})


