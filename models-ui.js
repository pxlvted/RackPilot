async function deleteCachedModel(node,m){
 if(demo||!can('manage')||!confirm('Delete all cached revisions of '+m.repo+' from '+node.name+'? This affects everyone using this cache. Saved cards and training outputs will remain.'))return false
 const result=await api('models:delete',{pin:node.pin,repo:m.repo,key:m.key})
 if(!result.deleted)throw Error('Update the worker and retry.')
 return true
}
let inventoryVersion=0,inventoryExpiry=0
async function renderModelInventory(nodes,force=false){
 let panel=$('modelInventory')
 if(page!=='Models'||!can('models')){
  panel?.remove()
  inventoryVersion++
  return
 }
 if(!panel){
  panel=document.createElement('section')
  panel.id='modelInventory'
  document.querySelector('main>.toolbar').before(panel)
  force=true
 }
 if(demo){panel.innerHTML='<div class="library-empty">Exit demo to view your model library.</div>';inventoryExpiry=0;inventoryVersion++;return}
 if(!panel.querySelector('.library-tools')){
  panel.innerHTML='<div class="library-banner">Reading model storage…</div>'+
   '<div class="library-tools"><h2>Library <span></span></h2><label>'+icon('search')+'<input type="search" placeholder="Search models" aria-label="Search models"></label></div>'+
   '<p role="status"></p><div class="library-grid"></div>'
  icons()
  force=true
 }
 if(!force&&Date.now()<inventoryExpiry)return
 const version=++inventoryVersion
 inventoryExpiry=Infinity
 const refresh=()=>renderModelInventory(real,true)
 function button(label,fn,primary=false){
  const b=document.createElement('button')
  b.type='button';b.textContent=label
  if(primary)b.className='primary'
  b.onclick=async()=>{
   if(demo)return
   try{await fn()}catch(e){notice.textContent=e.message}
  }
  return b
 }
 const header=document.createElement('div'),notice=document.createElement('p'),grid=document.createElement('div')
 header.className='library-banner'
 notice.setAttribute('role','status')
 grid.className='library-grid'
 try{
  const {cards,store}=await api('cards:list')
  if(version!==inventoryVersion)return
  const server=nodes.find(n=>n.pin===store.pin)
  async function runTrained(c){
   if((await api('chat:state')).active)throw Error('Unload the current model in Chat first.')
   if(demo||page!=='Models')return
   const output=c.installed||c.output
   const workers=real.filter(n=>state(n)==='Idle'&&n.chatPipeline&&(!output.format||n.scratchChat))
   if(!workers.length)throw Error(output.format?'Choose an idle worker with the latest Rackpilot update.':'No idle chat workers available.')
   modal('Run '+c.name,(output.format?'<p>Choose one worker for byte-level text completion. CPU is used when CUDA is unavailable.</p>':'<p>Choose workers to load the trained adapter and its pinned base.</p>')+
    workers.map(n=>'<label class="model-cpu"><input name="runWorker" type="'+(output.format?'radio':'checkbox')+'" value="'+esc(n.pin)+'" '+(workers.length===1?'checked':'')+'>'+esc(n.name)+' '+esc(memoryLabel(n))+'</label>').join('')+
    (output.format?'':'<label class="model-cpu"><input type="checkbox" id="runCpu">Allow CPU fallback</label>')+loadControls(!!output.format),'Run & chat',async()=>{
     if(demo||page!=='Models')return
     const pins=[...$('body').querySelectorAll('[name=runWorker]:checked')].map(el=>el.value)
     if(!pins.length)throw Error('Select a worker.')
     const options=loadOptions($('body'),!!output.format)
     const allowCPU=!!output.format||$('runCpu').checked
     selected.clear()
     pins.forEach(pin=>selected.add(pin))
     dialog.close()
     chatTab.click()
     await chatAction('load',{...options,pins,adapter:output.id,allowCPU})
    })
   bindPreview($('body'),()=>({adapter:output.id,pins:[...$('body').querySelectorAll('[name=runWorker]:checked')].map(el=>el.value)}))
  }
  function edit(c={},continueTraining=false){
   modal(c.name?'Edit model':'New model','<label>Model name<input id="cardName" required maxlength="80"></label><label>Description.md<textarea id="brief" maxlength="32000" placeholder="# Purpose&#10;&#10;Describe the intended users, behavior, tone and examples."></textarea></label><p>Shared with everyone who can browse models.</p>',continueTraining?'Save & continue':'Save card',async()=>{
    if(continueTraining&&!$('brief').value.trim())throw Error('Enter a brief for fine-tuning.')
    const changes={id:c.id,repo:c.repo,name:$('cardName').value,description:$('brief').value}
    await api('cards:save',changes)
    refresh()
    if(continueTraining){
     dialog.close()
     await train({...c,...changes})
    }
   })
   $('cardName').value=c.name||''
   $('brief').value=c.description||''
  }
  async function train(c){
   const settings=await api('assistant:settings')
   if(demo||page!=='Models')return
   if(!settings.model)return modal('Connect a provider','<p>Open User settings and save your OpenAI-compatible URL, model and API key first.</p>')
   const workers=real.filter(available)
   const parent=c.installed||c.output
   const base=c.repo||c.base||''
   const fixed=!!parent||!!c.repo
   const chosenBase=()=>fixed?base:$('cardBase').value.trim()
   modal((parent?'Fine-tune ':'Train ')+c.name,'<p>Your saved Description.md will be sent to <strong>'+esc(settings.model)+'</strong> at '+esc(settings.base)+' to generate examples. Provider charges may apply.</p>'+
    (fixed?'<p>Base · '+esc(parent?c.name:base)+'</p>':'<label>Hugging Face base model (optional)<input id="cardBase" list="cardBases" placeholder="Leave blank to train from scratch"></label><datalist id="cardBases">'+rows.map(r=>'<option value="'+esc(r.repo)+'"></option>').join('')+'</datalist>')+
    '<label>Training steps<input type="number" id="cardSteps" min="1" max="500000" placeholder="Automatic (assistant)"></label><b>Training workers</b>'+
    (workers.map(n=>'<label class="model-cpu"><input type="checkbox" name="compute" value="'+esc(n.pin)+'" '+(workers.length===1?'checked':'')+'>'+esc(n.name)+' '+esc(memoryLabel(n))+'</label>').join('')||'<p>No idle workers available.</p>')+
    '<label class="model-cpu"><input type="checkbox" id="cardCpu">Allow CPU fallback</label><p id="cardMode"></p>',parent?'Fine-tune':'Generate & train',async()=>{
     const pins=[...$('body').querySelectorAll('[name=compute]:checked')].map(el=>el.value)
     if(!pins.length)throw Error('Select a training worker.')
     if(!parent&&!server&&chosenBase())throw Error('Select model storage in Models to fine-tune a base model.')
     await api('cards:train',{id:c.id,description:c.description,pin:store.pin,pins,repo:chosenBase(),parent:parent?.id,steps:$('cardSteps').valueAsNumber||undefined,allowCPU:$('cardCpu').checked,revision:settings.revision})
     refresh()
    })
   function showMode(){
    $('cardMode').textContent=parent?'Continue from the installed weights. The current version stays available until training succeeds.':chosenBase()
     ?server?'Train on assistant replies with LoRA. Choose an Instruct base for chat. Export F16, Q4_K_M and Q8_0 GGUF files on '+server.name+'.':'Select model storage in Models to fine-tune a base model.'
     :'For a capable chat model, enter an Instruct base such as Qwen/Qwen2.5-1.5B-Instruct. Leaving this blank trains a tiny experimental Transformer from scratch (Q4_0).'
   }
   if(!fixed)$('cardBase').oninput=showMode
   showMode()
  }
  header.innerHTML='<div class="library-symbol">'+icon('layers-3')+'</div><div class="library-store"><small>Model storage</small><b></b><span></span></div>'
  header.querySelector('b').textContent=store.name||'No server selected'
  const summary=header.querySelector('span')
  summary.textContent=can('manage')?'Choose a server to download base models.':'No shared storage configured.'
  if(can('manage')){
   header.append(button('Storage',()=>{
    modal('Model storage','<label>Save models on<select id="modelServer" required><option value="">Choose server</option>'+real.map(n=>'<option value="'+esc(n.pin)+'">'+esc(n.name)+'</option>').join('')+'</select></label><p>Workers fetch models as needed. Existing files stay in place.</p>','Save storage',async()=>{
     await api('models:configure',{pin:$('modelServer').value,server:true})
     refresh()
    })
    $('modelServer').value=store.pin
   }))
   if(server)header.append(button('Download model',()=>{
    modal('Download to '+server.name,'<label>Hugging Face model ID<input id="downloadRepo" required placeholder="owner/model"></label>','Download',async()=>{
     await api('models:download',{pin:store.pin,repo:$('downloadRepo').value.trim()})
     refresh()
    })
   }))
   header.append(button('New model',()=>edit(),true))
  }
  const reload=button('Refresh',refresh)
  reload.title='Refresh library'
  reload.setAttribute('aria-label',reload.title)
  reload.innerHTML=icon('refresh-cw')
  header.append(reload)
  let rows=[],downloading=false,active=cards.some(c=>c.active)
  if(server){
   summary.textContent='Cache unavailable'
   try{
    const data=await api('models:list',{pin:store.pin})
    if(!Array.isArray(data.rows))throw Error('Update the storage worker.')
    rows=data.rows
    downloading=!!data.task?.active
    summary.textContent=rows.length+' cached '+(rows.length===1?'repository':'repositories')+' · '+(rows.reduce((sum,r)=>sum+r.bytes,0)/1024**3).toFixed(2)+' GiB'
    if(data.task&&!data.task.active&&data.task.status!=='Downloaded')notice.textContent=data.task.repo+' ? '+data.task.status
    if(data.task?.active){active=true;notice.textContent=data.task.repo+' · '+data.task.status}
   }catch(e){notice.textContent='Storage unavailable · '+e.message}
  }
  if(version!==inventoryVersion)return
  const models=new Map(cards.map(c=>[c.repo||c.id,c]))
  for(const r of rows){
   const c=models.get(r.repo)||{name:r.repo,repo:r.repo}
   c.cached=r
   models.set(r.repo,c)
  }
  for(const c of models.values()){
   const card=document.createElement('section'),actions=document.createElement('div')
   card.className='library-card'
   const cached=c.cached?.revisions.length,failed=c.status?.startsWith('Failed')
   const state=c.active?'active':failed?'failed':c.installed||c.output||cached?'ready':'draft'
   const info=c.cached?(cached?'Cached':'Incomplete'):c.repo?'Cache unconfirmed':'Draft'
   const base=c.repo||c.base||(c.scratch==='q4'?'From scratch (4-bit GGUF)':c.scratch?'From scratch (GRU)':'')
   card.dataset.state=state
   card.dataset.search=[c.name,base,c.description].join(' ').toLowerCase()
   actions.className='library-actions'
   card.innerHTML='<div class="library-meta">'+icon(c.output?'package':c.repo?'box':'file-text')+
    '<span>'+esc(failed?'Failed':c.installed&&!c.active?'Installed':c.status||info)+'</span>'+
    (c.cached?'<code>'+(c.cached.bytes/1024**3).toFixed(2)+' GiB</code>':'')+'</div>'+
    '<h3>'+esc(c.name)+'</h3>'+
    '<div class="library-base">'+esc(base||'No base selected')+(c.steps?' &middot; '+esc(String(c.steps))+' steps':'')+'</div>'+
    '<p>'+esc(c.description||'No description yet.')+'</p>'
   const warning=c.deleting?'Deletion incomplete. Reconnect the workers and retry deletion.':failed?c.status:(!cached&&c.cached?.reason)
   if(warning){
    const detail=document.createElement('div')
    detail.className='library-warning'
    detail.textContent=warning
    card.append(detail)
   }
   if(can('host')&&(c.installed||c.output))actions.append(button('Run & chat',()=>runTrained(c),true))
   if(c.status)actions.append(button('View logs',()=>showTrainingLog(c,true)))
   if(c.preparing&&can('train')&&can('manage'))actions.append(button('Stop preparation',async()=>{
    await api('cards:stop',{id:c.id})
    refresh()
   }))
   if(!c.active&&can('manage'))actions.append(button('Edit .md',()=>edit(c)))
   else actions.append(button('Read .md',()=>modal(c.name,'<pre class="brief-read">'+esc(c.description||'No description yet.')+'</pre>')))
   if(can('train')&&can('manage')&&!c.active){
    if(c.retry)actions.append(button('Retry export',async()=>{await api('cards:retry',{id:c.id});refresh()}))
    if(c.installed||c.output)actions.append(button('Fine-tune',()=>c.description?.trim()?train(c):edit(c,true)))
    else if(c.description?.trim()&&(server||!c.repo))actions.append(button('Train & export',()=>train(c),true))
   }
   if(c.description)actions.append(button('Download .md',()=>{
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([c.description],{type:'text/markdown;charset=utf-8'}))
    a.download=c.name+'.md'
    a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),10000)
   }))
   if(c.deleting)actions.replaceChildren()
   if(!c.deleting&&c.output&&(!c.installed||c.installed.id===c.output.id)){
    const links=document.createElement('div')
    links.className='library-files'
    if(c.output.format==='gguf')links.innerHTML='<a download href="/'+esc(c.output.id)+'-Q4_0.gguf">4-bit Q4_0.gguf</a>'
    else links.innerHTML=c.output.format==='pt'?'<a download href="/'+esc(c.output.id)+'.pt">model.pt</a>':['Q4_K_M','F16','Q8_0'].map(v=>'<a download href="/'+esc(c.output.id)+'-'+v+'.gguf">'+v+'.gguf</a>').join('')
    card.append(links)
   }
   if(can('manage')&&!c.active){
    if(c.cached){
     const remove=button('Delete cache',async()=>{
      remove.disabled=true
      try{if(await deleteCachedModel(server,c.cached))await refresh()}
      finally{remove.disabled=false}
     })
     remove.disabled=downloading
     remove.className='model-delete'
     actions.append(remove)
    }
    if(c.id){
     const trained=c.run||c.installed||c.output
     const remove=button(c.deleting?'Retry deletion':trained?'Delete model':'Delete card',async()=>{
      const question=trained?'Permanently delete '+c.name+' for everyone? This removes its saved versions, training data, checkpoints, exports and description from Rackpilot. Shared base models and chat history are kept.':'Delete the card for '+c.name+' and its description for everyone? Cached models will remain.'
      if(!confirm(question))return
      remove.disabled=true
      remove.textContent='Deleting...'
      try{
       const result=await api('cards:delete',{id:c.id,run:c.run})
       if(!result.deleted)throw Error('Model deletion failed.')
      }catch(e){
       await refresh()
       const status=panel.querySelector('[role=status]')
       if(status)status.textContent=e.message
       return
      }
      await refresh()
     })
     remove.className='model-delete'
     actions.append(remove)
    }
   }
   card.append(actions);grid.append(card)
  }
  const tools=panel.querySelector('.library-tools'),search=tools.querySelector('input')
  const empty=document.createElement('div')
  empty.className='library-empty'
  empty.innerHTML=icon(models.size?'search':'boxes')+'<h2></h2><p></p>'
  grid.append(empty)
  const entries=[...grid.querySelectorAll('.library-card')]
  search.oninput=()=>{
   const query=search.value.trim().toLowerCase()
   let count=0
   for(const entry of entries){
    entry.hidden=!entry.dataset.search.includes(query)
    if(!entry.hidden)count++
   }
   tools.querySelector('span').textContent=query?count+' / '+models.size:count
   empty.hidden=count>0
   empty.querySelector('h2').textContent=models.size?'No matching models':server&&notice.textContent?'No model cards to show':'Your library is empty'
   empty.querySelector('p').textContent=models.size?'Try another name, repository or description.':can('manage')?'Select New model to write a training brief'+(server?', or download a base model from Hugging Face.':'.'):'Models will appear here when added.'
  }
  search.oninput()
  panel.querySelector('.library-banner').replaceWith(header)
  panel.querySelector('[role=status]').replaceWith(notice)
  panel.querySelector('.library-grid').replaceWith(grid)
  icons()
  inventoryExpiry=Date.now()+(active?2500:30000)
 }catch(e){
  if(version!==inventoryVersion)return
  const banner=panel.querySelector('.library-banner')
  if(!banner.children.length)banner.replaceChildren(button('Retry',refresh))
  panel.querySelector('[role=status]').textContent=e.message
  inventoryExpiry=Date.now()+10000
 }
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
 function configureRun(title,model,scratch=false){
  const allowCPU=scratch||find('.model-cpu input').checked
  const request={pins:[pin],...model}
  modal(title,'<p>'+esc(node.name)+' '+esc(memoryLabel(node))+'</p>'+loadControls(scratch),'Load model',async()=>{
   if(demo||!can('host'))return
   const options=loadOptions($('body'),scratch)
   selected.clear();selected.add(pin)
   dialog.close()
   chatTab.click()
   $('chatCpu').checked=allowCPU
   if(model.repo)$('chatRepo').value=model.repo
   await chatAction('load',{...options,...request,allowCPU})
  })
  bindPreview($('body'),()=>request)
  $('body').querySelector('.load-options').open=true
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
   if(!data.trained?.length&&!data.rows.length&&!data.shared?.length)rows.textContent='No models in this server’s Hugging Face cache yet.'
   for(const m of data.trained||[]){
    const row=document.createElement('section')
    row.className='model-row'
    row.innerHTML='<div><b>'+esc(m.title||m.repo)+'</b><small>Installed / '+esc(m.format||'LoRA')+'</small></div>'
    if(can('host')){
     const run=action('Run & chat',async()=>{
      if((await api('chat:state')).active)throw Error('Unload the current model in Chat first.')
      if(!live())return
      configureRun(m.title||m.repo,{adapter:m.id},!!m.format)
     })
     run.className='primary'
     run.disabled=busy||!!m.format&&!node.scratchChat
     row.append(run)
    }
    rows.append(row)
   }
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
     configureRun(m.repo,{repo:m.repo,localRevision:rev})
    })
    run.className='primary';run.disabled=busy||!rev
    const remove=action('Delete',async()=>{
     if(await deleteCachedModel(node,m))await load()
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
