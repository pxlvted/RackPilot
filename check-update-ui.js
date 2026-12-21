const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const {spawn}=require('node:child_process')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const {once}=require('node:events')
const {setTimeout:delay}=require('node:timers/promises')
const G=2**30

async function check(){
 const home=mkdtempSync(join(tmpdir(),'rack-update-'))
 const port=process.env.TEST_PORT||'39679'
 const server=spawn(process.execPath,['dashboard.js'],{cwd:__dirname,env:{...process.env,PORT:port,RACK_HOME:home},stdio:'inherit'})
 const exited=once(server,'exit')
 let browser
 try{
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage()
  page.setDefaultTimeout(6000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const worker={name:'Test node',pin:'test',online:true,host:'test',cpu:20,total:16*G,used:4*G,gpus:[]}

  let starts=0,restarted=false
  await page.route('**/api',route=>{
   const {op}=route.request().postDataJSON()
   const send=json=>route.fulfill({json})
   if(op==='list')return send([worker])
   if(op==='updates:start'){
    starts++
    return send({active:true,items:[{...worker,status:'Restarting'}]})
   }
   if(op==='updates:restart'){restarted=true;return send({active:true})}
   if(op==='updates:status'&&starts&&!restarted)return send({active:false,items:[{...worker,status:'Restart required',canRestart:true}]})
   if(op==='updates:status')return send({active:false,items:starts?[{...worker,status:'Updated'},{name:'worker B',pin:'b',status:'Busy',detail:'Training <script>'}]:[]})
   return send({})
  })
  await page.goto('http://127.0.0.1:'+port)
  const button=page.locator('#updateAll')
  await page.getByText('Try demo',{exact:true}).click()
  assert(await button.isDisabled())
  assert.equal(starts,0)
  await page.locator('#toggle').click()
  await button.click()
  await page.getByText('Restarting',{exact:true}).waitFor()
  assert(await button.isDisabled())
  await page.getByText('Restart worker',{exact:true}).click()
  await page.locator('#restartPassword').fill('fixture')
  await page.locator('#submit').click()
  await page.getByText('Updated',{exact:true}).waitFor()
  await page.getByText('Training <script>',{exact:true}).waitFor()
  assert.equal(starts,1)
  assert(await button.isEnabled())
  await page.getByText('Dismiss',{exact:true}).click()
  assert(await page.locator('#workerUpdates').isHidden())
  assert.deepEqual(errors,[])
  console.log('One-click updates, demo guard, progress and results passed')
 }finally{
  server.kill()
  await exited
  await browser?.close()
  rmSync(home,{recursive:true,force:true})
 }
}
check().catch(e=>{console.error(e);process.exitCode=1})


