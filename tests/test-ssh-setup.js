const {Server,utils}=require('ssh2'),assert=require('node:assert/strict')
const {login,install,validIP,setup}=require('../controller/ssh-setup')
const password=require('node:crypto').randomUUID()
const fake='a'.repeat(43)+'/'+'b'.repeat(22)
const publicKey=utils.generateKeyPairSync('ed25519').public
let auth=0
const server=new Server({hostKeys:[utils.generateKeyPairSync('ed25519').private]},c=>{
 c.on('error',()=>{})
 c.on('authentication',ctx=>{
  if(ctx.method==='password'){
   auth++
   if(ctx.username==='tester'&&ctx.password===password)return ctx.accept()
  }
  ctx.reject(['password'])
 })
 c.on('ready',()=>c.on('session',accept=>accept().on('exec',(accept,reject,info)=>{
  const s=accept()
  let input='',ready=false
  if(info.command==='sh -s'){
   s.on('data',b=>input+=b).on('end',()=>{
    assert(input.includes('restrict,command=')&&input.includes(publicKey)&&!input.includes(password))
    s.exit(0);s.end()
   })
   return
  }
  s.stderr.write('RACK_SUDO')
  s.on('data',b=>{
   input+=b
   if(!ready&&input.includes('\n')){
    assert.equal(input,password+'\n')
    input='';ready=true;s.write('RACK_READY\n')
   }
  })
  s.on('end',()=>{
   assert(!input.includes(password))
   if(input.endsWith(require('../scripts/linux-command').command(publicKey,false)+'\n')){
    s.write('RACK_RELINK '+fake.slice(0,43)+'\nRackpilot worker started.\n')
    s.exit(0);s.end();return
   }
   assert(input.endsWith(require('../scripts/linux-command').command()+'\n'))
   s.stderr.write('Downloading packages\r')
   s.write('Installing Python\n'+password+'\n10.1.1.2:7822/'+fake.slice(0,20))
   s.write(fake.slice(20)+'\n')
   s.exit(0);s.end()
  })
 })))
})
server.listen(0,'127.0.0.1',async()=>{
 const host='127.0.0.1',port=server.address().port
 try{
  assert(validIP('192.168.0.2')&&validIP(host)&&validIP('203.0.113.2')&&validIP('2001:db8::1')&&!validIP('999.0.0.1')&&!validIP('example.org'))
  const expected=await login({host,port})
  assert.match(expected,/^SHA256:/)
  const creds={host,port,username:'tester',password,expected}
  await assert.rejects(login({...creds,expected:'wrong'}),/changed/)
  assert.equal(auth,0)
  const c=await login(creds)
  try{assert.equal(await install(c,password,()=>{}),fake)}finally{c.end()}
  const original=require('ssh2').Client.prototype.connect
  require('ssh2').Client.prototype.connect=function(options){return original.call(this,{...options,host})}
  let paired
  const handle=setup([],publicKey,publicKey,async (key,secret,name)=>{assert(secret===password);paired={...key,name}})
  let state=await handle({...creds,name:'  Studio GPU  ',host:'203.0.113.22',op:'setup:start'})
  for(let i=0;i<100&&state.active;i++){
   await new Promise(r=>setTimeout(r,100))
   state=await handle({op:'setup:status'})
  }
  assert(state.linked,state.message)
  assert.equal(paired.name,'Studio GPU')
  assert.equal(paired.port,port);assert.equal(paired.host,'203.0.113.22');assert.equal(paired.tunnel.expected,expected)
  assert(!JSON.stringify(state).includes(password))
  state=await handle({...creds,host:'2001:db8::1',op:'setup:start'})
  for(let i=0;i<100&&state.active;i++){await new Promise(r=>setTimeout(r,100));state=await handle({op:'setup:status'})}
  assert.equal(paired.host,'2001:db8::1');assert.equal(paired.port,port)
  const logs=state.logs.join('\n')
  assert(logs.includes('Verifying the worker through SSH port')&&logs.includes('Worker installed and linked'))
  assert(!logs.includes(fake.slice(0,20)))
  console.log('Host verification, sudo input, installer transfer and pairing callback passed')
 }finally{server.close()}
})
