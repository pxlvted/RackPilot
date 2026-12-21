const {chromium}=require('playwright-core'),fs=require('fs'),path=require('path'),assert=require('assert')
const root=fs.mkdtempSync(path.join(require('os').tmpdir(),'rackpool-')),children=[],url='http://127.0.0.1:13741'
function launch(name,port,re){
 const p=require('child_process').spawn(process.execPath,[name+'.js'],{env:{...process.env,RACK_HOME:path.join(root,String(port)),BIND:'127.0.0.1',AGENT_PORT:String(port),PORT:'13741'}})
 children.push(p);p.stderr.pipe(process.stderr)
 return new Promise(resolve=>p.stdout.on('data',b=>{const m=b.toString().match(re);if(m)resolve(m[0])}))
}
async function api(op,args={}){return (await fetch(url+'/api',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})).json()}
async function test(){
 await launch('dashboard',13741,/http/)
 for(const port of [18741,18742]){
  const key=await launch('join-cluster',port,/127\.0\.0\.1:\d+\/\S+/)
  assert((await api('pair',{key})).pin)
 }
 const browser=await chromium.launch({channel:'msedge',headless:true})
 try{
  const p=await browser.newPage();p.setDefaultTimeout(18000)
  p.on('pageerror',e=>console.error(e))
  await p.goto(url)
  await p.locator('#grid [data-action=more]').first().click()
  assert.equal(await p.locator('#controllerStorage').count(),0)
  await p.locator('.ov-tabs [data-panel=storage]').click()
  await p.locator('#ov-storage select').first().waitFor({timeout:45000})
  assert.equal(await p.locator('#ov-storage select').count(),4)
  assert((await p.locator('#ov-storage').innerText()).includes('Models and saves'))
  console.log('Local storage controls available without storage pool')
 }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>children.forEach(p=>p.kill()))
