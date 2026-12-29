;(function(){
 const dlg=$('ops'),main=$('opMain'),nav=$('opNav'),target=$('opNode'),notice=$('opStatus')
 const pages=['Overview','History','Map','Alerts','Power & SMART','Services','Docker','Files','Logs','Automation','Reports','Audit']
 const metrics={cpu:'CPU %',ram:'Memory %',disk:'Disk %',gpu:'GPU %',temp:'GPU °C',rx:'Receive B/s',tx:'Send B/s',watts:'Estimated W'}
 let tab=pages[0],pin='',cfg,epoch=0,timer,path='.',current='',logs=[],range=24,compare='',group=''
 const key='ops-layout:'+account.name
 const defaults=Object.keys(metrics)
 let layout=JSON.parse(rackStore.getItem(key)||'null')||{order:defaults,wide:[],hidden:[]}
 const layoutsKey=key+':saved'
 const layouts=new Map(JSON.parse(rackStore.getItem(layoutsKey)||'[]'))
 const storeLayouts=()=>rackStore.setItem(layoutsKey,JSON.stringify([...layouts]))
 const saveLayout=()=>rackStore.setItem(key,JSON.stringify(layout))
 const name=id=>real.find(n=>n.pin===id)?.name||'Removed server'
 const fmt=t=>new Date(t).toLocaleString()
 const value=n=>Number.isFinite(n)?Number(n.toFixed(1)).toLocaleString():'—'
 const val=id=>$(id).value
 const button=(action,title,data='',cls='')=>'<button class="'+cls+'" data-do="'+action+'" data-value="'+esc(data)+'">'+esc(title)+'</button>'
 const options=(items,selected)=>items.map(([k,v])=>'<option value="'+esc(k)+'" '+(k===selected?'selected':'')+'>'+esc(v)+'</option>').join('')
 const field=(id,title,v='',type='text')=>'<label>'+esc(title)+'<input id="'+id+'" type="'+type+'" value="'+esc(v)+'" step="any"></label>'
 const row=s=>'<div class="opRow">'+s+'</div>'
 const box=(title,s)=>'<article><h3>'+esc(title)+'</h3>'+s+'</article>'
 const out='<pre id="opOut" hidden></pre>'
 const nodeOptions=()=>real.map(n=>[n.pin,n.name+' · '+n.host])
 const profile=()=>cfg.profiles[pin]||{}
 const filtered=()=>real.filter(n=>!group||(cfg.profiles[n.pin]?.tags||'').split(',').map(s=>s.trim()).includes(group))
 const check=()=>{if(!dlg.open||!account.admin)throw Error('Operations unavailable')}
 function call(op,data={}){check();return api('ops:'+op,data)}
 function ssh(command,id=pin){check();return api('host:exec',{pin:id,command,timeoutSeconds:90})}
 function output(text){const el=$('opOut');if(el){el.hidden=false;el.textContent=text}}
 function quote(s){return "'"+s.replaceAll("'","'\\''")+"'"}
 function nodeNeeded(){return ['History','Power & SMART','Services','Docker','Files','Logs'].includes(tab)}
 async function load(){
  const v=++epoch
  compare=real.some(n=>n.pin===compare)?compare:''
  main.innerHTML=''
  clearInterval(timer);timer=null
  notice.textContent='Loading…'
  const data=await call('state')
  if(epoch!==v)return
  cfg=data
  if(!real.some(n=>n.pin===pin))pin=real[0]?.pin||''
  target.innerHTML=options(nodeOptions(),pin)||'<option>No servers</option>'
  target.disabled=!pin
  nav.innerHTML=pages.map(p=>button('page',p,p,p===tab?'selected':'')).join('')
  notice.textContent=''
  main.innerHTML=''
  if(!pin&&nodeNeeded()){main.innerHTML=box(tab,'Link a server first.');return}
  if(tab==='Overview'||tab==='Map'){
   overview()
   timer=setInterval(()=>{if(!drag&&!main.contains(document.activeElement)&&!$('opOut')?.matches(':not([hidden])'))overview()},10000)
  }
  if(tab==='History'||tab==='Power & SMART')await charts(v)
  if(tab==='Alerts')alerts()
  if(tab==='Files')await browse(path,v)
  if(tab==='Services'||tab==='Docker')tools()
  if(tab==='Logs')logPage()
  if(tab==='Automation')automation()
  if(tab==='Reports')main.innerHTML=box('Assistant health reports',(demo?'<p>Reports use simulated telemetry only.</p>':'<p>Generate a report from server names, metrics and alerts with your configured provider. Set the daily hour in Alerts.</p>')+button('report','Generate report')+cfg.reports.map(r=>'<h4>'+fmt(r.t)+'</h4><pre>'+esc(r.text)+'</pre>').join(''))
  if(tab==='Audit')main.innerHTML=box('Recent activity · latest 300',field('auditSearch','Filter activity')+cfg.events.map(e=>'<div class="opEvent"><time>'+fmt(e.t)+'</time> '+esc(e.actor)+' · '+esc(e.action)+' · '+(e.pin?esc(name(e.pin)):'Fleet')+' <b>'+esc(e.result)+'</b></div>').join(''))
 }
 function overview(){
  const tags=[...new Set(real.flatMap(n=>(cfg.profiles[n.pin]?.tags||'').split(',').map(s=>s.trim()).filter(Boolean)))]
  if(!tags.includes(group))group=''
  const fleet=filtered()
  main.innerHTML=row('<select id="opGroup" aria-label="Server group">'+options([['','All groups'],...tags.map(t=>[t,t])],group)+'</select>'+button('page','Edit tags','Power & SMART')+button('page',cfg.alerts.length+' active alerts','Alerts'))
  if(tab==='Map'){
   main.innerHTML+=box('Controller · '+fleet.length+' connections','<p>Choose a server to inspect its history. Rates show host traffic.</p><div class="opMap">'+fleet.map(n=>'<div><button data-do="inspect" data-value="'+esc(n.pin)+'"><b class="'+(n.online?'ok':'bad')+'">'+esc(n.name)+'</b><small>'+esc(n.host)+' · '+(n.online?'Online':'Offline')+'</small><small>'+(n.tunnel?'SSH tunnel':'Direct')+' · ↓ '+value(n.bandwidth?.rx)+' ↑ '+value(n.bandwidth?.tx)+' B/s</small><small>'+esc(n.job?.running?n.job.name:'No active job')+'</small></button>'+button('mapServices','Running services',n.pin)+'</div>').join('')+'</div>'+out)
   return
  }
  const cards=layout.order.filter(k=>!layout.hidden.includes(k)).map(k=>{
   const vals=fleet.filter(n=>n.online).map(n=>({cpu:n.cpu,ram:n.used/n.total*100,disk:n.disk,rx:n.bandwidth?.rx,tx:n.bandwidth?.tx,gpu:Math.max(...(n.gpus||[]).map(g=>g.busy)),temp:Math.max(...(n.gpus||[]).map(g=>g.temp)),watts:cfg.latest.find(r=>r.pin===n.pin)?.watts})[k]).filter(Number.isFinite)
   const sum=['rx','tx','watts'].includes(k)
   return '<article draggable="true" data-metric="'+k+'" class="'+(layout.wide.includes(k)?'wide':'')+'"><h3>'+esc(metrics[k])+'</h3><strong>'+value(vals.length?vals.reduce((a,b)=>a+b,0)/(sum?1:vals.length):null)+'</strong><p>'+(sum?'Total':'Mean')+' · '+vals.length+' reporting</p>'+row(button('width',layout.wide.includes(k)?'Shrink':'Expand',k)+button('hide','Hide',k))+'</article>'
  })
  main.innerHTML+='<p>Drag cards to reorder. Layout saves in this browser.</p><div class="opGrid">'+cards.join('')+'</div>'+row('<select id="opSaved" aria-label="Saved layouts">'+options([['','Saved layouts?'],...[...layouts.keys()].map(k=>[k,k])])+'</select>'+button('saveLayout','Save layout')+button('dropLayout','Delete layout')+button('reset','Restore widgets')+button('page','Compare servers','History')+button('page','Infrastructure map','Map'))
 }
 function graph(rows,k,max,t0,t1){
  let last=0
  const points=rows.map(r=>{
   if(!Number.isFinite(r[k])){last=0;return ''}
   const move=!last||r.t-last>Math.max(125000,(t1-t0)/100)
   last=r.t
   return (move?'M':'L')+((r.t-t0)/(t1-t0)*496+2).toFixed(1)+' '+(96-r[k]/max*90).toFixed(1)+'h.2'
  }).join('')
  return '<path d="'+points+'"/>'
 }
 async function charts(v){
  const power=tab!=='History'
  const end=Date.now(),start=end-range*3600000
  const [a,b]=await Promise.all([call('history',{pin,hours:range}),compare&&!power?call('history',{pin:compare,hours:range}):[]])
  if(epoch!==v)return
  const p=profile(),energy=a.reduce((s,r)=>s+(r.kwh||0),0)
  const keys=power?['watts','temp']:defaults
  main.innerHTML=row('<select aria-label="Time range" id="opRange">'+options([[1,'1 hour'],[24,'24 hours'],[168,'7 days'],[720,'30 days'],[2160,'90 days']],range)+'</select>'+(power?'':'<select id="opCompare" aria-label="Compare server">'+options([['','Compare with…'],...nodeOptions().filter(([id])=>id!==pin)],compare)+'</select>'))+
   '<p class="ok">'+esc(name(pin))+' '+(compare&&!power?'<span class="other"> / '+esc(name(compare))+'</span>':'')+'</p>'+
   (power?box('Estimated energy · '+(a.some(r=>r.watts!=null)?energy.toFixed(3)+' kWh · '+(energy*cfg.settings.rate).toFixed(2)+' cost':'No readings yet'),'<p>Estimates interpolate between idle and peak power by CPU usage. Each recorded sample covers one minute.</p>'+row(field('idle','Idle watts',p.idle||0,'number')+field('max','Peak watts',p.max||0,'number')+field('tags','Groups and tags, comma separated',p.tags)+field('mac','Wake MAC (aa:bb:cc:dd:ee:ff)',p.mac))+'<label><input id="smart" type="checkbox" '+(p.smart?'checked':'')+'> Check SMART hourly via SSH</label>'+row(button('profile','Save server settings','','primary')+button('wake','Wake on LAN')+button('smart','Read SMART now'))+out):'')+
   '<div class="opGrid">'+keys.map(k=>{
    const max=Math.max(metrics[k].endsWith('%')?100:1,...[...a,...b].map(r=>r[k]||0))
    const values=a.filter(r=>r[k]!=null)
    return box(metrics[k]+' · '+value(values.at(-1)?.[k]),!values.length&&!b.some(r=>r[k]!=null)?'Waiting for readings':'<svg viewBox="0 0 500 104" class="opChart" preserveAspectRatio="none">'+graph(a,k,max,start,end)+graph(b,k,max,start,end)+'</svg><small>'+fmt(start)+' — '+fmt(end)+' · scale 0–'+value(max)+'</small>')
   }).join('')+'</div>'
 }
 function alerts(){
  const labels={cpu:'CPU %',disk:'Disk %',ram:'Memory %',gpu:'GPU %',temp:'GPU °C',rate:'Cost per kWh',reportHour:'Daily AI report hour (0–23, −1 off)'}
  main.innerHTML=box('Active alerts',cfg.alerts.map(a=>'<p class="bad">'+esc(name(a.pin))+' · '+esc(a.key)+' · '+fmt(a.since)+(cfg.muted.includes(a.pin)?' · muted':'')+'</p>').join('')||'No active alerts')+
   (pin?box('Maintenance · '+name(pin),row(button('mute','Mute 1 hour','60')+button('mute','Mute 24 hours','1440')+button('mute','End manual mute','0')+(cfg.muted.includes(pin)?'Muted':'Notifications on'))):'')+
   box('Fleet settings',row(Object.entries(labels).map(([k,title])=>field('setting'+k,title,cfg.settings[k],'number')).join(''))+(demo?'<p>Delivery tests and reports are simulated locally.</p>':'<p>Daily reporting sends names and health readings to the Assistant provider in controller local time. Configure webhook, Discord, Telegram or email delivery on the controller as described in README.</p>')+row(button('settings','Save settings','','primary')+button('notify','Test delivery'))+out)
 }
 const commands={
  Services:{List:'systemctl list-units --type=service --all --no-pager --plain',Status:'systemctl status --no-pager -- @',Start:'systemctl start -- @',Stop:'systemctl stop -- @',Restart:'systemctl restart -- @',Enable:'systemctl enable -- @',Disable:'systemctl disable -- @',Logs:'journalctl --no-pager -n 80 -u @'},
  Containers:{List:'docker ps -a',Start:'docker start -- @',Stop:'docker stop -- @',Restart:'docker restart -- @',Logs:'docker logs --tail 100 @',Inspect:'docker inspect -- @'},
  Images:{List:'docker image ls',Pull:'docker pull @',Remove:'docker image rm -- @'},
  Volumes:{List:'docker volume ls',Create:'docker volume create @',Inspect:'docker volume inspect -- @',Remove:'docker volume rm -- @'},
  Networks:{List:'docker network ls',Create:'docker network create @',Inspect:'docker network inspect -- @',Remove:'docker network rm -- @'},
  Compose:{List:'docker compose ls',Status:'docker compose -f @ ps',Deploy:'docker compose -f @ up -d',Stop:'docker compose -f @ stop',Logs:'docker compose -f @ logs --tail 80'}
 }
 function tools(kind=tab==='Services'?'Services':'Containers'){
  main.innerHTML=box(tab+' · '+name(pin),'<p>'+(demo?'Sandbox only. Changes stay in the simulation.':'Uses the saved Terminal login and its existing host permissions.')+'</p>'+row((tab==='Docker'?'<select id="opKind" aria-label="Resource">'+options(Object.keys(commands).slice(1).map(k=>[k,k]),kind)+'</select>':'')+field('resource',kind==='Compose'?'Remote Compose file path':'Name or ID'))+row(Object.keys(commands[kind]).map(k=>button('tool',k,k)).join(''))+out)
 }
 function file(action,params={}){return call('file',{pin,action,path,...params})}
 async function browse(dir,v){
  const r=await file('list',{path:dir})
  if(v!==epoch)return
  path=r.dir
  const prefix=path==='/'?'/':path+'/'
  main.innerHTML=box('SFTP · '+name(pin),row(field('opPath','Remote folder',path)+button('browse','Go')+button('folder','Parent',prefix+'..'))+
   row('<input type="file" id="opUpload" aria-label="Upload file">'+button('upload','Upload new file'))+
   '<p>'+(demo?'Use sample files only. Demo files stay in browser storage. Limit 1 MiB.':'Transfers up to 2 MiB.')+' Copy to another server with a full destination path.</p><div id="opEditor"></div>'+
   (r.more?'Showing first 2,000 entries':'')+r.entries.sort((a,b)=>Number(b.dir)-Number(a.dir)||a.name.localeCompare(b.name)).map(e=>{
    const f=prefix+e.name
    return row('<b>'+esc(e.name)+(e.dir?'/':' · '+value(e.size)+' B')+'</b>'+(e.dir?button('folder','Open',f):button('edit','Edit',f)+button('download','Download',f)+button('copy','Copy to…',f))+button('move','Move',f)+button('compress','Compress',f))
   }).join(''))+out
 }
 function encode(bytes){
  let s=''
  for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(s)
 }
 function logPage(){
  logs=[]
  main.innerHTML=box('Journal explorer',row('<select aria-label="Log scope" id="opScope"><option>Selected server</option><option>All servers</option></select>'+field('logSearch','Filter messages')+'<select id="severity" aria-label="Severity"><option>All levels</option><option>Warnings</option><option>Errors</option></select>')+
   row(button('readLogs','Fetch logs')+button('stream','Start live tail')+button('diagnose','Ask Assistant'))+'<div id="logRows"></div>'+out)
 }
 function filterLogs(){
  const text=val('logSearch').toLowerCase(),max=[9,4,3][$('severity').selectedIndex]
  const rows=logs.filter(r=>r.priority<=max&&r.text.toLowerCase().includes(text))
  $('logRows').innerHTML=rows.map(r=>'<div class="'+(r.priority<=3?'bad':r.priority===4?'warn':'')+'">'+esc(r.text)+'</div>').join('')||'No matching messages'
 }
 let reading=false
 async function readLogs(){
  if(reading)return
  const v=epoch,all=$('opScope').selectedIndex,queue=all?real.slice():real.filter(n=>n.pin===pin),rows=[]
  reading=true
  try{
   await Promise.all(Array.from({length:Math.min(queue.length,4)},async()=>{
    while(queue.length&&epoch===v){
     const n=queue.shift()
     try{
      const r=await ssh('journalctl -r -n 60 --no-pager -o json --output-fields=MESSAGE,PRIORITY,_SYSTEMD_UNIT',n.pin)
      let count=0
      for(const line of r.output.split('\n')){
       let entry
       try{entry=JSON.parse(line)}catch{continue}
       const t=Number(entry.__REALTIME_TIMESTAMP)/1000
       if(!Number.isFinite(t))continue
       rows.push({t,priority:Number(entry.PRIORITY||6),text:fmt(t)+' '+n.name+' '+(entry._SYSTEMD_UNIT||'')+' '+entry.MESSAGE})
       count++
      }
      if(!count)throw Error(r.output.slice(0,120)||'No journal entries')
     }catch(e){rows.push({t:Date.now(),priority:4,text:n.name+' · '+e.message})}
    }
   }))
   if(v!==epoch)return
   logs=rows.sort((a,b)=>b.t-a.t).slice(0,1000)
   filterLogs()
  }finally{reading=false}
 }
 function automation(){
  const next=new Date(Date.now()+300000)
  main.innerHTML=box('Schedule or save a command',row(field('jobTitle','Name')+'<select id="jobKind" aria-label="Task type">'+options([['snippet','Command snippet'],['command','Scheduled command'],['maintenance','Maintenance window'],['recovery','Recovery on alert']])+'</select>')+
   '<textarea id="jobCode" placeholder="Command or existing backup / update script" aria-label="SSH command"></textarea>'+
   row(field('jobStart','First run (local)',new Date(+next-next.getTimezoneOffset()*60000).toISOString().slice(0,16),'datetime-local')+field('every','Repeat minutes',1440,'number')+field('duration','Maintenance minutes',60,'number')+'<label>Recovery trigger<select id="trigger">'+options(['cpu','ram','disk','gpu','temp','SMART'].map(k=>[k,k]))+'</select></label>')+
   '<p>Schedules run through saved SSH while the controller is online. Recovery repeats while an alert persists. Commands are stored in the controller profile. Keep secrets out.</p>'+
   row(button('saveJob','Save','','primary')+button('execute','Run command now'))+out)+
   box('Schedules and snippets',[...cfg.jobs,...cfg.snippets].map(j=>'<div class="opEvent"><b>'+esc(j.name)+'</b> · '+esc(j.kind)+' '+(j.pin?esc(name(j.pin))+' · '+fmt(j.next)+' · every '+j.every+' min':'')+row((j.command?button('reuse','Load command',j.id):'')+button('delete','Remove',j.id))+'</div>').join('')||'Nothing scheduled')
 }
 async function action(id,d,el){
  const v=epoch
  switch(id){
   case 'page':tab=d;break
   case 'mapServices':{
    const r=await ssh('systemctl list-units --type=service --state=running --no-legend --no-pager --plain',d)
    if(epoch===v){
     output(name(d)+' ? running services\n'+r.output)
     $('opOut').scrollIntoView({block:'nearest'})
    }
    return
   }
   case 'inspect':pin=d;tab='History';path='.';compare='';break
   case 'hide':layout.hidden.push(d);saveLayout();overview();return
   case 'width':layout.wide=layout.wide.includes(d)?layout.wide.filter(k=>k!==d):[...layout.wide,d];saveLayout();overview();return
   case 'saveLayout':{
    const title=prompt('Layout name')?.trim()
    if(!title||layouts.has(title)&&!confirm('Overwrite '+title+'?'))return
    layouts.set(title,structuredClone(layout));storeLayouts();overview();return
   }
   case 'dropLayout':{
    const title=val('opSaved')
    if(!title||!confirm('Delete '+title+'?'))return
    layouts.delete(title);storeLayouts();overview();return
   }
   case 'reset':layout={order:defaults,wide:[],hidden:[]};saveLayout();overview();return
   case 'settings':{
    const data=Object.fromEntries(Object.keys(cfg.settings).map(k=>[k,+val('setting'+k)]))
    if(!demo&&data.reportHour>=0&&!confirm('Enable daily reports using the configured AI provider?'))return
    await call('settings',data);break
   }
   case 'profile':await call('profile',{pin,idle:+val('idle'),max:+val('max'),mac:val('mac').trim(),tags:val('tags'),smart:$('smart').checked});break
   case 'mute':await call('mute',{pin,minutes:+d});break
   case 'wake':await call('wake',{pin});notice.textContent='Wake packet sent on the controller LAN.';return
   case 'notify':{
    const r=await call('notify')
    output(Object.entries(r).map(([k,ok])=>k+' · '+(ok?'Sent':'Failed')).join('\n')||'No delivery channels configured.');return
   }
   case 'report':if(!demo&&!confirm('Send fleet health readings and server names to your AI provider?'))return;await call('report');break
   case 'smart':output((await call('smart',{pin})).output);return
   case 'tool':{
    const kind=$('opKind')?.value||'Services',template=commands[kind][d],res=val('resource').trim()
    if(template.includes('@')&&(!res||res.startsWith('-')||/[\r\n]/.test(res)))throw Error('Enter a valid name or path.')
    const cmd=template.replace('@',()=>quote(res))
    if(!['List','Status','Logs','Inspect'].includes(d)&&!confirm(name(pin)+'\n'+cmd))return
    const r=await ssh(cmd)
    output('Exit '+r.code+(r.truncated?' · Output truncated':'')+'\n'+r.output);return
   }
   case 'browse':case 'folder':return browse(id==='browse'?val('opPath'):d,v)
   case 'upload':{
    const f=$('opUpload').files[0]
    if(!f||f.size>(demo?1:2)*1048576)throw Error('Choose a file up to '+(demo?1:2)+' MiB.')
    const dest=path+'/'+f.name,data=encode(new Uint8Array(await f.arrayBuffer()))
    if(v!==epoch)return
    await file('write',{path:dest,data});break
   }
   case 'move':{
    const to=prompt('Move to absolute path',d)
    if(!to||to===d)return
    await file('move',{path:d,to});break
   }
   case 'compress':{
    if(!confirm('Create '+d+'.tar.gz on '+name(pin)+'?'))return
    const r=await ssh('set -C; tar -czf - -- '+quote(d)+' > '+quote(d+'.tar.gz'))
    if(r.code)throw Error(r.output)
    break
   }
   case 'copy':
    current=d
    $('opEditor').innerHTML=row('<select aria-label="Destination server" id="copyTarget">'+options(nodeOptions(),pin)+'</select>'+field('dest','Destination path',d)+button('sendFile','Copy new file'));return
   case 'sendFile':{
    const to=val('copyTarget'),dest=val('dest')
    if(!confirm('Copy '+current+' to '+name(to)+' at '+dest+'?'))return
    const {data}=await file('read',{path:current})
    if(v!==epoch)return
    await file('write',{pin:to,path:dest,data});notice.textContent='Copied';return
   }
   case 'edit':case 'download':{
    const r=await file('read',{path:d})
    if(v!==epoch)return
    const bytes=Uint8Array.from(atob(r.data),c=>c.charCodeAt(0))
    if(id==='download'){
     const a=document.createElement('a')
     a.href=URL.createObjectURL(new Blob([bytes]));a.download=d.split('/').pop();a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000);return
    }
    const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
    if(text.includes('\0'))throw Error('Binary file. Use Download instead.')
    current=d
    $('opEditor').innerHTML=esc(d)+'<textarea id="editText" aria-label="File contents"></textarea>'+button('saveFile','Replace file')
    $('editText').dataset.stamp=r.stamp||'';$('editText').dataset.crlf=text.includes('\r\n')?'1':'';$('editText').value=text;$('editText').focus();return
   }
   case 'saveFile':if(!confirm('Replace '+current+' with this UTF-8 text?'))return;await file('write',{path:current,replace:true,stamp:$('editText').dataset.stamp,data:encode(new TextEncoder().encode($('editText').dataset.crlf?val('editText').replaceAll('\n','\r\n'):val('editText')))});break
   case 'readLogs':return readLogs()
   case 'stream':
    if(timer){clearInterval(timer);timer=null;el.textContent='Start live tail';return}
    el.textContent='Stop live tail';timer=setInterval(()=>run(readLogs),10000);return readLogs()
   case 'diagnose':
    if(!logs.length||!demo&&!confirm('Review the visible logs for secrets first. Send up to 24,000 characters to the AI provider?'))return
    output((await call('diagnose',{logs:$('logRows').innerText.slice(0,24000)})).text);return
   case 'saveJob':{
    const kind=val('jobKind')
    if(kind!=='snippet'&&!confirm('Schedule '+kind+' on '+name(pin)+'?'))return
    await call('save',{kind,pin:kind==='snippet'?'':pin,name:val('jobTitle'),command:val('jobCode'),every:+val('every'),next:+new Date(val('jobStart')),duration:kind==='maintenance'?+val('duration'):1,trigger:val('trigger')});break
   }
   case 'reuse':$('jobCode').value=[...cfg.jobs,...cfg.snippets].find(j=>j.id===d).command;return
   case 'delete':if(!confirm('Remove this entry?'))return;await call('delete',{id:d});break
   case 'execute':if(!confirm('Run on '+name(pin)+'?\n'+val('jobCode')))return;{const r=await ssh(val('jobCode'));output('Exit '+r.code+'\n'+r.output)}return
  }
  if(epoch===v)await load()
 }

 async function run(fn,el){
  if(el)el.disabled=true
  notice.textContent=''
  try{await fn()}catch(e){notice.textContent=e.message}
  finally{if(el)el.disabled=false}
 }
 $('opsLaunch').onclick=()=>{if(account.admin){dlg.showModal();run(load)}}
 $('opClose').onclick=()=>dlg.close()
 $('opReload').onclick=()=>run(load)
 dlg.onclose=()=>{epoch++;clearInterval(timer);timer=null;main.innerHTML='';logs=[]}
 window.addEventListener('fleetmodechange',()=>dlg.close())
 dlg.onclick=e=>{
  const b=e.target.closest('[data-do]')
  if(b)run(()=>action(b.dataset.do,b.dataset.value,b),b)
 }
 dlg.onchange=e=>{
  switch(e.target.id){
   case 'opNode':pin=target.value;path='.';compare='';break
   case 'opSaved':{
    const title=val('opSaved')
    if(title){layout=structuredClone(layouts.get(title));saveLayout();overview();$('opSaved').value=title}
    return
   }
   case 'opGroup':group=val('opGroup');overview();return
   case 'opScope':clearInterval(timer);timer=null;main.querySelector('[data-do=stream]').textContent='Start live tail';logs=[];filterLogs();return
   case 'opKind':tools(val('opKind'));return
   case 'opCompare':compare=val('opCompare');break
   case 'opRange':range=+val('opRange');break
   case 'severity':filterLogs();return
   default:return
  }
  run(load)
 }
 dlg.oninput=e=>{
  if(e.target.id==='auditSearch')for(const item of main.querySelectorAll('.opEvent'))item.hidden=!item.textContent.toLowerCase().includes(e.target.value.toLowerCase())
  if(e.target.id==='logSearch')filterLogs()
 }
 let drag
 main.ondragstart=e=>{drag=e.target.closest('[data-metric]')?.dataset.metric}
 main.ondragover=e=>{if(drag)e.preventDefault()}
 main.ondrop=e=>{
  const to=e.target.closest('[data-metric]')?.dataset.metric
  if(!drag||!to)return
  e.preventDefault()
  const items=layout.order.filter(k=>k!==drag)
  items.splice(layout.order.indexOf(to),0,drag)
  layout.order=items;drag=null;saveLayout();overview()
 }
 main.ondragend=()=>{drag=null}
})()
