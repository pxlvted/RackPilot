function showTrainingLog(initial,card=false){
 modal('Training logs - '+initial.name,'<p id="trainingState" role="status"></p><pre id="log"></pre>')
 const output=$('log'),state=$('trainingState')
 const open=()=>dialog.open&&output.isConnected&&!demo
 async function update(run){
  if(!open())return
  try{
   if(!run)run=card?(await api('cards:list')).cards.find(c=>c.id===initial.id):await api('progress')
   if(!open())return
   if(run?.id!==initial.id){state.textContent='Run no longer available';return}
   state.textContent=[run.status,run.reason,run.storageWarning].filter(Boolean).join(' - ')
   const lines=[...(run.log||[]),...(run.trainingLog||[])].sort()
   const value=lines.join('\n')||('Step '+(run.step||0)+' / '+(run.steps||'?'))
   if(value!==output.textContent){
    const bottom=output.scrollHeight-output.scrollTop<=output.clientHeight+16
    output.textContent=value
    if(bottom)output.scrollTop=output.scrollHeight
   }
   if(!run.active)return
  }catch{state.textContent='Reconnecting to dashboard...'}
  if(open())setTimeout(()=>update(),2000)
 }
 update(initial)
}
const selected=new Set()
function memoryLabel(n){
 const g=n.gpus?.[0]
 return Number.isFinite(g?.total)&&Number.isFinite(g.used)?(Math.max(0,g.total-g.used)/1024).toFixed(1)+' GiB free':''
}
function stageDetails(stages){
 const fmt=v=>(v/1024**3).toFixed(2)+' GiB'
 return stages.map(d=>{
  const memory=d.free===null?'CPU fallback':fmt(d.estimated)+' estimated · '+fmt(d.free)+' free at launch'
  const bar=d.free===null?'':'<div class="bar"><div style="width:'+Math.min(100,d.estimated/d.free*100)+'%"></div></div>'
  return '<div class="assignment"><b>'+esc(d.name)+'</b> · '+esc(d.device)+'<br>Layers '+(d.layers[0]+1)+'–'+d.layers[1]+' · '+(d.layers[1]-d.layers[0])+' total'+bar+'<span>'+memory+'</span></div>'
 }).join('')
}
let latest={},preview={}
function available(n){return state(n)==='Idle'&&(demo||n.sharedTraining)}
function picker(n,i){
 const text='<small>NODE / '+String(i+1).padStart(2,'0')+'</small>'
 if(page!=='Cluster'||!can('train'))return text
 return '<label class="pick" title="'+(available(n)?'Include in shared training':state(n)==='Idle'?'Upgrade the agent':'Only idle computers can join')+'"><input type="checkbox" aria-label="Select '+esc(n.name)+'" ' +(available(n)?'':'disabled')+'>'+text+'</label>'
}
function team(visible=visibleNodes(demo?samples:real)){
 const all=demo?samples:real
 for(const pin of selected)if(!all.some(n=>n.pin===pin&&available(n)))selected.delete(pin)
 const idle=visible.filter(available)
 const hidden=selected.size-idle.filter(n=>selected.has(n.pin)).length
 $('team').hidden=page!=='Cluster'||!selected.size
 $('team').querySelector('b').textContent=selected.size+' selected for training'
 $('hint').textContent=hidden?hidden+' hidden by filters':''
 $('selectIdle').hidden=page!=='Cluster'||(!selected.size&&!idle.length)
 $('selectIdle').textContent=selected.size?'Clear selection':visible.length<all.length?'Select visible idle':'Select idle for training'
 $('selectIdle').disabled=!selected.size&&!idle.length
 $('train').textContent=selected.size>1?'Train together':'Train model'
 $('train').disabled=selected.size===0||(!demo&&latest.active)
 const r=demo?preview:latest
 $('training').hidden=!r.id||!(page==='Workloads'||(page==='Cluster'&&(r.active||demo)))
 if($('training').hidden)return
 $('training').innerHTML='<div class="row"><b>'+esc(r.name)+' · '+esc(r.status)+'</b>'+(r.active?'<button id="cancelTraining">Stop training</button>':'')+'</div><p>'+r.names.map(esc).join(' + ')+' · Step '+r.step+' / '+r.steps+(r.loss!=null?' · Loss '+r.loss.toFixed(4):'')+'</p><progress value="'+r.step+'" max="'+r.steps+'"></progress>'+(r.devices?'<p>'+esc(r.repo||'')+' '+r.devices.map(esc).join(' · ')+'</p>':'')+(r.storageWarning?'<p>'+esc(r.storageWarning)+'</p>':'')+(r.reason?'<p>'+esc(r.reason)+'</p>':'')+(r.file?'<p>Saved model</p><code>'+esc(r.file)+'</code>':'')
 if(!demo){
  const logs=document.createElement('button')
  logs.textContent='View logs'
  logs.onclick=()=>showTrainingLog(r)
  $('training').querySelector('.row').append(logs)
 }
 if(r.stages){
  const summary=$('training').querySelector('progress + p')
  if(summary)summary.innerHTML=esc(r.name||r.repo)+' · Automatic placement'
  summary?.insertAdjacentHTML('afterend','<div class="assignments">'+stageDetails(r.stages)+'</div>')
 }
 if(r.active&&r.savedAt)$('training').insertAdjacentHTML('beforeend','<p>'+(r.restored?'Restored from disk · ':'')+'Step '+Number(r.step)+' saved to disk at '+new Date(r.savedAt).toLocaleTimeString()+' · '+Number(r.recoveries||0)+' redistribution attempts</p>')
 if($('cancelTraining'))$('cancelTraining').onclick=async()=>{latest=await api('cancel',{id:r.id});team();refresh()}
}
$('grid').onchange=e=>{
 if(!e.target.matches('.pick input'))return
 const pin=e.target.closest('article').dataset.id
 if(e.target.checked)selected.add(pin);else selected.delete(pin)
 team()
}
$('selectIdle').onclick=()=>{
 if(selected.size)selected.clear();else visibleNodes(demo?samples:real).filter(available).forEach(n=>selected.add(n.pin))
 render()
}
$('train').onclick=()=>{
 const pins=[...selected],names=pins.map(pin=>(demo?samples:real).find(n=>n.pin===pin).name)
 modal('Train one model','<p>'+names.map(esc).join(' + ')+'</p><p>'+(demo?'Preview only. No model or file will be created.':'Requires PyTorch on every node. Each worker receives a different part of your text. Keep the controller running.')+'</p><label>Model name<input id="modelName" required maxlength="80" value="Cluster language model"></label><label>Training text<textarea id="corpus" required></textarea></label><label>Or import a UTF-8 text file (up to 3 MB)<input id="upload" type="file" accept=".txt,text/plain"></label><label>Training steps<input type="number" id="steps" min="1" max="500000" required value="100"></label>',demo?'Preview run':pins.length===1?'Start training':'Start shared training',async()=>{
 const text=$('corpus').value,steps=Number($('steps').value),name=$('modelName').value
 const chatTraining=$('method').value==='chat',hf=chatTraining||$('method').value==='hf'
 if(!chatTraining&&new TextEncoder().encode(text).length<49*pins.length)throw Error('Add at least 49 bytes of text per computer')
 const options=hf?{chatTraining,repo:$('repo').value.trim(),allowCPU:$('allowCPU').checked}:{}
 if(hf&&!demo&&real.some(n=>pins.includes(n.pin)&&!n.hfPipeline))throw Error('Update join-cluster.js on every selected computer first.')
 if(hf&&!options.repo.includes('/'))throw Error('Select a repository or paste an owner/model ID')
 if(demo)preview={id:'demo',name,names,steps,step:steps,status:'Demo preview · simulated'}
 else latest=await api('train',{name,text,steps,pins,...options})
 selected.clear()
 render()
 })
 setupHub(pins)
 $('corpus').value='The cluster wakes at dawn. Each computer learns from a different page, and together they tell a story.\n'.repeat(Math.max(4,pins.length))
 $('upload').onchange=async e=>{
 const f=e.target.files[0];if(!f)return
 if(f.size>3000000){$('error').textContent='Choose a smaller file';$('corpus').value='';return}
 $('corpus').value=await f.text();$('corpus').dispatchEvent(new Event('input'));$('error').textContent=''
 }
}
async function progress(){
 try{const was=latest.active;latest=await api('progress');team();if(was&&!latest.active)refresh()}catch{}
 setTimeout(progress,latest.active?900:5000)
}
if(can('train'))progress()

function setupHub(pins){
 const nodes=(demo?samples:real).filter(n=>pins.includes(n.pin))
 const memory=nodes.map(n=>esc(n.name)+' · '+(memoryLabel(n)||'VRAM unknown')).join('<br>')
 const explain=$('body').querySelectorAll('p')[1],original=explain.textContent
 explain.insertAdjacentHTML('beforebegin',`<label>Training method<select id="method"><option value="small">Small GRU · from scratch</option><option value="hf">Hugging Face · sharded LoRA</option></select></label>
 <div id="hfOptions" hidden>
 <p>Layers are assigned automatically using free VRAM at launch. Training reserves extra space for gradients and optimizer state.</p><p>${memory}</p>
 <label>Search the Hub or paste an owner/model ID</label>
 <div class="row"><input id="repo" value="Qwen/Qwen2.5-0.5B" autocomplete="off" aria-label="Hugging Face model"><button type="button" id="lookup">Search</button></div>
 <select id="results" hidden aria-label="Search results"></select>
 <p id="hubStatus"></p><p>Unquantized Llama, Mistral, Qwen2 and Qwen3 text models with safetensors. Each worker downloads the base weights. Check model terms and available RAM first.</p>
 <label class="pick"><input type="checkbox" id="allowCPU">Allow CPU workers when CUDA is unavailable</label>
 </div>`)
 $('method').add(new Option('Chat assistant · teach replies with LoRA','chat'),0)
 $('method').value='small'
 const corpus=$('corpus'),drafts={},base='Qwen/Qwen2.5-1.5B-Instruct'
 let previous='small'
 corpus.insertAdjacentHTML('afterend','<small id="replyCount" hidden></small>')
 corpus.oninput=()=>{
  if($('method').value!=='chat')return
  let replies=0
  for(const line of corpus.value.split('\n')){
   if(/^Assistant:/i.test(line))replies++
   if(line.trimStart().startsWith('{')){
    try{replies+=JSON.parse(line).messages.filter(m=>m.role==='assistant').length}catch{}
   }
  }
  $('replyCount').textContent=replies+' replies · One step per reply. Start with one pass.'
  $('steps').value=replies||1
 }
 $('method').onchange=()=>{
  const mode=$('method').value,chat=mode==='chat',hf=mode!=='small'
  drafts[previous]={text:corpus.value,steps:$('steps').value,repo:$('repo').value,name:$('modelName').value}
  const draft=drafts[mode]
  previous=mode
  corpus.value=draft?.text??(chat?'':drafts.small.text)
  $('steps').value=draft?.steps??100
  $('repo').value=draft?.repo??(chat?base:'Qwen/Qwen2.5-0.5B')
  $('upload').value=''
  $('upload').accept=chat?'.txt,.jsonl,text/plain':'.txt,text/plain'
  $('replyCount').hidden=!chat
  corpus.placeholder=chat?'User: How do I pause a print?\nAssistant: Open the printer menu and choose Pause.':''
  if(chat){corpus.oninput();if(draft)$('steps').value=draft.steps}
  $('hfOptions').hidden=!hf
  $('modelName').value=draft?.name??(chat?'My chat assistant':hf?'LoRA fine-tune':'Cluster language model')
  if(chat){
   explain.textContent=(demo?'Preview only. ':'')+'Use an Instruct model. Paste User: and Assistant: pairs on separate lines or import JSONL with a messages array. Keep each conversation within 512 tokens. Only replies are scored. After training, open Chat → Installed models.'
   return
  }
  explain.textContent=hf&&!demo?'Requires PyTorch, Transformers and Accelerate on each node. Saves the LoRA adapter on each participating worker.':original
 }
 $('lookup').onclick=async()=>{
  const status=$('hubStatus'),results=$('results'),repo=$('repo')
  status.textContent='Searching…';results.hidden=true
  try{
   const ids=await api('hub',{query:repo.value.trim()})
   results.replaceChildren(new Option('Choose a result…',''),...ids.map(id=>new Option(id,id)))
   results.hidden=!ids.length
   status.textContent=ids.length?'Compatibility is checked when training starts.':'No results. You can enter an exact ID.'
   results.onchange=()=>{if(results.value)repo.value=results.value}
  }catch{status.textContent='Search unavailable. Enter the full repository ID directly.'}
 }
}
