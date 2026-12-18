// Today Work Dashboard - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Today's list: rendering, task actions (status, spill, remove) and drag-to-reorder
/* ---- which day the dashboard shows: today or one of the planned days (< > arrows) ---- */
let viewDay='';
function viewDays(){return planDates().map(isoDate)}
function viewKey(){return viewDays().includes(viewDay)?viewDay:data.todayDate}
function isTodayView(){return viewKey()===data.todayDate}
function viewTasks(){return dayTasks(viewKey())}
function viewDayLabel(){
  const long=new Date(viewKey()+'T00:00:00').toLocaleDateString(locale(),{weekday:'short',day:'2-digit',month:'short',year:'numeric'});
  return isTodayView()?t('planner.todayPrefix',{date:long}):long;
}
function stepDay(n){
  if(!data)return;
  const keys=viewDays(),i=keys.indexOf(viewKey())+n;
  if(i<0||i>=keys.length)return;
  viewDay=keys[i];hideErr();render();
}
function renderDayNav(){
  const keys=viewDays(),i=keys.indexOf(viewKey());
  $('dayPrev').disabled=i<=0;$('dayNext').disabled=i>=keys.length-1;
  $('dayLabel').textContent=viewDayLabel();$('dayLabel').dataset.day=viewKey();
}
async function planIds(key,ids){await post({action:'planDay',date:key,taskIds:ids},90000)}
/* Adds existing tasks to the day being viewed (today's list, or that day's plan). */
async function addToView(ids){
  const key=viewKey();
  if(key===data.todayDate){for(const taskId of ids)await post({taskId,action:'add'},90000);return}
  await planIds(key,[...dayTasks(key).map(x=>String(x['Task ID'])),...ids.filter(x=>!dayTasks(key).some(y=>String(y['Task ID'])===x))]);
}
async function addOne(taskId){
  busy(t('common.savingExcel'));
  try{hideErr();await addToView([taskId]);await load()}catch(e){show(e.message)}finally{busy('')}
}
async function removeFromView(taskId){
  if(isTodayView())return act(taskId,'remove');
  const key=viewKey();busy(t('common.savingExcel'));
  try{hideErr();await planIds(key,dayTasks(key).map(x=>String(x['Task ID'])).filter(x=>x!==taskId));await load()}
  catch(e){show(e.message)}finally{busy('')}
}

function render(){
  $('cntToday').textContent=data.today.length;$('cntOpen').textContent=data.openCount;
  renderDayNav();
  const list=viewTasks(),todayView=isTodayView();
  $('today').innerHTML=list.length?list.map((t0,i)=>{
    const id=esc(t0['Task ID']);
    return `<section class="card ${['urgent','critical'].includes(String(t0.Priority).toLowerCase())?'critical':''}" draggable="true" data-id="${id}">
      <div class="title"><span class="grip" title="${esc(t('card.dragTitle'))}">⋮⋮</span>${i+1}. ${esc(t0['Task / Outcome'])}</div>
      <div class="meta">
        <span class="status ${cls(t0.Status)}">${esc(t('card.currentStatus',{status:t0.Status||t('common.notSet')}))}</span>
        <span class="pill">${id}</span>
        ${t0.Priority?`<span class="pill">${esc(t('card.priority',{priority:t0.Priority}))}</span>`:''}
        <span class="pill">${esc(t('card.due',{date:t0['Due Date']||t('common.notSet')}))}</span>
        ${t0['Progress %']!=null&&t0['Progress %']!==''?`<span class="pill">${esc(t('card.progress',{n:t0['Progress %']}))}</span>`:''}
        <button class="metaCommentsLink" type="button" onclick="openComments(${q(t0['Task ID'])})" title="${esc(t('card.comments'))}" data-i18n="card.comments">View comments</button>
      </div>
      ${t0['Next Action']?`<div class="next"><b>${esc(t('card.next'))}</b> ${esc(t0['Next Action'])}</div>`:''}
      <div class="actions">
        <button class="btn green" data-act="complete" onclick="openCompleteWithComment(${q(t0['Task ID'])})">${esc(t('card.complete'))}</button>
        <button class="btn orange" data-act="status" onclick="openStatus(${q(t0['Task ID'])})">${esc(t('card.changeStatus'))}</button>
        <button class="btn blue" data-act="edit" onclick="openEditTask(${q(t0['Task ID'])})">${esc(t('card.edit'))}</button>
        ${todayView?`<button class="btn violet" data-act="tomorrow" title="${esc(t('card.spillTitle'))}" onclick="act(${q(t0['Task ID'])},'tomorrow')">${esc(t('card.spill'))}</button>`:''}
        <button class="btn grey" data-act="remove" onclick="removeFromView(${q(t0['Task ID'])})">${esc(t('card.remove'))}</button>
      </div></section>`}).join(''):`<div class="card">${esc(t(todayView?'card.noneToday':'card.noneDay'))}</div>`;
  $('available').innerHTML=data.available.length?data.available.map(x=>`<label class="pickRow" data-id="${esc(x['Task ID'])}">
    <input type="checkbox" class="taskChk" value="${esc(x['Task ID'])}">
    <div class="pickMain"><div class="pickTitle">${esc(x['Task / Outcome'])}</div>
      <div class="pickMeta"><span class="pill">${esc(x['Task ID'])}</span><span class="pill">${esc(x.Status||t('common.notStarted'))}</span>
        ${x.Priority?`<span class="pill">${esc(t('card.priority',{priority:x.Priority}))}</span>`:''}${x['Due Date']?`<span class="pill">${esc(t('card.due',{date:x['Due Date']}))}</span>`:''}</div></div>
    <div class="pickActions"><button class="btn blue" type="button" title="${esc(t('list.addOnlyThis'))}" onclick="addOne(${q(x['Task ID'])})">${esc(t('common.add'))}</button><button class="iconComments" type="button" onclick="openComments(${q(x['Task ID'])})" title="${esc(t('card.comments'))}" data-i18n="card.comments">💬</button></div>
  </label>`).join(''):`<div class="small">${esc(t('list.none'))}</div>`;
  $('availFilter').value='';$('availAll').checked=false;updateSelCount();
}

/* ---- task actions ---- */
async function act(taskId,action,extra={}){
  busy(t('common.savingExcel'));
  try{hideErr();await post({taskId,action,...extra},90000);await load()}catch(e){show(e.message)}finally{busy('')}
}
function openStatus(taskId){
  const x=viewTasks().find(y=>String(y['Task ID'])===taskId);if(!x)return;
  statusTaskId=taskId;$('statusTask').textContent=x['Task / Outcome'];
  $('statusCurrent').textContent=t('card.currentStatus',{status:x.Status||t('common.notSet')});$('statusComment').value='';
  const cur=String(x.Status||'').toLowerCase();
  $('statusList').innerHTML=data.lists.statuses.map(s=>`<label class="${String(s).toLowerCase()===cur?'current':''}">
    <input type="radio" name="newStatus" value="${esc(s)}" ${String(s).toLowerCase()===cur?'checked':''}>${esc(s)}</label>`).join('');
  hideErr();statusDlg.showModal();
}
async function saveStatus(e){
  e.preventDefault();const sel=document.querySelector('input[name=newStatus]:checked');
  if(!sel)return show(t('status.selectOne'));
  statusDlg.close();await act(statusTaskId,'status',{status:sel.value,comment:$('statusComment').value});
}

/* ---- drag to reorder today's tasks ---- */
let dragId=null,dropAt=null;
function clearDropMarks(){document.querySelectorAll('.dropBefore,.dropAfter').forEach(c=>c.classList.remove('dropBefore','dropAfter'))}
$('today').addEventListener('dragstart',e=>{
  const c=e.target.closest&&e.target.closest('.card[data-id]');if(!c)return;
  dragId=c.dataset.id;c.classList.add('dragging');e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',dragId);
});
$('today').addEventListener('dragover',e=>{
  if(!dragId)return;e.preventDefault();clearDropMarks();dropAt=null;
  const c=e.target.closest('.card[data-id]');if(!c||c.dataset.id===dragId)return;
  const r=c.getBoundingClientRect(),after=e.clientY>r.top+r.height/2;
  c.classList.add(after?'dropAfter':'dropBefore');dropAt={id:c.dataset.id,after};
});
$('today').addEventListener('dragend',()=>{document.querySelectorAll('.dragging').forEach(c=>c.classList.remove('dragging'));clearDropMarks();dragId=null});
$('today').addEventListener('drop',async e=>{
  e.preventDefault();clearDropMarks();
  const moving=dragId,target=dropAt;dragId=null;dropAt=null;
  if(!moving||!target)return;
  const key=viewKey(),list=viewTasks().slice(),from=list.findIndex(x=>String(x['Task ID'])===moving);if(from<0)return;
  const [item]=list.splice(from,1);
  let to=list.findIndex(x=>String(x['Task ID'])===target.id)+(target.after?1:0);
  list.splice(to,0,item);
  const ids=list.map(x=>String(x['Task ID']));
  if(key===data.todayDate)data.today=list;else data.plan[key]=list;
  render();
  try{await (key===data.todayDate?post({action:'reorder',taskIds:ids}):planIds(key,ids))}catch(err){show(err.message);load()}
});
