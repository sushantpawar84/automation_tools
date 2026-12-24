// Today Work Dashboard - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
const THEME_KEY='dashTheme';
const THEMES=['classic','dark','retro','minecraft','beach','feel','gaming'];
let themeNoticeKey='';

// Restore before the body is painted, without waiting for catalogs or workbook data.
(()=>{
  let theme='classic';
  try{
    const saved=localStorage.getItem(THEME_KEY);
    if(saved!==null){
      if(THEMES.includes(saved))theme=saved;
      else{themeNoticeKey='theme.invalid';console.warn('Unknown saved dashboard theme:',saved)}
    }
  }catch(e){
    if(!(e instanceof DOMException))throw e;
    themeNoticeKey='theme.storageError';
    console.warn('Cannot read dashboard theme preference:',e);
  }
  document.documentElement.dataset.theme=theme;
})();

function showThemeNotice(){
  const notice=document.getElementById('themeNotice');
  notice.hidden=!themeNoticeKey;
  if(themeNoticeKey){
    notice.dataset.i18n=themeNoticeKey;
    notice.textContent=t(themeNoticeKey);
  }else{
    delete notice.dataset.i18n;
    notice.textContent='';
  }
}
function initTheme(){
  document.getElementById('themeSelect').value=document.documentElement.dataset.theme;
  showThemeNotice();
}
function setTheme(theme){
  if(!THEMES.includes(theme)){
    themeNoticeKey='theme.invalid';
    console.warn('Unknown dashboard theme:',theme);
    initTheme();
    return;
  }
  document.documentElement.dataset.theme=theme;
  document.getElementById('themeSelect').value=theme;
  themeNoticeKey='';
  try{localStorage.setItem(THEME_KEY,theme)}
  catch(e){
    if(!(e instanceof DOMException))throw e;
    themeNoticeKey='theme.storageError';
    console.warn('Cannot save dashboard theme preference:',e);
  }
  showThemeNotice();
  document.dispatchEvent(new Event('themechange'));
}
