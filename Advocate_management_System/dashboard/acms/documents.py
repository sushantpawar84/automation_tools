# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Documents: linked files (the workbook stores the path), text extraction, OCR and template-generated drafts.

Text extraction: .txt, .docx (built in), .pdf (pypdf, optional package). OCR for images and scanned PDFs uses
Tesseract when installed (any OS; macOS: brew install tesseract) and otherwise the OCR engine built into Windows 10/11.
Extracted text is cached in the data folder (acms_cache/text), never written into the workbook."""
import hashlib, os, re, shutil, subprocess, sys, tempfile, zipfile
from datetime import date
from xml.sax.saxutils import escape
from ..config import DATA_DIR, workbook_path
from ..i18n import tr
from ..state import current_day
from . import security
from .store import read, transaction, settings, validate, insert
from .schema import ENTITIES

TEXT_DIR=os.path.join(DATA_DIR,'acms_cache','text')
MIME={'.pdf':'application/pdf','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.bmp':'image/bmp',
      '.webp':'image/webp','.tif':'image/tiff','.tiff':'image/tiff','.txt':'text/plain; charset=utf-8',
      '.docx':'application/vnd.openxmlformats-officedocument.wordprocessingml.document','.doc':'application/msword'}
INLINE={'.pdf','.png','.jpg','.jpeg','.gif','.bmp','.webp','.txt'}  # shown in the browser; everything else is downloaded
IMAGES={'.png','.jpg','.jpeg','.bmp','.tif','.tiff','.gif','.webp'}
MAX_TEXT=2_000_000

def get_doc(user,doc_id):
    """The document record if this user may open it (role, access level, case restriction)."""
    security.require(user,'documents.view')
    def run(tx):
        d=tx.get('documents',doc_id)
        if not d:raise ValueError(tr('server.acms.notFound',id=doc_id))
        case=tx.get('cases',d['caseId']) if d.get('caseId') else None
        if (case and not security.case_visible(user,case)) or not security.doc_visible(user,d):
            raise security.Forbidden(tr('server.acms.forbidden'))
        return d
    return read(run,user)

def file_info(doc):
    p=doc.get('filePath') or ''
    if not os.path.isfile(p):
        error=FileNotFoundError(tr('server.acms.fileMissing',path=p))
        error.code='document_not_found'
        raise error
    ext=os.path.splitext(p)[1].lower()
    return p,MIME.get(ext,'application/octet-stream'),ext in INLINE

# ------------------------------------------------------------------ text extraction
def docx_text(path):
    with zipfile.ZipFile(path) as z:xml=z.read('word/document.xml').decode('utf-8','replace')
    xml=re.sub(r'</w:p>','\n',xml); xml=re.sub(r'<w:tab/>','\t',xml); xml=re.sub(r'<w:br/>','\n',xml)
    text=re.sub(r'<[^>]+>','',xml)
    return re.sub(r'&(amp|lt|gt|quot|apos);',lambda m:{'amp':'&','lt':'<','gt':'>','quot':'"','apos':"'"}[m.group(1)],text)

def pdf_text(path):
    try:from pypdf import PdfReader
    except ImportError:return None
    try:
        r=PdfReader(path)
        return '\n\f\n'.join((p.extract_text() or '') for p in r.pages[:300])
    except Exception:return ''

def tesseract():
    cfg=settings()['ocr'].get('tesseract') or ''
    for c in [cfg,shutil.which('tesseract') or '',r'C:\Program Files\Tesseract-OCR\tesseract.exe',
              os.path.expandvars(r'%LOCALAPPDATA%\Programs\Tesseract-OCR\tesseract.exe'),'/opt/homebrew/bin/tesseract','/usr/local/bin/tesseract','/usr/bin/tesseract']:
        if c and os.path.isfile(c):return c
    return None

WINDOWS_OCR=r'''
param([string]$Path,[int]$MaxPages=30)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$ext=[System.WindowsRuntimeSystemExtensions].GetMethods()
$asOp=($ext|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'})[0]
$asAct=($ext|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncAction'})[0]
function Await($op,[Type]$t){$task=$asOp.MakeGenericMethod($t).Invoke($null,@($op));$task.Wait(-1)|Out-Null;$task.Result}
function AwaitAction($op){$asAct.Invoke($null,@($op)).Wait(-1)|Out-Null}
$null=[Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
$null=[Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
$null=[Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics,ContentType=WindowsRuntime]
$null=[Windows.Data.Pdf.PdfDocument,Windows.Data.Pdf,ContentType=WindowsRuntime]
$null=[Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
$engine=[Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if(-not $engine){throw 'No Windows OCR language is installed (Settings > Time & language > Language).'}
function Read-Stream($stream){
  $dec=Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bmp=Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $res=Await ($engine.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
  ($res.Lines|%{$_.Text}) -join "`n"
}
$file=Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($Path)) ([Windows.Storage.StorageFile])
if($Path -match '\.pdf$'){
  $doc=Await ([Windows.Data.Pdf.PdfDocument]::LoadFromFileAsync($file)) ([Windows.Data.Pdf.PdfDocument])
  $pages=@()
  for($i=0;$i -lt [Math]::Min([int]$doc.PageCount,$MaxPages);$i++){
    $page=$doc.GetPage([uint32]$i)
    $ms=New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
    $opt=New-Object Windows.Data.Pdf.PdfPageRenderOptions
    $w=[Math]::Min([double]2400,$page.Size.Width*2.5);$opt.DestinationWidth=[uint32]$w
    AwaitAction ($page.RenderToStreamAsync($ms,$opt))
    $pages+=Read-Stream $ms
    $page.Dispose()
  }
  [Console]::Out.Write(($pages -join "`n`f`n"))
}else{
  $s=Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  [Console]::Out.Write((Read-Stream $s))
}
'''

def _run(cmd,timeout=300):
    r=subprocess.run(cmd,capture_output=True,text=True,encoding='utf-8',errors='replace',timeout=timeout,
                     creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    if r.returncode!=0:raise RuntimeError(tr('server.acms.ocrFailed',detail=(r.stderr or r.stdout).strip()[-300:]))
    return r.stdout

def ocr(path):
    """(text, engine) for an image or scanned PDF."""
    ext=os.path.splitext(path)[1].lower(); tess=tesseract()
    if ext in IMAGES and tess:return _run([tess,path,'stdout']),'tesseract'
    if ext=='.pdf' and tess and shutil.which('pdftoppm'):
        with tempfile.TemporaryDirectory() as tmp:
            _run(['pdftoppm','-r','200','-l','30','-png',path,os.path.join(tmp,'p')])
            pages=sorted(f for f in os.listdir(tmp) if f.endswith('.png'))
            return '\n\f\n'.join(_run([tess,os.path.join(tmp,f),'stdout']) for f in pages),'tesseract'
    if sys.platform=='win32' and (ext in IMAGES or ext=='.pdf'):
        with tempfile.NamedTemporaryFile('w',suffix='.ps1',delete=False,encoding='utf-8-sig') as f:f.write(WINDOWS_OCR); script=f.name
        try:return _run(['powershell','-NoProfile','-ExecutionPolicy','Bypass','-File',script,'-Path',path]),'windows'
        finally:os.remove(script)
    raise RuntimeError(tr('server.acms.ocrUnavailable'))

def extract_text(path,use_ocr=True):
    """(text, method). Typed PDFs use their text layer; scanned ones (almost no text) fall back to OCR."""
    ext=os.path.splitext(path)[1].lower()
    if ext=='.txt':
        with open(path,encoding='utf-8',errors='replace') as f:return f.read(MAX_TEXT),'text'
    if ext=='.docx':return docx_text(path),'docx'
    if ext=='.pdf':
        t=pdf_text(path)
        if t and len(t.strip())>=40:return t,'pdf'
        if use_ocr:return ocr(path)
        if t is None:raise RuntimeError(tr('server.acms.pdfNeedsPackage'))
        return t or '','pdf'
    if ext in IMAGES:
        if not use_ocr:return '','none'
        return ocr(path)
    raise ValueError(tr('server.acms.textUnsupported',ext=ext or '?'))

def _cache_name(doc,path):
    st=os.stat(path); key=f'{os.path.abspath(path)}|{st.st_mtime_ns}|{st.st_size}'
    return os.path.join(TEXT_DIR,f'{re.sub(r"[^A-Za-z0-9-]","_",doc["documentId"])}_{hashlib.sha1(key.encode()).hexdigest()[:12]}.txt')

def cached_text(doc):
    try:p=_cache_name(doc,doc.get('filePath') or '')
    except OSError:return None
    if os.path.isfile(p):
        with open(p,encoding='utf-8') as f:return f.read()
    return None

def document_text(user,doc_id,use_ocr=True,refresh=False):
    d=get_doc(user,doc_id); path,_,_=file_info(d)
    cache=_cache_name(d,path)
    if not refresh and os.path.isfile(cache):
        with open(cache,encoding='utf-8') as f:return {'text':f.read(),'method':'cache','documentId':doc_id}
    text,method=extract_text(path,use_ocr)
    text=(text or '')[:MAX_TEXT]
    os.makedirs(TEXT_DIR,exist_ok=True)
    for old in os.listdir(TEXT_DIR):
        if old.startswith(os.path.basename(cache).rsplit('_',1)[0]+'_'):os.remove(os.path.join(TEXT_DIR,old))
    with open(cache,'w',encoding='utf-8') as f:f.write(text)
    return {'text':text,'method':method,'documentId':doc_id}

# ------------------------------------------------------------------ templates -> editable .docx
PH=re.compile(r'\{\{\s*([A-Za-z]+)(?:\.([A-Za-z]+))?\s*\}\}')

def render(body,ctx):
    def rep(m):
        obj,key=m.group(1),m.group(2)
        v=ctx.get(obj)
        if key:v=v.get(key) if isinstance(v,dict) else None
        return str(v) if v not in (None,'') and not isinstance(v,dict) else '[____]'
    return PH.sub(rep,str(body or ''))

def write_docx(path,text,title=''):
    paras=[]
    for line in str(text).split('\n'):
        runs='<w:r><w:t xml:space="preserve">'+escape(line)+'</w:t></w:r>' if line else ''
        paras.append(f'<w:p>{runs}</w:p>')
    doc=('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
         f'<w:body>{"".join(paras)}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>')
    ct=('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>')
    rels=('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
          '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
          '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>')
    core=('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
          f'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>{escape(title)}</dc:title><dc:creator>ACMS</dc:creator></cp:coreProperties>')
    tmp=path+'.tmp'
    with zipfile.ZipFile(tmp,'w',zipfile.ZIP_DEFLATED) as z:
        z.writestr('[Content_Types].xml',ct); z.writestr('_rels/.rels',rels); z.writestr('word/document.xml',doc); z.writestr('docProps/core.xml',core)
    os.replace(tmp,path)

def output_folder(name):
    folder=os.path.join(os.path.dirname(workbook_path()),name); os.makedirs(folder,exist_ok=True); return folder

def safe_name(s):return re.sub(r'[^\w\- ]+','_',str(s or '')).strip()[:60] or 'document'

def context(tx,client_id='',case_id='',user=None):
    case=tx.get('cases',case_id) if case_id else None
    client=tx.get('clients',client_id or (case or {}).get('clientId')) if (client_id or case) else None
    hs=sorted([h for h in tx.all('hearings') if case and h['caseId']==case['caseId']],key=lambda h:h['date'])
    today=current_day().isoformat()
    nxt=next((h for h in hs if h['date']>=today and h['status']=='Scheduled'),None)
    last=next((h for h in reversed(hs) if h['date']<today or h['status']!='Scheduled'),None)
    s=settings()
    return {'client':client or {},'case':case or {},'nextHearing':nxt or {},'lastHearing':last or {},
            'firm':{k:s.get(k,'') for k in ('firmName','firmAddress','firmPhone','firmEmail','firmGstin')},
            'today':today,'user':(user or {}).get('name',''),'advocate':(case or {}).get('advocate') or (user or {}).get('name','')}

def generate(user,template_id,case_id='',client_id='',body=None):
    """Fill a template with client/case data, save an editable .docx next to the workbook and link it as a Draft document."""
    security.require(user,'documents.edit')
    def run(tx):
        tp=tx.get('templates',template_id)
        if not tp:raise ValueError(tr('server.acms.notFound',id=template_id))
        case=tx.get('cases',case_id) if case_id else None
        if case_id and not case:raise ValueError(tr('server.acms.notFound',id=case_id))
        if case and not security.case_visible(user,case):raise security.Forbidden(tr('server.acms.forbidden'))
        ctx=context(tx,client_id,case_id,user)
        text=render(body if body is not None else tp['body'],ctx)
        folder=output_folder('ACMS_Generated')
        name=f'{safe_name(tp["name"])}_{safe_name(case_id or client_id or "general")}_{current_day():%Y%m%d}'
        path=os.path.join(folder,name+'.docx'); i=2
        while os.path.exists(path):path=os.path.join(folder,f'{name}_{i}.docx'); i+=1
        write_docx(path,text,tp['name'])
        try:
            clean=validate(tx,ENTITIES['documents'],{'title':f'{tp["name"]} - {(ctx["client"] or {}).get("name") or case_id}'[:300],
                                                     'category':tp['category'],'clientId':ctx['client'].get('clientId',''),'caseId':case_id,
                                                     'filePath':path,'status':'Draft','documentDate':current_day().isoformat()})
            from .services import RULES, AFTER
            RULES['documents'](tx,user,clean,None)
            did=insert(tx,'documents',clean); AFTER['documents'](tx,user,did,clean,None,None)
        except BaseException:
            os.remove(path); raise
        return {'documentId':did,'path':path,'text':text}
    return transaction(run,user)

def preview_template(user,template_id,case_id='',client_id=''):
    security.require(user,'documents.view')
    def run(tx):
        tp=tx.get('templates',template_id)
        if not tp:raise ValueError(tr('server.acms.notFound',id=template_id))
        return render(tp['body'],context(tx,client_id,case_id,user))
    return read(run,user)
