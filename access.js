const can=key=>account.admin||account.rights.includes(key)
const accountEvents=new BroadcastChannel('rackpilot-account')
accountEvents.onmessage=()=>location.replace('/')
;(()=>{
 const restrictions={
  jobs:'[data-action=start]',logs:'[data-action=logs],#ovLogs',
  nodes:'#add,[data-action=pair],#ovRemove',
  terminal:'[data-page=Terminal],[data-action=ssh]',
  storage:'[data-panel=storage]',
  models:'[data-page=Models],[data-action=models],[data-panel=models]',
  manage:'.model-tools,.model-storage label,.model-storage button',
  train:'#selectIdle,#train,#hint,#training',
  host:'#chatSetup,#unload,.model-cpu',
  chat:'[data-page=Chat],#openChat'
 }
 const style=document.createElement('style')
 style.textContent=Object.entries(restrictions).filter(([key])=>!can(key))
  .map(([,selector])=>selector+'{display:none!important}').join('\n')+
  (!can('train')&&!can('chat')?'#team{display:none!important}':'')+
  '.heading .row{flex-wrap:wrap}.rights label{display:flex;align-items:center;gap:10px;padding:7px 0}.rights input{width:auto}#logout{overflow-wrap:anywhere}'
 document.head.append(style)
})()
window.addEventListener('DOMContentLoaded',()=>{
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
   modal('Accounts',`<label>Account<select id="member"><option value="">Create account</option></select></label>
    <p>Signed in as ${esc(account.name)} (administrator)</p>
    <label>Username<input id="memberName" required maxlength="40" autocomplete="off"></label>
    <label><span id="passwordLabel"></span><input type="password" minlength="12" maxlength="256" id="memberPassword" autocomplete="new-password"></label>
    <p>All accounts can view cluster status, job names and hardware details. Permissions apply to every worker.</p>
    <div class="rights">${Object.entries(labels).map(([key,label])=>'<label><input type="checkbox" value="'+key+'">'+esc(label)+'</label>').join('')}</div>
    <label class="pick"><input type="checkbox" id="disableMember"> Disable account</label>
    <p>Saving changes signs this user out on all devices.</p>`,'Create account',async()=>{
     await api($('member').value?'accounts:edit':'accounts:create',{
      name:$('memberName').value.trim(),password:$('memberPassword').value,
      rights:boxes.filter(b=>b.checked).map(b=>b.value),disabled:$('disableMember').checked
     })
    })
   const select=$('member'),boxes=[...document.querySelectorAll('.rights input')]
   for(const u of users)if(!u.admin)select.add(new Option(u.name+(u.disabled?' (disabled)':''),u.name))
   function sync(){
    for(const b of boxes){
     b.disabled=boxes.some(c=>c.checked&&dependencies[c.value]===b.value)
     if(b.disabled)b.checked=true
    }
   }
   for(const b of boxes)b.onchange=sync
   select.onchange=()=>{
    const u=users.find(v=>v.name===select.value)
    $('memberName').value=select.value
    $('memberName').readOnly=!!u
    $('memberPassword').value=''
    $('memberPassword').required=!u
    $('passwordLabel').textContent=u?'New password (leave blank to keep current)':'Password (at least 12 characters)'
    $('disableMember').checked=!!u?.disabled
    $('submit').textContent=u?'Save changes':'Create account'
    $('error').textContent=''
    for(const b of boxes)b.checked=!!u?.rights.includes(b.value)
    sync()
   }
   select.onchange()
  }catch(e){alert(e.message)}
 }
})
window.addEventListener('pageshow',event=>{if(event.persisted)location.reload()})
