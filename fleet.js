// Browser-only host selection. No commands are ever sent to a selection.
const chosen=new Set()
const pref='fleet.'+account.name+'.'
const groupKey=()=>pref+(demo?'demo':'live')+'.groups'
let savedGroups=[],visiblePins=[]
function resetFleet(){
 chosen.clear()
 $('fresh').textContent=''
 try{
  const data=JSON.parse(localStorage.getItem(groupKey()))
  savedGroups=Array.isArray(data)?data.filter(g=>typeof g?.name==='string'&&Array.isArray(g.pins)):[]
 }catch{savedGroups=[]}
 groupMenu('')
}
function groupMenu(value){
 $('group').replaceChildren(new Option('All servers',''),...savedGroups.map((g,i)=>new Option(g.name,String(i))))
 $('group').value=value
}
function inGroup(n){
 const group=savedGroups[$('group').value]
 return page!=='Cluster'||!group||group.pins.includes(n.pin)
}
function clearQuery(){
 offset=0;$('search').value='';$('filter').selectedIndex=0
}
$('group').onchange=()=>{clearQuery();render()}
$('saveGroup').onclick=()=>groupEditor()
$('editGroup').onclick=()=>groupEditor(Number($('group').value))
function groupEditor(index){
 const existing=savedGroups[index],members=new Set(existing?.pins||chosen)
 const servers=demo?samples:real
 modal(existing?'Edit server group':'Save server group',`
  <label>Group name<input id="groupName" required maxlength="48" autocomplete="off" placeholder="e.g. Web servers"></label>
  <p>Groups filter the server list and are saved in this browser. The charts still show the full fleet unless you select one server.</p>
  <input id="memberSearch" type="search" aria-label="Filter servers" placeholder="Filter servers">
  <div id="members"></div>
  <div class="row"><span id="memberCount"></span>${existing?'<button type="button" id="deleteGroup">Delete group</button>':''}</div>`,
  'Save group',async()=>{
   const name=$('groupName').value.trim()
   if(!name||!members.size)throw Error('Name this group and select at least one server.')
   if(savedGroups.some((g,i)=>i!==index&&g.name.toLowerCase()===name.toLowerCase()))throw Error('This name is already in use.')
   const next=savedGroups.slice(),position=index??next.length
   next[position]={name,pins:[...members]}
   commit(next,String(position))
  })
 function commit(next,value){
  localStorage.setItem(groupKey(),JSON.stringify(next))
  savedGroups=next;groupMenu(value);chosen.clear();clearQuery();render()
 }
 $('groupName').value=existing?.name||''
 const count=()=>$('memberCount').textContent=members.size+' selected'
 function build(){
  const q=$('memberSearch').value.toLowerCase().trim()
  $('members').innerHTML=servers.filter(n=>(n.name+' '+n.host).toLowerCase().includes(q)).map(n=>
    `<label><input type="checkbox" value="${esc(n.pin)}" ${members.has(n.pin)?'checked':''}><b>${esc(n.name)}</b><span>${esc(n.host)}</span></label>`).join('')||'<p>No matches</p>'
  count()
 }
 $('memberSearch').oninput=build
 $('members').onchange=e=>{
  if(e.target.checked)members.add(e.target.value)
  else members.delete(e.target.value)
  count()
 }
 if(existing)$('deleteGroup').onclick=()=>{
  if(!confirm('Delete this saved group? Its servers will stay connected.'))return
  commit(savedGroups.filter((_,i)=>i!==index),'');dialog.close()
 }
 build()
 $('groupName').focus()
}
function updateSelection(rows){
 visiblePins=rows.map(n=>n.pin)
 const checked=visiblePins.filter(pin=>chosen.has(pin)).length
 $('selectPage').indeterminate=checked>0&&checked<rows.length
 $('selectPage').checked=checked>0&&checked===rows.length
 $('selection').hidden=!chosen.size||page!=='Cluster'
 $('selection').firstElementChild.textContent=chosen.size+' selected'
 $('compare').disabled=chosen.size<2||chosen.size>4
 $('compare').title='Select 2 to 4 servers'
 $('compare').textContent=$('compare').disabled?'Compare (2-4)':'Compare'
}
$('grid').addEventListener('change',e=>{
 if(!e.target.matches('.pickHost'))return
 const pin=e.target.closest('article').dataset.id
 if(e.target.checked)chosen.add(pin)
 else chosen.delete(pin)
 updateSelection(visiblePins.map(pin=>({pin})))
})
$('selectPage').onchange=e=>{
 for(const pin of visiblePins)e.target.checked?chosen.add(pin):chosen.delete(pin)
 render()
}
$('clearSelection').onclick=()=>{chosen.clear();render()}
$('compare').onclick=()=>{
 if(chosen.size<2||chosen.size>4)return
 const pins=[...chosen]
 dialog.classList.add('wide')
 modal('Compare servers','<p>Latest readings and observed peaks in this tab, up to 10 minutes.</p><div id="comparison"></div>')
 $('comparison').pins=pins
 compareReadings()
}
function compareReadings(){
 const box=$('comparison')
 if(!box||!dialog.open)return
 const hosts=box.pins.map(pin=>(demo?samples:real).find(n=>n.pin===pin))
 const row=(name,fn)=>'<tr><th scope="row">'+name+'</th>'+hosts.map(n=>'<td>'+(n?fn(n):'--')+'</td>').join('')+'</tr>'
 const metrics=seriesNames.map((label,i)=>row(label,n=>{
  const v=usage(n)[i]
  const data=points.map(p=>p.rows.get(n.pin)?.[i]).filter(Number.isFinite)
  const peak=data.length?Math.max(...data):null
  return `<b class="${v>=limits[i]?'risk':''}">${v===null?'--':v+'%'}</b><div class="bar"><div style="width:${v||0}%;background:${colors[i]}"></div></div><small>${peak===null?'No data':'Peak '+peak+'%'}</small>`
 })).join('')
 box.innerHTML='<table><thead><tr><th>Server</th>'+hosts.map(n=>'<th scope="col">'+esc(n?.name||'Unavailable')+'</th>').join('')+'</tr></thead><tbody>'+
 row('Host',n=>esc(n.host))+row('State',n=>esc(problem(n)|| (n.checking?'Connecting':state(n))))+
 row('OS',n=>esc(n.platform||'--'))+row('Memory free',n=>n.online&&!n.delayed&&Number.isFinite(n.total-n.used)?((n.total-n.used)/gb).toFixed(1)+' GiB':'--')+
 metrics+row('Current job',n=>n.online&&n.job?.running?esc(n.job.name):'--')+'</tbody></table>'
}
function setDensity(dense){
 document.body.classList.toggle('dense',dense)
 $('density').setAttribute('aria-pressed',String(dense))
}
setDensity(localStorage.getItem(pref+'dense')==='true')
$('density').onclick=()=>{
 const dense=!document.body.classList.contains('dense')
 setDensity(dense)
 localStorage.setItem(pref+'dense',String(dense))
}
const interval=localStorage.getItem(pref+'interval')
if(['6','15','30','60'].includes(interval))$('period').value=interval
$('period').onchange=()=>{
 localStorage.setItem(pref+'interval',$('period').value)
 tick()
}
function health(all){
 const online=all.filter(n=>matchesFilter(n,'Online'))
 const offline=all.filter(n=>matchesFilter(n,'Offline')).length
 const waiting=all.length-online.length-offline
 const high=online.filter(problem).length
 const parts=[['Healthy',online.length-high,'#65e2bb'],['Warning',high,'#ffbd68'],['Offline',offline,'#ff8179'],['Waiting',waiting,'#9ab8c3']]
 let cursor=0
 const arcs=parts.map(([,size,color])=>{
  if(!size)return ''
  const width=100*size/all.length,gap=width===100?0:Math.min(1.25,width*.15)
  const segment=`<circle r="45" cx="54" cy="54" pathLength="100" stroke="${color}" stroke-dasharray="${width-gap} 100" stroke-dashoffset="${-cursor}" />`
  cursor+=width
  return segment
 }).join('')
 const html=`<div class="panelHead"><h2>Fleet health</h2>${icon('activity')}</div>
  <div class="healthBody"><div class="ring"><svg viewBox="0 0 108 108" aria-hidden="true">${arcs}</svg>
   <b>${online.length}<em> / ${all.length}</em></b><small>Online</small></div>
   <div class="keys">${parts.map(([label,size,color])=>!size&&label==='Waiting'?'':`<button data-state="${label}"><i style="background:${color}"></i>${label}<b>${size}</b></button>`).join('')}</div></div>`
 if($('stats').source!==html){$('stats').innerHTML=html;$('stats').source=html}
}
$('stats').onclick=e=>{
 const filter=e.target.closest('button')?.dataset.state
 if(!filter)return
 clearQuery();$('group').value='';$('filter').value=filter;render()
 $('section').scrollIntoView({block:'nearest'})
}
$('seeEvents').onclick=()=>navigate('Events',true)
function drawFleet(all,record){
 const active=page==='Cluster'&&all.length>0
 $('desk').hidden=page==='Events'||page==='Assistant'
 $('tools').hidden=$('insights').hidden=!active
 $('editGroup').hidden=!$('group').value
 if(record){
  $('fresh').textContent='Updated '+new Date().toLocaleTimeString()
  const ids=new Set(all.map(n=>n.pin))
  for(const pin of chosen)if(!ids.has(pin))chosen.delete(pin)
  compareReadings()
 }
 if(!active)return
 health(all)
 const latest=events.slice(0,3).map(e=>`<div class="${e.tone}"><b>${esc(e.name)}</b><time>${esc(new Date(e.time).toLocaleTimeString())}</time><span>${esc(e.message)}</span></div>`).join('')||'<p>No changes observed yet.</p>'
 if($('latest').source!==latest){$('latest').innerHTML=latest;$('latest').source=latest}
}
resetFleet()

// Inline rack illustration for a new installation.
function rackDrawing(){
 const cabinet=(x,y,units,accent)=>{
  const h=units*17+14
  return `<g transform="translate(${x} ${y})">
    <path fill="#113438" d="M0 0l70 34v${h}L0 ${h}z"/>
    <path fill="#255153" d="M70 34l78-38v${h}l-78 38z"/>
    <path fill="#427374" d="M0 0l78-38 70 34-78 38z"/>
    <path fill="#326263" d="M11 0l67-32 58 28-66 32z"/>
    <path stroke="${accent}" stroke-width="2" d="M0 0l70 34 78-38" fill="none"/>
    <g transform="matrix(1 .485 0 1 0 0)">
    ${Array.from({length:units},(_,i)=>`<g transform="translate(5 ${i*17+8})">
     <rect width="60" height="14" rx="2" fill="#081f26"/><path d="M5 5h27m-27 4h19" stroke="#4e7777" stroke-width="1.5"/>
     <circle cx="48" cy="7" r="1.8" fill="#426462"/><circle cx="55" cy="7" r="2" fill="${i%3?accent:'#68d4ba'}"/>
    </g>`).join('')}
    </g><path d="M79 36v${h-12}M141 6v${h-12}" stroke="#3a6364" stroke-width="3"/>
   </g>`
 }
 return `<svg viewBox="0 0 520 350" class="racks" aria-hidden="true">
 <defs><pattern id="tile" width="68" height="34" patternUnits="userSpaceOnUse"><path d="M0 17L34 0l34 17-34 17z" fill="none" stroke="#d2e5e0"/></pattern></defs>
 <path fill="url(#tile)" d="M0 0h520v350H0z"/>
 <path stroke="#67a496" d="M12 210l205 104 221-110M262 294l79 40 156-78M14 83l89 44" fill="none" stroke-width="3"/>
 <path fill="#f18351" d="M2 210l10-5 10 5-10 5zm485 46l10-5 10 5-10 5z"/>
 ${cabinet(186,54,8,'#60deb3')}${cabinet(299,125,6,'#ff905e')}${cabinet(74,133,5,'#6bd8cd')}${cabinet(187,199,4,'#ff986b')}
 </svg>`
}
function onboarding(grid,pair){
 if(grid.querySelector('.welcome'))return
 grid.innerHTML=`<section class="welcome">
 <div><small>GETTING STARTED</small>
 <h2>${pair?'Connect your first server':'No servers connected'}</h2>
 <p>${pair?'Link a Linux host over SSH to monitor resources, run jobs and open a terminal.':'Ask an administrator to link a host, or try the demo fleet.'}</p>
 <div class="row">${pair?'<button class="primary" data-action="pair">'+icon('plus')+'Add server</button>':''}<button data-action="demo">Explore demo ${icon('arrow-up-right')}</button></div></div>
 ${rackDrawing()}</section>`
}
