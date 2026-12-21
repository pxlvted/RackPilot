const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {once}=require('node:events')
const {chromium}=require('playwright-core')
async function test(){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'rack-ai-'))
 const origin='http://127.0.0.1:13976'
 const key=require('node:crypto').randomUUID()
 const replies=[{op:'list'},{op:'datasets:search',query:'stars'},{op:'datasets:splits',dataset:'test/stars'},
  {op:'datasets:rows',dataset:'test/stars',config:'default',split:'train',fields:['text']},
  {op:'train',sampleId:'1',pins:['fixture'],steps:2,repo:'test/tiny'},'Training started',{op:'updates:start'}]
 const requests=[]
 const mock=require('node:http').createServer(async(req,res)=>{
  let body=''
  for await(const chunk of req)body+=chunk
  requests.push({auth:req.headers.authorization,url:req.url,...JSON.parse(body)})
  const reply=replies.shift()
  res.end(JSON.stringify({choices:[{message:{content:typeof reply==='string'?reply:JSON.stringify(reply)}}]}))
 })
 mock.listen(0,'127.0.0.1')
 await once(mock,'listening')
 const child=require('node:child_process').spawn(process.execPath,['dashboard.js'],{env:{...process.env,RACK_HOME:home,PORT:'13976',RACK_NETWORK:'0'},stdio:['ignore','pipe','inherit']})
 let browser
 try{
  await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error('Controller unavailable')})])
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage({viewport:{width:390,height:800}})
  page.setDefaultTimeout(7000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const post=async(p,op,data={})=>(await p.request.post(origin+'/api',{headers:{Origin:origin},data:{op,...data}})).json()
  assert.deepEqual(await post(page,'auth:setup',{name:'owner',password:key}),{})
  await page.goto(origin)
  await page.click('#userMenu summary')
  await page.click('#userSettings')
  await page.fill('#aiBase','http://127.0.0.1:'+mock.address().port+'/v1')
  await page.fill('#aiModel','test')
  await page.fill('#aiKey',key)
  await page.click('#submit')
  await page.waitForSelector('dialog',{state:'hidden'})
  const c=await post(page,'assistant:settings')
  assert(c.hasKey&&!JSON.stringify(c).includes(key))
  const viewer=await browser.newPage()
  await post(page,'accounts:create',{name:'reader',password:key,rights:[]})
  await post(viewer,'auth:login',{name:'reader',password:key})
  const limited=await post(viewer,'assistant:settings')
  assert(!limited.hasKey&&!limited.operations.includes('train'))
  assert.equal((await post(viewer,'datasets:search')).error,'Permission denied')
  await page.click('#aiLaunch')
  await page.fill('#aiInput','demo')
  await page.click('#aiSend')
  assert.equal(requests.length,0)
  await page.click('#aiClose')
  await page.click('#toggle')
  const actions=[],text='Stars shine through nuclear fusion in their cores. '.repeat(4)
  await page.route('**/api',route=>{
   const a=route.request().postDataJSON()
   if(a.op==='datasets:rows')return route.fulfill({json:[{text}]})
   if(a.op.startsWith('datasets:'))return route.fulfill({json:[]})
   if(['train','updates:start'].includes(a.op)){actions.push(a);return route.fulfill({json:{active:true}})}
   return route.continue()
  })
  await page.click('#aiLaunch')
  await page.fill('#aiInput','Find star data and train')
  await page.click('#aiSend')
  await page.waitForSelector('#aiReview')
  assert((await page.innerText('#aiReview')).includes('nuclear fusion'))
  assert.equal(actions.length,0)
  await page.click('#aiReview button:text("Approve")')
  await page.waitForSelector('#aiFeed :text("Training started")')
  assert.equal(actions[0].text,text)
  await page.fill('#aiInput','Update workers')
  await page.click('#aiSend')
  await page.click('#aiReview button:text("Decline")')
  assert.equal(actions.length,1)
  assert.equal(requests.length,7)
  assert(requests.every(r=>r.model==='test'&&r.auth==='Bearer '+key&&r.url==='/v1/chat/completions'))
  assert.deepEqual(errors,[])
  console.log('Assistant tests passed')
 }finally{
  await browser?.close()
  mock.close()
  if(child.exitCode===null){const done=once(child,'exit');child.kill();await done}
  fs.rmSync(home,{recursive:true,force:true})
 }
}
test().catch(e=>{console.error(e);process.exitCode=1})
