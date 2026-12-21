const {spawn,execFileSync}=require('child_process'),fs=require('fs'),os=require('os'),assert=require('assert')
const root=fs.mkdtempSync(os.tmpdir()+'/train-'),url='http://127.0.0.1:14080',children=[]
let controller;function launch(name,port,re){
 const p=spawn(process.execPath,[name+'.js'],{env:{...process.env,RACK_HOME:root+'/'+port,BIND:'127.0.0.1',AGENT_PORT:String(port),PORT:'14080'}})
 children.push(p);p.stderr.pipe(process.stderr)
 return new Promise(resolve=>p.stdout.on('data',b=>{const id=b.toString().match(/controller PID (\d+)/);if(id)controller=Number(id[1]);const m=b.toString().match(re);if(m)resolve(m[0])}))
}
async function api(op,args={}){return (await fetch(url+'/api',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})).json()}
async function test(){
 await launch('supervisor',14080,/http/)
 const pins=[]
 for(const port of [18021,18022]){
 const key=await launch('join-cluster',port,/127\.0\.0\.1:\d+\/\S+/)
 const {pin,error}=await api('pair',{key});assert(pin,error);pins.push(pin)
 }

 const args={pins,steps:80,text:'Disk recovery test. '.repeat(100)}
 const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
 async function restart(){
  const old=controller
  assert(old>0)
  const listening=new Promise(resolve=>children[0].stdout.on('data',b=>{if(b.toString().includes(url))resolve()}))
  process.kill(old)
  await listening
  assert.notEqual(controller,old)
 }
 const remote=await require('./test-pool-helper')(api,root,pins)
 let r=await api('train',args)
 assert(r.active,r.error)
 let crashed=false,step=0
 while(r.active){
  await wait(100)
  r=await api('progress')
  assert(r.step>=step)
  step=r.step
  if(!crashed&&step>=3){
   console.log('Killing controller at step',step)
   await restart()
   r=await api('progress')
   for(let i=0;i<100&&!r.restored;i++){await wait(100);r=await api('progress')}
   assert(r.restored&&r.step>=step)
   crashed=true
   console.log('Supervisor restored step',r.step)
  }
 }
 assert(crashed&&r.status==='Completed'&&r.step===80)
 execFileSync('python',['trainer.py',remote('model.pt'),'Hello'],{env:{...process.env,PYTHONIOENCODING:'utf-8'}})
 console.log('GRU restored and exported')
 const next=await api('train',args)
 assert.equal((await api('cancel',{id:next.id})).status,'Stopped')
 await restart()
 assert.equal((await api('progress')).status,'Stopped')
 console.log('Cancel survived restart')
}
function cleanup(){
 children.forEach(p=>p.kill())
 if(controller)try{process.kill(controller)}catch{}
}
const timer=setTimeout(()=>{cleanup();process.exit(1)},350000)
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timer);cleanup()})
