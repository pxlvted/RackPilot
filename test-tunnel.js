const {Server,utils}=require('ssh2'),assert=require('node:assert/strict')
const fs=require('fs'),path=require('path'),os=require('os'),net=require('net'),{spawn}=require('child_process')
const root=fs.mkdtempSync(path.join(os.tmpdir(),'rack-tunnel-'))
process.env.RACK_HOME=path.join(root,'controller')
const {keys,hash,save}=require('./common')
const tunnel=keys('ssh-tunnel'),controller=keys('controller'),host=keys('fixture')
const key=utils.parseKey(tunnel.public)
const server=new Server({hostKeys:[host.private]},c=>{
 c.on('error',()=>{})
 c.on('authentication',a=>{
  if(a.method==='publickey'&&key.getPublicSSH().equals(a.key.data)&&(!a.signature||key.verify(a.blob,a.signature)))return a.accept()
  a.reject(['publickey'])
 })
 c.on('ready',()=>c.on('session',accept=>accept().on('exec',(accept,reject,info)=>{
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
 await start('agent',{RACK_HOME:home,BIND:'127.0.0.1',AGENT_PORT:'18871'})
 const pin=hash(utils.parseKey(JSON.parse(fs.readFileSync(path.join(home,'host'))).public).getPublicSSH())
 const expected='SHA256:'+require('crypto').createHash('sha256').update(utils.parseKey(host.public).getPublicSSH()).digest('base64').slice(0,-1)
 const n={host:'127.0.0.1',port:server.address().port,pin,name:'test',tunnel:{username:'tester',expected}}
 save('nodes',[n])
 for(let i=0;i<2;i++){
  await start('dashboard',{PORT:'13871'})
  assert.deepEqual(await api(i?'auth:login':'auth:setup',{name:'owner',password}),{})
  assert.equal((await api('list'))[0].online,true)
  assert((await api('inventory',{pin})).drives.length)
  const child=children.at(-1)
  await new Promise(resolve=>{child.once('exit',resolve);child.kill()})
 }
 await assert.rejects(require('./ssh-tunnel').open({...n,tunnel:{...n.tunnel,expected:'wrong'}},tunnel.private))
 console.log('Nested worker status, storage discovery, restart and host key rejection passed')
}
server.listen(0,'127.0.0.1',()=>test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{children.forEach(p=>p.kill());server.close()}))
