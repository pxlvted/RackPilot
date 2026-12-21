const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
async function main(){
 const browser=await chromium.launch({channel:'msedge',headless:true})
 try{
  const page=await browser.newPage()
  page.setDefaultTimeout(5000)
  await page.setContent('<section></section>')
  await page.addScriptTag({path:'storage-ui.js'})
  await page.evaluate(()=>{
   window.esc=s=>String(s).replaceAll('<','&lt;')
   const inventory={drives:[{path:'/',fs:'overlay',id:'root'},{path:'/worker',id:'worker'}],disks:[{device:'/dev/vdb',size:1000*2**30}],storage:{home:'/worker',locations:{models:{},data:{},cache:{},output:{}}}}
   window.api=async(op,args)=>{
    if(!args.password)throw Error('Missing password')
    if(op==='drives:scan')return [{path:'/mnt/ssd',source:'/dev/vdb1',fs:'ext4',token:'test',mode:'mount',size:1000*2**30}]
    if(op!=='drives:share'||!args.mount||args.token!=='test')throw Error('Unexpected request')
    return {...inventory,drives:[...inventory.drives,{path:'/mnt/ssd',id:'ssd',free:2**39}]}
   }
   renderStorage(document.querySelector('section'),{tunnel:{username:'test'}},inventory)
  })
  const pass=page.getByLabel('Host SSH password')
  await pass.fill('fixture')
  await page.getByText('Scan host drives').click()
  assert.equal(await pass.inputValue(),'')
  await pass.fill('fixture')
  page.once('dialog',d=>d.accept())
  await page.getByText('Mount and share drive').click()
  for(const label of ['Model weights','Training data','Cache','Models and saves']){
   await page.getByLabel(label+' drive').selectOption('ssd')
   assert.match(await page.getByLabel(label+' folder').inputValue(),/^Rackpilot\//)
  }
  console.log('Host scan, password clearing, confirmation and four drive selectors passed')
 }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
