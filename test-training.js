const {spawn,execFileSync}=require('child_process'),fs=require('fs'),os=require('os'),assert=require('assert')
const root=fs.mkdtempSync(os.tmpdir()+'/train-'),url='http://127.0.0.1:13180',children=[]
function launch(name,port,re){
 const p=spawn(process.execPath,[name+'.js'],{env:{...process.env,RACK_HOME:root+'/'+port,BIND:'127.0.0.1',AGENT_PORT:String(port),PORT:'13180'}})
 children.push(p);p.stderr.pipe(process.stderr)
 return new Promise(resolve=>p.stdout.on('data',b=>{const m=b.toString().match(re);if(m)resolve(m[0])}))
}
async function api(op,args={}){return (await fetch(url+'/api',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})).json()}
async function test(){
 await launch('dashboard',13180,/http/)
 const pins=[]
 for(const port of process.argv.includes('--solo')?[17921]:[17921,17922]){
 const key=await launch('join-cluster',port,/127\.0\.0\.1:\d+\/\S+/)
 const {pin,error}=await api('pair',{key});assert(pin,error);pins.push(pin)
 }
 const args={pins,steps:12,text:'Hello from the cluster. '.repeat(100)}
 assert((await api('train',{...args,pins:[pins[0],pins[0]]})).error)
 const remote=await require('./test-pool-helper')(api,root,pins)
 let r=await api('train',args);assert(r.active,r.error)
 while(r.active){await new Promise(resolve=>setTimeout(resolve,500));r=await api('progress');console.log(r.status,r.step,r.loss,r.reason||'')}
 assert.equal(r.status,'Completed');assert.equal(r.devices.length,pins.length)
 console.log(execFileSync('python',['trainer.py',remote('model.pt'),'Hello'],{encoding:'utf8',env:{...process.env,PYTHONIOENCODING:'utf-8'}}).slice(0,60))
 if(pins.length===1){assert.equal(fs.readFileSync(remote('corpus.txt'),'utf8'),args.text);return}
 assert.deepEqual(fs.readFileSync(remote('model.pt')),fs.readFileSync(remote('model.pt',1)))
 assert.equal(fs.readFileSync(remote('corpus.txt',1),'utf8'),args.text)
 console.log('Each compute worker saved the model and corpus')
 const second=await api('train',args)
 assert.equal((await api('cancel',{id:second.id})).status,'Stopped')
}
const timer=setTimeout(()=>{children.forEach(p=>p.kill());process.exit(1)},150000)
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timer);children.forEach(p=>p.kill())})
