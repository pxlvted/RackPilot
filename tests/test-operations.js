const fs=require('node:fs'),assert=require('node:assert/strict')
const {join}=require('node:path')
const home=process.env.RACK_HOME=fs.mkdtempSync(join(require('node:os').tmpdir(),'rack-ops-'))
for(const k of ['RACK_WEBHOOK','RACK_TELEGRAM_TOKEN','RACK_DISCORD','RACK_RESEND_KEY'])delete process.env[k]
const {create,files}=require('../controller/operations')
const node={pin:'test',name:'Atlas'}
const metrics={online:true,cpu:95,used:5,total:10,disk:40,gpus:[{busy:15,temp:64}],bandwidth:{rx:500,tx:100}}
const commands=[],sent=[]
global.fetch=async(url,opts)=>{
 sent.push(JSON.parse(opts.body))
 return {ok:true}
}
process.env.RACK_WEBHOOK='https://example.invalid/'
async function test(){
 const init=()=>create([node],{list:async()=>metrics},async a=>{commands.push(a.command);return {code:0,output:'PASSED'}},()=>false)
 let ops=init()
 const call=(op,data={})=>ops.handle({op:'ops:'+op,pin:'test',...data})
 await call('profile',{idle:20,max:120,tags:'lab',mac:'',smart:true})
 await ops.scan()
 await ops.scan()
 const [sample]=await call('history',{hours:1})
 assert.equal(sample.cpu,95)
 assert.equal(sample.ram,50)
 assert.equal(sample.watts,115)
 assert.equal(commands.length,1)
 assert.equal(sent.length,1)
 assert.equal((await call('state')).alerts.length,1)
 await call('save',{kind:'recovery',name:'Retry',trigger:'cpu',every:60,duration:1,next:Date.now(),command:'test command'})
 ops.tick()
 ops.tick()
 assert.deepEqual(commands.slice(1),['test command'])
 await call('mute',{minutes:60})
 metrics.cpu=32
 await ops.scan()
 assert.equal(sent.length,1)
 assert.equal((await call('state')).alerts.length,0)
 await call('save',{kind:'command',name:'Suppressed',every:60,duration:1,next:Date.now(),command:'must not run'})
 ops.tick()
 await new Promise(r=>setImmediate(r))
 assert.equal(commands.length,2)
 await assert.rejects(call('history',{hours:3000}))
 await assert.rejects(call('profile',{idle:100,max:10}))
 ops.close()
 ops=init()
 const state=await call('state')
 assert.equal(state.jobs.length,2)
 assert(state.events.some(e=>e.action==='Suppressed'&&e.result==='failed'))
 assert(!JSON.stringify(state.events).includes('must not run'))
 ops.forget('test')
 assert.equal((await call('state')).jobs.length,0)
 ops.close()
 const data=new Map()
 const c={sftp:cb=>cb(null,{
  writeFile:(p,b,o,done)=>{assert.equal(o.flag,'wx');data.set(p,b);done()},
  stat:(p,done)=>done(null,{isFile:()=>true,size:data.get(p).length}),
  createReadStream:p=>require('stream').Readable.from([data.get(p)])
 })}
 const payload=Buffer.from('sample').toString('base64')
 await files(c,{action:'write',path:'/demo',data:payload})
 assert.equal((await files(c,{action:'read',path:'/demo'})).data,payload)
 console.log('History, energy, SMART, delivery, scheduling, maintenance, persistence and file checks passed')
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>fs.rmSync(home,{recursive:true,force:true}))
