// ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// AI Legal Assistant: extraction, summaries, hearing-note structuring, version compare, document search and drafts.
// Every result shows its source passage and confidence and must be verified by the advocate; nothing is sent automatically.
function docOptions(sel=''){
  return live('documents').map(d=>`<option value="${esc(d.documentId)}" ${d.documentId===sel?'selected':''}>${esc(d.documentId+' · '+d.title+(d.caseTitle?' ('+d.caseTitle+')':''))}</option>`).join('');
}
const DRAFT_KINDS=['clientUpdate','legalNotice','chequeNotice','adjournment','hearingNotes'];
VIEWS.ai=main=>{
  const ai=A.meta.ai;
  main.innerHTML=`<div class="aWarn" id="aiSafeguards"><b>${esc(t('acms.ai.safeguardsTitle'))}</b><ul>${['s1','s2','s3','s4'].map(k=>`<li>${esc(t('acms.ai.'+k))}</li>`).join('')}</ul></div>
    <div class="small">${esc(ai.ready?t('acms.ai.engineProvider',{model:ai.model}):t('acms.ai.engineLocal'))}</div>
    <div class="aGrid2">
    ${panel(t('acms.ai.analyse'),`<form class="aForm" id="aiAnalyse" novalidate>${FORM_ERR}
      <label><span>${esc(t('acms.e.documents'))}</span><select name="documentId"><option value="">${esc(t('acms.ai.pasteInstead'))}</option>${docOptions(A.aiDoc)}</select></label>
      <label><span>${esc(t('acms.ai.text'))}</span><textarea name="text" rows="7" maxlength="2000000"></textarea></label>
      <label><span>${esc(t('acms.ai.baseDate'))}</span><input type="date" name="base" value="${esc(today())}"></label>
      ${ai.ready?`<label class="checkRow"><input type="checkbox" name="useProvider"><span>${esc(t('acms.ai.useProvider',{model:ai.model}))}</span></label>
      <label><span>${esc(t('acms.ai.question'))}</span><input name="question" maxlength="1000"></label>`:''}
      <div class="actions"><button class="btn violet" type="button" data-op="extract">${esc(t('acms.ai.extract'))}</button>
      <button class="btn violet" type="button" data-op="summarize">${esc(t('acms.ai.summarize'))}</button>
      <button class="btn violet" type="button" data-op="notes">${esc(t('acms.ai.notes'))}</button>
      ${ai.ready?`<button class="btn violet" type="button" data-op="ask">${esc(t('acms.ai.ask'))}</button>`:''}</div></form>`)}
    ${panel(t('acms.ai.searchDocs'),`<form class="aForm" id="aiSearch" novalidate>${FORM_ERR}<label><span>${esc(t('acms.ai.query'))}</span><input name="query" maxlength="500" required></label>
      <div class="actions"><button class="btn violet" type="submit">${esc(t('acms.ui.search'))}</button></div></form>`)}
    ${panel(t('acms.ai.compare'),`<form class="aForm" id="aiCompare" novalidate>${FORM_ERR}
      <label class="required"><span>${esc(t('acms.ai.older'))}</span><select name="a" required><option value="">${esc(t('common.select'))}</option>${docOptions()}</select></label>
      <label class="required"><span>${esc(t('acms.ai.newer'))}</span><select name="b" required><option value="">${esc(t('common.select'))}</option>${docOptions()}</select></label>
      <div class="actions"><button class="btn violet" type="submit">${esc(t('acms.ai.compare'))}</button></div></form>`)}
    ${panel(t('acms.ai.drafts'),`<form class="aForm" id="aiDraft" novalidate>${FORM_ERR}
      <label class="required"><span>${esc(t('acms.ai.draftKind'))}</span><select name="kind" required>${DRAFT_KINDS.map(k=>`<option value="${k}">${esc(t('acms.draft.'+k))}</option>`).join('')}</select></label>
      <label><span>${esc(t('acms.e.cases'))}</span>${inputHtml('documents',F('documents','caseId'),'',{})}</label>
      <div class="actions"><button class="btn violet" type="submit">${esc(t('acms.ai.prepareDraft'))}</button></div></form>`)}
    </div><div id="aiOut"></div>`;
  const an=$('aiAnalyse');
  an.querySelectorAll('[data-op]').forEach(b=>b.onclick=()=>{
    const fd=Object.fromEntries(new FormData(an));A.aiDoc=fd.documentId;
    if(!fd.documentId&&!fd.text.trim())return formErr(an,t('acms.ai.needInput'));
    const op=b.dataset.op;
    aiRun(op==='ask'?'ask':op,{documentId:fd.documentId,text:fd.documentId?'':fd.text,base:fd.base,question:fd.question||'',useProvider:op==='ask'||!!fd.useProvider},$('aiOut'),an);
  });
  $('aiSearch').onsubmit=e=>{e.preventDefault();const f=e.target;if(!f.elements.query.value.trim())return formErr(f,t('form.required',{fields:t('acms.ai.query')}));
    aiRun('search',{query:f.elements.query.value},$('aiOut'),f)};
  $('aiCompare').onsubmit=e=>{e.preventDefault();const f=e.target;if(!f.elements.a.value||!f.elements.b.value)return formErr(f,t('form.required',{fields:t('acms.ai.older')+', '+t('acms.ai.newer')}));
    aiRun('compare',{a:f.elements.a.value,b:f.elements.b.value},$('aiOut'),f)};
  $('aiDraft').onsubmit=e=>{e.preventDefault();const f=e.target,c=byId('cases',f.elements.caseId.value);
    aiRun('draft',{kind:f.elements.kind.value,caseId:f.elements.caseId.value,clientId:c?c.clientId:''},$('aiOut'),f)};
};
const conf=c=>c==null?'':`<span class="aPill ${c>=0.75?'ok':c>=0.55?'info':'warn'}">${esc(t('acms.ai.confidence',{n:Math.round(c*100)}))}</span>`;
const srcQ=s=>s?`<blockquote class="aSrc">${esc(s)}</blockquote>`:'';
function highlight(text,query){
  const words=String(query||'').toLowerCase().match(/[a-z0-9]{3,}/g)||[];let h=esc(text);
  for(const w of words)h=h.replace(new RegExp('('+w.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+')','gi'),'<mark>$1</mark>');
  return h;
}
async function aiRun(op,payload,target,form){
  let out=target;
  if(!out){const d=openDlg(t('acms.m.ai'),'<div id="aiDlgOut"></div>','wide');out=d.querySelector('#aiDlgOut')}
  out.innerHTML=`<div class="aBusy">${esc(t('acms.ai.working'))}</div>`;if(form)formErr(form,'');
  let r;
  try{r=await aPost('acms.ai',{op:op==='ask'?'ask':op,...payload},600000)}
  catch(e){out.innerHTML='';if(form)formErr(form,e.message);else show(e.message);return}
  const doc=payload.documentId?byId('documents',payload.documentId):null;
  const disclaimer=`<div class="aWarn small">${esc(t('acms.ai.reviewNote'))}</div>`;
  let html='';
  if(r.text!==undefined&&(op==='ask'||payload.useProvider||op==='draft')){
    html=`<textarea class="aText" rows="16" id="aiText">${esc(r.text)}</textarea><div class="actions">
      <button class="btn outline" type="button" onclick="navigator.clipboard&&navigator.clipboard.writeText($('aiText').value);show(t('acms.ai.copied'))">${esc(t('acms.ai.copy'))}</button>
      ${op==='draft'&&payload.clientId&&can('comms.edit')?`<button class="btn green" type="button" onclick="saveDraftComm(${q(payload.clientId)},${q(payload.caseId)})">${esc(t('acms.ui.saveAsDraft'))}</button>`:''}</div>`;
  }else if(op==='summarize'){
    html=`<h4>${esc(t('acms.ai.summary'))} ${conf(r.confidence)}</h4><ol class="aPoints">${r.points.map(p=>`<li>${esc(p.text)} <span class="small">(${esc(t('acms.ai.relevance',{n:Math.round(p.score*100)}))})</span></li>`).join('')}</ol>`;
  }else if(op==='extract'||op==='notes'){
    const sec=(k,list)=>list&&list.length?`<h4>${esc(t('acms.ai.k.'+k))}</h4><ul class="aFacts">${list.map(x=>`<li><b>${esc(x.date&&k==='dates'?fmtD(x.date)+' ('+x.value+')':x.value)}</b> ${conf(x.confidence)}${srcQ(x.source)}</li>`).join('')}</ul>`:'';
    html=op==='notes'?`<dl class="aFields"><dt>${esc(fl('status'))}</dt><dd>${esc(r.status||'-')}</dd><dt>${esc(fl('nextDate'))}</dt><dd>${esc(r.nextDate?fmtD(r.nextDate):'-')}</dd>
        <dt>${esc(fl('outcome'))}</dt><dd>${esc(r.outcome||'-')}</dd></dl>${r.directions.length?`<h4>${esc(t('acms.ai.k.directions'))}</h4><ul>${r.directions.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:''}`
      :['dates','caseNumbers','cnr','parties','courts','amounts'].map(k=>sec(k,r[k])).join('')+(r.nextDate?`<h4>${esc(fl('nextDate'))}</h4><p><b>${esc(fmtD(r.nextDate.date))}</b> ${conf(r.nextDate.confidence)}</p>${srcQ(r.nextDate.source)}`:'');
    if(r.tasks&&r.tasks.length){
      html+=`<h4>${esc(t('acms.ui.suggestedTasks'))}</h4><ul class="aFacts">${r.tasks.map(x=>`<li><b>${esc(x.task)}</b> · ${esc(fmtD(x.dueDate))} ${conf(x.confidence)}${srcQ(x.source)}</li>`).join('')}</ul>`;
      if(can('tasks'))html+=`<div class="actions"><button class="btn green" type="button" id="aiTasksBtn">${esc(t('acms.ai.reviewTasks'))}</button></div>`;
    }
    if(!html)html=`<div class="aEmpty">${esc(t('acms.ai.nothingFound'))}</div>`;
  }else if(op==='compare'){
    html=`<p>${esc(t('acms.ai.similarity',{n:r.similarity==null?'-':Math.round(r.similarity*100),added:r.added,removed:r.removed}))}</p>`+
      (r.changes.length?r.changes.map(c=>`<div class="aDiff">${c.old.map(x=>`<div class="del">− ${esc(x)}</div>`).join('')}${c.new.map(x=>`<div class="ins">+ ${esc(x)}</div>`).join('')}</div>`).join(''):`<div class="aEmpty">${esc(t('acms.ai.identical'))}</div>`);
  }else if(op==='search'){
    html=`<p class="small">${esc(t('acms.ai.searched',{n:r.searched}))}</p>`+(r.results.length?`<ul class="aFacts">${r.results.map(x=>`<li>${refLink('documents',x.documentId)}<blockquote class="aSrc">${highlight(x.passage,payload.query)}</blockquote></li>`).join('')}</ul>`
      :`<div class="aEmpty">${esc(t('acms.ai.nothingFound'))}</div>`);
  }
  out.innerHTML=disclaimer+html;
  const tb=out.querySelector('#aiTasksBtn');
  if(tb)tb.onclick=()=>{const d=openDlg(t('acms.ui.suggestedTasks'),'<div class="aSuggest"></div>','wide');
    showSuggestions(d,{suggestions:r.tasks,caseId:doc?doc.caseId:'',clientId:doc?doc.clientId:''})};
}
async function saveDraftComm(clientId,caseId){
  try{await aPost('acms.save',{entity:'communications',values:{clientId,caseId,channel:'Email',direction:'Outbound',type:'Case Update',summary:$('aiText').value,approval:'Draft',status:'Open'}});
    await reloadData();show(t('acms.ui.draftSaved'))}catch(e){show(e.message)}
}
