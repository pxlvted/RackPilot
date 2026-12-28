// Keep private server metadata out of persistent UI preferences.
const starKey=()=> 'rack.stars.'+(demo?'demo.':'live.')+account.name
const favorites=new Map()
function stars(){
 const key=starKey()
 if(!favorites.has(key)){
  let pins=[]
  try{pins=JSON.parse(localStorage.getItem(key))}catch{}
  favorites.set(key,new Set(Array.isArray(pins)?pins:[]))
 }
 return favorites.get(key)
}
function starred(pin){return stars().has(pin)}
function toggleStar(pin){
 const pins=stars()
 if(pins.has(pin))pins.delete(pin)
 else pins.add(pin)
 localStorage.setItem(starKey(),JSON.stringify([...pins]))
 render()
}
let offset=0
const batchSize=36
function paginate(rows){
 offset=Math.max(0,Math.min(offset,Math.floor((rows.length-1)/batchSize)*batchSize))
 $('columns').hidden=page!=='Cluster'||!$('grid').classList.contains('list')||!rows.length
 $('pager').hidden=rows.length<=batchSize
 $('pager').firstElementChild.textContent=(offset+1)+' - '+Math.min(rows.length,offset+batchSize)+' of '+rows.length
 $('backPage').disabled=!offset
 $('nextPage').disabled=offset+batchSize>=rows.length
 return rows.slice(offset,offset+batchSize)
}
function changePage(direction){
 offset+=direction*batchSize
 render()
 document.querySelector('main>.toolbar').scrollIntoView({block:'start'})
}
$('backPage').onclick=()=>changePage(-1)
$('nextPage').onclick=()=>changePage(1)
$('userMenu').querySelector('summary span').textContent=account.name
const shortcuts=[...document.querySelectorAll('#shortcuts button')]
for(const b of shortcuts)b.onclick=()=>{
 const clear=page==='Cluster'&&$('filter').value===b.dataset.filter
 if(page!=='Cluster')navigate('Cluster',true)
 $('search').value=''
 if(clear)$('filter').selectedIndex=0
 else $('filter').value=b.dataset.filter
 offset=0
 render()
 document.querySelector('main>.toolbar').scrollIntoView({block:'nearest'})
}
function updateWorkspace(all,count){
 $('crumb').textContent=page==='Cluster'?'Overview':page==='Workloads'?'Jobs':page
 $('jobCount').textContent=count||''
 $('shortcuts').hidden=!all.length
 $('snapshot').hidden=!all.length
 const counts=[all.filter(n=>starred(n.pin)).length,all.filter(problem).length,all.filter(n=>!n.online&&!n.checking).length]
 shortcuts.forEach((b,i)=>{
  b.lastElementChild.textContent=counts[i]
  b.setAttribute('aria-pressed',String(page==='Cluster'&&$('filter').value===b.dataset.filter))
 })
}
function quickSearch(){
 if(dialog.open)return
 const entries=tabs.filter(b=>getComputedStyle(b).display!=='none').map(b=>({
  label:({Cluster:'Overview',Workloads:'Jobs',Terminal:'Terminal',Events:'Events'})[b.dataset.page],
  hint:'Go to page',run:()=>navigate(b.dataset.page,true)
 }))
 for(const n of demo?samples:real){
  entries.push({label:n.name,hint:n.host,run:()=>{
   const current=(demo?samples:real).find(x=>x.pin===n.pin)
   if(current)showOverview(current,()=>showJobs(current))
  }})
  if(can('hostssh')&&(demo||n.tunnel))entries.push({label:'SSH / '+n.name,hint:n.host,run:()=>{
   const current=(demo?samples:real).find(x=>x.pin===n.pin)
   if(current)openShell(current)
  }})
 }
 modal('Quick search','<input type="search" aria-label="Find a server or page" placeholder="Server, address, SSH or page" id="find"><div id="matches"></div>')
 const field=$('find'),box=$('matches')
 let found=[],index=0
 function activate(i){
  if(!found[i])return
  dialog.addEventListener('close',found[i].run,{once:true})
  dialog.close()
 }
 function highlight(){
  Array.from(box.children).forEach((el,i)=>el.classList.toggle('current',index===i))
  box.children[index]?.scrollIntoView({block:'nearest'})
 }
 field.oninput=()=>{
  const terms=field.value.trim().toLowerCase().split(/\s+/)
  found=entries.filter(x=>terms.every(t=>(x.label+' '+x.hint).toLowerCase().includes(t))).slice(0,30)
  box.innerHTML=found.map((item,i)=>'<button type="button" data-pos="'+i+'"><b>'+esc(item.label)+'</b><span>'+esc(item.hint)+'</span></button>').join('')||'<p>No matches</p>'
  index=0;highlight()
 }
 field.onkeydown=e=>{
  if(e.key==='Enter'){e.preventDefault();activate(index)}
  if(found.length&&['ArrowDown','ArrowUp'].includes(e.key)){
   e.preventDefault()
   index=(index+(e.key==='ArrowDown'?1:-1)+found.length)%found.length
   highlight()
  }
 }
 box.onclick=e=>activate(Number(e.target.closest('button')?.dataset.pos))
 field.oninput();field.focus()
}
function showJobs(n){
 navigate('Workloads',true)
 $('filter').selectedIndex=0;$('search').value=n.name
 includeFinished=true;render()
}
$('jump').onclick=quickSearch
document.addEventListener('keydown',e=>{
 if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!dialog.open){e.preventDefault();quickSearch()}
})

// A sample can miss a short job or outage. Report observations, never infer downtime.
let previousReports=new Map(),events=[]
function resetEvents(){
 previousReports.clear();events=[]
 $('eventQuery').value='';$('eventType').selectedIndex=0
}
function observeFleet(all){
 const now=Date.now(),current=new Map(),changes=[]
 for(const n of all){
  const before=previousReports.get(n.pin)
  const add=(type,message,tone='')=>changes.push({time:now,name:n.name,type,message,tone})
  if(n.checking){if(before)current.set(n.pin,before);continue}
  const health=!n.online?'Offline':n.delayed?'Delayed':'Online'
  const report={...before,health}
  current.set(n.pin,report)
  if(before?.health!==health&&(before||health!=='Online')){
   add('Availability',health==='Online'?'Connection restored':health==='Offline'?'Server offline':'Report delayed',health==='Online'?'good':'warn')
  }
  if(health!=='Online')continue
  report.alerts=[...(before?.alerts||[])]
  usage(n).forEach((value,i)=>{
   if(value===null)return
   const high=value>=limits[i]
   if(high!==report.alerts[i]&&(high||report.alerts[i])){
    add('Resources',seriesNames[i]+(high?' high at ':' back below threshold at ')+value+'%',high?'warn':'good')
   }
   report.alerts[i]=high
  })
  const job=n.job
  report.running=!!job?.running
  report.start=job?.start
  report.exit=job?.exit
  if(!before||!job)continue
  if(report.running&&(!before.running||before.start!==report.start))add('Jobs','Job started')
  if(!report.running&&report.exit!=null&&(before.running||before.start!==report.start||report.exit!==before.exit)){
   add('Jobs','Job ended / '+report.exit,report.exit===0?'good':'warn')
  }
 }
 previousReports=current
 if(changes.length)events=changes.concat(events).slice(0,200)
}
function matchedEvents(){
 const type=$('eventType').value,query=$('eventQuery').value.toLowerCase().trim()
 return events.filter(e=>(type==='All events'||type===e.type)&&[e.name,e.type,e.message].join(' ').toLowerCase().includes(query))
}
function drawEvents(){
 const list=matchedEvents(),root=$('eventRows')
 $('saveEvents').disabled=!list.length
 const html=list.map(e=>`<div class="event ${e.tone}"><time>${esc(new Date(e.time).toLocaleString())}</time><b>${esc(e.name)}</b><span>${e.type}</span><div>${esc(e.message)}</div></div>`).join('')||
  '<div class="empty"><h2>'+(events.length?'No matching events':'Waiting for changes')+'</h2><p>'+(events.length?'Try another search or event type.':'Changes to server availability, resource alerts and jobs will appear here.')+'</p></div>'
 if(root.source!==html){root.innerHTML=html;root.source=html}
}
$('eventQuery').oninput=$('eventType').onchange=drawEvents
$('saveEvents').onclick=()=>downloadText('rackpilot-events-'+Date.now()+'.json',JSON.stringify({demo,events:matchedEvents()},null,2),'application/json')
