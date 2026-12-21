// ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
// SPDX-License-Identifier: Apache-2.0
// ACMS - Find and filter tasks across the tracker or today's focus list
const TASK_FINDER_FIELDS={
  status:['Status','taskFinderStatus'],
  category:['Category','taskFinderCategory'],
  subCategory:['Sub-Category','taskFinderSubCategory'],
  priority:['Priority','taskFinderPriority'],
  owner:['Owner','taskFinderOwner'],
  source:['Source','taskFinderSource']
};

function openTaskFinder(scope='all'){
  if(!data)return show(t('task.loadFirst'));
  if(Array.isArray(data.tasks))return showTaskFinder(scope);
  busy(t('reports.loading'));
  loadFinderTasks().then(()=>showTaskFinder(scope)).catch(e=>show(e.message)).finally(()=>busy(''));
}

/* Servers started before the all-status list existed only send open tasks: add the closed ones from the completed list. */
async function loadFinderTasks(){
  const x=await post({action:'completedTasks'},90000),byId=new Map();
  for(const task of [...(data.allTasks||[]),...(x.tasks||[])])byId.set(String(task['Task ID']),task);
  data.tasks=[...byId.values()];
}

function showTaskFinder(scope){
  hideErr();
  $('taskFinderScope').value=scope;
  $('taskFinderText').value='';
  $('taskFinderDateField').value='Due Date';
  $('taskFinderFrom').value='';
  $('taskFinderTo').value='';
  for(const [,id] of Object.values(TASK_FINDER_FIELDS))$(id).value='';
  for(const [key,[field,id]] of Object.entries(TASK_FINDER_FIELDS)){
    if(key!=='subCategory')setTaskFinderOptions(id,data.tasks.map(task=>task[field]));
  }
  updateTaskFinderSubcategories(false);
  renderTaskFinder();
  taskFinderDlg.showModal();
}

function setTaskFinderOptions(id,values){
  const select=$(id),selected=select.value;
  const options=[...new Set(values.map(value=>String(value||'').trim()).filter(Boolean))]
    .sort((a,b)=>a.localeCompare(b,locale(),{sensitivity:'base'}));
  select.innerHTML=`<option value="">${esc(t('taskFinder.any'))}</option>`+
    options.map(value=>`<option value="${esc(value)}">${esc(value)}</option>`).join('');
  if(options.includes(selected))select.value=selected;
}

function updateTaskFinderSubcategories(render=true){
  const category=$('taskFinderCategory').value;
  const tasks=data.tasks.filter(task=>!category||String(task.Category||'').trim()===category);
  setTaskFinderOptions('taskFinderSubCategory',tasks.map(task=>task['Sub-Category']));
  if(render)renderTaskFinder();
}

function clearTaskFinder(){
  $('taskFinderText').value='';
  $('taskFinderDateField').value='Due Date';
  $('taskFinderFrom').value='';
  $('taskFinderTo').value='';
  for(const [,id] of Object.values(TASK_FINDER_FIELDS))$(id).value='';
  updateTaskFinderSubcategories(false);
  renderTaskFinder();
}

function taskFinderDate(value){
  const raw=String(value||'').trim();
  if(!raw)return '';
  if(/^\d{4}-\d{2}-\d{2}/.test(raw))return raw.slice(0,10);
  const parsed=new Date(raw);
  return Number.isNaN(parsed.getTime())?'':parsed.toISOString().slice(0,10);
}

function renderTaskFinder(){
  if(!data||!Array.isArray(data.tasks))return;
  const scope=$('taskFinderScope').value;
  const todayIds=new Set((data.today||[]).map(task=>String(task['Task ID'])));
  const base=data.tasks.filter(task=>scope!=='today'||todayIds.has(String(task['Task ID'])));
  const needle=$('taskFinderText').value.trim().toLocaleLowerCase(locale());
  const dateField=$('taskFinderDateField').value;
  const from=$('taskFinderFrom').value,to=$('taskFinderTo').value;
  const matches=base.filter(task=>{
    if(needle&&!Object.values(task).some(value=>String(value??'').toLocaleLowerCase(locale()).includes(needle)))return false;
    for(const [key,[field,id]] of Object.entries(TASK_FINDER_FIELDS)){
      const selected=$(id).value;
      if(selected&&String(task[field]||'').trim()!==selected)return false;
    }
    if(from||to){
      const value=taskFinderDate(task[dateField]);
      if(!value||(from&&value<from)||(to&&value>to))return false;
    }
    return true;
  });
  $('taskFinderCount').textContent=t('taskFinder.count',{n:matches.length,total:base.length});
  $('taskFinderResults').innerHTML=matches.length?matches.map(task=>{
    const category=[task.Category,task['Sub-Category']].filter(Boolean).map(esc).join(' / ');
    const detail=[task.Owner,task.Priority,task.Source].filter(Boolean).map(esc).join(' · ');
    return `<article class="taskResult" data-id="${esc(task['Task ID'])}">
      <div class="taskResultHead"><strong>${esc(task['Task / Outcome'])}</strong><span class="pill">${esc(task['Task ID'])}</span></div>
      <div class="taskResultMeta"><span class="status ${cls(task.Status)}">${esc(task.Status||t('common.notSet'))}</span>
        ${category?`<span class="pill">${category}</span>`:''}${detail?`<span class="small">${detail}</span>`:''}
        ${task['Start Date']?`<span class="small">${esc(tf('Start Date'))}: ${esc(task['Start Date'])}</span>`:''}
        ${task['Due Date']?`<span class="small">${esc(tf('Due Date'))}: ${esc(task['Due Date'])}</span>`:''}
        <button class="metaCommentsLink" type="button" onclick="openFinderComments(${q(task['Task ID'])})" title="${esc(t('card.comments'))}" data-i18n="card.comments">View comments</button>
      </div>
      <div class="actions"></div>
    </article>`;
  }).join(''):`<div class="finderEmpty">${esc(t('taskFinder.none'))}</div>`;
}
