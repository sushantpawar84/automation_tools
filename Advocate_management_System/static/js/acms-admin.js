// ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Administration (staff, roles, notifications & automation, firm, lists, AI & OCR, audit log) and in-app notifications.
VIEWS.admin=(main,tab)=>{
  const s=A.meta.settings;
  const saveForm=(id,build)=>{const f=$(id);f.onsubmit=async e=>{e.preventDefault();
    const ok=await submitForm(f,false,async()=>{const r=await aPost('acms.settings',{values:build(Object.fromEntries(new FormData(f)),f)});A.meta.settings=r.settings});
    if(ok){A.meta=await aGet('/api/acms/meta');show(t('acms.ui.settingsSaved'))}}};
  const inp=(name,label,val,type='text',extra='')=>`<label><span>${esc(label)}</span><input name="${name}" type="${type}" value="${esc(val??'')}" ${extra}></label>`;
  const chk=(name,label,on)=>`<label class="checkRow full"><input type="checkbox" name="${name}" ${on?'checked':''}><span>${esc(label)}</span></label>`;
  if(tab==='staff'){
    main.innerHTML=`<div class="aInfo">${esc(t('acms.ui.staffIntro'))}</div>`+listHtml('staffList','staff',rows('staff'),[],{filters:['role','active']});
    wireList('staffList','staff',()=>rows('staff'),['staffId','name','role','email','phone','active',{key:'hasPin',label:t('acms.ui.pin'),render:r=>r.hasPin?'✓':''}]);
    return;
  }
  if(tab==='roles'){
    const perms=['clients.view','clients.edit','cases.view','cases.edit','documents.view','documents.edit','billing.view','billing.edit','comms.view','comms.edit','tasks','reports','ai','portal','admin'];
    main.innerHTML=`<div class="aInfo">${esc(t('acms.ui.rolesIntro'))}</div><div class="aTableWrap"><table class="aTable aMatrix" id="roleMatrix"><thead><tr><th>${esc(fl('role'))}</th>${perms.map(p=>`<th>${esc(t('acms.perm.'+p))}</th>`).join('')}</tr></thead>
      <tbody>${A.meta.roles.map(r=>`<tr><td><b>${esc(r)}</b></td>${perms.map(p=>`<td>${(A.meta.rolePerms[r]||[]).includes(p)?'✓':''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
      <ul class="small">${['docAccess','restricted','client','tenant'].map(k=>`<li>${esc(t('acms.ui.rolesNote.'+k))}</li>`).join('')}</ul>`;
    return;
  }
  if(tab==='notifications'){
    const r=s.reminders,au=s.automation;
    main.innerHTML=`<form class="grid aForm" id="notifForm" novalidate>${FORM_ERR}
      <h3 class="full">${esc(t('acms.set.reminders'))}</h3>
      ${inp('hearingDays',t('acms.set.hearingDays'),(r.hearingDays||[]).join(', '))}${inp('hearingMorning',t('acms.set.hearingMorning'),r.hearingMorning,'time')}
      ${inp('meetingMinutes',t('acms.set.meetingMinutes'),r.meetingMinutes,'number','min="0" max="1440"')}${inp('filingDays',t('acms.set.filingDays'),r.filingDays,'number','min="0" max="90"')}
      ${inp('feeDays',t('acms.set.feeDays'),r.feeDays,'number','min="0" max="90"')}${inp('docExpiryDays',t('acms.set.docExpiryDays'),r.docExpiryDays,'number','min="0" max="365"')}
      <h3 class="full">${esc(t('acms.set.automation'))}</h3>
      ${chk('autoNextHearing',t('acms.set.autoNextHearing'),au.autoNextHearing)}${chk('autoInvoiceStatus',t('acms.set.autoInvoiceStatus'),au.autoInvoiceStatus)}
      ${chk('autoTimeline',t('acms.set.autoTimeline'),au.autoTimeline)}${chk('suggestTasks',t('acms.set.suggestTasks'),au.suggestTasks)}
      <div class="full actions"><button class="btn green" type="submit">${esc(t('common.save'))}</button>
      <button class="btn outline" type="button" onclick="enableDesktopAlerts()">${esc(t('acms.ui.enableDesktop'))}</button></div></form>
      <div class="small">${esc(t('acms.ui.channelsNote'))}</div>`;
    saveForm('notifForm',(v,f)=>({reminders:{hearingDays:v.hearingDays,hearingMorning:v.hearingMorning,meetingMinutes:v.meetingMinutes,filingDays:v.filingDays,feeDays:v.feeDays,docExpiryDays:v.docExpiryDays},
      automation:Object.fromEntries(['autoNextHearing','autoInvoiceStatus','autoTimeline','suggestTasks'].map(k=>[k,f.elements[k].checked]))}));
    return;
  }
  if(tab==='firm'){
    main.innerHTML=`<form class="grid aForm" id="firmForm" novalidate>${FORM_ERR}
      ${['firmName','firmAddress','firmPhone','firmEmail','firmGstin'].map(k=>inp(k,t('acms.set.'+k),s[k],'text','maxlength="300"')).join('')}
      ${inp('invoicePrefix',t('acms.set.invoicePrefix'),s.invoicePrefix,'text','required maxlength="40"')}${inp('receiptPrefix',t('acms.set.receiptPrefix'),s.receiptPrefix,'text','required maxlength="40"')}
      ${inp('taxRate',t('acms.f.taxRate'),s.taxRate,'number','min="0" max="100" step="0.01"')}${inp('currency',t('acms.set.currency'),s.currency,'text','maxlength="5"')}
      <div class="full small">${esc(t('acms.set.prefixHint'))}</div>
      <div class="full actions"><button class="btn green" type="submit">${esc(t('common.save'))}</button></div></form>`;
    saveForm('firmForm',v=>v);
    return;
  }
  if(tab==='lists'){
    const keys=Object.keys(A.meta.listHeaders),k=A.listKey&&keys.includes(A.listKey)?A.listKey:keys[0];
    main.innerHTML=`<div class="aInfo">${esc(t('acms.ui.listsIntro'))}</div><form class="aForm" id="listForm" novalidate>${FORM_ERR}
      <label><span>${esc(t('acms.ui.list'))}</span><select name="key" onchange="A.listKey=this.value;renderModule()">${keys.map(x=>`<option value="${x}" ${x===k?'selected':''}>${esc(A.meta.listHeaders[x])}</option>`).join('')}</select></label>
      <label><span>${esc(t('acms.ui.listValues'))}</span><textarea name="values" rows="14">${esc((A.data.lists[k]||[]).join('\n'))}</textarea></label>
      <div class="actions"><button class="btn green" type="submit">${esc(t('common.save'))}</button></div></form>`;
    $('listForm').onsubmit=async e=>{e.preventDefault();const f=e.target;
      const ok=await submitForm(f,false,()=>aPost('acms.saveList',{key:f.elements.key.value,values:f.elements.values.value.split('\n')}));
      if(ok){await reloadData();show(t('acms.ui.settingsSaved'))}};
    return;
  }
  if(tab==='aiOcr'){
    const ai=s.ai,o=A.meta.ocr;
    main.innerHTML=`<form class="grid aForm" id="aiForm" novalidate>${FORM_ERR}<div class="full aWarn">${esc(t('acms.set.aiWarning'))}</div>
      <label><span>${esc(t('acms.set.aiProvider'))}</span><select name="provider"><option value="local" ${ai.provider!=='openai'?'selected':''}>${esc(t('acms.set.providerLocal'))}</option>
        <option value="openai" ${ai.provider==='openai'?'selected':''}>${esc(t('acms.set.providerOpenAI'))}</option></select></label>
      ${inp('url',t('acms.set.aiUrl'),ai.url,'url','placeholder="https://... or http://localhost:11434/v1"')}${inp('model',t('acms.set.aiModel'),ai.model)}
      ${inp('apiKeyEnv',t('acms.set.aiKeyEnv'),ai.apiKeyEnv)}
      ${chk('approved',t('acms.set.aiApproved'),ai.approved)}
      <div class="full small">${esc(t('acms.set.aiStatus',{state:A.meta.ai.ready?t('acms.set.ready'):t('acms.set.notReady'),key:A.meta.ai.keyPresent?'✓':'-'}))}</div>
      <h3 class="full">OCR</h3>${inp('tesseract',t('acms.set.tesseract'),s.ocr.tesseract,'text','placeholder="C:\\Program Files\\Tesseract-OCR\\tesseract.exe"')}
      <div class="full small">${esc(t('acms.set.ocrStatus',{tess:o.tesseract?'✓':'-',win:o.windows?'✓':'-'}))}</div>
      <div class="full actions"><button class="btn green" type="submit">${esc(t('common.save'))}</button></div></form>`;
    saveForm('aiForm',(v,f)=>({ai:{provider:v.provider,url:v.url,model:v.model,apiKeyEnv:v.apiKeyEnv,approved:f.elements.approved.checked},ocr:{tesseract:v.tesseract}}));
    return;
  }
  if(tab==='audit'){
    main.innerHTML=`<form class="aListBar" id="auditForm"><label><span>${esc(t('acms.ui.entity'))}</span><select name="entity"><option value="">${esc(t('acms.ui.all'))}</option>
      ${[...Object.values(A.meta.entities).map(e=>e.sheet),'ACMS Lists'].map(x=>`<option>${esc(x)}</option>`).join('')}</select></label>
      <label><span>${esc(t('acms.ui.recordId'))}</span><input name="record" maxlength="40"></label><button class="btn blue" type="submit">${esc(t('acms.ui.apply'))}</button></form><div id="auditBody"></div>`;
    const go=async()=>{const fd=new FormData($('auditForm'));$('auditBody').innerHTML=await auditHtml(fd.get('entity'),fd.get('record'))};
    $('auditForm').onsubmit=e=>{e.preventDefault();go()};go();
  }
};
async function auditHtml(entity,record){
  try{
    const r=await aGet(`/api/acms/audit?entity=${encodeURIComponent(entity||'')}&record=${encodeURIComponent(record||'')}`);
    const cols=['Timestamp','User','Action','Entity','Record ID','Field','Old Value','New Value'];
    return r.rows.length?`<table class="aTable" id="auditTable"><thead><tr>${cols.map(c=>`<th>${esc(t('acms.audit.'+c.replace(/ /g,'')))}</th>`).join('')}</tr></thead><tbody>${
      r.rows.map(x=>`<tr>${cols.map(c=>`<td>${esc(x[c])}</td>`).join('')}</tr>`).join('')}</tbody></table>`:`<div class="aEmpty">${esc(t('acms.ui.none'))}</div>`;
  }catch(e){return `<div class="error" style="display:block">${esc(e.message)}</div>`}
}
async function showAudit(entity,record){const d=openDlg(t('acms.ui.auditTrail')+' '+record,'','xwide');dlgBody(d).innerHTML=await auditHtml(entity,record)}
RECORD_EXTRAS.staff=s=>can('admin')||(A.meta.user.id===s.staffId)?`<button class="btn violet" type="button" onclick="setPin(${q(s.staffId)})">${esc(t('acms.ui.setPin'))}</button>
  ${s.hasPin?`<button class="btn outline" type="button" onclick="setPin(${q(s.staffId)},true)">${esc(t('acms.ui.removePin'))}</button>`:''}`:'';
function setPin(id,remove){
  if(remove){if(!confirm(t('acms.ui.confirmRemovePin')))return;aPost('acms.setPin',{staffId:id,pin:''}).then(()=>{closeTop();acmsLoad()}).catch(e=>show(e.message));return}
  const d=openDlg(t('acms.ui.setPin'),`<form class="aForm" novalidate>${FORM_ERR}<p class="small">${esc(t('acms.ui.pinHelp'))}</p>
    <label class="required"><span>${esc(t('acms.ui.pin'))}</span><input name="pin" type="password" inputmode="numeric" autocomplete="new-password" maxlength="12" required></label>
    <label class="required"><span>${esc(t('acms.ui.pinRepeat'))}</span><input name="pin2" type="password" inputmode="numeric" autocomplete="new-password" maxlength="12" required></label>
    <div class="actions"><button class="btn green" type="submit">${esc(t('common.save'))}</button></div></form>`);
  const f=d.querySelector('form');
  f.onsubmit=async e=>{e.preventDefault();
    if(f.elements.pin.value!==f.elements.pin2.value)return formErr(f,t('acms.ui.pinMismatch'));
    const ok=await submitForm(f,false,()=>aPost('acms.setPin',{staffId:id,pin:f.elements.pin.value}));
    if(ok){d.close();closeTop();await acmsLoad();show(t('acms.ui.pinSaved'))}};
}

/* ---------------------------------------------------------------- notifications (in-app + desktop) */
const SEEN_KEY='acmsSeenAlerts';
let ALERTS=[];
const seen=()=>{try{return new Set(JSON.parse(localStorage.getItem(SEEN_KEY)||'[]'))}catch(e){return new Set()}};
function nowLocal(){const d=new Date(),p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`}
async function acmsAlertsTick(){
  if(!A.session||!A.session.user)return;
  try{ALERTS=(await aGet('/api/acms/alerts')).reminders}catch(e){return}
  const s=seen(),due=ALERTS.filter(a=>a.when<=nowLocal()&&!s.has(a.key));
  const b=$('btnAlerts');if(b){b.textContent=t('acms.ui.notifications',{n:due.length});b.dataset.state=due.length?'on':''}
  if('Notification' in window&&Notification.permission==='granted'){
    const told=new Set(JSON.parse(sessionStorage.getItem('acmsTold')||'[]'));
    for(const a of due.filter(a=>!told.has(a.key)).slice(0,5)){
      try{new Notification('ACMS - '+t('acms.kind.'+a.kind),{body:a.label+(a.date?' · '+fmtD(a.date):''),tag:a.key})}catch(e){}
      told.add(a.key);
    }
    sessionStorage.setItem('acmsTold',JSON.stringify([...told]));
  }
}
function openAlerts(){
  const s=seen(),now=nowLocal(),due=ALERTS.filter(a=>a.when<=now&&!s.has(a.key)),next=ALERTS.filter(a=>a.when>now);
  const li=a=>`<li><span class="calItem k_${esc(a.kind)}">${esc(t('acms.kind.'+a.kind))}</span> <a href="#" class="aLink" onclick="closeTop();openRecord('${a.entity}',${q(a.id)});return false">${esc(a.label)}</a>
    <span class="small">${esc(fmtD(a.date||'')+(a.daysBefore?' · '+t('acms.ui.daysBefore',{n:a.daysBefore}):''))} · ${esc(a.reason?t('acms.reason.'+a.reason):'')}</span></li>`;
  const d=openDlg(t('acms.ui.notificationsTitle'),`<div class="actions"><button class="btn outline" type="button" onclick="enableDesktopAlerts()">${esc(t('acms.ui.enableDesktop'))}</button>
    ${due.length?`<button class="btn grey" type="button" id="dismissAll">${esc(t('acms.ui.dismissAll'))}</button>`:''}</div>
    <h4>${esc(t('acms.ui.dueNow'))}</h4>${due.length?`<ul class="aItems" id="dueAlerts">${due.map(li).join('')}</ul>`:`<div class="aEmpty">${esc(t('acms.ui.none'))}</div>`}
    <h4>${esc(t('acms.ui.comingUp'))}</h4>${next.length?`<ul class="aItems">${next.map(a=>li(a).replace('</li>',` <span class="small">⏰ ${esc(a.when.replace('T',' '))}</span></li>`)).join('')}</ul>`:`<div class="aEmpty">${esc(t('acms.ui.none'))}</div>`}`,'wide');
  const da=d.querySelector('#dismissAll');
  if(da)da.onclick=()=>{const s2=seen();due.forEach(a=>s2.add(a.key));localStorage.setItem(SEEN_KEY,JSON.stringify([...s2].slice(-2000)));d.close();acmsAlertsTick()};
}
async function enableDesktopAlerts(){
  if(!('Notification' in window))return show(t('reminders.unsupported'));
  const p=await Notification.requestPermission();show(t(p==='granted'?'acms.ui.desktopOn':'acms.ui.desktopOff'));acmsAlertsTick();
}
setInterval(()=>{if(A.session&&A.session.user)acmsAlertsTick()},60000);
