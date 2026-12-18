// ACMS - Copyright 2026 Sushant Singh Pawar - Licensed under the Apache License, Version 2.0
// Multilingual support: t(key,{param}) lookups, data-i18n attributes, language selector.
// Catalogs live in static/locales/<code>.json (the server reads the same files for its messages).
const LANGUAGES=[['en','English'],['hi','हिन्दी'],['mr','मराठी'],['gu','ગુજરાતી'],['bn','বাংলা'],['ta','தமிழ்'],['te','తెలుగు'],
  ['es','Español'],['fr','Français'],['de','Deutsch'],['it','Italiano'],['nl','Nederlands'],['ko','한국어'],['ja','日本語'],['zh','中文（简体）']];
const LANG_KEY='dashLang';
const BCP47={zh:'zh-CN'};  // locale used for date formatting
let LANG='en',MSG={},EN={};

function t(key,params){
  const s=MSG[key]??EN[key]??key;
  return params?s.replace(/\{(\w+)\}/g,(m,k)=>params[k]!==undefined?params[k]:m):s;
}
const tf=name=>t('field.'+name);  // translated field label, e.g. tf('Due Date')
const locale=()=>BCP47[LANG]||LANG;

async function fetchCatalog(code){
  const r=await fetch(`/locales/${code}.json`);
  if(!r.ok)throw Error('Missing language file: '+code);
  return r.json();
}
/* Translate static markup: data-i18n (text), data-i18n-placeholder, data-i18n-title. */
function applyI18n(root=document){
  root.querySelectorAll('[data-i18n]').forEach(el=>{el.textContent=t(el.dataset.i18n)});
  root.querySelectorAll('[data-i18n-placeholder]').forEach(el=>{el.placeholder=t(el.dataset.i18nPlaceholder)});
  root.querySelectorAll('[data-i18n-title]').forEach(el=>{el.title=t(el.dataset.i18nTitle)});
  document.title=t('app.title');
}
async function setLanguage(code,save=true){
  if(!LANGUAGES.some(([c])=>c===code))code='en';
  try{MSG=code==='en'?EN:await fetchCatalog(code)}catch(e){MSG=EN;code='en'}
  LANG=code;document.documentElement.lang=locale();
  if(save)localStorage.setItem(LANG_KEY,code);
  const sel=$('langSelect');if(sel)sel.value=code;
  applyI18n();
  if(typeof renderWorkbookSetup==='function'&&cfg)renderWorkbookSetup();
  if(typeof updateReminderButton==='function')updateReminderButton();
  if(data){render();renderSource(cfg,data.info)}
  if(typeof renderModuleSelect==='function'){renderModuleSelect();renderUser();if(A.meta&&A.data)renderModule()}
}
async function initI18n(){
  $('langSelect').innerHTML=LANGUAGES.map(([c,n])=>`<option value="${c}">${esc(n)}</option>`).join('');
  try{EN=await fetchCatalog('en')}catch(e){EN={}}
  const saved=localStorage.getItem(LANG_KEY)||'';
  const browser=(navigator.language||'en').slice(0,2).toLowerCase();
  await setLanguage(saved||(LANGUAGES.some(([c])=>c===browser)?browser:'en'),!!saved);
}
