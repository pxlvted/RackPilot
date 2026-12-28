const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const {spawn}=require('node:child_process')
const {mkdtempSync,rmSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join}=require('node:path')
const {once}=require('node:events')


module.exports=async function withDashboard(defaultPort,check){
 const home=mkdtempSync(join(tmpdir(),'rack-ui-'))
 const port=process.env.TEST_PORT||defaultPort
 const server=spawn(process.execPath,['controller/dashboard.js'],{cwd:join(__dirname,'..'),env:{...process.env,PORT:port,RACK_HOME:home},stdio:['ignore','pipe','inherit']})
 const exited=once(server,'exit')
 let browser
 try{
  await Promise.race([once(server.stdout,'data'),exited.then(()=>{throw Error('Test controller failed to start')})])
  browser=await chromium.launch({channel:'msedge',headless:true})
  const page=await browser.newPage()
  const origin='http://127.0.0.1:'+port
  const login=await page.request.post(origin+'/api',{headers:{Origin:origin},data:{op:'auth:setup',name:'tester',password:require('node:crypto').randomUUID()}})
  assert.deepEqual(await login.json(),{})
  page.setDefaultTimeout(6000)
  await check(page,origin)
 }finally{
  server.kill()
  await exited
  await browser?.close()
  rmSync(home,{recursive:true,force:true})
 }
}
