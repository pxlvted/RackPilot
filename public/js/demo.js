// Loaded instead of live.js. All effects are limited to this browser's sandbox.
const demo=true,account={admin:true,name:'Sandbox',rights:[]}
const sim=(()=>{
 const standalone=document.documentElement.dataset.sandbox==='public'
 const prefix='rack.demo.v1:'+location.pathname+':',hour=3600000,slot=Math.floor(Date.now()/hour)
 const deadline=(slot+1)*hour
 let storage
 try{storage=localStorage;storage.setItem(prefix+'probe','1');storage.removeItem(prefix+'probe')}catch{
  const memory=new Map()
  storage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)}
 }
 function clear(){
  for(const k of Object.keys(storage))if(k.startsWith(prefix))storage.removeItem(k)
 }
 if(storage.getItem(prefix+'hour')!==String(slot)){clear();storage.setItem(prefix+'hour',String(slot))}
 let resetting=false
 function reset(manual=true){
  if(resetting||manual&&!confirm('Restore the original demo fleet and discard all sandbox changes?'))return
  resetting=true
  if(storage.getItem(prefix+'hour')===String(slot))clear()
  location.replace(location.pathname)
 }
 window.demoStorage={
  getItem:key=>storage.getItem(prefix+key),
  setItem(key,v){
   if(!resetting&&Date.now()<deadline&&storage.getItem(prefix+'hour')===String(slot))storage.setItem(prefix+key,v)
  }
 }
 window.addEventListener('storage',e=>{
  if(e.key===prefix+'hour'&&!resetting){resetting=true;location.reload()}
 })
 const G=2**30,uid=()=>crypto.randomUUID(),time=()=>Date.now()+data.offset
 const settings={cpu:90,ram:90,disk:90,gpu:98,temp:85,rate:0.18,reportHour:-1}
 let data={offset:0,paused:false,profiles:{},settings,jobs:[],snippets:[{name:'Disk usage',command:'df -h',id:'disk',kind:'snippet'}],reports:[],threads:[],events:[],users:[{name:'Operator',rights:['logs','jobs']}],nodes:[]}
 const store=window.demoStorage
 function persist(){
  try{
   const json=JSON.stringify(data)
   if(json.length>3500000)throw Error('Storage limit')
   store.setItem('state',json)
  }catch{
   const note=document.getElementById('simStorage')
   if(note)note.hidden=false
  }
 }
 function log(action,n,result='ok',actor='Sandbox'){
  data.events.unshift({t:time(),actor,action,pin:n?.pin||'',result})
  data.events.length=Math.min(200,data.events.length)
 }
 const encode=s=>btoa(String.fromCharCode(...new TextEncoder().encode(s)))
 function prepare(n){
  n.hostname=n.name
  n.tunnel={username:'demo'}
  n.hostLogin=false
  n.workerVersion='1.6.2'
  n.temp=47
  n.services={'nginx.service':'active','docker.service':'active','postgresql.service':'active','backup.service':'inactive'}
  n.disabled=[]
  n.resources={container:{'web':'running','cache':'running','worker':'stopped'},image:{'nginx:alpine':'local','redis:7':'local'},volume:{data:'local'},network:{bridge:'local'},compose:{'/srv/compose.yaml':'running'}}
  n.files={'/etc/hostname':encode(n.name+'\n'),'/srv/compose.yaml':encode('services:\n  web:\n    image: nginx:alpine\n'),'/home/demo/notes.txt':encode('Welcome to '+n.name+'. This file exists only in the simulation.\n')}
  n.storage={home:'/home/demo',locations:Object.fromEntries(['data','cache','output'].map(k=>[k,{defaultPath:'/srv/'+k}]))}
  n.journal=[]
  n.history=[]
  n.base={cpu:n.cpu||8,ram:n.used/n.total*100||20,disk:n.disk||24,gpu:n.gpus[0]?.busy||8,temp:49,rx:1250000,tx:380000}
  data.profiles[n.pin]={tags:Number(n.pin)%2?'Production':'Lab',idle:48,max:330,mac:'02:00:00:00:00:'+Number(n.pin).toString(16).padStart(2,'0').slice(-2)}
  journal(n,'System ready')
  if(n.disk>=90)journal(n,'Disk capacity exceeded 90%',4)
  return n
 }
 function journal(n,msg,priority=6){
  n.journal.unshift({MESSAGE:msg,PRIORITY:String(priority),__REALTIME_TIMESTAMP:time()*1000,_SYSTEMD_UNIT:'rackpilot.service'})
  n.journal=n.journal.slice(0,60)
 }
 function init(nodes){
  let saved
  try{saved=JSON.parse(store.getItem('state'))}catch{}
  if(saved?.nodes){data=saved;nodes.splice(0,nodes.length,...data.nodes)}
  else{nodes.forEach(prepare);log('Simulator ready')}
  data.nodes=nodes
  data.last=time()
 }
 const muted=n=>(data.profiles[n.pin]?.until>time()||data.jobs.some(j=>j.pin===n.pin&&j.until>time()))
 function metrics(n){
  const p=data.profiles[n.pin],watts=p?.max?p.idle+(p.max-p.idle)*n.cpu/100:null
  return {pin:n.pin,t:time(),online:n.online,cpu:n.cpu,ram:100*n.used/n.total,disk:n.disk,gpu:n.gpus[0]?.busy,temp:n.temp,watts,rx:n.bandwidth?.rx,tx:n.bandwidth?.tx}
 }
 function active(n){
  const m=metrics(n)
  return !n.online?['Offline']:['cpu','ram','disk','gpu','temp'].filter(k=>m[k]>=data.settings[k]).concat(n.failed?['SMART']:[],Object.values(n.services).includes('failed')?['Service failure']:[],n.job?.exit===1?['Job failure']:[])
 }
 function alerts(){
  return data.nodes.flatMap(n=>active(n).map(key=>({key,pin:n.pin,since:n.since?.[key]||time()})))
 }
 function history(n,hours){
  const now=time(),step=hours*hour/120
  return Array.from({length:121},(_,i)=>{
   const t=now-(120-i)*step
   const point=n.history.findLast(r=>r.t<=t)
   const m={...(point||metrics(n)),t:t-data.offset}
   if(!point&&i<120)for(const k of ['cpu','disk','gpu','temp','rx','tx','ram','watts'])if(m[k]!=null)m[k]*=.8+.18*Math.sin(i/6+Number(n.pin))+.06*Math.cos(i*3)
   if(!m.online)for(const k of ['cpu','disk','gpu','temp','rx','tx','ram','watts'])m[k]=null
   m.kwh=(m.watts||0)*hours/121000
   return m
  })
 }
 function report(){
  const text=explain('health')
  data.reports.unshift({text,t:time()});data.reports=data.reports.slice(0,14)
  return data.reports[0]
 }
 function tick(){
  if(Date.now()>=deadline)return reset(false)
  const now=time(),elapsed=Math.max(0,Math.floor((now-data.last)/1000))
  data.last=now
  for(const n of data.nodes){
   const b=n.base
   if(n.job?.running&&n.finish&&now>=n.finish){
    n.job.running=false;n.job.exit=0;n.finish=0;journal(n,'Job completed · '+n.job.name)
   }
   if(n.reconnect&&n.reconnect<=now){n.online=true;n.reconnect=0;n.uptime=1;journal(n,'Reconnected')}
   if(!data.paused&&n.online)n.uptime+=elapsed
   const wave=n.fixed?0:data.paused?(n.wave||0):Math.sin(now/13000+Number(n.pin))*3
   n.wave=wave
   n.cpu=Math.round(Math.min(100,Math.max(0,b.cpu+wave)))
   n.disk=b.disk;n.used=n.total*b.ram/100;n.temp=b.temp
   if(n.gpus.length)Object.assign(n.gpus[0],{temp:b.temp,busy:b.gpu})
   n.bandwidth={rx:Math.round(b.rx*(1+wave/15)),tx:Math.round(b.tx*(1-wave/15))}
   if(!n.history.length||now-n.history.at(-1).t>5000||n.changed){
    n.changed=false;n.history.push(metrics(n));n.history=n.history.slice(-Math.min(120,Math.floor(5500/data.nodes.length)))
   }
   const issues=active(n)
   n.since??={}
   for(const k of Object.keys(n.since))if(!issues.includes(k)){delete n.since[k];log(k,n,'resolved','monitor')}
   for(const k of issues)if(!n.since[k]){
    n.since[k]=now;log(k,n,muted(n)?'muted':'alert','monitor');journal(n,k+' alert',3)
   }
  }
  for(const j of data.jobs){
   const n=data.nodes.find(n=>n.pin===j.pin)
   if(!n||j.next>now||j.kind==='recovery'&&!active(n).includes(j.trigger))continue
   j.next=now+j.every*60000
   if(j.kind==='maintenance')j.until=now+j.duration*60000
   else if(!muted(n)&&n.online)command(n,j.command)
   else{log(j.name,n,'skipped','scheduler');continue}
   log(j.name,n,'ok','scheduler')
  }
  const date=new Date(now)
  if(data.settings.reportHour===date.getHours()&&data.lastReport!==date.toDateString()){report();data.lastReport=date.toDateString()}
  persist()
 }
 function inventory(n){
  const used=n.disk/100
  return {system:{hostname:n.name,distro:n.platform==='Windows'?'Windows Server 2022':'Ubuntu 24.04 LTS',kernel:'6.8',uptime:n.uptime},
   cpu:{brand:'AMD EPYC 7313',cores:16,load:n.cpu,loads:Array.from({length:16},(_,i)=>Math.min(100,n.cpu+i%5))},
   memory:{total:n.total,used:n.used},gpus:n.gpus.map(g=>({...g,total:16*G,used:g.busy*16*G/100})),
   drives:['ssd','archive'].map((id,i)=>({id,path:i?'/mnt/archive':'/',fs:'ext4',total:1024*G,used:1024*G*(i?.27:used),free:1024*G*(1-(i?.27:used)),writable:true})),
   storage:n.storage,network:[{iface:'eth0',ip4:n.host,speed:1000}]}
 }
 function explain(question){
  const scoped=data.nodes.filter(n=>question.toLowerCase().includes(n.name.toLowerCase()))
  const list=scoped.length?scoped:data.nodes
  const issues=list.flatMap(n=>active(n).map(k=>n.name+' · '+k+' — '+({Offline:'Check the link or try Wake on LAN.',disk:'Check df -h and archive old logs.',temp:'Inspect cooling and reduce GPU load.',SMART:'Back up the disk and check SMART.'}[k]||'Inspect running jobs and compare utilization in History.')))
  return 'Simulation · '+list.filter(n=>n.online).length+' of '+list.length+' servers online.\n'+(issues.join('\n')||'All readings are within thresholds.')+'\n'+list.slice(0,8).map(n=>n.name+' · CPU '+n.cpu+'%, disk '+n.disk+'%, '+n.temp+' °C').join('\n')
 }
 function command(n,raw){
  const s=raw.trim(),args=(s.match(/'[^']*'|"[^"]*"|[^\s]+/g)||[]).map(a=>a.replace(/^['"]|['"]$/g,''))
  const last=args.at(-1)||'',head=args[0]
  if(!n.online)return 'Host offline'
  if(s.includes('smartctl'))return '/dev/nvme0n1\nSMART overall-health self-assessment test result: '+(n.failed?'FAILED!':'PASSED')
  if(head==='journalctl')return n.journal.map(x=>s.includes('-o json')?JSON.stringify(x):x.MESSAGE).join('\n')
  if(head==='systemctl'){
   const action=args[1],k=last.endsWith('.service')?last:last+'.service'
   if(action==='list-units')return Object.entries(n.services).filter(([,status])=>!s.includes('--state=running')||status==='active').map(([key,status])=>key+'   '+status+'   '+(n.disabled.includes(key)?'disabled':'enabled')).join('\n')
   if(!Object.hasOwn(n.services,k))return 'Unit not found'
   if(['start','restart','stop'].includes(action))n.services[k]=action==='stop'?'inactive':'active'
   if(action==='disable'&&!n.disabled.includes(k))n.disabled.push(k)
   if(action==='enable')n.disabled=n.disabled.filter(x=>x!==k)
   if(action!=='status')journal(n,k+' · '+action)
   return k+' · '+n.services[k]+' · '+(n.disabled.includes(k)?'disabled':'enabled')
  }
  if(head==='docker'){
   const kind=Object.hasOwn(n.resources,args[1])?args[1]:'container',r=n.resources[kind]
   const action=kind==='compose'&&args.includes('-f')?args[4]:args[kind==='container'?1:2]
   const id=kind==='compose'&&args.includes('-f')?args[3]:last
   if(['ls','ps'].includes(action))return Object.entries(r).map(([k,v])=>k+'   '+v).join('\n')||'No resources'
   if(!id||['__proto__','prototype','constructor'].includes(id))return 'Invalid resource'
   if(action==='logs')return id+' · ready\nGET / 200 OK\n'+n.journal.slice(0,4).map(x=>x.MESSAGE).join('\n')
   if(['create','pull','up'].includes(action))r[id]=action==='up'?'running':'local'
   if(!Object.hasOwn(r,id))return 'No such resource'
   if(action==='rm'){delete r[id];return 'Removed '+id}
   if(['start','stop','restart'].includes(action))r[id]=action==='stop'?'stopped':'running'
   return JSON.stringify({name:id,status:r[id],host:n.name},null,2)
  }
  if(s.startsWith('set -C; tar')){
   const source=args[args.indexOf('--')+1]
   if(Object.hasOwn(n.files,last))return 'Archive already exists'
   n.files[last]=encode('Simulated archive of '+source)
   return 'Created '+last
  }
  if(head==='reboot'){n.online=false;n.reconnect=time()+12000;return 'Restarting in simulation…'}
  if(head==='hostname')return n.name
  if(head==='whoami')return 'demo'
  if(head==='pwd')return '/home/demo'
  if(head==='ls')return Object.keys(n.files).join('\n')
  if(head==='cat'){
   const k=last.startsWith('/')?last:'/home/demo/'+last
   return Object.hasOwn(n.files,k)?new TextDecoder().decode(Uint8Array.from(atob(n.files[k]),c=>c.charCodeAt(0))):'File not found'
  }
  if(head==='echo')return args.slice(1).join(' ')
  if(head==='df'||head==='Get-PSDrive')return '/dev/nvme0n1   1 TB   '+n.disk+'% used   /'
  if(head==='uptime')return 'up '+Math.floor(n.uptime/3600)+' hours'
  if(head==='free')return Math.round(n.used/G)+' / '+n.total/G+' GiB'
  if(head==='top'||head==='htop')return 'CPU '+n.cpu+'% · '+(n.job?.running?n.job.name:'idle')
  if(head==='ip')return 'eth0 UP '+n.host
  if(head==='help')return 'hostname, whoami, pwd, ls, cat, free, df, uptime, top, ip, echo, systemctl, docker, journalctl, reboot, clear'
  return 'Simulation only · unsupported command. Enter help to list commands.'
 }
 function file(n,a){
  const resolve=s=>{
   const parts=[]
   for(const p of (s.startsWith('/')?s:'/home/demo/'+s).split('/'))if(p==='..')parts.pop();else if(p&&p!=='.')parts.push(p)
   return '/'+parts.join('/')
  }
  const k=resolve(a.path),f=n.files,has=k=>Object.hasOwn(f,k)
  if(a.action==='list'){
   const entries=new Map(),prefix=k==='/'?'/':k+'/'
   for(const path of Object.keys(f))if(path.startsWith(prefix)){
    const [name,rest]=path.slice(prefix.length).split('/')
    entries.set(name,{name,dir:!!rest,size:atob(f[path]).length})
   }
   return {dir:k,entries:[...entries.values()]}
  }
  if(a.action==='write'){
   if(has(k)&&!a.replace)throw Error('File already exists')
   if(atob(a.data).length>1048576)throw Error('Demo files are limited to 1 MiB.')
   f[k]=a.data;return {}
  }
  if(a.action==='move'){
   const to=resolve(a.to),keys=Object.keys(f).filter(path=>path===k||path.startsWith(k+'/'))
   if(!keys.length||keys.some(path=>has(to+path.slice(k.length))))throw Error('File missing or destination exists')
   for(const path of keys){f[to+path.slice(k.length)]=f[path];delete f[path]}
   return {}
  }
  if(!has(k))throw Error('File missing')
  return {data:f[k]}
 }
 function request(op,a){
  const n=data.nodes.find(x=>x.pin===a.pin)
  if(a.pin&&!n)throw Error('Unknown demo host')
  if(!['ops:state','ops:history','updates:status','logs','inventory','list','advisor:info','advisor:threads','advisor:read'].includes(op))log(op,n)
  if(n&&!n.online&&['start','host:exec','ops:file','ops:smart'].includes(op))throw Error('Simulated host offline. Restore it using Scenarios.')
  switch(op){
   case 'list':return data.nodes
   case 'nodes:rename':n.name=a.name.trim()||n.hostname;return {}
   case 'inventory':return inventory(n)
   case 'storage':
    if(a.storage)for(const [key,location] of Object.entries(a.storage.locations)){
     if(Object.hasOwn(n.storage.locations,key))Object.assign(n.storage.locations[key],location)
    }
    return n.storage
   case 'remove':data.nodes.splice(data.nodes.indexOf(n),1);data.jobs=data.jobs.filter(j=>j.pin!==n.pin);delete data.profiles[n.pin];return {}
   case 'start':
    n.job={name:a.name,running:true,output:command(n,a.command)}
    n.finish=time()+90000;journal(n,'Started '+a.name);return {}
   case 'stop':n.job.running=false;n.job.exit='Stopped';return {}
   case 'logs':return {log:'Simulated job / '+n.job.name+'\n'+(n.job.output||'Processing batch '+Math.floor(time()/5000)%100)+'\n'+n.journal.slice(0,6).map(x=>x.MESSAGE).join('\n')}
   case 'host:exec':return {output:command(n,a.command),code:0}
   case 'updates:start':data.updating=time()+3500;break
   case 'updates:status':break
   case 'ops:state':return {...Object.fromEntries(['settings','profiles','jobs','snippets','events','reports'].map(k=>[k,data[k]])),latest:data.nodes.map(metrics),alerts:alerts(),muted:data.nodes.filter(muted).map(n=>n.pin)}
   case 'ops:history':return history(n,a.hours)
   case 'ops:settings':for(const k of Object.keys(settings))data.settings[k]=a[k];return {}
   case 'ops:profile':Object.assign(data.profiles[n.pin],a);return {}
   case 'ops:mute':data.profiles[n.pin].until=time()+a.minutes*60000;return {}
   case 'ops:wake':n.online=true;n.uptime=1;n.changed=true;journal(n,'Wake packet received');return {}
   case 'ops:smart':return {output:command(n,'smartctl')}
   case 'ops:notify':return {'Simulated delivery':true}
   case 'ops:report':return report()
   case 'ops:diagnose':return {text:'Simulated analysis\n'+a.logs.split('\n').filter(s=>/alert|fail|error/i.test(s)).slice(0,4).join('\n')+'\n'+explain(a.logs)}
   case 'ops:file':return file(n,a)
   case 'ops:save':
    if(!a.name||a.kind!=='maintenance'&&!a.command)throw Error('Enter a name and command.')
    data[a.kind==='snippet'?'snippets':'jobs'].push({...a,id:uid(),next:a.next+data.offset});return {}
   case 'ops:delete':for(const k of ['snippets','jobs'])data[k]=data[k].filter(j=>j.id!==a.id);return {}
   case 'advisor:info':return {connected:true,model:'Simulation',revision:'demo'}
   case 'advisor:threads':return data.threads
   case 'advisor:read':return data.threads.find(t=>t.id===a.id)
   case 'advisor:remove':data.threads=data.threads.filter(t=>t.id!==a.id);return {}
   case 'advisor:send':{
    const thread=data.threads.find(t=>t.id===a.id)||{id:uid(),title:a.question.slice(0,50),turns:[]}
    thread.updated=time()
    thread.turns.push({question:a.question,answer:explain(a.question),time:time()})
    data.threads=[thread,...data.threads.filter(t=>t!==thread)].slice(0,10)
    return thread
   }
   case 'accounts:servers':return samples
   case 'accounts:list':return data.users
   case 'auth:me':return {labels:{hostssh:'Terminal',jobs:'Jobs',logs:'Logs',nodes:'Servers',storage:'Storage',updates:'Updates',advice:'Assistant'},dependencies:{jobs:'logs'}}
   case 'accounts:delete':
    data.users=data.users.filter(u=>u.name!==a.name||!u.disabled);return {}
   case 'accounts:create':case 'accounts:edit':
    if(op==='accounts:create'&&data.users.some(u=>u.name.toLowerCase()===a.name.toLowerCase()))throw Error('Account already exists.')
    data.users=data.users.filter(u=>u.name!==a.name).concat({name:a.name,rights:a.rights,servers:a.servers,disabled:a.disabled});return {}
   default:throw Error('This action is unavailable in the simulator.')
  }
  if(!data.updating)return {active:false,items:[]}
  const running=data.updating>time()
  const items=data.nodes.map(x=>{
   const status=!x.online?'Offline':x.job?.running?'Busy':running?'Restarting':'Updated'
   if(status==='Updated')x.workerVersion='1.7.0'
   return {name:x.name,pin:x.pin,status}
  })
  if(!running)data.updating=0
  return {active:running,items}
 }
 async function api(op,a={}){
  if(resetting||Date.now()>=deadline){reset(false);throw Error('Resetting demo')}
  const result=request(op,a)
  if(!['ops:state','ops:history','inventory','logs','list','advisor:info','advisor:threads','advisor:read'].includes(op))persist()
  return structuredClone(result)
 }
 function add(){
  modal('Add simulated servers','<p>Build a test fleet. No credentials or network required.</p><label>Server name<input id="simName" required maxlength="40" value="Node-'+(data.nodes.length+1)+'"></label><label>Operating system<select id="simOS"><option>Linux</option><option>Windows</option></select></label><label>Memory in GiB<input type="number" id="simMemory" min="1" max="4096" value="32"></label><label>Number of servers<input type="number" required min="1" max="100" id="simCount" value="1"></label>','Add to simulation',()=>{
   const count=+$('simCount').value
   if(data.nodes.length+count>100)throw Error('Up to 100 demo servers.')
   let i=Math.max(5,...data.nodes.map(n=>Number(n.pin)))
   for(let j=0;j<count;j++){
    i++
    const total=+$('simMemory').value*G
    const n=prepare({pin:String(i),name:$('simName').value+(count>1?'-'+(j+1):''),host:'192.0.2.'+(i%250+1),platform:$('simOS').value,online:true,total,used:total*.3,cpu:18,disk:30,uptime:60,gpus:[]})
    data.nodes.push(n);log('Server added',n)
   }
   persist()
  })
 }
 function shell(n){
  dialog.classList.add('wide')
  modal('Simulated terminal · '+n.name,'<div id="shell"></div>')
  const t=term=new Terminal({cols:Math.max(30,Math.min(100,Math.floor((innerWidth-80)/9))),rows:22,fontSize:14,cursorBlink:true,convertEol:true})
  t.open($('shell'));t.focus()
  let line=''
  const clean=s=>String(s).replace(/[\x00-\x09\x0b-\x1f\x7f]/g,'')
  const prompt=()=>t.write('demo@'+clean(n.name)+':~$ ')
  t.writeln('Sandbox terminal · Type help for commands. No real commands run.')
  prompt()
  t.onData(input=>{
   for(const c of input){
    if(c==='\r'||c==='\n'){
     t.writeln('')
     if(line==='clear')t.clear()
     else if(line==='exit'){dialog.close();return}
     else if(line){t.writeln(clean(command(n,line)));log('Terminal command',n);persist()}
     line='';prompt()
    }else if(c==='\x7f'){if(line){line=line.slice(0,-1);t.write('\b \b')}}
    else if(c>=' '&&line.length<2048){line+=c;t.write(c)}
   }
  })
 }
 const scenarios={custom:'Custom readings',peak:'CPU saturation',ram:'Memory pressure',disk:'Disk full',hot:'GPU overheating',failure:'SMART failure',traffic:'Traffic surge',outage:'Network outage',crash:'Failed job',service:'Service failure',healthy:'Recover server'}
 function scenario(start='custom'){
  if(!data.nodes.length)return add()
  const options=data.nodes.map(n=>'<option value="'+n.pin+'">'+esc(n.name)+'</option>').join('')
  const fields={cpu:'CPU %',ram:'Memory %',disk:'Disk %',gpu:'GPU %',temp:'GPU °C',rx:'Receive MB/s',tx:'Send MB/s'}
  modal('Scenario lab','<p>Change readings, inject an incident or recover the fleet. Only this demo changes.</p><label>Target<select id="simTarget">'+options+'<option value="all">Entire fleet</option></select></label><label>Scenario<select id="simCase">'+Object.entries(scenarios).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label><div id="simFields">'+Object.entries(fields).map(([k,title])=>'<label>'+title+'<input id="sim_'+k+'" type="number" step="any" required min="0" max="'+(k==='temp'?130:k==='rx'||k==='tx'?100000:100)+'"></label>').join('')+'<label><input id="simOnline" type="checkbox"> Online</label></div>','Apply scenario',()=>{
   const kind=$('simCase').value
   for(const n of data.nodes.filter(n=>[$('simTarget').value,'all'].includes(n.pin))){
    const b=n.base
    n.changed=true;n.fixed=true;n.reconnect=0
    if(kind==='custom'){
     for(const k in fields)b[k]=+$('sim_'+k).value*(k==='rx'||k==='tx'?1e6:1)
     n.online=$('simOnline').checked
    }else if(kind==='outage')n.online=false
    else{
     n.online=true
     if(kind==='peak')b.cpu=99
     if(kind==='ram')b.ram=98
     if(kind==='disk')b.disk=99
     if(kind==='hot'){b.temp=98;b.gpu=100}
     if(kind==='traffic'){b.rx=930000000;b.tx=310000000}
     if(kind==='failure')n.failed=true
     if(kind==='service')n.services['nginx.service']='failed'
     if(kind==='crash'){n.job={name:n.job?.name||'Backup',running:false,exit:1,output:'Simulated I/O failure'};n.finish=0}
     if(kind==='healthy'){
      Object.assign(b,{cpu:18,ram:32,disk:42,temp:43,gpu:20,rx:350000,tx:120000})
      n.failed=false;n.fixed=false;n.services['nginx.service']='active'
      if(n.job?.exit)n.job=null
     }
    }
    if(!n.gpus.length&&(b.temp>=85||kind==='custom'&&b.gpu>0))n.gpus=[{name:'Virtual GPU'}]
    log(scenarios[kind],n);journal(n,scenarios[kind],kind==='healthy'?6:3)
   }
   tick()
  })
  function fill(){
   const n=data.nodes.find(n=>n.pin===$('simTarget').value)||data.nodes[0]
   for(const k in fields)$('sim_'+k).value=n.base[k]/(k==='rx'||k==='tx'?1e6:1)
   $('simOnline').checked=n.online
  }
  $('simTarget').onchange=fill;fill()
  $('simCase').value=start
  $('simCase').onchange=()=>{$('simFields').hidden=$('simCase').value!=='custom'}
  $('simCase').onchange()
 }
 function controls(){
  const bar=document.createElement('section')
  bar.id='simBar'
  bar.innerHTML='<div><b>Sandbox</b><small>Local simulation · resets in <time id="simClock"></time></small></div><button id="simLab">Scenario lab</button><button id="simOutage">Inject outage</button><button id="simPause">Freeze readings</button><button id="simSkip">+ 15 min</button><button id="simReset">Reset now</button><small id="simStorage" hidden>Storage full. New changes last until reload.</small>'
  if(standalone){
   const link=document.createElement('a')
   link.href='https://github.com/pxlvted/Serverdashboard#docker-on-linux'
   link.textContent='Get Rackpilot'
   link.style.color='inherit'
   bar.append(link)
  }
  document.querySelector('main').prepend(bar)
  $('simLab').onclick=()=>scenario()
  $('simOutage').onclick=()=>scenario('outage')
  $('simReset').onclick=()=>reset()
  $('simSkip').onclick=()=>{data.offset+=900000;refresh();clock()}
  $('simPause').onclick=()=>{data.paused=!data.paused;persist();clock()}
  const clock=()=>{
   const left=Math.ceil((deadline-Date.now())/1000)
   if(left<=0)return reset(false)
   $('simClock').textContent=Math.floor(left/60)+':'+String(left%60).padStart(2,'0')+(data.offset?' · +'+data.offset/60000+'m':'')
   $('simPause').textContent=data.paused?'Resume readings':'Freeze readings'
  }
  clock();setInterval(clock,1000)
  document.addEventListener('visibilitychange',clock)
 }
 window.addEventListener('DOMContentLoaded',controls)
 return {standalone,api,init,tick,reset,add,shell}
})()
const api=sim.api,addNode=sim.add,openShell=sim.shell
function saveHostLogin(){modal('Simulated login','<p>The sandbox does not need credentials.</p>')}
