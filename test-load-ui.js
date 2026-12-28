const fs=require('node:fs'),assert=require('node:assert/strict')
const {chromium}=require('playwright-core')
async function run(){
 const browser=await chromium.launch({channel:'msedge',headless:true})
 try{
  const page=await browser.newPage()
  page.setDefaultTimeout(4000)
  await page.setContent('<div id="chatPane"><aside><div id="chatLoad"></div></aside></div>')
  await page.addStyleTag({path:'style.css'})
  await page.addScriptTag({path:'placement.js'})
  const source=fs.readFileSync('chat-ui.js','utf8').split('function chatSource')[0]
  await page.addScriptTag({content:source+`
   const root=document.querySelector('#chatLoad'),demo=false,esc=String
   const real=['a','b'].map(pin=>({pin,name:pin,gpus:[{name:'GPU',total:8192,used:0}]}))
   async function api(){return {context:8192,layers:8,hidden:128,heads:4,kv:2,dim:32,width:512,vocab:1024}}
   root.innerHTML=loadControls(false,true)
   bindPreview(root,()=>({pins:['a','b']}))
  `})
  await page.click('summary')
  const read=()=>page.evaluate(()=>loadOptions(root))
  assert.deepEqual(await read(),{settings:{}})
  await page.click('[data-length="16384"]')
  await page.fill('[data-load=batch]','64')
  await page.press('[data-slider=reserve]','ArrowRight')
  await page.click('[data-preview]')
  await page.selectOption('[data-mode]','Manual')
  await page.locator('[data-target]').first().selectOption('CPU')
  const result=await read()
  assert.deepEqual(result.settings,{context:8192,batch:64,reserve:11})
  assert.equal(result.layout[0].cpu,true)
  assert.equal(result.layout.reduce((n,row)=>n+row.count,0),8)
  for(const width of [360,1280]){
   await page.setViewportSize({width,height:800})
   assert(await page.locator('.load-options').evaluate(el=>el.scrollWidth<=el.clientWidth))
  }
  await page.selectOption('[data-load=device]','cpu')
  assert.equal((await read()).settings.reserve,undefined)
  await page.selectOption('[data-load=device]','auto')
  assert.deepEqual(await read(),result)
  await page.click('[data-defaults]')
  assert.deepEqual(await read(),{settings:{}})
  await page.evaluate(()=>{
   const dialog=document.createElement('dialog')
   dialog.innerHTML='<form>'+loadControls()+'</form>'
   document.body.append(dialog)
   bindPreview(dialog,()=>({pins:['a']}))
   dialog.showModal()
   dialog.querySelector('details').open=true
  })
  await page.check('dialog [data-fallback]')
  await page.selectOption('dialog [data-load=attention]','sdpa')
  await page.selectOption('dialog [data-load=precision]','float16')
  await page.fill('dialog [data-load=threads]','6')
  assert.deepEqual(await page.evaluate(()=>loadOptions(document.querySelector('dialog')).settings),
   {attention:'sdpa',precision:'float16',threads:6})
  console.log('Load controls passed')
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
