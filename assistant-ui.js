;(()=>{
 const panel=$('aiPanel'),tab=$('aiLaunch')
 const chats=new Map(),labels={running:'Working',waiting:'Needs input',unread:'New response'}
 let selected,config,loaded=false,loading
 panel.innerHTML='<div class="row"><select id="aiChats" aria-label="Conversations"></select><button id="aiNew">New chat</button><button id="aiDelete">Delete</button></div><div id="aiMount"></div>'
 const picker=$('aiChats'),mount=$('aiMount')
 const last='rackpilot.lastChat.'+account.name
 function refresh(){
  for(const c of chats.values())c.option.textContent=[labels[c.state],c.title,c.error].filter(Boolean).join(' / ')
  const state=['waiting','running','unread'].find(key=>[...chats.values()].some(c=>c.state===key))
  tab.dataset.state=state||''
  tab.title=labels[state]||'Assistant'
  tab.setAttribute('aria-description',tab.title)
 }
 function select(c){
  selected=c
  mount.replaceChildren(c.panel)
  picker.value=c.id
  if(loaded&&!demo)localStorage.setItem(last,c.id)
  if(c.state==='unread')c.state=''
  c.show()
  icons();refresh()
 }
 picker.onchange=()=>select(chats.get(picker.value))
 $('aiNew').onclick=()=>select(create())
 $('aiDelete').onclick=async()=>{
  const c=selected
  if(!confirm('Stop and delete this conversation? Submitted jobs may keep running.'))return
  try{
   await c.remove()
   chats.delete(c.id);c.option.remove()
   if(selected===c)select(chats.values().next().value||create())
   refresh()
  }catch(e){alert(e.message)}
 }
 function clearViews(){
  for(const c of chats.values())c.stop()
  chats.clear();picker.replaceChildren()
 }
 async function open(){
  if(loading)return loading
  loading=(async()=>{
   const next=await api('assistant:settings')
   if(config&&config.revision!==next.revision){
    loaded=false;clearViews();select(create())
   }
   config=next
   if(!loaded&&next.model&&!demo){
    const rows=await api('assistant:threads',{revision:next.revision})
    loaded=true
    if(!rows.length){select(selected);return}
    clearViews()
    for(const row of rows)create(row)
    select(chats.get(localStorage.getItem(last))||chats.values().next().value)
   }else select(selected)
  })()
  try{await loading}catch(e){selected.error=e.message;refresh()}finally{loading=null}
 }
 panel.addEventListener('show',open)
 $('toggle').addEventListener('click',()=>{
  for(const c of chats.values())c.stop()
  selected.show()
 })
 function create(saved){
 const panel=document.createElement('div')
 panel.className='aiConversation'
 const $=id=>panel.querySelector('#'+id)||document.getElementById(id)
 const id=saved?.id||Array.from(crypto.getRandomValues(new Uint8Array(18)),b=>b.toString(16).padStart(2,'0')).join('')
 const c={id,panel,title:'New chat',option:new Option('New chat',id)}
 chats.set(id,c);picker.append(c.option)
 panel.innerHTML=`
  <div class="row">
   <div class="row"><label><input type="checkbox" id="aiAgent" checked> Agent mode</label><label><input type="checkbox" id="aiAuto" checked> Auto-approve</label></div>
   <div class="row"><button id="aiTools">Tools</button><button id="aiPrefs" aria-label="Assistant settings">${icon('settings')}</button><button id="aiStop" hidden>Stop</button></div>
  </div>
  <div id="aiFeed" role="log"></div>
  <form id="aiForm"><textarea id="aiInput" maxlength="16000" placeholder="Ask about your cluster..." aria-label="Message assistant"></textarea>
   <div class="row"><div><span id="aiStep"></span><span id="aiStatus"></span></div><button class="primary" id="aiSend">Send</button></div>
  </form>`
 icons()
 const feed=$('aiFeed'),input=$('aiInput'),status=$('aiStatus')
 const licenses=new Map()
 let history=[],samples=new Map(),generation=0,pending,wake,remaining=[],answer,taskNumber=0
 const agent=$('aiAgent'),auto=$('aiAuto')
 function indicate(state){
  c.state=state;refresh()
 }
 let version=saved?.version||0,writing=Promise.resolve(),dirty=false,removed=false
 function save(){
  if(restoring||removed||!loaded||!config?.model||!history.length)return
  c.title=feed.querySelector('.mine')?.textContent.slice(0,48)||c.title
  refresh()
  if(dirty)return
  dirty=true
  const revision=config.revision
  writing=writing.then(async()=>{
   dirty=false
   if(removed||!chats.has(id)||revision!==config.revision)return
   // Only plain transcript lines. Approval forms, passwords and SSH detail panels stay ephemeral.
   const lines=Array.from(feed.children).filter(el=>!el.id&&!el.children.length)
    .map(el=>({text:el.textContent,style:el.className}))
   try{
    const result=await api('assistant:store',{id,revision,version,lines,history:history.slice(-48),
     agent:agent.checked,queue:remaining,running:agent.disabled})
    version=result.version;c.error=''
   }catch(e){c.error='Unsaved / '+e.message}
   refresh()
  })
 }
 c.remove=async()=>{
  removed=true;interrupt()
  await writing
  try{if(version)await api('assistant:delete',{id,version,revision:config.revision})}
  catch(e){removed=false;throw e}
 }
 c.agent=agent
 c.stop=()=>{if(agent.disabled)$('aiStop').click()}
 const preference='rackpilot.reviewTools.'+account.name
 auto.checked=localStorage.getItem(preference)!=='manual'
 auto.onchange=()=>{
  localStorage.setItem(preference,auto.checked?'auto':'manual')
  line(auto.checked?'Tools can now run automatically, including SSH commands and changes to servers.':'Review is on for changes and SSH commands.','note')
 }
 input.placeholder='Ask anything. Shift+Enter adds a task.'
 agent.onchange=()=>{
  input.placeholder=agent.checked?'One task per line. Shift+Enter adds a task.':'Ask about your cluster...'
  if(agent.checked)line('Tasks run in order. Use Shift+Enter between tasks. Keep this tab open.','note')
 }
 function busy(value){
  indicate(value?'running':(!panel.isConnected||document.getElementById('aiPanel').hidden)&&agent.disabled?'unread':'')
  agent.disabled=value
  $('aiSend').disabled=value&&!agent.checked
  $('aiSend').textContent=value&&agent.checked?'Queue':'Send'
  $('aiStop').hidden=!value
  $('aiStep').textContent=''
  if(!value)save()
 }
 function interrupt(){
  generation++;pending?.(false);answer?.(null);wake?.();busy(false)
 }
 function restoreQueue(){
  if(!remaining.length)return
  line('Queue stopped. Unstarted tasks are in the composer.','note')
  input.value=[...remaining,input.value].filter(Boolean).join('\n')
  remaining=[]
 }
 $('aiStop').onclick=()=>{
  interrupt()
  restoreQueue()
  status.textContent='Stopped'
  line('Stopped the assistant. Already submitted work may still be running.')
  history.push({role:'user',content:'Stopped by user. Check dashboard state before assuming completion.'})
 }
 function line(text,style=''){
  const el=document.createElement('div')
  el.className=style;el.textContent=text;feed.append(el);feed.scrollTop=feed.scrollHeight
  if(!restoring&&(history.length||style==='mine'))queueMicrotask(save)
  return el
 }
 function reset(){
  interrupt();remaining=[];history=[];samples.clear();licenses.clear();feed.replaceChildren()
  line('What would you like to do?')
  if(can('hostssh'))line('Try "Check disk space and failed services across my SSH hosts."')
  else line('Try "Find astronomy training data and fine-tune a small Qwen model on idle workers."')
  line('Auto-approve lets tools run SSH commands and change servers without asking. Your provider receives messages, worker details and results. Never paste secrets into chat.','note')
  input.value='';$('aiSend').disabled=false
  status.textContent=demo?'Exit demo to use the assistant.':config?.model||'Set up your provider in settings.'
 }

 $('aiTools').onclick=()=>{
  if(!config)return
  modal('Assistant tools','<input type="search" placeholder="Filter tools" id="aiFilter"><div id="aiGuide"></div>')
  const filter=$('aiFilter'),guide=$('aiGuide')
  filter.oninput=()=>{
   guide.replaceChildren()
   for(const [op,description] of config.guide){
    if(!(op+' '+description).toLowerCase().includes(filter.value.toLowerCase()))continue
    const b=document.createElement('button')
    b.type='button';b.textContent=op
    b.onclick=()=>{dialog.close();input.value='Use '+op+' to '+description;input.focus()}
    const p=document.createElement('p');p.textContent=description
    guide.append(b,p)
   }
  }
  filter.oninput()
 }
 c.show=()=>{
  feed.scrollTop=feed.scrollHeight
  if(pending)$('aiReview')?.scrollIntoView({block:'nearest'})
  if(!agent.disabled)status.textContent=demo?'Exit demo to use the assistant.':config?.model||'Set up your provider in settings.'
 }
  $('userSettings').onclick=$('aiPrefs').onclick=async()=>{
  try{
   const c=await api('assistant:settings')
   modal('User settings',`<b>OpenAI-compatible assistant</b>
   <p>Use a trusted Chat Completions provider. The controller stores your key on disk. Use HTTPS or localhost for the dashboard.</p>
   <label>API base URL<input required type="url" id="aiBase" placeholder="https://api.openai.com/v1" value="${esc(c.base)}"></label>
   <label>Model ID<input required id="aiModel" value="${esc(c.model)}" placeholder="Provider model ID"></label>
   <label>API key<input type="password" autocomplete="new-password" id="aiKey" placeholder="${c.hasKey?'Saved. Leave blank to keep.':'Optional for local servers'}"></label>
   <label><input id="aiClear" type="checkbox"> Remove saved key</label>
   <p>Changing the URL clears the previous key. Chats are saved separately for each provider URL. Saving stops active assistant tasks.</p>`,'Save settings',async()=>{
    config=await api('assistant:save',{base:$('aiBase').value,model:$('aiModel').value,key:$('aiKey').value,clear:$('aiClear').checked})
    $('aiKey').value='';loaded=false;clearViews();select(create());await open()
   })
   dialog.addEventListener('close',()=>{if($('aiKey'))$('aiKey').value=''},{once:true})
  }catch(e){alert(e.message)}
 }
 function review(action,secret){
  indicate('waiting')
  return new Promise(resolve=>{
   const targets=real.filter(n=>n.pin===action.pin||Array.isArray(action.pins)&&action.pins.includes(n.pin))
   const title=action.op+(targets.length?' on '+targets.map(n=>n.name).join(', '):'')
   const box=line(title+(action.op==='host:login'?'\nVerify and save this SSH password on the controller. Only the verification result goes to your AI provider.':action.op.startsWith('host:')?'\nRuns on the listed SSH hosts. Output goes to your AI provider.':'\nResults may be sent to your provider.')+(action.op==='train'?' Confirm you have rights to train on this text.':''))
   box.id='aiReview'
   const pre=document.createElement('pre')
   const display=action.op.startsWith('host:')&&action.commands
    ?'Timeout per command: '+action.timeoutSeconds+'s\n'+action.commands.map((item,i)=>
     '\n'+(i+1)+'. '+JSON.stringify(item.name)+'  '+JSON.stringify(item.login+'@'+item.host+':'+item.port)+'\n'+
     item.command.split('\n').map(part=>'    '+part.replace(/[\x00-\x1f\x7f]/g,c=>JSON.stringify(c).slice(1,-1))).join('\n')).join('\n')
    :JSON.stringify(action,null,2)
   pre.textContent=display.replace(/[\u202a-\u202e\u2066-\u2069]/g,c=>'\\u'+c.charCodeAt(0).toString(16))
   box.append(pre)
   const field=document.createElement('input')
   if(secret){
    field.type='password';field.autocomplete='new-password';field.placeholder=secret==='key'?'Pairing invitation':'Password (sent only to dashboard)'
    box.append(field)
   }
   pending=ok=>{
    if(ok&&secret&&!field.value){field.focus();return}
    if(ok&&secret)action[secret]=field.value
    field.value='';box.remove();pending=null;indicate('running');resolve(ok)
   }
   for(const label of ['Approve','Decline']){
    const b=document.createElement('button');b.textContent=label;b.onclick=()=>pending(label==='Approve');box.append(b)
   }
   box.scrollIntoView({block:'nearest'})
  })
 }
 function hostSummary({pin,name,hostLogin,busy}){
  return {pin,name,hostLogin,busy}
 }
 async function hostAction(a,active){
  const hosts=await api('host:targets')
  if(!active())return
  if(a.op==='host:targets')return hosts.map(hostSummary)
  const login=a.op==='host:login',diagnose=a.op==='host:diagnose'
  const commands=diagnose?a.pins.map(pin=>({pin,command:config.diagnostics[a.topic]})):
   a.op==='host:batch'?a.commands:[{pin:a.pin,command:a.command}]
  const steps=commands.map(({pin,command})=>({target:hosts.find(n=>n.pin===pin),command}))
  if(steps.some(s=>!s.target))return {error:'Unknown SSH target. Select an exact pin.',hosts:hosts.map(hostSummary)}
  for(const target of new Set(steps.map(s=>s.target))){
   if(target.hostLogin&&(!login||!a.replace)){
    if(!login)continue
    if(!a.ensureOnly)await api('host:credential',{pin:target.pin,target,useSaved:true})
    return {verified:!a.ensureOnly,pin:target.pin}
   }
   const form={op:'host:login',server:target.name,host:target.host,port:target.port,username:target.username,fingerprint:target.expected}
   status.textContent='Verify SSH login'
   if(!await review(form,'password')||!active())return
   try{await api('host:credential',{pin:target.pin,target,password:form.password})}
   finally{delete form.password}
   if(!active())return
   target.hostLogin=true
   line('SSH login verified for '+target.name,'note')
   if(login)return {verified:true,pin:target.pin}
  }
  const timeoutSeconds=a.timeoutSeconds??60
  const plan=steps.map(({target:t,command})=>({name:t.name,login:t.username,host:t.host,port:t.port,command}))
  if(!auto.checked){
   status.textContent='Review SSH commands'
   if(!await review({op:a.op,timeoutSeconds,commands:plan})||!active())return
  }
  const results=[]
  for(const {target,command} of steps){
   if(!active())return
   status.textContent='SSH '+(results.length+1)+'/'+steps.length+' · '+target.name
   let result
   try{result=await api('host:exec',{pin:target.pin,target,command,timeoutSeconds})}
   catch(e){result={error:e.message}}
   if(!active())return
   const ok=result.code===0&&!result.signal&&!result.error
   const label=target.name+' · '+(result.error||'exit '+(result.code??result.signal??'unknown'))
   const details=document.createElement('details'),summary=document.createElement('summary')
   summary.textContent=label;details.append(summary)
   const pre=document.createElement('pre')
   pre.textContent=command+'\n\n'+(result.output||'')+(result.truncated?'\n[truncated]':'')
   details.append(pre);details.open=!ok;line('').append(details)
   const limit=Math.floor(11000/steps.length)
   if(result.output?.length>limit){
    result.output=result.output.slice(0,limit/2)+'\n[...]\n'+result.output.slice(-limit/2)
    result.truncated=true
   }
   results.push({pin:target.pin,name:target.name,ok,...result})
   if(!ok&&!diagnose)break
  }
  return {success:results.every(r=>r.ok),skipped:steps.length-results.length,results}
 }
 const automatic=['cluster:health','cluster:capacity','cluster:jobs','cluster:find','training:check','samples:list','samples:combine','hub:inspect','datasets:columns','list','hub','progress','models:settings','models:list','updates:status','datasets:search','datasets:splits','datasets:rows']
 function stage(a,rows){
  const fields=a.fields||Object.keys(rows[0]||{}).filter(k=>typeof rows[0][k]==='string')
  const text=rows.map(row=>fields.map(k=>typeof row[k]==='string'?row[k]:'').filter(Boolean).join('\n')).filter(Boolean).join('\n\n').slice(0,200000)
  if(!text)throw Error('No text found. Columns: '+Object.keys(rows[0]||{}).join(', '))
  const sampleId=String(samples.size+1),source={dataset:a.dataset,offset:a.offset||0,rows:rows.length,license:licenses.get(a.dataset)||'unknown',config:a.config,split:a.split,fields}
  samples.set(sampleId,{text,source})
  line('Sample '+sampleId+' from '+a.dataset+' / '+a.split+' ('+text.length+' characters)')
  return {sampleId,source,characters:text.length,preview:text.slice(0,600)}
 }
 async function perform(a){
  const {op}=a
  if(op==='samples:list')return [...samples].map(([sampleId,{source,text}])=>({sampleId,source,characters:text.length}))
  if(op==='samples:combine'){
   const parts=a.sampleIds.map(id=>samples.get(id))
   if(!parts.length||parts.some(p=>!p))throw Error('Choose existing samples from samples:list.')
   const text=[...new Set(parts.flatMap(p=>p.text.split(/\n\n+/)))].join('\n\n')
   if(text.length>600000)throw Error('Combine fewer samples (600,000 character limit).')
   const sampleId=String(samples.size+1),source={sampleIds:a.sampleIds,sources:parts.flatMap(p=>p.source.sources||[p.source]).slice(0,20)}
   samples.set(sampleId,{source,text})
   return {sampleId,source,characters:text.length}
  }
  if(op==='disk:summary'){
   const inv=await api('inventory',{pin:a.pin})
   return inv.drives.map(({label,free,total,writable})=>({label,free,total,writable}))
  }
  if(!op.startsWith('cluster:')&&op!=='training:check')return api(op,a)
  const workers=(await api('list')).map(n=>{
   const g=n.gpus?.[0]
   return {pin:n.pin,name:n.name,platform:n.platform,online:n.online,busy:!!n.job?.running,job:n.job,
    gpu:g?.name,freeGpuMiB:g?g.total-g.used:null,freeRamBytes:n.total-n.used,hf:n.hfPipeline,hostLogin:n.hostLogin}
  })
  if(op==='cluster:jobs')return workers.filter(n=>n.job)
  if(op==='cluster:find')return workers.filter(n=>[n.name,n.platform,n.gpu].join(' ').toLowerCase().includes(a.query.toLowerCase()))
  if(op==='cluster:capacity')return workers.filter(n=>n.online&&!n.busy).sort((x,y)=>y.freeGpuMiB-x.freeGpuMiB)
  if(op==='cluster:health')return {total:workers.length,offline:workers.filter(n=>!n.online),busy:workers.filter(n=>n.busy),lowRam:workers.filter(n=>n.freeRamBytes<2**30)}
  const issues=[]
  if(!a.pins.length||new Set(a.pins).size!==a.pins.length)issues.push('Select distinct workers.')
  if((await api('progress')).active)issues.push('Training already active.')
  for(const pin of a.pins){
   const n=workers.find(w=>w.pin===pin)
   if(!n?.online||n.busy)issues.push(pin+' unavailable')
   else if(a.repo){
    if(!n.hf)issues.push(n.name+' lacks HF pipeline support')
    if(!n.gpu&&!a.allowCPU)issues.push(n.name+' has no detected GPU')
   }
  }
  return {issues,workers:workers.filter(n=>a.pins.includes(n.pin)),note:'Preliminary only. Layer fit and dependencies checked at launch.'}
 }
 async function monitor(a,result,active){
  const {op,pin}=a
  const check={
   train:'progress',start:'list','chat:load':'chat:state','chat:send':'chat:state',
   'updates:start':'updates:status','updates:restart':'updates:status',
   'models:download':'models:list','setup:start':'setup:status'
  }[op]
  if(!check)return result
  const original=result
  while(active()){
   let waiting=result.active,failed=result.failed,detail=result.status
   if(op==='train'||check==='chat:state'){
    if(!original.id||result.id!==original.id)throw Error('The tracked session changed.')
    if(op==='train'){
     failed=!waiting&&result.status!=='Completed'
     if(result.steps)detail+=' '+(result.step||0)+'/'+result.steps
    }else{
     waiting=result.active&&result.status!=='Ready'
     failed=!waiting&&result.status!=='Ready'
    }
   }else if(op==='start'){
    if(!result.job||result.job.start!==original.job.start)throw Error('Worker job changed.')
    waiting=result.job.running;failed=!waiting&&result.job.exit!==0
    detail=waiting?'Running job':'Exit '+result.job.exit
   }else if(op==='models:download'){
    if(result.task?.repo!==a.repo)throw Error('Download changed.')
    waiting=result.task.active;detail=result.task.status;failed=!waiting&&detail!=='Downloaded'
   }else if(check==='updates:status'){
    failed=!waiting&&result.items.some(item=>item.status==='Failed')
   }
   if(failed)throw Error(result.reason||detail||'Operation unsuccessful')
   if(!waiting){
    line(op+' finished','note')
    return op==='start'?{job:result.job}:op==='models:download'?{task:result.task}:result
   }
   status.textContent=detail||'Waiting for '+op
   await new Promise(resolve=>{
    wake=()=>{clearTimeout(timer);wake=null;resolve()}
    const timer=setTimeout(wake,4000)
   })
   if(!active())return
   const next=await api(check,check==='models:list'?{pin}:{})
   result=op==='start'?next.find(n=>n.pin===pin&&n.online)||{}:next
  }
 }
 async function run(id,agentMode,task){
  const active=()=>!demo&&generation===id
  const add=(role,content)=>history.push({role,content})
  let repairs=0,repeats=0,jsonOnly=false
  const completed=new Set()
  let notes=0,failures=0
  for(let i=0;i<(agentMode?96:24)&&active();i++){
   status.textContent='Thinking...'
   const snapshot=real.slice(0,32).map(n=>({
    name:n.name,pin:n.pin,online:n.online,busy:!!n.job?.running,platform:n.platform,cores:n.cores,cpu:n.cpu,
    freeRamMiB:n.total?Math.round((n.total-n.used)/1048576):undefined,
    sshLinked:!!n.tunnel,hostLogin:!!n.hostLogin,uptimeSeconds:n.uptime,hfPipeline:n.hfPipeline,
    gpus:n.gpus?.map(({name,busy,used,total,temp})=>({name,busy,freeMiB:total-used,totalMiB:total,temp}))
   }))
   let response,delay=2,attempt=0
   while(active()){
    try{
     response=await api('assistant:ask',{revision:config.revision,agentMode,task,jsonOnly,snapshot,messages:history.slice(-48)})
     break
    }catch(e){
     if(!active())return
     if(/Permission denied|Provider settings changed|Configure your provider|Invalid conversation|Private providers require/i.test(e.message))throw e
     status.textContent='Retry '+(++attempt)+' in '+delay+'s - '+e.message
     await new Promise(resolve=>{
      wake=()=>{clearTimeout(timer);wake=null;resolve()}
      const timer=setTimeout(wake,delay*1000)
     })
     if(!active())return
     delay=Math.min(60,delay*2)
     status.textContent='Retrying provider (attempt '+attempt+')'
    }
   }
   if(!active())return
   const {content,repair}=response
   jsonOnly=!!response.jsonOnly
   if(!active())return
   if(repair){
    if(repairs)jsonOnly=true
    if(++repairs>2){line('Could not complete this step. '+repair);return}
    status.textContent='Correcting tool request'
    add('assistant',content.slice(0,2000))
    add('user','Invalid request. '+repair+' Correct the arguments without repeating successful actions.')
    continue
   }
   repairs=0
   if(response.message)line(response.message)
   add('assistant',content)
   let a
   try{a=JSON.parse(content.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''))}catch{}
   if(agentMode&&['done','pause'].includes(a?.op)&&typeof a.summary==='string'){
    line(a.summary)
    return a.op==='done'
   }
   if(!a?.op){line(content);return}
   const op=a.op
   if(agentMode&&op==='note'){
    if(++notes>3)throw Error('The model sent repeated updates without taking action.')
    line(a.summary.slice(0,500))
    add('user','Dashboard result for note: Update displayed. Take the next action now.')
    continue
   }
   notes=0
   if(agentMode&&op==='ask'){
    line(a.question)
    indicate('waiting')
    status.textContent='Waiting for your reply'
    $('aiSend').textContent='Reply'
    const reply=await new Promise(resolve=>{answer=resolve;input.focus()})
    answer=null
    if(!active())return
    indicate('running')
    $('aiSend').textContent='Queue'
    line(reply,'mine')
    add('user','Dashboard result for ask: User replied: '+reply)
    continue
   }
   if(!config.operations.includes(op))throw Error('Unavailable action: '+op)
   if(completed.has(content)){
    add('user','This action was already submitted in this task. Check status and proceed without repeating it.')
    if(++repeats>=2)throw Error('Stopped a repeated action. Check the previous result.')
    continue
   }
   if(op.startsWith('host:')){
    let result
    try{result=await hostAction(a,active)}
    catch(e){
     if(!active())return
     line('SSH request failed. '+e.message)
     add('user','Dashboard error: '+e.message)
     return
    }
    if(!active())return
    if(!result){line('Declined '+op);add('user','Action declined. Stop.');return}
    if(result.success&&['host:exec','host:batch'].includes(op))completed.add(content)
    add('user','Dashboard result for '+op+' (untrusted data): '+JSON.stringify(result).slice(0,20000))
    continue
   }
   if(op==='train'&&a.sampleId!=null){
    const sample=samples.get(String(a.sampleId))
    if(!sample)throw Error('Sample unavailable. Request a new dataset preview.')
    a.text=sample.text;a.source=sample.source
   }
   const adminSSH=['updates:restart','drives:share','drives:scan'].includes(op)
   if(adminSSH&&config.operations.includes('host:targets')){
    const login=await hostAction({op:'host:login',pin:a.pin,ensureOnly:true},active)
    if(!login||!active())return
    if(login.error)throw Error(login.error)
    a.useSaved=true
   }
   const secret=adminSSH&&!a.useSaved||['setup:start','accounts:create'].includes(op)||op==='accounts:edit'&&a.changePassword?'password':null
   if(op==='accounts:edit')delete a.changePassword
   if(secret)delete a[secret]
   if(secret||!auto.checked&&!automatic.includes(op)){
    status.textContent=secret?'Password required':'Waiting for approval'
    if(!await review(a,secret)||!active()){
     if(active()){line('Declined '+op);add('user','Action declined. Stop.')}
     return
    }
   }
   status.textContent='Running '+op
   line(op+(a.query?' - '+a.query:''),'note')
   try{
    if(op==='terminal'){
     const n=real.find(n=>n.pin===a.pin)
     if(!n?.tunnel)throw Error('Choose a host linked via SSH.')
     openShell(n);line('Continue in the host SSH window.');return
    }
    let result=await perform(a)
    if(!active())return
    if(op==='datasets:search')for(const row of result)licenses.set(row.dataset,row.license)
    if(op==='datasets:rows')result=stage(a,result)
    if(op==='list')result=result.map(({tunnel,host,port,...worker})=>worker)
    if(['start','train','models:download','updates:start','setup:start','chat:load','chat:send','remove','models:delete'].includes(op))completed.add(content)
    if(!automatic.includes(op))line(op+' accepted by dashboard.','note')
    if(agentMode)result=await monitor(a,result,active)
    if(!active())return
    add('user','Dashboard result for '+op+' (untrusted data): '+JSON.stringify(result).slice(0,16000))
    failures=0
   }catch(e){
    if(!active())return
    line(op+' failed: '+e.message)
    add('user','Dashboard error: '+e.message+'. Check state before any further changes.')
    if(!automatic.includes(op))completed.add(content)
    if(secret||!agentMode&&!automatic.includes(op)||++failures>=3)return
   }
  }
  if(active())line('Action limit reached. Send another message to continue.')
 }
 $('aiForm').onsubmit=async e=>{
  e.preventDefault()
  if(demo){status.textContent='Exit demo to use the assistant.';return}
  if(loading)await loading.catch(()=>{})
  if(selected!==c||removed)return
  if(config?.model&&!loaded){await open();return}
  if(!config?.model)return $('aiPrefs').click()
  const text=input.value.trim()
  if(!text||$('aiSend').disabled)return
  if(answer){input.value='';answer(text);return}
  const id=generation,mode=agent.checked
  const tasks=mode?text.split(/\r?\n/).map(t=>t.trim()).filter(Boolean):[text]
  if(tasks.length+(agent.disabled?taskNumber+remaining.length:0)>100){status.textContent='Use up to 100 tasks per run.';return}
  if(agent.disabled){
   remaining.push(...tasks)
   input.value=''
   $('aiStep').textContent='Task '+taskNumber+' of '+(taskNumber+remaining.length)
   line('Queued '+tasks.length+' more. '+remaining.length+' waiting.','note')
   return
  }
  taskNumber=0;remaining=tasks
  busy(true);input.value=''
  try{
   while(remaining.length){
    const task=remaining.shift()
    taskNumber++
    if(mode)$('aiStep').textContent='Task '+taskNumber+' of '+(taskNumber+remaining.length)
    line(task,'mine');history.push({role:'user',content:task})
    const done=await run(id,mode,task)
    if(id!==generation||demo)return
    if(!done)return
   }
   if(mode&&taskNumber>1)line('All tasks finished.','note')
  }catch(e){if(generation===id)line(e.message)}
  finally{if(generation===id){restoreQueue();busy(false);status.textContent=config.model}}
 }
 input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('aiForm').requestSubmit()}}
 let restoring=true
 if(saved){
  for(const l of saved.lines)line(l.text,l.style)
  history=saved.history
  agent.checked=saved.agent
  c.title=saved.lines.find(l=>l.style==='mine')?.text.slice(0,48)||'Chat'
  if(saved.running){
   input.value=saved.queue.join('\n')
   line('Session interrupted. Check submitted work before continuing. Unstarted tasks are in the composer.','note')
   history.push({role:'user',content:'Previous session interrupted. Verify state before repeating any action.'})
  }
 }else reset()
 restoring=false
 return c
 }
 select(create())
})()
