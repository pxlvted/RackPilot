const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict')
const {spawn}=require('node:child_process'),delay=require('node:timers/promises').setTimeout
const root=fs.mkdtempSync(path.join(os.tmpdir(),'rack-updates-')),url='http://127.0.0.1:13773'
const children=[],homes=[]
function launch(file,home,re,env={}){
 const child=spawn(process.execPath,[file],{env:{...process.env,RACK_HOME:home,BIND:'127.0.0.1',PORT:'13773',...env},windowsHide:true})
 children.push(child)
 child.stderr.pipe(process.stderr)
 return new Promise((resolve,reject)=>{
  child.on('exit',code=>reject(Error('Exited '+code)))
  child.stdout.on('data',b=>{const m=String(b).match(re);if(m)resolve(m[0])})
 })
}
async function api(op,args={}){
 const r=await fetch(url+'/api',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})
 const data=await r.json();assert(!data.error,data.error);return data
}
async function test(){
 await launch('controller/dashboard.js',path.join(root,'controller'),/http/)
 for(const [i,version] of [null,'older'].entries()){
  const home=path.join(root,'test'+i),file=path.join(home,'join-cluster.js')
  fs.mkdirSync(home);homes.push(home)
  const bundle=fs.readFileSync('dist/join-cluster.js','utf8')
  fs.writeFileSync(file,bundle.replace("require(path.join(dir,'agent.js'))","fs.writeFileSync(path.join(dir,'worker-version.json'),'"+JSON.stringify(version)+"');require(path.join(dir,'agent.js'))"))
  const hook=path.join(home,'hook.cjs')
  fs.writeFileSync(hook,"if(process.argv[1]===require('path').join(__dirname,'join-cluster.js'))require('fs').writeFileSync(require('path').join(__dirname,'pid'),String(process.pid))")
  const key=await launch(file,home,/127\.0\.0\.1:\d+\/\S+/,{AGENT_PORT:String(18773+i),NODE_OPTIONS:'--require="'+hook.split(path.sep).join('/')+'"'})
  await api('pair',{key})
 }
 const {pin}=(await api('list'))[0]
 await api('start',{pin,command:'node -e "setTimeout(()=>{},4000)"'})
 let result=await api('updates:start')
 async function wait(){
  let last=''
  while(result.active){
   await delay(1200)
   result=await api('updates:status')
   const msg=result.items.map(x=>x.status+' '+x.detail).join(', ')
   if(msg!==last){console.log(msg);last=msg}
  }
 }
 await wait()
 assert.equal(result.items[0].status,'Busy')
 assert.equal(result.items[1].status,'Updated')
 await delay(4000)
 result=await api('updates:start');await wait()
 assert.equal(result.items[0].status,'Updated')
 assert.equal(result.items[1].status,'Current')
 assert((await api('list')).every(n=>n.online&&n.workerVersion===require('../worker/worker-version.json')))
 console.log('Legacy and direct update, busy skip, reconnect and version checks passed')
}
function cleanup(){
 for(const child of children)if(child.exitCode===null&&!child.signalCode)child.kill()
 for(const home of homes)try{const pid=Number(fs.readFileSync(path.join(home,'pid')));if(pid>1&&!children.some(c=>c.pid===pid))process.kill(pid)}catch{}
}
const timeout=setTimeout(()=>{cleanup();process.exit(1)},240000)
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timeout);cleanup()})

