function can(key,pin){
 if(account.admin)return true
 if(!account.servers||key==='advice')return account.rights.includes(key)
 if(pin===undefined)return Object.values(account.servers).some(keys=>keys.includes(key))
 return account.servers[pin]?.includes(key)||false
}
const accountEvents=demo?{}:new BroadcastChannel('rackpilot-account')
accountEvents.onmessage=()=>location.replace('/')
;(()=>{
 const restrictions={
  jobs:'[data-action=start]',logs:'[data-action=logs],#ovLogs',
  nodes:'#add,[data-action=pair]',
  hostssh:'[data-page=Terminal],[data-action=ssh]',
  storage:'[data-panel=storage]',
 }
 const style=document.createElement('style')
 style.textContent=Object.entries(restrictions).filter(([key])=>!can(key))
  .map(([,selector])=>selector+'{display:none!important}').join('\n')+
  '.heading .row{flex-wrap:wrap}.rights label{display:flex;align-items:center;gap:10px;padding:7px 0}.rights input{width:auto}#logout{overflow-wrap:anywhere}'
 document.head.append(style)
})()
window.addEventListener('DOMContentLoaded',()=>{
 if(demo)$('logout').hidden=true
 $('logout').textContent='Sign out · '+account.name
 $('logout').onclick=async()=>{
  try{await api('auth:logout');accountEvents.postMessage('logout');location.replace('/')}
  catch(e){alert(e.message)}
 }
 if(!account.admin)return
 $('accounts').hidden=false
 $('accounts').onclick=async()=>{
  try{
   const [users,{labels,dependencies},servers]=await Promise.all([api('accounts:list'),api('auth:me'),api('accounts:servers')])
   const members=users.filter(u=>!u.admin).sort((a,b)=>a.name.localeCompare(b.name))
   const titles={logs:'Job logs',jobs:'Run jobs',advice:'AI assistant',nodes:'Worker management',storage:'Storage',updates:'Updates',hostssh:'Host SSH'}
   const presets={'View only':[],'Log reader':['logs'],'Job operator':['jobs','logs'],'Maintenance':['storage','updates']}
   let selected,baseline
   modal('Manage accounts',`<div id="directory">
    <aside>
     <strong>${esc(account.name)} · You</strong><small>Administrator · Full access</small>
     <button type="button" id="addMember">+ New account</button>
     <input type="search" id="findMember" aria-label="Search accounts" placeholder="Search usernames">
     <select id="accountFilter" aria-label="Filter accounts"><option value="">All accounts</option><option>Enabled</option><option>Disabled</option>${demo?'':'<option>Signed in</option>'}
     ${Object.entries(titles).map(([k,t])=>'<option value="'+k+'">Can use '+t+'</option>').join('')}</select>
     <small id="memberCount" role="status"></small><div id="memberList"></div>
    </aside>
    <section>
     <div class="row"><h3 id="editorTitle"></h3><button type="button" id="undoMember">Reset form</button></div>
     <div class="memberFields">
      <label>Username<input id="memberName" required maxlength="40" pattern="[a-zA-Z0-9_.\\-]+" title="Use letters A-Z, numbers, dots, underscores or dashes" autocomplete="off"></label>
      <label ${demo?'hidden':''}><span id="passwordLabel"></span><input type="password" minlength="8" maxlength="256" id="memberPassword" autocomplete="new-password"></label>
     </div>
     <div class="row"><strong>Permissions</strong><small id="grantCount"></small></div>
     <label>Server access<select id="serverScope"><option value="selected">Selected servers only</option><option value="all">All current and future servers</option></select></label>
      <select id="copyRights" aria-label="Copy permissions from" ${members.length?'':'hidden'}><option value="">Copy access from…</option>${members.map((u,i)=>'<option value="'+i+'">'+esc(u.name)+'</option>').join('')}</select>
     <div id="assignments">
      <p>Check a server to allow status, hardware and job names. Choose extra permissions below it. New servers stay hidden.</p>
      <small>Jobs run arbitrary commands. Host SSH grants full access as the linked login. Removal unlinks the server for everyone.</small>
      <div id="serverRows"></div>
      <label class="row"><input type="checkbox" id="allowAdvice"> AI assistant for this account (provider charges may apply)</label>
     </div>
     <div id="globalGrants">
     <p>Permissions apply to every server, including servers added later.</p>
     <div class="row" id="templates">${Object.keys(presets).map(t=>'<button type="button">'+t+'</button>').join('')}
     </div>
     <div class="rights">${Object.entries(labels).map(([k,label])=>`<label><input type="checkbox" value="${esc(k)}"><span>${esc(titles[k]||k)}<small>${esc(label)}</small></span></label>`).join('')}</div>
     <small id="requiredLogs">Running jobs requires job logs.</small></div>
     <div class="row memberActions"><label class="row"><input type="checkbox" id="disableMember"> Disable account</label>
      <button type="button" id="revokeMember">Sign out everywhere</button>
      <button type="button" id="deleteMember">Delete account</button></div>
     <small id="memberNote"></small>
    </section></div>`,'Create account',async()=>{
     if(selected&&!selected.disabled&&$('disableMember').checked&&!confirm('Disable '+selected.name+' and sign them out everywhere?'))throw Error('Changes have not been saved.')
     await api(selected?'accounts:edit':'accounts:create',values())
    })
   const boxes=[...$('directory').querySelectorAll('.rights input')]
   const scopedTitles={logs:'Job logs',jobs:'Run and stop jobs',storage:'Storage and drives',hostssh:'Host SSH',rename:'Rename',remove:'Remove'}
   const rows=servers.map(n=>{
    const row=document.createElement('div')
    row.className='serverGrant'
    row.innerHTML='<label class="row"><input type="checkbox"><strong>'+esc(n.name)+'</strong><small>'+esc(n.host)+(n.port?' / '+esc(n.port):'')+'</small></label>'+
     '<div class="rights">'+Object.entries(scopedTitles).map(([k,t])=>'<label><input type="checkbox" value="'+k+'">'+t+'</label>').join('')+'</div>'
    const [assigned,...keys]=row.querySelectorAll('input')
    row.onchange=sync
    $('serverRows').append(row)
    return {pin:n.pin,row,assigned,keys}
   })
   if(!rows.length)$('serverRows').textContent='No linked servers. You can assign access after linking a server.'
   const scoped=()=>$('serverScope').value==='selected'
   $('serverScope').onchange=sync
   function values(){
    return {name:$('memberName').value.trim(),password:$('memberPassword').value,
     servers:scoped()?Object.fromEntries(rows.filter(r=>r.assigned.checked).map(r=>[r.pin,r.keys.filter(b=>b.checked).map(b=>b.value)])):null,
     rights:scoped()?($('allowAdvice').checked?['advice']:[]):boxes.filter(b=>b.checked).map(b=>b.value),disabled:$('disableMember').checked}
   }
   function renderList(){
    const query=$('findMember').value.trim().toLowerCase(),filter=$('accountFilter').value
    const visible=members.filter(u=>u.name.toLowerCase().includes(query)&&
     (!filter||filter===(u.disabled?'Disabled':'Enabled')||(filter==='Signed in'&&u.sessions)||u.rights.includes(filter)||Object.values(u.servers||{}).some(keys=>keys.includes(filter))))
    $('memberCount').textContent=visible.length+' of '+members.length+' members'
    $('memberList').replaceChildren(...visible.map(u=>{
     const button=document.createElement('button')
     button.type='button'
     button.setAttribute('aria-pressed',String(u===selected))
     button.innerHTML='<b>'+esc(u.name)+'</b><small>'+(u.disabled?'Disabled':'Enabled')+' · '+(u.servers?Object.keys(u.servers).length+' selected':'All servers')+(u.sessions?' · Signed in':'')+'</small>'
     button.onclick=()=>switchTo(u)
     return button
    }))
    if(!visible.length)$('memberList').textContent=members.length?'No matching accounts':'No members yet'
   }
   function sync(){
    $('assignments').hidden=!scoped()
    $('globalGrants').hidden=scoped()
    if(scoped()){
     for(const {row,assigned,keys} of rows){
      row.querySelector('.rights').hidden=!assigned.checked
      const logs=keys.find(b=>b.value==='logs')
      logs.disabled=keys.some(b=>b.value==='jobs'&&b.checked)
      if(logs.disabled)logs.checked=true
     }
     $('grantCount').textContent=rows.filter(r=>r.assigned.checked).length+' of '+rows.length+' servers'
     return
    }
    for(const b of boxes){
     b.disabled=boxes.some(c=>c.checked&&dependencies[c.value]===b.value)
     if(b.disabled)b.checked=true
    }
    $('requiredLogs').hidden=!boxes.some(b=>b.disabled)
    const rights=values().rights
    $('grantCount').textContent=rights.length+' of '+boxes.length+' granted'
    for(const button of $('templates').querySelectorAll('button')){
     const keys=presets[button.textContent]
     button.setAttribute('aria-pressed',String(keys.length===rights.length&&keys.every(k=>rights.includes(k))))
    }
   }
   function applyRights(keys){
    for(const b of boxes)b.checked=keys.includes(b.value)
    sync()
   }
   function switchTo(u){
    if(u===selected&&baseline)return
    if(JSON.stringify(values())!==baseline&&!confirm('Discard unsaved changes?'))return
    load(u)
    $('memberName').focus()
   }
   function load(u){
    selected=u
    $('editorTitle').textContent=u?'Edit account':'New account'
    $('memberName').value=u?.name||''
    $('memberName').readOnly=!!u
    $('memberPassword').value=''
    $('memberPassword').required=!demo&&!u
    $('passwordLabel').textContent=u?'New password (optional)':'Password (8–256 characters)'
    $('disableMember').checked=!!u?.disabled
    $('submit').textContent=u?'Save changes':'Create account'
    $('error').textContent=''
    $('deleteMember').hidden=!u?.disabled
    $('revokeMember').hidden=!u?.sessions
    $('memberNote').textContent=demo?'Changes stay in this simulation.':u?
     u.sessions+' active session(s). Saving signs this user out everywhere.'+(u.disabled?'':' Disable and save before deleting.'):'Disabled accounts cannot sign in.'
    loadPermissions(u)
    baseline=JSON.stringify(values())
    renderList()
   }
   function loadPermissions(u){
    $('serverScope').value=u&&!u.servers?'all':'selected'
    $('allowAdvice').checked=!!u?.rights.includes('advice')
    for(const {pin,assigned,keys} of rows){
     assigned.checked=!!u?.servers?.[pin]
     for(const b of keys)b.checked=!!u?.servers?.[pin]?.includes(b.value)
    }
    applyRights(u?.rights||[])
   }
   $('directory').onkeydown=e=>{if(e.key==='Enter'&&e.target===$('findMember'))e.preventDefault()}
   $('findMember').oninput=renderList
   $('accountFilter').onchange=renderList
   $('addMember').onclick=()=>switchTo(undefined)
   $('undoMember').onclick=()=>load(selected)
   for(const b of boxes)b.onchange=sync
   for(const button of $('templates').querySelectorAll('button'))button.onclick=()=>applyRights(presets[button.textContent])
   $('copyRights').onchange=e=>{
    if(e.target.value!=='')loadPermissions(members[e.target.value])
    e.target.value=''
   }
   for(const action of ['delete','revoke']){
    $(action+'Member').onclick=async()=>{
     const target=selected
     if(!confirm(action==='delete'?'Permanently delete '+target.name+'? This cannot be undone.':'Sign '+target.name+' out on all devices?'))return
     const root=$('directory')
     root.inert=true
     $('submit').disabled=true
     try{
      await api('accounts:'+action,{name:target.name})
      if(!root.isConnected)return
      if(action==='delete'){
       members.splice(members.indexOf(target),1)
       $('copyRights').replaceChildren(new Option('Copy access from…',''),...members.map((u,i)=>new Option(u.name,i)))
       $('copyRights').hidden=!members.length
       load()
      }else{
       target.sessions=0
       $('revokeMember').hidden=true
       $('memberNote').textContent='Signed out on all devices. Saving edits will also end any new sessions.'
       renderList()
      }
     }catch(e){if(root.isConnected)$('error').textContent=e.message}
     finally{root.inert=false;if(root.isConnected)$('submit').disabled=false}
    }
   }
   load()
   $('memberName').focus()

  }catch(e){alert(e.message)}
 }
})
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()})
