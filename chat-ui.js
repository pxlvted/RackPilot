let chatState={messages:[]},chatVersion=0,chatTimer,chatSelection=new Set()
function showChat(){
 const visible=page==='Chat'
 $('chatPane').hidden=!visible||demo
 if(visible&&!demo)populateNodes()
}
function populateNodes(){
 const eligible=real.filter(n=>state(n)==='Idle'&&n.chatPipeline)
 const html=eligible.map(n=>'<label class="pick"><input type="checkbox" value="'+esc(n.pin)+'" '+(chatSelection.has(n.pin)?'checked':'')+'>'+esc(n.name)+' · '+esc(n.gpus?.[0]?.name||'CPU')+' '+memoryLabel(n)+'</label>').join('')
 const markup=html||'<p>No compatible idle computers. Pair an updated agent in Cluster.</p>'
 const focus=$('chatNodes').contains(document.activeElement)?document.activeElement.value:null
 if($('chatNodes').dataset.markup!==markup){
  $('chatNodes').innerHTML=markup; $('chatNodes').dataset.markup=markup
  if(focus)[...$('chatNodes').querySelectorAll('input')].find(box=>box.value===focus)?.focus({preventScroll:true})
 }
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
  for(const m of trained)list.add(new Option(m.title||m.repo,'trained:'+m.id))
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
  $('chatAdapter').replaceChildren(new Option('Hugging Face base model',''),...adapters.map(a=>new Option((a.title||a.repo)+' · '+new Date(a.date).toLocaleString(),a.id)))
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
$('chatLookup').onclick=async()=>{
 const results=$('chatMatches')
 $('chatError').textContent='Searching…'
 try{
  const ids=await api('hub',{query:$('chatRepo').value})
  results.replaceChildren(new Option('Choose a checkpoint',''),...ids.map(id=>new Option(id,id)))
  results.hidden=!ids.length;$('chatError').textContent=ids.length?'':'No results. Paste an owner/model ID.'
 }catch{$('chatError').textContent='Search unavailable. Paste the repository ID.'}
}
$('chatMatches').onchange=()=>{if($('chatMatches').value)$('chatRepo').value=$('chatMatches').value}
$('host').onclick=()=>{
 const adapter=$('chatAdapter').value,options={pins:chatPins(),allowCPU:$('chatCpu').checked}
 if(adapter==='installed'){
  if($('chatCached').value.startsWith('trained:'))return chatAction('load',{...options,adapter:$('chatCached').value.slice(8)})
  const [repo,localRevision]=$('chatCached').value.split('@')
  if(localRevision)return chatAction('load',{...options,repo,localRevision})
  return
 }
 return chatAction('load',{...options,repo:$('chatRepo').value.trim(),adapter})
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
