const {createInstaller}=require('./installer')
const assert=require('node:assert/strict')
const {spawn}=require('node:child_process')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const base=fs.mkdtempSync(path.join(os.tmpdir(),'rackpilot-download-'))
const address='127.0.0.1',url='http://127.0.0.1:14180',children=[]
const install=createInstaller(()=>[{address}],0,20000)
const ticketURL=t=>t.command.match(/fetch\('([^']+)'/)[1]
function start(args,match){
 const p=spawn(process.execPath,args,{windowsHide:true,env:{...process.env,HOME:base,USERPROFILE:base,RACK_HOME:path.join(base,args[0]==='-e'?'worker':'dashboard'),PORT:'14180',BIND:address,AGENT_PORT:'18120'}})
 children.push(p)
 return new Promise((resolve,reject)=>{
  let out=''
  p.stdout.on('data',b=>{out+=b;const m=out.match(match);if(m)resolve(m[0])})
  p.stderr.on('data',b=>console.error(b.toString().slice(-180)))
  p.on('exit',code=>reject(Error('Exited '+code)))
 })
}
async function api(op,args={}){
 return (await fetch(url+'/api',{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify({op,...args})})).json()
}
async function main(){
 assert.equal(os.homedir()===base,false)
 await start(['dashboard.js'],/http:/)
 await assert.rejects(install({op:'install:start',address:'0.0.0.0'}))
 const ticket=await install({op:'install:start',address})
 const link=ticketURL(ticket)
 assert.equal((await fetch(new URL('/api',link))).status,404)
 assert.equal((await fetch(link,{method:'POST'})).status,404)
 const code=ticket.command.match(/^node -e "([^"]+)"$/)[1]
 assert(!/[!$`]/.test(code))
 const key=await start(['-e',"if(require('os').homedir()!==process.env.USERPROFILE)throw Error('Unexpected home');"+code],/127\.0\.0\.1:18120\/\S+/)
 assert.deepEqual(fs.readFileSync(path.join(base,'.rackpilot','join-cluster.cjs')),fs.readFileSync('join-cluster.js'))
 const pair=await api('pair',{key});assert(pair.pin,pair.error)
 await install({op:'install:stop',id:ticket.id})
 await assert.rejects(fetch(link))
 assert((await api('list'))[0].online)
 const short=createInstaller(()=>[{address}],0,100)
 const expired=await short({op:'install:start',address})
 await new Promise(resolve=>setTimeout(resolve,200))
 await assert.rejects(fetch(ticketURL(expired)))
 console.log('Agent download, file integrity, pairing, isolated routes, revocation and expiry passed')
}
const timer=setTimeout(()=>{children.forEach(p=>p.kill());process.exit(1)},35000)
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timer);children.forEach(p=>p.kill())})
