// The volume editor stays mounted while live hardware readings refresh.
function showOverview(n,onLogs,initial='overview'){
 const preview=demo
 const tabs={overview:'Overview',hardware:'Hardware',network:'Network',storage:'Storage',models:'Models'}
 let selected=Object.hasOwn(tabs,initial)?initial:'overview',busy=false,editing=false,info
 const valid=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0
 const quantity=(v,unit)=>valid(v)?Number(v.toFixed(1))+' '+unit:null
 function size(v){
  if(!valid(v))return null
  const i=Math.min(5,Math.max(0,Math.floor(Math.log2(v||1)/10)))
  return quantity(v/1024**i,['B','KiB','MiB','GiB','TiB','PiB'][i])
 }
 const duration=t=>valid(t)?Math.floor(t/86400)+'d '+Math.floor(t/3600%24)+'h '+Math.floor(t/60%60)+'m':null
 const value=v=>esc(v==null||v===''?'—':v)
 const panel=(title,rows,extra='')=>`<section class="ov-box"><h3>${value(title)}</h3><dl>${rows.map(([k,v])=>'<div><dt>'+esc(k)+'</dt><dd>'+value(v)+'</dd></div>').join('')}</dl>${extra}</section>`
 const gauge=(label,pct,detail,color)=>`<section class="ov-meter"><span>${esc(label)}</span><b>${valid(pct)?Math.round(pct)+'%':'—'}</b><div class="bar"><div style="background:${color};width:${valid(pct)?Math.min(100,pct):0}%"></div></div><div>${value(detail)}</div></section>`
 const ratio=(a,b)=>valid(a)&&valid(b)&&b>0?a/b*100:null
 const row=(name,v)=>[name,v]
 const empty=text=>'<p class="ov-empty">'+esc(text)+'</p>'
 dialog.classList.add('wide')
 modal(n.name,`<div class="ov-root">
  <div class="ov-meta"><span>${esc(n.host)}${n.port?' · TCP '+esc(n.port):''}</span><span id="ovTime" role="status"></span>${!preview&&can('nodes')?'<button type="button" id="ovRename">Rename server</button>':''}<button type="button" id="ovRefresh">Refresh</button></div>
  <div class="ov-tabs">${Object.entries(tabs).map(([id,name])=>'<button type="button" data-panel="'+id+'">'+name+'</button>').join('')}</div>
  <p id="ovNotice" role="status" hidden></p>
  ${Object.keys(tabs).map(id=>'<div id="ov-'+id+'" class="ov-content" hidden></div>').join('')}
  <div class="ov-actions">${n.job&&n.online&&onLogs?'<button type="button" id="ovLogs">Job logs</button>':''}
   ${preview?'':'<button type="button" id="ovRemove">Remove node</button>'}
  </div></div>`,null)
 const root=$('body').querySelector('.ov-root')
 const active=()=>dialog.open&&root.isConnected
 const refreshButton=$('ovRefresh')
 const notice=$('ovNotice')
 const displayTime=$('ovTime')
 const storage=$('ov-storage')
 const currentNode=()=>preview?n:real.find(x=>x.pin===n.pin)||n
 function display(data){
  const live=currentNode()
  const s=data.system||{},c=data.cpu||{},m=data.memory||{},cards=data.gpus||[]
  const attached=data.drives||[]
  const GPU=cards.filter(g=>valid(g.busy))
  const avg=GPU.length?GPU.reduce((t,g)=>t+g.busy,0)/GPU.length:null
  const text=live.job?.running?live.job.name:live.online?'Idle':'Offline'
  const meters=gauge('CPU',c.load,valid(c.cores)?c.cores+' logical CPUs':c.brand,'#82bafa')+
   gauge('Memory',ratio(m.used,m.total),valid(m.used)&&valid(m.total)?size(m.used)+' / '+size(m.total):null,'#b9a2ff')+
   gauge('GPU',avg,cards.length===1?cards[0].name:cards.length?cards.length+' devices':'No GPU reported','var(--green)')
  const overview=panel('System',[
   ['Hostname',s.hostname||n.hostname||n.name],['Operating system',[s.distro||s.platform||n.platform,s.release].filter(Boolean).join(' ')],
   ['Kernel',s.kernel],['Architecture',s.arch],['Uptime',duration(s.uptime)],['Node.js',s.node]
  ])+panel('Compute',[
   ['Machine',[s.manufacturer,s.model].filter(Boolean).join(' ')],['Processor',c.brand],['CPU temperature',quantity(c.temperature,'°C')],
   ['Available RAM',size(m.available)],['Mounted volumes',data.drives?attached.length:null],['Workload',text]
  ])
  const drives=attached.map(d=>gauge(d.path,ratio(d.used,d.total),[d.fs,size(d.free)&&size(d.free)+' free',d.writable?'Writable':'Read only'].filter(Boolean).join(' · '),'#84d7ce')).join('')
  $('ov-overview').innerHTML='<div class="ov-meters">'+meters+'</div><div class="ov-layout">'+overview+'</div>'+(drives?'<h3>Mounted volumes</h3><div class="ov-volumes">'+drives+'</div>':'')
  const cores=(c.loads||[]).map((v,i)=>'<span title="CPU '+i+' · '+(valid(v)?Math.round(v)+'%':'—')+'" style="--load:'+(valid(v)?Math.min(v,100):0)+'%"></span>').join('')
  const hardware=panel('Processor',[
   ['Model',c.brand],['Manufacturer',c.manufacturer],['Sockets',c.processors],['Physical cores',c.physicalCores],
   ['Logical CPUs',c.cores],['Clock',quantity(c.speed,'GHz')],['Temperature',quantity(c.temperature,'°C')]
  ],cores?'<small>Per-core load</small><div class="ov-cores">'+cores+'</div>':'')+
  panel('Memory',[
   ['Installed',size(m.total)],['Used',size(m.used)],['Available',size(m.available)],['Free',size(m.free)],
   ['Swap used',size(m.swapUsed)],['Swap total',size(m.swapTotal)],
   ...(m.modules||[]).map((v,i)=>row('Module '+(i+1),[size(v.size),v.type,quantity(v.clockSpeed,'MHz'),v.manufacturer].filter(Boolean).join(' · ')))
  ])+cards.map((v,i)=>panel('GPU '+i,[
   ['Model',v.name],['Vendor',v.vendor],['Driver',v.driverVersion],['Utilization',quantity(v.busy,'%')],['Temperature',quantity(v.temp,'°C')],
   ['VRAM total',size(v.total)],['VRAM used',size(v.used)],['VRAM free',valid(v.total)&&valid(v.used)?size(v.total-v.used):null]
  ])).join('')+(data.disks||[]).map((v,i)=>panel('Disk '+(i+1),[
   ['Device',v.device],['Model',v.name],['Vendor',v.vendor],['Media',v.type],['Interface',v.interfaceType],
   ['Capacity',size(v.size)],['Temperature',quantity(v.temperature,'°C')]
  ])).join('')
  $('ov-hardware').innerHTML='<div class="ov-layout">'+hardware+'</div>'
  const network=(data.network||[]).map(v=>panel(v.iface,[
   ['Link',v.operstate],['Type',v.type],['Speed',quantity(v.speed,'Mbps')],['IPv4',v.ip4],['IPv6',v.ip6],['MAC',v.mac],
   ['Received',size(v.rx)],['Sent',size(v.tx)]
  ])).join('')
  const link=live.bandwidth
  const speed=v=>valid(v)?quantity(v*8/1e6,'Mbps'):null
  const traffic=link?panel(live.delayed?'Transfer limits (last report)':'Automatic transfer limits',[
   ['Receive traffic',speed(link.rx)],['Send traffic',speed(link.tx)],['Bulk transfer limit',speed(link.limit)],['SSH handshake',quantity(link.handshake,'ms')]
  ]):''
  $('ov-network').innerHTML=traffic||network?'<div class="ov-layout">'+traffic+network+'</div>':empty('No network interfaces reported.')
 }
 function fallback(){
  const v=currentNode()
  return {system:{uptime:v.uptime},cpu:{cores:v.cores,load:v.cpu},memory:{total:v.total,used:v.used},
   gpus:(v.gpus||[]).map(g=>({...g,total:valid(g.total)?g.total*1048576:null,used:valid(g.used)?g.used*1048576:null}))}
 }
 function showTab(){
  for(const b of root.querySelectorAll('[data-panel]')){
   const visible=selected===b.dataset.panel
   b.setAttribute('aria-pressed',String(visible))
   $('ov-'+b.dataset.panel).hidden=!visible
  }
  if(selected==='models'&&!$('ov-models').childElementCount){
   if(preview||!n.online)$('ov-models').innerHTML=empty('Connect a real worker to manage its models.')
   else renderModels($('ov-models'),n)
  }
  if(selected==='storage'&&!editing&&info&&typeof renderStorage==='function'){
   storage.replaceChildren()
   renderStorage(storage,n,info)
   editing=true
  }
 }
 async function update(){
  if(busy||!active())return
  busy=true;refreshButton.disabled=true
  try{
   const data=await api('inventory',{pin:n.pin})
   if(!active())return
   if(!Array.isArray(data.drives))throw Error('Update the worker to enable hardware inventory and storage settings.')
   info=data
   display(info)
   displayTime.textContent='Updated '+new Date().toLocaleTimeString()
   notice.hidden=true
   showTab()
  }catch(e){
   if(!active())return
   notice.hidden=false
   notice.textContent=(info?'Showing previous readings. ':'Inventory unavailable. ')+e.message
   if(!info)storage.innerHTML=empty('Storage settings require a connected, updated worker.')
  }finally{busy=false;refreshButton.disabled=false}
 }
 for(const b of root.querySelectorAll('[data-panel]'))b.onclick=()=>{selected=b.dataset.panel;showTab()}
 if($('ovLogs'))$('ovLogs').onclick=()=>{dialog.close();setTimeout(onLogs,20)}
 if($('ovRename'))$('ovRename').onclick=()=>{
  clearInterval(poll)
  const node=currentNode()
  dialog.classList.remove('wide')
  modal('Rename server','<label>Server name<input id="serverName" maxlength="64" autocomplete="off"></label><p>Leave blank to use the hostname. This only changes the name in Rackpilot.</p>','Save name',async()=>{
   await api('nodes:rename',{pin:node.pin,name:$('serverName').value})
   inventoryExpiry=0
  })
  const input=$('serverName')
  input.value=node.name
  input.placeholder=node.hostname||node.name
  input.select()
 }
 if($('ovRemove'))$('ovRemove').onclick=()=>{
  if(!confirm('Remove '+n.name+' from this dashboard? The agent and jobs may keep running. Restart the agent with --reset to revoke pairing.'))return
  $('ovRemove').disabled=true
  api('remove',{pin:n.pin}).then(()=>{if(active())dialog.close();return refresh()}).catch(e=>{
   if(active()){$('error').textContent=e.message;$('ovRemove').disabled=false}
  })
 }
 display(fallback())
 displayTime.textContent=preview?'Simulated readings':n.online?'Loading inventory…':'Offline'
 storage.innerHTML=empty(preview?'Storage changes require a real worker.':'Reading mounted volumes…')
 refreshButton.hidden=preview
 refreshButton.onclick=()=>{
  if(selected==='models')return $('ov-models').querySelector('[data-reload]')?.click()
  if(selected==='storage'&&editing){
   if(!confirm('Reload storage settings and discard unsaved edits?'))return
   editing=false
   storage.innerHTML=empty('Reading mounted volumes…')
  }
  update()
 }
 if(preview||!n.online){
  notice.hidden=false
  notice.textContent=preview?'Demo node. Only simulated readings are shown.':'Node offline. Refresh after reconnecting.'
 }
 showTab()
 if(!preview){
  if(n.online)update()
  poll=setInterval(()=>{if(active()&&selected!=='storage'&&!document.hidden)update()},15000)
 }
}
