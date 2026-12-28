const assert=require('node:assert/strict'),{EventEmitter}=require('node:events')
const {setTimeout:delay}=require('node:timers/promises')
const {Server,utils}=require('ssh2')
const password=require('node:crypto').randomUUID()
let restarted=false,terminal=false
const server=new Server({hostKeys:[utils.generateKeyPairSync('ed25519').private]},c=>{
 c.on('error',()=>{})
 c.on('authentication',a=>a.method==='password'&&a.password===password?a.accept():a.reject(['password']))
 c.on('ready',()=>c.on('session',accept=>accept().on('exec',(accept,reject,info)=>{
  assert(!info.command.includes(password))
  const s=accept()
  s.stderr.write('RACK_SUDO')
  let input='',ready=false
  s.on('data',b=>{
   input+=b
   if(!ready&&input.includes('\n')){
    assert.equal(input,password+'\n')
    input='';ready=true;s.write('RACK_READY\n')
   }
  })
  s.on('end',()=>{
   assert(!input.includes(password))
   assert(input.includes('org.rackpilot.worker')&&input.includes('docker restart -t 5 "$id"'))
   restarted=true;s.exit(0);s.end()
  })
 })))
})
async function test(){
 const host='127.0.0.1',port=server.address().port
 const expected=await require('../controller/ssh-setup').login({host,port})
 const node={pin:'demo',host,port,tunnel:{username:'tester',expected}}
 const run=async()=>restarted?{workerVersion:require('../worker/worker-version.json')}:{workerVersion:'old',job:{name:'Worker update',updating:true,running:false,exit:1},log:'RACKPILOT_RESTART_REQUIRED\n'}
 const connect=async()=>{
  const c=new EventEmitter()
  c.end=()=>{}
  c.exec=(msg,cb)=>{
   const s=new EventEmitter()
   s.write=()=>s.emit('data','{"staged":true}\n')
   cb(null,s)
  }
  return c
 }
 const updates=require('../controller/updates')([node],run,connect,()=>terminal)
 const result=updates.start()
 while(result.active)await delay(100)
 assert.equal(result.items[0].status,'Restart required')
 terminal=true
 await assert.rejects(updates.restart(node.pin,password))
 terminal=false
 await assert.rejects(updates.restart(node.pin,'incorrect'))
 assert(!restarted)
 await updates.restart(node.pin,password)
 while(result.active)await delay(100)
 assert.equal(result.items[0].status,'Updated')
 assert(!JSON.stringify(result).includes(password))
 console.log('Staged Docker update, terminal guard, login retry and version verification passed')
}
server.listen(0,'127.0.0.1',()=>test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close()))
