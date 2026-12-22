const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const assets={
 'icons.js':'node_modules/lucide/dist/umd/lucide.min.js',
 'term.js':'node_modules/@xterm/xterm/lib/xterm.js',
 'term.css':'node_modules/@xterm/xterm/css/xterm.css'
}
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true})
 try{
  const p=await browser.newPage()
  p.setDefaultTimeout(4000)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  let offline=true
  await p.route('**/*',route=>{
   const path=new URL(route.request().url()).pathname.slice(1)
   if(!path)return route.fulfill({contentType:'text/html',body:fs.readFileSync('index.html','utf8').replace('ACCOUNT_DATA',JSON.stringify({admin:true,name:'test'}))})
   if(path==='api'){
    const {op}=route.request().postDataJSON()
    if(op==='list')return route.fulfill({json:offline?{error:'Unavailable'}:[]})
    return route.fulfill({json:{}})
   }
   if(/^[a-z-]+\.(js|css)$/.test(path))return route.fulfill({path:assets[path]||path})
   return route.abort()
  })
  await p.goto('http://rackpilot.test/')
  await p.waitForSelector('#connectionNotice')
  assert.equal(await p.locator('[data-action=pair]').count(),0)
  offline=false
  await p.click('#retryConnection')
  await p.waitForSelector('#grid article')
  await p.fill('#search','Atlas')
  for(const width of [320,390,600,768,1024,1150,1440]){
   await p.setViewportSize({width,height:850})
   for(const tab of ['Workloads','Models','Terminal','Chat','Assistant','Cluster']){
    await p.click('nav [data-page='+tab+']')
    const overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
    if(overflow>0)errors.push({width,tab,overflow})
   }
   assert.equal(await p.inputValue('#search'),'Atlas')
  }
  await p.fill('#search','Orion')
  await p.click('#selectIdle')
  assert.match(await p.textContent('#hint'),/^1 selected/)
  await p.fill('#search','Atlas')
  assert.match(await p.textContent('#hint'),/1 hidden by filters/)
  await p.click('#selectIdle')
  assert.ok(await p.isDisabled('#train'))
  await p.click('#toggle')
  offline=true
  await p.evaluate(()=>refresh())
  await p.click('nav [data-page=Terminal]')
  assert.equal(await p.textContent('#mode'),'Controller unavailable')
  offline=false
  await p.click('#retryConnection')
  await p.waitForSelector('#connectionNotice',{state:'hidden'})
  await p.evaluate(async()=>{
   const original=api
   let resolveOld
   api=()=>new Promise(resolve=>{resolveOld=resolve})
   const pending=refresh()
   api=original
   await refresh()
   resolveOld(samples)
   await pending
   if(real.length)throw Error('Stale response replaced current data')
   let finish
   modal('First','','Save',()=>new Promise(resolve=>{finish=resolve}))
   $('form').requestSubmit()
   dialog.close()
   modal('Second','<input value="Draft">','Save',async()=>{})
   finish()
   await new Promise(resolve=>setTimeout(resolve,50))
   if(!dialog.open||$('body').querySelector('input').value!=='Draft')throw Error('Lost dialog')
  })
  assert.deepEqual(errors,[])
  console.log('Dashboard navigation, layouts and reconnect passed')
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
