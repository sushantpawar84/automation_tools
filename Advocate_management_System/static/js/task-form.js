// ACMS - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Create task and Edit task dialogs
/* ---- create task (form adapts to the columns the sheet has) ---- */
const FORM=[['category','Category','categories',1],['subcategory','Sub-Category','subcategories',0],['owner','Owner',null,1],
  ['priority','Priority','priorities',1],['source','Source','sources',1],['startDate','Start Date','date',0],['dueDate','Due Date','date',0],
  ['clientId','Client ID','acms:clients',0],['caseId','Case ID','acms:cases',0]];
function formFields(t0){
  const f=data.info.fields;
  return FORM.filter(x=>f.includes(x[1])).map(([n,label,list,req])=>{
    const val=t0?t0[label]||'':'',r=req?'required':'',lbl=esc(tf(label));
    if(list==='date')return `<label><span>${lbl}</span><input type="date" name="${n}" value="${esc(val)}"></label>`;
    if(list&&list.startsWith('acms:')){  // link to an ACMS client / case when the ACMS data is loaded
      const opts=typeof acmsRefOptions==='function'?acmsRefOptions(list.slice(5),val):null;
      if(opts)return `<label><span>${lbl}</span><select name="${n}"><option value="">${esc(t('common.optional'))}</option>${opts}</select></label>`;
      return `<label><span>${lbl}</span><input name="${n}" value="${esc(val)}" maxlength="200"></label>`;
    }
    const vals=list?data.lists[list]:[];
    if(vals&&vals.length)return `<label class="${r}"><span>${lbl}</span><select name="${n}" ${r}><option value="">${esc(t(req?'common.select':'common.optional'))}</option>${vals.map(v=>`<option ${t0&&esc(v)===esc(val)?'selected':''}>${esc(v)}</option>`).join('')}</select></label>`;
    return `<label class="${r}"><span>${lbl}</span><input name="${n}" value="${esc(val)}" maxlength="200" ${r}></label>`;
  }).join('');
}
function newTaskFormHtml(submitLabel,withToday){
  const lbl=withToday&&(isTodayView()?t('task.addToToday'):t('task.addToDay',{date:viewDayLabel()}));
  const today=withToday?`<label class="full checkRow"><input type="checkbox" name="addToToday" checked><span>${esc(lbl)}</span></label>`:'';
  return today+FORM_ERR+`<label class="full required"><span>${esc(tf('Task'))}</span><input name="task" maxlength="500" required></label>`+
    formFields(null)+makeDependencyPicker()+`<div class="full"><button class="btn green" type="submit">${esc(submitLabel)}</button></div>`;
}
function openNew(){
  if(!data)return show(t('task.loadFirst'));
  const form=$('newForm');
  form.innerHTML=newTaskFormHtml(t('task.create'),true);
  form.onsubmit=createTask;
  initDependencyPicker(form);wireDates(form,true);
  newDlg.showModal();
}
async function createTask(e){
  e.preventDefault();const form=e.target,key=viewKey(),onToday=key===data.todayDate,add=form.elements.addToToday.checked;
  let notPlanned='';
  const ok=await submitForm(form,true,async()=>{
    const o=Object.fromEntries(new FormData(form));o.action='new';o.addToToday=add&&onToday;
    const tid=(await post(o,90000)).taskId;
    if(add&&!onToday){
      // the task already exists in Excel, so a planning failure is reported on the dashboard, not as a form error
      try{await planIds(key,[...dayTasks(key).map(x=>String(x['Task ID'])),String(tid)])}
      catch(err){notPlanned=t('task.createdNotPlanned',{id:tid,detail:err.message})}
    }
  });
  if(ok){newDlg.close();hideErr();await load();if(notPlanned)show(notPlanned)}
}

/* ---- edit task ---- */
function openEditTask(taskId){
  if(!data)return show(t('task.loadFirst'));
  const allTasks=[...data.today,...data.available,...Object.values(data.plan).flat()];
  const t0=allTasks.find(x=>String(x['Task ID'])===String(taskId));
  if(!t0)return show(t('task.notFound'));
  editingTaskId=taskId;
  $('editTitle').textContent=t('task.editTitle',{name:t0['Task / Outcome']||''});
  const form=$('editForm');
  form.innerHTML=FORM_ERR+`<label class="full required"><span>${esc(tf('Task name'))}</span><input name="task" value="${esc(t0['Task / Outcome']||'')}" maxlength="500" required></label>`+
    formFields(t0)+makeDependencyPicker()+`<div class="full"><button class="btn green" type="submit">${esc(t('task.saveChanges'))}</button></div>`;
  initDependencyPicker(form,t0.Dependencies,t0['Task ID']);wireDates(form,false);
  form._orig=Object.fromEntries(new FormData(form));  // only fields the user changes are sent to Excel
  editDlg.showModal();
}
async function saveEdit(e){
  e.preventDefault();const form=e.target;
  const o=Object.fromEntries(new FormData(form)),orig=form._orig||{},updates={};
  if(o.task!==orig.task)updates['Task / Outcome']=o.task;
  for(const [n,label] of FORM)if(n in o&&o[n]!==orig[n])updates[label]=o[n];
  if(o.dependencies!==orig.dependencies)updates['Dependencies']=o.dependencies||'';
  if(!Object.keys(updates).length){editDlg.close();return}
  const ok=await submitForm(form,false,()=>post({action:'editTask',taskId:editingTaskId,updates},90000));
  if(ok){editDlg.close();hideErr();await load()}
}
