const http=require('node:http')
const os=require('node:os')
const fs=require('node:fs')
const path=require('node:path')
const crypto=require('node:crypto')

function networks(){
 const results=[]
 for(const [name,list] of Object.entries(os.networkInterfaces())){
  for(const {family,address,internal} of list){
   if(internal||family!=='IPv4')continue
   const [a,b]=address.split('.').map(Number)
   if(a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168)||(a===100&&b>=64&&b<=127)){
    const priority=/wi-fi|ethernet$|^en\w*$/i.test(name)?0:/tailscale|vpn/i.test(name)?1:/vmware|virtual|vethernet|docker/i.test(name)?3:2
    results.push({name,address,priority})
   }
  }
 }
 return results.sort((a,b)=>a.priority-b.priority)
}

// Double quotes delimit the script in both PowerShell and POSIX shells.
// Only the validated IPv4 address, port and hex strings vary.
function command(url,digest){
 return `node -e "const fs=require('fs'),p=require('path'),d=p.join(require('os').homedir(),'.rackpilot'),f=p.join(d,'join-cluster.cjs');fetch('${url}',{redirect:'error',signal:AbortSignal.timeout(60000)}).then(async r=>{if(r.ok===false)throw Error('Download expired. Copy a fresh command.');const b=Buffer.from(await r.arrayBuffer());require('assert').strictEqual(require('crypto').createHash('sha256').update(b).digest('hex'),'${digest}','Download verification failed');fs.mkdirSync(d,{recursive:true,mode:448});const t=f+'.'+process.pid+'.tmp';fs.writeFileSync(t,b,{flag:'wx',mode:384});fs.renameSync(t,f);console.log('Saved',f);require(f)}).catch(e=>{console.error(e.message);process.exitCode=1})"`
}
function setupFiles(agent){
 const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8').replaceAll('\r\n','\n')
 const setup=read('setup-ai.cjs').replace('__AGENT__',agent.toString('base64'))
  .replace('__REQ__',Buffer.from(read('requirements-hf.txt')).toString('base64'))
 const payload=Buffer.from(setup).toString('base64')
 return new Map([['join-cluster.cjs',agent],...['setup-worker.ps1','setup-worker.sh'].map(name=>
  [name,Buffer.from(read(name).replace('__SETUP__',payload))])])
}
function fullCommand(platform,url,hash){
 if(platform==='windows')return `& { $ErrorActionPreference='Stop'; $f=[IO.Path]::GetTempFileName(); try { Invoke-WebRequest -UseBasicParsing -Uri '${url}' -OutFile $f; if((Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash -ne '${hash}'){throw 'Installer verification failed'}; & ([scriptblock]::Create([IO.File]::ReadAllText($f))) } finally { Remove-Item -LiteralPath $f -Force } }`
 return `(set -eu; f=$(mktemp); trap 'rm -f "$f"' EXIT; curl -fsS '${url}' -o "$f"; if command -v sha256sum >/dev/null; then sum=$(sha256sum "$f"); else sum=$(shasum -a 256 "$f"); fi; [ "\${sum%% *}" = '${hash}' ] || { echo 'Installer verification failed'; exit 1; }; sh "$f")`
}
function createInstaller(getNetworks=networks,port=3081,ttl=900000){
 let current,queue=Promise.resolve()
 function stop(){
  if(!current)return
  const {server,timer}=current
  current=null;clearTimeout(timer)
  server.close()
  server.closeAllConnections()
 }
 async function handle(a){
  if(a.op==='install:networks')return getNetworks()
  if(a.op==='install:stop'){
   if(current?.id===a.id)stop()
   return {}
  }
  if(a.op!=='install:start'||!getNetworks().some(n=>n.address===a.address))throw Error('Choose a private LAN or VPN address on this computer.')
  const platform=a.platform||'agent'
  if(!['windows','unix','agent'].includes(platform))throw Error('Unknown installation platform')
  if(current?.address===a.address&&current.expires>Date.now()+30000)return current.tickets[platform]
  stop()
  const files=setupFiles(fs.readFileSync(path.join(__dirname,'join-cluster.js')))
  const id=crypto.randomBytes(24).toString('hex'),route='/'+id+'/'
  const expires=Date.now()+ttl
  const server=http.createServer({requestTimeout:10000,headersTimeout:8000},(req,res)=>{
   res.setHeader('Cache-Control','no-store')
   res.setHeader('Connection','close')
   const name=req.url.startsWith(route)?req.url.slice(route.length):''
   const data=files.get(name)
   if(req.method!=='GET'||!data||Date.now()>=expires){
    res.writeHead(404);return res.end()
   }
   res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':data.length,
    'Content-Disposition':'attachment; filename="'+name+'"','X-Content-Type-Options':'nosniff'})
   res.end(data)
  })
  server.maxConnections=16
  await new Promise((resolve,reject)=>{
   server.once('error',reject)
   server.listen(port,a.address,resolve)
  })
  const url='http://'+a.address+':'+server.address().port+route
  const tickets={}
  for(const [kind,name] of Object.entries({agent:'join-cluster.cjs',windows:'setup-worker.ps1',unix:'setup-worker.sh'})){
   const digest=crypto.createHash('sha256').update(files.get(name)).digest('hex')
   tickets[kind]={id,expires,command:kind==='agent'?command(url+name,digest):fullCommand(kind,url+name,digest)}
  }
  current={id,server,address:a.address,expires,tickets,timer:setTimeout(stop,ttl)}
  return tickets[platform]
 }
 return a=>{
  const next=queue.then(()=>handle(a))
  queue=next.catch(()=>{})
  return next
 }
}
module.exports={createInstaller}


