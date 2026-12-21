let inventoryKey='',inventoryVersion=0,inventoryExpiry=0
async function renderModelInventory(nodes,force=false){
 let panel=$('modelInventory')
 if(!nodes.length){
  panel?.remove()
  inventoryKey=''
  inventoryVersion++
  return
 }
 const key=JSON.stringify(nodes.map(n=>[n.pin,n.name,n.online]))
 if(!force&&key===inventoryKey&&Date.now()<inventoryExpiry)return
 inventoryKey=key
 inventoryExpiry=Infinity
 const version=++inventoryVersion
 if(!panel){
  panel=document.createElement('section')
  panel.id='modelInventory'
  panel.innerHTML='<div class="model-header"><h2>Downloaded models</h2><button type="button">Refresh models</button></div><div role="status">Checking servers…</div>'
  document.querySelector('main>.toolbar').before(panel)
 }
 const refresh=panel.querySelector('button'),body=panel.lastElementChild
 refresh.disabled=true
 refresh.onclick=()=>renderModelInventory(nodes,true)
 const models=new Map(),offline=[],failed=[],pending=nodes.filter(n=>n.online)
 for(const n of nodes)if(!n.online)offline.push(n.name)
 function paint(){
  const entries=[...models].sort(([a],[b])=>a.localeCompare(b))
  body.innerHTML=entries.map(([repo,hosts])=>
   '<div class="model-row"><b>'+esc(repo)+'</b><span>Stored on <strong>'+hosts.sort().map(esc).join(', ')+'</strong></span></div>'
  ).join('')||'<p>No downloaded models found on checked servers.</p>'
  if(offline.length)body.innerHTML+='<p>Offline · '+offline.map(esc).join(', ')+'</p>'
  if(failed.length)body.innerHTML+='<p>Cache unavailable · '+failed.map(esc).join(', ')+'</p>'
 }
 async function scan(){
  while(pending.length&&version===inventoryVersion){
   const n=pending.shift()
   try{
    // Shared rows describe another server. Count only this worker's own cache.
    const {rows}=await api('models:list',{pin:n.pin})
    for(const m of rows){
     if(!m.revisions?.length)continue
     if(!models.has(m.repo))models.set(m.repo,[])
     models.get(m.repo).push(n.name)
    }
   }catch{failed.push(n.name)}
  }
 }
 await Promise.all([scan(),scan(),scan()])
 if(version!==inventoryVersion)return
 paint()
 refresh.disabled=false
 inventoryExpiry=Date.now()+60000
}

function renderModels(root,node){
 const {pin}=node
 root.innerHTML='<div class="model-tools"><label>Hugging Face model ID<input placeholder="Qwen/Qwen2.5-0.5B-Instruct" autocomplete="off"></label><button type="button" data-search>Search</button><button type="button" class="primary" data-download>Download</button></div>'+
 '<select aria-label="Search results" hidden></select><p>Chat supports unquantized Llama, Mistral, Qwen2 and Qwen3 safetensors.</p>'+
 '<div class="model-task" role="status"></div><p class="model-error" role="alert"></p>'+
 '<div class="model-header"><strong>Reading cache...</strong><button data-reload type="button">Reload</button></div>'+
 '<label class="model-cpu"><input type="checkbox"> Allow CPU fallback</label><div class="model-rows"></div>'
 const find=s=>root.querySelector(s),input=find('input'),results=find('select'),error=find('.model-error'),task=find('.model-task'),rows=find('.model-rows'),reload=find('[data-reload]'),download=find('[data-download]')
 const controls=document.createElement('section')
 controls.className='model-storage'
 controls.innerHTML='<strong>Model storage</strong><p></p><label><input type="checkbox" data-server> Use this server for all model downloads</label><label><input type="checkbox" data-keep> Keep local copies after training or chat</label><button type="button">Save model storage</button>'
 root.prepend(controls)
 const server=find('[data-server]'),keep=find('[data-keep]'),save=controls.querySelector('button')
 function display(settings){
  if(typeof settings?.keep!=='boolean')throw Error('Restart the dashboard to enable shared model storage.')
  server.checked=settings.pin===pin
  keep.checked=settings.keep
  keep.disabled=server.checked
  controls.querySelector('p').textContent=settings.pin?'Downloads go to '+(settings.name||'the configured server')+'. Other workers remove temporary copies when the job ends. Existing files stay in place.':'Each worker currently downloads its own models. Choose one storage server to share future downloads.'
  save.disabled=false;server.disabled=false
 }
 server.onchange=()=>keep.disabled=server.checked
 save.disabled=true;server.disabled=keep.disabled=true
 api('models:settings',{pin}).then(display).catch(e=>error.textContent=e.message)
 save.onclick=async()=>{
  save.disabled=true
  try{
   display(await api('models:configure',{pin,server:server.checked,keep:keep.checked}))
   await load()
   controls.querySelector('p').textContent='Saved. '+controls.querySelector('p').textContent
  }catch(e){error.textContent=e.message;save.disabled=false}
 }
 const live=()=>dialog.open&&root.isConnected
 dialog.addEventListener('close',()=>{
  if(page==='Models'&&!demo&&can('models'))renderModelInventory(real,true)
 },{once:true})
 const size=n=>{const i=Math.min(4,Math.floor(Math.log2(Math.max(n,1))/10));return (n/1024**i).toFixed(i?2:0)+' '+['B','KiB','MiB','GiB','TiB'][i]}
 let timer,loading=false
 function report(t){
  task.textContent=t?t.repo+' - '+t.status:''
  if(!t?.active)return
  const line=document.createElement('div')
  line.textContent=t.file?'File '+t.index+' of '+t.count+' - '+t.file+(t.total?' - '+size(t.done)+' of '+size(t.total)+' completed':''):'Checking repository...'
  const bar=document.createElement('progress')
  if(t.total){bar.max=t.total;bar.value=t.done}
  task.append(line,bar)
 }
 function action(label,handler){
  const b=document.createElement('button')
  b.type='button';b.textContent=label
  b.onclick=async()=>{
   b.disabled=true;error.textContent=''
   try{await handler()}catch(e){error.textContent=e.message}finally{b.disabled=false}
  }
  return b
 }
 async function load(){
  if(loading||!live())return
  clearTimeout(timer);loading=true;reload.disabled=true;download.disabled=true
  try{
   const data=await api('models:list',{pin})
   if(!Array.isArray(data.rows))throw Error('Use Update all workers to enable model management on this server.')
   if(!live())return
   report(data.task)
   const busy=!!data.task?.active
   error.textContent=data.storageError||''
   download.disabled=busy
   const total=data.rows.reduce((sum,m)=>sum+m.bytes,0)
   find('.model-header strong').textContent=data.rows.length+' local repositories / '+size(total)+(data.shared?' · '+data.shared.length+' on '+data.server:'')
   rows.replaceChildren()
   if(!data.rows.length&&!data.shared?.length)rows.textContent='No models in this server’s Hugging Face cache yet.'
   for(const m of [...data.rows.sort((a,b)=>b.bytes-a.bytes),...(data.shared||[]).map(m=>({...m,shared:true}))]){
    const row=document.createElement('section')
    row.className='model-row'
    row.innerHTML='<div><b>'+esc(m.repo)+(m.shared?' · '+esc(data.server)+' (shared)':'')+'</b><small>'+size(m.bytes)+' / '+(m.revisions.length?m.revisions.length+' runnable revision'+(m.revisions.length===1?'':'s'):esc(m.reason))+'</small></div>'
    let rev=m.revisions[0]
    if(m.revisions.length>1){
     const select=document.createElement('select')
     select.setAttribute('aria-label','Revision for '+m.repo)
     for(const id of m.revisions)select.add(new Option(id.slice(0,12),id))
     select.onchange=()=>rev=select.value
     row.append(select)
    }
    const run=action('Run & chat',async()=>{
     if((await api('chat:state')).active)throw Error('Unload the current model in Chat first.')
     if(!live())return
     const allowCPU=find('.model-cpu input').checked
     selected.clear();selected.add(pin)
     dialog.close()
     chatTab.click()
     $('chatRepo').value=m.repo
     $('chatCpu').checked=allowCPU
     await chatAction('load',{pins:[pin],repo:m.repo,localRevision:rev,allowCPU})
    })
    run.className='primary';run.disabled=busy||!rev
    const remove=action('Delete',async()=>{
     if(!confirm('Delete all cached revisions of '+m.repo+' ('+size(m.bytes)+') from '+node.name+'? Other servers and training outputs are unaffected.'))return
     const result=await api('models:delete',{pin,repo:m.repo,key:m.key})
     if(!result.deleted)throw Error('Update the worker and retry.')
     await load()
    })
    remove.disabled=busy;remove.className='model-delete'
    if(can('host'))row.append(run)
    if(can('manage')&&!m.shared)row.append(remove)
    rows.append(row)
   }
   if(busy)timer=setTimeout(load,2500)
  }catch(e){find('.model-header strong').textContent='Cache unavailable';error.textContent=e.message}
  finally{loading=false;reload.disabled=false}
 }
 input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();find('[data-search]').click()}}
 results.onchange=()=>{if(results.value)input.value=results.value}
 find('[data-search]').onclick=async()=>{
  error.textContent=''
  try{
   const ids=await api('hub',{query:input.value.trim()})
   results.replaceChildren(new Option('Select a model',''),...ids.map(id=>new Option(id,id)))
   results.hidden=!ids.length
   if(!ids.length)error.textContent='No matches. Enter a repository ID directly.'
  }catch(e){error.textContent=e.message}
 }
 download.onclick=async()=>{
  if(loading)return
  download.disabled=true;error.textContent=''
  try{
   const result=await api('models:download',{pin,repo:input.value.trim()})
   if(!result.task)throw Error('Update this worker to enable downloads.')
   report(result.task);await load()
  }catch(e){error.textContent=e.message;download.disabled=false}
 }
 reload.onclick=()=>{error.textContent='';load()}
 load()
}
