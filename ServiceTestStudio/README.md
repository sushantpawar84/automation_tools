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
| **Test cases** | Per-service list in execution order: create on the fly, edit, duplicate, delete, reorder, enable/disable (single or bulk), dependencies, variable extraction and assertions. Tick cases (or **Select high & medium confidence**) and use **✓ Mark selected ready** to approve several at once, or **🗑 Delete selected** (with confirmation) to remove them — only generated cases with high or medium confidence and no open problems are marked; the others are reported and must be reviewed individually. **Save** writes to the open file; **Save as…** writes a copy — only the ticked cases when any are ticked (the open file stays open), otherwise all cases (and switches to the new file). Save as offers **Studio library** or **Choose location…**, which opens the browser's native Save dialog (Chrome/Edge) to write the file to any folder; a copy is always kept in the studio library so it can be reopened, run and used in workflows, and later **Save**s update both. **Export** downloads the ticked cases (or all). Conflicts with external changes are detected. Import a test-case JSON file or SoapUI test steps into one service. |
| **Generate from code** | Deep, multi-layer analysis. Starting at the SOAP entry class — `<prefix><Operation><suffix>`, e.g. `GetBalanceProcessor` with the default naming — (or the REST handler method in a `<prefix>…<suffix>` class, default `…Controller`), the studio follows every call into helper classes, EJB beans behind their interfaces (`X` → `XBean`), inherited methods and data-access code, layer by layer up to the chosen depth. Every `if`/`else`, `switch` case, `catch` block and boolean validation helper becomes a path; boolean helpers are expanded into their individual rules (e.g. `validatePhone` → null / length ≠ 10 / area code `000` / non-digit). Status constants are resolved to the exact response `StatusCode` (`CEBEAN_*` → `StatusMapper` → `StatusWrapper`), uncaught exceptions to SOAP faults or the HTTP status set by Spring exception handlers. Each case gets **synthetic sample data** that triggers its path (fields removed, blanked, set to boundary lengths/values, …), identity/secret fields as `${variables}` that can be added to an environment in one click, the call path and file:line evidence. Paths with the same outcome are merged and impossible combinations removed. When the class has a different name, **Find the class** searches by folder, part of the class name, exact class name and/or code snippets. Operations are analysed one at a time with a progress indicator; **■ Stop generating** cancels the analysis on the server and keeps the suggestions of the operations already finished (*Find the class* searches can be stopped the same way). |
| **Test case editor** | **✨ Fill with sample data** replaces placeholders (`?`) and personal values in any request with synthetic data and `${variables}`. |
| **Workflows** | Chain saved test cases of one or more services into an ordered workflow. Each step = one service + one saved test-case file + the selected cases (a service can appear in several steps). **Variables passed between steps** read a value from a case's response (JSON path, XML element or header) and make it available as `${name}` to every later case; values cases already extract are passed on too. Dependencies on a case run by an earlier step of the same file are honoured. Test cases must be created and saved first. |
| **Run workflow** | Pick a saved workflow, environment and failure policy (stop by default), preview every case by step, start, follow live results, cancel, and open the report (the run records the workflow name). |
| **Run tests** | Preview what will run, be skipped or be blocked (and why); choose environment and failure policy (continue / stop); warnings for data-changing requests; live progress and cancel. **Run-time values:** when the selected cases use `${variables}`, you are asked for their values before the run starts (pre-filled from the environment). Each variable has a **Skip** switch; skipped or empty values fall back to the environment, and cases that still lack a value are reported as blocked. Run-time values are used for that run only, never saved, and sensitive ones (passwords, tokens, sessions, …) are masked in reports; the report lists which variables were supplied. |
| **Reports** | Overall graphical dashboard (donut + per-service bars, data-table alternative), pass rate = passed ÷ executed (N/A when nothing executed), filterable drill-down to masked requests/responses and assertion results, run history, HTML and JSON export. |
| **Environments** | **Codebase directory** (the linked directory is shown in a locked field; **Delink codebase directory** asks for confirmation, then clears and enables the field so a new directory can be linked; it is checked for `.java` files in the background with a progress bar, counts, elapsed time, estimated time left and a Cancel button, then saved for the current user), the **service class naming** (SOAP and REST class prefix/suffix used by *Generate from code*; **Save class naming** applies changes), endpoint per service and variables. Use `env:NAME` for secrets — the value is read from the server's environment variable `NAME`, never shown in the UI and masked in reports. |
| **My account** | Shows the signed-in user and role; change the password (signs out the user's other sessions); sign out. |
| **Administration** *(administrators only)* | **Users:** add users with a temporary password, edit user name, display name and role, reset a password (temporary again, signs the user out), delete users (with all their data). The last administrator cannot be demoted or deleted, and administrators cannot delete themselves. **All projects:** every user's projects with owner, services and operations; rename, delete, or **Open** them as their owner. **Act as** switches the whole studio to a user's data (a banner shows whose data you are working on; **Back to my data** returns). |

Variables can be used in bodies, headers and REST paths as `${name}` (SoapUI-style `${#Project#name}` also works).

## Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `STS_ALLOWED_HOSTS` | `*` (all hosts and IP addresses) | Optional restriction of the hosts the studio may contact for WSDLs and test requests: comma-separated `host`, `host:port` or `*.domain` (the domain and its sub-domains) entries; `*` allows everything. Every redirect hop is re-checked. |
| `STS_PORT` / `STS_HOST` | `4173` / `127.0.0.1` | Listening address. The server binds to localhost by default; set `STS_HOST=0.0.0.0` so other people can reach it from their machines. |
| `STS_DATA_DIR` | `./data` | Folder of the database `sts.db` (users, sessions, settings, projects, test-case files, environments, workflows and runs). |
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
npm run test:unit      # parser, URL policy, assertions, masking, dependency cycles, summary maths, users/roles/data isolation
npm run test:e2e       # Playwright UI regression (requires `npm run build` first)
npx playwright show-report   # open the HTML report of the last UI run
```

The UI suite starts a local mock SOAP/REST/WSDL server (`tests/mock-server.ts`) and the studio with an isolated
data folder (`.e2e-data`), using a synthetic SoapUI project and synthetic Java sources (`tests/fixtures`). It covers
the requirement acceptance scenarios: import & duplicates (AC-01),
WSDL services (AC-02), test-case import (AC-03), Save/Save As/conflicts (AC-04), ordering, dependencies, enable/disable
and failure policies (AC-05), distinct outcomes incl. cancellation and transport errors (AC-06), source-based generation
(AC-07), report counts/chart/export (AC-08), security and masking (AC-09), responsive layouts at 320/768/1280 px (AC-10),
keyboard use and axe WCAG 2.x A/AA checks, sign-in and forced password change, user management, acting as a user, and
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
