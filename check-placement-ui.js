const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const {plan}=require('./placement')
const G=1024**3
const stages=plan([8,12,24].map((v,i)=>({free:v*G,layerBytes:G/2,firstBytes:G,lastBytes:1.5*G,device:'GPU',name:'Test '+i})),48,true)
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true})
 try{
  const p=await browser.newPage()
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  const nodes=stages.map((s,i)=>({name:s.name,pin:String(i),online:true,host:'test',total:G,used:0,sharedTraining:true,chatPipeline:true,gpus:[{name:'GPU',total:24576,used:24576-s.free/1024**2}]}))
  await p.route('**/api',route=>{
   const op=route.request().postDataJSON().op
   const responses={list:nodes,progress:{id:'test',repo:'test/model',name:'Fit',status:'Completed',names:nodes.map(n=>n.name),steps:1,step:1,devices:['GPU'],stages},'chat:state':{active:true,status:'Ready',repo:'test/model',stages,messages:[]},'chat:adapters':[]}
   return route.fulfill({json:responses[op]||{}})
  })
  await p.goto('http://127.0.0.1:3080')
  await p.locator('#training .assignment').first().waitFor({timeout:5000})
  assert.equal(await p.locator('#training .assignment').count(),3)
  await p.locator('[data-page=Chat]').click()
  await p.locator('#stages .assignment').first().waitFor({timeout:5000})
  assert.equal(await p.locator('#stages .assignment').count(),3)
  assert.match(await p.locator('#stages').innerText(),/24.00 GiB free at launch/)
  assert.deepEqual(errors,[])
  console.log('Training and chat placement panels passed')
 }finally{await browser.close()}
})()
