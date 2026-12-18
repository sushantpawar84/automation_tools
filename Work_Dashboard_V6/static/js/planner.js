// Today Work Dashboard - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Week planner
/* ---- weekly planner ---- */
let planSel='',planDraft=[],planDirty=false;
const isoDate=d=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
function planDates(){const b=new Date(data.todayDate+'T00:00:00');return [...Array(data.planDays)].map((_,i)=>{const d=new Date(b);d.setDate(b.getDate()+i);return d})}
function dayTasks(key){return key===data.todayDate?data.today:(data.plan[key]||[])}
function openPlanner(){if(!data)return show(t('task.loadFirst'));hideErr();selectDay(data.todayDate,true);$('planMsg').textContent='';planDlg.showModal()}
function closePlanner(){if(planDirty&&!confirm(t('planner.discard')))return;planDirty=false;planDlg.close()}
planDlg.addEventListener('cancel',e=>{if(planDirty&&!confirm(t('planner.discard')))e.preventDefault();else planDirty=false});
function selectDay(key,force){
  if(!force&&key!==planSel&&planDirty&&!confirm(t('planner.discard')))return;
  planSel=key;planDraft=dayTasks(key).slice();planDirty=false;$('picker').style.display='none';$('planMsg').textContent='';renderPlanner();
}
function renderPlanner(){
  $('planDays').innerHTML=planDates().map((d,i)=>{
    const key=isoDate(d),n=key===planSel?planDraft.length:dayTasks(key).length,we=d.getDay()===0||d.getDay()===6;
    return `<button type="button" class="day ${we?'weekend':''} ${key===planSel?'sel':''}" data-day="${key}" onclick="selectDay('${key}')">
      <b>${esc(i===0?t('planner.today'):d.toLocaleDateString(locale(),{weekday:'short'}))}</b>
      <span class="small">${esc(d.toLocaleDateString(locale(),{day:'2-digit',month:'short'}))}</span><span class="n">${n}</span></button>`}).join('');
  const d=new Date(planSel+'T00:00:00'),long=d.toLocaleDateString(locale(),{weekday:'long',day:'2-digit',month:'short',year:'numeric'});
  $('planTitle').textContent=planSel===data.todayDate?t('planner.todayPrefix',{date:long}):long;
  $('planState').innerHTML=planDirty?`<span class="unsaved">${esc(t('planner.unsaved'))}</span>`:esc(t('planner.count',{n:planDraft.length}));
  const meta=x=>[esc(x['Task ID']),esc(t('planner.statusLine',{status:x.Status||''})),x.Priority?esc(x.Priority):'',x['Due Date']?esc(t('planner.dueLine',{date:x['Due Date']})):''].filter(Boolean).join(' · ');
  $('planList').innerHTML=planDraft.length?planDraft.map((x,i)=>`<div class="planItem" data-id="${esc(x['Task ID'])}" title="${esc(x['Task / Outcome'])}"><div><b>${i+1}. ${esc(x['Task / Outcome'])}</b>
      <div class="small">${meta(x)}</div></div>
      <div class="bar"><button class="iconComments" type="button" title="${esc(t('card.comments'))}" onclick="openComments(${q(x['Task ID'])})">💬</button><button class="btn grey" type="button" data-plan="edit" title="${esc(t('planner.editThis'))}" onclick="openEditTask(${q(x['Task ID'])})">✎</button>
      <button class="btn grey" type="button" data-plan="remove" title="${esc(t('planner.removeFromDay'))}" onclick="planRemove(${i})">✕</button></div></div>`).join('')
    :`<div class="small">${esc(t('planner.empty'))}</div>`;
  if($('picker').style.display!=='none')renderPicker();
}
function pickerPool(){
  const inDraft=new Set(planDraft.map(x=>String(x['Task ID'])));
  const orig=dayTasks(planSel).filter(x=>!inDraft.has(String(x['Task ID'])));
  return [...orig,...data.available.filter(x=>!inDraft.has(String(x['Task ID'])))];
}
function togglePicker(){const p=$('picker');p.style.display=p.style.display==='none'?'block':'none';if(p.style.display==='block'){$('pickerFilter').value='';renderPicker();$('pickerFilter').focus()}}
function renderPicker(){
  const f=$('pickerFilter').value.trim().toLowerCase();
  const pool=pickerPool().filter(x=>!f||[x['Task / Outcome'],x['Task ID'],x.Status,x.Priority].some(v=>String(v??'').toLowerCase().includes(f)));
  $('pickerList').innerHTML=pool.map(x=>`<div class="option" data-id="${esc(x['Task ID'])}"><div><b>${esc(x['Task / Outcome'])}</b>
      <div class="small">${esc(x['Task ID'])} · ${esc(t('planner.statusLine',{status:x.Status||''}))}${x.Priority?' · '+esc(x.Priority):''}</div></div>
      <button class="btn blue" type="button" onclick="planAdd(${q(x['Task ID'])})">${esc(t('common.add'))}</button></div>`).join('')||`<div class="small">${esc(t('planner.noUnplanned'))}</div>`;
}
function planAdd(id){const x=pickerPool().find(y=>String(y['Task ID'])===id);if(!x)return;planDraft.push(x);planDirty=true;renderPlanner()}
function planRemove(i){planDraft.splice(i,1);planDirty=true;renderPlanner()}

function openPlannerNewTask(){
  if(!data)return show(t('task.loadFirst'));
  const form=$('newForm');
  form.innerHTML=newTaskFormHtml(t('planner.createAdd'));
  initDependencyPicker(form);wireDates(form,true);
  form.onsubmit=async function(e){
    e.preventDefault();let tid;
    const ok=await submitForm(form,true,async()=>{const o=Object.fromEntries(new FormData(form));o.action='new';o.addToToday=false;tid=(await post(o,90000)).taskId});
    if(!ok)return;
    newDlg.close();await load();
    const allTasks=[...data.today,...data.available,...Object.values(data.plan).flat()];
    const x=allTasks.find(y=>String(y['Task ID'])===String(tid));
    if(x){planDraft.push(x);planDirty=true;renderPlanner();}
  };
  newDlg.showModal();
}
async function savePlan(){
  $('planSaveBtn').disabled=true;$('planMsg').textContent=t('common.savingExcel');hideErr();
  try{
    await post({action:'planDay',date:planSel,taskIds:planDraft.map(x=>String(x['Task ID']))},90000);
    planDirty=false;await load();selectDay(planSel,true);$('planMsg').textContent=t('planner.saved');
  }catch(e){$('planMsg').textContent='';show(e.message)}
  finally{$('planSaveBtn').disabled=false}
}
