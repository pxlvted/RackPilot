const assert=require('node:assert/strict')
const {plan,place}=require('./placement')
const G=1024**3
function gpu(free,i){return {name:'node'+i,device:'GPU',free:free*G,layerBytes:G/2,firstBytes:G,lastBytes:1.5*G}}
const counts=p=>p.slice().sort((a,b)=>a.index-b.index).map(d=>d.layers[1]-d.layers[0])
function check(p,n){
 let pos=0
 assert.equal(new Set(p.map(d=>d.index)).size,p.length)
 for(const d of p){
  assert.equal(d.layers[0],pos)
  assert(d.layers[1]>pos)
  pos=d.layers[1]
  if(d.free!==null)assert(d.estimated+d.reserve<=d.free)
 }
 assert.equal(pos,n)
}
for(const chat of [true,false]){
 const stages=plan([8,12,24].map(gpu),48,chat)
 check(stages,48)
 const [a,b,c]=counts(stages)
 assert(a<b&&b<c)
 console.log(chat?'Chat':'Training','8/12/24 GiB free:',[a,b,c])
 const busy=plan([8,12,7].map(gpu),30,chat)
 check(busy,30)
 assert(counts(busy)[2]<counts(plan([8,12,24].map(gpu),30,chat))[2])
 const small=plan([1.25,10,14].map(gpu),30,chat)
 assert.equal(small[1].index,0)
 check(small,30)
 assert.throws(()=>plan([0.25,20].map(gpu),8,chat),/deselect/)
 assert.throws(()=>plan([4,4].map(gpu),30,chat),/of 30/)
 const cpu={...gpu(0,0),device:'CPU',free:null}
 assert.deepEqual(counts(plan([cpu,cpu],4,chat)),[2,2])
 check(plan([cpu,gpu(6,1)],16,chat),16)
}
assert.throws(()=>plan([gpu(NaN,0),gpu(5,1)],5,true),/Invalid/)
async function mock(chat){
 const names=['small','medium','large'],loads=[]
 const workers=[1.25,10,14].map((free,index)=>async m=>{
  if(m.op==='init')return {placement:1,numLayers:30,revision:'abc',device:'GPU'}
  if(m.op==='memory')return gpu(free,index)
  if(m.op==='load'){loads.push({index,...m});return {ready:true}}
  if(m.op==='identify')return index
 })
 const run={chat,repo:'mock/model'}
 const stages=await place(run,workers,names,{text:'training corpus'})
 check(stages,30)
 assert.equal(stages[1].index,0)
 for(let i=0;i<3;i++){
  assert.equal(await workers[i]({op:'identify'}),stages[i].index)
  assert.equal(loads[i].rank,i)
  assert.deepEqual(loads[i].layers,stages[i].layers)
  assert.equal(loads[i].text,i===0?'training corpus':undefined)
 }
}
Promise.all([mock(true),mock(false)]).then(()=>console.log('Mixed-device placement and stage routing passed'))
