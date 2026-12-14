// Today Work Dashboard - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Completed / Closed / Cancelled tasks dialog
/* ---- completed tasks view ---- */
async function openCompletedTasks(){
  try{
    hideErr();
    const x=await post({action:'completedTasks'},90000);
    $('completedList').innerHTML=x.tasks&&x.tasks.length?x.tasks.map(c=>`<div class="card" data-id="${esc(c['Task ID'])}" style="border-left-color:var(--green)">
      <div class="title">${esc(c['Task / Outcome'])}</div>
      <div class="meta">
        <span class="status">${esc(c.Status||'')}</span>
        <span class="pill">${esc(c['Task ID'])}</span>
        ${c.Priority?`<span class="pill">${esc(t('card.priority',{priority:c.Priority}))}</span>`:''}
        ${c['Due Date']?`<span class="pill">${esc(t('card.due',{date:c['Due Date']}))}</span>`:''}
        <button class="metaCommentsLink" type="button" onclick="openCompletedComments(${q(c['Task ID'])})" title="${esc(t('card.comments'))}" data-i18n="card.comments">View comments</button>
      </div>
      ${c['Closure Evidence / Notes']?`<div class="next"><b>${esc(t('completed.notes'))}</b> ${esc(String(c['Closure Evidence / Notes']).substring(0,200))}</div>`:''}
      <div class="actions"></div>
    </div>`).join(''):
    `<div class="card">${esc(t('completed.none'))}</div>`;
    $('completedList').insertAdjacentHTML('beforeend',`<div class="small" id="completedNoMatch" hidden>${esc(t('completed.noMatch'))}</div>`);
    $('completedFilter').value='';filterCompleted();
    completedDlg.showModal();
  }catch(e){show(e.message)}
}
function filterCompleted(){
  const f=$('completedFilter').value.trim().toLowerCase(),cards=[...document.querySelectorAll('#completedList .card[data-id]')];
  let n=0;
  cards.forEach(c=>{const on=!f||c.textContent.toLowerCase().includes(f);c.hidden=!on;if(on)n++});
  $('completedNoMatch').hidden=!(cards.length&&!n);
  $('completedCount').textContent=cards.length?t('completed.count',{n,total:cards.length}):'';
}
