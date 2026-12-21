const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
async function test(){
 const browser=await chromium.launch({channel:'msedge',headless:true})
 try{
  const p=await browser.newPage({viewport:{width:375,height:800}})
  p.setDefaultTimeout(6000)
  await p.setContent('<dialog open><div id="ov-models"></div></dialog>')
  await p.addStyleTag({path:'models.css'})
  await p.addScriptTag({path:'models-ui.js'})
  await p.evaluate(async()=>{
   document.body.insertAdjacentHTML('afterbegin','<main><section class="toolbar"></section></main>')
   window.$=id=>document.getElementById(id)
   window.esc=s=>s.replaceAll('<','&lt;')
   const model={repo:'sample/tiny',revisions:['abc']}
   window.api=async(op,{pin})=>{
    if(pin==='Down')throw Error('Unavailable')
    return {rows:pin==='Client'?[]:[model,{repo:'partial',revisions:[]}],shared:[model]}
   }
   await renderModelInventory(['Library','Client','Backup','Down','Offline'].map(name=>({name,pin:name,online:name!=='Offline'})))
  })
  assert.deepEqual(await p.locator('#modelInventory .model-row').allTextContents(),['sample/tinyStored on Backup, Library'])
  assert.match(await p.locator('#modelInventory').innerText(),/Cache unavailable · Down/)
  assert.match(await p.locator('#modelInventory').innerText(),/Offline · Offline/)
  await p.evaluate(()=>renderModelInventory([]))
  assert.equal(await p.locator('#modelInventory').count(),0)
  await p.evaluate(()=>{
   window.can=()=>true
   window.dialog=document.querySelector('dialog')
   window.esc=s=>s.replaceAll('<','&lt;')
   window.settings={pin:'',keep:false}
   window.api=async(op,a)=>{
    if(op==='models:settings')return settings
    if(op==='models:configure')return window.settings={pin:a.server?a.pin:'',keep:a.keep,name:'Library'}
    if(op==='models:list')return {rows:[],shared:[{repo:'sample/tiny',bytes:256,revisions:['a'.repeat(40)]}],server:'Library'}
   }
   renderModels(document.querySelector('#ov-models'),{pin:'node',name:'worker'})
  })
  await p.check('[data-server]')
  assert(await p.isDisabled('[data-keep]'))
  await p.click('.model-storage button')
  assert.equal(await p.evaluate(()=>settings.pin),'node')
  await p.uncheck('[data-server]')
  await p.check('[data-keep]')
  await p.click('.model-storage button')
  assert.equal(await p.evaluate(()=>settings.keep),true)
  assert.equal(await p.locator('.model-delete').count(),0)
  assert.match(await p.locator('.model-row').innerText(),/shared/)
  console.log('Storage selection, retention and shared model controls passed')
 }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})
