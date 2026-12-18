// ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// ACMS core: module switcher, data loading, schema-driven forms / tables / record dialogs, sign-in.
const A={meta:null,data:null,module:'',tab:{},session:null,loading:null};
const MODULE_KEY='acmsModule';
const MODULES=[  // [key, permission needed (null = everyone), sub-tabs]
  ['dashboard',null,[]],['clients','clients.view',['all','c360']],['cases','cases.view',['all','active','closed','timeline']],
  ['hearings','cases.view',['today','upcoming','history','causeList']],['calendar','cases.view',['month','events']],
  ['tasks','tasks',[]],['documents','documents.view',['caseDocs','clientDocs','templates']],
  ['fees','billing.view',['invoices','payments','outstanding','expenses']],['communications','comms.view',[]],
  ['portal','portal',[]],['reports','reports',[]],['ai','ai',[]],['admin','admin',['staff','roles','notifications','firm','lists','aiOcr','audit']]];

const can=p=>!p||!!(A.meta&&A.meta.user&&(A.meta.user.perms||[]).includes(p));
const E=k=>A.meta.entities[k];
const F=(k,f)=>E(k).fields.find(x=>x.key===f);
const fl=k=>t('acms.f.'+k);
const rows=k=>(A.data&&A.data.db[k])||[];
const live=k=>rows(k).filter(r=>r.archived!=='Yes');
const byId=(k,id)=>rows(k).find(r=>String(r[E(k).id]).toLowerCase()===String(id||'').toLowerCase());
const today=()=>(A.data&&A.data.today)||(A.meta&&A.meta.today)||new Date().toISOString().slice(0,10);
const addDays=(iso,n)=>{const d=new Date(iso+'T00:00:00');d.setDate(d.getDate()+n);return d.toISOString().slice(0,10)};
const fmtD=s=>{if(!s)return '';const iso=String(s).slice(0,10);return /^\d{4}-\d\d-\d\d$/.test(iso)?fmtDay(iso)+(String(s).length>10?' '+String(s).slice(11,16):''):String(s)};
function money(v){
  const cur=(A.meta&&A.meta.settings.currency)||'₹',n=Number(v||0);
  return (n<0?'-':'')+cur+Math.abs(n).toLocaleString('en-IN',{minimumFractionDigits:2,maximumFractionDigits:2});
}
const STATUS_CLS={Open:'ok',Active:'ok',Scheduled:'info',Completed:'ok',Paid:'ok',Approved:'ok',Sent:'ok',Resolved:'ok',Done:'ok',Verified:'ok',Cleared:'ok',Final:'ok',Filed:'ok',
  Adjourned:'warn','Awaiting Next Date':'warn','Partially Paid':'warn',Pending:'warn',Draft:'warn','On Hold':'warn',Issued:'info',Planned:'info',
  Closed:'mute',Cancelled:'mute','Conflict Found':'bad','Requested from Client':'warn','Awaiting Submission':'warn'};
const pill=v=>v?`<span class="aPill ${STATUS_CLS[v]||''}">${esc(v)}</span>`:'';

/* ---------------------------------------------------------------- API */
async function aGet(path){
  const r=await fetchT(path,{},90000);let j;
  try{j=await r.json()}catch(e){throw Error(t('net.badResponse',{status:r.status}))}
  if(!r.ok){const err=Error(j.error||t('net.failed',{status:r.status}));err.code=j.errorCode;throw err}
  return j;
}
async function aPost(action,body={},ms=120000){
  try{return await post({action,...body},ms)}
  catch(e){if(e.code==='signin_required')openSignIn();throw e}
}
function aBusy(m){const b=$('acmsBusy');if(!b)return;b.textContent=m||'';b.style.display=m?'block':'none'}
function aErr(m){const b=$('acmsErr');b.textContent=m||'';b.style.display=m?'block':'none'}

async function acmsLoad(quiet){
  if(A.loading)return A.loading;
  A.loading=(async()=>{
    try{
      if(!quiet)aBusy(t('acms.ui.loading'));
      await loadConfig();
      if(!workbookReady()){
        A.meta=null;A.data=null;A.session=null;data=null;
        $('acmsMain').innerHTML='';renderUser();renderModuleSelect();return;
      }
      A.session=await aGet('/api/acms/session');
      if(!A.session.user){A.meta=null;A.data=null;renderModuleSelect();openSignIn();return}
      A.meta=await aGet('/api/acms/meta');A.data=await aGet('/api/acms/data');
      aErr('');renderUser();renderModuleSelect();
      if(document.body.classList.contains('acmsMode'))renderModule();
      if(typeof acmsAlertsTick==='function')acmsAlertsTick();
    }catch(e){
      if(e.code==='workbook_not_found'){A.data=null;data=null;await loadConfig()}
      show(e.message);
      if(e.code==='signin_required')openSignIn();
    }finally{aBusy('');A.loading=null}
  })();
  return A.loading;
}
async function reloadData(){A.data=await aGet('/api/acms/data');renderModule()}

/* ---------------------------------------------------------------- modules */
function allowedModules(){return MODULES.filter(([k,p])=>!A.meta||can(p))}
function renderModuleSelect(){
  const sel=$('moduleSelect');if(!sel)return;
  sel.innerHTML=allowedModules().map(([k])=>`<option value="${k}">${esc(t('acms.m.'+k))}</option>`).join('');
  sel.value=A.module||'dashboard';
}
function setModule(m,tab,push=true){
  const ok=allowedModules().some(([k])=>k===m);if(!ok)m='dashboard';
  A.module=m;if(tab)A.tab[m]=tab;
  localStorage.setItem(MODULE_KEY,m);
  if(push&&location.hash.slice(1)!==m)history.replaceState(null,'','#'+m);
  if($('moduleSelect'))$('moduleSelect').value=m;
  document.body.classList.toggle('acmsMode',m!=='tasks');
  $('acmsView').hidden=m==='tasks';
  if(m==='tasks'){if(typeof data!=='undefined'&&data)render();return}
  renderModule();
}
function renderTabs(){
  const mod=MODULES.find(x=>x[0]===A.module),tabs=mod?mod[2]:[];
  if(tabs.length&&!tabs.includes(A.tab[A.module]))A.tab[A.module]=tabs[0];
  $('acmsTabs').innerHTML=`<h2>${esc(t('acms.m.'+A.module))}</h2>`+(tabs.length?`<div class="aTabs" role="tablist">${tabs.map(x=>
    `<button type="button" role="tab" class="aTab ${A.tab[A.module]===x?'on':''}" data-tab="${x}" onclick="setTab('${x}')">${esc(t('acms.tab.'+x))}</button>`).join('')}</div>`:'');
}
function setTab(x){A.tab[A.module]=x;renderModule()}
const VIEWS={};  // module key -> render(main element, tab)
function renderModule(){
  if(!workbookReady()||!A.meta||!A.data||A.module==='tasks')return;
  renderTabs();
  const main=$('acmsMain');
  try{(VIEWS[A.module]||(()=>{main.innerHTML=''}))(main,A.tab[A.module])}
  catch(e){console.error(e);aErr(e.message)}
  applyI18n(main);
}

/* ---------------------------------------------------------------- dialogs (stackable) */
function openDlg(title,html,cls=''){
  const d=document.createElement('dialog');d.className='acmsDlg '+cls;
  d.innerHTML=`<div class="head"><b>${esc(title)}</b><button class="btn grey" type="button" data-close>${esc(t('common.close'))}</button></div>
    <div class="body"><div class="error dlgErr" role="alert"></div><div class="dlgBody">${html}</div></div>`;
  document.body.appendChild(d);
  d.querySelector('[data-close]').onclick=()=>d.close();
  d.addEventListener('close',()=>d.remove());
  d.showModal();return d;
}
const dlgBody=d=>d.querySelector('.dlgBody');
function closeTop(){const d=topDialog();if(d)d.close()}

/* ---------------------------------------------------------------- labels for records */
function recLabel(k,r){
  if(!r)return '';
  const title=r[E(k).title]||'';
  if(k==='hearings')return `${fmtD(r.date)} · ${r.caseTitle||r.caseId}${r.purpose?' · '+r.purpose:''}`;
  if(k==='payments')return `${r.receiptNo||r.paymentId} · ${money(r.amount)}`;
  if(k==='invoices')return `${r.invoiceNo||r.invoiceId} · ${money(r.total)}`;
  if(k==='communications')return `${fmtD(r.dateTime)} · ${String(r.summary||'').slice(0,60)}`;
  return String(title||r[E(k).id]);
}
function refLabel(k,id){const r=byId(k,id);return r?`${id} · ${recLabel(k,r)}`:String(id||'')}
function refLink(k,id){
  if(!id)return '';
  const r=byId(k,id);
  return `<a href="#" class="aLink" onclick="openRecord('${k}',${q(id)});return false">${esc(r?recLabel(k,r):id)}</a>`;
}
function acmsRefOptions(k,val){  // used by the task form to link tasks to clients / cases
  if(!A.data||!A.data.db[k])return null;
  return live(k).map(r=>{const id=r[E(k).id];return `<option value="${esc(id)}" ${String(id)===String(val)?'selected':''}>${esc(id+' · '+recLabel(k,r))}</option>`}).join('');
}

/* ---------------------------------------------------------------- values */
function cellHtml(k,f,v,r){
  if(v===''||v==null)return '';
  const type=f.type;
  if(type==='date'||type==='datetime')return esc(fmtD(v));
  if(type==='money')return esc(money(v));
  if(type==='pct')return esc(v+'%');
  if(type.startsWith('ref:'))return refLink(type.slice(4),v);
  if(f.key==='status'||f.key==='approval'||f.key==='engagement'||f.key==='conflictCheck')return pill(v);
  if(type==='path')return `<span class="aPath" title="${esc(v)}">${esc(String(v).split(/[\\/]/).pop())}</span>`;
  if(type==='email')return `<a href="mailto:${esc(v)}">${esc(v)}</a>`;
  if(type==='long')return esc(String(v).length>140?String(v).slice(0,140)+'…':v);
  return esc(v);
}

/* ---------------------------------------------------------------- lists (search + filters + table) */
function listHtml(id,k,list,cols,opts={}){
  const filters=(opts.filters||[]).map(f=>{
    const vals=[...new Set(list.map(r=>r[f]).filter(Boolean))].sort();
    return `<label><span>${esc(fl(f))}</span><select data-filter="${f}"><option value="">${esc(t('acms.ui.all'))}</option>${vals.map(v=>`<option>${esc(v)}</option>`).join('')}</select></label>`;
  }).join('');
  const add=opts.add!==false&&can(entityPerm(k,'edit'))?`<button class="btn green" type="button" data-add>${esc(t('acms.ui.add',{what:t('acms.e.'+k)}))}</button>`:'';
  return `<div class="aList" id="${id}" data-entity="${k}">
    <div class="aListBar"><label class="aSearch"><span>${esc(t('acms.ui.search'))}</span><input type="search" data-search></label>${filters}
      <label class="aArch"><input type="checkbox" data-archived><span>${esc(t('acms.ui.showArchived'))}</span></label>${opts.extra||''}${add}</div>
    <div class="aCount small" aria-live="polite"></div><div class="aTableWrap"></div></div>`;
}
function entityPerm(k,mode){const p=E(k).perm;return p==='admin'?'admin':`${p}.${mode}`}
function wireList(id,k,getRows,cols,opts={}){
  const box=$(id);if(!box)return;
  const draw=()=>{
    const qv=box.querySelector('[data-search]').value.trim().toLowerCase(),arch=box.querySelector('[data-archived]').checked;
    const fs=[...box.querySelectorAll('[data-filter]')].filter(s=>s.value);
    const list=getRows().filter(r=>(arch||r.archived!=='Yes')&&fs.every(s=>String(r[s.dataset.filter]||'')===s.value)&&
      (!qv||Object.values(r).some(v=>String(v??'').toLowerCase().includes(qv))));
    box.querySelector('.aCount').textContent=t('acms.ui.count',{n:list.length});
    box.querySelector('.aTableWrap').innerHTML=tableHtml(k,list,cols,opts);
  };
  box.addEventListener('input',draw);box.addEventListener('change',draw);
  const add=box.querySelector('[data-add]');if(add)add.onclick=()=>openForm(k,null,typeof opts.preset==='function'?opts.preset():opts.preset||{});
  draw();
}
function tableHtml(k,list,cols,opts={}){
  if(!list.length)return `<div class="aEmpty">${esc(opts.empty||t('acms.ui.none'))}</div>`;
  const fs=cols.map(c=>typeof c==='string'?F(k,c)||{key:c,type:'text'}:c);
  return `<table class="aTable"><thead><tr>${fs.map(f=>`<th>${esc(f.label!==undefined?f.label:fl(f.key))}</th>`).join('')}</tr></thead><tbody>${
    list.map(r=>{const id=r[E(k).id];return `<tr class="${r.archived==='Yes'?'arch':''} ${r.overdue?'overdue':''}" data-id="${esc(id)}" tabindex="0" onclick="openRecord('${k}',${q(id)})" onkeydown="if(event.key==='Enter')this.click()">${
      fs.map(f=>`<td>${f.render?f.render(r):cellHtml(k,f,r[f.key],r)}</td>`).join('')}</tr>`}).join('')}</tbody></table>`;
}

/* ---------------------------------------------------------------- schema-driven form */
function inputHtml(k,f,val,preset){
  const n=f.key,req=f.required?'required':'',v=val??'';
  const type=f.type,lists=A.data.lists;
  if(type.startsWith('list:')||type==='yesno'){
    const opts=type==='yesno'?lists.yesno:(lists[type.slice(5)]||[]);
    const all=v&&!opts.includes(v)?[v,...opts]:opts;
    return `<select name="${n}" ${req}><option value="">${esc(t(f.required?'common.select':'common.optional'))}</option>${all.map(o=>`<option ${o===v?'selected':''}>${esc(o)}</option>`).join('')}</select>`;
  }
  if(type.startsWith('ref:')){
    const rk=type.slice(4);let opts=live(rk);
    if(rk==='cases'&&preset&&preset.clientId&&n==='caseId')opts=opts.filter(c=>c.clientId===preset.clientId||c.caseId===v);
    if(rk==='invoices')opts=opts.filter(i=>i.status!=='Cancelled'&&i.status!=='Draft'&&(i.balance>0||i.invoiceId===v));
    return `<select name="${n}" ${req} data-ref="${rk}"><option value="">${esc(t(f.required?'common.select':'common.optional'))}</option>${opts.map(r=>{const id=r[E(rk).id];
      return `<option value="${esc(id)}" ${String(id)===String(v)?'selected':''}>${esc(id+' · '+recLabel(rk,r))}</option>`}).join('')}</select>`;
  }
  if(type==='staff')return `<input name="${n}" value="${esc(v)}" list="acmsStaffList" maxlength="300" ${req}>`;
  if(type==='long')return `<textarea name="${n}" rows="${n==='body'?14:3}" maxlength="${n==='body'?20000:5000}" ${req}>${esc(v)}</textarea>`;
  if(type==='date')return `<input type="date" name="${n}" value="${esc(String(v).slice(0,10))}" ${req}>`;
  if(type==='time')return `<input type="time" name="${n}" value="${esc(v)}" ${req}>`;
  if(type==='datetime')return `<input type="datetime-local" name="${n}" value="${esc(String(v).replace(' ','T').slice(0,16))}" ${req}>`;
  if(type==='money'||type==='num'||type==='pct')return `<input type="number" name="${n}" value="${esc(v)}" min="0" step="${type==='num'?'1':'0.01'}" ${req}>`;
  if(type==='email')return `<input type="email" name="${n}" value="${esc(v)}" maxlength="300" ${req}>`;
  if(type==='path')return `<div class="aPathPick"><input name="${n}" value="${esc(v)}" maxlength="1000" ${req} placeholder="C:\\...\\file.pdf"><button class="btn outline" type="button" data-browse>${esc(t('acms.ui.browse'))}</button></div>`;
  return `<input name="${n}" value="${esc(v)}" maxlength="300" ${req}>`;
}
const HIDDEN_FIELDS=new Set(['archived','createdOn','createdBy','updatedOn','updatedBy','pinHash']);
const AUTO_FIELDS={invoices:['taxAmount','total'],cases:['nextHearing'],documents:['version']};
function openForm(k,id,preset={},onSaved){
  if(!can(entityPerm(k,'edit')))return show(t('server.acms.forbidden'));
  const rec=id?byId(k,id):null,ent=E(k);
  const fields=ent.fields.filter(f=>f.type!=='id'&&!HIDDEN_FIELDS.has(f.key)&&!(AUTO_FIELDS[k]||[]).includes(f.key));
  const title=rec?t('acms.ui.editTitle',{what:t('acms.e.'+k),id}):t('acms.ui.newTitle',{what:t('acms.e.'+k)});
  const html=`<form class="grid aForm" novalidate>${FORM_ERR}${fields.map(f=>{
      const v=rec?rec[f.key]:(preset[f.key]??'');
      const wide=f.type==='long'||f.type==='path'?'full':'';
      return `<label class="${f.required?'required':''} ${wide}"><span>${esc(fl(f.key))}</span>${inputHtml(k,f,v,rec||preset)}</label>`}).join('')}
    <datalist id="acmsStaffList">${(A.data.lists.staff||[]).map(s=>`<option value="${esc(s)}">`).join('')}</datalist>
    ${k==='invoices'?`<div class="full small">${esc(t('acms.ui.taxHint'))}</div>`:''}
    <div class="full actions"><button class="btn green" type="submit">${esc(t('common.save'))}</button></div></form>`;
  const d=openDlg(title,html,'wide');const form=d.querySelector('form');
  if(k==='payments'){const inv=form.elements.invoiceId,amt=form.elements.amount;
    inv.addEventListener('change',()=>{const i=byId('invoices',inv.value);if(i&&!amt.value)amt.value=i.balance;
      if(i&&form.elements.clientId&&!form.elements.clientId.value)form.elements.clientId.value=i.clientId})}
  if(form.elements.clientId&&form.elements.caseId&&form.elements.caseId.tagName==='SELECT'){
    form.elements.caseId.addEventListener('change',()=>{const c=byId('cases',form.elements.caseId.value);
      if(c&&form.elements.clientId.tagName==='SELECT'&&!form.elements.clientId.value)form.elements.clientId.value=c.clientId})}
  const br=form.querySelector('[data-browse]');
  if(br)br.onclick=async()=>{try{const r=await aPost('acms.browseDocument',{initialPath:form.elements.filePath.value});if(r.path){form.elements.filePath.value=r.path;
    if(form.elements.title&&!form.elements.title.value)form.elements.title.value=r.path.split(/[\\/]/).pop().replace(/\.[^.]+$/,'')}}catch(e){formErr(form,e.message)}};
  const orig=Object.fromEntries(new FormData(form));
  form.onsubmit=async e=>{
    e.preventDefault();
    const vals=Object.fromEntries(new FormData(form)),send={};
    for(const [key,v] of Object.entries(vals))if(!rec||v!==orig[key])send[key]=v;
    if(rec&&!Object.keys(send).length){d.close();return}
    const ok=await submitForm(form,false,async()=>{const r=await aPost('acms.save',{entity:k,id:id||'',values:send});form._id=r.id});
    if(ok){d.close();await reloadData();if(onSaved)onSaved(form._id);else if(!rec&&['clients','cases'].includes(k))openRecord(k,form._id)}
  };
  return d;
}

async function archiveRecord(k,id,restore){
  if(!restore&&!confirm(t('acms.ui.confirmArchive',{id})))return;
  try{await aPost('acms.archive',{entity:k,id,restore:!!restore});closeTop();await reloadData()}catch(e){show(e.message)}
}

/* ---------------------------------------------------------------- record dialog */
const RECORD_EXTRAS={};  // entity -> (record) => html of extra actions/sections
function fieldsHtml(k,r,skip=[]){
  const fs=E(k).fields.filter(f=>!HIDDEN_FIELDS.has(f.key)&&!skip.includes(f.key)&&r[f.key]!==''&&r[f.key]!=null);
  return `<dl class="aFields">${fs.map(f=>`<dt>${esc(fl(f.key))}</dt><dd>${f.type==='long'?`<div class="aLong">${esc(r[f.key])}</div>`:cellHtml(k,f,r[f.key],r)}</dd>`).join('')}</dl>
    <div class="small aMeta">${esc(t('acms.ui.createdBy',{who:r.createdBy||'-',when:fmtD(r.createdOn)}))} · ${esc(t('acms.ui.updatedBy',{who:r.updatedBy||'-',when:fmtD(r.updatedOn)}))}</div>`;
}
function recordActions(k,r){
  const id=r[E(k).id],edit=can(entityPerm(k,'edit'));
  return `<div class="actions aRecActions">${edit?`<button class="btn blue" type="button" onclick="openForm('${k}',${q(id)})">${esc(t('acms.ui.edit'))}</button>`:''}
    ${(RECORD_EXTRAS[k]||(()=>''))(r)}
    ${edit?(r.archived==='Yes'?`<button class="btn outline" type="button" onclick="archiveRecord('${k}',${q(id)},true)">${esc(t('acms.ui.restore'))}</button>`
      :`<button class="btn outline" type="button" onclick="archiveRecord('${k}',${q(id)})">${esc(t('acms.ui.archive'))}</button>`):''}</div>`;
}
const RECORD_VIEWS={};  // entity -> (record) => custom dialog (Client 360, case)
function openRecord(k,id){
  if(k==='tasks'){setModule('tasks');if(typeof openEditTask==='function')setTimeout(()=>openEditTask(id),50);return}
  const r=byId(k,id);if(!r)return show(t('server.acms.notFound',{id}));
  if(RECORD_VIEWS[k])return RECORD_VIEWS[k](r);
  return openDlg(`${t('acms.e.'+k)} ${id}`,recordActions(k,r)+fieldsHtml(k,r),'wide');
}

/* ---------------------------------------------------------------- sign-in / user */
function renderUser(){
  const b=$('btnUser');if(!b)return;
  const u=A.session&&A.session.user;
  b.textContent=u?t('acms.ui.userBadge',{name:u.name,role:u.role}):t('acms.ui.signIn');
  b.hidden=!(A.session&&(A.session.signinRequired||A.session.staff.length));
}
function openSignIn(){
  if(document.querySelector('dialog.signIn'))return;
  const s=A.session||{staff:[]},u=s.user;
  const staff=s.staff||[];
  const html=`<form class="aForm signInForm" novalidate>${FORM_ERR}
    <p class="small">${esc(t(s.signinRequired?'acms.ui.signInNeeded':'acms.ui.signInOptional'))}</p>
    <label class="required"><span>${esc(t('acms.ui.staffMember'))}</span><select name="staffId" required><option value="">${esc(t('common.select'))}</option>
      ${staff.map(x=>`<option value="${esc(x.staffId)}" data-pin="${x.hasPin?1:0}">${esc(x.name+' · '+x.role)}</option>`).join('')}</select></label>
    <label><span>${esc(t('acms.ui.pin'))}</span><input name="pin" type="password" inputmode="numeric" autocomplete="current-password" maxlength="12"></label>
    <div class="actions"><button class="btn green" type="submit">${esc(t('acms.ui.signIn'))}</button>
    ${u&&u.id?`<button class="btn outline" type="button" data-out>${esc(t('acms.ui.signOut'))}</button>`:''}</div></form>`;
  const d=openDlg(t('acms.ui.signInTitle'),html,'signIn');const form=d.querySelector('form');
  const out=form.querySelector('[data-out]');if(out)out.onclick=async()=>{await aPost('acms.signOut');d.close();location.reload()};
  form.onsubmit=async e=>{e.preventDefault();
    const ok=await submitForm(form,false,()=>aPost('acms.signIn',Object.fromEntries(new FormData(form))));
    if(ok){d.close();location.reload()}};
}

/* ---------------------------------------------------------------- start */
async function acmsInit(){
  const sel=$('moduleSelect');
  window.addEventListener('hashchange',()=>{const m=location.hash.slice(1);if(m&&m!==A.module)setModule(m,null,false)});
  A.module=location.hash.slice(1)||localStorage.getItem(MODULE_KEY)||'dashboard';
  renderModuleSelect();
  setModule(A.module,null,false);
  await acmsLoad();
  if(!allowedModules().some(([k])=>k===A.module))setModule('dashboard',null,false);  // e.g. remembered module not permitted for this user
}
