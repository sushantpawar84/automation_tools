// Today Work Dashboard - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Reports: status/priority charts, owner workload, due-date analysis
/* ---- reports ---- */
let reportTasks=[];
const STATUS_COLORS={'not started':'#95a5a6','ready':'#5dade2','in progress':'#e88b19','waiting':'#c0392b','blocked':'#8e251c',
  'ready for validation':'#6d5bd0','completed':'#16835b','closed':'#17365d','cancelled':'#7f8c8d'};
const EXTRA_COLORS=['#2f75b5','#f39c12','#1abc9c','#d35400','#8e44ad','#34495e'];
const UNASSIGNED='\u0000unassigned';  // internal key for tasks without an owner (shown translated)
const isClosed=x=>done.includes(String(x.Status||'').trim().toLowerCase());
const ownerOf=x=>String(x.Owner||'').trim()||UNASSIGNED;
const ownerName=o=>o===UNASSIGNED?t('reports.unassigned'):o;
async function openReports(){
  if(!data||!data.today)return show(t('task.loadFirst'));
  busy(t('reports.loading'));
  try{
    hideErr();
    const x=await post({action:'completedTasks'},90000);
    const byId=new Map();
    for(const y of [...(data.allTasks||[]),...(x.tasks||[])])byId.set(String(y['Task ID']),y);
    reportTasks=[...byId.values()];
    reportsDlg.showModal();
    setTimeout(renderReports,100);
  }catch(e){show(e.message)}finally{busy('')}
}
function renderReports(){
  const statuses={},priorities={},owners={};
  const dueStats={overdue:0,thisWeek:0,thisMonth:0,later:0,noDue:0,closed:0};
  const now=new Date(data.todayDate+'T00:00:00'),day=24*60*60*1000;
  reportTasks.forEach(x=>{
    const st=String(x.Status||'').trim()||t('common.notStarted');
    statuses[st]=(statuses[st]||0)+1;
    const pr=String(x.Priority||'')||t('common.notSet');
    priorities[pr]=(priorities[pr]||0)+1;
    const own=ownerOf(x);
    const o=owners[own]||(owners[own]={open:0,closed:0});
    if(isClosed(x)){o.closed++;dueStats.closed++;return}
    o.open++;
    if(!x['Due Date']){dueStats.noDue++;return}
    const due=new Date(x['Due Date']+'T00:00:00');
    if(due<now)dueStats.overdue++;
    else if(due<=new Date(now.getTime()+7*day))dueStats.thisWeek++;
    else if(due<=new Date(now.getTime()+30*day))dueStats.thisMonth++;
    else dueStats.later++;
  });
  renderStatusChart(statuses);
  renderPriorityChart(priorities);
  updateReportTheme();
  renderOwnerStats(owners);
  renderDueDateStats(dueStats);
}
function renderStatusChart(statuses){
  const canvas=$('statusChart');canvas.dataset.labels=JSON.stringify(statuses);
  if(typeof Chart==='undefined')return;  // charts need Chart.js from the internet; the other reports still work
  const ctx=canvas.getContext('2d'),labels=Object.keys(statuses),values=Object.values(statuses);
  let extra=0;
  const colors=labels.map(l=>STATUS_COLORS[l.toLowerCase()]||EXTRA_COLORS[extra++%EXTRA_COLORS.length]);
  if(canvas.chart)canvas.chart.destroy();
  canvas.chart=new Chart(ctx,{type:'doughnut',data:{labels,datasets:[{data:values,backgroundColor:colors}]},options:{responsive:true,maintainAspectRatio:false}});
}
function renderPriorityChart(priorities){
  const canvas=$('priorityChart');canvas.dataset.labels=JSON.stringify(priorities);
  if(typeof Chart==='undefined')return;
  const ctx=canvas.getContext('2d'),labels=Object.keys(priorities),values=Object.values(priorities);
  const priorityColors={'Urgent':'#c0392b','Critical':'#e88b19','High':'#f39c12','Medium':'#2f75b5','Low':'#95a5a6'};
  const colors=labels.map(l=>priorityColors[l]||'#2f75b5');
  if(canvas.chart)canvas.chart.destroy();
  canvas.chart=new Chart(ctx,{type:'bar',data:{labels,datasets:[{label:t('reports.tasks'),data:values,backgroundColor:colors}]},options:{responsive:true,maintainAspectRatio:false,indexAxis:'y'}});
}
function renderOwnerStats(owners){
  const rows=Object.entries(owners).sort((a,b)=>(b[1].open+b[1].closed)-(a[1].open+a[1].closed));
  $('ownerStats').innerHTML=rows.length?rows.map(([owner,c])=>
    `<button type="button" class="ownerRow" data-owner="${esc(owner)}" title="${esc(t('reports.showOwner',{owner:ownerName(owner)}))}" onclick="openOwnerTasks(${q(owner)})">
      <b>${esc(ownerName(owner))}</b><span>${esc(t('reports.nTasks',{n:c.open+c.closed}))} · <span class="ownOpen">${esc(t('reports.nOpen',{n:c.open}))}</span> · <span class="ownClosed">${esc(t('reports.nClosed',{n:c.closed}))}</span></span></button>`
  ).join(''):`<div class="small">${esc(t('reports.noTasks'))}</div>`;
}
function openOwnerTasks(owner){
  const list=reportTasks.filter(x=>ownerOf(x)===owner)
    .sort((a,b)=>isClosed(a)-isClosed(b)||String(a['Due Date']||'9999').localeCompare(String(b['Due Date']||'9999')));
  const today=data.todayDate;
  $('ownerTitle').textContent=t('reports.ownerDialogTitle',{owner:ownerName(owner),n:list.length});
  const th=['Task ID','Task','Start Date','Due Date','Status'].map(f=>`<th>${esc(tf(f))}</th>`).join('');
  $('ownerList').innerHTML=list.length?`<table class="ownerTable"><thead><tr>${th}</tr></thead><tbody>`+
    list.map(x=>{
      const closed=isClosed(x),overdue=!closed&&x['Due Date']&&x['Due Date']<today;
      return `<tr class="${closed?'closedRow':''}" data-id="${esc(x['Task ID'])}"><td>${esc(x['Task ID'])}</td><td>${esc(x['Task / Outcome'])}</td>
        <td>${esc(x['Start Date']||'-')}</td><td class="${overdue?'overdue':''}">${esc(x['Due Date']||'-')}</td>
        <td><span class="status ${closed?'closedSt':''}">${esc(x.Status||t('common.notStarted'))}</span></td></tr>`;
    }).join('')+'</tbody></table>':`<div class="small">${esc(t('reports.noOwnerTasks'))}</div>`;
  ownerDlg.showModal();
}
function renderDueDateStats(stats){
  const tile=(key,n,bg)=>`<div class="dueTile" data-tile="${key}" style="padding:10px;background:${bg};border-radius:6px"><b>${n}</b> ${esc(t('reports.'+key))}</div>`;
  $('dueDateStats').innerHTML=`<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px">
      ${tile('overdue',stats.overdue,'var(--error-bg,#fde8e7)')}${tile('dueWeek',stats.thisWeek,'var(--warning-bg,#fff0d7)')}${tile('dueMonth',stats.thisMonth,'var(--selected,#eef5fc)')}
      ${tile('dueLater',stats.later,'var(--success-bg,#e8f4f1)')}${tile('noDue',stats.noDue,'var(--soft,#f1f5fa)')}${tile('closed',stats.closed,'var(--success-bg,#e7f4ee)')}
    </div>`;
}

function updateReportTheme(){
  if(typeof Chart==='undefined')return;
  const classic=document.documentElement.dataset.theme==='classic';
  const css=getComputedStyle(document.documentElement);
  const color=classic?Chart.defaults.color:css.getPropertyValue('--text').trim();
  const border=classic?Chart.defaults.borderColor:css.getPropertyValue('--border').trim();
  for(const id of ['statusChart','priorityChart']){
    const chart=$(id).chart;
    if(!chart)continue;
    chart.options.color=color;
    chart.options.plugins.legend.labels.color=color;
    if(id==='priorityChart'){
      for(const axis of ['x','y']){
        chart.options.scales[axis].ticks.color=color;
        chart.options.scales[axis].grid.color=border;
        chart.options.scales[axis].border.color=border;
      }
    }else{
      chart.data.datasets[0].borderColor=classic?'#fff':css.getPropertyValue('--surface').trim();
    }
    chart.update('none');
  }
}
document.addEventListener('themechange',updateReportTheme);

/* Load Chart.js for reports */
const script=document.createElement('script');
script.src='https://cdn.jsdelivr.net/npm/chart.js';
document.head.appendChild(script);
