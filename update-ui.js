;(()=>{
 if(!can('updates'))return
 const button=document.createElement('button')
 button.id='updateAll'
 button.type='button'
 button.setAttribute('aria-controls','workerUpdates')
 button.title='Send this dashboard’s worker software to all idle paired computers and restart their agents'
 $('add').before(button)
 const panel=document.createElement('section')
 panel.id='workerUpdates'
 panel.setAttribute('aria-label','Worker updates')
 panel.hidden=true
 panel.innerHTML='<div class="row"><b role="status"></b><button type="button">Dismiss</button></div><progress aria-label="Updating workers"></progress><ul></ul>'
 $('stats').before(panel)
 const summary=panel.querySelector('b'),dismiss=panel.querySelector('button')
 const progress=panel.querySelector('progress'),list=panel.querySelector('ul')
 let dismissTimer,busy=false,visible=false,loaded=false,timer
 function sync(){
  button.hidden=page!=='Cluster'||demo||!real.length
  panel.hidden=page!=='Cluster'||demo||!visible
  button.disabled=demo||busy||!ready||!real.length
  const label=busy&&!demo?'Updating workers…':'Update all workers'
  if(button.textContent!==label)button.textContent=label
  if(ready&&!demo&&!loaded){
   loaded=true
   request(false)
  }
 }
 function display(title,items=[]){
  clearTimeout(dismissTimer)
  visible=true
  dismiss.hidden=busy
  progress.hidden=!busy
  const done=items.filter(item=>['Updated','Current','Offline','Busy','Failed','Restart required'].includes(item.status)).length
  if(items.length){
   progress.max=items.length
   progress.value=done
   if(busy)title+=' '+done+' of '+items.length+' checked'
  }else progress.removeAttribute('value')
  if(summary.textContent!==title)summary.textContent=title
  list.replaceChildren(...items.map(item=>{
   const li=document.createElement('li')
   const name=document.createElement('b'),status=document.createElement('span')
   name.textContent=item.name||item.pin
   status.textContent=item.status
   li.append(name,status)
   if(item.detail){
    const detail=document.createElement('div')
    detail.textContent=item.detail
    li.append(detail)
   }
   if(!busy&&item.canRestart&&item.status==='Restart required'){
    const restart=document.createElement('button')
    restart.type='button';restart.textContent='Restart worker'
    restart.onclick=()=>{
     if(demo||busy)return
     modal('Restart '+item.name,'<p>Finish the staged update by restarting only the Rackpilot Docker container. Use the original SSH login password. It is not saved. Running jobs may stop.</p><label>SSH password<input required id="restartPassword" type="password" autocomplete="off"></label>','Restart worker',async()=>{
      const input=$('restartPassword')
      const pending=api('updates:restart',{pin:item.pin,password:input.value})
      input.value=''
      await pending
      request(false)
     })
    }
    li.append(restart)
   }
   return li
  }))
  sync()
 }
 async function request(start){
  clearTimeout(timer)
  const tracking=start||busy
  busy=true
  if(start)display('Starting worker updates…')
  else sync()
  try{
   const result=await api(start?'updates:start':'updates:status')
   busy=!!result.active
   const items=result.items||[]
   const success=!busy&&items.every(item=>['Updated','Current'].includes(item.status))
   if(busy||tracking||!success){
    display(busy?'Updating workers…':items.length?'Worker update results':'No workers to update',items)
    if(success)dismissTimer=setTimeout(()=>{visible=false;sync()},10000)
    if(!busy&&tracking)refresh()
   }
  }catch(e){
   busy=tracking&&!start
   display((start?'Update request failed. ':tracking?'Checking update status again. ':'Could not check for updates. ')+e.message)
  }
  sync()
  if(busy)timer=setTimeout(()=>request(false),1800)
 }
 dismiss.onclick=()=>{visible=false;sync()}
 button.onclick=()=>{
  if(!demo&&ready&&real.length&&!busy)request(true)
 }
 new MutationObserver(sync).observe($('mode'),{childList:true})
 sync()
})()
