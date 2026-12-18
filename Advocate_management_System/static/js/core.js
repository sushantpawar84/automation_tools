// ACMS - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Shared state, HTML escaping, messages and the API client (post)
let data=null, cfg=null, statusTaskId='', pendingWorkbook='', editingTaskId='';
const done=['completed','closed','cancelled'];
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
const q=v=>esc(JSON.stringify(String(v??'')));  // safe JS string literal inside an HTML attribute
const cls=s=>{s=String(s).toLowerCase();return s==='in progress'?'inprogress':s==='waiting'||s==='blocked'?'waiting':''};

/* Messages go to the error box of the top-most open dialog, so they are never hidden behind a popup. */
function topDialog(){const open=[...document.querySelectorAll('dialog[open]')];return open[open.length-1]||null}
function msgBox(){const d=topDialog();return d&&d.querySelector('.formErr,.dlgErr')||(document.body.classList.contains('needsWorkbook')?$('setupErr'):document.body.classList.contains('acmsMode')?$('acmsErr'):$('err'))}
function show(m){
  const b=msgBox();b.textContent=m;b.style.display='block';
  if(b.id!=='err')b.scrollIntoView({block:'nearest',behavior:'smooth'});
}
function hideErr(){document.querySelectorAll('#err,#acmsErr,#setupErr,.formErr,.dlgErr').forEach(b=>{b.style.display='none';b.textContent=''})}
function busy(m){$('busy').textContent=m||'';$('busy').style.display=m?'block':'none'}
function loading(on,text){$('loaderText').textContent=text||t('loader.loading');$('loader').style.display=on?'flex':'none'}

function fetchT(u,o={},ms=0){
  o={...o,headers:{...(o.headers||{}),'X-Dashboard-Lang':LANG}};  // server answers in the user's language
  if(!ms)return fetch(u,o);
  const c=new AbortController(),tm=setTimeout(()=>c.abort(),ms);
  return fetch(u,{...o,signal:c.signal})
    .catch(e=>{if(e.name==='AbortError'){const err=Error(t('net.timeout'));err.timeout=true;throw err}throw e})
    .finally(()=>clearTimeout(tm));
}
async function post(o,ms=0){
  let r,x;
  try{r=await fetchT('/api/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(o)},ms)}
  catch(e){throw Error(e.timeout?e.message:t('net.unreachable'))}
  try{x=await r.json()}catch(e){throw Error(t('net.badResponse',{status:r.status}))}
  if(!r.ok){const err=Error(x.error||t('net.failed',{status:r.status}));err.code=x.errorCode;throw err}
  return x;
}
