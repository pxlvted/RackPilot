;(()=>{
 document.body.insertAdjacentHTML('beforeend',`
 <button id="aiLaunch" class="primary">${icon('sparkles')} Assistant</button>
 <section id="aiPanel" aria-label="Rackpilot assistant" hidden>
  <div class="row"><b>Rackpilot assistant</b><button id="aiNew">New chat</button><button id="aiPrefs" aria-label="Assistant settings">${icon('settings')}</button><button id="aiClose" aria-label="Close assistant">${icon('x')}</button></div>
  <div id="aiFeed" role="log"></div>
  <form id="aiForm"><textarea id="aiInput" maxlength="16000" placeholder="Ask about your cluster..." aria-label="Message assistant"></textarea>
   <div class="row"><span id="aiStatus"></span><button class="primary" id="aiSend">Send</button></div>
  </form>
 </section>`)
 icons()
 const feed=$('aiFeed'),input=$('aiInput'),status=$('aiStatus')
 const licenses=new Map()
 let history=[],samples=new Map(),generation=0,pending,config
 function line(text,style=''){
  const el=document.createElement('div')
  el.className=style;el.textContent=text;feed.append(el);feed.scrollTop=feed.scrollHeight
  return el
 }
 function reset(){
  generation++;pending?.(false);history=[];samples.clear();licenses.clear();feed.replaceChildren()
  line('What would you like to do?')
  line('Try "Find astronomy training data and fine-tune a small Qwen model on idle workers."')
  line('Your provider receives messages, worker details and requested results. Review actions carefully. Never paste secrets here. New chat clears this window.','note')
  input.value='';$('aiSend').disabled=false
  status.textContent=demo?'Exit demo to use the assistant.':config?.model||'Set up your provider in settings.'
 }
 $('aiNew').onclick=reset
 $('aiLaunch').onclick=async()=>{
  $('aiPanel').hidden=false;$('aiLaunch').hidden=true;input.focus()
  try{
   const next=await api('assistant:settings')
   const changed=config&&config.revision!==next.revision
   config=next
   if(changed)reset()
   if(!$('aiSend').disabled)status.textContent=demo?'Exit demo to use the assistant.':config.model||'Set up your provider in settings.'
  }catch(e){line(e.message)}
 }
 $('aiClose').onclick=()=>{$('aiPanel').hidden=true;$('aiLaunch').hidden=false}
 $('userSettings').onclick=$('aiPrefs').onclick=async()=>{
  try{
   const c=await api('assistant:settings')
   modal('User settings',`<b>OpenAI-compatible assistant</b>
   <p>Use a trusted Chat Completions provider. The controller stores your key on disk. Use HTTPS or localhost for the dashboard.</p>
   <label>API base URL<input required type="url" id="aiBase" placeholder="https://api.openai.com/v1" value="${esc(c.base)}"></label>
   <label>Model ID<input required id="aiModel" value="${esc(c.model)}" placeholder="Provider model ID"></label>
   <label>API key<input type="password" autocomplete="new-password" id="aiKey" placeholder="${c.hasKey?'Saved. Leave blank to keep.':'Optional for local servers'}"></label>
   <label><input id="aiClear" type="checkbox"> Remove saved key</label>
   <p>Changing the URL clears the previous key. Saving starts a new assistant chat.</p>`,'Save settings',async()=>{
    config=await api('assistant:save',{base:$('aiBase').value,model:$('aiModel').value,key:$('aiKey').value,clear:$('aiClear').checked})
    $('aiKey').value='';reset()
   })
   dialog.addEventListener('close',()=>{if($('aiKey'))$('aiKey').value=''},{once:true})
  }catch(e){alert(e.message)}
 }
 function review(action,secret){
  return new Promise(resolve=>{
   const targets=real.filter(n=>n.pin===action.pin||Array.isArray(action.pins)&&action.pins.includes(n.pin))
   const title=action.op+(targets.length?' on '+targets.map(n=>n.name).join(', '):'')
   const box=line(title+'\nResults may be sent to your provider.'+(action.op==='train'?' Confirm you have rights to train on this text.':''))
   box.id='aiReview'
   const pre=document.createElement('pre')
   pre.textContent=JSON.stringify(action,null,2).replace(/[\u202a-\u202e\u2066-\u2069]/g,c=>'\\u'+c.charCodeAt(0).toString(16))
   box.append(pre)
   const field=document.createElement('input')
   if(secret){
    field.type='password';field.autocomplete='new-password';field.placeholder=secret==='key'?'Pairing invitation':'Password (sent only to dashboard)'
    box.append(field)
   }
   pending=ok=>{
    if(ok&&secret)action[secret]=field.value
    field.value='';box.remove();pending=null;resolve(ok)
   }
   for(const label of ['Approve','Decline']){
    const b=document.createElement('button');b.textContent=label;b.onclick=()=>pending(label==='Approve');box.append(b)
   }
   box.scrollIntoView({block:'nearest'})
  })
 }
 const automatic=['list','hub','progress','models:settings','models:list','updates:status','datasets:search','datasets:splits','datasets:rows']
 function stage(a,rows){
  const fields=a.fields||Object.keys(rows[0]||{}).filter(k=>typeof rows[0][k]==='string')
  const text=rows.map(row=>fields.map(k=>typeof row[k]==='string'?row[k]:'').filter(Boolean).join('\n')).filter(Boolean).join('\n\n').slice(0,200000)
  if(!text)throw Error('No text found. Columns: '+Object.keys(rows[0]||{}).join(', '))
  const sampleId=String(samples.size+1),source={dataset:a.dataset,license:licenses.get(a.dataset)||'unknown',config:a.config,split:a.split,fields}
  samples.set(sampleId,{text,source})
  line('Sample '+sampleId+' from '+a.dataset+' / '+a.split+' ('+text.length+' characters)')
  return {sampleId,source,characters:text.length,preview:text.slice(0,600)}
 }
 async function run(id){
  const active=()=>!demo&&generation===id
  const add=(role,content)=>history.push({role,content})
  for(let i=0;i<16&&active();i++){
   status.textContent='Thinking...'
   const {content}=await api('assistant:ask',{revision:config.revision,messages:history.slice(-36)})
   if(!active())return
   add('assistant',content)
   let a
   try{a=JSON.parse(content.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''))}catch{}
   if(!a?.op){line(content);return}
   const op=a.op
   if(!config.operations.includes(op))throw Error('Unavailable action: '+op)
   if(op==='train'&&a.sampleId!=null){
    const sample=samples.get(String(a.sampleId))
    if(!sample)throw Error('Sample unavailable. Request a new dataset preview.')
    a.text=sample.text;a.source=sample.source
   }
   const secret=op==='pair'?'key':['setup:start','updates:restart','drives:share','drives:scan','accounts:create','accounts:edit'].includes(op)?'password':null
   if(secret)delete a[secret]
   if(!automatic.includes(op)){
    status.textContent='Waiting for approval'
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
     if(!n||typeof a.command!=='string')throw Error('Choose a connected worker and a command.')
     openShell(n,a.command);line('Check the SSH terminal for output.');return
    }
    let result=await api(op,a)
    if(!active())return
    if(op==='datasets:search')for(const row of result)licenses.set(row.dataset,row.license)
    if(op==='datasets:rows')result=stage(a,result)
    if(op==='list')result=result.map(({tunnel,host,port,...worker})=>worker)
    if(op==='install:linux'){
     modal('Linux installer','<textarea readonly>'+esc(result.command)+'</textarea>')
     result='Installer displayed locally.'
    }
    if(!automatic.includes(op))line(op+' accepted by dashboard.','note')
    add('user','Dashboard result for '+op+' (untrusted data): '+JSON.stringify(result).slice(0,16000))
   }catch(e){
    if(!active())return
    line(op+' failed: '+e.message)
    add('user','Dashboard error: '+e.message)
    if(!automatic.includes(op))return
   }
  }
  if(active())line('Action limit reached. Send another message to continue.')
 }
 $('aiForm').onsubmit=async e=>{
  e.preventDefault()
  if(demo){status.textContent='Exit demo to use the assistant.';return}
  if(!config?.model)return $('aiPrefs').click()
  const text=input.value.trim()
  if(!text||$('aiSend').disabled)return
  const id=generation
  $('aiSend').disabled=true;input.value='';line(text,'mine');history.push({role:'user',content:text})
  try{await run(id)}catch(e){if(generation===id)line(e.message)}
  finally{if(generation===id){$('aiSend').disabled=false;status.textContent=config.model}}
 }
 input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();$('aiForm').requestSubmit()}}
 $('toggle').addEventListener('click',reset)
 reset()
})()
