// ACMS - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Selecting a workbook, column settings and Create new Excel
/* ---- workbook / worksheet / column selection ---- */
const COLS={col_task:'Task / Outcome',col_status:'Status',col_id:'Task ID',col_start:'Start Date',col_updated:'Last Updated',col_notes:'Closure Evidence / Notes'};
const NONE_LABEL={col_task:'common.select',col_status:'common.select',col_id:'sheet.useRowNumbers',col_start:'sheet.createWhenNeeded',col_updated:'sheet.createWhenNeeded',col_notes:'sheet.createWhenNeeded'};
function workbookReady(){return !!(cfg&&cfg.configured&&cfg.exists)}
function renderWorkbookSetup(){
  const missing=!workbookReady();
  $('workbookSetup').hidden=!missing;document.body.classList.toggle('needsWorkbook',missing);
  $('missingWorkbook').hidden=!(cfg&&cfg.configured&&!cfg.exists);
  $('missingWorkbook').textContent=cfg&&cfg.configured&&!cfg.exists?t('server.workbook.notFound',{path:cfg.workbook}):'';
}
async function workbookChanged(){
  clearSessionStorage();data=null;A.data=null;A.meta=null;
  await loadConfig();await acmsLoad();
  if(A.session&&A.session.user&&can('tasks'))await load(false);
}
async function selectWorkbook(){
  try{hideErr();const x=await post({action:'selectWorkbook'});if(!x.changed)return;openSheetDialog(x.selection.path)}catch(e){show(e.message)}
}
function openSettings(){if(!cfg||!cfg.exists)return show(t('sheet.selectFileFirst'));openSheetDialog(cfg.workbook,cfg.sheet)}
async function openSheetDialog(path,sheet){
  pendingWorkbook=path;$('selectedFile').textContent=path;
  $('taskSheetSelect').innerHTML='';for(const id in COLS)$(id).innerHTML='';
  hideErr();sheetDlg.showModal();await inspect(sheet||'',0);
}
async function inspect(sheet,headerRow){
  $('inspectMsg').textContent=t('sheet.reading');$('useSheetBtn').disabled=true;
  try{
    const x=await post({action:'inspect',workbook:pendingWorkbook,taskSheet:sheet,headerRow},90000);
    $('taskSheetSelect').innerHTML=x.sheets.map(v=>`<option>${esc(v)}</option>`).join('');$('taskSheetSelect').value=x.sheet;
    $('headerRowInput').value=x.headerRow;
    for(const id in COLS){
      $(id).innerHTML=`<option value="">${esc(t(NONE_LABEL[id]))}</option>`+x.headers.map(h=>`<option>${esc(h)}</option>`).join('');
      $(id).value=x.suggested[COLS[id]]||'';
    }
    $('inspectMsg').textContent=x.headers.length?t('sheet.found',{n:x.headers.length,row:x.headerRow}):t('sheet.noneFound',{row:x.headerRow});
  }catch(e){$('inspectMsg').textContent='';show(e.message)}
  finally{$('useSheetBtn').disabled=false}
}
async function confirmWorkbook(){
  const columns={};for(const id in COLS)columns[COLS[id]]=$(id).value;
  if(!columns['Task / Outcome']||!columns.Status)return show(t('sheet.needTaskStatus'));
  loading(true,t('loader.analyzing'));
  try{
    await post({action:'setWorkbook',workbook:pendingWorkbook,taskSheet:$('taskSheetSelect').value,headerRow:+$('headerRowInput').value,columns},90000);
    sheetDlg.close();await workbookChanged();
  }catch(e){show(e.message)}
  finally{loading(false)}
}
/* A new workbook starts with fresh reminder history; the chosen language and reminder settings are kept. */
function clearSessionStorage(){Object.keys(localStorage).filter(k=>k!==LANG_KEY&&k!==REM_KEY).forEach(k=>localStorage.removeItem(k))}

/* ---- create a new workbook ---- */
let colDefault=[],colList=[],colDrag=-1;
async function openCreateWb(){
  try{hideErr();if(!colDefault.length)colDefault=(await post({action:'newColumns'})).columns;colList=colDefault.slice();renderCols();createWbDlg.showModal()}
  catch(e){show(e.message)}
}
function resetColOrder(){colList=colDefault.slice();renderCols()}
function moveCol(i,d){const j=i+d;if(j<0||j>=colList.length)return;[colList[i],colList[j]]=[colList[j],colList[i]];renderCols()}
function renderCols(){
  $('colOrder').innerHTML=colList.map((c,i)=>`<li draggable="true" data-i="${i}"><span class="nm">${esc(c)}</span>
    <button class="btn grey" type="button" data-move="up" title="${esc(t('wb.moveUp'))}" onclick="moveCol(${i},-1)" ${i?'':'disabled'}>▲</button>
    <button class="btn grey" type="button" data-move="down" title="${esc(t('wb.moveDown'))}" onclick="moveCol(${i},1)" ${i<colList.length-1?'':'disabled'}>▼</button></li>`).join('');
}
$('colOrder').addEventListener('dragstart',e=>{const li=e.target.closest('li');if(!li)return;colDrag=+li.dataset.i;li.classList.add('dragging');e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',li.dataset.i)});
$('colOrder').addEventListener('dragover',e=>{if(colDrag<0)return;e.preventDefault();document.querySelectorAll('.colOrder .dropBefore').forEach(x=>x.classList.remove('dropBefore'));const li=e.target.closest('li');if(li)li.classList.add('dropBefore')});
$('colOrder').addEventListener('dragend',()=>{colDrag=-1;document.querySelectorAll('.colOrder li').forEach(x=>x.classList.remove('dragging','dropBefore'))});
$('colOrder').addEventListener('drop',e=>{
  e.preventDefault();const li=e.target.closest('li');const from=colDrag;colDrag=-1;if(!li||from<0)return renderCols();
  let to=+li.dataset.i;const [c]=colList.splice(from,1);if(from<to)to--;colList.splice(to,0,c);renderCols();
});
async function createWorkbook(){
  let path;
  $('createWbBtn').disabled=true;
  try{hideErr();const x=await post({action:'chooseNewPath'});path=x.path}
  catch(e){show(e.message);return}
  finally{$('createWbBtn').disabled=false}
  if(!path)return;
  loading(true,t('loader.creatingWorkbook'));
  try{
    await post({action:'createWorkbook',path,columns:colList},90000);
    createWbDlg.close();await workbookChanged();
  }catch(e){show(e.message)}
  finally{loading(false)}
}
