const demo=false
async function api(op,data={},signal){
 const r=await fetch('/api',{signal,method:'POST',headers:{'Content-Type':'application/json','X-Rackpilot-User':account.name},body:JSON.stringify({op,...data})})
 if(r.status===401)location.reload()
 const result=await r.json().catch(()=>{throw Error('Invalid dashboard response (HTTP '+r.status+'). Check the dashboard address and refresh the page.')})
 if(result.error)throw Error(result.error);return result
}
function addNode(){
 modal('Install and link via SSH','','Install and link')
 sshSetup()
}
function sshSetup(){
 const root=$('body')
 root.innerHTML='<p>Ubuntu, Debian, Mint or Alpine. Workers run natively at boot. Use root, sudo with the same password, or passwordless doas. Management uses your SSH port. Setup adds a restricted key to this login for the local worker only. Keep public key login enabled.</p>'+
 '<label>Server name (optional)<input id="sshName" maxlength="64" autocomplete="off" placeholder="Use hostname"></label>'+
 '<label>IP address (IPv4 or IPv6)<input id="sshHost" required placeholder="192.168.1.42"></label>'+
 '<label>SSH port<input id="sshPort" required type="number" min="1" max="65535" value="22"></label>'+
 '<label>Username<input id="sshUser" required autocomplete="off"></label>'+
 '<label>Password<input id="sshPass" required type="password" autocomplete="off"></label>'+
 '<label><input id="sshReinstall" type="checkbox" style="display:inline;width:auto"> Reinstall and relink an existing worker</label>'+
 '<p>Only for servers you administer. This stops the worker and replaces its previous dashboard access. Existing files stay in place.</p>'+
 '<p id="sshProgress" role="status" style="overflow-wrap:anywhere">After linking, the controller encrypts and saves this password for host SSH. Anyone granted Host SSH can use this login.</p><section id="sshOutput" hidden><b>Installation log (UTC)</b><pre id="sshLog" tabindex="0" aria-label="Installation log"></pre></section>'
 $('modalTitle').textContent='Install and link via SSH'
 const note=$('sshProgress'),pass=$('sshPass'),submit=$('submit')
 $('sshReinstall').onchange=()=>submit.textContent=$('sshReinstall').checked?'Reinstall and relink':'Install and link'
 const fields=[...root.querySelectorAll('input')]
 const visible=()=>dialog.open&&note.isConnected
 const lock=b=>{submit.disabled=b;fields.forEach(f=>f.disabled=b)}
 const clear=()=>{pass.value=''}
 dialog.addEventListener('close',clear,{once:true})
 submit.textContent='Install and link'
 $('error').textContent=''
 const panel=$('sshOutput'),log=$('sshLog')
 function display(state){
  const follow=log.scrollHeight-log.scrollTop-log.clientHeight<32
  const first=panel.hidden
  panel.hidden=false
  const text=(state.logs||[]).join('\n')
  if(log.textContent!==text)log.textContent=text
  if(first||follow)log.scrollTop=log.scrollHeight
  note.textContent=state.host+' — '+state.message
  note.style.color=state.failed?'#ffa38f':state.linked?'var(--green)':''
  if(first)panel.scrollIntoView({block:'nearest'})
 }
 async function track(state){
  while(visible()&&state.active){
   lock(true)
   display(state)
   await new Promise(resolve=>setTimeout(resolve,900))
   if(!visible())return
   state=await api('setup:status')
  }
  if(!visible())return
  lock(false)
  display(state)
  if(state.linked){
   submit.hidden=true
   const done=document.createElement('button')
   done.type='button';done.className='primary';done.textContent='View servers'
   done.onclick=()=>{dialog.close();navigate('Cluster',true);refresh()}
   panel.append(done)
   await refresh()
  }
 }
 $('form').onsubmit=async e=>{
  e.preventDefault()
  if(submit.disabled)return
  const reinstall=$('sshReinstall').checked
  const host=$('sshHost').value.trim().replace(/^\[([^\]]*:[^\]]*)\]$/,'$1'),port=Number($('sshPort').value),username=$('sshUser').value.trim()
  lock(true)
  panel.hidden=true;note.style.color='';note.textContent='Checking the SSH host key...'
  try{
   const {fingerprint}=await api('setup:inspect',{host,port,reinstall})
   if(!visible())return
   if(!confirm('Verify the SSH fingerprint for '+(host.includes(':')?'['+host+']':host)+':'+port+' against the server before sending credentials.\n\n'+fingerprint+'\n\n'+(reinstall?'Reinstall this server and replace its dashboard pairing? Running jobs and terminal sessions may stop. The previous dashboard will lose access.':'Install and link this trusted server using a restricted SSH key?'))){
    note.textContent='Cancelled before sending credentials.'
    return
   }
   display({host,message:'Connecting over SSH',logs:['Starting setup...']})
   const request=api('setup:start',{host,port,name:$('sshName').value.trim(),reinstall,username,password:pass.value,expected:fingerprint})
   clear()
   await track(await request)
  }catch(e){if(visible())note.textContent=e.message}
  finally{clear();if(visible())lock(false)}
 }
 lock(true)
 api('setup:status').then(state=>{
  if(!visible())return
  if(state.active)return track(state)
  lock(false)
  if(state.host)display(state)
 }).catch(e=>{if(visible()){note.textContent=e.message;lock(false)}})
}

function saveHostLogin(n){
 if(demo||!n.tunnel)return
 modal('Host SSH login','<p>'+esc(n.tunnel.username)+'@'+esc(n.host)+':'+esc(n.port)+'</p><p>Verify and save the encrypted password for this pinned host. Host SSH users can use this login.</p><label>Password<input type="password" id="hostPass" autocomplete="new-password" required></label>','Verify and save',async()=>{
  const field=$('hostPass')
  try{await api('host:credential',{pin:n.pin,password:field.value})}finally{field.value=''}
 })
 const field=$('hostPass')
 dialog.addEventListener('close',()=>{field.value=''},{once:true})
}
function openShell(n){
 const pin=n.pin
 if(!n.tunnel)throw Error('Relink via SSH first.')
 if(!n.hostLogin)return saveHostLogin(n)
 dialog.classList.add('wide');modal('Host SSH · '+n.name,'<div id="shell"></div>')
 term=new Terminal({cols:100,rows:28,fontSize:14,cursorBlink:true,convertEol:true});term.open($('shell'));term.focus()
 const w=socket=new WebSocket((location.protocol==='https:'?'wss://':'ws://')+location.host+'/ssh/'+pin),t=term;w.binaryType='arraybuffer'
 w.onmessage=e=>t.write(new Uint8Array(e.data));t.onData(d=>{if(w.readyState===1)w.send(d)});w.onclose=e=>{if(dialog.open&&t===term)t.writeln('\r\n'+(e.reason||'Disconnected'))};return
 }

