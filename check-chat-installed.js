const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
async function test(){
 const browser=await chromium.launch({channel:'msedge',headless:true})
 try{
  const p=await browser.newPage({viewport:{width:375,height:800}})
  p.setDefaultTimeout(4000)
  await p.setContent(require('fs').readFileSync('index.html','utf8').split('<script src="/app.js"')[0])
  await p.addStyleTag({path:'style.css'})
  await p.evaluate(()=>{
   Object.assign(window,{$:id=>document.getElementById(id),page:'Chat',demo:false,can:()=>true,
    selected:new Set(),state:()=> 'Idle',esc:String,memoryLabel:()=>'',stageDetails:()=>'',
    real:['a','b'].map(pin=>({pin,name:pin,chatPipeline:true})),
    api:async(op,data)=>{
     if(op==='chat:adapters')return [{repo:'sample/adapter',id:'adapter',title:'My model'}]
     if(op==='models:settings')return window.store||{}
     if(op==='models:list')return {rows:[{repo:data.pin==='store'?'sample/shared':'sample/local',
      revisions:(data.pin==='a'?['a','b']:['b']).map(x=>x.repeat(40))}]}
     if(op==='chat:load')window.load=data
     return {messages:[]}
    }})
  })
  await p.addScriptTag({path:'chat-ui.js'})
  await p.evaluate(()=>{showChat();return visitChat()})
  await p.selectOption('#chatAdapter','installed')
  assert(await p.isDisabled('#host'))
  await p.check('#chatNodes input[value=a]')
  assert.equal(await p.locator('#chatCached option').count(),4)
  await p.check('#chatNodes input[value=b]')
  assert.equal(await p.locator('#chatCached option').count(),3)
  await p.selectOption('#chatCached',{label:'My model'})
  await p.click('#host')
  assert.equal(await p.evaluate(()=>window.load.adapter),'adapter')
  await p.selectOption('#chatCached','sample/local@'+'b'.repeat(40))
  await p.click('#host')
  const load=await p.evaluate(()=>window.load)
  assert.deepEqual(load.pins,['a','b'])
  assert.equal(load.localRevision,'b'.repeat(40))
  assert.equal(load.repo,'sample/local')
  await p.evaluate(()=>window.store={pin:'store',name:'Library'})
  await p.click('#chatRescan')
  assert.match(await p.locator('#chatCached').innerText(),/sample\/shared/)
  await p.selectOption('#chatAdapter','')
  assert(await p.isVisible('#chatRepo'))
  console.log('Chat installed model checks passed')
 }finally{await browser.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})
