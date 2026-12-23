const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert/strict')
const {spawn,execFileSync}=require('child_process')
const root=fs.mkdtempSync(path.join(os.tmpdir(),'rack-models-')),children=[]
const repo='local/tiny',revision='a'.repeat(40),url='http://127.0.0.1:13843'
function launch(file,port,pattern){
 const home=path.join(root,String(port)),hub=path.join(home,'hub')
 const p=spawn(process.execPath,[file+'.js'],{env:{...process.env,PORT:'13843',RACK_HOME:home,AGENT_PORT:String(port),BIND:'127.0.0.1',HF_HUB_CACHE:hub,HF_HUB_OFFLINE:'1'}})
 p.stderr.pipe(process.stderr);children.push(p)
 return new Promise(resolve=>p.stdout.on('data',b=>{const m=String(b).match(pattern);if(m)resolve(m[0])}))
}
let cookie=''
async function api(op,args={}){
 const response=await fetch(url+'/api',{method:'POST',headers:{cookie,origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})
 if(op==='auth:setup')cookie=response.headers.get('set-cookie')?.split(';')[0]
 return response.json()
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function test(){
 const fixture=path.join(root,'fixture')
 execFileSync('python',['tiny_fixture.py',fixture])
 const configPath=path.join(fixture,'config.json')
 const config=JSON.parse(fs.readFileSync(configPath))
 config.max_position_embeddings=131072
 fs.writeFileSync(configPath,JSON.stringify(config))
 process.env.RACK_HOME=path.join(root,'13843')
 const {keys,save,hash}=require('./common'),{utils}=require('ssh2')
 const controller=keys('controller'),nodes=[]
 const pins=[]
 for(const port of [18843,18844]){
  fs.cpSync(fixture,path.join(root,String(port),'hub','models--local--tiny','snapshots',revision),{recursive:true})
  const host=utils.generateKeyPairSync('ed25519')
  const pin=hash(utils.parseKey(host.public).getPublicSSH())
  fs.writeFileSync(path.join(root,String(port),'host'),JSON.stringify(host))
  fs.writeFileSync(path.join(root,String(port),'owner'),JSON.stringify(controller.public))
  nodes.push({pin,host:'127.0.0.1',port,name:'Fixture '+port})
  pins.push(pin)
  await launch('join-cluster',port,/Rackpilot agent/)
 }
 save('nodes',nodes)
 await launch('dashboard',13843,/http/)
 assert.deepEqual(await api('auth:setup',{name:'fixture',password:require('crypto').randomUUID()}),{})
 assert.deepEqual(await api('cards:save',{name:'Draft',description:'# Test'}),{})
 assert.equal((await api('cards:list')).cards[0].description,'# Test')
 const pin=pins[0],list=()=>api('models:list',{pin})
 const {rows}=await list()
 assert.equal(rows.length,1)
 assert.equal(rows[0].revisions[0],revision)
 assert.equal(rows[0].bytes,fs.readdirSync(fixture).reduce((sum,f)=>sum+fs.statSync(path.join(fixture,f)).size,0))
 assert((await api('models:download',{pin,repo:'../outside'})).error)
 const del=key=>api('models:delete',{pin,repo,key})
 assert((await del('b'.repeat(64))).error)
 console.log('Inventory, file sizes and stale deletion protection passed')
 const preview=await api('chat:preview',{pins,repo,localRevision:revision})
 assert.equal(preview.context,131072,preview.error)
 assert.equal(preview.layers,4)
 const layout=[{pin:pins[1],cpu:true,count:1},{pin,cpu:true,count:3}]
 let state=await api('chat:load',{pins,repo,localRevision:revision,layout,settings:{context:65536,attention:'sdpa'}})
 while(state.active&&state.status!=='Ready'){await sleep(500);state=await api('chat:state')}
 assert.equal(state.status,'Ready',state.reason||state.error)
 assert.equal(state.contextLimit,65536)
 assert.deepEqual(state.stages.map(s=>[s.index,...s.layers]),[[1,0,1],[0,1,4]])
 console.log('Model preview, 64K context and manual two-worker placement passed')
 assert.match((await del(rows[0].key)).error,/busy/)
 await api('chat:unload',{id:state.id})
 for(let i=0;i<40&&(await api('list'))[0].job.running;i++)await sleep(300)
 if(process.argv.includes('--placement'))return
 const result=await del((await list()).rows[0].key)
 assert(result.deleted,result.error)
 assert.equal((await list()).rows.length,0)
 assert.equal((await api('models:list',{pin:pins[1]})).rows.length,1)
 const store=pins[1],hub=path.join(root,'18843','hub')
 assert.equal((await api('models:configure',{pin:store,server:true})).pin,store)
 assert.equal((await list()).shared[0].repo,repo)
 for(const keep of [false,true]){
  assert.equal((await api('models:configure',{pin,keep})).keep,keep)
  let s=await api('chat:load',{pins:[pin],repo,localRevision:revision,allowCPU:true})
  while(s.active&&s.status!=='Ready'){await sleep(500);s=await api('chat:state')}
  assert.equal(s.status,'Ready',s.reason||s.error)
  assert(fs.readdirSync(hub).some(f=>f.startsWith('.rackpilot-job-')))
  await api('chat:unload',{id:s.id})
  for(let i=0;i<60&&(await api('list'))[0].job.running;i++)await sleep(300)
  assert(!fs.readdirSync(hub).some(f=>f.startsWith('.rackpilot-job-')))
  assert.equal((await list()).rows.length,Number(keep))
  assert.equal((await api('models:list',{pin:store})).rows[0].repo,repo)
 }
 const cached=(await list()).rows[0]
 assert((await del(cached.key)).deleted)
 await api('models:configure',{pin,keep:false})
 let t=await api('train',{pins,repo,allowCPU:true,steps:1,text:'a b c '.repeat(100)})
 while(t.active){await sleep(500);t=await api('progress')}
 assert.equal(t.status,'Completed',t.reason||t.error)
 for(let i=0;i<60&&(await api('list')).some(n=>n.job?.running);i++)await sleep(300)
 assert(!fs.readdirSync(hub).some(f=>f.startsWith('.rackpilot-job-')))
 assert.equal((await list()).rows.length,0)
 assert.equal((await api('models:list',{pin:store})).rows.length,1)
 const parent=t
 t=await api('train',{pins,repo,parent:parent.id,name:'My model',allowCPU:true,steps:1,text:'b c a '.repeat(100)})
 while(t.active){await sleep(500);t=await api('progress')}
 assert.equal(t.status,'Completed',t.reason||t.error)
 assert.equal(t.revision,parent.revision)
 assert.equal((await list()).trained.find(m=>m.id===t.id).title,'My model')
 console.log('Two-worker training from storage passed')
 console.log('Shared model streaming, temporary cleanup and retained cache passed')
 console.log('Offline run, busy guard, deletion and second server isolation passed')
}
const timeout=setTimeout(()=>{children.forEach(p=>p.kill());process.exit(1)},480000)
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timeout);children.forEach(p=>p.kill())})
