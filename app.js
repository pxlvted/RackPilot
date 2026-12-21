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
 const result=await r.json();if(result.error)throw Error(result.error);return result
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
function metric(label,val,color){
 const v=Number.isFinite(val)?Math.round(val):null
 return `<div class="metric"><span>${label}</span><div class="bar"><div style="width:${v||0}%;background:${color}"></div></div><b>${v===null?'—':v+'%'}</b></div>`
}
function card(n,i){
 const s=state(n),run=s==='Running',g=n.gpus?.[0],color=run?'#b3f674':n.online?'#7dd3fc':'#697575'
 return `<article data-id="${n.pin}"><div class="row">${picker(n,i)}<span class="status ${s}">${s}</span></div>
 <div class="machine">${tower(color)}<div><h3>${esc(n.name)}</h3><div class="line">${esc(n.online?(g?(n.gpus.length>1?n.gpus.length+' × ':'')+g.name:'CPU only')+' · '+Math.round(n.total/gb)+' GB RAM':'Connection unavailable')}</div><div class="ip">${esc(n.host)}</div></div></div>
 ${metric('GPU',n.online?g?.busy:null,color)}${metric('CPU',n.online?n.cpu:null,'#82bafa')}${metric('RAM',n.online?n.used/n.total*100:null,'#b9a2ff')}
 <div class="job">${icon(run?'activity':'minus')}${esc(run?n.job.name:n.online?n.job?'Last exit · '+n.job.exit:'Ready for work':'Offline')}</div>
 <div class="row"><button data-action="${page==='Terminal'?'ssh':run?'logs':'start'}" ${!n.online?'disabled':''}>${icon(page==='Terminal'?'square-terminal':run?'scroll-text':'play')}${page==='Terminal'?'Open SSH':run?'View logs':'Run job'}</button><button title="Models" aria-label="Models" data-action="models">${icon('box')}</button><button title="SSH terminal" data-action="ssh" ${!n.online?'disabled':''}>${icon('square-terminal')}</button><button title="Server overview and storage" data-action="more">${icon('ellipsis')}</button></div></article>`
}
function render(record=false){ team();showChat()
 const all=demo?samples:real,on=all.filter(n=>n.online),jobs=on.filter(n=>n.job?.running),gpu=on.flatMap(n=>n.gpus||[]).filter(g=>Number.isFinite(g.busy))
 const avg=gpu.length?Math.round(gpu.reduce((a,g)=>a+g.busy,0)/gpu.length):null
 const values=[on.length,jobs.length,avg,Math.round(on.reduce((a,n)=>a+n.used,0)/gb)]
 if(record){historyData.push(values);historyData=historyData.slice(-24)}
 $('mode').textContent=demo?'Demo cluster · simulated':'Local cluster · '+(ready?'live':'connecting')
 $('toggle').textContent=demo?'Exit demo':'Try demo'
 $('title').textContent=page==='Cluster'?'Cluster overview':page
 $('stats').innerHTML=['Nodes online','Active jobs','GPU utilization','RAM in use'].map((label,i)=>{
 let points=historyData.map(row=>row[i]||0)
 const max=Math.max(...points,1)
 return `<div class="stat"><div class="row" style="justify-content:flex-start">${icon(['server','boxes','cpu','memory-stick'][i])}${label}</div><b>${values[i]??'—'}${[' / '+all.length,'',avg===null?'':'%',' GB'][i]}</b>${points.length>1?`<svg class="spark" viewBox="0 0 100 40" preserveAspectRatio="none"><polyline fill="none" stroke="currentColor" stroke-width="2" points="${points.map((p,j)=>j*100/(points.length-1)+','+(38-34*p/max)).join(' ')}"/></svg>`:''}</div>`
 }).join('')
 const list=all.filter(n=>(page!=='Workloads'||n.job)&&(page!=='Terminal'||n.online)&&[n.name,n.host].join(' ').toLowerCase().includes($('search').value.toLowerCase())&&($('filter').selectedIndex===0||state(n)===$('filter').value))
 $('section').textContent=(page==='Terminal'?'Choose an SSH target':page==='Workloads'?'Recent jobs':'Nodes')+' ('+list.length+')'
 $('grid').innerHTML=list.map(n=>card(n,all.indexOf(n))).join('')||`<div class="empty">${tower('#b3f674')}<h2>${!all.length?'Connect your first computer':page==='Workloads'?'No matching jobs':'No matching nodes'}</h2><p>${!all.length?'Start the agent on a spare computer, then paste its pairing key here.':'Check the filters or return to the cluster view.'}</p>${!all.length?'<button class="primary" data-action="pair">Add node</button>':''}</div>`
 icons()
}
async function refresh(){
 try{real=await api('list');if(!ready&&!real.length&&localStorage.mode!=='live')demo=true;ready=true;if(!demo||!historyData.length)render(true)}
 catch{$('mode').textContent='Controller unavailable'}
}
function switchMode(d){ selected.clear()
 demo=d;localStorage.mode=d?'demo':'live';historyData=[];$('search').value='';$('filter').selectedIndex=0
 if(d)historyData=Array.from({length:19},(_,i)=>[3+Math.floor(i/8),i<6?1:i<13?2:3,42+Math.sin(i*2)*10+i,76+i*3+Math.cos(i)*6])
 document.querySelector('nav button').click();render(true)
}
function modal(title,html,label,fn){
 $('modalTitle').textContent=title;$('body').innerHTML=html;$('error').textContent='';$('submit').hidden=!label;$('submit').textContent=label||'';$('submit').disabled=false
 $('form').onsubmit=async e=>{e.preventDefault();if(!fn)return;$('submit').disabled=true
 try{await fn();dialog.close();await refresh();render()}catch(err){$('error').textContent=err.message}finally{$('submit').disabled=false}}
 dialog.showModal();icons()
}
dialog.onclose=()=>{clearInterval(poll);socket?.close();term?.dispose();dialog.classList.remove('wide')}
$('close').onclick=()=>dialog.close()
$('add').onclick=()=>addNode()
$('toggle').onclick=()=>switchMode(!demo)
$('search').oninput=$('filter').onchange=()=>render()
document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>{document.querySelector('nav .active').classList.remove('active');b.classList.add('active');page=b.dataset.page;render()})
$('grid').onclick=e=>{
 const b=e.target.closest('button');if(!b)return
 const op=b.dataset.action;if(op==='pair')return $('add').click()
 const n=(demo?samples:real).find(x=>x.pin===b.closest('article').dataset.id),pin=n.pin
 if(op==='models')return showOverview(n,openLogs,'models')
 if(page==='Terminal'&&op!=='more'&&!b.dataset.logs||op==='ssh'){
 if(demo)return modal('SSH terminal','<p>SSH requires a connected computer. Exit demo and add a node to open a real shell.</p>')
 dialog.classList.add('wide');modal('SSH · '+n.name,'<div id="shell"></div>')
 term=new Terminal({cols:100,rows:28,fontSize:14,cursorBlink:true,convertEol:true});term.open($('shell'));term.focus()
 const w=socket=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ssh/'+pin),t=term;w.binaryType='arraybuffer'
 w.onmessage=e=>t.write(new Uint8Array(e.data));t.onData(d=>{if(w.readyState===1)w.send(d)});w.onclose=()=>{if(dialog.open&&t===term)t.writeln('\r\nDisconnected')};return
 }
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
 modal(n.job.name,'<pre id="log"></pre>',can('jobs')&&n.job.running&&!n.job.shared?'Stop job':null,async()=>{if(demo){n.job.running=false;n.job.exit='Stopped'}else await api('stop',{pin})})
 const el=$('log'),update=async()=>{try{el.textContent=demo?'Simulated job · '+n.job.name:(await api('logs',{pin})).log||'Waiting for output…'}catch(e){el.textContent=e.message}}
 update();poll=setInterval(update,2500);return
 }
 showOverview(n,openLogs)
}
window.addEventListener('DOMContentLoaded',()=>{icons();refresh().then(()=>{if(demo)switchMode(true)})})
async function tick(){await refresh();setTimeout(tick,6000)}setTimeout(tick,6000)






async function addNode(){
 modal('Add node',`
 <button type="button" id="sshSetup" class="primary">Install and link via SSH</button><p>Use a Linux server login or follow the manual steps below.</p>
 <div class="installBox">
  <b>1 · Install the Linux worker</b>
  <p>Ubuntu, Debian, Linux Mint or Alpine · x86-64 and ARM64</p>
  <button type="button" class="primary" id="copyInstall" disabled>${icon('copy')} Copy install command</button>
  <p id="installNote" role="status">Paste once in a terminal with sudo, doas or root access. The command includes the worker and never expires.</p>
  <textarea id="installCmd" aria-label="Linux install command" readonly hidden spellcheck="false"></textarea>
  <details><summary>What gets installed?</summary>
  <p>The installer downloads Node.js, Python, PyTorch and AI dependencies from public sources. Allow several GB. Ubuntu, Debian and Mint use systemd. Alpine uses Docker and OpenRC, with SSH and jobs inside the container. Install GPU drivers first.</p>
  <p>The manual command works offline from this dashboard and needs direct access to TCP 7822. Choose Install and link via SSH above to use only your SSH port.</p></details>
 </div>
 <b>2 · Connect the server</b>
 <p>Paste the printed key within 15 minutes. Only pair trusted computers. They may receive active training data or chat content.</p>
 <label>Pairing key<input id="key" type="password" autocomplete="off" required placeholder="Address:port/fingerprint/code"></label>`,
 'Connect node',async()=>{await api('pair',{key:$('key').value});switchMode(false)})
 $('sshSetup').onclick=sshSetup
 const copy=$('copyInstall'),note=$('installNote'),cmd=$('installCmd')
 try{
  const {command}=await api('install:linux')
  cmd.value=command
  cmd.onclick=()=>cmd.select()
  copy.disabled=false
  copy.onclick=async()=>{
   try{
    await navigator.clipboard.writeText(command)
    note.textContent='Copied. Paste the whole block once, then press Enter. The dashboard can be offline during setup.'
    copy.textContent='Copy again'
   }catch{
    cmd.hidden=false;cmd.focus();cmd.select()
    note.textContent='Copy the selected block with Ctrl+C or ⌘C, then paste it once on the server.'
   }
  }
 }catch(e){note.textContent='Could not prepare the installer. '+e.message}
}


function sshSetup(){
 const root=$('body')
 root.innerHTML='<p>Ubuntu, Debian, Mint or Alpine. Setup downloads several GB and enables a boot service. Use root, sudo with the same password, or passwordless doas. Management uses your SSH port. Setup adds a restricted key to this login for the local worker only. Keep public key login enabled.</p>'+
 '<label>IP address (IPv4 or IPv6)<input id="sshHost" required placeholder="192.168.1.42"></label>'+
 '<label>SSH port<input id="sshPort" required type="number" min="1" max="65535" value="22"></label>'+
 '<label>Username<input id="sshUser" required autocomplete="off"></label>'+
 '<label>Password<input id="sshPass" required type="password" autocomplete="off"></label>'+
 '<label><input id="sshReinstall" type="checkbox" style="display:inline;width:auto"> Reinstall and relink an existing worker</label>'+
 '<p>Only for servers you administer. This stops the worker and replaces its previous dashboard access. Existing files stay in place.</p>'+
 '<p id="sshProgress" role="status" style="overflow-wrap:anywhere">Credentials are used for this setup only.</p><section id="sshOutput" hidden><b>Installation log (UTC)</b><pre id="sshLog" tabindex="0" aria-label="Installation log"></pre></section>'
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
   const request=api('setup:start',{host,port,reinstall,username,password:pass.value,expected:fingerprint})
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
