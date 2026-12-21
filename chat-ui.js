let chatState={messages:[]},chatVersion=0,chatTimer,chatSelection=new Set()
function showChat(){
 const visible=page==='Chat'
 $('chatPane').hidden=!visible||demo
 $('toggle').hidden=visible&&!demo
 if(visible){
  $('training').hidden=true
  if(!demo)populateNodes()
 }else $('training').hidden=false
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
 $('host').disabled=count===0
}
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
 $('hostName').textContent=(s.repo||'')+(s.adapter?' + LoRA':'')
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
  const adapters=await api('chat:adapters')
  const previous=$('chatAdapter').value
  $('chatAdapter').replaceChildren(new Option('Hugging Face base model',''),...adapters.map(a=>new Option(a.repo+' · '+new Date(a.date).toLocaleString(),a.id)))
  $('chatAdapter').value=previous
  if(!$('chatAdapter').value)$('chatAdapter').selectedIndex=0
  $('chatAdapter').onchange()
 }catch(e){$('chatError').textContent=e.message}
}
$('chatAdapter').onchange=()=>{$('chatRepo').disabled=$('chatLookup').disabled=!!$('chatAdapter').value;$('chatMatches').hidden=true}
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
$('host').onclick=()=>chatAction('load',{pins:[...document.querySelectorAll('#chatNodes input:checked')].map(b=>b.value),repo:$('chatRepo').value.trim(),adapter:$('chatAdapter').value,allowCPU:$('chatCpu').checked})
$('sendForm').onsubmit=e=>{
 e.preventDefault()
 if(chatState.status==='Ready'&&$('prompt').value.trim())chatAction('send',{text:$('prompt').value,temperature:Number($('temperature').value),maxTokens:Number($('maxTokens').value)})
}
$('prompt').onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('sendForm').requestSubmit()}}
$('unload').onclick=()=>chatAction('unload')
$('clearChat').onclick=()=>chatAction('clear')
$('stopReply').onclick=()=>chatAction('stop')
const chatTab=document.querySelector('[data-page="Chat"]')

$('openChat').onclick=()=>chatTab.click()
