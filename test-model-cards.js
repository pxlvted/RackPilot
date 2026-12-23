const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
process.env.RACK_HOME=fs.mkdtempSync(path.join(os.tmpdir(),'rack-cards-'))
const {randomUUID}=require('node:crypto')
const {Writable}=require('node:stream')
const nodes=[{pin:'store',name:'Storage'},{pin:'worker'}]
require('./model-store').configure(nodes,nodes[0],{server:true})
const pool=require('./pool')
pool.localFolder=async pin=>({pin,drive:'test',folder:'hub'})
const weights=Buffer.alloc(3000010,42)
pool.get=async(id,name)=>name.endsWith('.json')?Buffer.from('{"base_model_name_or_path":"test/base","revision":"abc"}'):weights
let unavailable=true
const chunks=[],provider=require('node:http').createServer(async(req,res)=>{
 let body=''
 for await(const chunk of req)body+=chunk
 assert.equal(req.url,'/v1/chat/completions')
 assert.equal(JSON.parse(body).messages[1].content,'# Example')
 if(unavailable){res.writeHead(503);res.end();return}
 res.end(JSON.stringify({choices:[{message:{content:(JSON.parse(body).messages[0].content.includes('STEPS: N')?'STEPS: 37\n':'')+'User: Hello\nAssistant: Welcome to the test. '.repeat(4)}}]}))
})
let fail=true,run={},hosted={}
pool.objects=()=>[{id:run.id,name:'adapter_config.json'}]
require('./channel')
require.cache[require.resolve('./channel')].exports=async node=>{
 assert.equal(node.pin,'store')
 return async m=>{
  if(m.op==='artifact')return {size:8}
  if(m.op==='read')return {data:Buffer.from('GGUFtest').toString('base64')}
  if(m.op==='resolve')assert.equal(m.revision,'abc')
  if(m.op==='adapter')chunks.push(Buffer.from(m.data,'base64'))
  if(m.op==='convert'){
   assert.deepEqual(Buffer.concat(chunks.splice(0)),weights)
   if(fail)throw Error('Missing converter')
   return {ready:true}
  }
  return {}
 }
}
async function test(){
 const user={admin:true,name:'tester'}
 const settings=await require('./assistant')(user,{op:'assistant:save',base:'http://127.0.0.1:'+provider.address().port+'/v1',model:'mock',key:''},[])
 const lib=require('./model-cards')(nodes,null,async a=>{
  if(a.op==='progress')return run
  if(a.op==='chat:state')return hosted
  assert.equal(a.op,'train')
  assert.equal(a.chatTraining,!!a.repo)
  assert.match(a.text,/^User: Hello/)
  assert.equal(a.scratch,a.repo?undefined:'q4')
  return run={id:randomUUID(),parent:a.parent,repo:a.repo,steps:a.steps,status:'Completed',active:false}
 })
 await lib.handle({op:'cards:save',name:'Test',description:'# Example'})
 let card=(await lib.handle({op:'cards:list'})).cards[0]
 await lib.handle({op:'cards:train',id:card.id,description:card.description,revision:settings.revision,pin:'store',repo:'test/base',pins:['worker'],steps:1},user)
 for(let i=0;i<150&&!card.log.some(line=>line.includes('HTTP 503'));i++)await new Promise(r=>setTimeout(r,10))
 assert(card.log.some(line=>line.includes('HTTP 503')))
 unavailable=false
 while(lib.busy())await new Promise(r=>setImmediate(r))
 assert.match(card.status,/Missing converter/)
 fail=false
 await lib.handle({op:'cards:retry',id:card.id})
 while(lib.busy())await new Promise(r=>setImmediate(r))
 assert.equal(card.status,'Ready')
 let data=''
 await lib.download(card.output.id,'F16',Object.assign(new Writable({write(b,e,cb){data+=b;cb()}}),{writeHead(){}}))
 assert.equal(data,'GGUFtest')
 const first=card.output.id
 const tune={op:'cards:train',id:card.id,description:card.description,revision:settings.revision,pin:'store',pins:['worker'],steps:1}
 await assert.rejects(lib.handle(tune,user),/Fine-tune/)
 await assert.rejects(lib.handle({...tune,parent:first,repo:'different/base'},user),/Fine-tune/)
 await lib.handle({...tune,parent:first},user)
 while(lib.busy())await new Promise(r=>setImmediate(r))
 assert.equal(run.parent,first)
 assert.equal(run.repo,'test/base')
 assert(lib.identify(first).previous)
 await lib.handle({op:'cards:save',id:card.id,name:'Renamed',description:card.description})
 assert.equal(lib.identify(run.id).title,'Renamed')
 await lib.handle({op:'cards:save',name:'Scratch',description:'# Example'})
 card=(await lib.handle({op:'cards:list'})).cards[1]
 require('./model-store').configure(nodes,nodes[0],{server:false})
 pool.objects=()=>[{id:run.id,name:'model.gguf'}]
 pool.get=async(id,name)=>{
  assert.equal(id,run.id)
  assert.equal(name,'model.gguf')
  return Buffer.from('checkpoint')
 }
 const request={op:'cards:train',id:card.id,description:card.description,revision:settings.revision,pins:['worker'],steps:1}
 await assert.rejects(lib.handle({...request,repo:'bad'},user),/owner/)
 for(const repo of [undefined,'','  ']){
  const parent=card.installed?.id
  await lib.handle({...request,parent,repo,steps:repo===undefined?1:undefined},user)
  while(lib.busy())await new Promise(r=>setImmediate(r))
  assert.equal(run.parent,parent)
  assert.equal(run.repo,undefined)
  assert.equal(run.steps,repo===undefined?1:37)
  assert.equal(card.status,'Ready')
  assert.deepEqual(card.output,{id:run.id,format:'gguf'})
  await assert.rejects(lib.download(run.id,'F16'),/format/)
  let result
  await lib.download(run.id,'Q4_0',{writeHead(){},end(b){result=b.toString()}})
  assert.equal(result,'checkpoint')
 }
 unavailable=true
 await lib.handle({...request,parent:card.installed.id},user)
 await lib.handle({op:'cards:stop',id:card.id},user)
 while(lib.busy())await new Promise(r=>setImmediate(r))
 assert.equal(card.status,'Stopped')
 unavailable=false
 const manual=await require('./assistant').examples(user,card.description,settings.revision,99,false,1)
 assert.equal(manual.steps,99)
 const manualRun={id:randomUUID(),name:'Manual',steps:1}
 lib.register(manualRun)
 lib.register(manualRun)
 const imported=(await lib.handle({op:'cards:list'})).cards.filter(c=>c.installed?.id===manualRun.id)
 assert.equal(imported.length,1)
 assert.equal(imported[0].installed.format,'pt')
 assert.equal(lib.identify(manualRun.id).title,'Manual')
 assert.equal(lib.identify(undefined),undefined)
 const erase={op:'cards:delete',id:card.id,run:card.run}
 hosted={active:true,trained:{id:card.previous[0]}}
 await assert.rejects(lib.handle(erase,user),/Unload/)
 hosted={}
 let attempt=0
 pool.deleteRuns=async(ids,exports,begin)=>{
  assert(ids.has(card.run)&&ids.has(card.previous[0]))
  begin()
  if(!attempt++)throw Error('Interrupted')
 }
 await assert.rejects(lib.handle(erase,user),/Interrupted/)
 assert(lib.blocked(card.run))
 assert((await lib.handle(erase,user)).deleted)
 assert.equal(lib.identify(card.run),undefined)
 console.log('LoRA export, retry, scratch training and downloads passed with simulated workers')
}
provider.listen(0,'127.0.0.1',()=>test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>provider.close()))
