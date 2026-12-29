const rackStore=window.demoStorage||localStorage
// Apply the preference before the browser paints either page.
;(()=>{
 const key='rackpilot.theme'
 const system=matchMedia('(prefers-color-scheme: dark)')
 const root=document.documentElement
 let choice,button
 try{choice=rackStore.getItem(key)}catch{}
 function apply(){
  const dark=choice==='dark'||(choice!=='light'&&system.matches)
  root.dataset.theme=dark?'dark':'light'
  if(!button)return
  button.title=dark?'Switch to light mode':'Switch to dark mode'
  button.setAttribute('aria-pressed',String(dark))
 }
 apply()
 system.addEventListener('change',apply)
 window.addEventListener('storage',event=>{
  if(event.key===key||event.key===null){choice=event.newValue;apply()}
 })
 document.addEventListener('DOMContentLoaded',()=>{
  button=document.getElementById('themeSwitch')
  button.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path class="moon" d="M20.8 13.1A9 9 0 0 1 10.9 3.2a9 9 0 1 0 9.9 9.9Z"/><g class="sun"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></g></svg>'
  apply()
  button.onclick=()=>{
   choice=root.dataset.theme==='dark'?'light':'dark'
   apply()
   try{rackStore.setItem(key,choice)}catch{}
  }
 })
})()
