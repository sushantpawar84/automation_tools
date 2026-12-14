// ORQESTRA - Copyright 2026 Sushant Singh Pawar
// Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root)
// Task comments: viewing existing comments and adding completion comments

let commentTaskId = null;

function openComments(taskId) {
  const task = data.today.find(t => String(t['Task ID']) === taskId) ||
               data.available.find(t => String(t['Task ID']) === taskId);
  if (!task) return;
  
  _displayTaskComments(taskId, task['Task / Outcome'], task['Closure Evidence / Notes']);
}

function openCompletedComments(taskId) {
  // We need to get the full task data, which requires calling the API
  // For now, we'll store a reference to fetch it
  post({action:'completedTasks'},90000).then(x => {
    if (!x.tasks) return;
    const task = x.tasks.find(t => String(t['Task ID']) === taskId);
    if (!task) return;
    _displayTaskComments(taskId, task['Task / Outcome'], task['Closure Evidence / Notes']);
  }).catch(e => show(e.message));
}

function openFinderComments(taskId) {
  // Find the task from all available data
  const task = (data.tasks || []).find(t => String(t['Task ID']) === taskId);
  if (!task) return;
  
  _displayTaskComments(taskId, task['Task / Outcome'], task['Closure Evidence / Notes']);
}

function _displayTaskComments(taskId, taskTitle, notes) {
  commentTaskId = taskId;
  $('commentTaskTitle').textContent = taskTitle;
  
  const notesText = String(notes || '').trim();
  if (!notesText) {
    $('commentContent').innerHTML = `<div class="noComments">${esc(t('comments.noComments'))}</div>`;
  } else {
    // Parse comments from the notes field which contains entries like [MM/DD - STATUS] comment
    const lines = notesText.split('\n');
    const comments = lines.map(line => {
      const match = line.match(/^\[(\d{2}\/\d{2})\s*-\s*([^\]]+)\]\s*(.*)/);
      if (match) {
        return {
          date: match[1],
          status: match[2].trim(),
          text: match[3].trim()
        };
      }
      return { text: line };
    });
    
    $('commentContent').innerHTML = comments.map(c => {
      if (c.date && c.status) {
        return `<div class="commentEntry">
          <div class="commentMeta"><span class="date">${esc(c.date)}</span><span class="status">${esc(c.status)}</span></div>
          ${c.text ? `<div class="commentText">${esc(c.text)}</div>` : ''}
        </div>`;
      } else {
        return `<div class="commentEntry"><div class="commentText">${esc(c.text)}</div></div>`;
      }
    }).join('');
  }
  
  hideErr();
  commentsDlg.showModal();
}

function openCompleteWithComment(taskId) {
  const task = data.today.find(t => String(t['Task ID']) === taskId);
  if (!task) return;
  
  commentTaskId = taskId;
  $('completeTaskTitle').textContent = task['Task / Outcome'];
  $('completionComment').value = '';
  
  hideErr();
  completeDlg.showModal();
}

async function saveCompletion(e) {
  e.preventDefault();
  const comment = $('completionComment').value.trim();
  
  completeDlg.close();
  await act(commentTaskId, 'complete', { comment });
}
