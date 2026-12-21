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
 const home=mkdtempSync(join(tmpdir(),'rack-overview-'))
 const port=process.env.TEST_PORT||'39671'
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
  const inventory={
   system:{hostname:'rig-a',distro:'Ubuntu'},cpu:{brand:'Sample CPU',cores:2,load:20,loads:[10,30]},
   memory:{total:16*G,used:4*G},network:[{iface:'eth0',ip4:'192.0.2.1'}],
   gpus:[{name:'Sample GPU',total:12*G,used:3*G,busy:5}],
   drives:['ssd','hdd'].map(id=>({id,path:'/mnt/'+id,fs:'ext4',total:128*G,used:32*G,free:96*G,writable:true})),
   storage:{home:'/default',locations:Object.fromEntries(['models','data','cache','output'].map(k=>[k,{defaultPath:'/default/'+k}]))}
  }
  let saved
  await page.route('**/api',route=>{
   const body=route.request().postDataJSON()
   if(body.op==='storage'){
    saved=body
    inventory.storage=body.storage
   }
   const responses={list:[worker],inventory,storage:inventory.storage,'chat:adapters':[]}
   return route.fulfill({json:responses[body.op]||{}})
  })
  const url='http://127.0.0.1:'+port
  for(let i=0;i<50;i++){
   assert.equal(server.exitCode,null,'Isolated dashboard stopped')
   if(await fetch(url).then(r=>r.ok,()=>false))break
   await delay(100)
  }
  await page.goto(url)
  await page.locator('[data-action=more]').first().click()
  await page.getByText('rig-a',{exact:true}).waitFor()
  assert.equal(await page.locator('.ov-volumes .ov-meter').count(),2)
  const tab=name=>page.locator('.ov-tabs [data-panel='+name+']').click()
  await tab('hardware')
  assert.match(await page.locator('#ov-hardware').innerText(),/9 GiB/)
  await tab('network')
  await page.getByText('192.0.2.1',{exact:true}).waitFor()
  await tab('storage')
  const fields=page.locator('#ov-storage select')
  assert.equal(await fields.count(),4)
  await fields.nth(0).selectOption('ssd')
  await fields.nth(1).selectOption('hdd')
  const folder=page.locator('#ov-storage input').first()
  await folder.fill('custom/weights')
  await tab('overview')
  inventory.system.hostname='rig-updated'
  await page.locator('#ovRefresh').click()
  await page.getByText('rig-updated',{exact:true}).waitFor()
  await tab('storage')
  assert.equal(await folder.inputValue(),'custom/weights')
  await page.setViewportSize({width:390,height:844})
  await page.getByText('Save storage settings',{exact:true}).click()
  await page.locator('.store-config [role=status]').filter({hasText:/Saved/}).waitFor()
  assert.equal(saved.pin,worker.pin)
  assert.deepEqual(saved.storage.locations.models,{drive:'ssd',folder:'custom/weights'})
  assert.equal(saved.storage.locations.data.drive,'hdd')
  assert.equal(await page.locator('dialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1),true)
  assert.deepEqual(errors,[])
  console.log('Server overview and multi-drive storage UI passed')
 }finally{
  server.kill()
  await exited
  await browser?.close()
  rmSync(home,{recursive:true,force:true})
 }
}
check().catch(e=>{console.error(e);process.exitCode=1})


