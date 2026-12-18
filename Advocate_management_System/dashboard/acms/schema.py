# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""What ACMS stores in the workbook: one worksheet per module, its columns and the configurable dropdown lists.

Field types: id, text, long (multi-line), date, time, datetime, num, money, pct, email, phone, path, yesno,
list:<list key> (value from the 'ACMS Lists' sheet), ref:<entity> (ID of another record), staff (a staff name).
Columns are located by header text, so users may reorder or add columns in Excel freely."""

class F:
    __slots__=('key','header','type','required','width','max')
    def __init__(self,key,header,type='text',required=False,width=None,max=None):
        self.key=key; self.header=header; self.type=type; self.required=required
        self.width=width or {'long':45,'text':22,'path':50,'date':13,'datetime':17}.get(type.split(':')[0],16)
        self.max=max or {'long':5000,'path':1000}.get(type,300)
    def meta(self):return {'key':self.key,'header':self.header,'type':self.type,'required':self.required}

AUDIT_FIELDS=[F('archived','Archived','yesno',width=10),F('createdOn','Created On','datetime'),F('createdBy','Created By'),
              F('updatedOn','Updated On','datetime'),F('updatedBy','Updated By')]
SYSTEM_KEYS={'archived','createdOn','createdBy','updatedOn','updatedBy','pinHash'}  # never set through the generic form

class Entity:
    def __init__(self,key,sheet,prefix,perm,fields,title):
        self.key=key; self.sheet=sheet; self.prefix=prefix; self.perm=perm; self.title=title
        self.fields=fields+AUDIT_FIELDS
        self.id=fields[0].key
        self.by_key={f.key:f for f in self.fields}
    def meta(self):return {'key':self.key,'sheet':self.sheet,'id':self.id,'perm':self.perm,'title':self.title,
                           'fields':[f.meta() for f in self.fields if f.key!='pinHash']}

ENTITIES={e.key:e for e in [
 Entity('clients','Clients','CL','clients',[
  F('clientId','Client ID','id'),F('clientType','Client Type','list:clientTypes',True),F('name','Name',required=True,width=28),
  F('relation','Parent / Spouse Name'),F('phone','Phone','phone'),F('whatsapp','WhatsApp','phone'),F('email','Email','email'),
  F('address','Address','long',width=35),F('city','City'),F('state','State'),F('pin','PIN Code'),F('altContact','Alternate Contact'),
  F('company','Company'),F('occupation','Occupation'),F('businessAddress','Business Address','long'),F('gstin','GSTIN'),
  F('idVerification','ID Verification','list:idVerification'),F('referral','Referral Source'),
  F('firstConsultation','First Consultation','date'),F('advocate','Assigned Advocate','staff'),
  F('engagement','Engagement Status','list:engagementStatus'),F('conflictCheck','Conflict Check','list:conflictCheck'),
  F('portalAccess','Portal Access','yesno'),F('notes','Notes','long')],'name'),
 Entity('cases','Cases','CS','cases',[
  F('caseId','Case ID','id'),F('clientId','Client ID','ref:clients',True),F('title','Case Title',required=True,width=34),
  F('category','Category','list:caseCategories',True),F('description','Description','long'),F('oppositeParty','Opposite Party'),
  F('oppositeCounsel','Opposite Counsel'),F('filingDate','Filing Date','date'),F('caseNumber','Case Number'),F('cnr','CNR Number'),
  F('court','Court','list:courts'),F('location','Location'),F('bench','Bench / Judge'),F('advocate','Responsible Advocate','staff'),
  F('team','Team'),F('priority','Priority','list:priorities'),F('stage','Stage','list:caseStages'),
  F('status','Status','list:caseStatus'),F('nextHearing','Next Hearing','date'),F('billingModel','Billing Model','list:billingModels'),
  F('agreedFee','Agreed Fee','money'),F('restricted','Restricted Access','yesno'),F('shared','Shared With Client','yesno'),
  F('closureDate','Closure Date','date'),F('notes','Notes','long')],'title'),
 Entity('hearings','Hearings','HR','cases',[
  F('hearingId','Hearing ID','id'),F('caseId','Case ID','ref:cases',True),F('court','Court','list:courts'),
  F('date','Hearing Date','date',True),F('time','Time','time'),F('courtroom','Courtroom'),F('itemNo','Item Number'),
  F('listingVerified','Listing Verified','yesno'),F('purpose','Purpose'),F('advocate','Attending Advocate','staff'),
  F('status','Status','list:hearingStatus'),F('outcome','Outcome','long'),F('nextDate','Next Date','date'),
  F('orderSheet','Order Sheet','long'),F('notes','Notes','long')],'purpose'),
 Entity('documents','Documents','DC','documents',[
  F('documentId','Document ID','id'),F('title','Title',required=True,width=30),F('category','Category','list:docCategories',True),
  F('clientId','Client ID','ref:clients'),F('caseId','Case ID','ref:cases'),F('filePath','File Path','path',True),
  F('version','Version','num',width=9),F('previousVersion','Previous Version','ref:documents'),F('tags','Tags'),
  F('documentDate','Document Date','date'),F('expiryDate','Expiry Date','date'),F('access','Access Level','list:docAccess'),
  F('shared','Shared With Client','yesno'),F('status','Status','list:docStatus'),F('notes','Notes','long')],'title'),
 Entity('events','Calendar','EV','cases',[
  F('eventId','Event ID','id'),F('title','Title',required=True,width=30),F('type','Event Type','list:eventTypes',True),
  F('clientId','Client ID','ref:clients'),F('caseId','Case ID','ref:cases'),F('date','Date','date',True),F('time','Time','time'),
  F('duration','Duration (min)','num'),F('location','Location'),F('owner','Owner','staff'),
  F('status','Status','list:eventStatus'),F('shared','Shared With Client','yesno'),F('notes','Notes','long')],'title'),
 Entity('invoices','Invoices','IV','billing',[
  F('invoiceId','Invoice ID','id'),F('invoiceNo','Invoice Number'),F('clientId','Client ID','ref:clients',True),
  F('caseId','Case ID','ref:cases'),F('invoiceDate','Invoice Date','date',True),F('dueDate','Due Date','date'),
  F('description','Description','long',True),F('billingModel','Billing Model','list:billingModels'),F('amount','Amount','money',True),
  F('taxRate','Tax Rate %','pct'),F('taxAmount','Tax Amount','money'),F('total','Total','money'),
  F('status','Status','list:invoiceStatus'),F('notes','Notes','long')],'invoiceNo'),
 Entity('payments','Payments','PY','billing',[
  F('paymentId','Payment ID','id'),F('receiptNo','Receipt Number'),F('invoiceId','Invoice ID','ref:invoices'),
  F('clientId','Client ID','ref:clients',True),F('caseId','Case ID','ref:cases'),F('date','Payment Date','date',True),
  F('amount','Amount','money',True),F('method','Payment Method','list:paymentMethods',True),F('reference','Reference'),
  F('notes','Notes','long')],'receiptNo'),
 Entity('expenses','Expenses','EX','billing',[
  F('expenseId','Expense ID','id'),F('caseId','Case ID','ref:cases'),F('clientId','Client ID','ref:clients'),
  F('date','Date','date',True),F('category','Category','list:expenseCategories',True),F('amount','Amount','money',True),
  F('billable','Billable','yesno'),F('paidBy','Paid By'),F('notes','Notes','long')],'category'),
 Entity('communications','Communications','CM','comms',[
  F('commId','Communication ID','id'),F('clientId','Client ID','ref:clients',True),F('caseId','Case ID','ref:cases'),
  F('dateTime','Date & Time','datetime',True),F('channel','Channel','list:commChannels',True),F('direction','Direction','list:commDirections'),
  F('type','Type','list:commTypes',True),F('summary','Summary','long',True),F('owner','Owner','staff'),
  F('nextAction','Next Action'),F('nextActionDate','Next Action Date','date'),F('status','Status','list:commStatus'),
  F('approval','Approval','list:approval'),F('shared','Shared With Client','yesno')],'summary'),
 Entity('timeline','Case Timeline','TL','cases',[
  F('entryId','Entry ID','id'),F('caseId','Case ID','ref:cases',True),F('date','Date','date',True),F('action','Action',required=True,width=30),
  F('notes','Notes','long'),F('documentId','Document ID','ref:documents'),F('user','User')],'action'),
 Entity('staff','Staff','ST','admin',[
  F('staffId','Staff ID','id'),F('name','Name',required=True,width=24),F('role','Role','list:roles',True),F('email','Email','email'),
  F('phone','Phone','phone'),F('active','Active','yesno'),F('pinHash','PIN Hash',width=12)],'name'),
 Entity('templates','Templates','TP','documents',[
  F('templateId','Template ID','id'),F('name','Name',required=True,width=28),F('category','Category','list:docCategories',True),
  F('body','Body','long',True,max=20000)],'name'),
]}

AUDIT_SHEET='Audit Log'
AUDIT_HEADERS=['Timestamp','User','Action','Entity','Record ID','Field','Old Value','New Value']
LISTS_SHEET='ACMS Lists'

ROLES=['Firm Administrator','Senior Advocate','Junior Advocate','Clerk','Accounts','Client']
ADVOCATE_ROLES={'Firm Administrator','Senior Advocate','Junior Advocate'}

LISTS={  # key -> (column header in the 'ACMS Lists' sheet, default values). Edit the sheet (or Administration) to change them.
 'clientTypes':('Client Types',['Individual','Business','Organization']),
 'idVerification':('ID Verification',['Not Required','Pending','Verified']),
 'engagementStatus':('Engagement Status',['Prospect','Active','On Hold','Closed']),
 'conflictCheck':('Conflict Check',['Pending','Cleared','Conflict Found']),
 'caseCategories':('Case Categories',['Civil','Criminal','Family','Property','Consumer','Corporate','Labour','Taxation','Arbitration',
                                      'Cheque Dishonour','Writ Petition','Other']),
 'caseStages':('Case Stages',['Consultation','Engagement','Preparation','Filing','Proceedings','Order/Judgment','Appeal','Closure']),
 'caseStatus':('Case Status',['Open','On Hold','Closed']),
 'priorities':('Priorities',['Urgent','High','Medium','Low']),
 'courts':('Courts',['Supreme Court','High Court','District Court','Civil Court','Sessions Court','Magistrate Court','Family Court',
                     'Consumer Commission','Tribunal','Other']),
 'hearingStatus':('Hearing Status',['Scheduled','Completed','Adjourned','Cancelled','Awaiting Next Date']),
 'billingModels':('Billing Models',['Consultation','Per Hearing','Fixed Case Fee','Milestone','Retainer','Hourly']),
 'docCategories':('Document Categories',['Vakalatnama','Affidavit','Petition','Written Statement','Evidence','Notice','Agreement',
                                         'Court Order','Judgment','Identity Document','Correspondence','Receipt','Other']),
 'docAccess':('Document Access',['All Staff','Advocates Only','Accounts Only','Admin Only']),
 'docStatus':('Document Status',['Draft','Final','Filed','Awaiting Submission','Requested from Client']),
 'eventTypes':('Event Types',['Client Meeting','Filing Deadline','Submission','Appointment','Fee Follow-up','Other']),
 'eventStatus':('Event Status',['Planned','Done','Cancelled']),
 'invoiceStatus':('Invoice Status',['Draft','Issued','Partially Paid','Paid','Cancelled']),
 'paymentMethods':('Payment Methods',['Cash','UPI','Bank Transfer','Cheque','Card','Other']),
 'expenseCategories':('Expense Categories',['Court Fee','Stamp Duty','Filing Charges','Travel','Photocopy / Printing','Clerkage','Other']),
 'commChannels':('Communication Channels',['Call','Meeting','Email','WhatsApp','SMS','Letter','In Person']),
 'commDirections':('Communication Directions',['Inbound','Outbound','Internal']),
 'commTypes':('Communication Types',['Client Instruction','Case Update','Document Request','Follow-up','General']),
 'commStatus':('Communication Status',['Open','Resolved']),
 'approval':('Approval',['Draft','Approved','Sent']),
}
FIXED_LISTS={'roles':ROLES,'yesno':['Yes','No']}  # not editable

# Permissions: <area>.view / <area>.edit, plus reports, ai, portal, tasks and admin.
AREAS=['clients','cases','documents','billing','comms']
_ALL={f'{a}.{x}' for a in AREAS for x in ('view','edit')}|{'reports','ai','portal','tasks'}
ROLE_PERMS={
 'Firm Administrator':_ALL|{'admin'},
 'Senior Advocate':set(_ALL),
 'Junior Advocate':{'clients.view','clients.edit','cases.view','cases.edit','documents.view','documents.edit','comms.view','comms.edit',
                    'billing.view','reports','ai','tasks'},
 'Clerk':{'clients.view','cases.view','cases.edit','documents.view','documents.edit','comms.view','comms.edit','tasks'},
 'Accounts':{'clients.view','cases.view','documents.view','billing.view','billing.edit','reports','tasks'},
 'Client':set(),
}
DOC_ACCESS={'Advocates Only':ADVOCATE_ROLES,'Accounts Only':{'Firm Administrator','Senior Advocate','Accounts'},
            'Admin Only':{'Firm Administrator'}}  # 'All Staff' / blank: everyone with documents.view

DEFAULT_SETTINGS={
 'firmName':'','firmAddress':'','firmPhone':'','firmEmail':'','firmGstin':'',
 'invoicePrefix':'INV/{fy}/','receiptPrefix':'RCPT/{fy}/','taxRate':18,'currency':'₹',
 'reminders':{'hearingDays':[3,1],'hearingMorning':'08:00','meetingMinutes':60,'filingDays':7,'feeDays':3,'docExpiryDays':30},
 'automation':{'autoNextHearing':True,'autoInvoiceStatus':True,'autoTimeline':True,'suggestTasks':True},
 'ai':{'provider':'local','url':'','model':'','apiKeyEnv':'ACMS_AI_API_KEY','approved':False},
 'ocr':{'tesseract':''},
}

def schema_meta():
    return {'entities':{k:e.meta() for k,e in ENTITIES.items()},'roles':ROLES,
            'rolePerms':{r:sorted(p) for r,p in ROLE_PERMS.items()},'listHeaders':{k:h for k,(h,_) in LISTS.items()}}
