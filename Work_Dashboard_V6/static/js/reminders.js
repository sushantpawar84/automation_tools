// Today Work Dashboard - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Browser reminders: a repeat interval and/or fixed times, on selected weekdays. Settings live in this browser
// (localStorage) and stay active until updated or disabled.
const REM_KEY='dashReminders';
const REM_INTERVALS=[0,1,2,3,5];          // hours; 0 = no repeating reminder
const REM_DAY_ORDER=[1,2,3,4,5,6,0];      // Mon..Sun (Date.getDay numbers)
const REM_DEFAULT={enabled:false,interval:0,times:['09:00'],days:[1,2,3,4,5]};

function readReminders(){try{return JSON.parse(localStorage.getItem(REM_KEY)||'null')}catch(e){return null}}
function getReminders(){const r=readReminders();return r&&r.enabled?r:null}
function updateReminderButton(){
  const on=!!getReminders(),b=$('btnReminders');if(!b)return;
  b.textContent=t(on?'header.remindersUpdate':'header.reminders');b.dataset.state=on?'on':'off';
}
const dayName=d=>new Date(2024,0,7+d).toLocaleDateString(locale(),{weekday:'short'});  // 7 Jan 2024 was a Sunday

function openReminders(){
  const r=readReminders()||REM_DEFAULT,on=!!getReminders();
  hideErr();
  $('remInterval').innerHTML=REM_INTERVALS.map(h=>`<option value="${h}">${esc(!h?t('remcfg.repeatOff'):h===1?t('remcfg.every1'):t('remcfg.everyN',{n:h}))}</option>`).join('');
  $('remInterval').value=String(REM_INTERVALS.includes(r.interval)?r.interval:0);
  $('remTimes').innerHTML='';(r.times||[]).forEach(addReminderTime);renderNoTimes();
  $('remDays').innerHTML=REM_DAY_ORDER.map(d=>`<label class="remDay"><input type="checkbox" value="${d}" ${(r.days||[]).includes(d)?'checked':''}><span>${esc(dayName(d))}</span></label>`).join('');
  $('remSave').textContent=t(on?'remcfg.update':'remcfg.enable');
  $('remDisable').hidden=!on;
  remDlg.showModal();
}
function addReminderTime(value){
  $('remTimes').insertAdjacentHTML('beforeend',`<div class="remTime"><input type="time" value="${esc(value)}">
    <button type="button" class="btn grey" data-remove-time title="${esc(t('remcfg.removeTime'))}">✕</button></div>`);
  renderNoTimes();
  if(value==='')$('remTimes').lastElementChild.querySelector('input').focus();
}
function renderNoTimes(){
  const box=$('remTimes'),has=box.querySelector('.remTime');let msg=box.querySelector('.remNoTimes');
  if(has&&msg)msg.remove();
  if(!has&&!msg)box.insertAdjacentHTML('afterbegin',`<div class="small remNoTimes">${esc(t('remcfg.noTimes'))}</div>`);
}
$('remTimes').addEventListener('click',e=>{const b=e.target.closest('[data-remove-time]');if(b){b.closest('.remTime').remove();renderNoTimes()}});

async function saveReminders(e){
  e.preventDefault();hideErr();
  const interval=+$('remInterval').value;
  const inputs=[...document.querySelectorAll('#remTimes input')];
  inputs.forEach(i=>i.classList.remove('invalid'));
  const empty=inputs.filter(i=>!i.value);
  if(empty.length){empty.forEach(i=>i.classList.add('invalid'));return show(t('remcfg.errTime'))}
  const times=[...new Set(inputs.map(i=>i.value))].sort();
  const days=[...document.querySelectorAll('#remDays input:checked')].map(c=>+c.value);
  if(!interval&&!times.length)return show(t('remcfg.errNothing'));
  if(!days.length)return show(t('remcfg.errDays'));
  if(!('Notification'in window))return show(t('reminders.unsupported'));
  const perm=Notification.permission==='granted'?'granted':await Notification.requestPermission();
  if(perm!=='granted')return show(t('remcfg.blocked'));
  const old=getReminders();
  const anchor=old&&old.interval===interval&&old.anchor?old.anchor:Math.floor(Date.now()/60000)*60000;
  localStorage.setItem(REM_KEY,JSON.stringify({enabled:true,interval,times,days,anchor}));
  updateReminderButton();remDlg.close();
  new Notification(old?t('remcfg.updated'):t('reminders.enabled'));
}
function disableReminders(){
  const r=readReminders();
  if(r)localStorage.setItem(REM_KEY,JSON.stringify({...r,enabled:false}));  // keep the settings to prefill next time
  updateReminderButton();remDlg.close();
  busy(t('remcfg.disabled'));setTimeout(()=>busy(''),3000);
}

/* Checked every 20 s; each minute can fire at most once (remembered per day in localStorage). */
function remind(){
  const r=getReminders();
  if(!r||!data||!('Notification'in window)||Notification.permission!=='granted')return;
  const n=new Date();
  if(!r.days.includes(n.getDay()))return;
  const hm=String(n.getHours()).padStart(2,'0')+':'+String(n.getMinutes()).padStart(2,'0');
  const mins=Math.floor((n.getTime()-r.anchor)/60000);
  const due=r.times.includes(hm)||(r.interval>0&&mins>0&&mins%(r.interval*60)===0);
  const day='rem-'+n.toDateString(),key=day+'-'+hm;
  Object.keys(localStorage).filter(k=>k.startsWith('rem-')&&!k.startsWith(day)).forEach(k=>localStorage.removeItem(k));
  if(!due||localStorage[key])return;
  localStorage[key]='1';
  const p=data.today.filter(x=>String(x.Status).toLowerCase()!=='in progress'&&!done.includes(String(x.Status).toLowerCase()));
  new Notification(t('reminders.title'),{body:p.length?t('reminders.body',{n:p.length}):t('reminders.allDone')});
}
setInterval(remind,20000);
