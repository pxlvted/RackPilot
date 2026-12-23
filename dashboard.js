const {Client}=require('ssh2'),{keys,read,save,hash}=require('./common'),fs=require('fs'),http=require('http'),{WebSocketServer}=require('ws')
const key=keys('controller'),nodes=read('nodes',[]),port=Number(process.env.PORT||3080),addr='127.0.0.1:'+port,origin='http://'+addr
const tunnelKey=keys('ssh-tunnel')
async function connect(n){
 const outer=n.tunnel?await require('./ssh-tunnel').open(n,tunnelKey.private):null
 return new Promise((resolve,reject)=>{
 const c=new Client()
 if(outer){
  c.once('close',()=>outer.client.end())
  outer.stream.on('error',()=>c.end())
 }
 c.on('error',e=>{outer?.client.end();reject(e)}).once('ready',()=>resolve(c)).on('close',()=>reject(Error('Disconnected')))
 c.connect({sock:outer?.stream,host:n.host,port:n.port,hostVerifier:b=>hash(b)===n.pin,readyTimeout:30000,keepaliveInterval:10000,keepaliveCountMax:12,username:'pilot',privateKey:key.private})
 })
}
const bandwidth=require('./bandwidth')
const watching=new WeakMap()
function watch(n){
 clearTimeout(watching.get(n))
 watching.set(n,setTimeout(()=>{
  if(nodes.includes(n))run(n,{op:'status'}).catch(()=>watch(n))
 },15000).unref())
}
async function run(n,a){
 const started=performance.now()
 const c=await connect(n)
 if(a.op==='status')a={op:'status',handshake:performance.now()-started}
 if(['start','models:download'].includes(a.op))watch(n)
 try{return await new Promise((resolve,reject)=>{
 const timer=setTimeout(()=>reject(Error('Request timed out')),['model:describe','status','logs','stop','models:list','models:delete','models:download','inventory','storage','volumes','start'].includes(a.op)?30000:8000)
 c.once('close',()=>{clearTimeout(timer);reject(Error('Offline'))})
 c.exec(JSON.stringify(a),(err,s)=>{
 if(err)return reject(err)
 let out='';s.on('error',reject).on('data',b=>out+=b).on('end',()=>{clearTimeout(timer);try{
  const result=JSON.parse(out)
  if(a.op==='status'){
   bandwidth.setRate(n,result.bandwidth?.limit)
   if(result.job?.running||result.transferring)watch(n)
   else clearTimeout(watching.get(n))
  }
  resolve(result)
 }catch{reject(Error('Invalid reply'))}})
 })
 })}finally{c.end()}
}
const workerStatus=require('./worker-status')(n=>run(n,{op:'status'}))
const hostSSH=require('./host-ssh')
let training,chat
const hostCommands=new Set()
const updates=require('./updates')(nodes,run,connect,n=>hostCommands.has(n.pin)||active?.readyState===1&&active.workerPin===n.pin)
async function register(n,password,name){
 const r=await run(n,{op:'status'})
 if(!r.name||r.error)throw Error('Worker identity check failed')
 require('./pool').invalidate(n.pin)
 n.hostname=r.name
 await hostSSH.remember(n,password)
 const i=nodes.findIndex(x=>x.pin===n.pin)
 n.name=name||(nodes[i]?.hostname&&nodes[i].name!==nodes[i].hostname?nodes[i].name:r.name)
 if(i<0)nodes.push(n);else nodes[i]=n
 save('nodes',nodes)
 return n
}
const provision=require('./ssh-setup').setup(nodes,tunnelKey.public,key.public,register)
let sharing=false
async function hostDrive(n,a){
 const attach=a.op==='drives:share'
 if(!n.tunnel?.expected||!n.tunnel.username)throw Error('Requires a worker linked via SSH.')
 if(attach&&(typeof a.token!=='string'||!/^[a-f0-9]{64}$/.test(a.token)))throw Error('Scan the host again.')
 if(attach)sharing=true
 try{
  if(attach){
   if(hostCommands.has(n.pin)||updates.status().active||(await provision({op:'setup:status'})).active||
     (await training({op:'progress'})).active||(await chat({op:'chat:state'})).status!=='Unloaded'||
     (await run(n,{op:'status'})).job?.running||active?.workerPin===n.pin&&active.readyState===1)
    throw Error('Finish jobs, updates, installations and terminal sessions before sharing a drive.')
  }
  const script=fs.readFileSync(__dirname+'/share-drive.sh','utf8').replace(/\r/g,'')+'\n'+(attach?'apply '+a.token+(a.mount===true?' mount':' share'):'share')+'\n'
  const result=await require('./restart-container').admin(n,a.password,script,'access the managed Docker worker')
  if(attach){
   require('./pool').invalidate(n.pin)
   return run(n,{op:'inventory'})
  }
  return result.split('\n').filter(line=>/^VOLUME [a-f0-9]{64} /.test(line)).map(line=>{
   const [,token,path,source,fs,mode,sectors]=line.split(' ')
   return {token,path,source,fs,mode,size:Number(sectors)*512}
  })
 }finally{if(attach)sharing=false}
}
const cards=require('./model-cards')(nodes,connect,a=>api(a),ids=>training.forget(ids))
let startingTraining=false
async function api(a,user){
 if(a.op==='cards:delete'&&startingTraining)throw Error('Wait for training to start before deleting a model.')
 if(a.op==='train'&&cards.blocked(a.parent))throw Error('Model deletion in progress.')
 if(a.op?.startsWith('cards:'))return cards.handle(a,user)
 if(a.op==='models:configure'&&cards.busy()&&typeof a.server==='boolean')throw Error('Wait for model training and export to finish.')

 if(sharing&&['drives:share','updates:start','updates:restart','setup:start','remove','train','chat:load','start','storage','models:delete','models:download'].includes(a.op))throw Error('A worker is connecting storage. Try again shortly.')
 if(a.op?.startsWith('setup:'))return provision(a)
 if(a.op==='updates:status')return updates.status()
 if(a.useSaved&&['updates:restart','drives:share','drives:scan'].includes(a.op)){
  a={...a,password:hostSSH.savedPassword}
 }
 if(a.op==='updates:restart')return updates.restart(a.pin,a.password)
 if(a.op==='updates:start')return updates.start()
 if(a.op==='update')throw Error('Use the worker update panel')
 if(a.op==='pair')throw Error('Use SSH setup to link servers.')
 if(a.op?.startsWith('install:'))throw Error('Reload Rackpilot to use the standalone installer.')
 if(a.op?.startsWith('chat:'))return chat(a)
 if(a.op?.startsWith('pool:'))throw Error('Storage is managed on each worker')
 if(a.op==='model:describe'||a.op==='model:source'||a.op==='train'&&a.borrow)throw Error('Internal model operation')
 if(a.op==='vault')throw Error('Internal storage operation')
 if(a.op==='hub'){
  const url=new URL('https://huggingface.co/api/models')
  url.search=new URLSearchParams({search:String(a.query).slice(0,100),pipeline_tag:'text-generation',limit:15,sort:'downloads',direction:-1})
  const resp=await fetch(url,{signal:AbortSignal.timeout(12000),redirect:'error'})
  if(!resp.ok)throw Error('Hub search unavailable. Enter a repository ID directly.')
  return (await resp.json()).map(m=>m.id)
 }
 if(a.op==='progress'){
  const run=await training(a)
  const model=cards.identify(run.id)
  return model?{...run,name:model.title}:run
 }
 if(a.op==='train'){
  if(startingTraining)throw Error('Training is starting')
  startingTraining=true
  try{return await training(a)}finally{startingTraining=false}
 }
 if(a.op==='cancel')return training(a)
 if(a.op==='list')return Promise.all(nodes.map(async n=>({...n,...await workerStatus.list(n),name:n.name,hostLogin:hostSSH.exists(n)})))

 if(a.op==='host:targets')return nodes.filter(n=>n.tunnel).map(n=>({
  name:n.name,pin:n.pin,host:n.host,port:n.port,username:n.tunnel.username,expected:n.tunnel.expected,
  hostLogin:hostSSH.exists(n),busy:sharing||updates.locked(n.pin)||hostCommands.has(n.pin)
 }))
 const n=nodes.find(x=>x.pin===a.pin);if(!n)throw Error('Unknown node')
 if((a.op==='host:exec'||a.op==='host:credential')&&a.target){
  const t=a.target
  if(!n.tunnel||t.expected!==n.tunnel.expected||t.username!==n.tunnel.username||t.host!==n.host||t.port!==n.port)throw Error('SSH target changed. Review the new link first.')
 }
 if(a.op==='nodes:rename'){
  if(typeof a.name!=='string')throw Error('Enter a server name.')
  const hostname=n.hostname||n.name
  const name=require('./ssh-setup').serverName(a.name)||hostname
  save('nodes',nodes.map(node=>node===n?{...node,name,hostname}:node))
  Object.assign(n,{name,hostname})
  return {name}
 }
 if(a.op==='host:credential'){
  if(a.useSaved){
   const c=await hostSSH.open(n)
   c.end()
   if(!nodes.includes(n))throw Error('Server changed')
   return {}
  }
  if(typeof a.password!=='string')throw Error('Enter the SSH password.')
  const c=await hostSSH.open(n,a.password)
  c.end()
  if(!nodes.includes(n))throw Error('Server changed')
  await hostSSH.remember(n,a.password,()=>nodes.includes(n))
  return {}
 }
 if(a.op==='host:exec'){
  if(sharing||updates.locked(n.pin)||hostCommands.has(n.pin))throw Error('Host busy')
  hostCommands.add(n.pin)
  try{return await hostSSH.execute(n,a.command,a.timeoutSeconds,()=>nodes.includes(n))}finally{hostCommands.delete(n.pin)}
 }
 const library=require('./model-store')
 if(a.op==='models:settings')return library.settings(nodes,n.pin)
 if(a.op==='models:configure')return library.configure(nodes,n,a)
 if(a.op==='remove'&&library.settings(nodes,n.pin).pin===n.pin)throw Error('Disable or move model storage in Models before removing this server.')
 if(a.op==='models:download'){
  const target=library.server(nodes)||n
  if(updates.locked(target.pin))throw Error('Worker update in progress')
  return run(target,a)
 }
 if(a.op==='models:list'){
  const trained=await chat({op:'chat:adapters'})
  const store=library.server(nodes)
  if(store&&store!==n){
   const [local,remote]=await Promise.all([run(n,a),run(store,a).catch(()=>null)])
   if(remote?.rows)return {...local,trained,shared:remote.rows,task:remote.task,server:store.name}
   return {...local,trained,storageError:remote?.error||'Storage server offline'}
  }
  return {...await run(n,a),trained}
 }
 if(a.op==='drives:scan'||a.op==='drives:share')return hostDrive(n,a)
 if(['models:delete','models:download','remove','start','stop'].includes(a.op)&&updates.locked(n.pin))throw Error('Worker update in progress')
 if(a.op==='remove'){hostSSH.forget(n);if(active?.workerPin===n.pin)active.terminate();nodes.splice(nodes.indexOf(n),1);save('nodes',nodes);return {}}
 if(a.op==='storage'){const result=await run(n,a);require('./pool').invalidate(n.pin);return result}
 const result=await run(n,a)
 if(['start','stop','logs'].includes(a.op))workerStatus.remember(n,result)
 return result
}
const accounts=require('./accounts')
const files={'/placement.js':'placement.js','/assistant-ui.js':'assistant-ui.js','/assistant.css':'assistant.css','/access.js':'access.js','/models-ui.js':'models-ui.js','/models.css':'models.css','/update-ui.js':'update-ui.js','/update.css':'update.css','/storage-ui.js':'storage-ui.js','/overview-ui.js':'overview-ui.js','/storage.css':'storage.css','/overview.css':'overview.css','/chat-ui.js':'chat-ui.js','/shared-ui.js':'shared-ui.js','/':'index.html','/app.js':'app.js','/style.css':'style.css','/icons.js':'node_modules/lucide/dist/umd/lucide.min.js','/term.js':'node_modules/@xterm/xterm/lib/xterm.js','/term.css':'node_modules/@xterm/xterm/css/xterm.css'}
const server=http.createServer(async(req,res)=>{
 res.setHeader('X-Frame-Options','DENY');res.setHeader('Cache-Control','no-store')
 if(req.headers.host!==addr){res.writeHead(403);return res.end()}
 if(req.url==='/api'&&req.method==='POST'&&req.headers.origin===origin&&req.headers['content-type']==='application/json'){
 res.setHeader('Content-Type','application/json')
 try{const chunks=[];let size=0
 for await(const chunk of req){if((size+=chunk.length)>4194304)throw Error('Too large');chunks.push(chunk)}
 const b=Buffer.concat(chunks).toString()
 res.end(JSON.stringify(await accounts.dispatch(req,res,JSON.parse(b),api)))}catch(e){res.end(JSON.stringify({error:e.message}))}return
 }
 const artifact=/^\/([a-f0-9-]{36})(?:-(F16|Q4_K_M|Q8_0|Q4_0)\.gguf|\.pt)$/.exec(req.url)
 if(artifact&&req.method==='GET'){
  const s=accounts.session(req)
  if(!s||!accounts.can(s,'models')){res.writeHead(403);return res.end()}
  try{await cards.download(artifact[1],artifact[2]||'pt',res)}
  catch{if(res.headersSent)res.destroy();else{res.writeHead(503);res.end('Export unavailable. Check model storage.')}}
  return
 }
 if(!Object.hasOwn(files,req.url)){res.writeHead(404);return res.end()}
 res.setHeader('Content-Type',req.url.endsWith('js')?'application/javascript':req.url.endsWith('css')?'text/css':'text/html; charset=utf-8')
 if(req.url==='/'){
  const s=accounts.session(req)
  if(!s)return res.end(fs.readFileSync('login.html','utf8').replace('SETUP_MODE',String(accounts.setup())))
  return res.end(fs.readFileSync('index.html','utf8').replace('ACCOUNT_DATA',JSON.stringify(accounts.profile(s.user))))
 }
 res.end(fs.readFileSync(files[req.url]))
})
let active
const wss=new WebSocketServer({server,verifyClient:({origin:o,req})=>{const s=accounts.session(req);return !!s&&accounts.can(s,'hostssh')&&o===origin&&req.headers.host===addr}})
wss.on('connection',async(ws,req)=>{
 const n=nodes.find(x=>'/ssh/'+x.pin===req.url);if(!n)return ws.close()
 if(sharing||updates.locked(n.pin))return ws.close(1013,'Worker update in progress')
 active?.terminate();accounts.session(req).socket=ws;active=ws;ws.workerPin=n.pin
 try{const c=await hostSSH.open(n);if(ws.readyState!==1)return c.end()
 ws.on('close',()=>c.end());c.on('close',()=>ws.close())
 c.shell({term:'xterm-256color',cols:100,rows:28},(err,s)=>{
 if(err)return ws.close()
 s.on('data',b=>ws.send(b)).on('close',()=>ws.close()).on('error',()=>ws.close())
 s.stderr.on('data',b=>ws.send(b))
 ws.on('message',b=>s.write(b))
 })}catch(e){ws.close(1011,e.message.slice(0,110))}
})
server.on('error',e=>{if(e.code==='EADDRINUSE')process.exit(98);throw e})
wss.on('error',e=>{if(e.code==='EADDRINUSE')process.exit(98);throw e})
server.listen(port,'127.0.0.1',()=>{
 require('./pool').init(nodes,connect,run)
 const jobConnect=async n=>{const c=await connect(n);watch(n);return c}
 training=require('./training')(nodes,jobConnect,run,cards.register)
 chat=require('./chat')(nodes,jobConnect,run,cards.identify)
 cards.resume()
 console.log(origin)
 if(process.env.RACK_NETWORK==='1'||(port===3080&&!process.env.RACK_HOME&&process.env.RACK_NETWORK!=='0')){
  try{require('./dashboard-network').start(port)}catch(e){console.error('Dashboard HTTP unavailable',e.code||'network configuration error')}
 }
})





