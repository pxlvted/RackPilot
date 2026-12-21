function renderStorage(container,n,inventory){
 const drives=inventory.drives||[]
 const fmt=b=>Number.isFinite(b)?(b/2**30).toFixed(1)+' GiB':'Unknown'
 const state=inventory.storage
 const labels={models:'Model weights',data:'Training data',cache:'Cache',output:'Models and saves'}
 container.innerHTML='<h3>Mounted volumes</h3><div class="volumes">'+drives.map(d=>{
  const percent=d.total?Math.min(100,Math.max(0,Math.round(d.used/d.total*100))):0
  return `<div><b>${esc(d.label||d.path)}</b><code>${esc(d.path)}</code>
   <div class="bar"><div style="width:${percent}%"></div></div>
   <span>${fmt(d.free)} free of ${fmt(d.total)} · ${esc(d.fs||'')} · ${d.writable?'Writable':'Check folder permissions'}</span></div>`
 }).join('')+'</div>'
 if(!state?.locations){
  const p=document.createElement('p')
  p.textContent='Connect an updated worker to configure storage.'
  container.append(p)
  return
 }
 hostStorage(container,n,inventory,fmt)
 const panel=document.createElement('div')
 panel.className='store-config'
 panel.innerHTML='<h3>Storage for new jobs</h3><p>Choose mounted drives and writable subfolders. Existing files stay in place. Training data includes the text you submit. The output folder stores exported models, checkpoints and chat. Changing model weights folders may trigger a new download.</p>'
 const fields={}
 for(const [key,label] of Object.entries(labels)){
  const row=state.locations[key]
  const field=document.createElement('div')
  field.className='store-field'
  field.innerHTML=`<b>${label}</b><select aria-label="${label} drive"></select>
   <input type="text" placeholder="Rackpilot/${key}" aria-label="${label} folder">
   <code></code><span class="store-error"></span>`
  const select=field.querySelector('select'),input=field.querySelector('input')
  select.add(new Option('Worker default',''))
  for(const d of drives)select.add(new Option(d.path+' · '+fmt(d.free)+' free',d.id))
  if(row.drive&&!drives.some(d=>d.id===row.drive))select.add(new Option('Missing drive',row.drive))
  select.value=row.drive||''
  input.value=row.folder||''
  function preview(){
   const drive=drives.find(d=>d.id===select.value)
   input.disabled=!select.value
   field.querySelector('code').textContent=!select.value?row.defaultPath:drive?
    drive.path.replace(/[\\/]+$/,'')+'/'+input.value:'Reconnect this drive or choose another'
   field.querySelector('span').textContent=''
  }
  select.onchange=()=>{
   if(!input.value&&select.value){
    const d=drives.find(d=>d.id===select.value)
    const root=d?.path.replaceAll('\\','/').replace(/\/+$/,'')+'/'
    const home=state.home.replaceAll('\\','/')
    input.value=(home.startsWith(root)?home.slice(root.length):'Rackpilot')+'/'+key
   }
   preview()
  }
  input.oninput=preview
  input.onkeydown=e=>{if(e.key==='Enter')e.preventDefault()}
  preview()
  field.querySelector('span').textContent=row.error||''
  fields[key]={select,input}
  panel.append(field)
 }
 const save=document.createElement('button'),message=document.createElement('p')
 save.type='button';save.className='primary';save.textContent='Save storage settings'
 message.setAttribute('role','status')
 save.onclick=async()=>{
  const locations={}
  for(const [k,{select,input}] of Object.entries(fields)){
   locations[k]={drive:select.value,folder:select.value?input.value.trim():''}
  }
  save.disabled=true
  try{
   inventory.storage=await api('storage',{pin:n.pin,storage:{locations}})
   renderStorage(container,n,inventory)
   panel.querySelector('[role=status]').textContent='Saved. New jobs will use these folders.'
  }catch(e){message.textContent=e.message;message.className='store-error';save.disabled=false}
 }
 panel.append(save,message)
 container.append(panel)
}
function hostStorage(container,n,inventory,fmt){
 const section=document.createElement('div')
 section.className='store-config'
 const docker=inventory.drives.some(d=>d.path==='/worker')&&inventory.drives.some(d=>d.fs==='overlay'||d.path==='/')
 const disks=inventory.disks||[]
 const missing=inventory.unmounted||[]
 const blocked=inventory.unavailableMounts||[]
 section.innerHTML='<h3>Physical drives</h3>'+
 disks.map(d=>'<code>'+esc(d.device||d.name||'Disk')+' · '+fmt(d.size)+'</code>').join('')+
 missing.map(d=>'<p>'+esc(d.device)+' · '+fmt(d.size)+' · No mount visible to this worker</p>').join('')+
 blocked.map(d=>'<p>'+esc(d.path)+' · '+esc(d.reason)+'</p>').join('')+
 '<p>Only mounted filesystems appear in the selectors. Mount existing data drives persistently on the host, for example under /mnt/data. Ensure the worker can write to its folder.</p>'
 container.append(section)
 if(!docker)return
 if(!n.tunnel){section.insertAdjacentHTML('beforeend','<p>For a manual Docker installation, share a writable /mnt/data/rackpilot folder when installing the worker.</p>');return}
 section.insertAdjacentHTML('beforeend','<p>Docker limits which host folders this worker sees. Scan mounted and unmounted drives using the SSH login for '+esc(n.tunnel.username)+'. The password is used once per action.</p><div class="store-field"><input type="password" autocomplete="off" aria-label="Host SSH password" placeholder="SSH password"><button type="button">Scan host drives</button><select hidden aria-label="Host drive"></select></div><button type="button" hidden>Share drive</button><p role="status"></p>')
 const [scan,share]=section.querySelectorAll('button'),pass=section.querySelector('input'),select=section.querySelector('select'),msg=section.querySelector('[role=status]')
 async function request(attach){
  if(!pass.value){msg.textContent='Enter your SSH password.';pass.focus();return}
  const mount=attach&&select.selectedOptions[0]?.dataset.mode==='mount'
  if(attach&&!confirm((mount?'Mount this existing filesystem read-write and add it to /etc/fstab for future boots? No formatting. ':'')+'Share the rackpilot folder on '+select.selectedOptions[0].text+'? This creates the folder if needed, replaces the managed Docker container and restarts the worker. Files in mounted folders stay in place. Unsaved settings and changes inside the container outside mounts will be lost.'))return
  scan.disabled=share.disabled=true
  msg.textContent=attach?'Connecting storage and restarting worker…':'Scanning host mounts…'
  try{
   const task=api(attach?'drives:share':'drives:scan',{pin:n.pin,password:pass.value,token:select.value,mount})
   pass.value=''
   const data=await task
   if(attach){
    if(!data.drives?.some(d=>d.path===select.selectedOptions[0].dataset.path))throw Error('Refresh Storage to verify the new mount.')
    Object.assign(inventory,data)
    renderStorage(container,n,inventory)
    container.querySelector('.store-config [role=status]').textContent='Drive connected. Select it below and save your settings.'
    return
   }
   select.replaceChildren()
   const notes=[]
   const reasons={unknown:'No recognizable filesystem. Check the disk before initializing it.',unsupported:'Unsupported filesystem for automatic mounting.',configured:'Already listed in /etc/fstab. Check its host mount.',occupied:'Mount directory already exists. Check the host.'}
   for(const d of data){
    const label=d.source+' · '+(d.size?fmt(d.size)+' · ':'')+d.fs
    if(d.mode&&d.mode!=='mount'){notes.push(label+' — '+reasons[d.mode]);continue}
    const option=new Option(label+' · '+(d.mode==='mount'?'Unmounted':d.path),d.token)
    option.dataset.path=d.path
    option.dataset.mode=d.mode||'share'
    select.add(option)
   }
   select.hidden=share.hidden=!select.length
   select.onchange=()=>{share.textContent=select.selectedOptions[0]?.dataset.mode==='mount'?'Mount and share drive':'Share drive'}
   select.onchange()
   if(select.length)notes.unshift('Choose a drive and re-enter your SSH password to connect it.')
   msg.textContent=notes.join(' ')||'No unused data devices found. Check that the host sees the disk and that it is writable.'
  }catch(e){msg.textContent=e.message}
  finally{scan.disabled=share.disabled=false}
 }
 scan.onclick=()=>request(false)
 share.onclick=()=>request(true)
}
