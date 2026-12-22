const path=require('path'),{spawn}=require('child_process'),fs=require('fs'),os=require('os'),assert=require('assert')

const root=fs.mkdtempSync(os.tmpdir()+'/train-'),url='http://127.0.0.1:13973',children=[]
function launch(name,port,re){
 const p=spawn(process.execPath,[name+'.js'],{env:{...process.env,HF_HUB_CACHE:root+'/'+port+'/hub',RACK_HOME:root+'/'+port,BIND:'127.0.0.1',AGENT_PORT:String(port),PORT:'13973'}})
 p.once('exit',code=>{if(code)console.log(name,code)})
 children.push(p);p.stderr.pipe(process.stderr)
 return new Promise(resolve=>p.stdout.on('data',b=>{const m=b.toString().match(re);if(m)resolve(m[0])}))
}
let cookie=''
async function api(op,args={}){
 const response=await fetch(url+'/api',{method:'POST',headers:{cookie,origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})
 cookie=response.headers.get('set-cookie')?.split(';')[0]||cookie
 return response.json()
}
async function test(){
 process.env.RACK_HOME=path.join(root,'13973')
 const {keys,save,hash}=require('./common'),{utils}=require('ssh2')
 const controller=keys('controller'),nodes=[]
 const pins=[]
 for(const port of [18973]){
  fs.mkdirSync(path.join(root,String(port)))
  const host=utils.generateKeyPairSync('ed25519')
  const pin=hash(utils.parseKey(host.public).getPublicSSH())
  fs.writeFileSync(path.join(root,String(port),'host'),JSON.stringify(host))
  fs.writeFileSync(path.join(root,String(port),'owner'),JSON.stringify(controller.public))
  nodes.push({pin,host:'127.0.0.1',port,name:'Fixture '+port})
  pins.push(pin)
  await launch('join-cluster',port,/Rackpilot agent/)
 }
 save('nodes',nodes)
 await launch('dashboard',13973,/http/)
 assert.deepEqual(await api('auth:setup',{name:'fixture',password:require('crypto').randomUUID()}),{})
 async function until(op,status){
  let previous
  for(;;){
   await new Promise(resolve=>setTimeout(resolve,300))
   const s=await api(op)
   if(previous!==s.status){previous=s.status;console.log(previous,s.reason||'')}
   if(s.status===status)return s
   assert(s.active,s.error||s.reason||s.status)
  }
 }
 for(const scratch of ['q4',undefined]){
  const run=await api('train',{pins,scratch,steps:1,name:'Fixture',text:'Hello world '.repeat(12)})
  assert(run.active,run.error)
  await until('progress','Completed')
  await new Promise(resolve=>setTimeout(resolve,1200))
  const item=(await api('chat:adapters')).find(m=>m.id===run.id)
  assert.equal(item.title,'Fixture')
  assert.equal(item.format,scratch?'gguf':'pt')
  const next=await api('train',{pins,scratch,parent:item.id,steps:1,name:'Fixture',text:'Additional data '.repeat(12)})
  assert(next.active,next.error)
  const completed=await until('progress','Completed')
  assert.equal(completed.parent,item.id)
  await new Promise(resolve=>setTimeout(resolve,1200))
  const inventory=await api('models:list',{pin:pins[0]})
  assert(inventory.trained.some(m=>m.id===next.id&&m.title==='Fixture'))
  const session=await api('chat:load',{pins,adapter:next.id})
  assert(session.active,session.error)
  const id=session.id
  await until('chat:state','Ready')
  for(const text of ['Hello','World']){
   const sent=await api('chat:send',{id,text,temperature:0,maxTokens:8})
   assert(sent.active,sent.error)
   const state=await until('chat:state','Ready')
   assert.equal(state.tokens,8)
   assert(state.messages.at(-1).content.length)
  }
  assert.equal((await api('chat:unload',{id})).status,'Unloaded')
  console.log(item.format,'passed')
  await new Promise(resolve=>setTimeout(resolve,1200))
 }
}
const timer=setTimeout(()=>{children.forEach(p=>p.kill());process.exit(1)},600000)
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timer);children.forEach(p=>p.kill())})



