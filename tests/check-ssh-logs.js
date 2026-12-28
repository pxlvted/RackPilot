require('./test-ui-helper')('39680',async (p,origin)=>{
 let started=false
 await p.route('**/api',route=>{
  const {op,reinstall}=route.request().postDataJSON()
  if(op==='setup:start'||op==='setup:inspect')require('assert').equal(reinstall,true)
  const send=json=>route.fulfill({json})
  if(op==='list')return send([{name:'Test',pin:'test',online:false}])
  if(op==='setup:inspect')return send({fingerprint:'test'})
  if(op==='setup:start'){started=true;return send({active:true,host:'10.0.0.1',message:'Installing',logs:['Downloading packages']})}
  if(op==='setup:status')return send(started?{active:false,linked:true,host:'10.0.0.1',message:'Worker installed and linked',logs:['Downloading packages','Worker installed and linked']}:{active:false})
  return route.continue()
 })
 p.on('dialog',d=>{require('assert').match(d.message(),/previous dashboard/);d.accept()})
 await p.goto(origin)
 await p.click('#add')
 await p.fill('#sshHost','10.0.0.1');await p.fill('#sshUser','test');await p.fill('#sshPass','test')
 await p.check('#sshReinstall')
 await p.click('#submit')
 await p.locator('#sshLog').filter({hasText:'Downloading packages'}).waitFor()
 await p.getByText('View servers').waitFor()
 await p.click('#close');await p.click('#add')
 await p.locator('#sshLog').filter({hasText:'Worker installed and linked'}).waitFor()
 console.log('Logs, completion and reopening passed')
}).catch(e=>{console.error(e);process.exitCode=1})
