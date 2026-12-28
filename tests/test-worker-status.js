const assert=require('node:assert/strict')
const test=require('node:test')
const workerStatus=require('../controller/worker-status')
test('slow polls share a probe, preserve jobs, expire and recover',async()=>{
 let now=0,calls=0,finish
 const node={},report={name:'fixture',job:{name:"fixture job",running:true}}
 const status=workerStatus(()=>{calls++;return new Promise(resolve=>{finish=resolve})},()=>now,5)
 assert.equal((await status.list(node)).checking,true)
 finish(report)
 assert.equal((await status.list(node)).delayed,false)
 now=60000
 const results=await Promise.all([status.list(node),status.list(node)])
 assert.equal(calls,2)
 for(const r of results)assert(r.online&&r.delayed&&r.job.running)
 now=120000
 const offline=await status.list(node)
 assert.equal(offline.online,false)
 assert.deepEqual(offline.job,{name:"fixture job"})
 finish({...report,job:null})
 const recovered=await status.list(node)
 assert(recovered.online&&!recovered.delayed&&!recovered.job)
})
test('a job reply supersedes an older probe and never caches logs',async()=>{
 let finish
 const node={},status=workerStatus(()=>new Promise(resolve=>{finish=resolve}),Date.now,5)
 await status.list(node)
 status.remember(node,{name:'fixture',job:{running:true},log:'private'})
 finish({name:'fixture',job:null})
 const result=await status.list(node)
 assert(result.delayed&&result.job.running&&!('log' in result))
})
test('failed checks use recent reports only for the same worker',async()=>{
 const status=workerStatus(async()=>{throw Error('timeout')})
 const node={}
 status.remember(node,{name:'fixture'})
 assert((await status.list(node)).delayed)
 assert.equal((await status.list({})).online,false)
})
