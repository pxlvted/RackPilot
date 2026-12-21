const {spawn,execFileSync}=require('child_process'),fs=require('fs'),os=require('os'),assert=require('assert')
const root=fs.mkdtempSync(os.tmpdir()+'/train-'),url='http://127.0.0.1:13280',children=[]
function launch(name,port,re){
 const p=spawn(process.execPath,[name+'.js'],{env:{...process.env,RACK_TEST_MODEL:require('path').resolve('.test-model'),RACK_HOME:root+'/'+port,BIND:'127.0.0.1',AGENT_PORT:String(port),PORT:'13280'}})
 children.push(p);p.stderr.pipe(process.stderr)
 return new Promise(resolve=>p.stdout.on('data',b=>{const m=b.toString().match(re);if(m)resolve(m[0])}))
}
async function api(op,args={}){return (await fetch(url+'/api',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})).json()}
async function test(){
 if(!process.argv[2])execFileSync('python',['tiny_fixture.py','.test-model']);await launch('dashboard',13280,/http/)
 const pins=[]
 for(const port of [17931,17932]){
 const key=await launch('join-cluster',port,/127\.0\.0\.1:\d+\/\S+/)
 const {pin,error}=await api('pair',{key});assert(pin,error);pins.push(pin)
 }

 const browser=await require('playwright-core').chromium.launch({channel:'msedge',headless:true})
 try{
  const page=await browser.newPage()
  page.on('pageerror',e=>console.error(e.message))
  await page.goto(url)
  const el=id=>page.locator('#'+id)
  await page.locator('#grid .pick input:enabled').first().waitFor()
  await el('selectIdle').click()
  await el('openChat').click()
  await el('chatRepo').fill(process.argv[2]||'rackpilot/tiny-test')
  await el('chatCpu').check()
  await el('host').click()
  let prev=''
  for(let i=0;i<240;i++){
   await page.waitForTimeout(1000)
   const status=await el('chatStatus').innerText()
   if(prev!==status)console.log(status)
   prev=status
   if(status==='Ready')break
   if(status==='Failed')throw Error(await el('chatError').innerText())
  }
  assert.equal(prev,'Ready')
  await el('maxTokens').fill('24')
  await el('temperature').fill('0')
  await el('prompt').fill('What is the capital of France?')
  await el('sendChat').click()
  await el('messages .assistant').waitFor({timeout:60000})
  await el('sendChat:enabled').waitFor({timeout:60000})
  console.log(await el('messages .assistant').innerText())
  await el('clearChat').click()
  await el('messages .assistant').waitFor({state:'detached'})
  await el('unload').click()
  await el('host').waitFor()
  console.log('Browser chat passed')
 }finally{await browser.close()}
}
const timer=setTimeout(()=>{children.forEach(p=>p.kill());process.exit(1)},400000)
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timer);children.forEach(p=>p.kill())})

