const test=require('node:test'),assert=require('node:assert/strict')
const {monitor,setRate,initial,write}=require('../worker/bandwidth')
test('uses traffic, handshake delay and loss of feedback to adjust the cap',()=>{
 let time=0
 const m=monitor(()=>time)
 const sample=()=>m.sample([{rx_sec:initial,tx_sec:123}])
 m.feedback(50)
 const normal=sample()
 assert.equal(normal.rx,initial)
 assert(normal.limit>initial)
 assert.equal(sample().limit,normal.limit)
 m.feedback(700)
 const congested=sample()
 assert(congested.limit<normal.limit)
 time=31000
 const stale=sample()
 assert(stale.limit<congested.limit)
 assert.equal(stale.handshake,null)
 for(let i=0;i<20;i++)sample()
 assert.equal(sample().limit,65536)
 m.feedback(60)
 assert(sample().limit>65536)
})
test('small messages bypass a shared bulk budget and closed streams stop',async()=>{
 const node={},blocks=[],stream={write:b=>blocks.push(b.length)}
 setRate(node,128*1024)
 const transfer=write(stream,Buffer.alloc(131072),node)
 await write(stream,'ping',node)
 assert.deepEqual(blocks,[32768,4])
 stream.destroyed=true
 await transfer
 assert.equal(blocks.length,2)
})
