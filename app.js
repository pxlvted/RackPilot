const $=id=>document.getElementById(id),dialog=document.querySelector('dialog'),icons=()=>lucide.createIcons()
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const icon=name=>'<i data-lucide="'+name+'"></i>',gb=2**30
let real=[],demo=false,page='Cluster',socket,term,poll,historyData=[],ready=false
const samples=['Atlas','Nova','Orion','Vega','Titan','Echo'].map((name,i)=>({
 name,pin:String(i),host:'192.168.1.'+(41+i),online:i!==5,platform:i===2?'Windows':'Linux',
 cpu:[64,42,9,78,5,0][i],total:64*gb,used:[46,32,8,49,5,0][i]*gb,
 gpus:[{name:['RTX 4090','RTX 3080 Ti','RTX 3060','RTX 3090','RTX 4070','GTX 1080 Ti'][i],busy:[96,83,2,91,0,0][i]}],
 job:[0,1,3].includes(i)?{running:true,name:['Llama 3 · Fine-tuning','Stable Diffusion · LoRA','','YOLO · Training'][i]}:null
}))
async function api(op,data={}){
 const r=await fetch('/api',{method:'POST',headers:{'Content-Type':'application/json','X-Rackpilot-User':account.name},body:JSON.stringify({op,...data})})
 if(r.status===401)location.reload()
 const result=await r.json().catch(()=>{throw Error('Invalid dashboard response (HTTP '+r.status+'). Check the dashboard address and refresh the page.')})
 if(result.error)throw Error(result.error);return result
}
const state=n=>!n.online?'Offline':n.job?.running?'Running':'Idle'
function tower(color){
 return `<svg viewBox="0 0 88 102" class="tower" aria-hidden="true"><path fill="#101516" d="M1 85l45 16 41-20-44-15z"/>
 <path fill="#505b60" d="M7 18L40 3l41 12-34 16z"/><path fill="#323b40" d="M7 18l40 13v66L7 83z"/><path fill="#222a2d" d="M47 31l34-16v66L47 97z"/>
 <path fill="#30393d" d="M19 17l22-10 28 8-22 11z"/>
 ${Array.from({length:6},(_,i)=>`<path stroke="#566267" d="M${25+i*4} ${17+i*1.2}l16-7"/>`).join('')}
 ${[0,1,2,3].map(i=>`<g transform="translate(0 ${i*15})"><path fill="#13191b" d="M10 23l34 11v12L10 35z"/><path stroke="${color}" stroke-width="2" d="M14 28l17 5.5"/><circle fill="${color}" cx="39" cy="37" r="1.6"/><path stroke="#465054" d="M50 43l28-13"/></g>`).join('')}
 <path stroke="${color}" stroke-width="2" d="M75 25v51" opacity=".7"/></svg>`
}
function metric(label,color){
 return `<div class="metric"><span>${label}</span><div class="bar"><div style="background:${color}"></div></div><b></b></div>`
}
function readings(el,n){
 const values=[n.gpus?.[0]?.busy,n.cpu,n.used/n.total*100]
 el.querySelectorAll('.metric').forEach((row,i)=>{
  const value=n.online&&Number.isFinite(values[i])?Math.round(values[i]):null
  row.hidden=value===null
  row.querySelector('b').textContent=value===null?'—':value+'%'
  row.querySelector('.bar div').style.width=Math.max(0,Math.min(100,value||0))+'%'
 })
}
function card(n,i){
 const badge=n.checking?'<span class="status Offline">Connecting</span>':n.delayed?`<span class="status delayed" title="Last report ${esc(new Date(n.lastSeen).toLocaleTimeString())} &middot; Retrying connection">${state(n)} &middot; Delayed</span>`:`<span class="status ${state(n)}">${state(n)}</span>`
 const s=state(n),run=s==='Running',g=n.gpus?.[0],color=run?'#58e1bc':n.online?'#7dd3fc':'#697575'
 if(page!=='Cluster'){
  const jobs=page==='Workloads',terminal=page==='Terminal'
  const action=jobs?'logs':terminal?'ssh':'models'
  return `<article class="compact" data-id="${esc(n.pin)}">
   ${icon(jobs?'activity':terminal?'square-terminal':'box')}
   <div><h3>${esc(jobs?n.job.name:n.name)}</h3><div class="line">${esc(jobs?n.name+' · '+(run?'Running':n.online?'Exit '+(n.job.exit??'unknown'):'Offline'):n.host+' · '+(g?.name||'CPU'))}</div></div>
   ${jobs&&n.online&&!run?'<span class="status '+(n.job.exit===0?'Idle':'delayed')+'">'+(n.job.exit===0?'Finished':'Check logs')+'</span>':badge}
   <button data-action="${action}" ${terminal||n.online?'':'disabled'}>${jobs?'View logs':terminal?(n.hostLogin||demo?'Open SSH':'Save login'):'Manage models'}</button>
   ${terminal&&n.hostLogin?'<button data-action="password" title="Change SSH password" aria-label="Change SSH password">'+icon('key-round')+'</button>':'<button data-action="more" aria-label="Node details" title="Node details">'+icon('ellipsis')+'</button>'}</article>`
 }
 return `<article data-id="${esc(n.pin)}"><div class="row">${picker(n,i)}${badge}</div>
 <div class="machine">${tower(color)}<div><h3>${esc(n.name)}</h3><div class="line">${esc(n.online?(g?(n.gpus.length>1?n.gpus.length+' × ':'')+g.name:'CPU only')+' · '+Math.round(n.total/gb)+' GB RAM':n.checking?'Waiting for first report':'Connection unavailable')}</div><div class="ip">${esc(n.host)}</div></div></div>
 <div class="meters">${metric('GPU','#55dac0')}${metric('CPU','#75afff')}${metric('RAM','#ba9bff')}</div>
 ${run?`<div class="job">${icon('activity')}${esc(n.job.name)}</div>`:''}
 <div class="row"><button data-action="${run?'logs':'start'}" ${!n.online?'disabled':''}>${icon(run?'scroll-text':'play')}${run?'View logs':'Run job'}</button><button title="Server overview and storage" data-action="more">${icon('server')}Details</button></div></article>`
}
function setLayout(list){
 $('grid').classList.toggle('list',list)
 $('views').firstElementChild.setAttribute('aria-pressed',String(!list))
 $('views').lastElementChild.setAttribute('aria-pressed',String(list))
}
setLayout(localStorage.nodeLayout==='list')
$('views').onclick=e=>{
 const button=e.target.closest('button')
 if(!button)return
 const list=button===$('views').lastElementChild
 setLayout(list)
 localStorage.nodeLayout=list?'list':'cards'
}
let listFailed=false,listRequest=0
function displayConnection(){
 const stale=listFailed&&!demo
 $('mode').textContent=demo?'Demo cluster · simulated':stale?'Controller unavailable':'Local cluster · '+(ready?'live':'connecting')
 $('mode').classList.toggle('stale',stale)
 $('connectionNotice').hidden=!stale
 $('connectionText').textContent=ready?'Showing the last known node status. Retrying automatically.':'Waiting for the controller. Retrying automatically.'
}
let includeFinished=false
$('finished').onclick=()=>{
 includeFinished=!includeFinished
 render()
}
function visibleNodes(all){
 const query=$('search').value.trim().toLowerCase()
 return all.filter(n=>(page!=='Workloads'||(n.job&&(n.job.running||n.job.exit!==0||includeFinished||!n.online)))&&(page!=='Terminal'||demo||n.tunnel)&&
  [n.name,n.host,...(n.gpus||[]).map(g=>g.name),page==='Workloads'?n.job.name:''].join(' ').toLowerCase().includes(query)&&
  (!$('filter').selectedIndex||state(n)===$('filter').value))
}
function render(record=false){ showChat()
 const all=demo?samples:real,on=all.filter(n=>n.online),jobs=on.filter(n=>n.job?.running),gpu=on.flatMap(n=>n.gpus||[]).filter(g=>Number.isFinite(g.busy))
 const avg=gpu.length?Math.round(gpu.reduce((a,g)=>a+g.busy,0)/gpu.length):null
 const values=[on.length,jobs.length,avg,Math.round(on.reduce((a,n)=>a+n.used,0)/gb)]
 if(record){historyData.push(values);historyData=historyData.slice(-24)}
 displayConnection()
 $('toggle').textContent=demo?'Exit demo':'Try demo'
 $('views').hidden=page!=='Cluster'||!all.length
 $('add').hidden=page!=='Cluster'||(!all.length&&ready)
 $('title').textContent=page==='Cluster'?'Cluster overview':page
 document.title='Rackpilot · '+page
 document.body.dataset.page=page
 document.body.classList.toggle('demo',demo)
 $('intro').textContent={
  Cluster:'',Workloads:'Monitor training and view the latest job on each node.',
  Models:'Manage model files and training briefs.',
  Terminal:'Open a host shell using the saved SSH login, even when the worker is offline.',
  Assistant:demo?'Exit demo to use the assistant.':'Tasks continue while you browse other dashboard tabs.',
  Chat:demo?'Chat requires live nodes. Exit demo to use your own cluster.':'Host a model and chat with it across your selected nodes.'
 }[page]
 $('stats').hidden=page!=='Cluster'||!all.length
 if(!$('stats').hidden)$('stats').innerHTML=['Nodes online','Active jobs','GPU utilization','RAM in use'].map((label,i)=>{
 let points=historyData.map(row=>row[i]||0)
 const max=Math.max(...points,1),low=Math.min(...points),range=max-low||1
 return `<div class="stat"><div class="row" style="justify-content:flex-start">${icon(['server','boxes','cpu','memory-stick'][i])}${label}</div><b>${values[i]??'—'}<em>${[' / '+all.length,'',avg===null?'':'%',' GB'][i]}</em></b>${points.length>1?`<svg class="spark" viewBox="0 0 100 40" preserveAspectRatio="none"><polyline fill="none" stroke="currentColor" stroke-linejoin="round" vector-effect="non-scaling-stroke" stroke-width="1.6" points="${points.map((p,j)=>j*100/(points.length-1)+','+(35-28*(p-low)/range)).join(' ')}"/></svg>`:''}</div>`
 }).join('')

 const query=$('search').value.trim().toLowerCase()
 const filtered=!!query||!!$('filter').selectedIndex
 $('resetFilters').hidden=!filtered
 $('filter').lastElementChild.hidden=page==='Terminal'
 $('search').setAttribute('aria-label',page==='Workloads'?'Search jobs and nodes':'Search nodes and GPUs')
 $('search').placeholder=page==='Workloads'?'Find job or node…':'Find node or GPU…'
 const finished=all.filter(n=>n.online&&n.job?.exit===0&&!n.job.running).length
 $('finished').hidden=page!=='Workloads'||!finished
 $('finished').textContent=(includeFinished?'Hide':'Show')+' finished ('+finished+')'
 $('finished').setAttribute('aria-pressed',String(includeFinished))
 const list=visibleNodes(all)
 team(list)
 $('section').innerHTML=(page==='Workloads'?'Node jobs':page==='Terminal'?'SSH hosts':'Nodes')+' <span>'+list.length+'</span>'
 const grid=$('grid')
 const assistant=page==='Assistant'
 $('aiPanel').hidden=!assistant
 grid.hidden=page==='Chat'||assistant||page==='Models'
 renderModelInventory(page==='Models'&&!demo&&can('models')?all:[])
 document.querySelector('main>.toolbar').hidden=grid.hidden||!all.length||(page==='Workloads'&&!filtered&&!all.some(n=>n.job))
 if(grid.hidden)return
 if(!list.length){
  icons()
  if(!ready&&!demo){
   grid.innerHTML='<div class="empty"><h2>'+(listFailed?'Node status unavailable':'Loading nodes…')+'</h2></div>'
   return
  }
  const pair=!all.length&&can('nodes')
  const title=!all.length?(pair?'Connect your first computer':'No nodes connected'):filtered?'No results':page==='Workloads'?'No active node jobs':'No SSH hosts'
  const hint=pair?'Link a Linux server over SSH.':!all.length?'Ask an administrator to add a node.':filtered?'Clear the filters to see all available results.':page==='Workloads'?finished&&!includeFinished?'Choose Show finished to review recent logs.':'Start a job from Cluster.':can('nodes')?'Use Add node to link a server over SSH.':'Ask an administrator to link a server over SSH.'
  grid.innerHTML=`<div class="empty">${tower('#b3f674')}<h2>${title}</h2><p>${hint}</p>${pair?'<button class="primary" data-action="pair">Add node</button>':''}</div>`
  return
 }
 // Keep unchanged controls mounted while readings update.
 const old=new Map([...grid.children].map(el=>[el.dataset.id,el]))
 list.forEach((n,i)=>{
  const html=card(n,all.indexOf(n))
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
   const box=el.querySelector('input')
   if(box)box.checked=selected.has(n.pin)
  }
  if(grid.children[i]!==el)grid.insertBefore(el,grid.children[i]||null)
 })
 old.forEach(el=>el.remove())
 icons()
}
async function refresh(){
 const request=++listRequest
 let nodes
 try{
  nodes=await api('list')
  if(!Array.isArray(nodes))throw Error('Invalid node list')
 }catch{
  if(request!==listRequest)return
  listFailed=true
  if(!ready&&!demo)render()
  else displayConnection()
  return
 }
 if(request!==listRequest)return
 listFailed=false
 real=nodes
 if(!ready&&!real.length&&localStorage.mode!=='live')demo=true
 ready=true
 if(!demo||!historyData.length)render(true)
}
$('retryConnection').onclick=async e=>{
 const button=e.currentTarget
 button.disabled=true
 try{await refresh()}finally{button.disabled=false}
}
function demoHistory(){return Array.from({length:16},(_,i)=>[3+Math.floor(i/7),1+Math.floor(i/6),45+Math.sin(i)*10+i,76+i*4])}
function switchMode(d){ selected.clear()
 includeFinished=false;demo=d;localStorage.mode=d?'demo':'live';historyData=[];$('search').value='';$('filter').selectedIndex=0
 if(d)historyData=demoHistory()
 filters.clear()
 if(page==='Chat'&&!d)visitChat()
 else if(page!=='Assistant'||d)navigate('Cluster',true)
 render(true)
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
  if(demo)render()
 }catch(err){
  if(version===modalVersion&&dialog.open)$('error').textContent=err.message
 }finally{if(version===modalVersion)$('submit').disabled=false}}
 dialog.showModal();icons()
}
dialog.onclose=()=>{clearInterval(poll);socket?.close();term?.dispose();dialog.classList.remove('wide')}
$('close').onclick=()=>dialog.close()
$('add').onclick=()=>addNode()
$('toggle').onclick=()=>switchMode(!demo)
$('search').oninput=$('filter').onchange=()=>render()

const tabs=[...document.querySelectorAll('nav button')]
const filters=new Map()
function navigate(name,push=false){
 const target=tabs.find(b=>b.dataset.page===name&&getComputedStyle(b).display!=='none')||tabs[0]
 const previous=page
 filters.set(page,[$('search').value,$('filter').selectedIndex])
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
 if(page==='Assistant'&&previous!==page)$('aiPanel').dispatchEvent(new Event('show'))
 if(page==='Chat'&&!demo&&previous!==page)visitChat()
 window.scrollTo(0,0)
}
tabs.forEach(b=>b.onclick=()=>navigate(b.dataset.page,true))
window.addEventListener('hashchange',()=>navigate(location.hash.slice(1)))
$('resetFilters').onclick=()=>{
 $('search').value='';$('filter').selectedIndex=0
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
 if(e.key==='/'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!e.target.matches('input,textarea,select')&&$('search').offsetWidth){
  e.preventDefault();$('search').focus();$('search').select()
 }
})
$('grid').onclick=e=>{
 const b=e.target.closest('button');if(!b)return
 const op=b.dataset.action;if(op==='pair')return $('add').click()
 const n=(demo?samples:real).find(x=>x.pin===b.closest('article').dataset.id)
 if(!n)return
 const pin=n.pin
 if(op==='models')return showOverview(n,openLogs,'models')
 if(op==='password')return saveHostLogin(n)
 if(op==='ssh')return openShell(n)
 if(op==='start'){modal('Run job · '+n.name,`<p>${demo?'Demo only. Commands are simulated.':'Runs as the agent user in its working directory. Use absolute paths for your training script and environment.'}</p><label>Preset <select id="preset"><option>Python training</option><option>PyTorch GPU check</option><option>Ollama server</option><option>Custom command</option></select></label><p></p><label>Job name<input id="name" required value="Model training"></label><label>Command<textarea required id="cmd">python -u train.py --epochs 10</textarea></label>`,'Start job',async()=>{
 const name=$('name').value,command=$('cmd').value
 if(demo)n.job={name,running:true};else await api('start',{pin,name,command})
 })
 $('preset').onchange=()=>{
 const i=$('preset').selectedIndex
 $('name').value=['Model training','PyTorch GPU check','Ollama','Custom job'][i]
 $('cmd').value=['python -u train.py --epochs 10',`python -u -c "import torch; print(torch.__version__); print(torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'CUDA unavailable')"`,'ollama serve',''][i]
 }
 return
 }
 if(op==='logs')return openLogs()
 function openLogs(){
 modal(n.job.name,'<div id="logConnection" role="status"></div><pre id="log"></pre>',can('jobs')&&n.job.running&&!n.job.shared?'Stop job':null,async()=>{if(demo){n.job.running=false;n.job.exit='Stopped'}else await api('stop',{pin})})
 let reading=false
 const connection=$('logConnection'),el=$('log'),update=async()=>{
 if(reading)return
 reading=true
 try{el.textContent=demo?'Simulated job · '+n.job.name:(await api('logs',{pin})).log||'Waiting for output…';connection.textContent=''}
 catch{connection.textContent='Logs unavailable. Retrying automatically...'}finally{reading=false}}
 update();poll=setInterval(update,2500);return
 }
 showOverview(n,openLogs)
}
window.addEventListener('DOMContentLoaded',()=>{icons();refresh().then(()=>{if(demo)historyData=demoHistory();navigate(location.hash.slice(1))})})
async function tick(){await refresh();setTimeout(tick,6000)}setTimeout(tick,6000)






function addNode(){
 modal('Install and link via SSH','','Install and link')
 sshSetup()
}
function sshSetup(){
 const root=$('body')
 root.innerHTML='<p>Ubuntu, Debian, Mint or Alpine. Workers run natively at boot. Alpine needs separately installed Python AI packages. Other distributions download several GB. Use root, sudo with the same password, or passwordless doas. Management uses your SSH port. Setup adds a restricted key to this login for the local worker only. Keep public key login enabled.</p>'+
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
   done.type='button';done.className='primary';done.textContent='View cluster'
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
   if(!confirm('Verify the SSH fingerprint for '+(host.includes(':')?'['+host+']':host)+':'+port+' against the server before sending credentials.\n\n'+fingerprint+'\n\n'+(reinstall?'Reinstall this server and replace its dashboard pairing? Running jobs and terminal sessions may stop. The previous dashboard will lose access.':'Install and link this trusted server using a restricted SSH key? It may receive active AI workloads.'))){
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
