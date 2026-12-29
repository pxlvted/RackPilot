const can=key=>account.admin||account.rights.includes(key)
const accountEvents=demo?{}:new BroadcastChannel('rackpilot-account')
accountEvents.onmessage=()=>location.replace('/')
;(()=>{
 const restrictions={
  jobs:'[data-action=start]',logs:'[data-action=logs],#ovLogs',
  nodes:'#add,[data-action=pair],#ovRemove',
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
   const users=await api('accounts:list'),{labels,dependencies}=await api('auth:me')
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
     <p>Everyone can see cluster status, job names and hardware. Access applies to every worker.</p>
     <div class="row" id="templates">${Object.keys(presets).map(t=>'<button type="button">'+t+'</button>').join('')}
      <select id="copyRights" aria-label="Copy permissions from" ${members.length?'':'hidden'}><option value="">Copy access from…</option>${members.map((u,i)=>'<option value="'+i+'">'+esc(u.name)+'</option>').join('')}</select>
     </div>
     <div class="rights">${Object.entries(labels).map(([k,label])=>`<label><input type="checkbox" value="${esc(k)}"><span>${esc(titles[k]||k)}<small>${esc(label)}</small></span></label>`).join('')}</div>
     <small id="requiredLogs">Running jobs requires job logs.</small>
     <div class="row memberActions"><label class="row"><input type="checkbox" id="disableMember"> Disable account</label>
      <button type="button" id="revokeMember">Sign out everywhere</button>
      <button type="button" id="deleteMember">Delete account</button></div>
     <small id="memberNote"></small>
    </section></div>`,'Create account',async()=>{
     if(selected&&!selected.disabled&&$('disableMember').checked&&!confirm('Disable '+selected.name+' and sign them out everywhere?'))throw Error('Changes have not been saved.')
     await api(selected?'accounts:edit':'accounts:create',values())
    })
   const boxes=[...$('directory').querySelectorAll('.rights input')]
   function values(){
    return {name:$('memberName').value.trim(),password:$('memberPassword').value,
     rights:boxes.filter(b=>b.checked).map(b=>b.value),disabled:$('disableMember').checked}
   }
   function renderList(){
    const query=$('findMember').value.trim().toLowerCase(),filter=$('accountFilter').value
    const visible=members.filter(u=>u.name.toLowerCase().includes(query)&&
     (!filter||filter===(u.disabled?'Disabled':'Enabled')||(filter==='Signed in'&&u.sessions)||u.rights.includes(filter)))
    $('memberCount').textContent=visible.length+' of '+members.length+' members'
    $('memberList').replaceChildren(...visible.map(u=>{
     const button=document.createElement('button')
     button.type='button'
     button.setAttribute('aria-pressed',String(u===selected))
     button.innerHTML='<b>'+esc(u.name)+'</b><small>'+(u.disabled?'Disabled':'Enabled')+' · '+(u.rights.length?u.rights.length+' granted':'View only')+(u.sessions?' · Signed in':'')+'</small>'
     button.onclick=()=>switchTo(u)
     return button
    }))
    if(!visible.length)$('memberList').textContent=members.length?'No matching accounts':'No members yet'
   }
   function sync(){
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
    applyRights(u?.rights||[])
    baseline=JSON.stringify(values())
    renderList()
   }
   $('directory').onkeydown=e=>{if(e.key==='Enter'&&e.target===$('findMember'))e.preventDefault()}
   $('findMember').oninput=renderList
   $('accountFilter').onchange=renderList
   $('addMember').onclick=()=>switchTo(undefined)
   $('undoMember').onclick=()=>load(selected)
   for(const b of boxes)b.onchange=sync
   for(const button of $('templates').querySelectorAll('button'))button.onclick=()=>applyRights(presets[button.textContent])
   $('copyRights').onchange=e=>{
    if(e.target.value!=='')applyRights(members[e.target.value].rights)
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
