const {spawn,execFileSync}=require('child_process'),fs=require('fs'),os=require('os'),assert=require('assert')
const root=fs.mkdtempSync(os.tmpdir()+'/train-'),url='http://127.0.0.1:13680',children=[]
function launch(name,port,re){
 const p=spawn(process.execPath,[name+'.js'],{env:{...process.env,RACK_HOME:root+'/'+port,BIND:'127.0.0.1',AGENT_PORT:String(port),PORT:'13680'}})
 children.push(p);p.stderr.pipe(process.stderr)
 return new Promise(resolve=>p.stdout.on('data',b=>{const m=b.toString().match(re);if(m)resolve(m[0])}))
}
async function api(op,args={}){return (await fetch(url+'/api',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})).json()}
async function test(){
 await launch('dashboard',13680,/http/)
 const pins=[]
 for(const port of [17961,17962]){
 const key=await launch('join-cluster',port,/127\.0\.0\.1:\d+\/\S+/)
 const {pin,error}=await api('pair',{key});assert(pin,error);pins.push(pin)
 }

 const args={pins,steps:180,text:'Worker growth test. '.repeat(100)}
 const remote=await require('./test-pool-helper')(api,root,pins)
 let r=await api('train',args),added=false,lost=false,step=0,prev=''
 while(r.active){
  await new Promise(resolve=>setTimeout(resolve,80))
  r=await api('progress')
  assert(r.step>=step);step=r.step
  const status=r.status+' '+r.pins.length
  if(status!==prev){console.log(status,step,r.reason);prev=status}
  if(step>=2&&!added){
   const key=await launch('join-cluster',17963,/127\.0\.0\.1:\d+\/\S+/)
   assert((await api('pair',{key})).pin);added=true
  }
  if(r.pins.length===3&&r.status==='Training'&&!lost){
   children[1].kill();lost=true
  }
 }
 assert.equal(r.status,'Completed')
 assert(lost&&r.recoveries>=2&&r.step===args.steps)
 console.log('Training hot-add and leader loss passed')
}
const timer=setTimeout(()=>{children.forEach(p=>p.kill());process.exit(1)},350000)
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timer);children.forEach(p=>p.kill())})
