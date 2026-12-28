const {spawn}=require('node:child_process')
const path=require('node:path')
let stopping=false,child,timer,failures=0
function launch(){
 const started=Date.now()
 child=spawn(process.execPath,[path.join(__dirname,'controller','dashboard.js')],{cwd:__dirname,stdio:'inherit',windowsHide:true})
 console.log('Rackpilot controller PID '+child.pid)
 child.once('error',e=>console.error(e.message))
 child.once('close',(code,signal)=>{
  if(stopping||code===0||code===98||signal==='SIGINT')return
  failures=Date.now()-started>30000?0:failures+1
  const delay=Math.min(60000,2000*2**Math.min(failures,5))
  console.error('Rackpilot controller exited. Restarting in '+delay/1000+' seconds.')
  timer=setTimeout(launch,delay)
 })
}
function stop(){
 stopping=true
 clearTimeout(timer)
 if(child?.exitCode===null)child.kill()
}
process.on('SIGINT',stop)
process.on('SIGTERM',stop)
launch()

