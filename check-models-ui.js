const {chromium}=require('playwright-core'),assert=require('assert/strict')
const fs=require('fs'),path=require('path'),os=require('os'),{spawn}=require('child_process')
const root=fs.mkdtempSync(path.join(os.tmpdir(),'rack-model-ui-')),url='http://127.0.0.1:13861',children=[]
function launch(name,re){
 const p=spawn(process.execPath,[name+'.js'],{env:{...process.env,BIND:'127.0.0.1',AGENT_PORT:'18861',PORT:'13861',RACK_HOME:path.join(root,name),HF_HOME:path.join(root,'hf'),HF_HUB_CACHE:path.join(root,'hub'),HF_HUB_DISABLE_IMPLICIT_TOKEN:'1',HF_HUB_DISABLE_XET:'1'}})
 children.push(p);p.stderr.pipe(process.stderr)
 return new Promise(resolve=>p.stdout.on('data',b=>{const m=String(b).match(re);if(m)resolve(m[0])}))
}
async function test(){
 await launch('dashboard',/http/)
 const key=await launch('join-cluster',/127\.0\.0\.1:\d+\/\S+/)
 const response=await fetch(url+'/api',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({op:'pair',key})})
 assert((await response.json()).pin)
 const browser=await chromium.launch({channel:'msedge',headless:true})
 try{
 const p=await browser.newPage()
 p.setDefaultTimeout(18000)
 p.on('pageerror',e=>console.error(e.message))
 await p.goto(url)
 await p.click('nav [data-page=Models]')
 await p.click('[data-action=models]')
 const repo='hf-internal-testing/tiny-random-LlamaForCausalLM'
 await p.fill('.model-tools input',repo)
 await p.click('[data-download]')
 await p.locator('.model-task').filter({hasText:'Downloaded'}).waitFor({timeout:90000})
 assert.match(await p.locator('.model-row').innerText(),/MiB/)
 p.once('dialog',d=>d.dismiss())
 await p.click('.model-delete')
 assert.equal(await p.locator('.model-row').count(),1)
 await p.setViewportSize({width:375,height:800})
 assert(await p.locator('dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
 await p.click('.model-row button.primary,.model-row button:first-of-type')
 await p.check('dialog [data-fallback]')
 await p.click('#submit')
 await p.locator('#chatStatus').filter({hasText:'Ready'}).waitFor({timeout:160000})
 console.log('Download, size, cancelled deletion, mobile layout and Run & chat passed')
 await p.click('#unload')
 }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>children.forEach(p=>p.kill()))
