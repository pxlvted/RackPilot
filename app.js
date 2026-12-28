const $=id=>document.getElementById(id),dialog=document.querySelector('dialog'),icons=()=>{
 if(!document.querySelector('i[data-lucide]'))return
 lucide.createIcons()
 for(const svg of document.querySelectorAll('svg[data-lucide]'))svg.removeAttribute('data-lucide')
}
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const icon=name=>'<i data-lucide="'+name+'"></i>',gb=2**30
let real=[],demo=false,page='Cluster',socket,term,poll,historyData=[],ready=false
const samples=['Atlas','Nova','Orion','Vega','Titan','Echo'].map((name,i)=>({
 name,pin:String(i),host:'192.168.1.'+(41+i),online:i!==5,platform:i===2?'Windows':'Linux',
 cpu:[64,42,9,78,5,0][i],total:64*gb,used:[46,32,8,49,5,0][i]*gb,
 gpus:[{name:['RTX 4090','RTX 3080 Ti','RTX 3060','RTX 3090','RTX 4070','GTX 1080 Ti'][i],busy:[96,83,2,91,0,0][i]}],
 disk:[43,71,26,92,11,0][i],uptime:[864000,49100,728000,6500,230000,0][i],job:[0,1,3].includes(i)?{running:true,name:['Nightly backup','Log rotation','','Disk audit'][i]}:null
}))
async function api(op,data={}){
 const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','X-Rackpilot-User':account.name},body:JSON.stringify({op,...data})})
 if(r.status===401)location.reload()
 const result=await r.json().catch(()=>{throw Error('Invalid dashboard response (HTTP '+r.status+'). Check the dashboard address and refresh the page.')})
 if(result.error)throw Error(result.error);return result
}
const state=n=>!n.online?'Offline':n.job?.running?'Running':'Idle'
function metric(label,color){
 return `<div class="metric" title="${label}"><span>${label}</span><div class="bar"><div style="background:${color}"></div></div><b></b></div>`
}
function readings(el,n){
 const t=n.uptime
 const uptime=n.online&&Number.isFinite(t)?(t>=86400?Math.floor(t/86400)+'d '+Math.floor(t/3600%24)+'h':Math.floor(t/3600)+'h '+Math.floor(t/60%60)+'m'):'--'
 const clock=el.querySelector('.uptime')
 if(clock.textContent!==uptime)clock.textContent=uptime
 const values=usage(n)
 el.querySelectorAll('.metric').forEach((row,i)=>{
  const value=values[i]
  row.classList.toggle('hot',value!==null&&value>=limits[i])
  if(row.lastValue===value)return
  row.lastValue=value
  row.querySelector('b').textContent=value===null?'--':value+'%'
  row.querySelector('.bar div').style.width=Math.max(0,Math.min(100,value||0))+'%'
 })
}
function card(n){
 const run=state(n)==='Running'
 const status=n.checking?'Connecting':n.delayed?'Delayed':!n.online?'Offline':run?'Running':'Online'
 const badge=`<span class="status ${status}" title="${n.delayed&&n.lastSeen?'Last report '+esc(new Date(n.lastSeen).toLocaleTimeString()):status}">${status}</span>`
 const action=(op,glyph,label,disabled=false)=>`<button data-action="${op}" ${disabled?'disabled':''} title="${label}" aria-label="${label}">${icon(glyph)}<span>${label}</span></button>`
 if(page!=='Cluster'){
  const jobs=page==='Workloads'
  const finished=jobs&&n.online&&!run
  return `<article class="compact" data-id="${esc(n.pin)}">
   ${icon(jobs?'activity':'square-terminal')}
   <div><h3>${esc(jobs?n.job.name:n.name)}</h3><div class="line">${esc(jobs?n.name+(finished?' / Exit '+(n.job.exit??'unknown'):''):n.host+' / '+(n.platform||'Server'))}</div></div>
   ${finished?'<span class="status '+(n.job.exit===0?'Online':'Delayed')+'">'+(n.job.exit===0?'Finished':'Check logs')+'</span>':badge}
   ${jobs?action('logs','scroll-text','View logs',!n.online):action('ssh','square-terminal',n.hostLogin||demo?'Open SSH':'Save login')}
   ${!jobs&&n.hostLogin?action('password','key-round','Change password'):action('more','ellipsis','Details')}</article>`
 }
 const info=[n.platform,n.total?Math.round(n.total/gb)+' GB RAM':'',run?n.job.name:''].filter(Boolean).join(' / ')
 return `<article data-id="${esc(n.pin)}">
  <div class="identity">
   <button class="star" data-action="star" aria-label="Star ${esc(n.name)}" aria-pressed="${starred(n.pin)}">${icon('star')}</button>
   <button class="machine" data-action="more" title="${esc(info||n.name)}"><b>${esc(n.name)}</b><span>${esc(n.host)}</span></button>
  </div>
  ${badge}
  ${seriesNames.map((label,i)=>metric(label,colors[i])).join('')}
  <span class="uptime" title="Uptime"></span>
  <div class="meta">${esc(info)}</div>
  <div class="actions">
   ${demo||n.tunnel?action('ssh','square-terminal','SSH'):''}
   ${run?action('logs','scroll-text','Logs'):action('start','play','Run job',!n.online)}
   ${action('more','chevron-right','Details')}
  </div></article>`
}
function setLayout(list){
 $('grid').classList.toggle('list',list)
 $('views').firstElementChild.setAttribute('aria-pressed',String(!list))
 $('views').lastElementChild.setAttribute('aria-pressed',String(list))
}
setLayout(localStorage.nodeLayout!=='cards')
$('views').onclick=e=>{
 const button=e.target.closest('button')
 if(!button)return
 const list=button===$('views').lastElementChild
 setLayout(list)
 localStorage.nodeLayout=list?'list':'cards'
 render()
}
let listFailed=false,listRequest=0
function displayConnection(){
 const stale=listFailed&&!demo
 $('mode').textContent=demo?'Demo environment':stale?'Controller unavailable':ready?'Live updates':'Connecting'
 $('mode').classList.toggle('stale',stale)
 $('connectionNotice').hidden=!stale
 $('connectionText').textContent=ready?'Showing the last known node status. Retrying automatically.':'Waiting for the controller. Retrying automatically.'
}
let includeFinished=false
$('finished').onclick=()=>{
 includeFinished=!includeFinished
 render()
}
function matchesFilter(n,filter){
 switch(filter){
  case 'All states':return true
  case 'Starred':return starred(n.pin)
  case 'Needs attention':return !!problem(n)
  case 'Online':return n.online&&!n.delayed
  case 'Offline':return !n.online&&!n.checking
  case 'Delayed':return n.delayed
  default:return !n.delayed&&state(n)===filter
 }
}
function visibleNodes(all){
 const query=$('search').value.trim().toLowerCase()
 const matches=all.filter(n=>(page!=='Workloads'||(n.job&&(n.job.running||n.job.exit!==0||includeFinished||!n.online)))&&(page!=='Terminal'||demo||n.tunnel)&&
  [n.name,n.host,n.platform,...(n.gpus||[]).map(g=>g.name),page==='Workloads'?n.job.name:''].join(' ').toLowerCase().includes(query)&&
  matchesFilter(n,$('filter').value))
 return sortServers(matches)
}
function render(record=false){
 const all=demo?samples:real,on=all.filter(n=>n.online&&!n.delayed),jobs=on.filter(n=>n.job?.running)
 const cpu=on.filter(n=>Number.isFinite(n.cpu))
 const avg=cpu.length?Math.round(cpu.reduce((sum,n)=>sum+n.cpu,0)/cpu.length):null
 const memory=on.filter(n=>Number.isFinite(n.used)&&n.total>0)
 const ram=memory.length?Math.round(100*memory.reduce((sum,n)=>sum+n.used,0)/memory.reduce((sum,n)=>sum+n.total,0)):null
 const values=[on.length,jobs.length,avg,ram]
 if(record){if(demo&&!historyData.length)historyData=demoHistory();historyData.push(values);historyData=historyData.slice(-24)}
 if(record)observeFleet(all)
 drawMonitor(all,record)
 displayConnection()
 $('toggle').textContent=demo?'Exit demo':'Try demo'
 $('views').hidden=page!=='Cluster'||!all.length
 updateWorkspace(all,jobs.length)
 $('add').hidden=demo||page!=='Cluster'||(!all.length&&ready)
 $('title').textContent=page==='Cluster'?'Server overview':page==='Workloads'?'Jobs':page
 document.title='Rackpilot - '+$('title').textContent
 document.body.dataset.page=page
 document.body.classList.toggle('demo',demo)
 $('intro').textContent={
  Cluster:'',Events:'The last 200 changes observed in this tab. History resets on reload or when switching modes.',Workloads:'Review the latest job on each server, inspect output and stop running commands.',
  Terminal:'Open a host shell using the saved SSH login, even when the worker is offline.',
 }[page]
 $('stats').hidden=page!=='Cluster'||!all.length
 if(record||!$('stats').hidden&&!$('stats').childElementCount)$('stats').innerHTML=['Servers online','Active jobs','Average CPU','Memory usage'].map((label,i)=>{
 let points=historyData.map(row=>row[i]||0)
 const max=Math.max(...points,1),low=Math.min(...points),range=max-low||1
 return `<div class="stat"><div class="row" style="justify-content:flex-start">${icon(['server','boxes','cpu','memory-stick'][i])}${label}</div><b>${values[i]??'—'}<em>${[' / '+all.length,'',avg===null?'':'%',ram===null?'':'%'][i]}</em></b>${points.length>1?`<svg class="spark" viewBox="0 0 100 40" preserveAspectRatio="none"><polyline fill="none" stroke="currentColor" stroke-linejoin="round" vector-effect="non-scaling-stroke" stroke-width="1.6" points="${points.map((p,j)=>j*100/(points.length-1)+','+(35-28*(p-low)/range)).join(' ')}"/></svg>`:''}</div>`
 }).join('')

 $('timeline').hidden=page!=='Events'
 $('inventory').hidden=page==='Events'
 if(page==='Events'){
  document.querySelector('main>.toolbar').hidden=true
  drawEvents();icons();return
 }
 const query=$('search').value.trim().toLowerCase()
 const filtered=!!query||!!$('filter').selectedIndex
 $('resetFilters').hidden=!filtered
 $('search').setAttribute('aria-label',page==='Workloads'?'Search jobs and servers':'Search servers')
 $('search').placeholder=page==='Workloads'?'Find job or node…':'Find server or IP…'
 const finished=all.filter(n=>n.online&&n.job?.exit===0&&!n.job.running).length
 $('finished').hidden=page!=='Workloads'||!finished
 $('finished').textContent=(includeFinished?'Hide':'Show')+' finished ('+finished+')'
 $('finished').setAttribute('aria-pressed',String(includeFinished))
 const list=visibleNodes(all)
 const rows=paginate(list)
 $('section').innerHTML=(page==='Workloads'?'Server jobs':page==='Terminal'?'SSH hosts':'Servers')+' <span>'+list.length+'</span>'
 const grid=$('grid')
 document.querySelector('main>.toolbar').hidden=grid.hidden||!all.length||(page==='Workloads'&&!filtered&&!all.some(n=>n.job))
 if(grid.hidden)return
 if(!list.length){
  if(!ready&&!demo){
   icons();grid.innerHTML='<div class="empty"><h2>'+(listFailed?'Node status unavailable':'Loading nodes…')+'</h2></div>'
   return
  }
  const pair=!all.length&&can('nodes')
  const title=!all.length?(pair?'Connect your first server':'No nodes connected'):filtered?'No results':page==='Workloads'?'No active node jobs':'No SSH hosts'
  const hint=pair?'Link a Linux host over SSH to monitor resources, run jobs and open a terminal.':!all.length?'Ask an administrator to add a node.':filtered?'Clear the filters to see all available results.':page==='Workloads'?finished&&!includeFinished?'Choose Show finished to review recent logs.':'Start a job from Overview.':can('nodes')?'Use Add server to link a server over SSH.':'Ask an administrator to link a server over SSH.'
  grid.innerHTML=`<div class="empty">${icon('server')}<h2>${title}</h2><p>${hint}</p><div class="row">${pair?'<button class="primary" data-action="pair">Add server</button>':''}${!all.length?'<button data-action="demo">Explore demo</button>':''}</div></div>`
  icons();return
 }
 // Keep unchanged controls mounted while readings update.
 const old=new Map([...grid.children].map(el=>[el.dataset.id,el]))
 rows.forEach((n,i)=>{
  const html=card(n)
  let el=old.get(n.pin)
  old.delete(n.pin)
  if(el?.source!==html){
   const template=document.createElement('template')
   template.innerHTML=html
   el?.remove()
   el=template.content.firstElementChild
   el.source=html
  }
  if(page==='Cluster'){
   readings(el,n)
  }
  if(grid.children[i]!==el)grid.insertBefore(el,grid.children[i]||null)
 })
 old.forEach(el=>el.remove())
 icons()
}
async function refresh(){
 const request=++listRequest
 if(demo){render(true);return}
 let nodes
 try{
  nodes=await api('list')
  if(!Array.isArray(nodes))throw Error('Invalid node list')
 }catch{
  if(request!==listRequest)return
  listFailed=true
  if(!demo)render()
  return
 }
 if(request!==listRequest)return
 listFailed=false
 real=nodes
 if(!ready&&!real.length&&localStorage.mode==='demo')demo=true
 ready=true
 render(true)
}
$('retryConnection').onclick=async e=>{
 const button=e.currentTarget
 button.disabled=true
 try{await refresh()}finally{button.disabled=false}
}
function demoHistory(){return Array.from({length:16},(_,i)=>[3+Math.floor(i/7),1+Math.floor(i/6),45+Math.sin(i)*10+i,31+i])}
function switchMode(d){
 includeFinished=false;demo=d;localStorage.mode=d?'demo':'live';historyData=[];$('stats').replaceChildren();$('search').value='';$('filter').selectedIndex=0

 resetMonitor();resetEvents();filters.clear()
 navigate('Cluster',true)
 if(!d)refresh()
 else render(true)
}
let modalVersion=0
function modal(title,html,label,fn){
 const version=++modalVersion
 $('modalTitle').textContent=title;$('body').innerHTML=html;$('error').textContent='';$('submit').hidden=!label;$('submit').textContent=label||'';$('submit').disabled=false
 $('form').onsubmit=async e=>{e.preventDefault();if(!fn)return;$('submit').disabled=true
 try{
  await fn()
  if(version===modalVersion&&dialog.open)dialog.close()
  await refresh()
 }catch(err){
  if(version===modalVersion&&dialog.open)$('error').textContent=err.message
 }finally{if(version===modalVersion)$('submit').disabled=false}}
 dialog.showModal();icons()
}
dialog.onclose=()=>{clearInterval(poll);socket?.close();term?.dispose();dialog.classList.remove('wide')}
$('close').onclick=()=>dialog.close()
$('add').onclick=()=>addNode()
$('toggle').onclick=()=>switchMode(!demo)
$('search').oninput=$('filter').onchange=()=>{offset=0;render()}

const tabs=[...document.querySelectorAll('nav button')]
const filters=new Map()
function navigate(name,push=false){
 const target=tabs.find(b=>b.dataset.page===name&&getComputedStyle(b).display!=='none')||tabs[0]

 filters.set(page,[$('search').value,$('filter').selectedIndex])
 offset=0
 page=target.dataset.page
 const [query,status]=filters.get(page)||['',0]
 $('search').value=query
 $('filter').selectedIndex=status
 for(const b of tabs){
  b.classList.toggle('active',b===target)
  if(b===target)b.setAttribute('aria-current','page')
  else b.removeAttribute('aria-current')
 }
 if(push&&location.hash!=='#'+page)history.pushState(null,'','#'+page)
 render()
 window.scrollTo(0,0)
}
tabs.forEach(b=>b.onclick=()=>navigate(b.dataset.page,true))
window.addEventListener('hashchange',()=>navigate(location.hash.slice(1)))
$('resetFilters').onclick=()=>{
 $('search').value='';$('filter').selectedIndex=0;offset=0
 render();$('search').focus()
}
document.addEventListener('click',e=>{
 if(!e.target.closest('#userMenu summary'))$('userMenu').open=false
})
document.addEventListener('keydown',e=>{
 if(dialog.open)return
 if(e.key==='Escape'&&$('userMenu').open){
  $('userMenu').open=false;$('userMenu').querySelector('summary').focus()
 }
 if(page==='Events'&&e.key==='/'&&!e.target.matches('input,textarea,select')){e.preventDefault();$('eventQuery').focus();return}
 if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.target.matches('input,textarea,select')&&$('search').offsetWidth){
  e.preventDefault();$('search').focus();$('search').select()
 }
})
$('grid').onclick=e=>{
 const b=e.target.closest('button');if(!b)return
 const op=b.dataset.action;if(op==='demo')return switchMode(true);if(op==='pair')return $('add').click()
 const n=(demo?samples:real).find(x=>x.pin===b.closest('article').dataset.id)
 if(!n)return
 const pin=n.pin
 if(op==='star')return toggleStar(pin)
 if(op==='password')return saveHostLogin(n)
 if(op==='ssh')return openShell(n)
 if(op==='start'){modal('Run job - '+n.name,`<p>${demo?'Demo only. Commands are simulated.':'Commands run as the worker service account. Review the command before starting.'}</p><label>Preset <select id="preset"><option>Custom command</option><option>Disk usage</option><option>System uptime</option><option>Network configuration</option></select></label><label>Job name<input id="name" required placeholder="Maintenance task"></label><label>Command<textarea required id="cmd" placeholder="Enter a shell command"></textarea></label>`,'Start job',async()=>{
 const name=$('name').value,command=$('cmd').value
 if(demo)n.job={name,running:true};else await api('start',{pin,name,command})
 })
 $('preset').onchange=()=>{
 const i=$('preset').selectedIndex
 $('name').value=i?$('preset').selectedOptions[0].textContent:''
 $('cmd').value=(n.platform==='Windows_NT'||n.platform==='Windows'?['','powershell -NoProfile -Command "Get-PSDrive -PSProvider FileSystem"','net statistics workstation','ipconfig']:['','df -h','uptime','ip addr'])[i]
 }
 return
 }
 if(op==='logs')return openLogs()
 function openLogs(){
  modal(n.job.name,`<div class="logTools">
    <input type="search" id="grep" aria-label="Filter log lines" placeholder="Filter log lines">
    <button id="pauseLog" type="button">Pause</button>
    <button id="saveLog" type="button">Download</button>
   </div><div id="logConnection" role="status"></div><pre id="log" tabindex="0"></pre>`,
   can('jobs')&&n.job.running&&!n.job.shared&&!n.job.updating?'Stop job':null,
   async()=>{if(demo){n.job.running=false;n.job.exit='Stopped'}else await api('stop',{pin})})
  let reading=false,paused=false,output=''
  const connection=$('logConnection'),el=$('log'),field=$('grep')
  function display(){
   const query=field.value.toLowerCase()
   const follow=el.scrollHeight-el.scrollTop-el.clientHeight<24
   const filtered=query?output.split('\n').filter(line=>line.toLowerCase().includes(query)).join('\n'):output
   const text=filtered||(query?'No matching lines':'Waiting for output...')
   if(text!==el.textContent)el.textContent=text
   if(follow)el.scrollTop=el.scrollHeight
  }
  async function update(){
   if(reading||paused||document.hidden||!el.isConnected)return
   reading=true
   try{
    const log=demo?'Simulated job / '+n.job.name:(await api('logs',{pin})).log
    if(paused||!el.isConnected)return
    output=log||'';connection.textContent='';display()
   }catch{connection.textContent='Logs unavailable. Retrying automatically...'}
   finally{reading=false}
  }
  field.oninput=display
  $('pauseLog').onclick=e=>{
   paused=!paused
   e.currentTarget.textContent=paused?'Resume':'Pause'
   if(!paused)update()
  }
  $('saveLog').onclick=()=>downloadText('rackpilot-job-'+Date.now()+'.log',output,'text/plain')
  display();update();poll=setInterval(update,2500)
 }
 showOverview(n,openLogs)
}
window.addEventListener('DOMContentLoaded',()=>{icons();refresh().then(()=>{navigate(location.hash.slice(1))})})
let refreshTimer
async function tick(){
 clearTimeout(refreshTimer)
 if(document.hidden)return
 try{
  await refresh()
 }finally{refreshTimer=setTimeout(tick,6000)}
}
document.addEventListener('visibilitychange',tick)
refreshTimer=setTimeout(tick,6000)

function addNode(){
 modal('Install and link via SSH','','Install and link')
 sshSetup()
}
function sshSetup(){
 const root=$('body')
 root.innerHTML='<p>Ubuntu, Debian, Mint or Alpine. Workers run natively at boot. Use root, sudo with the same password, or passwordless doas. Management uses your SSH port. Setup adds a restricted key to this login for the local worker only. Keep public key login enabled.</p>'+
 '<label>Server name (optional)<input id="sshName" maxlength="64" autocomplete="off" placeholder="Use hostname"></label>'+
 '<label>IP address (IPv4 or IPv6)<input id="sshHost" required placeholder="192.168.1.42"></label>'+
 '<label>SSH port<input id="sshPort" required type="number" min="1" max="65535" value="22"></label>'+
 '<label>Username<input id="sshUser" required autocomplete="off"></label>'+
 '<label>Password<input id="sshPass" required type="password" autocomplete="off"></label>'+
 '<label><input id="sshReinstall" type="checkbox" style="display:inline;width:auto"> Reinstall and relink an existing worker</label>'+
 '<p>Only for servers you administer. This stops the worker and replaces its previous dashboard access. Existing files stay in place.</p>'+
 '<p id="sshProgress" role="status" style="overflow-wrap:anywhere">After linking, the controller encrypts and saves this password for host SSH. Anyone granted Host SSH can use this login.</p><section id="sshOutput" hidden><b>Installation log (UTC)</b><pre id="sshLog" tabindex="0" aria-label="Installation log"></pre></section>'
 $('modalTitle').textContent='Install and link via SSH'
 const note=$('sshProgress'),pass=$('sshPass'),submit=$('submit')
 $('sshReinstall').onchange=()=>submit.textContent=$('sshReinstall').checked?'Reinstall and relink':'Install and link'
 const fields=[...root.querySelectorAll('input')]
 const visible=()=>dialog.open&&note.isConnected
 const lock=b=>{submit.disabled=b;fields.forEach(f=>f.disabled=b)}
 const clear=()=>{pass.value=''}
 dialog.addEventListener('close',clear,{once:true})
 submit.textContent='Install and link'
 $('error').textContent=''
 const panel=$('sshOutput'),log=$('sshLog')
 function display(state){
  const follow=log.scrollHeight-log.scrollTop-log.clientHeight<32
  const first=panel.hidden
  panel.hidden=false
  const text=(state.logs||[]).join('\n')
  if(log.textContent!==text)log.textContent=text
  if(first||follow)log.scrollTop=log.scrollHeight
  note.textContent=state.host+' — '+state.message
  note.style.color=state.failed?'#ffa38f':state.linked?'var(--green)':''
  if(first)panel.scrollIntoView({block:'nearest'})
 }
 async function track(state){
  while(visible()&&state.active){
   lock(true)
   display(state)
   await new Promise(resolve=>setTimeout(resolve,900))
   if(!visible())return
   state=await api('setup:status')
  }
  if(!visible())return
  lock(false)
  display(state)
  if(state.linked){
   submit.hidden=true
   const done=document.createElement('button')
   done.type='button';done.className='primary';done.textContent='View servers'
   done.onclick=()=>{dialog.close();switchMode(false)}
   panel.append(done)
   await refresh()
  }
 }
 $('form').onsubmit=async e=>{
  e.preventDefault()
  if(submit.disabled)return
  const reinstall=$('sshReinstall').checked
  const host=$('sshHost').value.trim().replace(/^\[([^\]]*:[^\]]*)\]$/,'$1'),port=Number($('sshPort').value),username=$('sshUser').value.trim()
  lock(true)
  panel.hidden=true;note.style.color='';note.textContent='Checking the SSH host key...'
  try{
   const {fingerprint}=await api('setup:inspect',{host,port,reinstall})
   if(!visible())return
   if(!confirm('Verify the SSH fingerprint for '+(host.includes(':')?'['+host+']':host)+':'+port+' against the server before sending credentials.\n\n'+fingerprint+'\n\n'+(reinstall?'Reinstall this server and replace its dashboard pairing? Running jobs and terminal sessions may stop. The previous dashboard will lose access.':'Install and link this trusted server using a restricted SSH key?'))){
    note.textContent='Cancelled before sending credentials.'
    return
   }
   display({host,message:'Connecting over SSH',logs:['Starting setup...']})
   const request=api('setup:start',{host,port,name:$('sshName').value.trim(),reinstall,username,password:pass.value,expected:fingerprint})
   clear()
   await track(await request)
  }catch(e){if(visible())note.textContent=e.message}
  finally{clear();if(visible())lock(false)}
 }
 lock(true)
 api('setup:status').then(state=>{
  if(!visible())return
  if(state.active)return track(state)
  lock(false)
  if(state.host)display(state)
 }).catch(e=>{if(visible()){note.textContent=e.message;lock(false)}})
}

function saveHostLogin(n){
 if(demo||!n.tunnel)return
 modal('Host SSH login','<p>'+esc(n.tunnel.username)+'@'+esc(n.host)+':'+esc(n.port)+'</p><p>Verify and save the encrypted password for this pinned host. Host SSH users can use this login.</p><label>Password<input type="password" id="hostPass" autocomplete="new-password" required></label>','Verify and save',async()=>{
  const field=$('hostPass')
  try{await api('host:credential',{pin:n.pin,password:field.value})}finally{field.value=''}
 })
 const field=$('hostPass')
 dialog.addEventListener('close',()=>{field.value=''},{once:true})
}
function openShell(n){
 const pin=n.pin
 if(demo)return modal('SSH terminal','<p>SSH requires a connected computer. Exit demo and add a node to open a real shell.</p>')
 if(!n.tunnel)throw Error('Relink via SSH first.')
 if(!n.hostLogin)return saveHostLogin(n)
 dialog.classList.add('wide');modal('Host SSH · '+n.name,'<div id="shell"></div>')
 term=new Terminal({cols:100,rows:28,fontSize:14,cursorBlink:true,convertEol:true});term.open($('shell'));term.focus()
 const w=socket=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ssh/'+pin),t=term;w.binaryType='arraybuffer'
 w.onmessage=e=>t.write(new Uint8Array(e.data));t.onData(d=>{if(w.readyState===1)w.send(d)});w.onclose=e=>{if(dialog.open&&t===term)t.writeln('\r\n'+(e.reason||'Disconnected'))};return
 }
