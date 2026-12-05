// Today Work Dashboard - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Form helpers: validation and errors shown inside the dialog (forms use novalidate: browser validation
// bubbles are drawn behind modal dialogs, so every check is done here instead).
const FORM_ERR='<div class="full error formErr" role="alert"></div>';
function formErr(form,msg){
  const b=form.querySelector('.formErr');if(!b)return msg&&show(msg);
  b.textContent=msg||'';b.style.display=msg?'block':'none';if(msg)b.scrollIntoView({block:'nearest',behavior:'smooth'});
}
const fmtDay=s=>new Date(s+'T00:00:00').toLocaleDateString(locale(),{day:'2-digit',month:'short',year:'numeric'});
const fieldLabel=el=>{const l=el.closest('label');const s=l&&(l.querySelector('span')||l);return s?s.textContent.replace(/\s*\*\s*$/,'').trim():el.name};
function formProblem(form,isNew){
  form.querySelectorAll('.invalid').forEach(el=>el.classList.remove('invalid'));
  const missing=[...form.querySelectorAll('[required]')].filter(el=>!String(el.value).trim());
  if(missing.length){missing.forEach(el=>el.classList.add('invalid'));missing[0].focus();return t('form.required',{fields:missing.map(fieldLabel).join(', ')})}
  const bad=[...form.querySelectorAll('input[type=date]')].find(el=>el.validity.badInput);
  if(bad){bad.classList.add('invalid');return t('form.badDate',{field:fieldLabel(bad)})}
  const s=form.elements.startDate?form.elements.startDate.value:'',d=form.elements.dueDate?form.elements.dueDate.value:'';
  if(!d)return '';
  if(s&&s>d){form.elements.startDate.classList.add('invalid');form.elements.dueDate.classList.add('invalid');return t('form.startAfterDue',{start:fmtDay(s),due:fmtDay(d)})}
  if(!s&&isNew&&d<data.todayDate){form.elements.dueDate.classList.add('invalid');return t('form.dueBeforeToday',{due:fmtDay(d)})}
  return '';
}
function wireDates(form,isNew){
  const s=form.elements.startDate,d=form.elements.dueDate;if(!d)return;
  // min/max only grey out impossible days in the date picker; the form is novalidate, checks run in formProblem().
  const sync=()=>{d.min=(s&&s.value)||(isNew?data.todayDate:'');if(s)s.max=d.value||'';formErr(form,'')};
  if(s)s.addEventListener('change',sync);d.addEventListener('change',sync);sync();
}
async function submitForm(form,isNew,work){
  formErr(form,'');
  const bad=formProblem(form,isNew);if(bad){formErr(form,bad);return false}
  const btn=form.querySelector('button[type=submit]'),label=btn.textContent;
  btn.disabled=true;btn.textContent=t('common.savingExcel');
  try{await work();return true}
  catch(e){formErr(form,e.message);return false}
  finally{btn.disabled=false;btn.textContent=label}
}
