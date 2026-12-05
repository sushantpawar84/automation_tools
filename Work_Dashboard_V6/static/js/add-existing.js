// Today Work Dashboard - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// 'Add existing task(s)' dialog (single and multi-select)
async function openList(){try{hideErr();await load(false);listDlg.showModal()}catch(e){show(e.message)}}

function getSelectedTasks(){
  return Array.from(document.querySelectorAll('.taskChk:checked')).map(cb=>cb.value);
}
function updateSelCount(){
  const n=getSelectedTasks().length;
  $('addSelBtn').textContent=t('list.addSelected',{n});$('addSelBtn').disabled=!n;
}
function visibleAvailRows(){return Array.from(document.querySelectorAll('#available .pickRow')).filter(r=>!r.hidden)}
function filterAvail(){
  const f=$('availFilter').value.trim().toLowerCase();
  document.querySelectorAll('#available .pickRow').forEach(r=>{r.hidden=!!f&&!r.textContent.toLowerCase().includes(f)});
  $('availAll').checked=false;
}
function selectAllAvail(on){
  visibleAvailRows().forEach(r=>{r.querySelector('.taskChk').checked=on});
  updateSelCount();
}
function clearSelectedTasks(){
  document.querySelectorAll('.taskChk').forEach(cb=>cb.checked=false);
  $('availAll').checked=false;updateSelCount();
}
$('available').addEventListener('change',e=>{if(e.target.classList.contains('taskChk'))updateSelCount()});

async function addSelectedTasks(){
  const selected=getSelectedTasks();
  if(!selected.length)return;
  busy(t('list.adding',{n:selected.length}));
  try{
    hideErr();
    for(const taskId of selected)await post({taskId,action:'add'},90000);
    listDlg.close();
    await load();
  }catch(e){await load();show(e.message)}
  finally{busy('')}
}
