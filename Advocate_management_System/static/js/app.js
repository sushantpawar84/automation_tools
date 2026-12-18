// ACMS - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Start-up (loaded last): language first, then workbook details, tasks and the ACMS modules.
async function refreshAll(){
  await acmsLoad();
  if(workbookReady()&&A.session&&A.session.user&&can('tasks'))await load(false);
}
(async()=>{loading(false);await initI18n();await acmsInit();
  if(workbookReady()&&A.session&&A.session.user&&can('tasks'))await load(false)})();
