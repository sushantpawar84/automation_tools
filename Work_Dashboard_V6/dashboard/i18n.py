# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Server-side translations. The browser sends its language in the X-Dashboard-Lang header; messages are looked up
in static/locales/<lang>.json (the same catalogs the page uses), falling back to English, then to the key itself."""
import json, os, re, threading
from .config import STATIC_DIR

LOCALES_DIR=os.path.join(STATIC_DIR,'locales')
DEFAULT='en'
_LANG_RE=re.compile(r'[a-z]{2}')
_local=threading.local()
_cache={}
_cache_lock=threading.Lock()

def available():
    return sorted(f[:-5] for f in os.listdir(LOCALES_DIR) if f.endswith('.json') and _LANG_RE.fullmatch(f[:-5]))

def _catalog(code):
    with _cache_lock:
        if code not in _cache:
            try:
                with open(os.path.join(LOCALES_DIR,code+'.json'),encoding='utf-8') as f:_cache[code]=json.load(f)
            except (OSError,ValueError):_cache[code]={}
        return _cache[code]

def set_language(code):
    """Use `code` for messages raised in this thread (one request). Unknown or malformed codes fall back to English."""
    code=str(code or '').strip().lower()[:2]
    _local.lang=code if _LANG_RE.fullmatch(code) and os.path.isfile(os.path.join(LOCALES_DIR,code+'.json')) else DEFAULT

def current():return getattr(_local,'lang',DEFAULT)

_PH=re.compile(r'\{(\w+)\}')

def tr(key,**params):
    s=_catalog(current()).get(key) or _catalog(DEFAULT).get(key) or key
    return _PH.sub(lambda m:str(params[m.group(1)]) if m.group(1) in params else m.group(0),s) if params else s

def field(name):
    """Translated name of a task field, e.g. field('Due Date')."""
    return tr('field.'+name) if ('field.'+name) in _catalog(DEFAULT) else name
