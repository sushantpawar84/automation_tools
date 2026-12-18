// ACMS - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Loading tasks and workbook details from the server
function renderSource(c,info){
  if(c){cfg=c;renderWorkbookSetup();
    $('buildVersion').textContent=c.version?'v'+c.version:'';
    $('wbName').textContent=c.configured||c.exists?c.name:t('side.notSelected');
    $('wbName').removeAttribute('data-i18n');
    $('wbName').title=c.workbook;
    $('wbFolder').textContent=c.folder||'-';$('wbFolder').title=c.workbook;
    $('wbSheet').textContent=c.sheet||'-';
  }
  if(info){
    $('wbStatus').textContent=info.columns.Status||'-';
    $('wbHeader').textContent=info.headerRow;
    $('wbMode').textContent=t(info.modeKey==='live'?'mode.live':'mode.file');$('wbMode').className='badge'+(info.modeKey==='live'?'':' file');
  }
}
async function loadConfig(){
  const r=await fetchT('/api/config');
  if(!r.ok)throw Error(t('net.failed',{status:r.status}));
  renderSource(await r.json());
}

async function load(showLoader=false){
  if(showLoader)loading(true);
  try{
    hideErr();
    await loadConfig();if(!workbookReady()){data=null;return}
    const r=await fetchT('/api/tasks?x='+Date.now(),{},90000),j=await r.json();
    if(!r.ok){const err=Error(j.error);err.code=j.errorCode;throw err}
    data=j;render();renderSource(j.config,j.info);
    $('warn').textContent=j.warning||'';$('warn').style.display=j.warning?'block':'none';
    $('stamp').textContent=new Date().toLocaleTimeString(locale());
  }catch(e){
    if(e.code==='workbook_not_found'){data=null;await loadConfig()}
    show(e.message);
  }
  finally{if(showLoader)loading(false)}
}
