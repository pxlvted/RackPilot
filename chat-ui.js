let chatState={messages:[]},chatVersion=0,chatTimer,chatSelection=new Set()
function loadControls(scratch=false,chat=false){
 function dial(key,title,min,max,value,hint){
  return '<div class="load-dial"><label>'+title+'<input data-load="'+key+'" aria-label="'+title+'" type="number" min="'+min+'" '+(key==='context'?'':'max="'+max+'" ')+(value?'required value="'+value+'"':'placeholder="Auto"')+'></label>'+
   '<input type="range" aria-label="'+title+' slider" data-slider="'+key+'" min="'+(value?min:0)+'" max="'+max+'" value="'+value+'"><p>'+hint+'</p></div>'
 }
 return '<div class="load-shell"><label class="pick load-fallback" '+(scratch?'hidden':'')+'><input type="checkbox" data-fallback '+(chat?'id="chatCpu"':'')+'>Allow CPU fallback</label>'+
 '<details class="load-options"><summary>Advanced load settings<span data-overview></span></summary>'+
 '<div class="load-group"><b>Compute</b>'+
 '<label>Device<select data-load="device"><option value="auto">Prefer GPU</option><option value="cpu">CPU only</option></select></label>'+
 dial('threads','CPU threads per worker',1,64,'','Slide to zero or clear to use the worker default.')+
 dial('batch','Prompt batch (tokens)',1,128,32,'Larger batches process more tokens at once and need more memory.')+'</div>'+
 '<div class="hf-options" '+(scratch?'hidden':'')+'><div class="load-group"><b>Context window</b>'+
 dial('context','Context length (tokens)',1,32768,4096,'Includes the reply. Enter any length or preview to see the model limit.')+
 '<div class="load-chips">'+[2048,4096,8192,16384,32768].map(n=>'<button type="button" data-length="'+n+'">'+n/1024+'K</button>').join('')+'</div></div>'+
 '<div class="load-group"><b>Memory &amp; attention</b><div data-gpu>'+
 '<label>GPU precision<select data-load="precision"><option value="auto">Auto (BF16 or FP16)</option><option value="float16">FP16</option><option value="bfloat16">BF16</option><option value="float32">FP32</option></select></label>'+
 dial('reserve','Free VRAM reserved (%)',10,75,10,'At least 384 MiB per GPU. CPU weights use FP32.')+'</div>'+
 '<label>Attention<select data-load="attention"><option value="eager">Eager</option><option value="sdpa">PyTorch SDPA</option></select></label></div>'+
 '<div class="load-group"><b>Layer placement</b><p>Split layers automatically by free memory or preview to assign layers and devices yourself.</p>'+
 '<button type="button" data-preview>Preview memory &amp; layers</button><div class="layer-preview" aria-live="polite"></div></div></div>'+
 '<button type="button" data-defaults>Reset load settings</button></details></div>'
}
function syncLoad(panel){
 const field=k=>panel.querySelector('[data-load='+k+']')
 const cpu=field('device').value==='cpu',scratch=panel.querySelector('.hf-options').hidden
 panel.querySelector('[data-gpu]').hidden=cpu
 for(const el of panel.querySelectorAll('[data-load]'))el.disabled=!!el.closest('.hf-options[hidden],[data-gpu][hidden]')
 panel.parentElement.querySelector('.load-fallback').hidden=scratch||cpu
 const context=field('context')
 for(const slider of panel.querySelectorAll('[data-slider]')){
  const el=field(slider.dataset.slider)
  if(el===context)slider.max=context.max||Math.max(32768,+context.value||0)
  slider.value=el.value||slider.min
 }
 for(const chip of panel.querySelectorAll('[data-length]')){
  chip.disabled=!!context.max&&+chip.dataset.length>+context.max
  chip.setAttribute('aria-pressed',chip.dataset.length===context.value)
 }
 panel.querySelector('[data-overview]').textContent=[cpu?'CPU only':'Prefer GPU',scratch?'':Number(context.value).toLocaleString()+' context','Batch '+field('batch').value].filter(Boolean).join(' · ')
}
function readLoad(root,scratch=false){
 const settings={}
 for(const el of root.querySelectorAll('[data-load]')){
  if(el.disabled)continue
  if(scratch&&el.closest('.hf-options'))continue
  if(!el.checkValidity()){
   el.closest('details').open=true
   el.reportValidity()
   throw Error('Check the load settings.')
  }
  if(el.tagName==='SELECT'){
   if(el.selectedIndex)settings[el.dataset.load]=el.value
  }else if(el.value!==el.defaultValue)settings[el.dataset.load]=el.valueAsNumber
 }
 return settings
}
function clearPreview(panel){
 panel.oninput=null
 panel.plan=null
 panel.querySelector('.layer-preview').replaceChildren()
 panel.querySelector('[data-load=context]').removeAttribute('max')
 syncLoad(panel)
}
function modelEstimate(m,node,cfg,cpu){
 const g=node.gpus?.[0],bytes=cpu||cfg.precision==='float32'?4:2
 const h=m.hidden,q=m.heads*m.dim,k=m.kv*m.dim
 const weights=bytes*(2*h*(q+k)+3*h*m.width+2*h)
 const cache=2*cfg.context*k*bytes
 const adapter=m.adapter?32*(2*h+q+k):0
 const embed=m.vocab*h*bytes
 const full=weights*m.layers+embed*(m.tied?1:2)+h*bytes
 const workspace=Math.min(cfg.context,cfg.batch)*cfg.context*m.heads*12
 return {name:node.name,device:cpu?'CPU':g.name,free:cpu?null:Math.max(0,g.total-g.used)*1048576,
  layerBytes:weights+cache+adapter,firstBytes:embed,lastBytes:embed+h*bytes+m.vocab*8,workspace,full,cache}
}
function bindPreview(root,source){
 const panel=root.querySelector('.load-options'),box=panel.querySelector('.layer-preview')
 panel.source=source
 syncLoad(panel)
 panel.addEventListener('invalid',()=>{panel.open=true},true)
 panel.addEventListener('input',e=>{
  const key=e.target.dataset.slider
  if(key)panel.querySelector('[data-load='+key+']').value=key==='threads'&&e.target.value==='0'?'':e.target.value
  syncLoad(panel)
 })
 panel.addEventListener('click',e=>{
  if(e.target.dataset.length){
   const input=panel.querySelector('[data-load=context]')
   input.value=e.target.dataset.length
   input.dispatchEvent(new Event('input',{bubbles:true}))
  }
  if(e.target.hasAttribute('data-defaults')){
   for(const el of panel.querySelectorAll('[data-load]')){
    if(el.tagName==='SELECT')el.selectedIndex=0
    else el.value=el.defaultValue
   }
   panel.parentElement.querySelector('[data-fallback]').checked=false
   clearPreview(panel)
  }
 })
 const button=panel.querySelector('[data-preview]')
 button.onclick=async()=>{
  if(demo)return
  clearPreview(panel)
  button.disabled=true
  box.textContent='Reading model configuration...'
  try{
   const request=source(),key=JSON.stringify(request)
   if(!request.pins.length)throw Error('Select computers first.')
   const meta=await api('chat:preview',request)
   if(demo||key!==JSON.stringify(source()))throw Error('Selection changed. Preview again.')
   const nodes=request.pins.map(pin=>real.find(n=>n.pin===pin))
   if(nodes.some(n=>!n))throw Error('Refresh the worker list.')
   const context=panel.querySelector('[data-load=context]')
   context.max=meta.context
   context.value=Math.min(Number(context.value)||4096,meta.context)
   box.innerHTML='<p><b>'+Number(meta.layers)+' layers</b> &middot; '+Number(meta.context).toLocaleString()+' token limit</p>'+
    '<button type="button" data-max>Use model limit</button>'+
    '<label>Layer placement<select data-mode><option>Automatic</option><option>Manual</option></select></label>'+
    nodes.map(n=>'<section><strong>'+esc(n.name)+'</strong><label>Device<select data-target><option>'+esc(n.gpus?.[0]?.name||'CPU')+'</option>'+(n.gpus?.length?'<option>CPU</option>':'')+'</select></label>'+
    '<label>Layers<input type="number" min="1" max="'+Number(meta.layers)+'" data-count></label><p></p></section>').join('')+
    '<b data-total></b><p data-warning></p><small>Estimates exclude runtime overhead. Each server stages the full model in RAM. Launch checks actual weights and GPU availability. Membership changes use automatic placement.</small>'
   const rows=[...box.querySelectorAll('section')],mode=box.querySelector('[data-mode]')
   const fmt=v=>(v/1073741824).toFixed(2)+' GiB'
   function update(){
    const value=k=>panel.querySelector('[data-load='+k+']').value
    const cfg={context:+value('context'),precision:value('precision'),batch:+value('batch')}
    const manual=mode.selectedIndex===1,counts=[],layout=[]
    const devices=rows.map((row,i)=>{
     const target=row.querySelector('select'),input=row.querySelector('input')
     if(!target.disabled)target.manualIndex=target.selectedIndex
     target.disabled=!manual||value('device')==='cpu'||target.options.length===1
     if(!target.disabled)target.selectedIndex=target.manualIndex??0
     input.disabled=!manual
     const cpu=value('device')==='cpu'||!nodes[i].gpus?.length||manual&&target.selectedIndex===1
     if(target.disabled)target.selectedIndex=cpu?target.options.length-1:0
     counts.push(+input.value)
     layout.push({pin:nodes[i].pin,count:+input.value,cpu})
     return modelEstimate(meta,nodes[i],cfg,cpu)
    })
    let stages,warning=''
    try{stages=planLayers(devices,meta.layers,true,+value('reserve'),manual?counts:undefined)}
    catch(e){warning=e.message}
    let total=0
    rows.forEach((row,i)=>{
     const d=devices[i],stage=stages?.find(s=>s.index===i)
     const count=manual?counts[i]:stage?stage.layers[1]-stage.layers[0]:Math.floor(meta.layers/rows.length)+(i<meta.layers%rows.length?1:0)
     if(!manual)row.querySelector('input').value=count
     total+=count
     const used=stage?.estimated??(d.layerBytes*count+d.workspace+(i===0?d.firstBytes:0)+(i===rows.length-1?d.lastBytes:0))
     const n=nodes[i],ram=n.total-n.used
     const details=row.querySelector('p')
     details.replaceChildren()
     function metric(label,amount,available){
      const line=document.createElement('span')
      line.textContent=label+' '+fmt(amount)
      details.append(line)
      if(Number.isFinite(available)){
       const bar=document.createElement('meter')
       bar.min=0;bar.max=Math.max(1,available);bar.value=amount
       bar.high=bar.max*0.9;bar.optimum=0
       bar.setAttribute('aria-label',label)
       details.append(bar)
       const note=document.createElement('small')
       note.textContent=fmt(available)+' free'+(amount>available?' (over capacity)':'')
       details.append(note)
      }
     }
     if(stage)details.append('Layers '+(stage.layers[0]+1)+' to '+stage.layers[1])
     if(d.free===null)metric('CPU RAM',used,ram)
     else metric('VRAM',used,d.free)
     metric('KV cache included',count*d.cache)
     if(stage?.reserve)metric('VRAM held back',stage.reserve)
     metric('Startup RAM',d.full,ram)
    })
    box.querySelector('[data-total]').textContent=total+' / '+meta.layers+' layers'+(!manual&&!stages?' (even split example)':'')
    box.querySelector('[data-warning]').textContent=warning
    panel.plan={key,layout:manual?layout:undefined,total,layers:meta.layers}
   }
   syncLoad(panel)
   panel.oninput=update
   box.querySelector('[data-max]').onclick=()=>{context.value=context.max;syncLoad(panel);update()}
   update()
  }catch(e){box.textContent=e.message}
  finally{button.disabled=false}
 }
}
function loadOptions(root,scratch=false){
 const panel=root.querySelector('.load-options')
 if(!scratch&&panel.plan){
  if(panel.plan.key!==JSON.stringify(panel.source()))throw Error('Selection changed. Preview again or reset load settings.')
  panel.oninput()
  const {layout,total,layers}=panel.plan
  if(layout&&total!==layers)throw Error('Assign exactly '+layers+' layers.')
  return {layout,settings:readLoad(root)}
 }
 return {settings:readLoad(root,scratch)}
}
function chatSource(){
 const adapter=$('chatAdapter').value,pins=chatPins()
 if(adapter!=='installed')return {pins,adapter,repo:$('chatRepo').value.trim()}
 const value=$('chatCached').value
 if(value.startsWith('trained:'))return {pins,adapter:value.slice(8)}
 const [repo,localRevision]=value.split('@')
 return {pins,repo,localRevision}
}
$('chatLoad').innerHTML=loadControls(false,true)
bindPreview($('chatLoad'),chatSource)
function trainedOption(m,label,value){
 const option=new Option(label,value)
 if(m.format)option.dataset.scratch='yes'
 return option
}
function scratchSelected(){
 const source=$('chatAdapter')
 return !!(source.value==='installed'?$('chatCached'):source).selectedOptions[0]?.dataset.scratch
}
function showChat(){
 const visible=page==='Chat'
 $('chatPane').hidden=!visible||demo
 if(visible&&!demo)populateNodes()
}
function populateNodes(){
 const panel=$('chatLoad').querySelector('details')
 const scratch=scratchSelected()
 $('chatLoad').querySelector('.hf-options').hidden=scratch
 syncLoad(panel)
 const eligible=real.filter(n=>state(n)==='Idle'&&n.chatPipeline&&(!scratch||n.scratchChat))
 const html=eligible.map(n=>'<label class="pick"><input type="checkbox" value="'+esc(n.pin)+'" '+(chatSelection.has(n.pin)?'checked':'')+'>'+esc(n.name)+' · '+esc(n.gpus?.[0]?.name||'CPU')+' '+memoryLabel(n)+'</label>').join('')
 const markup=html||'<p>No compatible idle computers. Pair an updated agent in Cluster.</p>'
 const focus=$('chatNodes').contains(document.activeElement)?document.activeElement.value:null
 if($('chatNodes').dataset.markup!==markup){
  $('chatNodes').innerHTML=markup; $('chatNodes').dataset.markup=markup
  if(focus)[...$('chatNodes').querySelectorAll('input')].find(box=>box.value===focus)?.focus({preventScroll:true})
 }
 if(panel.plan&&panel.plan.key!==JSON.stringify(chatSource()))clearPreview(panel)
 const count=eligible.filter(n=>chatSelection.has(n.pin)).length
 $('host').textContent=count>1?'Load across computers':'Load model'
 const cached=$('chatAdapter').value==='installed'
 if(cached&&cacheTargets!==JSON.stringify(chatPins()))scanChatModels()
 $('host').disabled=count===0||(cached&&!$('chatCached').value)
}
function chatPins(){
 return [...document.querySelectorAll('#chatNodes input:checked')].map(b=>b.value).sort()
}
let cacheTargets,cacheRequest=0
async function scanChatModels(){
 if(demo||!can('models')||!can('host'))return
 const request=++cacheRequest,pins=chatPins(),list=$('chatCached'),info=$('chatCacheInfo')
 cacheTargets=JSON.stringify(pins)
 const previous=list.value
 list.replaceChildren(new Option('Choose an installed model',''))
 list.disabled=$('host').disabled=true
 info.textContent='Checking installed models…'
 try{
  const pin=pins[0]||real[0]?.pin
  if(!pin){info.textContent='Pair a computer to browse installed models.';return}
  const trained=await api('chat:adapters')
  if(request!==cacheRequest||demo)return
  for(const m of trained)list.add(trainedOption(m,m.title||m.repo,'trained:'+m.id))
  if(trained.length){
   list.disabled=false
   list.value=previous
   if(!list.value)list.selectedIndex=0
   populateNodes()
  }
  const store=await api('models:settings',{pin})
  if(request!==cacheRequest||demo)return
  if(!store.pin&&!pins.length){
   info.textContent='Select computers below to see their installed models.'
   return
  }
  const inventories=await Promise.all((store.pin?[store.pin]:pins).map(async pin=>{
   const {rows}=await api('models:list',{pin})
   if(!Array.isArray(rows))throw Error('Update the worker to list installed models.')
   return new Set(rows.flatMap(m=>m.revisions.map(rev=>m.repo+'@'+rev)))
  }))
  if(request!==cacheRequest||demo)return
  const keys=[...inventories[0]].filter(key=>inventories.every(set=>set.has(key))).sort()
  for(const key of keys){
   const [repo,rev]=key.split('@')
   list.add(new Option(repo+' · '+rev.slice(0,12),key))
  }
  if(keys.includes(previous))list.value=previous
  list.disabled=!keys.length&&!trained.length
  info.textContent=(store.pin?'Shared library on '+store.name:'Available on all selected computers')+
   (keys.length||trained.length?'':' · No runnable models found.')
  populateNodes()
 }catch(e){if(request===cacheRequest)info.textContent=e.message}
}
$('chatRescan').onclick=scanChatModels
$('chatCached').onchange=populateNodes
$('chatNodes').onchange=e=>{
 const box=e.target
 if(box.checked)chatSelection.add(box.value);else chatSelection.delete(box.value)
 populateNodes()
}
function paintChat(s){
 chatState=s
 const live=!!s.active,ready=s.status==='Ready',writing=s.status==='Generating'
 $('chatSetup').hidden=live;$('hosted').hidden=!live
 $('chatStatus').textContent=(s.status||'Unloaded')+(s.tokens?' · '+s.tokens+' tokens':'')+(s.recoveries?' · '+s.recoveries+' redistribution attempts':'')
 $('hostName').textContent=s.modelName||s.trained?.title||s.repo||''
 const cfg=s.settings||{}
 $('chatConfig').textContent=live?[s.layout&&(s.manualActive?'Manual placement':'Automatic redistribution'),s.contextLimit&&s.contextLimit+' token context','Batch '+(s.promptBatch||cfg.batch||32),cfg.threads&&cfg.threads+' threads',cfg.device==='cpu'?'CPU only':s.trained?s.devices?.[0]:cfg.precision||'Auto precision',!s.trained&&(cfg.attention||'eager'),!s.trained&&cfg.device!=='cpu'&&(cfg.reserve||10)+'% VRAM reserve'].filter(Boolean).join(' \u00b7 '):''
 $('chatSaved').textContent=s.savedAt?(s.restored?'Restored · ':'')+'Saved to disk at '+new Date(s.savedAt).toLocaleTimeString():''
 $('stages').innerHTML=stageDetails(s.stages||[])
 $('chatError').textContent=s.reason||s.storageWarning||''
 $('clearChat').disabled=!ready||!s.messages.length
 $('sendChat').disabled=!ready;$('sendChat').hidden=writing;$('stopReply').hidden=!writing
 const box=$('messages'),atEnd=box.scrollHeight-box.clientHeight-box.scrollTop<65
 const html=s.messages.map(m=>'<section class="'+m.role+'"><small>'+(m.role==='user'?'You':'Assistant')+'</small>'+esc(m.content||'…')+'</section>').join('')||
 '<p>'+(live?(ready?'Model ready. Send a message to begin.':writing?'Processing prompt…':'Preparing the model on your computers…'):'Select one or more computers to host a model. Chat uses real workers only.')+'</p>'
 if(box.innerHTML!==html){box.innerHTML=html;if(atEnd)box.scrollTop=box.scrollHeight}
}
async function chatAction(op,data={}){
 const version=++chatVersion
 clearTimeout(chatTimer)
 try{
  const s=await api('chat:'+op,{id:chatState.id,...data})
  if(version!==chatVersion)return
  paintChat(s)
  if(op==='send')$('prompt').value=''
  if(op==='unload')refresh()
 }catch(e){
  if(version!==chatVersion)return
  $('chatError').textContent=e.message
  if(page==='Chat'&&(op==='state'||chatState.active))chatTimer=setTimeout(()=>chatAction('state'),2000)
  return
 }
 if(page==='Chat'&&chatState.active)
  chatTimer=setTimeout(()=>chatAction('state'),chatState.status==='Generating'?220:2000)
}
async function visitChat(){
 if(demo)return
 if(selected.size)chatSelection=new Set(selected)
 populateNodes()
 await chatAction('state')
 if(!can('host'))return
 try{
  const adapters=can('models')?[]:await api('chat:adapters').catch(e=>{$('chatError').textContent=e.message;return []})
  const previous=$('chatAdapter').value
  $('chatAdapter').replaceChildren(new Option('Hugging Face base model',''),...adapters.map(a=>trainedOption(a,(a.title||a.repo)+' · '+new Date(a.date).toLocaleString(),a.id)))
  if(can('models'))$('chatAdapter').add(new Option('Installed models','installed'),1)
  $('chatAdapter').value=previous
  if(!$('chatAdapter').value)$('chatAdapter').selectedIndex=0
  $('chatAdapter').onchange()
 }catch(e){$('chatError').textContent=e.message}
}
$('chatAdapter').onchange=()=>{
 ++cacheRequest
 cacheTargets=undefined
 $('chatInstalled').hidden=$('chatAdapter').value!=='installed'
 $('chatOnline').hidden=!!$('chatAdapter').value
 $('chatMatches').hidden=true
 populateNodes()
}
$('chatRepo').addEventListener('input',()=>clearPreview($('chatLoad').querySelector('details')))
$('chatLookup').onclick=async()=>{
 const results=$('chatMatches')
 $('chatError').textContent='Searching…'
 try{
  const ids=await api('hub',{query:$('chatRepo').value})
  results.replaceChildren(new Option('Choose a checkpoint',''),...ids.map(id=>new Option(id,id)))
  results.hidden=!ids.length;$('chatError').textContent=ids.length?'':'No results. Paste an owner/model ID.'
 }catch{$('chatError').textContent='Search unavailable. Paste the repository ID.'}
}
$('chatMatches').onchange=()=>{if($('chatMatches').value){$('chatRepo').value=$('chatMatches').value;populateNodes()}}
$('host').onclick=()=>{
 if(demo)return
 try{
  const options=loadOptions($('chatLoad'),scratchSelected())
  return chatAction('load',{...chatSource(),...options,allowCPU:$('chatCpu').checked})
 }catch(e){$('chatError').textContent=e.message}
}
$('sendForm').onsubmit=e=>{
 e.preventDefault()
 if(chatState.status==='Ready'&&$('prompt').value.trim())chatAction('send',{text:$('prompt').value,temperature:Number($('temperature').value),maxTokens:Number($('maxTokens').value)})
}
$('prompt').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('sendForm').requestSubmit()}}
$('unload').onclick=()=>chatAction('unload')
$('clearChat').onclick=()=>chatAction('clear')
$('stopReply').onclick=()=>chatAction('stop')
const chatTab=document.querySelector('[data-page="Chat"]')
