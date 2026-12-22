const path=require('path'),{spawn}=require('child_process'),fs=require('fs'),os=require('os'),assert=require('assert')

const root=fs.mkdtempSync(os.tmpdir()+'/train-'),url='http://127.0.0.1:13974',children=[]
function launch(name,port,re){
 const p=spawn(process.execPath,[name+'.js'],{env:{...process.env,HF_HUB_CACHE:root+'/'+port+'/hub',RACK_HOME:root+'/'+port,BIND:'127.0.0.1',AGENT_PORT:String(port),PORT:'13974'}})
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
 process.env.RACK_HOME=path.join(root,'13974')
 const {keys,save,hash}=require('./common'),{utils}=require('ssh2')
 const controller=keys('controller'),nodes=[]
 const pins=[]
 for(const port of [18974]){
  fs.mkdirSync(path.join(root,String(port)))
  const host=utils.generateKeyPairSync('ed25519')
  const pin=hash(utils.parseKey(host.public).getPublicSSH())
  fs.writeFileSync(path.join(root,String(port),'host'),JSON.stringify(host))
  fs.writeFileSync(path.join(root,String(port),'owner'),JSON.stringify(controller.public))
  nodes.push({pin,host:'127.0.0.1',port,name:'Fixture '+port})
  pins.push(pin)
  // Leave the worker offline for the first deletion attempt.
 }
 save('nodes',nodes)
 const pin=pins[0],home=path.join(root,'18974')
 const disk=require('./recovery'),{randomUUID}=require('crypto')
 const volume=(await require('./inventory').drives()).find(d=>path.relative(d.path,home).startsWith('..')===false&&!path.isAbsolute(path.relative(d.path,home)))
 assert(volume)
 const target=dir=>({pin,drive:volume.id,folder:path.relative(volume.path,path.join(home,dir)).split(path.sep).join('/')})
 const run=randomUUID(),prior=randomUUID(),other=randomUUID(),id=randomUUID()
 const catalog={},files=[]
 function fixture(key,name){
  const folder=name==='corpus.txt'?'data':'output'
  const dir=path.join(home,folder)
  fs.mkdirSync(dir,{recursive:true})
  const digest='a'.repeat(64),file=path.join(dir,key+'-'+digest+'-'+name)
  fs.writeFileSync(file,'x')
  catalog[key+'/'+name]={name,id:key,hash:digest,locations:[target(folder)],size:1,local:true,date:Date.now(),meta:{repo:'tiny/example'}}
  return file
 }
 for(const name of ['corpus.txt','checkpoint.json','adapter_config.json','adapter_model.safetensors'])files.push(fixture(run,name))
 files.push(fixture(prior,'model.pt'),fixture(prior,'corpus.txt'))
 const keep=fixture(other,'model.pt')
 const hub=path.join(home,'hub'),out=path.join(hub,'rackpilot-exports',run)
 fs.mkdirSync(out,{recursive:true})
 for(const variant of ['F16','Q4_K_M','Q8_0']){
  const file=path.join(out,variant+'.gguf')
  fs.writeFileSync(file,'GGUF')
  files.push(file)
 }
 const base=path.join(hub,'base')
 fs.writeFileSync(base,'base')
 disk.metadata('objects',catalog)
 disk.training({id:run,remote:true,active:false,status:'Completed'})
 save('model-cards.json',[{id,name:'Same',run,previous:[prior],output:{id:run,pin},exports:[{id:run,pin,target:target('hub')}]},
  {id:randomUUID(),name:'Same',run:other,output:{id:other,format:'pt'}}])
 await launch('dashboard',13974,/http/)
 assert.deepEqual(await api('auth:setup',{name:'fixture',password:require('crypto').randomUUID()}),{})

 assert.match((await api('cards:delete',{id,run:prior})).error,/changed/)
 const offline=await api('cards:delete',{id,run})
 assert.match(offline.error,/Reconnect/)
 assert(files.every(f=>fs.existsSync(f)))
 assert.equal((await api('cards:list')).cards.length,2)
 await launch('join-cluster',18974,/Rackpilot agent/)
 const blocked=files[0]
 fs.renameSync(blocked,blocked+'.bak')
 fs.mkdirSync(blocked)
 assert.match((await api('cards:delete',{id,run})).error,/Unsafe training file/)
 assert(files.every(f=>fs.existsSync(f)))
 fs.rmdirSync(blocked)
 fs.renameSync(blocked+'.bak',blocked)
 const result=await api('cards:delete',{id,run})
 assert(result.deleted,result.error)
 assert(files.every(f=>!fs.existsSync(f)))
 assert(fs.existsSync(base)&&fs.existsSync(keep))
 assert.deepEqual((await api('chat:adapters')).map(m=>m.id),[other])
 assert.equal((await api('cards:list')).cards.length,1)
 assert.deepEqual(await api('progress'),{})
 assert.equal(disk.read('training'),null)
 assert.deepEqual(Object.keys(disk.read('objects')),[other+'/model.pt'])
 console.log('Trained model cleanup and isolation passed')
}
const timer=setTimeout(()=>{children.forEach(p=>p.kill());process.exit(1)},180000)
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timer);children.forEach(p=>p.kill())})
