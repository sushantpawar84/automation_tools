# Advocate Client Management System (ACMS)

## Product Requirements and Feature Blueprint

**Target market:** Indian independent advocates and small-to-medium law firms (initial assumption)  
**Product vision:** Manage clients, cases, hearings, documents, deadlines, fees, and communication in one secure practice-management platform.  
**Priority legend:** P0 = MVP; P1 = next release; P2 = advanced.

## 1. Modules and Priorities

| Module | Priority | Goal |
|---|---|---|
| Client Management | P0 | Complete client profiles and history |
| Case/Matter Management | P0 | Track cases from consultation to closure |
| Court Hearing Management | P0 | Record hearings, outcomes, and next dates |
| Document Management | P0 | Securely organize legal files |
| Calendar and Reminders | P0 | Manage hearings, deadlines, and meetings |
| Fees and Payments | P0 | Track invoices, receipts, and outstanding fees |
| Client Communication | P1 | Record conversations and updates |
| Tasks and Activities | P1 | Track follow-ups and responsibilities |
| Client Portal | P1 | Controlled client self-service |
| Reports and Analytics | P1 | Operational and financial visibility |
| AI Legal Assistant | P2 | Drafting, extraction, and summarization support |
| Firm and Staff Management | P2 | Multi-user assignment and access control |

## 2. Client Management (P0)

### Requirements
- Create, view, edit, search, and archive client profiles with unique Client IDs.
- Capture name, relevant parent/spouse name, phone, WhatsApp, email, addresses, city, state, PIN, and alternate contact.
- Support individual, business, and organization clients; capture company, occupation, business address, and GST details when applicable.
- Track identity-verification status without collecting unnecessary identity documents.
- Record referral source, first consultation date, assigned advocate, engagement status, and conflict-check status.
- Link each client to multiple cases, documents, meetings, communications, invoices, and payments.
- Provide a **Client 360°** view: active/closed cases, upcoming hearings, pending documents, outstanding fees, recent activity, and follow-ups.

## 3. Case/Matter Management (P0)

### Requirements
- Generate an internal Case ID and link each case to a client.
- Capture title, category, description, opposite party, opposite counsel, filing date, case number, CNR (where applicable), court, location, bench/judge when available, responsible advocate, priority, stage, status, and next hearing date.
- Support configurable categories: civil, criminal, family, property, consumer, corporate, labour, taxation, arbitration, cheque dishonour, writ petitions, and other.
- Support configurable lifecycle: Consultation → Engagement → Preparation → Filing → Proceedings → Order/Judgment → Appeal (if applicable) → Closure.
- Record a chronological case timeline with dates, actions, notes, documents, and responsible users.
- Keep an audit trail of status and assignment changes.
- Allow one client to have multiple cases and each case to have multiple hearings, documents, tasks, and invoices.

## 4. Court Hearing Management (P0)

### Requirements
- Capture case, court, hearing date/time if known, courtroom, item number, purpose, attending advocate, outcome, next date, notes, and order sheet.
- Support hearing statuses: Scheduled, Completed, Adjourned, Cancelled, Awaiting Next Date.
- Display daily and upcoming hearing lists, grouped or filtered by date, court, and advocate.
- Allow advocates to record hearing outcomes and schedule follow-up actions.
- Flag missing next-hearing dates and overdue hearing follow-ups.
- Provide daily cause-list preparation; show official listing time/item position only when verified.
- Investigate permitted integration/import options for eCourts and relevant court portals; do not assume public APIs exist.

## 5. Document Management (P0)

### Requirements
- Upload, preview, download, tag, search, and version case/client documents.
- Support PDF, DOCX, and common image formats.
- Categorize documents such as vakalatnama, affidavit, petition, written statement, evidence, notice, agreement, court order, judgment, identity document, correspondence, and receipt.
- Restrict access by firm, role, case, and document-sharing permission.
- Support document templates with client/case field population and editable output.
- Add document expiry reminders and scanned-document OCR in later iterations.
- Maintain document activity and access logs.

## 6. Calendar, Tasks, and Reminders (P0/P1)

### Requirements
- Show hearings, client meetings, filing deadlines, submissions, fee follow-ups, and appointments in a calendar.
- Create tasks with title, case/client link, owner, due date, priority, status, notes, and attachments.
- Configure reminders through in-app notifications and email; optionally SMS and WhatsApp with appropriate consent/integration.
- Suggested configurable defaults: hearings at 3 days, 1 day, and same-day morning; meetings at 1 hour; filing deadlines at 7 days; fees at 3 days before due date.
- Suggest tasks from hearing notes, subject to advocate review and confirmation.
- Provide overdue, due-today, and upcoming task views.

## 7. Fees and Payment Management (P0)

### Requirements
- Support consultation, per-hearing, fixed-case, milestone, retainer, and hourly billing models.
- Record agreed fees, invoices, receipts, payments, outstanding balances, due dates, payment methods, and case expenses.
- Generate downloadable invoices and receipts with configurable numbering and applicable tax treatment.
- Display monthly collections, outstanding amounts, overdue invoices, and case/client-wise billing.
- Example: agreed fee ₹50,000; received ₹20,000; outstanding ₹30,000 (illustrative only).

## 8. Client Communication (P1)

### Requirements
- Maintain a dated communication timeline of calls, meetings, emails, client instructions, document requests, and follow-ups.
- Allow manual notes and controlled imports/integrations for messaging channels.
- Generate editable client updates based on verified case/hearing data.
- Require advocate approval before sending case updates or sensitive information.
- Track communication owner, channel, time, linked case, and next action.

## 9. Client Self-Service Portal (P1)

### Requirements
- Give authenticated clients access only to explicitly shared cases and information.
- Show approved case status, hearing dates, progress updates, shared documents, document requests, invoices, payment history, appointments, and secure messages.
- Keep internal legal strategy, privileged notes, unshared documents, other clients' records, and internal billing discussions private.
- Support controlled file upload and notification preferences.

## 10. Reports and Analytics (P1)

### Requirements
- Dashboard KPIs: active cases, today's hearings, pending tasks, and outstanding fees.
- Case reports: by category, court, advocate, status, closure, upcoming hearing, and missing next date.
- Finance reports: invoiced, collected, overdue, expenses, and client/case balances.
- Operations reports: overdue tasks, missing documents, upcoming deadlines, and unresolved client requests.
- Filter reports by date, advocate, court, client, and case; export when authorized.

## 11. AI Legal Assistant (P2)

### Candidate Capabilities
- Summarize petitions, court orders, and judgments.
- Prepare editable drafts of notices and routine documents.
- Extract dates, parties, case numbers, and proposed tasks from uploaded documents.
- Compare document versions and provide natural-language search over authorized case files.
- Draft client-friendly updates and structure hearing notes.

### Mandatory Safeguards
- Show supporting source passages and confidence/uncertainty where appropriate.
- Require advocate verification of extracted facts, legal deadlines, citations, and proposed actions.
- Do not autonomously make legal decisions or send sensitive communications.
- Do not send confidential client material to unapproved AI providers.

## 12. Firm and Staff Management (P2)

### Requirements
- Support independent advocates and firms with multiple users.
- Roles: Firm Administrator, Senior Advocate, Junior Advocate, Clerk, Accounts, and Client.
- Assign cases/tasks, share calendars, and control permissions by role and case.
- Separate administrative, legal, and billing access where appropriate.
- Enforce firm-level tenant isolation for a multi-tenant SaaS product.

## 13. Security, Privacy, and Compliance (Cross-Cutting, P0)

- Multi-factor authentication and secure session management.
- Role-based and case-level authorization, with least-privilege defaults.
- Encryption in transit and at rest; secure document links.
- Audit logs for important data changes, document access, and sharing.
- Backups, recovery procedures, retention policies, and secure deletion.
- Data minimization, privacy notices, and consent controls.
- Assess applicable Indian data-protection requirements and professional confidentiality rules before launch; obtain qualified legal review.
- Apply secure coding, vulnerability testing, and dependency monitoring.

## 14. Dashboard and Navigation

### Home Dashboard
- KPI cards: Active Cases, Today's Hearings, Pending Tasks, Outstanding Fees.
- Daily work: today's/tomorrow's hearings, deadlines, pending client responses, documents awaiting submission.
- Case monitoring: recently updated cases, cases requiring attention, missing hearing dates, recent court orders.
- Financial overview: outstanding fees, current-month receipts, overdue invoices.
- Quick actions: Add Client, Create Case, Schedule Hearing, Upload Document, Record Payment, Create Task.
- **Daily Advocate Briefing:** a consolidated actionable view of hearings, deadlines, follow-ups, and pending work.

### Proposed Navigation
```text
Dashboard
Clients
  All Clients | Add Client | Client 360°
Cases
  All Cases | Create Case | Active | Closed | Case Timeline
Hearings
  Today | Upcoming | History | Cause List
Calendar & Tasks
Documents
  Case Documents | Client Documents | Templates
Fees & Payments
  Invoices | Receipts | Outstanding Fees | Expenses
Communications
Client Portal
Reports
AI Assistant
Administration
  Staff | Roles & Permissions | Notifications | Audit Logs
```

## 15. Suggested Technical Architecture

| Layer | Recommendation |
|---|---|
| Frontend | React + TypeScript |
| Backend | Java + Spring Boot |
| Database | PostgreSQL |
| Authentication | Keycloak / Spring Security |
| Document storage | AWS S3 or equivalent |
| Search | PostgreSQL full-text search initially |
| Jobs | Spring Scheduler / Quartz |
| Notifications | Email, optional SMS/WhatsApp Business Platform |
| Reporting | Apache POI / PDF generation |
| AI | Controlled LLM integration with authorized document retrieval |
| Deployment | Docker + AWS |
| Observability | OpenTelemetry + Grafana |

**Architecture approach:** Begin with a modular monolith separated into Client, Case, Hearing, Document, Billing, Task, Notification, and Identity/Access modules. Consider service decomposition only when justified by scale or team boundaries.

## 16. Delivery Roadmap (Indicative)

| Phase | Scope | Estimated Duration |
|---|---|---|
| Phase 1: MVP | Clients, cases, hearings, documents, calendar, basic billing, essential security | 8–12 weeks |
| Phase 2 | Tasks, notifications, communications, reporting | 4–6 weeks |
| Phase 3 | Client portal, multi-advocate features, approved integrations | 6–8 weeks |
| Phase 4 | AI assistant, OCR, advanced automation | 6–10 weeks |

Estimates are provisional for a small team and require refinement after design, staffing, and compliance review. Testing, security, and access controls begin in Phase 1.

## 17. Product Differentiators

1. **Daily Advocate Briefing:** Today's hearings, tasks, and deadlines in one place.
2. **Client 360°:** Relationship, case, fee, and communication history.
3. **Case Timeline:** Chronological case activity with supporting documents.
4. **Post-Hearing Workflow:** Turn hearing outcomes into reviewed tasks.
5. **Smart Document Organizer:** Searchable, permission-controlled legal files.
6. **Client Update Generator:** Advocate-approved communication drafts.
7. **AI Court Order Analyzer:** Proposed dates and tasks for human verification.

## 18. Core Data Relationships

```text
Client (1) -> (many) Cases
Case (1) -> (many) Hearings
Case (1) -> (many) Documents
Case (1) -> (many) Tasks
Case (1) -> (many) Communications
Case (1) -> (many) Invoices
Invoice (1) -> (many) Payments
Firm (1) -> (many) Users [multi-firm deployment]
```

**Guiding principle:** Client → Case → Activities. Associate hearings, documents, tasks, payments, communications, and deadlines with the appropriate case and client.

## 19. Open Product Decisions

1. **Primary users:** Independent advocates, small firms (2–10 advocates), large firms, or all.
2. **Delivery platform:** Web, mobile, or both.
3. **Business model:** Personal application, firm-specific application, commercial SaaS, or AI-first legal-tech product.
4. **Court coverage:** Specific states/courts or pan-India; confirm available official integration mechanisms.
5. **Initial scope:** Confirm MVP priorities, billing rules, supported languages, and hosting/data-residency requirements.

---

*This document is a feature-level requirements baseline, not a final legal compliance opinion or implementation specification. Detailed user stories, acceptance criteria, data schema, UI wireframes, and nonfunctional targets should be finalized after the open product decisions are resolved.*

---

© 2026 Sushant Singh Pawar · ACMS - Advocate Client Management System · Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE).
