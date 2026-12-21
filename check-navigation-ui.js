const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true})
 try{
  const p=await browser.newPage()
  p.setDefaultTimeout(3000)
  const errors=[],ops=[]
  let admin=true,cpu=10
  p.on('pageerror',e=>errors.push(e.message))
  await p.route('**/*',route=>{
   const path=new URL(route.request().url()).pathname.slice(1)
   if(!path)return route.fulfill({contentType:'text/html; charset=utf-8',body:fs.readFileSync('index.html','utf8').replace('ACCOUNT_DATA',JSON.stringify({admin,name:'tester',rights:[]}))})
   if(path==='api'){
    const op=route.request().postDataJSON().op
    ops.push(op)
    return route.fulfill({json:({'list':[{name:'Node A',pin:'abc',host:'fixture',online:true,cpu:cpu++,total:2**32,used:1024,sharedTraining:true,chatPipeline:true}], 'chat:state':{messages:[]},'chat:adapters':[],'updates:status':{items:[]}})[op]||{}})
   }
   const files={'icons.js':'node_modules/lucide/dist/umd/lucide.min.js','term.js':'node_modules/@xterm/xterm/lib/xterm.js','term.css':'node_modules/@xterm/xterm/css/xterm.css'}
   if(!/^[a-z-]+\.(css|js)$/.test(path))return route.abort()
   return route.fulfill({path:files[path]||path})
  })
  await p.goto('http://rackpilot.test/')
  await p.waitForSelector('article')
  const tab=name=>p.click('[data-page="'+name+'"]')
  const fit=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),p.url()+' at '+p.viewportSize().width)
  await p.click('#toggle')
  await p.click('#selectIdle')
  assert.equal(await p.locator('article input:checked').count(),2)
  await p.keyboard.press('/')
  await p.keyboard.type('4090')
  assert.equal(await p.locator('article').count(),1)
  await tab('Workloads')
  assert.equal(await p.locator('article').count(),3)
  await p.goBack()
  await p.waitForSelector('.machine')
  assert.equal(await p.inputValue('#search'),'4090')
  await p.click('#resetFilters')
  for(const width of [1440,1024,912,768,390,320]){
   await p.setViewportSize({width,height:800})
   for(const name of ['Cluster','Models','Workloads','Terminal','Chat','Assistant']){
    await tab(name)
    await fit()
   }
  }
  assert(!ops.includes('chat:state'))
  await tab('Models')
  await p.locator('.compact [data-action=models]').first().click()
  await p.waitForSelector('#ov-models')
  await p.keyboard.press('Escape')
  await tab('Chat')
  await p.click('#toggle')
  await p.waitForSelector('#chatNodes input')
  await fit()
  await tab('Cluster')
  await p.locator('article button').first().focus()
  await p.evaluate(()=>refresh())
  assert(await p.evaluate(()=>document.activeElement.matches('article button')))
  await fit()
  admin=false
  await p.goto('http://rackpilot.test/?viewer#Models')
  await p.waitForSelector('.machine')
  assert.equal(await p.locator('nav button:visible').count(),3)
  assert.deepEqual(errors,[])
  console.log('Navigation, layout, permissions and refresh passed')
 }finally{await browser.close()}
})()
