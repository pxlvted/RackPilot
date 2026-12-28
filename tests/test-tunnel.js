const {Server,utils}=require('ssh2'),assert=require('node:assert/strict')
const fs=require('fs'),path=require('path'),os=require('os'),net=require('net'),{spawn}=require('child_process')
const root=fs.mkdtempSync(path.join(os.tmpdir(),'rack-tunnel-'))
process.env.RACK_HOME=path.join(root,'controller')
const {keys,hash,save}=require('../worker/common')
const tunnel=keys('ssh-tunnel'),controller=keys('controller'),host=keys('fixture')
const key=utils.parseKey(tunnel.public)
const server=new Server({hostKeys:[host.private]},c=>{
 c.on('error',()=>{})
 c.on('authentication',a=>{
  if(a.method==='password'&&a.username==='tester'&&a.password===password)return a.accept()
  if(a.method==='publickey'&&key.getPublicSSH().equals(a.key.data)&&(!a.signature||key.verify(a.blob,a.signature)))return a.accept()
  a.reject(['publickey','password'])
 })
 c.on('ready',()=>c.on('session',accept=>accept().on('pty',ok=>ok()).on('shell',ok=>{
  const stream=ok();stream.write('host-terminal')
  stream.on('error',()=>{})
 }).on('exec',(accept,reject,info)=>{
  if(info.command==='hostname'){
   const stream=accept();stream.write('fixture-host');stream.exit(0);stream.end();return
  }
  assert.equal(info.command,'rackpilot-worker')
  const s=accept(),tcp=net.connect(18871,'127.0.0.1')
  s.on('error',()=>tcp.destroy()).on('close',()=>tcp.destroy())
  tcp.on('error',()=>s.close()).on('close',()=>s.close())
  s.pipe(tcp).pipe(s)
 })))
})
let children=[]
function start(name,env){
 const p=spawn(process.execPath,[name+'.js'],{env:{...process.env,...env}})
 children.push(p);p.stderr.pipe(process.stderr)
 return new Promise(resolve=>p.stdout.once('data',resolve))
}
const url='http://127.0.0.1:13871'
let cookie=''
const password=require('crypto').randomUUID()
async function api(op,args={}){
 const response=await fetch(url+'/api',{method:'POST',headers:{cookie,origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})
 const session=response.headers.get('set-cookie')
 if(session)cookie=session.split(';')[0]
 return response.json()
}
async function test(){
 const home=path.join(root,'worker')
 fs.mkdirSync(home)
 fs.writeFileSync(path.join(home,'owner'),JSON.stringify(controller.public))
 await start('worker/agent',{RACK_HOME:home,BIND:'127.0.0.1',AGENT_PORT:'18871'})
 const pin=hash(utils.parseKey(JSON.parse(fs.readFileSync(path.join(home,'host'))).public).getPublicSSH())
 const expected='SHA256:'+require('crypto').createHash('sha256').update(utils.parseKey(host.public).getPublicSSH()).digest('base64').slice(0,-1)
 const n={host:'127.0.0.1',port:server.address().port,pin,name:'test',tunnel:{username:'tester',expected}}
 save('nodes',[n])
 for(let i=0;i<2;i++){
  await start('controller/dashboard',{PORT:'13871'})
  assert.deepEqual(await api(i?'auth:login':'auth:setup',{name:'owner',password}),{})
  assert((await api('pair')).error)
  if(!i)assert.deepEqual(await api('host:credential',{pin,password}),{})
  const list=await api('list')
  assert(list[0].online&&list[0].hostLogin)
  assert(!JSON.stringify(list).includes(password))
  const [target]=await api('host:targets')
  assert(target.pin===pin&&target.hostLogin)
  assert.deepEqual(await api('host:credential',{pin,target,useSaved:true}),{})
  assert.match((await api('host:exec',{pin,target:{...target,port:0},command:'hostname'})).error,/target changed/)
  assert.match((await api('host:exec',{pin,target,command:'hostname',timeoutSeconds:901})).error,/timeout/)
  assert(!JSON.stringify(require('../worker/common').read(require('fs').readdirSync(process.env.RACK_HOME).find(f=>f.startsWith('host-')&&f.endsWith('.json')))).includes(password))
  assert.equal((await api('host:exec',{pin,command:'hostname'})).output,'fixture-host')
  const ws=new (require('ws'))(url.replace('http','ws')+'/ssh/'+pin,{origin:url,headers:{cookie}})
  const [data]=await require('node:events').once(ws,'message')
  assert.equal(data.toString(),'host-terminal')
  ws.close()
  const inventory=await api('inventory',{pin})
  assert(inventory.drives.length&&inventory.storage.locations.output&&!inventory.storage.locations.models)
  for(const op of ['pool:status','train','chat:load','models:list','assistant:settings','cards:list'])assert((await api(op,{pin})).error)
  assert((await api('storage',{pin,storage:{locations:{}}})).error)
  if(!i){
   assert((await api('start',{pin,command:'echo JOB_OK'})).job.running)
   await new Promise(resolve=>setTimeout(resolve,800))
   assert.match((await api('logs',{pin})).log,/JOB_OK/)
  }else{
   assert.deepEqual(await api('remove',{pin}),{})
   assert(!require('../controller/host-ssh').exists(n))
  }
  const child=children.at(-1)
  await new Promise(resolve=>{child.once('exit',resolve);child.kill()})
 }
 await assert.rejects(require('../controller/ssh-tunnel').open({...n,tunnel:{...n.tunnel,expected:'wrong'}},tunnel.private))
 console.log('Nested worker status, storage discovery, restart and host key rejection passed')
}
server.listen(0,'127.0.0.1',()=>test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{children.forEach(p=>p.kill());server.close()}))
