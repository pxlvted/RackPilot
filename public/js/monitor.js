// Only keep readings in this tab. Never retain login details or command output.
const seriesNames=['CPU','Memory','Disk'],colors=['var(--cpu)','var(--ram)','var(--disk)']
const thresholdKey='rack.limits.'+account.name
let limits=[90,90,85],points=[],inspection=null
try{
 const saved=JSON.parse(rackStore.getItem(thresholdKey))
 if(Array.isArray(saved)&&saved.length===3&&saved.every(x=>Number.isInteger(x)&&x>0&&x<=100))limits=saved
}catch{}
function usage(n){
 return [n.cpu,n.total>0?n.used/n.total*100:null,n.disk].map(x=>n.online&&!n.delayed&&Number.isFinite(x)?Math.round(x):null)
}
function problem(n){
 if(n.checking)return ''
 if(!n.online)return 'Server offline'
 if(n.delayed)return 'Delayed response'
 const warnings=usage(n).map((x,i)=>x>=limits[i]?seriesNames[i]+' '+x+'%':'').filter(Boolean)
 if(n.job&&!n.job.running&&n.job.exit!=null&&n.job.exit!==0&&n.job.exit!=='Stopped'&&n.job.exit!=='SIGTERM')warnings.push('Job failed')
 if(demo){
  if(n.temp>=85)warnings.push('GPU overheating')
  if(n.failed)warnings.push('SMART failure')
  if(Object.values(n.services).includes('failed'))warnings.push('Service failure')
 }
 return warnings.join(' / ')
}
function sortServers(rows){
 const [key,order]=$('sort').value.split('-')
 if(!key)return rows
 if(key==='name')return rows.sort((a,b)=>(order?-1:1)*a.name.localeCompare(b.name,undefined,{numeric:true}))
 const index=['cpu','ram','disk'].indexOf(key)
 const scores=new Map(rows.map(n=>[n,key==='uptime'?(n.online&&!n.delayed?n.uptime:null):usage(n)[index]]))
 return rows.sort((a,b)=>{
  const x=scores.get(a),y=scores.get(b)
  if(x==null||y==null)return Number(x==null)-Number(y==null)
  return order?x-y:y-x
 })
}
$('sort').onchange=()=>{
 offset=0
 const [key,reverse]=$('sort').value.split('-')
 for(const b of document.querySelectorAll('[data-sort]')){
  const active=b.dataset.sort===key
  const ascending=(key==='name')!==!!reverse
  b.setAttribute('aria-pressed',String(active))
  b.title=active?(ascending?'Ascending':'Descending')+' / click to reverse':'Sort by '+b.textContent
  b.dataset.direction=active?(ascending?'up':'down'):''
 }
 render()
}
$('columns').onclick=e=>{
 const key=e.target.closest('[data-sort]')?.dataset.sort
 if(!key)return
 $('sort').value=$('sort').value===key?key+'-reverse':key
 $('sort').onchange()
}
$('sync').onclick=async()=>{
 $('sync').disabled=true
 try{await refresh()}finally{$('sync').disabled=false}
}
$('snapshot').onclick=()=>{
 const payload={demo,observedAt:points.at(-1)?.time,stale:listFailed&&!demo,servers:(demo?samples:real).map(n=>{
  const [cpu,memory,disk]=usage(n)
  return {name:n.name,host:n.host,platform:n.platform,status:n.checking?'Connecting':n.delayed?'Delayed':state(n),uptimeSeconds:n.uptime,cpu,memory,disk,alert:problem(n)}
 })}
 downloadText('rackpilot-'+(demo?'demo-':'')+Date.now()+'.json',JSON.stringify(payload,null,2),'application/json')
}
function downloadText(filename,text,type){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([text],{type}))
 a.download=filename
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
$('count').onclick=()=>{
 $('group').value='';$('search').value='';$('filter').value='Needs attention';offset=0
 render();$('section').scrollIntoView({block:'nearest'})
}
$('thresholds').onclick=()=>modal('Alert thresholds','<p>Flag usage at or above these percentages. Disk usage covers the first reported filesystem. Settings apply in this browser.</p>'+seriesNames.map((s,i)=>'<label>'+s+' (%)<input id="limit'+i+'" type="number" min="1" max="100" required value="'+limits[i]+'"></label>').join(''),'Save thresholds',async()=>{
 limits=seriesNames.map((_,i)=>$('limit'+i).valueAsNumber)
 rackStore.setItem(thresholdKey,JSON.stringify(limits))
 render()
})
function resetMonitor(){
 points=[];inspection=null;$('scope').replaceChildren()
}
function sampleFleet(all,time,step=0){
 const rows=new Map(all.map((n,j)=>[n.pin,usage(n).map((x,i)=>{
  if(x===null||!step)return x
  const change=[14*Math.sin(step*.37+j*.22)+7*Math.sin(step*1.8+j)+5*Math.cos(step*2.41),4*Math.sin(step*.26)+2*Math.cos(step),-step*.07][i]
  return Math.min(100,Math.max(0,Math.round(x+change)))
 })]))
 rows.set('',seriesNames.map((_,i)=>{
  const data=all.filter(n=>rows.get(n.pin)[i]!==null)
  const weight=n=>i===1?n.total:1
  return data.length?Math.round(data.reduce((sum,n)=>sum+rows.get(n.pin)[i]*weight(n),0)/data.reduce((sum,n)=>sum+weight(n),0)):null
 }))
 return {time,rows,interval:Number($('period').value)}
}
function drawMonitor(all,record){
 if(record){
  const now=Date.now()
  if(demo&&!points.length)for(let i=49;i>0;i--)points.push(sampleFleet(all,now-i*6000,i))
  points.push(sampleFleet(all,now))
  points=points.filter(p=>now-p.time<=600000).slice(-101)
 }
 $('monitor').hidden=page!=='Cluster'||!all.length
 if($('monitor').hidden)return
 const options='<option value="">All servers</option>'+all.map(n=>'<option value="'+esc(n.pin)+'">'+esc(n.name)+'</option>').join('')
 const scope=$('scope')
 if(scope.source!==options){
  const old=scope.value
  scope.innerHTML=options;scope.source=options;scope.value=old
  if(scope.selectedIndex<0)scope.selectedIndex=0
 }
 const issues=all.filter(problem).sort((a,b)=>Number(a.online)-Number(b.online))
 $('count').textContent=issues.length
 $('count').title='Show all affected servers'
 const html=issues.slice(0,10).map(n=>`<button data-pin="${esc(n.pin)}" class="${n.online?'warn':'down'}"><span>${icon(n.online?'triangle-alert':'wifi-off')}</span><div><b>${esc(n.name)}</b><small>${esc(problem(n))}</small></div>${icon('chevron-right')}</button>`).join('')||
 '<p>'+(!demo&&listFailed?'Controller unavailable':all.some(n=>n.checking)?'Waiting for readings':icon('circle-check')+' No active alerts')+'</p>'
 if($('incidents').source!==html){$('incidents').innerHTML=html;$('incidents').source=html}
 drawPlot()
}
$('incidents').onclick=e=>{
 const pin=e.target.closest('button')?.dataset.pin
 const n=(demo?samples:real).find(n=>n.pin===pin)
 if(!n)return
 $('scope').value=pin;inspection=null;drawPlot()
 if(!n.online||n.delayed||!problem(n).includes('Job failed')||!can('logs',n.pin))return showOverview(n,()=>showJobs(n))
 showJobs(n)
}
const plot=$('plot')
$('scope').onchange=()=>{inspection=null;drawPlot()}
function drawPlot(){
 if(!points.length||$('monitor').hidden)return
 const start=points[0].time,span=Math.max(1,points.at(-1).time-start)
 const x=p=>1000*(p.time-start)/span
 const data=points.map(p=>p.rows.get($('scope').value)||[])
 const index=inspection===null?points.length-1:points.reduce((a,p,i)=>Math.abs(p.time-inspection)<Math.abs(points[a].time-inspection)?i:a,0)
 const clock=t=>new Date(t).toLocaleTimeString([],{hour12:false})
 const labels=seriesNames.map((s,i)=>s+' '+(data[index][i]==null?'--':data[index][i]+'%'))
 $('legend').querySelectorAll('span').forEach((el,i)=>el.textContent=labels[i])
 $('sampleTime').textContent=clock(points[index].time)
 plot.setAttribute('aria-label',clock(points[index].time)+' '+labels.join(', ')+'. Arrow keys inspect readings.')
 const key=$('scope').value
 const last=points.at(-1)
 if(plot.last===last&&plot.scope===key){
  const cursor=plot.querySelector('.cursor')
  cursor.style.left=x(points[index])/10+'%'
  Array.from(cursor.children).forEach((dot,k)=>{
   dot.hidden=data[index][k]==null
   dot.style.top=(100-data[index][k])+'%'
  })
  return
 }
 plot.last=last;plot.scope=key
 const paths=colors.map((color,k)=>{
  let path=''
  points.forEach((p,i)=>{
   const v=data[i][k]
   if(v==null)return
   const move=i===0||data[i-1][k]==null||p.time-points[i-1].time>Math.max(p.interval,points[i-1].interval)*1500+3000
   path+=(move?'M':'L')+x(p)+','+(100-v)+' '
  })
  return '<path stroke="'+color+'" d="'+path+'"/>'
 }).join('')
 plot.innerHTML=[100,75,50,25,0].map(v=>'<div class="guide" style="top:'+(100-v)+'%"><span>'+v+'%</span></div>').join('')+
 '<svg viewBox="0 0 1000 100" preserveAspectRatio="none">'+paths+'</svg>'+
 '<div class="cursor" style="left:'+x(points[index])/10+'%">'+colors.map((c,k)=>'<i '+(data[index][k]==null?'hidden':'')+' style="background:'+c+';top:'+(100-data[index][k])+'%"></i>').join('')+'</div>'+
 (points.length<2||!data.some(row=>row.some(Number.isFinite))?'<small>'+(points.length<2?'Collecting readings...':'No recent readings')+'</small>':'')+
 '<div class="axis">'+[0,.33,.66,1].map(f=>'<span>'+clock(start+f*span)+'</span>').join('')+'</div>'
}
plot.onpointermove=e=>{
 if(!points.length)return
 const rect=plot.getBoundingClientRect()
 inspection=points[0].time+(points.at(-1).time-points[0].time)*(e.clientX-rect.left)/rect.width
 drawPlot()
}
plot.onpointerleave=plot.onblur=()=>{inspection=null;drawPlot()}
plot.onkeydown=e=>{
 if(!points.length||!['ArrowLeft','ArrowRight'].includes(e.key))return
 e.preventDefault()
 const i=points.findIndex(p=>p.time>=(inspection??points.at(-1).time))
 inspection=points[Math.max(0,Math.min(points.length-1,i+(e.key==='ArrowLeft'?-1:1)))].time
 drawPlot()
}
