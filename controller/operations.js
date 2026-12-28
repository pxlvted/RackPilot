const {DatabaseSync}=require('node:sqlite')
const {randomUUID}=require('node:crypto')
const {home,save,read}=require('../worker/common')
const host=require('./host-ssh')
const minute=60000,day=1440*minute
const defaults={cpu:90,ram:90,disk:90,gpu:95,temp:85,rate:0.2,reportHour:-1}
const metrics=['cpu','ram','disk','gpu','temp','rx','tx','watts']
function valid(ok,msg='Invalid setting'){if(!ok)throw Error(msg)}
function number(n,min,max){valid(Number.isFinite(n)&&n>=min&&n<=max);return n}
function label(s,max=100){valid(typeof s==='string'&&s.trim()&&s.length<=max&&!s.includes('\0'));return s.trim()}
function sample(n,m,p={}){
 const peak=k=>Math.max(...(m.gpus||[]).map(g=>g[k]).filter(Number.isFinite))
 const watts=p.max?p.idle+(p.max-p.idle)*Math.min(100,Math.max(0,m.cpu))/100:null
 const row={pin:n.pin,online:!!m.online,cpu:m.cpu,ram:100*m.used/m.total,disk:m.disk,gpu:peak('busy'),temp:peak('temp'),rx:m.bandwidth?.rx,tx:m.bandwidth?.tx,watts}
 for(const k of metrics)if(!m.online||!Number.isFinite(row[k]))row[k]=null
 return row
}
async function notify(message){
 const e=process.env,targets=[]
 function post(key,url,data,headers={}){
  if(!url)return
  targets.push((async()=>{
   try{
    valid(new URL(url).protocol==='https:')
    const r=await fetch(url,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(10000)})
    await r.body?.cancel()
    return [key,r.ok]
   }catch{return [key,false]}
  })())
 }
 post('Webhook',e.RACK_WEBHOOK,{message})
 post('Discord',e.RACK_DISCORD,{content:message.slice(0,1900),allowed_mentions:{parse:[]}})
 if(e.RACK_TELEGRAM_TOKEN&&e.RACK_TELEGRAM_CHAT)post('Telegram','https://api.telegram.org/bot'+e.RACK_TELEGRAM_TOKEN+'/sendMessage',{chat_id:e.RACK_TELEGRAM_CHAT,text:message.slice(0,4000)})
 if(e.RACK_RESEND_KEY&&e.RACK_EMAIL_FROM&&e.RACK_EMAIL_TO)post('Email','https://api.resend.com/emails',{from:e.RACK_EMAIL_FROM,to:[e.RACK_EMAIL_TO],subject:'Rackpilot notification',text:message},{authorization:'Bearer '+e.RACK_RESEND_KEY})
 return Object.fromEntries(await Promise.all(targets))
}
function create(nodes,status,api,busy,locks=new Set()){
 const db=new DatabaseSync(require('node:path').join(home,'operations.sqlite'))
 db.exec(`PRAGMA journal_mode=WAL;
 CREATE TABLE IF NOT EXISTS samples(pin TEXT,t INTEGER,online INTEGER,cpu REAL,ram REAL,disk REAL,gpu REAL,temp REAL,rx REAL,tx REAL,watts REAL,PRIMARY KEY(pin,t));
 CREATE INDEX IF NOT EXISTS sample_time ON samples(t);
 CREATE TABLE IF NOT EXISTS events(t INTEGER,actor TEXT,action TEXT,pin TEXT,result TEXT);
 CREATE INDEX IF NOT EXISTS event_time ON events(t);`)
 const insert=db.prepare('INSERT OR REPLACE INTO samples VALUES(?,?,?,?,?,?,?,?,?,?,?)')
 const record=db.prepare('INSERT INTO events VALUES(?,?,?,?,?)')
 function audit(actor,action,pin='',result='ok'){
  try{record.run(Date.now(),actor,action,pin,result)}catch{console.error('Audit recording failed')}
 }
 const file='operations.json'
 let cfg=read(file,{settings:defaults,profiles:{},jobs:[],snippets:[],reports:[]})
 function update(patch){const next={...cfg,...patch};save(file,next);cfg=next}
 const latest=new Map(),alerts=new Map(),checks=new Map()
 const profile=n=>cfg.profiles[n.pin]||{}
 const muted=n=>profile(n).until>Date.now()||cfg.jobs.some(j=>j.kind==='maintenance'&&j.pin===n.pin&&j.until>Date.now())
 const known=pin=>{const n=nodes.find(n=>n.pin===pin);valid(n,'Unknown server');return n}
 async function send(message){
  const result=await notify(message)
  for(const [channel,ok] of Object.entries(result))audit('system',channel,'',ok?'sent':'failed')
  return result
 }
 function alert(n,key,active){
  const id=n.pin+'/'+key
  if(active===alerts.has(id))return
  if(active)alerts.set(id,{pin:n.pin,key,since:Date.now()})
  else alerts.delete(id)
  audit('monitor',key,n.pin,active?'alert':'resolved')
  if(!muted(n))send(n.name+' / '+key+(active?' alert':' resolved')).catch(()=>{})
 }
 async function collect(n){
  const m=await status.list(n)
  if(!nodes.includes(n)||m.delayed||m.checking)return
  const row=sample(n,m,profile(n)),t=Date.now()
  latest.set(n.pin,{...row,t})
  insert.run(n.pin,t,+row.online,...metrics.map(k=>row[k]))
  alert(n,'Offline',!row.online)
  for(const k of ['cpu','disk','ram','gpu','temp'])if(row.online)alert(n,k,row[k]!=null&&row[k]>=cfg.settings[k])
  if(row.online&&profile(n).smart&&t-(checks.get(n.pin)||0)>3600000){
   checks.set(n.pin,t)
   try{await smart(n)}catch{audit('monitor','SMART unavailable',n.pin,'failed')}
  }
 }
 function history(pin,hours){
  known(pin)
  const step=Math.max(minute,Math.ceil(hours*60/240)*minute)
  const cols=metrics.map(k=>'avg('+k+') AS '+k).join(',')
  return db.prepare('SELECT min(t) t,avg(online) online,'+cols+',sum(watts)/60000 kwh FROM samples WHERE pin=? AND t>=? GROUP BY t / ? ORDER BY t').all(pin,Date.now()-hours*3600000,step)
 }
 async function report(question,context){
  const text=await require('./advisor').report(question,JSON.stringify(context).slice(0,30000))
  return {text,t:Date.now()}
 }
 async function daily(){
  const summary=nodes.map(n=>({name:n.name,current:latest.get(n.pin),alerts:[...alerts.values()].filter(a=>a.pin===n.pin).map(a=>a.key),
   day:db.prepare('SELECT avg(online) availability,max(cpu) peakCPU,max(ram) peakRAM,max(temp) peakGPUtemp FROM samples WHERE pin=? AND t>?').get(n.pin,Date.now()-day)}))
  const result=await report('Write a brief daily fleet health report with priorities and next steps.',summary)
  update({reports:[result,...cfg.reports].slice(0,14)})
  return result
 }
 async function execute(j){
  const n=known(j.pin)
  if(j.kind==='maintenance')return
  valid(!muted(n),'Maintenance active')
  const r=await api({op:'host:exec',pin:j.pin,command:j.command,timeoutSeconds:600})
  valid(r.code===0,'Command failed')
 }
 function tick(){
  const now=Date.now(),date=new Date(now)
  for(const j of [...cfg.jobs].sort((a,b)=>Number(b.kind==='maintenance')-Number(a.kind==='maintenance'))){
   if(j.next>now)continue
   const recent=latest.get(j.pin)
   if(j.kind==='recovery'&&(j.trigger==='SMART'&&!cfg.profiles[j.pin]?.smart||!recent?.online||now-recent.t>2*minute||!alerts.has(j.pin+'/'+j.trigger)))continue
   const next={...j,next:now+j.every*minute,until:j.kind==='maintenance'?now+j.duration*minute:0}
   update({jobs:cfg.jobs.map(x=>x.id===j.id?next:x)})
   execute(j).then(()=>audit('scheduler',j.name,j.pin),()=>audit('scheduler',j.name,j.pin,'failed'))
  }
  if(cfg.settings.reportHour===date.getHours()&&cfg.lastReport!==date.toDateString()){
   update({lastReport:date.toDateString()})
   daily().then(()=>audit('scheduler','Health report'),()=>audit('scheduler','Health report','','failed'))
  }
 }
 let scanning=false
 async function scan(){
  if(scanning)return
  scanning=true
  try{
   const queue=nodes.slice()
   await Promise.all(Array.from({length:Math.min(queue.length,8)},async()=>{
    while(queue.length)await collect(queue.shift())
   }))
   for(const [id,a] of alerts)if(!nodes.some(n=>n.pin===a.pin))alerts.delete(id)
   db.prepare('DELETE FROM samples WHERE t<?').run(Date.now()-90*day)
   db.prepare('DELETE FROM events WHERE t<?').run(Date.now()-90*day)
  }finally{scanning=false}
 }
 function start(){
  const safe=fn=>Promise.resolve().then(fn).catch(()=>console.error('Operations background task failed'))
  safe(scan)
  setInterval(()=>safe(scan),minute).unref()
  setInterval(()=>safe(tick),15000).unref()
 }
 async function handle(a,user){
  const n=a.pin?known(a.pin):null
  switch(a.op){
   case 'ops:state':return {...cfg,alerts:[...alerts.values()],muted:nodes.filter(muted).map(n=>n.pin),latest:nodes.map(n=>latest.get(n.pin)).filter(Boolean),
    events:db.prepare('SELECT * FROM events ORDER BY t DESC LIMIT 300').all()}
   case 'ops:history':return history(a.pin,number(a.hours,1,2160))
   case 'ops:notify':return send('Rackpilot test notification')
   case 'ops:report':return daily()
   case 'ops:diagnose':return report('Explain likely causes of these log entries. Suggest safe diagnostic steps.',label(a.logs,24000))
   case 'ops:settings':{
    const settings={}
    for(const k of Object.keys(defaults))settings[k]=number(a[k],k==='reportHour'?-1:k==='rate'?0:1,k==='reportHour'?23:k==='temp'?150:100)
    valid(Number.isInteger(settings.reportHour))
    update({settings})
    return {}
   }
   case 'ops:profile':{
    valid(n)
    const idle=number(a.idle,0,100000),max=number(a.max,idle,100000)
    valid(!a.mac||/^([a-f\d]{2}:){5}[a-f\d]{2}$/i.test(a.mac))
    const data={idle,max,mac:a.mac||'',tags:String(a.tags||'').slice(0,160),smart:a.smart===true,until:profile(n).until||0}
    update({profiles:{...cfg.profiles,[n.pin]:data}})
    return {}
   }
   case 'ops:mute':{
    valid(n)
    update({profiles:{...cfg.profiles,[n.pin]:{...profile(n),until:Date.now()+number(a.minutes,0,43200)*minute}}})
    return {}
   }
   case 'ops:wake':{
    const mac=profile(n).mac
    valid(mac,'Save a MAC address first')
    const packet=Buffer.from('ff'.repeat(6)+mac.replaceAll(':','').repeat(16),'hex')
    const socket=require('node:dgram').createSocket('udp4')
    try{await new Promise((resolve,reject)=>{
     socket.on('error',reject)
     socket.bind(()=>{try{socket.setBroadcast(true);socket.send(packet,9,'255.255.255.255',e=>e?reject(e):resolve())}catch(e){reject(e)}})
    })}finally{socket.close()}
    return {}
   }
   case 'ops:save':{
    const item={name:label(a.name),id:randomUUID(),kind:a.kind}
    valid(['snippet','maintenance','command','recovery'].includes(a.kind))
    if(a.kind!=='maintenance')item.command=label(a.command,8000)
    const key=a.kind==='snippet'?'snippets':'jobs'
    if(key==='jobs'){
     valid(n)
     item.pin=n.pin
     item.next=number(a.next,Date.now()-minute,Date.now()+366*day)
     item.every=number(a.every,5,525600)
     item.duration=number(a.duration,1,item.every)
     if(a.kind==='recovery'){
      valid(['cpu','disk','ram','gpu','temp','SMART'].includes(a.trigger))
      item.trigger=a.trigger
     }
    }
    valid(cfg[key].length<200,'Limit reached')
    update({[key]:[...cfg[key],item]})
    return {}
   }
   case 'ops:delete':{
    update({jobs:cfg.jobs.filter(j=>j.id!==a.id),snippets:cfg.snippets.filter(j=>j.id!==a.id)})
    return {}
   }
   case 'ops:file':{
    valid(n&&!busy(n),'Server busy or missing')
    locks.add(n.pin)
    let c
    try{
     c=await host.open(n)
     valid(nodes.includes(n),'Server changed')
     return await files(c,a)
    }finally{c?.end();locks.delete(n.pin)}
   }
   case 'ops:smart':valid(n);return smart(n)
   default:throw Error('Unknown operation')
  }
 }
 async function smart(n){
  const command=`command -v smartctl >/dev/null || { echo 'Install smartmontools'; exit 1; }
devices=$(smartctl --scan | awk '/^\\/dev\\// {print $1}')
[ -n "$devices" ] || { echo 'No SMART devices visible'; exit 1; }
for disk in $devices; do echo "$disk"; smartctl -H "$disk"; done`
  const r=await api({op:'host:exec',pin:n.pin,command})
  valid(nodes.includes(n),'Server changed')
  const failed=/FAILED!|FAILED HEALTH|result: FAILED|DISK FAILING|SMART Health Status: BAD/i.test(r.output)
  if(failed||!r.truncated&&/PASSED|Health Status: OK/i.test(r.output))alert(n,'SMART',failed)
  else audit('monitor','SMART unreadable',n.pin,'failed')
  return r
 }
 function forget(pin){
  const profiles={...cfg.profiles}
  delete profiles[pin]
  update({profiles,jobs:cfg.jobs.filter(j=>j.pin!==pin)})
  latest.delete(pin)
  checks.delete(pin)
  for(const [id,item] of alerts)if(item.pin===pin)alerts.delete(id)
 }
 return {handle,audit,start,scan,tick,forget,close:()=>db.close()}
}
async function files(c,a){
 const s=await new Promise((resolve,reject)=>c.sftp((e,v)=>e?reject(e):resolve(v)))
 const call=(method,...args)=>new Promise((resolve,reject)=>s[method](...args,(e,v)=>e?reject(e):resolve(v)))
 label(a.path,2048)
 const path=a.path
 const limit=2*1024*1024
 switch(a.action){
  case 'list':{
   const dir=await call('realpath',path)
   const entries=await call('readdir',dir)
   return {dir,entries:entries.slice(0,2000).map(e=>({name:e.filename,size:e.attrs.size,dir:e.attrs.isDirectory()})),more:entries.length>2000}
  }
  case 'read':{
   const stat=await call('stat',path)
   valid(stat.isFile()&&stat.size<=limit,'Select a regular file up to 2 MiB')
   const chunks=[]
   let size=0
   for await(const b of s.createReadStream(path)){size+=b.length;valid(size<=limit);chunks.push(b)}
   return {data:Buffer.concat(chunks).toString('base64'),stamp:stat.mtime+'-'+stat.size}
  }
  case 'write':{
   const data=Buffer.from(a.data,'base64')
   valid(data.length<=limit,'Maximum 2 MiB')
   if(a.replace){
    const stat=await call('lstat',path)
    valid(stat.isFile()&&stat.size<=limit,'Only small regular files can be edited')
    valid(a.stamp===stat.mtime+'-'+stat.size,'File changed. Open it again before saving.')
    const tmp=path+'.rackpilot-'+randomUUID()
    await call('writeFile',tmp,data,{flag:'wx',mode:stat.mode&0o777})
    try{await call('ext_openssh_rename',tmp,path)}catch(e){await call('unlink',tmp);throw e}
   }else await call('writeFile',path,data,{flag:'wx',mode:0o600})
   return {}
  }
  case 'move':label(a.to,2048);await call('rename',path,a.to);return {}
  default:throw Error('Unknown file action')
 }
}
module.exports={create,sample,files}
