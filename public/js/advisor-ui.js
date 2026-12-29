;(()=>{
 const root=$('advisor')
 root.innerHTML=`
 <section class="talk">
  <div class="barTop"><select id="threads" aria-label="Conversation"></select>
   <button id="newThread">${icon('plus')}New</button><button id="removeThread" aria-label="Delete conversation" title="Delete conversation">${icon('trash-2')}</button></div>
  <div id="transcript" role="log"></div>
  <form id="compose">
   <textarea id="question" rows="3" maxlength="8000" placeholder="Ask about a server, an alert or a troubleshooting step..." aria-label="Message"></textarea>
   <div class="barTop"><span id="notice" role="status"></span><button id="cancelAnswer" type="button" hidden>Stop</button>
    <button class="primary" id="askNow">Send ${icon('arrow-up')}</button></div>
  </form>
 </section>
 <aside>
  <section class="providerBox"><div class="barTop">${icon('sparkles')}<h2>AI provider</h2></div>
   <b id="modelName"></b><p id="providerInfo"></p>
   <button id="configureAI" ${account.admin?'':'hidden'}>${icon('settings-2')}Provider settings</button>
  </section>
  <section class="contextBox"><h2>Server context</h2>
   <label for="target">Include with each message</label>
   <select id="target"></select>
   <label class="eventChoice"><input id="withEvents" type="checkbox"> Include recent events</label>
   <p id="scopeNote"></p>
   <button id="previewData">Preview data</button>
   <button id="localReport">${icon('activity')}Local health report</button>
   <p>Local reports stay in this browser. They never call the AI provider.</p>
  </section>
 </aside>`
 const threadPicker=$('threads'),scope=$('target'),box=$('question'),feed=$('transcript')
 let provider,conversation,request,preview,epoch=0,revision=0
 const fleet=()=>demo?samples:real
 const current=()=>fleet().find(n=>n.pin===scope.value)
 const say=message=>$('notice').textContent=message
 function available(){return can('advice')&&provider?.connected}
 function controls(){
  const busy=!!request
  for(const id of ['question','target','threads','newThread','localReport','removeThread','configureAI'])$(id).disabled=busy
  $('withEvents').disabled=busy||!scope.value
  $('previewData').disabled=busy||!scope.value
  $('cancelAnswer').hidden=!busy
  $('askNow').hidden=busy
  $('askNow').disabled=!available()
  $('removeThread').hidden=!conversation
  $('configureAI').hidden=!account.admin||demo
  $('modelName').textContent=demo?'Demo mode':provider?.model||'Local reports only'
  $('providerInfo').textContent=demo?'Simulated replies based on this fleet. No provider is contacted.':!can('advice')?'Ask an administrator for assistant access.':
   available()?'Messages and selected data go to '+new URL(provider.url).host+'. Never enter secrets.':
   account.admin?'Connect a Chat Completions endpoint to ask questions.':'An administrator needs to connect a provider.'
  box.disabled=busy||!available()
  if(!busy)say(available()?'Enter to send. Shift+Enter for a new line.':'AI chat is unavailable. You can still run a local health report.')
 }
 function fillScope(){
  const prev=scope.value
  scope.replaceChildren(new Option('No server data',''),new Option('Fleet summary','fleet'),...fleet().map(n=>new Option(n.name,n.pin)))
  if(prev==='fleet'||fleet().some(n=>n.pin===prev))scope.value=prev
  if(prev!==scope.value||!preview)scope.onchange()
 }
 $('withEvents').onchange=()=>scope.onchange()
 scope.onchange=()=>{
  preview=null
  $('previewData').textContent='Preview data'
  if(!scope.value)$('withEvents').checked=false
  $('withEvents').disabled=!!request||!scope.value
  $('previewData').disabled=!scope.value
  $('scopeNote').textContent=!scope.value?'Only your message and recent chat history are sent.':'Includes server names, readings and job states. No IP fields, login details or log output.'
 }
 function snapshot(){
  const focus=current()
  if(!scope.value)return ''
  if(scope.value&&scope.value!=='fleet'&&!focus)throw Error('Choose a connected server or clear the selection.')
  const all=focus?[focus]:fleet()
  const result={observedAt:points.at(-1)?.time,stale:!demo&&listFailed,total:all.length,
   online:all.filter(n=>matchesFilter(n,'Online')).length,alerts:all.filter(problem).length,
   servers:all.slice().sort((a,b)=>Number(!!problem(b))-Number(!!problem(a))).slice(0,48).map(n=>{
    const [cpu,memory,disk]=usage(n)
    return {name:n.name,os:n.platform,state:n.checking?'Checking':n.delayed?'Delayed':state(n),cpu,memory,disk,uptimeSeconds:n.uptime,alert:problem(n)}
   })}
  if($('withEvents').checked)result.events=events.filter(e=>!focus||focus.name===e.name).slice(0,12)
  return JSON.stringify(result)
 }
 $('previewData').onclick=()=>{
  try{
   preview=snapshot()
   $('previewData').textContent='Refresh preview'
   $('scopeNote').textContent='Snapshot held for the next message. Refresh the preview to update it.'
   modal('Data for your next message','<p>This snapshot will be sent with your question and up to eight previous exchanges.</p><pre>'+esc(JSON.stringify(JSON.parse(preview),null,2))+'</pre>')
  }
  catch(e){say(e.message)}
 }
 function block(kind,text){
  const el=document.createElement('div')
  el.className=kind;el.textContent=text;feed.append(el)
  return el
 }
 function message(text){
  const answer=block('prose','')
  for(const part of text.split(/(```[^]*?```)/g)){
   if(!part.startsWith('```')||!part.endsWith('```')){answer.append(part);continue}
   const raw=part.slice(3,-3)
   const language=raw.match(/^([\w-]+)?\r?\n/)
   const code=raw.slice(language?.[0].length||0).trim()
   const pre=document.createElement('pre')
   pre.textContent=code;answer.append(pre)
   if(can('jobs')&&!demo&&language&&['bash','shell','sh','powershell','cmd'].includes(language[1])&&code.length<=8000){
    const draft=document.createElement('button')
    draft.textContent='Review as job'
    draft.onclick=()=>{
     const host=current()
     if(host&&!can('jobs',host.pin)){say('You cannot run jobs on this server.');return}
     if(!host?.online||host.delayed||host.job?.running){say('Select a specific idle server under Server context to review this job.');return}
     jobEditor(host,code)
    }
    answer.append(draft)
   }
  }
 }
 function paint(){
  feed.replaceChildren()
  if(!conversation){
   const intro=block('startHere','')
   intro.innerHTML=`<span>${icon('sparkles')}</span><h2>What needs investigating?</h2>
    <p>Choose what to share under Server context. You can preview the data before you send.</p>
    <div id="ideas"></div>`
   for(const [glyph,title,prompt] of [
    ['heart-pulse','Triage alerts','Prioritize active alerts and suggest a safe first check for each.'],
    ['hard-drive','Check disk usage','Which disks are under pressure? Suggest read-only commands to investigate.'],
    ['clipboard-list','Plan maintenance','Create a maintenance checklist that avoids interrupting running jobs.']
   ]){
    const button=document.createElement('button')
    button.innerHTML=icon(glyph)+title
    button.onclick=()=>{
     if(!available()){if(account.admin&&!demo)configure();else $('localReport').click();return}
     box.value=prompt;box.focus()
     if(!scope.value)say('Choose Fleet summary or a server to include readings.')
    }
    $('ideas').append(button)
   }
   icons()
  }else for(const turn of conversation.turns){
   block('outgoing',turn.question);message(turn.answer)
  }
  feed.scrollTop=feed.scrollHeight
 }
 $('localReport').onclick=()=>{
  const focus=current(),all=focus?[focus]:fleet()
  if(scope.value&&scope.value!=='fleet'&&!focus){say('Server no longer available. Choose another server.');return}
  const alerts=all.filter(problem)
  const out=block('report','')
  const title=document.createElement('b')
  title.textContent=(demo?'Demo':'Local')+' report / '+new Date().toLocaleTimeString()
  out.append(title)
  const description=document.createElement('p')
  description.textContent=all.length?(listFailed&&!demo?'Last known readings. ':'')+all.filter(n=>matchesFilter(n,'Online')).length+' of '+all.length+' online. '+alerts.length+' need attention.':'No servers connected.'
  out.append(description)
  for(const n of alerts.slice(0,20)){
   const row=document.createElement('button')
   row.textContent=n.name+' / '+problem(n)
   row.onclick=()=>{
    const host=fleet().find(x=>x.pin===n.pin)
    if(host)showOverview(host,()=>showJobs(host))
   }
   out.append(row)
  }
  if(alerts.length>20)out.append('Showing the first 20 alerts.')
  out.scrollIntoView({block:'nearest'})
 }
 function fresh(){
  conversation=null;threadPicker.value='';box.value=''
  paint();controls()
 }
 $('newThread').onclick=()=>{scope.value='';scope.onchange();fresh()}
 async function load(){
  const stamp=++epoch
  const old=provider?.revision
  if(!can('advice')){
   provider=null;threadPicker.replaceChildren(new Option('New conversation',''));fresh();return
  }
  try{
   const config=await api('advisor:info')
   if(stamp!==epoch)return
   provider=config
   if(old!==config.revision)fresh()
   const rows=config.connected?await api('advisor:threads',{revision:config.revision}):[]
   if(stamp!==epoch)return
   threadPicker.replaceChildren(new Option('New conversation',''),...rows.map(r=>new Option(r.title,r.id)))
   if(conversation&&!rows.some(r=>r.id===conversation.id))fresh()
   threadPicker.value=conversation?.id||''
   controls()
  }catch(e){if(stamp===epoch){provider=null;controls();say(e.message)}}
 }
 threadPicker.onchange=async()=>{
  const id=threadPicker.value
  scope.value='';scope.onchange()
  if(!id)return fresh()
  const stamp=++revision
  try{
   const item=await api('advisor:read',{id,revision:provider.revision})
   if(stamp!==revision||id!==threadPicker.value)return
   conversation=item;box.value='';paint();controls()
  }catch(e){threadPicker.value=conversation?.id||'';say(e.message)}
 }
 $('removeThread').onclick=async()=>{
  if(!conversation||!confirm('Delete this conversation?'))return
  try{
   await api('advisor:remove',{id:conversation.id,revision:provider.revision})
   fresh();await load()
  }catch(e){say(e.message)}
 }
 async function configure(){
  if(!account.admin||demo||request)return
  $('userMenu').open=false
  try{
   const config=await api('advisor:info')
   modal('Assistant provider',`<p>Shared by accounts granted assistant access. The controller stores the API key and chats in plain text. Use a trusted endpoint. HTTP sends data unencrypted.</p>
    <label>Chat Completions base URL<input type="url" id="providerUrl" required placeholder="https://api.openai.com/v1"></label>
    <label>Model ID<input id="providerModel" required maxlength="200"></label>
    <label>API key<input type="password" id="providerToken" autocomplete="new-password" placeholder="${config.hasToken?'Leave blank to keep the saved key':'Optional for local endpoints'}"></label>
    <label><input type="checkbox" id="clearToken"> Remove saved key</label>
    <p>Changing the endpoint clears the key. History is separate for each account, endpoint and model.</p>
    ${config.connected?'<button id="disconnect" type="button">Disconnect provider</button>':''}`,'Save provider',async()=>{
     await api('advisor:save',{revision:config.revision,url:$('providerUrl').value,model:$('providerModel').value,token:$('providerToken').value,clear:$('clearToken').checked})
     $('providerToken').value=''
     await load()
    })
   $('providerUrl').value=config.url;$('providerModel').value=config.model
   const key=$('providerToken')
   dialog.addEventListener('close',()=>key.value='',{once:true})
   if($('disconnect'))$('disconnect').onclick=async()=>{
    if(!confirm('Disconnect AI chat for all accounts? Saved conversations will remain.'))return
    try{await api('advisor:save',{revision:config.revision,disconnect:true});dialog.close();await load()}catch(e){$('error').textContent=e.message}
   }
  }catch(e){alert(e.message)}
 }
 $('providerMenu').hidden=demo||!account.admin
 $('providerMenu').onclick=$('configureAI').onclick=configure
 $('cancelAnswer').onclick=()=>request?.abort()
 $('compose').onsubmit=async e=>{
  e.preventDefault()
  if(!available()||request||!box.value.trim())return
  if(threadPicker.value!==(conversation?.id||'')){say('Wait for the conversation to load.');return}
  const question=box.value.trim(),controller=new AbortController()
  request=controller;controls();say('Waiting for an answer...')
  const pending=block('outgoing',question);feed.scrollTop=feed.scrollHeight
  try{
   const item=await api('advisor:send',{revision:provider.revision,id:conversation?.id,updated:conversation?.updated,question,context:preview??snapshot()},controller.signal)
   if(controller.signal.aborted)return
   conversation=item;box.value='';paint()
   request=null;scope.onchange();await load()
  }catch(e){
   pending.remove()
   if(request!==controller)return
   request=null;controls();say(controller.signal.aborted?'Stopped. Your draft was kept.':e.message)
  }
 }
 box.onkeydown=e=>{
  if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('compose').requestSubmit()}
 }
 root.addEventListener('show',()=>{if(!request){fillScope();load()}})
 window.addEventListener('fleetmodechange',()=>{
  epoch++;revision++;request?.abort();request=null;provider=null;scope.value='';$('withEvents').checked=false
  preview=null
  $('providerMenu').hidden=!account.admin||!demo
  threadPicker.replaceChildren(new Option('New conversation',''));fresh()
 })
 threadPicker.add(new Option('New conversation',''))
 fresh()
})()
