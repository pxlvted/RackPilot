const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),{pathToFileURL}=require('node:url')
const expected=require('../scripts/linux-command').command()
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true})
 try{
  const page=await browser.newPage({permissions:['clipboard-read','clipboard-write']})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const read=()=>page.evaluate(()=>navigator.clipboard.readText())
  await page.goto(pathToFileURL(path.resolve('dist/Rackpilot-Linux.html')).href)
  await page.context().setOffline(true)
  assert.equal(await page.locator('#command').inputValue(),expected)
  await page.locator('#copy').click()
  await page.waitForFunction(()=>document.querySelector('#note').textContent.includes('Copied.')||document.querySelector('#manual').open)
  assert.equal((await read()).replaceAll('\r\n','\n'),expected)
  assert.equal(fs.readFileSync('dist/Rackpilot-Linux.txt','utf8'),expected+'\n')
  assert.deepEqual(errors,[])
  console.log('Offline copy page and text command match.')
 }finally{await browser.close()}
})()
