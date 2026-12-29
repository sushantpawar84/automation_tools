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

On the first start the studio creates the administrator **`admin`** with a **random one-time password that is printed
once on the server console** (or the value of `STS_ADMIN_PASSWORD`, if set). Sign in, choose a new password (at least 10
characters, not containing the user name, not a common password), then add users under **Administration**. Forgot every
admin password? Run `npm run admin:reset`: it prints a new one-time password for `admin`.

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
| **Test cases** | Every test case gets a unique **test-case id** (`TC001`, `TC002`, …) when it is created, imported, generated or opened without one; the id is shown in the list and the editor, saved in the file and used as the key in test data (a copy gets its own id). Per-service list in execution order: create on the fly, edit, duplicate, delete, reorder, enable/disable (single or bulk), dependencies, variable extraction and assertions. Tick cases (or **Select high & medium confidence**) and use **✓ Mark selected ready** to approve several at once, or **🗑 Delete selected** (with confirmation) to remove them — only generated cases with high or medium confidence and no open problems are marked; the others are reported and must be reviewed individually. Test cases are **files on your computer**: **📂 Open file…** opens a test-case file from any folder (the service is taken from the file), **Save** writes back to the opened/saved file (the first time it asks for a location), **Save as…** writes a copy to a location you choose — only the ticked cases when any are ticked (the open file stays open), otherwise all cases (and switches to the new file). Chrome/Edge show the native Open/Save dialogs; other browsers download the file instead. **Studio Library:** the open test cases of every service are kept for the session (switching services or reloading the page does not lose them). **💾 Save in Studio Library** saves the open cases under a name (asked the first time; later saves update the same item) — opened and imported files are saved there automatically. The Studio Library card lists each saved item (**Open** / **Remove**), and workflow steps can take their test cases from it. It lives in this browser tab's session storage (never on the server) and is cleared on sign-out (with a warning); use **Save** to keep cases in a file. **Discard changes** (next to Save) returns to the cases as last opened or saved; **▶ Run without saving** runs the current, unsaved cases. **Export** downloads the ticked cases (or all). Import a test-case JSON file or SoapUI test steps into one service. |
| **Generate from code** | Deep, multi-layer analysis. Starting at the SOAP entry class — `<prefix><Operation><suffix>`, e.g. `GetBalanceProcessor` with the default naming — (or the REST handler method in a `<prefix>…<suffix>` class, default `…Controller`), the studio follows every call into helper classes, EJB beans behind their interfaces (`X` → `XBean`), inherited methods and data-access code, layer by layer up to the chosen depth. Every `if`/`else`, `switch` case, `catch` block and boolean validation helper becomes a path; boolean helpers are expanded into their individual rules (e.g. `validatePhone` → null / length ≠ 10 / area code `000` / non-digit). Status constants are resolved to the exact response `StatusCode` (`CEBEAN_*` → `StatusMapper` → `StatusWrapper`), uncaught exceptions to SOAP faults or the HTTP status set by Spring exception handlers. Each case gets **synthetic sample data** that triggers its path (fields removed, blanked, set to boundary lengths/values, …), identity/secret fields as `${variables}` that can be added to an environment in one click, the call path and file:line evidence. Paths with the same outcome are merged and impossible combinations removed. When the class has a different name, **Find the class** searches by folder, part of the class name, exact class name and/or code snippets. Operations are analysed one at a time with a progress indicator; **■ Stop generating** cancels the analysis on the server and keeps the suggestions of the operations already finished (*Find the class* searches can be stopped the same way). |
| **Test case editor** | **✨ Fill with sample data** replaces placeholders (`?`) and personal values in any request with synthetic data and `${variables}`. |
| **Workflows** | Every workflow gets a **workflow id** (`WF001`, …), shown in the editor title, next to the file status and in the Test data panel, and saved in the workflow file. **Saved workflows:** every workflow opened from or saved to a file is listed for the session (newest first, **Open** / **Remove**; cleared on sign-out) and can also be picked on the *Run workflow* page; test-case ids are unique within a workflow (a case loaded in several steps keeps one id). Chain test cases of one or more services into an ordered workflow, saved as a **workflow file on your computer** (**+ New workflow**, **📂 Open workflow file…**, **Save workflow**, **Save as…**, **Discard changes** next to Save, **▶ Run without saving**). Each step = one service + a test-case file loaded from your computer (or test cases picked from the **Studio Library**) + the selected cases (the cases are stored in the workflow file, so it is self-contained; a service can appear in several steps). Per selected case choose the **request data**, i.e. how its `${variables}` get their values: *Run time* (the default — the values from the test data when a file is given, otherwise the run pauses and asks for them in a pop-up; it waits until you send or skip the case) or *Random data* (new random values on every run, shaped by the variable name — e-mail, phone, SSN, date of birth, amount, ids, …; credentials keep their test-data or environment value). Values passed between steps are never replaced; tick **Skip** to keep a case in the workflow without running it (reported as *skipped*). **Variables passed between steps** read a value from a case's **request** (the value actually sent, after its own variables are filled in) or **response** (choose *Value from*, then the *Test case*; JSON path, XML element, header or **Variable**: the value one of the case's own `${variables}` had in its request; Variable is only available with *Value from: Request*, and switching between them asks first) and make it available as `${name}` to every later case; values cases already extract are passed on too. Dependencies on a case run by an earlier step of the same file are honoured. **Test data** (see [Test data files](#test-data-files)): `{"WF001": {"TC001": [values]}}`; **✓ Verify data file…** pre-checks a file, **⬆ Upload test data…** maps it onto the workflow (saved with it); attached data that no longer matches (e.g. a case was removed) is flagged. |
| **Run workflow** | One list of workflows to run. **Add a workflow** adds a workflow from *Saved workflows* (opened or saved in this session) or the open one (**▶ Run…** on the Workflows page adds it for you). Per workflow choose when it **starts** — the first **now** or **at a time**, every later one **right after the previous** has finished or not before **its own time** — its **environment** (the default is pre-selected) and **if a test fails**; reorder (↑/↓) or remove it; optionally **stop when a workflow has failed test cases**. **Clicking a workflow** opens a pop-up with its preview: every case by step and test-case id, how it gets its data (Run time with test-data values or a pop-up, or Random data), what will happen, and — once it has run — the live results. **Test data:** one file for the whole list, keyed by workflow id (`{"WF001": {...}, "WF002": {...}}`); **✓ Verify data file…** and **⬆ Upload test data…** check each workflow of the list against its own section (problems are listed with the workflow and test-case id), a workflow without a section uses the data saved with it, and sections for workflows that are not in the list are reported and ignored. **▶ Run** / **🕒 Schedule** hands the list to the server, which runs the workflows one after another (also when the page is closed). **Runs and schedules** shows each workflow's state, progress, result, results pop-up and report, with **Cancel**. A *Run time* case without test data opens the *Enter data for this test case* pop-up while the page is open (send or skip); in a workflow that starts at a set time nobody can answer, so such cases use the environment's values or are blocked with the reason. Schedules live in the studio's memory and are lost when it restarts. |
| **Run tests** | **Saved test cases:** pick any test cases saved in the Studio Library (opened files, imports, *Save in Studio Library*) and run them. Test data uploaded for a set of test cases is kept with it for the session — switching sets, leaving the page or reloading keeps it; it goes away only with **Remove test data** (or uploading new data) or on sign-out. Preview what will run, be skipped or be blocked (and why); choose environment and failure policy (continue / stop); **Service URL**: defaults to the URL set for the service in the chosen environment and can be changed for that run from a drop-down (URLs of other environments and the service definition) or typed as a custom http(s) URL — the environment itself is not changed and the report shows the URL used; warnings for data-changing requests; live progress and cancel. **Run-time values:** when the selected cases use `${variables}`, you are asked for their values before the run starts (pre-filled from the environment). Each variable has a **Random** button that fills random data shaped by its name (e-mail, phone, date, amount, …; click again for a new value, or type over it), and **Random for all** fills every variable except credentials and sessions; random values are not remembered for the next run. Each variable also has a **Skip** switch; skipped or empty values fall back to the environment, and cases that still lack a value are reported as blocked. Run-time values are used for that run only, never saved, and sensitive ones (passwords, tokens, sessions, …) are masked in reports; the report lists which variables were supplied. **Test data** (see [Test data files](#test-data-files)): `{"testCases": {"TC001": [values]}}`; **✓ Verify data file…** pre-checks a file, **⬆ Upload test data…** applies it — the values fill the `${variables}` of each case for that run, and those variables are not asked for when the run starts. |
| **Reports** | Overall graphical dashboard (donut + per-service bars, data-table alternative), pass rate = passed ÷ executed (N/A when nothing executed), filterable drill-down to masked requests/responses and assertion results, run history, HTML and JSON export. |
| **Environments** | **Default environment:** **★ Set as default** marks one environment as the default; it is pre-selected on *Run tests* and *Run workflow*, where **★ Make default** changes it too (saved for the user right away). **Codebase directory** (the linked directory is shown in a locked field; **Delink codebase directory** asks for confirmation, then clears and enables the field so a new directory can be linked; it is checked for `.java` files in the background with a progress bar, counts, elapsed time, estimated time left and a Cancel button, then saved for the current user), the **service class naming** (SOAP and REST class prefix/suffix used by *Generate from code*; **Save class naming** applies changes), endpoint per service and variables. Use `env:NAME` for secrets — the value is read from the server's environment variable `NAME`, never shown in the UI and masked in reports. |
| **My account** | Shows the signed-in user and role; change the password (signs out the user's other sessions); sign out. |
| **Administration** *(administrators only)* | **Users:** add users with a temporary password, edit user name, display name and role, reset a password (temporary again, signs the user out), delete users (with all their data). The last administrator cannot be demoted or deleted, and administrators cannot delete themselves. **All projects:** every user's projects with owner, services and operations; rename, delete, or **Open** them as their owner. **Act as** switches the whole studio to a user's data (a banner and the top bar show whose data you are working on; **⇦ Switch back to *admin*** in the top bar, always visible, or **Back to my data** in the banner returns to your own data and the Administration page). |

Variables can be used in bodies, headers and REST paths as `${name}` (SoapUI-style `${#Project#name}` also works).


### Step-specific workflow variables

Click **Configure variables** on the destination step to open its variable pop-up. **Variable name**, the first
field, is populated from the `${variables}` in that step's selected test cases. Add one or more mappings, choose
any earlier **From step**, its test case and the request/response value to read. The destination step is fixed;
choose the destination test case when the name appears in several cases. Each mapping stays on one horizontal
line with its delete button last; narrower screens scroll inside the mapping area. **Apply variables** updates
the workflow draft; **Cancel** (or Escape) leaves it unchanged. Save the workflow file to persist the mappings.

In **Variables passed between steps**, select **From step** (number and service), its **Test case**, and
**To step** plus **Destination test case**. The mapping identifies that occurrence of the case, not just its service
or test-case id. For example, map `homeId` and `username` from step 1's request to step 2, and separately map
`homeId` from step 3's request and `SessionId` from its response to step 4, even when steps 1 and 3 use the same case.
The destination request must contain the corresponding `${name}` placeholder.

Repeated names are allowed for different destinations; two mappings to the same destination/name are rejected.
Targets must run after their sources. Reordering preserves the selected step identities (invalid ordering is reported);
removing or replacing either step removes its mappings. A missing source value blocks the destination instead of
reusing another step's value. **All later cases** retains the original run-wide behavior and is the default for older
files. Do not mix it with a targeted mapping of the same name.

### Live Studio Library test cases in workflows

Steps chosen from the **Studio Library** stay linked to that saved set. After editing a case on **Test cases**,
click **Save in Studio Library** (or **Save** for a file already linked to the library). The open workflow and
pending **Run workflow** list refresh automatically, including repeated uses of the set. Unsaved test-case edits
do not propagate. Step selections, request-data/skip options, readable test-case ids, attached test data and
variable mappings are preserved; new cases appear unselected. If an edit invalidates a mapping or attached test
data, normal save/run validation explains what to fix rather than deleting that configuration.

Deleted library cases keep their embedded workflow copies and mappings, with a warning. Restore the cases in
the library or explicitly deselect/replace the workflow cases. Missing library sets leave workflows usable with
their embedded copies. Older workflows without a link are linked only when a single library set matches the
service, set name and all case identities.

Refreshed workflows are **unsaved changes** until you save the workflow file. Saved workflow entries remain file
snapshots and refresh against the library when opened or added to the run list; files on disk and schedules already
submitted to the server are never changed automatically. Discarding workflow edits still uses the latest saved
library cases while their link is available.

### Application themes

The **Theme** dropdown follows **Sign out** on the right of the header (wrapping below on small screens):

- **Neon Console**: the original dark neon theme.
- **Soothing Breeze**: calm blue and teal.
- **Retro Dotmatrix Printer Style**: monospaced ink on striped continuous-feed paper.
- **Vibrant Eco (Tamed)**: restrained forest greens and warm natural accents.
- **Light Flash Theme**: bright white, crisp blue and yellow accents, without flashing animation.
- **Beach Feel**: warm sand, seafoam surfaces and ocean-blue accents.

The choice is stored in this browser and restored when the signed-in application loads. Removed themes reset to
**Neon Console** with a notice. Theme changes do not affect workflows, test data or user accounts.

## Test data files

Test data is a JSON file on your computer that gives each test case values for its **`${variables}`**. Cases are
addressed by their **test-case id**; the values of a case are a list that maps **in order** onto the case's distinct
`${name}` placeholders, in the order they first appear in the REST path, the headers and the body (SOAP header,
body and even inside CDATA). A request with 6 elements but 10 placeholders therefore takes 10 values. Values **passed
from one test case to another** (test-case extractions and the workflow's *Variables passed between steps*, from a
request or a response, e.g. a session token) are filled by the run: they are never part of the list, never asked for at run time and rejected
if given in test data, whatever the order of the cases. When such a value cannot be available (it is taken from a case
that runs later, from the same case, or the source case did not return it), the workflow preview warns and the case is
reported as blocked with the reason. Open **Data layout** in the *Test data* panel to see the variables of every case in order; **⬇ Download template**
writes a file with one empty value per variable (samples: [docs/testCase_sample.json](docs/testCase_sample.json),
[docs/workflow_sample.json](docs/workflow_sample.json)). Test-data values apply to that case only and take precedence
over the environment; variables filled by the test data are **not asked for** when the run starts.

For step-specific mappings, these exclusions apply only to the destination occurrence. Other occurrences, including
the source request, can still take that name from test data or a run-time prompt. If the same test case is used in
several steps, its data list includes the variables needed by any occurrence; mapped destinations ignore those
test-data values and use their selected source instead.

**What a workflow's data file contains** (checked by **✓ Verify data file…** and **⬆ Upload test data…**, every problem
named with its test-case id):

1. **No entry for a test case whose *Request data* is *Random data*** — it gets new random values on every run. An entry
   for it is rejected ("its Request data is “Random data”… Remove "TC002" from the file, or set its Request data to “Run time”").
2. **No value for a variable passed from the request or response of another test case** — the run fills it.
3. **An entry for every *Run time* test case** that still has variables after 1 and 2, with exactly those values in
   order. A missing entry is rejected ("no data in the file. Its Request data is “Run time”…", with the values it needs).
   Skipped cases need no entry. The template and the data layout follow the same rules.

Test cases (*Run tests* page):

```json
{
  "testCases": {
    "TC001": ["Data 1", "Data 2"],
    "TC002": ["Data 1", "Data 2", "Data 3"]
  }
}
```

Workflows (*Workflows* and *Run workflow* pages) — keyed by the workflow id; one file can hold several workflows, only
the open workflow's section is used:

```json
{
  "WF001": { "TC001": ["Data 1", "Data 2"], "TC002": ["Data 1", "Data 2", "Data 3"] },
  "WF002": { "TC004": ["Data 1", "Data 2"] }
}
```

**✓ Verify data file…** pre-checks a file without applying it and shows a per-test-case report (OK / problem / unknown id
/ no data); **Use this data** then applies it. **⬆ Upload test data…** runs the same checks and applies nothing when a
problem is found. Every problem names the test-case id, for example:

- `TC008 ("User"): value 4 for ${age} must be a number or true/false (it stands without quotes in the JSON request), but it is "forty" (text).`
- `TC007 ("SSO login"): 9 value(s) given, but the test case has 10 variable(s) — too few. Give exactly 10 value(s) in this order: 1. ${baseHomeID}, 2. ${adminUser}, …`
- `TC009: there is no test case with this id in "Payments".`
- `The file has no data for the workflow WF003 ("Pay flow"). It contains: WF001, WF002.`

Values may be text, numbers or true/false; lists, objects and null are rejected. A placeholder that stands without
quotes in a JSON request (`"age": ${age}`) must get a number or true/false. Cases without data in the file take their
variables from the environment or the run-time prompt (listed as a warning).

## Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `STS_ALLOWED_HOSTS` | `*` (all hosts) | Optional restriction of the hosts the studio may contact for WSDLs and test requests: comma-separated `host`, `host:port` or `*.domain` (the domain and its sub-domains) entries. Every redirect hop is re-checked, and host names are resolved and checked before connecting. Loopback (`127.0.0.0/8`, `::1`), link-local/cloud-metadata (`169.254.0.0/16`, `fe80::/10`), `0.0.0.0/8` and multicast addresses are **never** contacted unless that exact host (e.g. `127.0.0.1:4010`) is listed here — `*` does not allow them. |
| `STS_BLOCK_PRIVATE_NETWORKS` | `false` | `true` also refuses private network addresses (`10/8`, `172.16/12`, `192.168/16`, `100.64/10`, `fc00::/7`) unless the exact host is listed in `STS_ALLOWED_HOSTS`. |
| `STS_ENV_VARIABLES` | *(empty — none)* | Server environment variables that environments may read with `env:NAME` (comma-separated names, or prefixes ending in `*`, e.g. `QA_SECRET_*`). Anything else is refused when environments are saved and when runs start, so users cannot read the server's own settings or secrets. |
| `STS_ADMIN_PASSWORD` | *(random)* | One-time password of the first administrator (and of `npm run admin:reset`); at least 8 characters. Without it a random password is printed once. |
| `STS_PORT` / `STS_HOST` | `4173` / `0.0.0.0` | Listening address. The server accepts connections from other machines by default (`http://<server-name>:4173`); set `STS_HOST=127.0.0.1` to restrict it to this machine. |
| `STS_DATA_DIR` | `./data` | Folder of the database `sts.db` (users, sessions, settings, projects, environments and run reports). Test cases, workflows and test data are never stored here — they are files on the users' computers. |
| `STS_SESSION_HOURS` | `12` | Sign-in sessions expire after this many hours without activity. |
| `STS_SESSION_MAX_HOURS` | `72` | A session ends after this many hours however active it is; the user signs in again. |
| `STS_SECURE_COOKIES` | `false` | Set to `true` when users reach the studio over HTTPS (e.g. through a TLS reverse proxy), so the session cookie is only sent over HTTPS. |
| `STS_SOURCE_ROOTS` | *(empty)* | Optional administrator preset of the folders scanned by *Generate from code* (`;`-separated), used for every user who has not linked a codebase directory; a directory a user links in the UI takes precedence. |
| `STS_WORKSPACE_ROOT` | `..` (the folder that contains the studio) | Base for relative paths when no codebase directory is linked (once linked, relative folders in *Find the class* are resolved against the codebase directory). Relative paths cannot climb out of it. |
| `STS_CODEBASE_ROOTS` | *(empty)* | Extra folders (`;`-separated) inside which non-administrators may link their codebase directory, besides `STS_WORKSPACE_ROOT` and `STS_SOURCE_ROOTS`. |
| `STS_RESTRICT_FOLDERS` | *(non-admins)* | Where codebase directories may be linked. By default **non-administrators** are limited to `STS_CODEBASE_ROOTS`, `STS_WORKSPACE_ROOT` and `STS_SOURCE_ROOTS`; `1` applies the limit to administrators too; `0` lifts it. *Find the class* and *analyse a class* always stay inside the user's own codebase directory. |
| `STS_REQUEST_TIMEOUT_MS` | `30000` | Per-request timeout. |
| `STS_MAX_RESPONSE_BYTES` / `STS_MAX_IMPORT_BYTES` | 5 MB / 15 MB | Size limits. |

> Settings are read from environment variables because creating `config\settings.json` and `tsconfig*.json`
> files is blocked by the organisation's content exclusion policy; type-check options therefore live in `package.json`.

## Security measures

* Sign-in required for the whole API. Passwords are hashed with scrypt (salted); session tokens are random, stored only
  as SHA-256 hashes and sent in an `HttpOnly`, `SameSite=Strict` cookie. Sessions expire when idle and after
  `STS_SESSION_MAX_HOURS` in any case; changing the password ends every session (this browser gets a new one).
* Sign-in throttling kept in the database: 5 failures lock the user name and 20 lock the client address, with the wait
  doubling up to an hour; failures are logged. Passwords: at least 10 characters, no common passwords, not the user name.
  The first administrator gets a random one-time password (no fixed default).
* Every database query is scoped to the user of the request, so users can never read or change another user's data.
  Only administrators may act on behalf of another user (`X-STS-Act-As`), manage users or touch other users' projects.
* XML with a DTD/entity declaration is rejected (XXE protection), also when hidden behind comments; size and nesting limits apply. Imports never execute scripts or send requests.
* Outbound requests (WSDL retrieval and test execution, including redirects): allow-list, no `file:` URLs, no credentials
  in URLs, TLS verification never disabled, and SSRF protection — loopback, link-local/cloud-metadata and similar
  addresses are refused after DNS resolution, and the connection goes to the checked address (no DNS rebinding).
* `env:NAME` environment values only read server variables an administrator allows (`STS_ENV_VARIABLES`).
* Code search and analysis stay inside the user's own codebase directory (symbolic links resolved); non-administrators can only link folders the administrator allows.
* Request field paths never touch inherited object properties (no prototype pollution); at most 5 runs in progress per user.
* Helmet security headers with a strict CSP (`script-src 'self'`), CSRF protection (custom header + same-origin check), `Cache-Control: no-store` on the API, JSON-only bodies with limits.
* Safe file names for test-case files; every save is a single database transaction, so a failed save never corrupts the previous version.
* Credentials/tokens/passwords, `env:` secret values, sensitive run-time values and values extracted under sensitive names are masked in stored runs, assertion messages, the UI and exports.
* The findings of the latest security review and their fixes are listed in [SECURITY-REVIEW.md](SECURITY-REVIEW.md).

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
workflow files, per-case random data / data entered at run time / skip, test-case and workflow ids, test-data templates,
pre-verification and mapping errors (workflows and test cases), keyboard use and axe WCAG 2.x A/AA checks, sign-in and forced password change, user management, acting as a user, and
per-user class naming, schedules of several workflows. Global setup signs in as the first admin (`STS_ADMIN_PASSWORD` of the E2E studio), replaces its one-time password and shares the new session.

**UI E2E with a screenshot report:** `powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite full -Headed`
runs the suite in a visible Chrome window and writes `e2e-screenshot-report\index.html` (opened at the end): every test
in order with its result and full-page screenshots of each checked screen and of its final screen. The screenshots are
also attached to the Playwright HTML report (`playwright-report\index.html`).

**Workflow module only:** `powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite workflow -Headed` runs
every test of the Workflows and Run workflow pages (editor, steps, variables from a request or response, test data,
saved list, preview, run-time pop-ups, runs and schedules), plus the import and environment tests they build on, and
writes the report to `e2e-workflow-report\index.html`.

**After an update:** a browser tab keeps running the studio version it loaded. When the studio is updated (UI rebuilt or
server restarted with a new build), open tabs show *"A new version of Service Test Studio is available"* with a
**Reload now** button, so checks and messages are never those of an older version.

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
