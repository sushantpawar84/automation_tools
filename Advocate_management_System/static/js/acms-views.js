// ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Views: Dashboard (Daily Advocate Briefing), Clients + Client 360, Cases + timeline, Hearings + outcome workflow, Calendar.
function itemList(items,empty,extra=x=>''){
  if(!items||!items.length)return `<div class="aEmpty">${esc(empty||t('acms.ui.none'))}</div>`;
  return `<ul class="aItems">${items.map(x=>`<li><a href="#" class="aLink" onclick="openRecord('${x.entity}',${q(x.id)});return false">${esc(x.label||x.id)}</a>
    <span class="small">${esc([x.date?fmtD(x.date)+(x.time?' '+x.time:''):'',x.court,x.clientName||'',x.type||'',x.reason?t('acms.reason.'+x.reason):''].filter(Boolean).join(' · '))}</span>${extra(x)}</li>`).join('')}</ul>`;
}
const panel=(title,body,cls='')=>`<section class="aPanel ${cls}"><h3>${esc(title)}</h3>${body}</section>`;
function quickActions(){
  const qa=[['clients','acms.qa.addClient',()=>"openForm('clients')"],['cases','acms.qa.createCase',()=>"openForm('cases')"],
    ['hearings','acms.qa.scheduleHearing',()=>"openForm('hearings')"],['documents','acms.qa.uploadDocument',()=>"openForm('documents')"],
    ['payments','acms.qa.recordPayment',()=>"openForm('payments')"]];
  return `<div class="aQuick">${qa.filter(([k])=>can(entityPerm(k,'edit'))).map(([k,l,fn])=>`<button class="btn green" type="button" id="qa_${k}" onclick="${fn()}">${esc(t(l))}</button>`).join('')}
    ${can('tasks')?`<button class="btn violet" type="button" id="qa_task" onclick="setModule('tasks');openNew()">${esc(t('acms.qa.createTask'))}</button>`:''}</div>`;
}

/* ---------------------------------------------------------------- Dashboard */
VIEWS.dashboard=main=>{
  const d=A.data.dashboard,k=d.kpis,f=d.finance;
  const kpi=(id,label,val,go)=>`<button type="button" class="aKpi" id="kpi_${id}" onclick="${go}"><b>${esc(val)}</b><span>${esc(t(label))}</span></button>`;
  main.innerHTML=`<div class="aKpis">${kpi('cases','acms.kpi.activeCases',k.activeCases,"setModule('cases','active')")}
    ${kpi('hearings','acms.kpi.todaysHearings',k.todaysHearings,"setModule('hearings','today')")}
    ${kpi('tasks','acms.kpi.pendingTasks',k.pendingTasks,"setModule('tasks')")}
    ${kpi('fees','acms.kpi.outstandingFees',can('billing.view')?money(k.outstandingFees):'-',"setModule('fees','outstanding')")}</div>
    ${quickActions()}
    ${A.data.taskError?`<div class="toast" style="display:block">${esc(t('acms.ui.tasksUnavailable',{detail:A.data.taskError}))}</div>`:''}
    <h3 class="aSection">${esc(t('acms.ui.briefing'))} <span class="small">${esc(fmtD(today()))}</span>
      <button class="btn outline" type="button" onclick="emailBriefing()">${esc(t('acms.ui.emailBriefing'))}</button></h3>
    <div class="aGrid3" id="briefing">
      ${panel(t('acms.ui.hearingsToday'),itemList(d.hearingsToday,t('acms.ui.noHearingsToday'),x=>x.status!=='Scheduled'?' '+pill(x.status):can('cases.edit')?
          ` <button class="btn grey aMini" type="button" onclick="openOutcome(${q(x.id)})">${esc(t('acms.ui.recordOutcome'))}</button>`:''))}
      ${panel(t('acms.ui.hearingsTomorrow'),itemList(d.hearingsTomorrow))}
      ${panel(t('acms.ui.meetingsToday'),itemList(d.meetingsToday))}
      ${panel(t('acms.ui.deadlines'),itemList(d.deadlines,'',x=>x.date&&x.date<today()?` <span class="aPill bad">${esc(t('acms.ui.overdue'))}</span>`:''))}
      ${panel(t('acms.ui.pendingResponses'),itemList(d.pendingResponses))}
      ${panel(t('acms.ui.documentsAwaiting'),itemList(d.documentsAwaiting))}
    </div>
    <h3 class="aSection">${esc(t('acms.ui.caseMonitoring'))}</h3>
    <div class="aGrid3">${panel(t('acms.ui.attention'),itemList(d.attention,t('acms.ui.allGood')),'warnPanel')}
      ${panel(t('acms.ui.recentCases'),itemList(d.recentCases,'',x=>' '+pill(x.status)))}
      ${panel(t('acms.ui.recentOrders'),itemList(d.recentOrders))}</div>
    ${can('billing.view')?`<h3 class="aSection">${esc(t('acms.ui.financialOverview'))}</h3><div class="aKpis small3">
      <div class="aKpi static"><b>${esc(money(f.outstanding))}</b><span>${esc(t('acms.ui.outstanding'))}</span></div>
      <div class="aKpi static"><b>${esc(money(f.monthReceipts))}</b><span>${esc(t('acms.ui.monthReceipts'))}</span></div>
      <div class="aKpi static"><b>${esc(f.overdueCount)} · ${esc(money(f.overdueAmount))}</b><span>${esc(t('acms.ui.overdueInvoices'))}</span></div></div>
      ${itemList(f.overdue,t('acms.ui.noOverdue'),x=>` <b>${esc(money(x.balance))}</b>`)}`:''}`;
};
function briefingText(){
  const d=A.data.dashboard,L=(title,items)=>items&&items.length?[title+':',...items.map(x=>`- ${x.label}${x.date?' ('+fmtD(x.date)+(x.time?' '+x.time:'')+')':''}${x.court?' - '+x.court:''}`),'']:[];
  return [t('acms.ui.briefing')+' - '+fmtD(today()),'',...L(t('acms.ui.hearingsToday'),d.hearingsToday),...L(t('acms.ui.hearingsTomorrow'),d.hearingsTomorrow),
    ...L(t('acms.ui.meetingsToday'),d.meetingsToday),...L(t('acms.ui.deadlines'),d.deadlines),...L(t('acms.ui.pendingResponses'),d.pendingResponses),
    ...L(t('acms.ui.attention'),d.attention)].join('\n');
}
function emailBriefing(){location.href='mailto:?subject='+encodeURIComponent(t('acms.ui.briefing')+' - '+today())+'&body='+encodeURIComponent(briefingText())}

/* ---------------------------------------------------------------- Clients + Client 360 */
VIEWS.clients=(main,tab)=>{
  if(tab==='c360'){
    const sel=A.c360||'';
    main.innerHTML=`<label class="aPick"><span>${esc(t('acms.ui.chooseClient'))}</span><select id="c360Pick" onchange="A.c360=this.value;renderModule()">
      <option value="">${esc(t('common.select'))}</option>${live('clients').map(c=>`<option value="${esc(c.clientId)}" ${c.clientId===sel?'selected':''}>${esc(c.clientId+' · '+c.name)}</option>`).join('')}</select></label>
      <div id="c360Body">${sel&&byId('clients',sel)?client360Html(byId('clients',sel)):''}</div>`;
    return;
  }
  main.innerHTML=listHtml('clientList','clients',rows('clients'),[],{filters:['clientType','engagement','advocate','conflictCheck']});
  wireList('clientList','clients',()=>rows('clients'),['clientId','name','clientType','phone','email','city','advocate','engagement','conflictCheck',
    {key:'_cases',label:t('acms.m.cases'),render:r=>esc(live('cases').filter(c=>c.clientId===r.clientId).length)}]);
};
function client360Html(c){
  const id=c.clientId,cs=live('cases').filter(x=>x.clientId===id),ids=new Set(cs.map(x=>x.caseId)),T=today();
  const hs=live('hearings').filter(h=>ids.has(h.caseId)&&h.date>=T&&h.status==='Scheduled').sort((a,b)=>a.date.localeCompare(b.date));
  const docs=live('documents').filter(d=>d.clientId===id||ids.has(d.caseId));
  const pendDocs=docs.filter(d=>['Awaiting Submission','Requested from Client'].includes(d.status));
  const inv=live('invoices').filter(i=>i.clientId===id),pays=live('payments').filter(p=>p.clientId===id);
  const due=inv.reduce((s,i)=>s+Number(i.balance||0),0);
  const comms=live('communications').filter(x=>x.clientId===id).sort((a,b)=>String(b.dateTime).localeCompare(a.dateTime));
  const follow=comms.filter(x=>x.status!=='Resolved'&&x.nextAction);
  const tasks=(A.data.tasks||[]).filter(x=>x['Client ID']===id||ids.has(x['Case ID']));
  const tl=live('timeline').filter(x=>ids.has(x.caseId)).sort((a,b)=>String(b.date+b.createdOn).localeCompare(a.date+a.createdOn)).slice(0,12);
  const btn=(k,label,preset)=>can(entityPerm(k,'edit'))?`<button class="btn green" type="button" onclick='openForm("${k}",null,${esc(JSON.stringify(preset))})'>${esc(t(label))}</button>`:'';
  return `<div class="c360" data-client="${esc(id)}">
   <div class="aHero"><div><h3>${esc(c.name)} ${pill(c.engagement)}</h3><div class="small">${esc([id,c.clientType,c.phone,c.email,c.city].filter(Boolean).join(' · '))}</div></div>
   <div class="aKpis small4">
     <div class="aKpi static"><b>${cs.filter(x=>x.status!=='Closed').length} / ${cs.filter(x=>x.status==='Closed').length}</b><span>${esc(t('acms.ui.activeClosed'))}</span></div>
     <div class="aKpi static"><b>${hs.length}</b><span>${esc(t('acms.ui.upcomingHearings'))}</span></div>
     <div class="aKpi static"><b>${pendDocs.length}</b><span>${esc(t('acms.ui.pendingDocuments'))}</span></div>
     <div class="aKpi static"><b>${can('billing.view')?esc(money(due)):'-'}</b><span>${esc(t('acms.ui.outstanding'))}</span></div></div></div>
   <div class="actions">${can('clients.edit')?`<button class="btn blue" type="button" onclick="openForm('clients',${q(id)})">${esc(t('acms.ui.edit'))}</button>`:''}
     ${btn('cases','acms.qa.createCase',{clientId:id})}${btn('communications','acms.ui.addCommunication',{clientId:id})}
     ${btn('documents','acms.qa.uploadDocument',{clientId:id})}${btn('invoices','acms.ui.createInvoice',{clientId:id})}${btn('events','acms.ui.addMeeting',{clientId:id,type:'Client Meeting'})}</div>
   <div class="aGrid2">
    ${panel(t('acms.m.cases'),tableHtml('cases',cs,['caseId','title','category','court','stage','status','nextHearing']))}
    ${panel(t('acms.ui.upcomingHearings'),tableHtml('hearings',hs,['date','time','caseId','court','purpose']))}
    ${panel(t('acms.m.documents'),tableHtml('documents',docs,['title','category','status','documentDate']))}
    ${can('billing.view')?panel(t('acms.m.fees'),tableHtml('invoices',inv,['invoiceNo','invoiceDate','dueDate','total',{key:'balance',label:t('acms.ui.balance'),render:r=>esc(money(r.balance))},'status'])+
      tableHtml('payments',pays,['receiptNo','date','amount','method'])):''}
    ${panel(t('acms.ui.followUps'),tableHtml('communications',follow,['nextAction','nextActionDate','owner','status'],{empty:t('acms.ui.noFollowUps')})+
      (tasks.length?`<ul class="aItems">${tasks.map(x=>`<li><a href="#" class="aLink" onclick="openRecord('tasks',${q(x['Task ID'])});return false">${esc(x['Task / Outcome'])}</a> <span class="small">${esc([x.Status,x['Due Date']&&fmtD(x['Due Date'])].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul>`:''))}
    ${panel(t('acms.ui.recentActivity'),tl.length?`<ul class="aTimeline">${tl.map(x=>`<li><b>${esc(fmtD(x.date))}</b> ${esc(x.action)} <span class="small">${esc(x.caseId)} · ${esc(x.user||'')}</span></li>`).join('')}</ul>`:`<div class="aEmpty">${esc(t('acms.ui.none'))}</div>`)}
    ${panel(t('acms.m.communications'),tableHtml('communications',comms.slice(0,10),['dateTime','channel','type','summary','status']))}
   </div>${panel(t('acms.ui.profile'),fieldsHtml('clients',c))}</div>`;
}
RECORD_VIEWS.clients=c=>openDlg(t('acms.ui.client360',{name:c.name}),client360Html(c),'xwide');

/* ---------------------------------------------------------------- Cases */
VIEWS.cases=(main,tab)=>{
  if(tab==='timeline'){
    const sel=A.caseTl||'';
    main.innerHTML=`<label class="aPick"><span>${esc(t('acms.ui.chooseCase'))}</span><select onchange="A.caseTl=this.value;renderModule()"><option value="">${esc(t('common.select'))}</option>
      ${live('cases').map(c=>`<option value="${esc(c.caseId)}" ${c.caseId===sel?'selected':''}>${esc(c.caseId+' · '+c.title)}</option>`).join('')}</select></label>
      <div>${sel&&byId('cases',sel)?timelineHtml(sel):''}</div>`;
    return;
  }
  const get=()=>rows('cases').filter(c=>tab==='active'?c.status!=='Closed':tab==='closed'?c.status==='Closed':true);
  main.innerHTML=listHtml('caseList','cases',get(),[],{filters:['category','court','advocate','stage','status','priority']});
  wireList('caseList','cases',get,['caseId','title',{key:'clientName',label:fl('clientId'),render:r=>esc(r.clientName||r.clientId)},'category','court','caseNumber','advocate','stage','status',
    {key:'nextHearing',label:fl('nextHearing'),render:r=>r.nextHearing?esc(fmtD(r.nextHearing)):(r.status!=='Closed'?`<span class="aPill warn">${esc(t('acms.ui.noDate'))}</span>`:'')}]);
};
function timelineHtml(caseId){
  const items=live('timeline').filter(x=>x.caseId===caseId).sort((a,b)=>String(b.date+' '+b.createdOn).localeCompare(a.date+' '+a.createdOn));
  return `<div class="actions">${can('cases.edit')?`<button class="btn green" type="button" onclick='openForm("timeline",null,${esc(JSON.stringify({caseId,date:today()}))})'>${esc(t('acms.ui.addTimelineEntry'))}</button>`:''}</div>
    ${items.length?`<ul class="aTimeline">${items.map(x=>`<li><b>${esc(fmtD(x.date))}</b> ${esc(x.action)}${x.documentId?' · '+refLink('documents',x.documentId):''}
      <span class="small">${esc(x.user||x.createdBy||'')}</span>${x.notes?`<div class="aLong small">${esc(x.notes)}</div>`:''}</li>`).join('')}</ul>`:`<div class="aEmpty">${esc(t('acms.ui.none'))}</div>`}`;
}
function caseHtml(c){
  const id=c.caseId,hs=live('hearings').filter(h=>h.caseId===id).sort((a,b)=>b.date.localeCompare(a.date));
  const tasks=(A.data.tasks||[]).filter(x=>x['Case ID']===id);
  const b=(k,label,preset)=>can(entityPerm(k,'edit'))?`<button class="btn green" type="button" onclick='openForm("${k}",null,${esc(JSON.stringify(preset))})'>${esc(t(label))}</button>`:'';
  return `<div class="caseView" data-case="${esc(id)}"><div class="aHero"><div><h3>${esc(c.title)} ${pill(c.status)} <span class="aPill info">${esc(c.stage||'')}</span></h3>
    <div class="small">${esc([id,c.caseNumber,c.court,c.location,c.clientName].filter(Boolean).join(' · '))}</div></div>
    <div class="aKpis small3"><div class="aKpi static"><b>${esc(c.nextHearing?fmtD(c.nextHearing):'-')}</b><span>${esc(fl('nextHearing'))}</span></div>
    <div class="aKpi static"><b>${hs.length}</b><span>${esc(t('acms.m.hearings'))}</span></div>
    <div class="aKpi static"><b>${tasks.filter(x=>!['completed','closed','cancelled'].includes(String(x.Status).toLowerCase())).length}</b><span>${esc(t('acms.kpi.pendingTasks'))}</span></div></div></div>
   ${recordActions('cases',c)}
   <div class="actions">${b('hearings','acms.qa.scheduleHearing',{caseId:id,court:c.court})}${b('documents','acms.qa.uploadDocument',{caseId:id,clientId:c.clientId})}
    ${b('invoices','acms.ui.createInvoice',{caseId:id,clientId:c.clientId,billingModel:c.billingModel})}${b('expenses','acms.ui.addExpense',{caseId:id,clientId:c.clientId,date:today()})}
    ${b('communications','acms.ui.addCommunication',{caseId:id,clientId:c.clientId})}${b('events','acms.ui.addDeadline',{caseId:id,clientId:c.clientId,type:'Filing Deadline'})}
    ${can('ai')?`<button class="btn violet" type="button" onclick="draftClientUpdate(${q(id)})">${esc(t('acms.ui.clientUpdate'))}</button>`:''}
    ${c.cnr?`<button class="btn outline" type="button" onclick="openECourts(${q(c.cnr)})">${esc(t('acms.ui.eCourts'))}</button>`:''}</div>
   <div class="aGrid2">${panel(t('acms.tab.timeline'),timelineHtml(id))}
    ${panel(t('acms.m.hearings'),tableHtml('hearings',hs,['date','time','purpose','status','outcome','nextDate']))}
    ${panel(t('acms.m.documents'),tableHtml('documents',live('documents').filter(d=>d.caseId===id),['title','category','version','status','documentDate']))}
    ${can('billing.view')?panel(t('acms.m.fees'),tableHtml('invoices',live('invoices').filter(i=>i.caseId===id),['invoiceNo','invoiceDate','total',{key:'balance',label:t('acms.ui.balance'),render:r=>esc(money(r.balance))},'status'])+
      tableHtml('expenses',live('expenses').filter(e=>e.caseId===id),['date','category','amount','billable'])+
      (c.agreedFee?`<div class="small">${esc(fl('agreedFee'))}: <b>${esc(money(c.agreedFee))}</b> · ${esc(c.billingModel||'')}</div>`:'')):''}
    ${panel(t('acms.m.tasks'),tasks.length?`<ul class="aItems">${tasks.map(x=>`<li><a href="#" class="aLink" onclick="openRecord('tasks',${q(x['Task ID'])});return false">${esc(x['Task / Outcome'])}</a> <span class="small">${esc([x.Status,x.Owner,x['Due Date']&&fmtD(x['Due Date'])].filter(Boolean).join(' · '))}</span></li>`).join('')}</ul>`:`<div class="aEmpty">${esc(t('acms.ui.none'))}</div>`)}
    ${panel(t('acms.m.communications'),tableHtml('communications',live('communications').filter(x=>x.caseId===id),['dateTime','channel','type','summary','approval','status']))}
   </div>${panel(t('acms.ui.details'),fieldsHtml('cases',c))}
   ${can('admin')?`<div class="actions"><button class="btn outline" type="button" onclick="showAudit('Cases',${q(id)})">${esc(t('acms.ui.auditTrail'))}</button></div>`:''}</div>`;
}
RECORD_VIEWS.cases=c=>openDlg(`${t('acms.e.cases')} ${c.caseId}`,caseHtml(c),'xwide');
function openECourts(cnr){
  if(navigator.clipboard)navigator.clipboard.writeText(cnr).catch(()=>{});
  window.open('https://services.ecourts.gov.in/ecourtindia_v6/','_blank','noopener');
  show(t('acms.ui.eCourtsHint',{cnr}));
}
async function draftClientUpdate(caseId){
  const c=byId('cases',caseId);
  try{
    const r=await aPost('acms.ai',{op:'draft',kind:'clientUpdate',caseId,clientId:c.clientId});
    const d=openDlg(t('acms.ui.clientUpdate'),`<div class="aWarn">${esc(t('acms.ai.reviewNote'))}</div>
      <form class="aForm" novalidate>${FORM_ERR}<textarea name="text" rows="12">${esc(r.text)}</textarea>
      <div class="actions"><button class="btn green" type="submit">${esc(t('acms.ui.saveAsDraft'))}</button></div></form>`,'wide');
    const form=d.querySelector('form');
    form.onsubmit=async e=>{e.preventDefault();
      const ok=await submitForm(form,false,()=>aPost('acms.save',{entity:'communications',values:{clientId:c.clientId,caseId,channel:'Email',direction:'Outbound',
        type:'Case Update',summary:form.elements.text.value,approval:'Draft',status:'Open'}}));
      if(ok){d.close();await reloadData();show(t('acms.ui.draftSaved'))}};
  }catch(e){show(e.message)}
}

/* ---------------------------------------------------------------- Hearings */
VIEWS.hearings=(main,tab)=>{
  const T=today();
  if(tab==='causeList')return causeList(main);
  const get=()=>rows('hearings').filter(h=>tab==='today'?h.date===T:tab==='upcoming'?h.date>T&&h.status==='Scheduled':
    h.date<T||(h.status!=='Scheduled'&&h.date!==T)).sort((a,b)=>tab==='history'?b.date.localeCompare(a.date):(a.date+(a.time||'')).localeCompare(b.date+(b.time||'')));
  const overdue=live('hearings').filter(h=>h.status==='Scheduled'&&h.date<T);
  main.innerHTML=(overdue.length&&tab!=='upcoming'?`<div class="aWarn">${esc(t('acms.ui.outcomePendingCount',{n:overdue.length}))}</div>`:'')+
    listHtml('hearingList','hearings',get(),[],{filters:['court','advocate','status'],preset:{date:T}});
  wireList('hearingList','hearings',get,['date','time',{key:'caseTitle',label:fl('caseId'),render:r=>esc(r.caseTitle||r.caseId)},
    {key:'clientName',label:t('acms.e.clients'),render:r=>esc(r.clientName||'')},'court','courtroom',
    {key:'itemNo',label:fl('itemNo'),render:r=>r.itemNo?esc(r.itemNo)+(r.listingVerified==='Yes'?'':` <span class="small">(${esc(t('acms.ui.unverified'))})</span>`):''},
    'purpose','advocate','status','nextDate',
    {key:'_act',label:'',render:r=>r.status==='Scheduled'&&r.date<=T&&can('cases.edit')?`<button class="btn grey aMini" type="button" onclick="event.stopPropagation();openOutcome(${q(r.hearingId)})">${esc(t('acms.ui.recordOutcome'))}</button>`:''}],{preset:{date:T}});
};
RECORD_EXTRAS.hearings=h=>can('cases.edit')?`<button class="btn violet" type="button" onclick="openOutcome(${q(h.hearingId)})">${esc(t('acms.ui.recordOutcome'))}</button>`:'';
function causeList(main){
  const day=A.causeDay||today(),adv=A.causeAdv||'';
  const list=live('hearings').filter(h=>h.date===day&&h.status!=='Cancelled'&&(!adv||h.advocate===adv));
  const courts=[...new Set(list.map(h=>h.court||'-'))].sort();
  const advs=[...new Set(live('hearings').map(h=>h.advocate).filter(Boolean))].sort();
  main.innerHTML=`<div class="aListBar noPrint"><label><span>${esc(fl('date'))}</span><input type="date" value="${esc(day)}" onchange="A.causeDay=this.value;renderModule()"></label>
    <label><span>${esc(fl('advocate'))}</span><select onchange="A.causeAdv=this.value;renderModule()"><option value="">${esc(t('acms.ui.all'))}</option>${advs.map(a=>`<option ${a===adv?'selected':''}>${esc(a)}</option>`).join('')}</select></label>
    <button class="btn blue" type="button" onclick="window.print()">${esc(t('acms.ui.print'))}</button></div>
    <div class="printArea" id="causeList"><h3>${esc(t('acms.tab.causeList'))} - ${esc(fmtD(day))}</h3>
    ${courts.length?courts.map(ct=>`<h4>${esc(ct)}</h4><table class="aTable"><thead><tr><th>${esc(fl('itemNo'))}</th><th>${esc(fl('courtroom'))}</th><th>${esc(fl('time'))}</th>
      <th>${esc(fl('caseNumber'))}</th><th>${esc(t('acms.ui.parties'))}</th><th>${esc(fl('purpose'))}</th><th>${esc(fl('advocate'))}</th></tr></thead><tbody>${
      list.filter(h=>(h.court||'-')===ct).sort((a,b)=>(Number(a.itemNo)||999)-(Number(b.itemNo)||999)).map(h=>{const c=byId('cases',h.caseId)||{};
        return `<tr onclick="openRecord('hearings',${q(h.hearingId)})"><td>${h.listingVerified==='Yes'?esc(h.itemNo||''):`<span class="small">${esc(t('acms.ui.unverified'))}</span>`}</td>
        <td>${esc(h.courtroom||'')}</td><td>${h.listingVerified==='Yes'?esc(h.time||''):''}</td><td>${esc(c.caseNumber||c.caseId||'')}</td>
        <td>${esc([c.clientName||h.clientName,c.oppositeParty].filter(Boolean).join(' v. '))}</td><td>${esc(h.purpose||'')}</td><td>${esc(h.advocate||'')}</td></tr>`}).join('')}</tbody></table>`).join('')
      :`<div class="aEmpty">${esc(t('acms.ui.noHearingsDay'))}</div>`}
    <p class="small">${esc(t('acms.ui.causeListNote'))}</p></div>`;
}
function openOutcome(hid){
  const h=byId('hearings',hid);if(!h)return;
  const statuses=(A.data.lists.hearingStatus||[]).filter(s=>s!=='Scheduled');
  const html=`<div class="small">${esc(recLabel('hearings',h))}</div><form class="grid aForm" novalidate>${FORM_ERR}
    <label class="required"><span>${esc(fl('status'))}</span><select name="status" required><option value="">${esc(t('common.select'))}</option>${statuses.map(s=>`<option>${esc(s)}</option>`).join('')}</select></label>
    <label><span>${esc(fl('nextDate'))}</span><input type="date" name="nextDate" min="${esc(addDays(h.date,1))}"></label>
    <label class="full"><span>${esc(fl('outcome'))}</span><textarea name="outcome" rows="3" maxlength="5000"></textarea></label>
    <label class="full"><span>${esc(fl('orderSheet'))}</span><textarea name="orderSheet" rows="3" maxlength="5000"></textarea></label>
    <label class="full"><span>${esc(fl('notes'))}</span><textarea name="notes" rows="2" maxlength="5000"></textarea></label>
    <label class="full"><span>${esc(t('acms.ui.nextPurpose'))}</span><input name="nextPurpose" maxlength="300"></label>
    <div class="full actions">${can('ai')?`<button class="btn violet" type="button" data-structure>${esc(t('acms.ui.structureNotes'))}</button>`:''}
      <button class="btn green" type="submit">${esc(t('acms.ui.saveOutcome'))}</button></div></form><div class="aSuggest"></div>`;
  const d=openDlg(t('acms.ui.recordOutcome'),html,'wide'),form=d.querySelector('form');
  const st=form.querySelector('[data-structure]');
  if(st)st.onclick=async()=>{
    const text=['outcome','orderSheet','notes'].map(n=>form.elements[n].value).join('\n');
    try{const r=await aPost('acms.ai',{op:'notes',text,base:h.date});
      if(r.status&&!form.elements.status.value)form.elements.status.value=r.status;
      if(r.nextDate&&!form.elements.nextDate.value)form.elements.nextDate.value=r.nextDate;
      if(r.outcome&&!form.elements.outcome.value)form.elements.outcome.value=r.outcome;
      formErr(form,'');show(t('acms.ai.reviewNote'))}catch(e){formErr(form,e.message)}};
  form.onsubmit=async e=>{e.preventDefault();let res;
    const ok=await submitForm(form,false,async()=>{res=await aPost('acms.outcome',{hearingId:hid,...Object.fromEntries(new FormData(form))})});
    if(!ok)return;
    await reloadData();
    form.remove();
    showSuggestions(d,res);
  };
}
function showSuggestions(d,res){
  const box=d.querySelector('.aSuggest'),list=res.suggestions||[];
  const head=`<div class="aOk">${esc(res.nextHearingId?t('acms.ui.outcomeSavedNext',{id:res.nextHearingId}):t('acms.ui.outcomeSaved'))}</div>`;
  if(!list.length||!can('tasks')){box.innerHTML=head;return}
  box.innerHTML=head+`<h4>${esc(t('acms.ui.suggestedTasks'))}</h4><div class="aWarn">${esc(t('acms.ai.reviewNote'))}</div>
    <form class="aForm" novalidate>${FORM_ERR}<table class="aTable"><thead><tr><th></th><th>${esc(t('field.Task'))}</th><th>${esc(t('field.Due Date'))}</th><th>${esc(t('acms.ai.source'))}</th></tr></thead><tbody>
    ${list.map((s,i)=>`<tr><td><input type="checkbox" name="pick" value="${i}" checked></td><td><input name="task${i}" value="${esc(s.task)}" maxlength="500"></td>
      <td><input type="date" name="due${i}" value="${esc(s.dueDate)}"></td><td class="small">${esc(s.source)} <span class="aPill">${esc(t('acms.ai.confidence',{n:Math.round(s.confidence*100)}))}</span></td></tr>`).join('')}</tbody></table>
    <div class="actions"><button class="btn green" type="submit">${esc(t('acms.ui.createSelectedTasks'))}</button></div></form>`;
  const form=box.querySelector('form');
  form.onsubmit=async e=>{e.preventDefault();
    const picks=[...form.querySelectorAll('[name=pick]:checked')].map(x=>+x.value);
    const fd=new FormData(form);
    const items=picks.map(i=>({task:fd.get('task'+i),dueDate:fd.get('due'+i),priority:list[i].priority,caseId:res.caseId,clientId:res.clientId,
      category:(data&&data.lists&&data.lists.categories||[]).includes('Follow-up')?'Follow-up':(data&&data.lists&&data.lists.categories||[''])[0]||'',
      source:(data&&data.lists&&data.lists.sources||[]).includes('Other')?'Other':(data&&data.lists&&data.lists.sources||[''])[0]||''}));
    if(!items.length){d.close();return}
    const ok=await submitForm(form,false,()=>aPost('acms.createTasks',{items}));
    if(ok){d.close();await reloadData();if(typeof load==='function')load();show(t('acms.ui.tasksCreated',{n:items.length}))}};
}

/* ---------------------------------------------------------------- Calendar */
VIEWS.calendar=async(main,tab)=>{
  if(tab==='events'){
    main.innerHTML=listHtml('eventList','events',rows('events'),[],{filters:['type','owner','status'],preset:{date:today()}});
    wireList('eventList','events',()=>rows('events').slice().sort((a,b)=>b.date.localeCompare(a.date)),['date','time','title','type',
      {key:'clientName',label:t('acms.e.clients'),render:r=>esc(r.clientName||'')},{key:'caseTitle',label:t('acms.e.cases'),render:r=>esc(r.caseTitle||'')},'owner','status'],{preset:{date:today()}});
    return;
  }
  const m=A.calMonth||today().slice(0,7),first=new Date(m+'-01T00:00:00');
  const start=new Date(first);start.setDate(1-((first.getDay()+6)%7));
  const days=[...Array(42)].map((_,i)=>{const d=new Date(start);d.setDate(start.getDate()+i);return d.toISOString().slice(0,10)});
  const shift=n=>{const d=new Date(first);d.setMonth(d.getMonth()+n);return d.toISOString().slice(0,7)};
  main.innerHTML=`<div class="aListBar"><button class="btn grey" type="button" onclick="A.calMonth='${shift(-1)}';renderModule()">&lt;</button>
    <b class="calTitle">${esc(first.toLocaleDateString(locale(),{month:'long',year:'numeric'}))}</b>
    <button class="btn grey" type="button" onclick="A.calMonth='${shift(1)}';renderModule()">&gt;</button>
    <button class="btn outline" type="button" onclick="A.calMonth='';renderModule()">${esc(t('side.today'))}</button>
    ${can('cases.edit')?`<button class="btn green" type="button" onclick='openForm("events",null,{date:"${today()}"})'>${esc(t('acms.ui.add',{what:t('acms.e.events')}))}</button>`:''}
    <a class="btn outline" href="/api/acms/calendar.ics" download>${esc(t('acms.ui.exportIcs'))}</a>
    <span class="calLegend">${['hearing','meeting','deadline','task','fee','followup','expiry'].map(k=>`<span class="calItem k_${k}">${esc(t('acms.kind.'+k))}</span>`).join('')}</span></div>
    <div class="calGrid" id="calGrid">${[...Array(7)].map((_,i)=>`<div class="calHead">${esc(new Date(2024,0,1+i).toLocaleDateString(locale(),{weekday:'short'}))}</div>`).join('')}
    ${days.map(d=>`<div class="calDay ${d.slice(0,7)!==m?'other':''} ${d===today()?'today':''}" data-day="${d}"><span class="calNum">${+d.slice(8)}</span></div>`).join('')}</div>`;
  try{
    const grid=main.querySelector('#calGrid');
    const r=await aPost('acms.calendar',{from:days[0],to:days[41]});
    if(!grid.isConnected)return;  // a newer render replaced this one
    for(const it of r.items){
      const cell=grid.querySelector(`.calDay[data-day="${it.date}"]`);if(!cell)continue;
      const el=document.createElement('a');el.href='#';el.className='calItem k_'+it.kind;
      el.textContent=(it.time?it.time+' ':'')+it.label;el.title=[it.label,it.clientName,it.caseTitle,it.court].filter(Boolean).join(' · ');
      el.onclick=e=>{e.preventDefault();openRecord(it.entity,it.id)};cell.appendChild(el);
    }
  }catch(e){aErr(e.message)}
};
