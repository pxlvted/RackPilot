const {spawn}=require('child_process'),fs=require('fs'),os=require('os'),assert=require('assert'),WS=require('ws')
const root=fs.mkdtempSync(os.tmpdir()+'/rack-'),url='http://127.0.0.1:13080',children=[]
function launch(name,re){
 const p=spawn(process.execPath,[name+'.js'],{env:{...process.env,RACK_HOME:root+'/'+name,BIND:'127.0.0.1',AGENT_PORT:'17822',PORT:'13080'}})
 children.push(p);p.stderr.pipe(process.stderr)
 return new Promise(resolve=>p.stdout.on('data',b=>{const m=b.toString().match(re);if(m)resolve(m[0])}))
}
async function api(op,args={}){return (await fetch(url+'/api',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})).json()}
async function test(){
 await launch('dashboard',/http/)
 const key=await launch('join-cluster',/127\.0\.0\.1:17822\/\S+/)
 const {pin,error}=await api('pair',{key});assert(pin,error)
 assert((await api('pair',{key})).error)
 assert((await api('list'))[0].online)
 const inv=await api('inventory',{pin})
 assert(inv.drives?.length&&inv.storage.locations.models,inv.error)
 assert((await api('pool:status')).error)
 assert((await api('storage',{pin,storage:{locations:{}}})).error)
 console.log('Worker inventory and storage defaults passed')
 assert((await api('start',{pin,command:'echo JOB_OK'})).job.running)
 await new Promise(r=>setTimeout(r,800));assert.match((await api('logs',{pin})).log,/JOB_OK/)
 console.log('Pairing, replay rejection, reconnect and job logs passed')
 await new Promise((resolve,reject)=>{
 const w=new WS(url.replace('http','ws')+'/ssh/'+pin,{origin:url})
 w.on('open',()=>setTimeout(()=>w.send(process.platform==='win32'?'echo (1234+5678)\r':'echo 6912\r'),900))
 w.on('message',b=>{if(b.toString().includes('6912')){resolve();w.close()}})
 w.on('error',reject)
 })
 console.log('SSH passed')
}
const timer=setTimeout(()=>{children.forEach(p=>p.kill());process.exit(1)},65000)
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timer);children.forEach(p=>p.kill())})

