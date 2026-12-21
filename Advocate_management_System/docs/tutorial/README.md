# ACMS - detailed user training

- [Narrated MP4 tutorial](ACMS_Tutorial.mp4)
- [PowerPoint training deck](ACMS_Tutorial.pptx) (editable slides with full speaker notes)
- [Synchronized English subtitles](ACMS_Tutorial.srt)

**54 lessons; approximately 37.0 minutes.** The video is a narrated screen-based presentation using screenshots captured from the running ACMS application, not an uninterrupted screencast. English narration uses offline Windows speech. The MP4 also includes a selectable subtitle track.

All clients, cases, documents and financial examples are fictional. No live client workbook, credentials or external AI service is used. Legal facts, deadlines, taxes, sharing and drafts require advocate verification.

## Chapters

| Start | Lesson |
|---|---|
| 00:00:00 | 1. ACMS | Advocate Client Management System |
| 00:00:37 | 2. Understand the local Excel model |
| 00:01:17 | 3. Start the correct distribution |
| 00:01:56 | 4. First launch: set up Excel on the landing page |
| 00:02:33 | 5. Create Excel in the folder you choose |
| 00:03:16 | 6. Recover a moved or missing workbook |
| 00:03:54 | 7. Module and language navigation |
| 00:04:41 | 8. Read the dashboard before starting work |
| 00:05:18 | 9. Turn the briefing into an action plan |
| 00:05:56 | 10. Create a complete client profile |
| 00:06:40 | 11. Find, edit and archive clients |
| 00:07:18 | 12. Use Client 360 as the relationship hub |
| 00:08:01 | 13. Create the matter and link the client |
| 00:08:45 | 14. Work from the case detail view |
| 00:09:27 | 15. Maintain a meaningful case timeline |
| 00:10:04 | 16. Restricted cases and court verification |
| 00:10:42 | 17. Schedule and verify the hearing |
| 00:11:19 | 18. Use Today, Upcoming, History and Cause List |
| 00:11:58 | 19. Record the outcome and the next date |
| 00:12:38 | 20. Review suggested tasks before creating them |
| 00:13:17 | 21. Read the unified calendar |
| 00:13:56 | 22. Add meetings/deadlines and export a calendar |
| 00:14:35 | 23. Create linked tasks and manage today's focus |
| 00:15:13 | 24. Find tasks, plan the week and close work |
| 00:15:55 | 25. Link a document without moving the original |
| 00:16:35 | 26. Detect a document that moved or disappeared |
| 00:17:15 | 27. Locate and save the renamed document |
| 00:17:52 | 28. Verify the repaired link and preserved history |
| 00:18:36 | 29. Preview, version and control sharing |
| 00:19:17 | 30. Extract text and check OCR carefully |
| 00:20:00 | 31. Generate an editable Word document |
| 00:20:40 | 32. Configure billing before issuing invoices |
| 00:21:22 | 33. Create and verify an invoice |
| 00:22:03 | 34. Record payment and inspect the receipt |
| 00:22:45 | 35. Follow outstanding fees and case expenses |
| 00:23:25 | 36. Record a useful communication history |
| 00:24:03 | 37. Approve updates before sharing or sending |
| 00:24:44 | 38. Preview exactly what the client may see |
| 00:25:25 | 39. Export and distribute the client package safely |
| 00:26:06 | 40. Filter operational and financial reports |
| 00:26:52 | 41. Export and reconcile data responsibly |
| 00:27:32 | 42. Understand the assistant's actual capabilities |
| 00:28:14 | 43. Extract facts with supporting passages |
| 00:28:56 | 44. Summarize, structure notes and search documents |
| 00:29:36 | 45. Compare versions and review editable drafts |
| 00:30:21 | 46. Add staff and activate PIN sign-in |
| 00:31:04 | 47. Review role and case permissions |
| 00:31:46 | 48. Configure reminders and reviewed automation |
| 00:32:32 | 49. Maintain lists, provider settings and the audit log |
| 00:33:15 | 50. Back up and recover the whole working set |
| 00:33:58 | 51. Troubleshoot without risking client data |
| 00:34:43 | 52. Shipping binaries: expectations and limitations |
| 00:35:29 | 53. Rehearse the full client-to-follow-up workflow |
| 00:36:10 | 54. Daily close and launch-readiness checklist |

## Important product boundaries

- The client portal is a reviewed static export, not an authenticated online service.
- Email/WhatsApp actions open composers; there is no automatic delivery guarantee.
- The built-in assistant is local rule-based/extractive processing, not a local LLM.
- OCR requires an available operating-system engine or Tesseract and supporting tools.
- PIN sign-in is not MFA; protect workbook files, documents and backups independently.
- Compiled Windows shipping omits the editable project but cannot prevent reverse engineering.
- Source launchers support Windows/macOS Python setup; native Mac binaries require a Mac build.

## Recreate the training

Install the development dependencies, then run on Windows with Chrome and the Microsoft Zira voice:

```powershell
python scripts\make_tutorial.py --work-dir C:\ACMS-training-session
```

Use a fresh work directory outside the source tree. It holds only synthetic demo data, screenshots, narration and encoding intermediates; the final three deliverables are written here. `--capture-only` stops after UI capture. Generation fails on UI assertions, missing screenshots, speech errors or encoding failures.

## Detailed transcript

### ACMS | Advocate Client Management System

1. A practical, end-to-end guide for advocates and small firms.
2. Clients -> cases -> hearings, documents, work and fees.
3. All examples are fictional; no real client material is used.

Welcome to ACMS, the Advocate Client Management System. This detailed training course follows a fictional property dispute from client intake to hearing follow-up, document review, billing and controlled client sharing. The screens come from the running application using an isolated demonstration workbook. This is a narrated screen-based training presentation, not an uninterrupted recording. Pause whenever you need to repeat a procedure. Always verify legal facts, court listings and deadlines independently.

### Understand the local Excel model

1. One workbook; each ACMS module creates its own worksheets.
2. Documents remain at their original paths; Excel stores links.
3. Configuration, caches and generated outputs are separate files.

ACMS runs a local Python application with a browser interface. Structured records are kept in one Excel workbook, using separate worksheets for clients, cases, hearings, documents, fees and other modules. Linked documents are not automatically copied into the workbook. Settings and cached extracted text are separate from Excel. This distinction matters for backup: copying only the workbook does not preserve the linked documents or all configuration. This product is a local monolith, not a hosted multi-tenant practice-management service.

### Start the correct distribution

1. Shipped Windows package: extract it and start ACMS.exe.
2. Source checkout: Start_ACMS.bat or Start_ACMS.command.
3. Source launchers offer official Python installation if missing.

For a compiled Windows release, extract the complete supplied archive to a local folder and start ACMS dot exe. That distribution includes its Python runtime; recipients should not need to install Python or development packages. Source maintainers instead use the Windows batch launcher or the macOS command launcher. Those source launchers can download an official Python installer when Python is missing. A Windows executable is not a macOS application. A native Mac binary must be built and verified separately on a Mac.

### First launch: set up Excel on the landing page

1. No workbook selected? Setup appears directly on the landing page.
2. Choose Create new Excel or Select Excel file.
3. No need to open Tasks & Activities first.

A fresh ACMS profile now opens with workbook setup directly on the landing page. You do not need to navigate to Tasks and Activities. Choose Create new Excel for a clean workbook, or Select Excel file to locate an existing compatible workbook. The application does not silently load a bundled sample. No client records are created just by opening the app. All modules use the workbook you explicitly choose, and the same setup panel appears if a remembered workbook is no longer available.

### Create Excel in the folder you choose

1. Review the column order; select Choose location and create.
2. In the native Save dialog, choose a folder and .xlsx filename.
3. After saving, the empty dashboard opens automatically.

Select Create new Excel on the landing page. The workbook dialog lets you review the task-column order before creating the file. Select Choose location and create, then choose a writable folder and filename in the native Save dialog. The default name is ACMS dot xlsx. Choose a location you can back up, not the executable's temporary bundle. The workbook is created only after you confirm the save location. Cancelling leaves setup available. After saving, the dashboard opens automatically with zero records, and the selected workbook path is remembered.

### Recover a moved or missing workbook

1. The landing page shows the missing workbook's previous path.
2. Select Excel file to locate it, then confirm the worksheet.
3. Or create a separate empty workbook; old files are not deleted.

If you move or rename the workbook, the landing page displays its previous path and offers both setup actions. Use Select Excel file to locate the existing workbook and confirm its worksheet and column mapping. The application then reloads the modules without making you visit Tasks and Activities. If you instead create a new workbook, it is a separate empty working set; the missing workbook and its records are not recovered or deleted. Close other spreadsheet apps while saving in file mode, and use Refresh from Excel after external changes.

### Module and language navigation

1. Use Module beside Language to switch between 13 workspaces.
2. The chosen module is remembered in this browser.
3. 15 interface languages; stored record text is not translated.

The Module dropdown sits beside the Language dropdown in the header. Select Dashboard, Clients, Cases, Hearings, Calendar, Tasks and Activities, Documents, Fees and Payments, Communications, Client Portal, Reports, AI Assistant or Administration. Your browser remembers the selected module. Fifteen interface languages are available, including English, Hindi, Marathi, Gujarati, Bengali, Tamil and Telugu. Language changes translate interface labels, not client names, document contents or the legal meaning of your stored notes. The available modules and actions depend on the signed-in role.

### Read the dashboard before starting work

1. Review active cases, today's hearings, pending tasks and fees.
2. Open KPI cards to investigate the underlying records.
3. Use quick actions without losing the client/case context.

Start each working day on the Dashboard. The KPI cards summarize active cases, today's hearings, pending tasks and outstanding fees, subject to your permissions. Select a card to move into the relevant module rather than treating the number as a complete report. Quick actions let you add a client, create a case, schedule a hearing, link a document, record payment or create a task. In our fictional example, the Mehta property matter has a hearing today and an unpaid invoice requiring attention.

### Turn the briefing into an action plan

1. Read today's/tomorrow's hearings and filing deadlines.
2. Check pending responses and documents awaiting submission.
3. Investigate missing dates, overdue outcomes and fee warnings.

The Daily Advocate Briefing brings together today's and tomorrow's hearings, meetings, deadlines, pending client responses and documents awaiting submission. Case monitoring highlights matters that need attention, such as a missing next date or a hearing whose outcome has not been recorded. Work through each warning and open its source record. A warning is an operational prompt, not proof of a missed legal deadline. The email briefing action prepares a message in your email application; it does not operate a background email-delivery service.

### Create a complete client profile

1. Clients -> Add; select Individual, Business or Organization.
2. Capture contact, referral, engagement and assigned advocate.
3. Record conflict-check and identity-verification status.

Open Clients and choose Add. Select the appropriate client type and enter the name and contact details needed for the engagement. Use business and tax fields only when relevant. Record the referral source, first consultation, engagement status, assigned advocate and conflict-check result. Our fictional client is Asha Mehta. Her contact details use reserved example addresses. Save only necessary personal information; avoid collecting identity documents merely because a field or document category exists. A validation error remains in the form so you can correct it before saving.

### Find, edit and archive clients

1. Search and combine type, engagement and conflict filters.
2. Open a row for Client 360; use Edit to update the profile.
3. Archive inactive profiles; include archived rows to restore.

The client list supports searching and filtering by fields such as client type, engagement, advocate and conflict status. Open the correct record before editing so that similarly named clients are not confused. Client IDs are generated by the application and provide stable links across sheets. Archive is intended for removing inactive profiles from normal lists without treating it as secure erasure. Include archived records when you need to locate or restore one. Archiving does not replace a firm-approved retention and deletion policy.

### Use Client 360 as the relationship hub

1. Review linked cases, hearings, documents and financials.
2. See follow-ups, recent activity and communications together.
3. Create related records from the selected client.

Client 360 collects the relationship history in one place. For Asha Mehta, it shows the property case, upcoming hearings, documents, invoices, payments, follow-ups and recent case activity. Use the buttons within this view to create related records with the client already selected. Check that the selected case belongs to this client before saving. The outstanding amount is derived from invoice balances, not simply the agreed fee entered on a case. Internal access permissions still apply; a client-facing export is a separate, deliberately limited view.

### Create the matter and link the client

1. Cases -> Add, or Create case from Client 360.
2. Capture category, court, number/CNR and opposing parties.
3. Set stage, responsible advocate, priority and status.

Create a case from the Cases module or from Client 360. Link Asha Mehta and enter the fictional title Mehta versus Sunrise Estates. Capture category, court, location, filing details, case number, opposing party and opposing counsel as available. Record a CNR only after verifying it. Choose the responsible advocate, priority, lifecycle stage and status. Save the case and use its generated Case ID for related activities. Do not invent missing court details; uncertain information should remain clearly unverified until checked against an authoritative source.

### Work from the case detail view

1. Check next hearing, stage, status and pending task counts.
2. Add hearings, deadlines, documents, fees and communications.
3. Keep legal strategy separate from client-shared content.

The case detail view is the operational hub for a matter. It presents the next hearing, hearing history, timeline, linked documents, tasks, fees, expenses and communications. Its action buttons preselect the case and client for new records, reducing linking mistakes. In our example the matter is in Proceedings, with a hearing scheduled for the demonstration date. Keep the case status and stage accurate. When marking information as shared, consider the client's actual need to know; sharing a case does not justify exposing privileged strategy or unrelated documents.

### Maintain a meaningful case timeline

1. Cases -> Case Timeline -> select the matter.
2. Review automatic creation/stage-change entries.
3. Add dated notes and supporting document references.

Open the Case Timeline tab and choose the matter. Creation and relevant case changes can appear automatically when timeline automation is enabled. Add dated entries for meaningful developments and link supporting documents where appropriate. A good entry explains what happened, who is responsible and what should happen next. The timeline is a narrative case record; the Audit Log separately records data changes. Correct the underlying record when facts change rather than relying on a timeline note to repair an inaccurate hearing date or fee balance.

### Restricted cases and court verification

1. Use Restricted Access and assigned users deliberately.
2. Check role permissions before distributing the workbook.
3. eCourts opens the official site; it does not synchronize data.

Restricted Access and assignment settings help control visibility through the application. Review them with the staff role matrix, especially for sensitive matters. These controls do not encrypt an Excel workbook or prevent someone with direct filesystem access from opening it. The eCourts action copies the CNR and opens the official portal for manual verification. It is not a live API integration and does not import a verified cause list automatically. Recheck court information before communicating dates or relying on a listing position.

### Schedule and verify the hearing

1. Hearings -> Add; select case and confirmed date.
2. Enter time, court, room, purpose and attending advocate.
3. Mark item/time verified only after checking the official list.

Schedule a hearing against the correct case. Enter its confirmed date, known time, court, courtroom, purpose and attending advocate. Add item number or listing position only if available, and mark listing verification only after checking the official court source. A manually entered time is not a guarantee of when the court will hear the matter. Save and review the linked case's next hearing information. If the date is tentative, explain the uncertainty in notes and verify it before producing a client update.

### Use Today, Upcoming, History and Cause List

1. Today lists current appearances; Upcoming looks ahead.
2. History retains completed, adjourned and past hearings.
3. Cause List groups the chosen date by court; print if needed.

The hearing tabs support daily and forward planning. Today focuses on the selected working day's appearances, Upcoming shows future scheduled hearings, and History preserves earlier or resolved hearings. The Cause List groups a chosen date's hearings by court and can be filtered by advocate and printed. This is your firm's prepared list, not an official listing feed. Reconcile it with the authoritative court cause list, confirm item numbers and record changes promptly. Missing outcomes from past hearings should be resolved rather than ignored.

### Record the outcome and the next date

1. Open Record outcome for the completed appearance.
2. Choose Completed, Adjourned or another valid outcome state.
3. Enter directions, next date and next hearing purpose.

After an appearance, choose Record outcome. Select what actually happened, such as Adjourned, and enter concise directions and notes. In this fictional demonstration, the respondent is directed to file a reply affidavit within four weeks, with a later hearing date. Enter the verified next date and purpose. When next-hearing automation is enabled, saving can create the new hearing and update the case. Check the confirmation rather than assuming it succeeded. If no next date is known, use the appropriate waiting status and follow up.

### Review suggested tasks before creating them

1. Read the extracted task, date and supporting passage.
2. Edit the task/date and deselect unwanted suggestions.
3. Create selected tasks; verify case/client links afterwards.

The post-hearing workflow proposes tasks from the recorded directions. The review panel shows the proposed action, estimated date and supporting passage. Nothing should become a legal commitment merely because the software recognized a phrase. In our example, four weeks is calculated as twenty-eight calendar days from the hearing date, without court holidays, service rules or procedural exclusions. Edit the due date after legal verification and create only the selected tasks. Then confirm the new hearing and the linked task in their respective modules.

### Read the unified calendar

1. View hearings, meetings, filing deadlines and task due dates.
2. Also review fee follow-ups and document expiries.
3. Open an item to inspect its source record.

The calendar combines different kinds of dated work so that you can spot busy days and approaching commitments. Hearings, meetings, filing deadlines, task due dates, invoices, follow-ups and document expiry reminders can appear together. Open an item to inspect its original record before changing it. The calendar is only as complete as the data entered into those modules. A task without a due date will not substitute for a scheduled filing deadline. Review upcoming weeks after each hearing and before allocating staff leave.

### Add meetings/deadlines and export a calendar

1. Calendar -> Events -> Add; choose event type.
2. Link the case/client and enter date, time and location.
3. Export .ics for another calendar; re-export after changes.

Use the Events tab for client meetings, filing deadlines, submissions and other appointments. Select the type, link the matter and enter the date, optional time and location. Add enough notes for the responsible person to act. Calendar export produces an I Calendar file for importing into another calendar application. Treat it as a snapshot, not an ongoing two-way synchronization. If ACMS dates change later, reconcile or replace previously imported events to avoid duplicate appointments or reliance on an obsolete deadline.

### Create linked tasks and manage today's focus

1. Tasks & Activities -> Create task; set client/case, owner and due.
2. Use priority, progress, next action, notes and dependencies.
3. Today's focus is a work list, not the complete task register.

Tasks and Activities retains the daily-focus workflow. Create an actionable task with a clear title, owner, due date, priority and next action, then associate the client and case when relevant. Notes can explain dependencies or evidence required for closure. Today's focus is a selected working list, not every open task in the workbook. Review the complete task register as well as today's cards. Our hearing follow-up task is linked to the Mehta case so it also appears in the case and Client 360 views.

### Find tasks, plan the week and close work

1. Find tasks searches all records, including completed work.
2. Combine owner/status/priority/date filters.
3. Use the week planner; record closure evidence when finished.

Open Find tasks to search across the task register, including completed, closed or cancelled work. Combine text, owner, category, priority, status and date filters to isolate a useful set. Filtering today's tasks is narrower than searching the whole register. Use the week planner to distribute work, and check dependencies before considering a task ready. When work is complete, update status and progress and add closure evidence where required. Refresh from Excel after external edits, and inspect any displayed save error rather than assuming a change persisted.

### Link a document without moving the original

1. Documents -> Add; enter a folder/path and choose Browse.
2. Choose category, case/client, status, tags and access.
3. Keep the original file path available and backed up.

Choose Add in Documents. You can enter a folder or file path and then choose Browse to open the native file picker in that location. If the old location has disappeared, the picker uses the nearest existing parent folder. Select the document on your device, then review the path, title, category and linked case before saving. ACMS stores the path in Excel; it does not copy the original into a document vault. The Windows executable uses native dialogs without needing a separate Python installation. Back up the original document folder.

### Detect a document that moved or disappeared

1. Open a document: ACMS checks whether the linked file exists.
2. Preview/download checks again before opening the file.
3. A missing-file warning offers Locate document to editors.

When you open a document record, ACMS checks its current file path. If someone moved, renamed or physically removed the file, the record shows a missing-file warning with the old location. Preview and Download check again, even if the file disappears while the record is already open. Text and OCR also offer relocation when the source file is missing. Staff with permission to edit documents can use Locate document. A deleted file cannot be recovered from its Excel link alone; select a surviving original or restored backup.

### Locate and save the renamed document

1. Choose Locate document; browse or enter the replacement path.
2. Verify the selected file, then Save.
3. Invalid paths are rejected; cancelling leaves the link unchanged.

Select Locate document from the record. The dialog starts with the existing path so you can see which link is being repaired. Enter the new location or use Browse to pick the renamed file from your device. Check that it is the intended document, then Save. A path that does not point to an existing file is rejected and the old link is retained. Cancelling the native picker does not change the stored record. There is no automatic filesystem scan or filename guessing; you explicitly select the correct replacement.

### Verify the repaired link and preserved history

1. The same document ID now displays the new filename/path.
2. Case/client links, version and custom title remain intact.
3. Filename-derived titles update; path changes are audited.

After saving the new path, the same document record reopens and shows that the file is available. The file path and displayed filename now reflect the selected file. The document ID, client and case links, version number and access settings remain unchanged. A title derived from the old filename follows the renamed file; a meaningful custom title is preserved. The audit log records the path change. Preview, download, text extraction and future client exports use the updated path. Use Upload new version instead when you mean a substantive document revision, not a relocation.

### Preview, version and control sharing

1. Open the record for preview/download and metadata.
2. Use Upload new version to link a revision to the previous record.
3. Access level and Shared with client are separate decisions.

Open a document record to preview or download the linked file and inspect its metadata. Create a new version when a revision needs its own path and history instead of silently replacing the old file. The version chain helps you find earlier records, but you must still preserve the underlying files. Choose access according to role and case sensitivity. A separate shared flag controls inclusion in client-facing information. Review both settings. Document view and download actions are logged, but direct filesystem access remains outside those application controls.

### Extract text and check OCR carefully

1. Open Text / OCR to extract scanned images or document text.
2. Windows uses its installed OCR engine; Mac may use Tesseract.
3. Compare extracted names, amounts and dates with the original.

Use Extract text on a document to obtain searchable text. Text-based PDFs and Word documents differ from image-only scans. On supported Windows systems, the built-in OCR engine can recognize scanned images; recognition languages depend on the installed operating-system language support. Tesseract is another supported option, including on macOS, with a PDF-rendering utility needed for scanned PDFs on that route. OCR can misread dates, case numbers and amounts. Compare important fields against the original and do not treat recognized text as an authenticated court record.

### Generate an editable Word document

1. Templates -> Add standard templates or create your own.
2. Choose the case/client and preview populated placeholders.
3. Edit the draft; generate .docx and perform legal review.

Open Templates and add the standard templates if appropriate. Choose a template, select the correct client or case and preview the populated text. Check every substituted name, address, case number and court. Edit the draft before generating a Word document. Generated files are saved in the ACMS Generated folder beside the workbook and linked in Documents. A template is a starting point, not legal advice or a guarantee of filing compliance. An advocate must review the document before signature, delivery or submission.

### Configure billing before issuing invoices

1. Administration -> Firm: verify firm details and GSTIN.
2. Review currency, tax rate and invoice/receipt prefixes.
3. An agreed case fee does not itself create an invoice.

Before issuing financial documents, open Administration and review the firm's name, address, contact details, tax identifier, currency, tax rate and numbering prefixes. The demonstration uses fictional firm details and illustrative values only. Tax treatment must be checked for your actual circumstances. The agreed fee on a case records the engagement arrangement; it is not automatically the same as the total of issued invoices. Decide how the billing model, advances and milestones should be recorded, then reconcile those records with your professional accounting process.

### Create and verify an invoice

1. Fees & Payments -> Invoices -> Add.
2. Select client/case, billing model, dates, amount and tax.
3. Open Print invoice; inspect totals before sharing.

Create an invoice for the correct client and case. Enter the billing model, description, invoice date, due date, amount and applicable tax. ACMS generates a financial-year-based invoice number according to the configured prefix. Open the saved record and inspect the printable invoice. In our example, a base fee of twenty thousand with illustrative eighteen percent tax gives a total of twenty-three thousand six hundred. Verify the total and tax treatment before sharing. Printing or saving a PDF uses your browser or operating system's print facilities.

### Record payment and inspect the receipt

1. Open the invoice -> Record payment, or add a payment.
2. Enter actual date, amount, method and reference.
3. Verify receipt, paid total, balance and invoice status.

Record money actually received against the right invoice. Enter the payment date, amount, method and bank or transaction reference. A payment must not exceed the invoice balance; correct the underlying information if validation prevents saving. The saved payment receives a receipt number and changes the invoice's paid amount and balance. In the example, a five-thousand payment leaves eighteen thousand six hundred outstanding on the illustrative invoice. Open the receipt and reconcile it with your bank records. A receipt record does not itself initiate a bank transaction.

### Follow outstanding fees and case expenses

1. Outstanding groups balances and identifies overdue invoices.
2. Review client totals; open the source invoice for details.
3. Expenses capture category, amount, payer and billable status.

The Outstanding tab groups unpaid balances by client and highlights overdue invoices. Review due dates and recorded payments before following up with a client. Use Expenses for items such as copying, filing or travel, linking the case and client as appropriate. Record who paid, the date, category, amount and whether the expense is billable. Expense entries do not automatically prove that a reimbursement has been invoiced or paid. Reconcile all financial records periodically and avoid relying on a dashboard total as a substitute for accounting review.

### Record a useful communication history

1. Log calls, meetings, instructions and document requests.
2. Capture date/time, channel, owner and linked matter.
3. Add next action/date; resolve it only when complete.

Communications gives the firm a dated record of calls, meetings, emails, instructions and requests. Link the correct client and case, then record the channel, direction, summary, owner and next action. Use concise factual notes and avoid unnecessary sensitive detail. A document request should say what is needed and when to follow up. Mark the item resolved when the action is complete, not merely when a message has been drafted. The record is a manual operational history rather than an automatic import of every conversation.

### Approve updates before sharing or sending

1. Draft -> advocate review -> Approved -> share/send.
2. Check recipient, attachments, privilege and factual accuracy.
3. Email/WhatsApp opens a composer; verify actual delivery.

Client updates start as drafts and require advocate approval before the application's sharing or sending actions become available. Read the facts against the case and hearing records, check the intended recipient and remove privileged content. The email and WhatsApp actions prepare a message in the relevant application; they are not background delivery integrations. A workflow marker such as Sent is not proof that the external service delivered a message. Confirm actual transmission and handle sensitive attachments using a firm-approved secure channel. No real messages are sent in this training.

### Preview exactly what the client may see

1. Client Portal -> choose the intended client.
2. Review shared cases/docs and approved shared updates.
3. Check invoices, receipts, appointments and document requests.

Open Client Portal and select Asha Mehta. The preview deliberately differs from the internal Client 360 view. It contains permitted shared cases, hearings, documents, approved updates and the client's financial and appointment information. Review the complete preview for the intended recipient and confirm that unrelated clients and privileged strategy are absent. Enable portal access only deliberately. This implementation produces a controlled static export; it is not an authenticated online portal with live messaging, uploads or an internet-facing client login.

### Export and distribute the client package safely

1. Enable portal access; select Export client package.
2. Inspect the generated ACMS_Portal folder and shared files.
3. Send securely; later changes do not revoke exported copies.

After reviewing the preview, export the client package. ACMS writes a folder under ACMS Portal beside the workbook, containing an index page and copies of explicitly shared documents that are available. Inspect the output before sending it. The export is a snapshot: future workbook edits do not update copies already delivered, and removing a sharing flag does not revoke a recipient's saved files. Use secure delivery and an appropriate retention process. Do not host the folder publicly and assume it has authentication or access-control enforcement.

### Filter operational and financial reports

1. Reports -> choose dates, advocate, court, client or case.
2. Apply filters; inspect case, finance and operations sections.
3. Follow missing dates, overdue tasks and unresolved requests.

Reports provides case, financial and operational summaries. Select a date range and optional advocate, court, client or case filters, then Apply. Inspect case category, stage and status distributions, upcoming hearings, missing next dates, collections, balances and operational follow-ups. Different report measures can use different underlying date fields, so reconcile a surprising total with the source records. Reports only reflect entered data and the user's access. They do not certify legal compliance, predict outcomes or replace a financial ledger reviewed by a qualified professional.

### Export and reconcile data responsibly

1. Use Export CSV on the specific report table.
2. Check filters and reconcile a few source records.
3. Treat exported files as confidential standalone copies.

Export CSV from the particular report table you need, rather than distributing the full workbook when a narrow report is sufficient. Confirm the filters and compare several rows with the original records. Open the CSV with suitable spreadsheet import settings so dates and identifiers are not reformatted unexpectedly. An exported file is a separate copy outside ACMS permissions and audit controls. Store and transmit it securely, label its reporting period and dispose of it according to your firm's policy. A later source correction will not update an old CSV.

### Understand the assistant's actual capabilities

1. Built-in mode is local rule-based/extractive processing.
2. Summaries, extraction, search, comparisons and draft templates.
3. No autonomous legal advice, decisions or message sending.

The built-in assistant uses local rules and extractive processing. It can identify patterns such as dates and case numbers, rank source sentences, compare text, search authorized documents and prepare template-based drafts. It is not a locally running large language model and it does not independently research binding law. Outputs can be incomplete or wrong. Sources and confidence indicators are review aids, not legal guarantees. Keep the local engine selected unless your firm has explicitly approved a provider and the confidentiality implications of transmitting the chosen material.

### Extract facts with supporting passages

1. Choose a document or paste text; set the base date.
2. Select Extract; inspect facts, confidence and source quotes.
3. Review proposed tasks and legal deadlines before saving.

Choose a linked document or paste text into Analyze. Set the base date carefully because relative deadlines depend on it. Select Extract to view recognized dates, case numbers, parties, amounts and proposed actions. Our sample order requires a reply affidavit within four weeks. Inspect the supporting passage and the suggested date, then verify the calculation against the original order and applicable rules. Month-based estimates and calendar-day arithmetic cannot establish a legally correct limitation date. Review proposed tasks individually before creating them.

### Summarize, structure notes and search documents

1. Summarize selects salient source sentences.
2. Structure hearing notes proposes outcome/date/directions.
3. Search returns ranked passages from accessible linked files.

Summarize produces an extractive selection of source sentences rather than a guaranteed complete legal analysis. Compare the output with the whole order, including operative clauses and exceptions. Structure hearing notes can propose an outcome, next date, directions and tasks from narrative text. Document search ranks passages in files you are authorized to access; it does not search the internet or every file on your computer. An unreadable or unlinked file may be absent from results, so no search result is not proof that a document or issue does not exist.

### Compare versions and review editable drafts

1. Select older and newer documents to inspect text differences.
2. Prepare drafts using the correct case and draft type.
3. Verify names, law, citations and instructions before approval.

Choose the older and newer document records to compare extracted text. Added and removed passages help locate changes, but extraction errors and layout differences can affect the result. Inspect the original documents before accepting a substantive change. Draft tools can prepare client updates and routine template text using case information. Edit every output, verify names, amounts, legal propositions and any citations, and obtain advocate review. Saving a client update as a draft communication does not approve or send it. No generated draft should be treated as filing-ready without review.

### Add staff and activate PIN sign-in

1. Administration -> Staff -> Add; select an appropriate role.
2. Set active users' PINs before operational use.
3. Once an active PIN exists, staff must sign in.

Add staff records with appropriate roles and active status. Set individual PINs through each staff record before operational use. Once an active staff PIN is configured, sign-in is required; staff without a PIN cannot authenticate. PINs are salted and hashed, and sessions expire after inactivity. This is not multi-factor authentication. Plan recovery and staff-offboarding procedures before relying on the workbook for live practice. The training workbook deliberately contains no credentials, and the demonstration does not bypass an existing sign-in or reveal anyone's PIN.

### Review role and case permissions

1. Six roles separate legal, clerical, accounts and admin work.
2. Inspect the matrix and restricted-case/document rules.
3. Protect workbook/filesystem access as well as app sessions.

The role matrix shows permissions for Firm Administrator, Senior Advocate, Junior Advocate, Clerk, Accounts and Client. Inspect the matrix instead of assuming every role can edit legal or billing information. Restricted cases and document access levels add further application checks. A local Excel-based application cannot establish a secure multi-tenant SaaS boundary merely by labeling records with roles. Anyone with direct access to the workbook or document folder may bypass the browser interface. Protect operating-system accounts, filesystem permissions, devices and backups accordingly.

### Configure reminders and reviewed automation

1. Set hearing days, morning time and other reminder offsets.
2. Review next-hearing, timeline, invoice and task automation.
3. In-app/desktop prompts need the app and browser running.

Administration contains reminder offsets for hearings, meetings, filing deadlines, fees and document expiry. Review them against firm practice rather than accepting illustrative defaults blindly. Automation settings control actions such as creating a next hearing, updating invoice status, adding timeline entries and suggesting tasks. Task suggestions still require confirmation. In-app and permitted desktop notifications depend on the application and browser being active. There is no guaranteed always-on reminder service after ACMS is closed, and email or WhatsApp composer links do not provide automated background notifications.

### Maintain lists, provider settings and the audit log

1. Lists customize categories/stages; retain values in use.
2. AI & OCR controls provider approval and OCR executable paths.
3. Audit Log records changes/access; review it periodically.

Use Lists to maintain configurable categories and other dropdown values. Consider existing records before removing a value. AI and OCR settings show local engine availability and optional provider configuration. Do not enter confidential data into an unapproved provider; keep keys in the configured environment variable rather than workbook notes. Audit Log can be filtered by entity and record to investigate changes or access. It is useful operational history, not a tamper-proof external compliance ledger, because the workbook itself remains editable by people with direct access.

### Back up and recover the whole working set

1. Back up workbook + linked files + required local settings.
2. Protect generated documents, portal exports and OCR caches.
3. Test restoration to a separate folder before an emergency.

A complete backup must include the workbook, original linked documents and the settings needed to reopen them. Generated Word documents, client exports and text caches can also contain confidential information. Protect backups with access controls and encryption appropriate to your firm. Test recovery into a separate folder, check document paths and verify representative clients, cases, hearings and balances. Avoid overwriting a live workbook to test a restore. Workbook records are not automatically encrypted at rest by ACMS, so device and storage protections are essential.

### Troubleshoot without risking client data

1. Inspect visible validation/save errors; do not assume success.
2. Check workbook locks, writable paths and missing linked files.
3. For OCR, inspect language support and engine availability.

If a save fails, read the displayed error, correct the specific issue and verify the record afterward. Common causes include a workbook locked by another application, an unwritable folder, a moved linked document or invalid field values. Refresh after external workbook edits. For OCR problems, inspect the original image, recognition language and configured engine. Avoid sharing real client workbooks or full document text in support messages. Reproduce problems with synthetic data where possible. Installing a compiled release should not require sharing the source project or internal package-mirror settings.

### Shipping binaries: expectations and limitations

1. Distribute the verified release ZIP, not the source folder.
2. Each build reserves a new version shown in the app and EXE.
3. Bundling is not encryption or a reverse-engineering guarantee.

For recipients, distribute the verified compiled release archive, not the development folder or your personal workbook. Each build reserves a new version: the patch number advances automatically unless the maintainer selects a higher major, minor and patch version. The version appears in the application header, Windows executable properties and archive filename. Failed build attempts also consume their reserved number to prevent accidental reuse. A new profile starts with workbook setup and no practice data. Updating an existing installation preserves its user data. Bundling removes loose source files but does not prevent reverse engineering.

### Rehearse the full client-to-follow-up workflow

1. Create a fictional client/case; schedule and resolve a hearing.
2. Review a linked order, suggested task, invoice and payment.
3. Approve an update; preview/export only intended shared data.

Practice in a disposable workbook before introducing live data. Create a fictional client and case, schedule a hearing and record its outcome with a verified next date. Link a synthetic order, inspect text extraction and review one suggested task. Create an illustrative invoice and partial payment, then confirm the balance. Draft a client update, approve it and inspect the client preview before exporting. Review the timeline and audit entries. Finally reopen the workbook and confirm that the records persisted and the linked files remain available.

### Daily close and launch-readiness checklist

1. Verify outcomes, next dates, owners, fees and pending requests.
2. Review sharing, permissions and backups; close safely.
3. Use ACMS to organize work, never to replace advocate judgment.

At the end of the day, reconcile hearing outcomes and next dates, assign outstanding work, record payments and check unresolved document requests. Review newly shared documents and approved updates, then make sure backups are current. Before operational deployment, separately assess authentication, encryption, recovery, confidentiality and compliance requirements; this local implementation does not supply every control in a hosted legal-practice platform. ACMS is a tool for organizing information and reviewed workflows. Professional judgment, authoritative court records and advocate verification remain essential. This completes the detailed ACMS training course.

---

© 2026 Sushant Singh Pawar · ACMS - Advocate Client Management System · Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE).
