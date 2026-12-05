// Today Work Dashboard - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Dependency picker (one instance per form)
/* ---- dependency picker (one instance per form; state lives on the .depField element) ---- */
function makeDependencyPicker(){
  return `<div class="full depField">
    <span class="depLabel">${esc(tf('Dependencies'))} <span class="small">${esc(t('dep.hint'))}</span></span>
    <div class="selectedDeps"></div>
    <input type="text" class="dependencyInput" placeholder="${esc(t('dep.placeholder'))}" autocomplete="off">
    <div class="dependencyPicker" hidden>
      <div class="depPickHead"><span class="small depCount"></span><button type="button" class="btn grey depDone">${esc(t('dep.done'))}</button></div>
      <div class="depItems"></div>
    </div>
    <input type="hidden" name="dependencies">
  </div>`;
}
function initDependencyPicker(form,current='',selfId=null){
  const root=form.querySelector('.depField');if(!root)return;
  root._deps=String(current||'').split(',').map(x=>x.trim()).filter(Boolean);
  root._self=selfId==null?'':String(selfId);
  const input=root.querySelector('.dependencyInput');
  input.addEventListener('focus',()=>openDepPicker(root));
  input.addEventListener('click',()=>openDepPicker(root));
  input.addEventListener('input',()=>{openDepPicker(root);renderDepItems(root)});
  input.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!root.querySelector('.dependencyPicker').hidden){e.preventDefault();e.stopPropagation();closeDepPicker(root)}
    else if(e.key==='Enter'){e.preventDefault();const first=root.querySelector('.dependencyItem');if(first)toggleDep(root,first.dataset.id)}
  });
  root.querySelector('.depDone').addEventListener('click',()=>closeDepPicker(root));
  const items=root.querySelector('.depItems');
  items.addEventListener('mousedown',e=>e.preventDefault());  // keep focus in the search box while picking
  items.addEventListener('click',e=>{const it=e.target.closest('.dependencyItem');if(it)toggleDep(root,it.dataset.id)});
  root.querySelector('.selectedDeps').addEventListener('click',e=>{const b=e.target.closest('button[data-id]');if(b)toggleDep(root,b.dataset.id)});
  renderDeps(root);
}
const depTaskList=root=>(data.allTasks||[]).filter(x=>String(x['Task ID'])!==root._self);
function toggleDep(root,id){
  const i=root._deps.indexOf(id);
  if(i<0)root._deps.push(id);else root._deps.splice(i,1);
  renderDeps(root);
}
function renderDeps(root){
  const tasks=depTaskList(root);
  root.querySelector('.selectedDeps').innerHTML=root._deps.map(id=>{
    const x=tasks.find(y=>String(y['Task ID'])===id);
    return `<span class="depBadge" title="${esc(x?x['Task / Outcome']:id)}"><span>${esc(id)}${x?' · '+esc(x['Task / Outcome']):''}</span>
      <button type="button" data-id="${esc(id)}" title="${esc(t('dep.remove',{id}))}">×</button></span>`;
  }).join('');
  root.querySelector('input[name=dependencies]').value=root._deps.join(',');
  root.querySelector('.depCount').textContent=t('dep.count',{n:root._deps.length});
  renderDepItems(root);
}
function renderDepItems(root){
  const f=root.querySelector('.dependencyInput').value.trim().toLowerCase();
  const list=depTaskList(root).filter(x=>!f||[x['Task ID'],x['Task / Outcome'],x.Status,x.Owner].some(v=>String(v??'').toLowerCase().includes(f)));
  root.querySelector('.depItems').innerHTML=list.length?list.map(x=>{
    const id=String(x['Task ID']),on=root._deps.includes(id);
    return `<div class="dependencyItem ${on?'selected':''}" data-id="${esc(id)}">
      <input type="checkbox" tabindex="-1" ${on?'checked':''}>
      <div class="depText"><b>${esc(x['Task / Outcome'])}</b><span class="small">${esc(id)} · ${esc(x.Status||t('common.notStarted'))}${x.Owner?' · '+esc(x.Owner):''}</span></div>
    </div>`;
  }).join(''):`<div class="small" style="padding:10px">${esc(t('dep.none'))}</div>`;
}
function openDepPicker(root){const p=root.querySelector('.dependencyPicker');if(p.hidden){p.hidden=false;renderDepItems(root)}}
function closeDepPicker(root){root.querySelector('.dependencyPicker').hidden=true;root.querySelector('.dependencyInput').value=''}
document.addEventListener('mousedown',e=>{
  document.querySelectorAll('.depField').forEach(root=>{
    if(!root.contains(e.target)&&!root.querySelector('.dependencyPicker').hidden)closeDepPicker(root);
  });
});
