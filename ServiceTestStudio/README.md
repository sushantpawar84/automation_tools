# Service Test Studio

Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE.
Licensed under Apache-2.0. See [LICENSE](LICENSE).

A web UI for importing, authoring, running and reporting **SOAP and REST service tests**. It works with any SoapUI
project, WSDL/REST URL and (optionally) Java service code base.

* **Frontend:** React 19 + TypeScript, bundled with Vite (no inline scripts; strict Content-Security-Policy).
* **Backend:** Node.js (≥ 22.18, runs TypeScript directly) + Express 5 + Helmet. It parses SoapUI/WSDL files safely,
  stores test-case files, executes requests and produces reports.
* **Storage:** a single-file SQLite database (`data\sts.db`, built into Node.js via `node:sqlite` — no extra install)
  holding users, sessions and every user's data.
* **Multi-user:** sign-in with two roles. **Users** work only on their own code settings, environments, projects,
  test cases, workflows and reports. **Administrators** also manage users and roles, manage every user's projects, and
  can **act as** any user to work on their behalf.
* **Tests:** Node unit tests and a Playwright UI regression suite with axe-core accessibility checks.

## Quick start

> Setting up on a new machine? Follow the step-by-step guide in **[SETUP.md](SETUP.md)**.

```powershell
cd C:\tools\ServiceTestStudio
npm install                                       # public npm registry (default)
# .\scripts\npm-nexus.ps1 install                 # fallback if the public registry is unreachable (uses NEXUS_USERNAME / NEXUS_PASSWORD)
npm run build
# $env:STS_ALLOWED_HOSTS = "*.example.com"        # optional: restrict the hosts the studio may call (default: all)
npm start                                         # http://127.0.0.1:4173
```

On the first start the studio creates the administrator **`admin`** with the one-time password **`admin`**. Sign in,
choose a new password, then add users under **Administration**. Forgot every admin password? Run `npm run admin:reset`
to restore the one-time default for `admin`.

For development with hot reload run `npm run dev:server` and `npm run dev:client` (http://localhost:5173) in two terminals.

Dependencies are installed from the public npm registry (`.npmrc`). If it cannot be reached, `scripts\npm-nexus.ps1`
runs any npm command against the Nexus registry instead (override the URL with `NEXUS_NPM_REGISTRY`). It reads
`NEXUS_USERNAME`/`NEXUS_PASSWORD` from the environment and writes them only to a temporary npm config that is deleted afterwards.

## Using the UI

| Page | What you can do |
|---|---|
| **Sign in** | Every user signs in first. A temporary password (the default admin's, or one set by an administrator) must be replaced before anything else can be done. Sessions expire after `STS_SESSION_HOURS` of inactivity. |
| **Get started** | Guided five-step workflow. Until the user links a code base, the page asks for the **codebase directory** (the folder with the services' Java source) and the **service class naming** (SOAP/REST class prefix and suffix, default `…Processor` / `…Controller`); every other tab except *Environments*, *My account* and *Administration* stays disabled until it is set. |
| **Projects** | Import a SoapUI project (`*.xml`) with a preview of services, operations, request examples, SoapUI test cases and unsupported items; duplicate detection. Add a service from a URL: a SOAP service from a **WSDL URL** (imports/includes are resolved; editable request templates are generated from the schema) or a REST resource from a **REST URL** (one operation per chosen HTTP method; `{name}` path parameters are kept). |
| **Services** | Search/filter SOAP operations and REST resources; view example requests; create a test case from any request. **+ Load service from URL** loads a service directly from a WSDL URL or a REST URL without leaving the page. |
| **Test cases** | Per-service list in execution order: create on the fly, edit, duplicate, delete, reorder, enable/disable (single or bulk), dependencies, variable extraction and assertions. Tick cases (or **Select high & medium confidence**) and use **✓ Mark selected ready** to approve several at once, or **🗑 Delete selected** (with confirmation) to remove them — only generated cases with high or medium confidence and no open problems are marked; the others are reported and must be reviewed individually. Test cases are **files on your computer**: **📂 Open file…** opens a test-case file from any folder (the service is taken from the file), **Save** writes back to the opened/saved file (the first time it asks for a location), **Save as…** writes a copy to a location you choose — only the ticked cases when any are ticked (the open file stays open), otherwise all cases (and switches to the new file). Chrome/Edge show the native Open/Save dialogs; other browsers download the file instead. **Studio Library:** the open test cases of every service are kept for the session (switching services or reloading the page does not lose them). **💾 Save in Studio Library** saves the open cases under a name (asked the first time; later saves update the same item) — opened and imported files are saved there automatically. The Studio Library card lists each saved item (**Open** / **Remove**), and workflow steps can take their test cases from it. It lives in this browser tab's session storage (never on the server) and is cleared on sign-out (with a warning); use **Save** to keep cases in a file. **Discard changes** (next to Save) returns to the cases as last opened or saved; **▶ Run without saving** runs the current, unsaved cases. **Export** downloads the ticked cases (or all). Import a test-case JSON file or SoapUI test steps into one service. |
| **Generate from code** | Deep, multi-layer analysis. Starting at the SOAP entry class — `<prefix><Operation><suffix>`, e.g. `GetBalanceProcessor` with the default naming — (or the REST handler method in a `<prefix>…<suffix>` class, default `…Controller`), the studio follows every call into helper classes, EJB beans behind their interfaces (`X` → `XBean`), inherited methods and data-access code, layer by layer up to the chosen depth. Every `if`/`else`, `switch` case, `catch` block and boolean validation helper becomes a path; boolean helpers are expanded into their individual rules (e.g. `validatePhone` → null / length ≠ 10 / area code `000` / non-digit). Status constants are resolved to the exact response `StatusCode` (`CEBEAN_*` → `StatusMapper` → `StatusWrapper`), uncaught exceptions to SOAP faults or the HTTP status set by Spring exception handlers. Each case gets **synthetic sample data** that triggers its path (fields removed, blanked, set to boundary lengths/values, …), identity/secret fields as `${variables}` that can be added to an environment in one click, the call path and file:line evidence. Paths with the same outcome are merged and impossible combinations removed. When the class has a different name, **Find the class** searches by folder, part of the class name, exact class name and/or code snippets. Operations are analysed one at a time with a progress indicator; **■ Stop generating** cancels the analysis on the server and keeps the suggestions of the operations already finished (*Find the class* searches can be stopped the same way). |
| **Test case editor** | **✨ Fill with sample data** replaces placeholders (`?`) and personal values in any request with synthetic data and `${variables}`. |
| **Workflows** | Chain test cases of one or more services into an ordered workflow, saved as a **workflow file on your computer** (**+ New workflow**, **📂 Open workflow file…**, **Save workflow**, **Save as…**, **Discard changes** next to Save, **▶ Run without saving**). Each step = one service + a test-case file loaded from your computer (or test cases picked from the **Studio Library**) + the selected cases (the cases are stored in the workflow file, so it is self-contained; a service can appear in several steps). Per selected case choose the **request data**: *As saved* (plus test data), *Random data* (new random values of the same shape — digits stay digits, letters keep their case, dates stay dates, `${variables}` and true/false are kept — on every run) or *Enter at run time* (the run pauses and shows a pop-up with the request fields; it waits until you send or skip the case); tick **Skip** to keep a case in the workflow without running it (reported as *skipped*). **Variables passed between steps** read a value from a case's response (JSON path, XML element or header) and make it available as `${name}` to every later case; values cases already extract are passed on too. Dependencies on a case run by an earlier step of the same file are honoured. **Test data:** **⬇ Download template** writes a test-data file with every request field of the selected cases (by step) and the workflow's run-time variables; fill in your values and **⬆ Upload test data…** to map it onto the workflow (saved with it). A file made for another workflow, or naming a step, case, field or variable the workflow does not have, is rejected with every problem listed; attached data that no longer matches (e.g. a case was removed) is flagged. |
| **Run workflow** | Runs the open workflow (saved or not — unsaved changes are used and the report says so; **📂 Open another workflow file…** loads one from your computer). Choose environment and failure policy (stop by default), optionally upload other test data for this run only, preview every case by step with its request-data mode and test-data values, start, answer the *Enter data for this test case* pop-up when the run waits, follow live results, cancel, and open the report (the run records the workflow and test-data file names). |
| **Run tests** | Preview what will run, be skipped or be blocked (and why); choose environment and failure policy (continue / stop); **Service URL**: defaults to the URL set for the service in the chosen environment and can be changed for that run from a drop-down (URLs of other environments and the service definition) or typed as a custom http(s) URL — the environment itself is not changed and the report shows the URL used; warnings for data-changing requests; live progress and cancel. **Run-time values:** when the selected cases use `${variables}`, you are asked for their values before the run starts (pre-filled from the environment). Each variable has a **Skip** switch; skipped or empty values fall back to the environment, and cases that still lack a value are reported as blocked. Run-time values are used for that run only, never saved, and sensitive ones (passwords, tokens, sessions, …) are masked in reports; the report lists which variables were supplied. **Test data:** download a template with every request field of the open test cases, fill in values and upload it; the values replace the saved request values for that run (data for other test cases, unknown fields or variables are rejected with a message). |
| **Reports** | Overall graphical dashboard (donut + per-service bars, data-table alternative), pass rate = passed ÷ executed (N/A when nothing executed), filterable drill-down to masked requests/responses and assertion results, run history, HTML and JSON export. |
| **Environments** | **Codebase directory** (the linked directory is shown in a locked field; **Delink codebase directory** asks for confirmation, then clears and enables the field so a new directory can be linked; it is checked for `.java` files in the background with a progress bar, counts, elapsed time, estimated time left and a Cancel button, then saved for the current user), the **service class naming** (SOAP and REST class prefix/suffix used by *Generate from code*; **Save class naming** applies changes), endpoint per service and variables. Use `env:NAME` for secrets — the value is read from the server's environment variable `NAME`, never shown in the UI and masked in reports. |
| **My account** | Shows the signed-in user and role; change the password (signs out the user's other sessions); sign out. |
| **Administration** *(administrators only)* | **Users:** add users with a temporary password, edit user name, display name and role, reset a password (temporary again, signs the user out), delete users (with all their data). The last administrator cannot be demoted or deleted, and administrators cannot delete themselves. **All projects:** every user's projects with owner, services and operations; rename, delete, or **Open** them as their owner. **Act as** switches the whole studio to a user's data (a banner shows whose data you are working on; **Back to my data** returns). |

Variables can be used in bodies, headers and REST paths as `${name}` (SoapUI-style `${#Project#name}` also works).

## Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `STS_ALLOWED_HOSTS` | `*` (all hosts and IP addresses) | Optional restriction of the hosts the studio may contact for WSDLs and test requests: comma-separated `host`, `host:port` or `*.domain` (the domain and its sub-domains) entries; `*` allows everything. Every redirect hop is re-checked. |
| `STS_PORT` / `STS_HOST` | `4173` / `0.0.0.0` | Listening address. The server accepts connections from other machines by default (`http://<server-name>:4173`); set `STS_HOST=127.0.0.1` to restrict it to this machine. |
| `STS_DATA_DIR` | `./data` | Folder of the database `sts.db` (users, sessions, settings, projects, environments and run reports). Test cases, workflows and test data are never stored here — they are files on the users' computers. |
| `STS_SESSION_HOURS` | `12` | Sign-in sessions expire after this many hours without activity. |
| `STS_SECURE_COOKIES` | `false` | Set to `true` when users reach the studio over HTTPS (e.g. through a TLS reverse proxy), so the session cookie is only sent over HTTPS. |
| `STS_SOURCE_ROOTS` | *(empty)* | Optional administrator preset of the folders scanned by *Generate from code* (`;`-separated), used for every user who has not linked a codebase directory; a directory a user links in the UI takes precedence. |
| `STS_WORKSPACE_ROOT` | `..` (the folder that contains the studio) | Base for relative paths when no codebase directory is linked (once linked, relative folders in *Find the class* are resolved against the codebase directory). Relative paths cannot climb out of it; full paths to any folder are accepted. |
| `STS_RESTRICT_FOLDERS` | `false` | `true` limits *Find the class* and the codebase directory to folders inside `STS_WORKSPACE_ROOT`, including full paths. |
| `STS_REQUEST_TIMEOUT_MS` | `30000` | Per-request timeout. |
| `STS_MAX_RESPONSE_BYTES` / `STS_MAX_IMPORT_BYTES` | 5 MB / 15 MB | Size limits. |

> Settings are read from environment variables because creating `config\settings.json` and `tsconfig*.json`
> files is blocked by the organisation's content exclusion policy; type-check options therefore live in `package.json`.

## Security measures

* Sign-in required for the whole API. Passwords are hashed with scrypt (salted); session tokens are random, stored only
  as SHA-256 hashes and sent in an `HttpOnly`, `SameSite=Strict` cookie. Five failed sign-ins lock the user name for a minute.
* Every database query is scoped to the user of the request, so users can never read or change another user's data.
  Only administrators may act on behalf of another user (`X-STS-Act-As`), manage users or touch other users' projects.
* XML with a DTD/entity declaration is rejected (XXE protection); size and nesting limits apply. Imports never execute scripts or send requests.
* Outbound allow-list for WSDL retrieval and test execution, including redirects; no `file:` URLs, no credentials in URLs, TLS verification is never disabled.
* Helmet security headers with a strict CSP (`script-src 'self'`), CSRF protection (custom header + same-origin check), `Cache-Control: no-store` on the API, JSON-only bodies with limits.
* Safe file names for test-case files; every save is a single database transaction, so a failed save never corrupts the previous version.
* Credentials/tokens/passwords and `env:` secret values are masked in stored runs, the UI and exports.

## Performance with many users

* SQLite runs in WAL mode: reads never wait for writes, and every query uses a prepared statement and an index on the user.
* Password hashing runs on the Node.js thread pool, so sign-ins do not block other users' requests.
* Run history lists are read from a compact summary column instead of loading every full run.
* Java source indexes are cached per codebase directory and class naming and shared by all users who link the same
  folder; at most 8 are kept (least recently used are dropped), so memory stays bounded. A user's index is warmed in the
  background when they sign in or link a directory.

`npm audit` reports policy notices for quarantined *other* versions/licences and one moderate Express
(`proxy-addr`) flag; the studio binds to localhost and keeps `trust proxy` disabled. Review these under your
organisation's dependency policy before wider deployment.

## Training material

For new users and trainers, [`docs/training`](docs/training) contains:

* **`Service-Test-Studio-Tutorial.mp4`** (about 9¾ minutes, about 17 MB, with chapter markers). It is a captioned,
  **narrated** screen recording with soft background music that ducks under the voice. It covers the whole application: the roles and navigation pattern, the administrator's first sign-in
  and user management, a user's full workflow (link code → import → services → test cases → environments →
  generate → run → reports → workflows → my account), and an administrator using *All projects* and *Act as*.
* **`Service-Test-Studio-Training.pptx`** (27 slides). The same content as an animated deck: each screen is
  shown with numbered highlight boxes and steps that animate in, plus speaker notes for trainers.

Both are generated from the real application, so they can be refreshed after UI changes:

```powershell
npm run build
node tutorial/record.ts                                   # drives a throw-away demo studio, ~9 min (real time)
pip install pillow python-pptx imageio-ffmpeg numpy       # once
python tutorial/build.py                                  # writes the MP4 and PPTX to docs/training
```

The narration is spoken offline by a built-in Windows voice (`tutorial/speak.ps1`; choose another with
`TUTORIAL_VOICE`, e.g. `Microsoft David Desktop`). Where a sentence is longer than the gap before the next action, the
video pauses on the current frame so the voice and the screen stay in sync. The music is synthesised by `build.py`,
so there are no licensing concerns.

The recording uses its own database (`.tutorial-data`), the mock services and a copy of the sample Java sources.
Set `TUTORIAL_SPEED=0.05` for a quick dry run that only checks the script still matches the UI.

## Tests

```powershell
npm test               # type-check + build + unit tests + Playwright UI regression
npm run test:unit      # parser, URL policy, assertions, masking, dependency cycles, summary maths, users/roles/data isolation, request fields, random data, test-data mapping
powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite full     # build + Full E2E regression (every test)
powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite sanity   # build + Sanity E2E (tests tagged @sanity)
npm run test:e2e       # Playwright UI regression (requires `npm run build` first); test:e2e:sanity for the sanity subset
npx playwright show-report   # open the HTML report of the last UI run
```

The UI suite starts a local mock SOAP/REST/WSDL server (`tests/mock-server.ts`) and the studio with an isolated
data folder (`.e2e-data`), using a synthetic SoapUI project and synthetic Java sources (`tests/fixtures`). The browser's
native Open/Save dialogs are replaced by in-memory files (`tests/e2e/files.ts`). It covers
the requirement acceptance scenarios: import & duplicates (AC-01),
WSDL services (AC-02), test-case import (AC-03), saving to / opening from files, Save As, Discard changes and running
without saving (AC-04), ordering, dependencies, enable/disable
and failure policies (AC-05), distinct outcomes incl. cancellation and transport errors (AC-06), source-based generation
(AC-07), report counts/chart/export (AC-08), security and masking (AC-09), responsive layouts at 320/768/1280 px (AC-10),
workflow files, per-case random data / data entered at run time / skip, test-data templates and mapping errors (workflows
and test cases), keyboard use and axe WCAG 2.x A/AA checks, sign-in and forced password change, user management, acting as a user, and
per-user class naming. Global setup signs in as the default admin, replaces its one-time password and shares the session.

Playwright uses the installed **Google Chrome** (`PW_CHANNEL=chrome`); Microsoft Edge automation is blocked by group
policy on this machine (remote debugging and headless mode are disabled by the administrator).

## Current limitations

* A test case is a single request; multi-step flows are modelled as ordered cases with dependencies and extracted variables.
* SoapUI assertions, Groovy scripts, property transfers and other non-request steps are listed but not executed; imported steps become drafts.
* Authentication is via headers/variables (e.g. `Authorization: Bearer ${token}`); WS-Security signing, client certificates and OpenAPI import are not yet implemented.
* Users are managed inside the studio (no LDAP/SSO). Run the server over HTTPS (e.g. behind a TLS reverse proxy with `STS_SECURE_COOKIES=true`) when people sign in from other machines.
* `env:NAME` secrets are read from the server's environment, so they are shared by all users of one server.
* Generated suggestions come from static analysis of the Java source text, not from running the code. Conditions on backend state (database rows, configuration, external systems) are listed as preconditions rather than set automatically; reflection, dependency injection configured outside the code, and library code without source in the workspace are not followed. Every generated case is a draft until reviewed.

## Generated folders

`node_modules/`, `dist/`, `data/`, `.e2e-data/`, `test-results/` and `playwright-report/` are generated and should not be committed.
