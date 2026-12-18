# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Printable invoices and receipts (the browser's Print > Save as PDF makes the downloadable PDF)."""
from html import escape
from ..i18n import tr

def h(v):return escape('' if v is None else str(v))
from . import security
from .store import read, settings
from .services import invoice_figures, TODAY

ONES='Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen'.split()
TENS='_ _ Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety'.split()

def _words(n):
    if n<20:return ONES[n]
    if n<100:return TENS[n//10]+('' if n%10==0 else ' '+ONES[n%10])
    if n<1000:return ONES[n//100]+' Hundred'+('' if n%100==0 else ' and '+_words(n%100))
    for div,name in ((10**7,'Crore'),(10**5,'Lakh'),(1000,'Thousand')):
        if n>=div:return _words(n//div)+' '+name+('' if n%div==0 else ' '+_words(n%div))
    return ''

def rupees_in_words(amount):
    """Indian numbering: 150500.5 -> 'Rupees One Lakh Fifty Thousand Five Hundred and Fifty Paise Only'."""
    amount=round(float(amount or 0),2); r=int(amount); p=round((amount-r)*100)
    return 'Rupees '+_words(r)+(f' and {_words(p)} Paise' if p else '')+' Only'

def money(v,cur):
    v=float(v or 0); s=f'{abs(v):,.2f}'
    whole,frac=s.split('.'); whole=whole.replace(',','')
    if len(whole)>3:  # Indian grouping 12,34,567
        head,tail=whole[:-3],whole[-3:]
        parts=[]
        while len(head)>2:parts.insert(0,head[-2:]); head=head[:-2]
        if head:parts.insert(0,head)
        whole=','.join(parts+[tail])
    return f'{"-" if v<0 else ""}{cur}{whole}.{frac}'

CSS='''body{font-family:Segoe UI,Arial,sans-serif;color:#1c2b3a;margin:32px auto;max-width:780px}h1{margin:0;color:#17365d}
.firm{display:flex;justify-content:space-between;border-bottom:3px solid #17365d;padding-bottom:12px;margin-bottom:18px}
table{width:100%;border-collapse:collapse;margin:14px 0}td,th{border:1px solid #c9d4e2;padding:8px;text-align:left}th{background:#eef3f9}
.r{text-align:right}.muted{color:#5d6d7e;font-size:13px}.tot td{font-weight:700}.btn{margin-top:20px}@media print{.btn{display:none}}'''

def _page(title,body):
    return (f'<!doctype html><html><head><meta charset="utf-8"><title>{h(title)}</title><style>{CSS}</style></head><body>{body}'
            f'<button class="btn" onclick="print()">{h(tr("acms.ui.print"))}</button></body></html>')

def _firm(s):
    lines=[x for x in (s.get('firmAddress'),s.get('firmPhone'),s.get('firmEmail'),('GSTIN: '+s['firmGstin']) if s.get('firmGstin') else '') if x]
    return f'<div><h1>{h(s.get("firmName") or "ACMS")}</h1><div class="muted">{"<br>".join(h(x) for x in lines)}</div></div>'

def _client(c):
    lines=[x for x in (c.get('company'),c.get('address'),' '.join(x for x in (c.get('city'),c.get('state'),c.get('pin')) if x),
                       ('GSTIN: '+c['gstin']) if c.get('gstin') else '') if x]
    return f'<b>{h(c.get("name",""))}</b><br><span class="muted">{"<br>".join(h(x) for x in lines)}</span>'

def _load(user,key,rid):
    security.require(user,'billing.view')
    def run(tx):
        rec=tx.get(key,rid)
        if not rec:raise ValueError(tr('server.acms.notFound',id=rid))
        case=tx.get('cases',rec['caseId']) if rec.get('caseId') else None
        if case and not security.case_visible(user,case):raise security.Forbidden(tr('server.acms.forbidden'))
        inv=tx.get('invoices',rec['invoiceId']) if key=='payments' and rec.get('invoiceId') else rec if key=='invoices' else None
        return rec,case or {},tx.get('clients',rec.get('clientId')) or {},inv,tx.all('payments')
    return read(run,user)

def invoice_html(user,inv_id):
    inv,case,client,_,pays=_load(user,'invoices',inv_id); s=settings(); cur=s.get('currency') or '₹'
    fig=invoice_figures(inv,pays,TODAY()); L=lambda k:h(tr('acms.f.'+k))
    rows=f'<tr><td>{h(inv.get("description",""))}</td><td class="r">{money(inv.get("amount"),cur)}</td></tr>'
    if float(inv.get('taxAmount') or 0):rows+=f'<tr><td>{L("taxAmount")} ({h(inv.get("taxRate"))}%)</td><td class="r">{money(inv.get("taxAmount"),cur)}</td></tr>'
    body=(f'<div class="firm">{_firm(s)}<div class="r"><h2>{h(tr("acms.ui.taxInvoice"))}</h2>{L("invoiceNo")}: <b>{h(inv.get("invoiceNo",""))}</b><br>'
          f'{L("invoiceDate")}: {h(inv.get("invoiceDate",""))}<br>{L("dueDate")}: {h(inv.get("dueDate","") or "-")}</div></div>'
          f'<div>{h(tr("acms.ui.billTo"))}:<br>{_client(client)}</div>'
          +(f'<p class="muted">{L("caseId")}: {h(case.get("title",""))} {h(case.get("caseNumber",""))}</p>' if case else '')+
          f'<table><tr><th>{L("description")}</th><th class="r">{L("amount")}</th></tr>{rows}'
          f'<tr class="tot"><td>{L("total")}</td><td class="r">{money(fig["totalDue"],cur)}</td></tr>'
          f'<tr><td>{h(tr("acms.ui.paid"))}</td><td class="r">{money(fig["paid"],cur)}</td></tr>'
          f'<tr class="tot"><td>{h(tr("acms.ui.balance"))}</td><td class="r">{money(fig["balance"],cur)}</td></tr></table>'
          f'<p class="muted">{h(rupees_in_words(fig["totalDue"]))}</p><p class="muted">{h(inv.get("notes",""))}</p>')
    return _page(inv.get('invoiceNo') or inv_id,body)

def receipt_html(user,pay_id):
    p,case,client,inv,_=_load(user,'payments',pay_id); s=settings(); cur=s.get('currency') or '₹'; L=lambda k:h(tr('acms.f.'+k))
    body=(f'<div class="firm">{_firm(s)}<div class="r"><h2>{h(tr("acms.ui.receipt"))}</h2>{L("receiptNo")}: <b>{h(p.get("receiptNo",""))}</b><br>'
          f'{L("date")}: {h(p.get("date",""))}</div></div>'
          f'<p>{h(tr("acms.ui.receivedFrom"))}:<br>{_client(client)}</p>'
          f'<table><tr><th>{L("amount")}</th><td class="r"><b>{money(p.get("amount"),cur)}</b></td></tr>'
          f'<tr><th>{L("method")}</th><td>{h(p.get("method",""))} {h(p.get("reference",""))}</td></tr>'
          +(f'<tr><th>{L("invoiceNo")}</th><td>{h(inv.get("invoiceNo",""))}</td></tr>' if inv else '')+
          (f'<tr><th>{L("caseId")}</th><td>{h(case.get("title",""))} {h(case.get("caseNumber",""))}</td></tr>' if case else '')+
          f'</table><p class="muted">{h(rupees_in_words(p.get("amount")))}</p>')
    return _page(p.get('receiptNo') or pay_id,body)
