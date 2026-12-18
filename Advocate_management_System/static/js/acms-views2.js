// ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Views: Documents + templates, Fees & Payments, Communications, Client Portal, Reports.
const fileUrl=(id,download)=>`/api/acms/file?id=${encodeURIComponent(id)}${download?'&download=1':''}`;

/* ---------------------------------------------------------------- Documents */
VIEWS.documents=(main,tab)=>{
  if(tab==='templates'){
    const extra=can('documents.edit')?`<button class="btn outline" type="button" id="btnDefaultTemplates" onclick="addDefaultTemplates()">${esc(t('acms.ui.addStandardTemplates'))}</button>`:'';
    main.innerHTML=listHtml('templateList','templates',rows('templates'),[],{filters:['category'],extra});
    wireList('templateList','templates',()=>rows('templates'),['templateId','name','category',{key:'body',label:fl('body'),render:r=>esc(String(r.body||'').slice(0,90))+'…'}]);
    return;
  }
  const get=()=>rows('documents').filter(d=>tab==='caseDocs'?!!d.caseId:!d.caseId);
  const extra=can('ai')?`<button class="btn violet" type="button" onclick="setModule('ai')">${esc(t('acms.ai.searchDocs'))}</button>`:'';
  main.innerHTML=listHtml('docList','documents',get(),[],{filters:['category','status','access'],extra});
  wireList('docList','documents',get,['documentId','title','category',{key:'clientName',label:t('acms.e.clients'),render:r=>esc(r.clientName||'')},
    ...(tab==='caseDocs'?[{key:'caseTitle',label:t('acms.e.cases'),render:r=>esc(r.caseTitle||'')}]:[]),'version','status','tags','documentDate',
    {key:'expiryDate',label:fl('expiryDate'),render:r=>r.expiryDate?esc(fmtD(r.expiryDate))+(r.expiryDate<addDays(today(),30)?` <span class="aPill warn">${esc(t('acms.ui.expiring'))}</span>`:''):''},
    'access','shared'],{preset:tab==='caseDocs'?{}:{}});
};
function versionChain(d){
  const all=rows('documents'),chain=[d];let cur=d;
  while(cur.previousVersion){const p=all.find(x=>x.documentId===cur.previousVersion);if(!p||chain.includes(p))break;chain.push(p);cur=p}
  let next=all.filter(x=>x.previousVersion===d.documentId);
  while(next.length){chain.unshift(next[0]);next=all.filter(x=>x.previousVersion===next[0].documentId&&!chain.includes(x))}
  return chain;
}
RECORD_EXTRAS.documents=d=>{
  const id=d.documentId,chain=versionChain(d);
  return `<a class="btn blue" href="${fileUrl(id)}" target="_blank" rel="noopener" onclick="openDocument(event,${q(id)},false)">${esc(t('acms.ui.preview'))}</a>
    <a class="btn outline" href="${fileUrl(id,1)}" onclick="openDocument(event,${q(id)},true)">${esc(t('acms.ui.download'))}</a>
    ${can('documents.edit')?`<button class="btn outline" type="button" data-locate onclick="locateDocument(${q(id)},this.closest('dialog'))">${esc(t('acms.ui.locateDocument'))}</button>`:''}
    ${can('documents.edit')?`<button class="btn green" type="button" onclick='openForm("documents",null,${esc(JSON.stringify({previousVersion:id,title:d.title,category:d.category,caseId:d.caseId,clientId:d.clientId,access:d.access,tags:d.tags}))})'>${esc(t('acms.ui.newVersion'))}</button>`:''}
    <button class="btn violet" type="button" onclick="showDocText(${q(id)})">${esc(t('acms.ui.extractText'))}</button>
    ${chain.length>1?`<details class="aVersions"><summary>${esc(t('acms.ui.versions',{n:chain.length}))}</summary><ul>${chain.map(v=>`<li>${refLink('documents',v.documentId)} v${esc(v.version||1)} · ${esc(fmtD(v.createdOn))}</li>`).join('')}</ul></details>`:''}`;
};
async function documentStatus(dialog,id){
  const box=dialog.querySelector('.aFileStatus');
  try{
    const r=await aPost('acms.documentStatus',{id});
    if(!box||!box.isConnected)return r;
    box.className='aFileStatus '+(r.exists?'aInfo':'aWarn');
    box.textContent=r.exists?t('acms.ui.fileAvailable',{path:r.filePath}):t('server.acms.fileMissing',{path:r.filePath});
    return r;
  }catch(e){if(box&&box.isConnected){box.className='aFileStatus error';box.style.display='block';box.textContent=e.message}throw e}
}
RECORD_VIEWS.documents=r=>{
  const d=openDlg(`${t('acms.e.documents')} ${r.documentId}`,
    `<div class="aFileStatus" role="status">${esc(t('acms.ui.loading'))}</div>`+recordActions('documents',r)+fieldsHtml('documents',r),'wide');
  documentStatus(d,r.documentId).catch(e=>console.error(e));
  return d;
};
async function openDocument(event,id,download){
  event.preventDefault();
  const d=event.currentTarget.closest('dialog');
  const tab=download?null:window.open('about:blank','_blank');
  if(tab)tab.opener=null;
  try{
    const r=await documentStatus(d,id);
    if(!r.exists){if(tab)tab.close();return}
    if(download){const a=document.createElement('a');a.href=fileUrl(id,true);a.download=r.fileName;a.click()}
    else if(tab)tab.location.href=fileUrl(id);
    else show(t('acms.ui.popupBlocked'));
  }catch(e){if(tab)tab.close();show(e.message)}
}
function locateDocument(id,sourceDialog){
  const record=byId('documents',id);
  const d=openDlg(t('acms.ui.locateDocument'),`<form class="aForm" novalidate>${FORM_ERR}
    <p>${esc(t('acms.ui.relinkHint'))}</p>
    <label><span>${esc(fl('filePath'))}</span><div class="aPathPick">
      <input name="filePath" value="${esc(record.filePath)}" maxlength="1000" required>
      <button class="btn outline" type="button" data-browse>${esc(t('acms.ui.browse'))}</button></div></label>
    <div class="actions"><button class="btn green" type="submit">${esc(t('common.save'))}</button></div></form>`,'wide');
  const form=d.querySelector('form'),browse=form.querySelector('[data-browse]');
  browse.onclick=async()=>{
    browse.disabled=true;
    try{const r=await aPost('acms.browseDocument',{initialPath:form.elements.filePath.value});
      if(r.path)form.elements.filePath.value=r.path;
    }catch(e){formErr(form,e.message)}finally{browse.disabled=false}
  };
  form.onsubmit=async e=>{
    e.preventDefault();
    const ok=await submitForm(form,false,()=>aPost('acms.save',{entity:'documents',id,values:{filePath:form.elements.filePath.value}}));
    if(ok){d.close();if(sourceDialog&&sourceDialog.open)sourceDialog.close();await reloadData();openRecord('documents',id)}
  };
}
async function showDocText(id,refresh){
  const d=openDlg(t('acms.ui.extractText'),`<div class="aBusy">${esc(t('acms.ui.extracting'))}</div>`,'wide');
  try{
    const r=await aPost('acms.docText',{id,ocr:true,refresh:!!refresh},600000);
    dlgBody(d).innerHTML=`<div class="small">${esc(t('acms.ui.textMethod',{method:t('acms.method.'+r.method)}))}</div>
      <div class="actions">${can('ai')?`<button class="btn violet" type="button" onclick="aiRun('summarize',{documentId:${q(id)}})">${esc(t('acms.ai.summarize'))}</button>
      <button class="btn violet" type="button" onclick="aiRun('extract',{documentId:${q(id)}})">${esc(t('acms.ai.extract'))}</button>`:''}
      <button class="btn outline" type="button" onclick="closeTop();showDocText(${q(id)},true)">${esc(t('acms.ui.reExtract'))}</button></div>
      <textarea class="aText" rows="18" readonly>${esc(r.text||t('acms.ui.noText'))}</textarea>`;
  }catch(e){
    dlgBody(d).innerHTML='';
    if(e.code==='document_not_found'&&can('documents.edit')){
      const b=document.createElement('button');b.type='button';b.className='btn outline';
      b.textContent=t('acms.ui.locateDocument');b.onclick=()=>locateDocument(id,d);dlgBody(d).appendChild(b);
    }
    show(e.message);
  }
}
RECORD_EXTRAS.templates=tp=>can('documents.edit')?`<button class="btn violet" type="button" onclick="openGenerate(${q(tp.templateId)})">${esc(t('acms.ui.generate'))}</button>`:'';
async function addDefaultTemplates(){try{const r=await aPost('acms.addDefaultTemplates');await reloadData();show(t('acms.ui.templatesAdded',{n:r.added}))}catch(e){show(e.message)}}
function openGenerate(tid){
  const tp=byId('templates',tid);
  const html=`<form class="grid aForm" novalidate>${FORM_ERR}<label><span>${esc(t('acms.e.cases'))}</span>${inputHtml('documents',F('documents','caseId'),'',{})}</label>
    <label><span>${esc(t('acms.e.clients'))}</span>${inputHtml('documents',F('documents','clientId'),'',{})}</label>
    <div class="full actions"><button class="btn outline" type="button" data-preview>${esc(t('acms.ui.preview'))}</button></div>
    <label class="full"><span>${esc(t('acms.ui.editableText'))}</span><textarea name="body" rows="14"></textarea></label>
    <div class="full small">${esc(t('acms.ui.placeholdersHint'))}</div>
    <div class="full actions"><button class="btn green" type="submit">${esc(t('acms.ui.generateDocx'))}</button></div></form>`;
  const d=openDlg(t('acms.ui.generateFrom',{name:tp.name}),html,'wide'),form=d.querySelector('form');
  const preview=async()=>{try{const r=await aPost('acms.previewTemplate',{templateId:tid,caseId:form.elements.caseId.value,clientId:form.elements.clientId.value});
    form.elements.body.value=r.text;formErr(form,'')}catch(e){formErr(form,e.message)}};
  form.querySelector('[data-preview]').onclick=preview;
  form.elements.caseId.addEventListener('change',preview);form.elements.clientId.addEventListener('change',preview);
  preview();
  form.onsubmit=async e=>{e.preventDefault();let r;
    const ok=await submitForm(form,false,async()=>{r=await aPost('acms.generate',{templateId:tid,caseId:form.elements.caseId.value,clientId:form.elements.clientId.value,body:form.elements.body.value})});
    if(ok){d.close();await reloadData();show(t('acms.ui.generated',{path:r.path}));openRecord('documents',r.documentId)}};
}

/* ---------------------------------------------------------------- Fees & Payments */
const balanceCol=()=>({key:'balance',label:t('acms.ui.balance'),render:r=>r.balance>0?`<b>${esc(money(r.balance))}</b>`+(r.overdue?` <span class="aPill bad">${esc(t('acms.ui.overdue'))}</span>`:''):esc(money(0))});
VIEWS.fees=(main,tab)=>{
  const T=today();
  if(tab==='payments'){
    main.innerHTML=listHtml('payList','payments',rows('payments'),[],{filters:['method'],preset:{date:T}});
    wireList('payList','payments',()=>rows('payments').slice().sort((a,b)=>b.date.localeCompare(a.date)),['receiptNo','date',{key:'clientName',label:t('acms.e.clients'),render:r=>esc(r.clientName||'')},
      'invoiceId','amount','method','reference'],{preset:{date:T}});
    return;
  }
  if(tab==='expenses'){
    main.innerHTML=listHtml('expList','expenses',rows('expenses'),[],{filters:['category','billable'],preset:{date:T}});
    wireList('expList','expenses',()=>rows('expenses').slice().sort((a,b)=>b.date.localeCompare(a.date)),['date',{key:'caseTitle',label:t('acms.e.cases'),render:r=>esc(r.caseTitle||'')},
      {key:'clientName',label:t('acms.e.clients'),render:r=>esc(r.clientName||'')},'category','amount','billable','paidBy'],{preset:{date:T}});
    return;
  }
  if(tab==='outstanding'){
    const open=live('invoices').filter(i=>i.balance>0).sort((a,b)=>String(a.dueDate||'9').localeCompare(b.dueDate||'9'));
    const per={};open.forEach(i=>{const k=i.clientId;per[k]=per[k]||{name:i.clientName||k,total:0,overdue:0,n:0};per[k].total+=i.balance;per[k].n++;if(i.overdue)per[k].overdue+=i.balance});
    main.innerHTML=`<div class="aKpis small3"><div class="aKpi static"><b>${esc(money(open.reduce((s,i)=>s+i.balance,0)))}</b><span>${esc(t('acms.ui.outstanding'))}</span></div>
      <div class="aKpi static"><b>${esc(money(open.filter(i=>i.overdue).reduce((s,i)=>s+i.balance,0)))}</b><span>${esc(t('acms.ui.overdueInvoices'))}</span></div>
      <div class="aKpi static"><b>${Object.keys(per).length}</b><span>${esc(t('acms.m.clients'))}</span></div></div>
      ${panel(t('acms.ui.byClient'),`<table class="aTable"><thead><tr><th>${esc(t('acms.e.clients'))}</th><th>${esc(t('acms.tab.invoices'))}</th><th>${esc(t('acms.ui.outstanding'))}</th><th>${esc(t('acms.ui.overdue'))}</th></tr></thead><tbody>
        ${Object.entries(per).sort((a,b)=>b[1].total-a[1].total).map(([id,x])=>`<tr onclick="openRecord('clients',${q(id)})"><td>${esc(x.name)}</td><td>${x.n}</td><td>${esc(money(x.total))}</td><td>${x.overdue?esc(money(x.overdue)):''}</td></tr>`).join('')}</tbody></table>`)}
      ${panel(t('acms.tab.invoices'),tableHtml('invoices',open,['invoiceNo',{key:'clientName',label:t('acms.e.clients'),render:r=>esc(r.clientName||'')},'dueDate','total',balanceCol(),'status']))}`;
    return;
  }
  main.innerHTML=listHtml('invList','invoices',rows('invoices'),[],{filters:['status','billingModel'],preset:{invoiceDate:T}});
  wireList('invList','invoices',()=>rows('invoices').slice().sort((a,b)=>b.invoiceDate.localeCompare(a.invoiceDate)),['invoiceNo',{key:'clientName',label:t('acms.e.clients'),render:r=>esc(r.clientName||'')},
    {key:'caseTitle',label:t('acms.e.cases'),render:r=>esc(r.caseTitle||'')},'invoiceDate','dueDate','total',{key:'paid',label:t('acms.ui.paid'),render:r=>esc(money(r.paid))},balanceCol(),'status'],{preset:{invoiceDate:T,taxRate:A.meta.settings.taxRate}});
};
RECORD_EXTRAS.invoices=i=>`<a class="btn blue" target="_blank" rel="noopener" href="/api/acms/invoice?id=${encodeURIComponent(i.invoiceId)}&lang=${LANG}">${esc(t('acms.ui.printInvoice'))}</a>
  ${can('billing.edit')&&i.balance>0?`<button class="btn green" type="button" onclick='openForm("payments",null,${esc(JSON.stringify({invoiceId:i.invoiceId,clientId:i.clientId,caseId:i.caseId,amount:i.balance,date:today()}))})'>${esc(t('acms.qa.recordPayment'))}</button>`:''}
  <span class="aSum">${esc(t('acms.ui.paid'))}: <b>${esc(money(i.paid))}</b> · ${esc(t('acms.ui.balance'))}: <b>${esc(money(i.balance))}</b></span>`;
RECORD_EXTRAS.payments=p=>`<a class="btn blue" target="_blank" rel="noopener" href="/api/acms/receipt?id=${encodeURIComponent(p.paymentId)}&lang=${LANG}">${esc(t('acms.ui.printReceipt'))}</a>`;

/* ---------------------------------------------------------------- Communications */
VIEWS.communications=main=>{
  const get=()=>rows('communications').slice().sort((a,b)=>String(b.dateTime).localeCompare(a.dateTime));
  main.innerHTML=listHtml('commList','communications',get(),[],{filters:['channel','type','status','approval','owner']});
  wireList('commList','communications',get,['dateTime',{key:'clientName',label:t('acms.e.clients'),render:r=>esc(r.clientName||'')},
    {key:'caseTitle',label:t('acms.e.cases'),render:r=>esc(r.caseTitle||'')},'channel','direction','type','summary','owner','nextAction','nextActionDate','approval','status']);
};
const ADVOCATES=['Firm Administrator','Senior Advocate','Junior Advocate'];
RECORD_EXTRAS.communications=c=>{
  if(!can('comms.edit'))return '';
  const adv=ADVOCATES.includes(A.meta.user.role),client=byId('clients',c.clientId)||{},id=c.commId,ap=c.approval||'';
  const set=(vals,label,cls='green')=>`<button class="btn ${cls}" type="button" onclick='commUpdate(${q(id)},${esc(JSON.stringify(vals))})'>${esc(t(label))}</button>`;
  return [c.status!=='Resolved'?set({status:'Resolved'},'acms.ui.markResolved','outline'):'',
    adv&&ap!=='Approved'&&ap!=='Sent'?set({approval:'Approved'},'acms.ui.approve'):'',
    (ap==='Approved'||ap==='Sent')&&c.shared!=='Yes'?set({shared:'Yes'},'acms.ui.shareWithClient','outline'):'',
    ap==='Approved'&&client.email?`<a class="btn blue" href="mailto:${esc(client.email)}?subject=${encodeURIComponent(c.caseTitle||t('acms.ui.clientUpdate'))}&body=${encodeURIComponent(c.summary||'')}" onclick='commUpdate(${q(id)},{"approval":"Sent"})'>${esc(t('acms.ui.sendEmail'))}</a>`:'',
    ap==='Approved'&&(client.whatsapp||client.phone)?`<a class="btn blue" target="_blank" rel="noopener" href="https://wa.me/${esc(String(client.whatsapp||client.phone).replace(/\D/g,''))}?text=${encodeURIComponent(c.summary||'')}" onclick='commUpdate(${q(id)},{"approval":"Sent"})'>${esc(t('acms.ui.sendWhatsApp'))}</a>`:'',
    ap==='Draft'&&!adv?`<span class="small">${esc(t('acms.ui.needsApproval'))}</span>`:''].join('');
};
async function commUpdate(id,values){try{await aPost('acms.save',{entity:'communications',id,values});closeTop();await reloadData()}catch(e){show(e.message)}}

/* ---------------------------------------------------------------- Client Portal */
VIEWS.portal=async main=>{
  const sel=A.portalClient||'';
  main.innerHTML=`<div class="aInfo">${esc(t('acms.ui.portalIntro'))}</div>
    <label class="aPick"><span>${esc(t('acms.ui.chooseClient'))}</span><select onchange="A.portalClient=this.value;renderModule()"><option value="">${esc(t('common.select'))}</option>
    ${live('clients').map(c=>`<option value="${esc(c.clientId)}" ${c.clientId===sel?'selected':''}>${esc(c.clientId+' · '+c.name+(c.portalAccess==='Yes'?' ✓':''))}</option>`).join('')}</select></label><div id="portalBody"></div>`;
  if(!sel)return;
  const box=$('portalBody');
  try{
    const p=await aPost('acms.portalView',{clientId:sel});
    if(!box.isConnected)return;
    const sec=(title,list,cols)=>panel(title,list.length?`<table class="aTable"><thead><tr>${cols.map(c=>`<th>${esc(fl(c))}</th>`).join('')}</tr></thead><tbody>${
      list.map(r=>`<tr>${cols.map(c=>`<td>${esc(['date','nextHearing','nextDate','invoiceDate','dueDate','documentDate','nextActionDate'].includes(c)?fmtD(r[c]):['totalDue','paid','balance','amount'].includes(c)?money(r[c]):r[c]??'')}</td>`).join('')}</tr>`).join('')}</tbody></table>`:`<div class="aEmpty">${esc(t('acms.ui.nothingShared'))}</div>`);
    box.innerHTML=`<div class="actions">${p.client.portalAccess==='Yes'?`<button class="btn green" type="button" id="btnPortalExport" onclick="portalExport(${q(sel)})">${esc(t('acms.ui.exportPortal'))}</button>`
      :`<span class="aPill warn">${esc(t('acms.ui.portalOff'))}</span> ${can('clients.edit')?`<button class="btn outline" type="button" onclick="openForm('clients',${q(sel)})">${esc(t('acms.ui.edit'))}</button>`:''}`}</div>
      <h3 class="aSection">${esc(t('acms.ui.portalPreview',{name:p.client.name}))}</h3><div class="aGrid2" id="portalPreview">
      ${sec(t('acms.m.cases'),p.cases,['title','caseNumber','court','stage','status','nextHearing'])}
      ${sec(t('acms.m.hearings'),p.hearings,['caseTitle','date','time','purpose','status'])}
      ${sec(t('acms.ui.progressUpdates'),p.updates,['dateTime','caseTitle','summary'])}
      ${sec(t('acms.ui.documentRequests'),p.documentRequests,['dateTime','summary','nextActionDate'])}
      ${sec(t('acms.m.documents'),p.documents,['title','category','documentDate'])}
      ${sec(t('acms.tab.invoices'),p.invoices,['invoiceNo','invoiceDate','dueDate','totalDue','paid','balance','status'])}
      ${sec(t('acms.tab.payments'),p.payments,['receiptNo','date','amount','method'])}
      ${sec(t('acms.ui.appointments'),p.appointments,['title','date','time','location'])}</div>`;
  }catch(e){box.innerHTML='';aErr(e.message)}
};
async function portalExport(id){
  try{const r=await aPost('acms.portalExport',{clientId:id},300000);show(t('acms.ui.portalExported',{folder:r.folder,n:r.documents}))}catch(e){show(e.message)}
}

/* ---------------------------------------------------------------- Reports */
function csv(rowsArr){return rowsArr.map(r=>r.map(v=>{v=String(v??'');if(/^[=+\-@\t\r]/.test(v))v="'"+v;return /[",\n;]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v}).join(',')).join('\r\n')}
function downloadCsv(name,rowsArr){
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff'+csv(rowsArr)],{type:'text/csv'}));a.download=name+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
const REPORT_DATA={};
function bars(pairs){
  const max=Math.max(1,...pairs.map(p=>p[1]));
  return pairs.length?`<div class="aBars">${pairs.map(([k,v])=>`<div class="aBar"><span class="lbl">${esc(k)}</span><span class="track"><span style="width:${Math.round(v/max*100)}%"></span></span><b>${esc(v)}</b></div>`).join('')}</div>`:`<div class="aEmpty">${esc(t('acms.ui.none'))}</div>`;
}
function repTable(key,head,body){
  REPORT_DATA[key]=[head,...body];
  return `<div class="actions"><button class="btn outline aMini" type="button" onclick="downloadCsv('${key}',REPORT_DATA['${key}'])">${esc(t('acms.ui.exportCsv'))}</button></div>
    ${body.length?`<table class="aTable"><thead><tr>${head.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${body.map(r=>`<tr>${r.map(v=>`<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`:`<div class="aEmpty">${esc(t('acms.ui.none'))}</div>`}`;
}
VIEWS.reports=async main=>{
  const f=A.repFilters||{};
  const opt=(arr,v)=>arr.map(x=>`<option value="${esc(x[0])}" ${x[0]===v?'selected':''}>${esc(x[1])}</option>`).join('');
  const advs=[...new Set(live('cases').map(c=>c.advocate).filter(Boolean))].sort().map(a=>[a,a]);
  const courts=[...new Set(live('cases').map(c=>c.court).filter(Boolean))].sort().map(a=>[a,a]);
  main.innerHTML=`<form class="aListBar" id="repFilters" onsubmit="event.preventDefault();A.repFilters=Object.fromEntries(new FormData(this));renderModule()">
    <label><span>${esc(t('taskFinder.fromDate'))}</span><input type="date" name="from" value="${esc(f.from||'')}"></label>
    <label><span>${esc(t('taskFinder.toDate'))}</span><input type="date" name="to" value="${esc(f.to||'')}"></label>
    <label><span>${esc(fl('advocate'))}</span><select name="advocate"><option value="">${esc(t('acms.ui.all'))}</option>${opt(advs,f.advocate)}</select></label>
    <label><span>${esc(fl('court'))}</span><select name="court"><option value="">${esc(t('acms.ui.all'))}</option>${opt(courts,f.court)}</select></label>
    <label><span>${esc(t('acms.e.clients'))}</span><select name="clientId"><option value="">${esc(t('acms.ui.all'))}</option>${opt(live('clients').map(c=>[c.clientId,c.name]),f.clientId)}</select></label>
    <label><span>${esc(t('acms.e.cases'))}</span><select name="caseId"><option value="">${esc(t('acms.ui.all'))}</option>${opt(live('cases').map(c=>[c.caseId,c.title]),f.caseId)}</select></label>
    <button class="btn blue" type="submit">${esc(t('acms.ui.apply'))}</button><button class="btn grey" type="button" onclick="A.repFilters={};renderModule()">${esc(t('taskFinder.clear'))}</button></form>
    <div id="repBody"><div class="aBusy">${esc(t('acms.ui.loading'))}</div></div>`;
  const body=$('repBody');
  let r;try{r=await aPost('acms.reports',{filters:f})}catch(e){if(body.isConnected){body.innerHTML='';aErr(e.message)}return}
  if(!body.isConnected)return;
  const c=r.cases,fi=r.finance,o=r.operations;
  body.innerHTML=`<h3 class="aSection">${esc(t('acms.rep.cases'))}</h3>
    <div class="aKpis small4"><div class="aKpi static"><b>${c.total}</b><span>${esc(t('acms.m.cases'))}</span></div>
      <div class="aKpi static"><b>${c.openedInRange}</b><span>${esc(t('acms.rep.opened'))}</span></div>
      <div class="aKpi static"><b>${c.closedInRange}</b><span>${esc(t('acms.rep.closed'))}</span></div>
      <div class="aKpi static"><b>${c.missingNextDate.length}</b><span>${esc(t('acms.reason.missingNextDate'))}</span></div></div>
    <div class="aGrid3">${panel(fl('category'),bars(c.byCategory))}${panel(fl('court'),bars(c.byCourt))}${panel(fl('advocate'),bars(c.byAdvocate))}
      ${panel(fl('status'),bars(c.byStatus))}${panel(fl('stage'),bars(c.byStage))}</div>
    ${panel(t('acms.ui.upcomingHearings'),repTable('upcoming_hearings',[fl('date'),t('acms.e.cases'),t('acms.e.clients'),fl('court'),fl('advocate')],
      c.upcomingHearings.map(x=>[x.date,x.caseTitle,x.clientName,x.court,x.advocate])))}
    ${panel(t('acms.reason.missingNextDate'),repTable('missing_next_date',[t('acms.e.cases'),t('acms.e.clients')],c.missingNextDate.map(x=>[x.label,x.clientName])))}
    ${can('billing.view')?`<h3 class="aSection">${esc(t('acms.rep.finance'))}</h3><div class="aKpis small4">
      <div class="aKpi static"><b>${esc(money(fi.invoiced))}</b><span>${esc(t('acms.rep.invoiced'))}</span></div>
      <div class="aKpi static"><b>${esc(money(fi.collected))}</b><span>${esc(t('acms.rep.collected'))}</span></div>
      <div class="aKpi static"><b>${esc(money(fi.overdue))}</b><span>${esc(t('acms.ui.overdue'))}</span></div>
      <div class="aKpi static"><b>${esc(money(fi.expenses))}</b><span>${esc(t('acms.tab.expenses'))}</span></div></div>
      <div class="aGrid2">${panel(t('acms.rep.monthly'),bars(fi.monthly))}
      ${panel(t('acms.ui.byClient'),repTable('balances_by_client',[t('acms.e.clients'),t('acms.rep.invoiced'),t('acms.ui.paid'),t('acms.ui.balance')],fi.byClient.map(x=>[x.name||x.id,x.invoiced,x.paid,x.balance])))}
      ${panel(t('acms.rep.byCase'),repTable('balances_by_case',[t('acms.e.cases'),t('acms.rep.invoiced'),t('acms.ui.paid'),t('acms.ui.balance')],fi.byCase.map(x=>[x.name||x.id,x.invoiced,x.paid,x.balance])))}</div>`:''}
    <h3 class="aSection">${esc(t('acms.rep.operations'))}</h3><div class="aGrid2">
      ${panel(t('acms.rep.overdueTasks'),repTable('overdue_tasks',[t('field.Task'),t('field.Due Date'),t('field.Owner')],o.overdueTasks.map(x=>[x.label,x.date,x.owner])))}
      ${panel(t('acms.rep.missingDocuments'),repTable('missing_documents',[fl('title'),fl('status'),t('acms.e.clients')],o.missingDocuments.map(x=>[x.label,x.status,x.clientName])))}
      ${panel(t('acms.ui.deadlines'),repTable('upcoming_deadlines',[fl('date'),fl('title'),fl('type'),t('acms.e.cases')],o.upcomingDeadlines.map(x=>[x.date,x.label,x.type,x.caseTitle])))}
      ${panel(t('acms.rep.unresolved'),repTable('unresolved_requests',[fl('date'),fl('summary'),fl('type'),t('acms.e.clients')],o.unresolvedRequests.map(x=>[x.date,x.label,x.type,x.clientName])))}</div>`;
};
