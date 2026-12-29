# Service Test Studio – Setup Guide

Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE.
Licensed under Apache-2.0. See [LICENSE](LICENSE).

Step-by-step instructions for setting up Service Test Studio (STS) on a new machine. You can install the studio
in any folder, either next to your service code or somewhere else. STS is a multi-user application: one person
installs and runs the server, everyone else signs in from a browser.

> New to the studio? Watch the tutorial video or go through the training deck in [`docs/training`](docs/training).

**Steps at a glance**

1. [Check the prerequisites](#step-1--check-the-prerequisites)
2. [Get the studio files](#step-2--get-the-studio-files)
3. [Install the dependencies](#step-3--install-the-dependencies)
4. [Configure (optional)](#step-4--configure-optional)
5. [Build and start](#step-5--build-and-start)
6. [First sign-in and user setup](#step-6--first-sign-in-and-user-setup)
7. [Link your code (every user)](#step-7--link-your-code-every-user)
8. [Verify the installation](#step-8--verify-the-installation)
9. [Run the automated tests (optional)](#step-9--run-the-automated-tests-optional)

Also see: [Moving your data](#moving-your-data) · [Updating](#updating) · [Troubleshooting](#troubleshooting)

## Windows release packages

Every release is published as two Windows x64 ZIPs in
[Service Test Studio builds](https://github.com/sushantpawar84/builds_tutorials/tree/main/Service_Test_Studio/builds).
Both contain the Node.js 24 runtime, the server bundled and minified into `app\sts.mjs` (no TypeScript sources and no
`node_modules`) and the built UI. **Nothing has to be installed: no Node.js, npm, build or IIS.**
The source-install steps below are an alternative for development.

| Package | Use it for | Start |
|---|---|---|
| `STS_<version>_windows_x64_standalone.zip` | One person on their own computer | Double-click **`Start-STS.bat`**: the studio starts on `http://127.0.0.1:4173` (this computer only) and the browser opens. Keep the window open; **Ctrl+C** stops it. |
| `STS_<version>_windows_x64_server.zip` | A shared web server for a team | Edit **`STS-Server-Settings.cmd`** (port, data folder, HTTPS cookies, allowed hosts), then right-click **`Install-STS-Service.bat` > Run as administrator**, or double-click **`Start-STS-Server.bat`** to run it in a console. |

1. Verify the ZIP against its `.sha256` file (`Get-FileHash -Algorithm SHA256 <zip>`), then extract the whole ZIP to
   a writable folder (for the server package a permanent one, e.g. `C:\ServiceTestStudio`).
2. Sign in as `admin` with the one-time password printed in the window (server task: in `logs\sts-server.log`) and
   choose your own password.

**Server package details.** The bundled Node.js server is the web server and listens on all interfaces
(`STS_HOST=0.0.0.0`, port 4173). `Install-STS-Service.bat` registers the scheduled task *Service Test Studio*, which
runs as SYSTEM at every system start (no time limit, restarts after a failure), writes to `logs\sts-server.log`, and
opens the port in Windows Firewall. `Restart-STS-Service.bat` applies changed settings, and `Uninstall-STS-Service.bat`
removes the task and the firewall rule but keeps the data. For HTTPS, put a TLS reverse proxy (IIS ARR, nginx, a load
balancer, …) in front and set `STS_SECURE_COOKIES=1`. Every `STS_*` setting in this guide can be added to
`STS-Server-Settings.cmd`. Environment variables that are already set take precedence.

**Both packages.** The first start creates a fresh `data\sts.db` next to the launcher (server package: `STS_DATA_DIR`).
Packages never contain development databases, credentials or test results. To update, stop the studio (server:
`Uninstall-STS-Service.bat`), extract the new version separately, and move the `data` folder into it (or keep
`STS_DATA_DIR` outside both). Then start it again (server: `Install-STS-Service.bat` in the new folder). Back up the
database first, and never run two releases against the same database. To recover the admin password, run **`Reset-Admin.bat`**.
The packages are unsigned. Supported systems follow Node.js 24: Windows 10 / Server 2016 or newer.

### Release automation (maintainers)

The independent [STS release workflow](../.github/workflows/sts-release.yml) runs on pushes to `main` that change
STS or its workflow, and via **Actions > Service Test Studio Windows releases > Run workflow**. It has three jobs:

1. **Reserve release version.** Reads the latest `sts-vX.Y.Z` tag, adds 1 to the patch number, and pushes the new tag
   on the built commit to reserve it (if a concurrent run took the number, the next one is tried). The version in
   `ServiceTestStudio/package.json` is the minimum: raise major or minor there to start a new series (e.g. `0.3.0`).
   Every run, and every **Re-run all jobs**, gets a new version. *Re-run failed jobs* keeps the reserved one.
2. **Build and test.** Type-check/build, unit tests and the sanity E2E suite. It then builds both packages with
   `scripts/build-release.mjs` and checks each extracted package through its own `.bat` launcher (no Node.js on `PATH`):
   contents (minified bundle only), health and version, UI assets, admin sign-in, `Reset-Admin.bat`, and for the
   server package installing, using and removing the auto-start task.
3. **Publish.** Verifies the checksums and versions, then commits the four files to `Service_Test_Studio/builds` on
   `main` of `builds_tutorials`. Existing versions and unrelated files are kept.

Publishing runs only for `main`. Builds started on other branches still reserve a version and keep their packages
as run artifacts (30 days). Archives must stay below 95 MiB, GitHub's per-file limit.

One-time publishing setup:

1. Create a dedicated SSH deploy-key pair. Add its public key to `sushantpawar84/builds_tutorials` under
   **Settings > Deploy keys**, with **Allow write access** enabled.
2. Store its private key as the `STS_BUILDS_SSH_KEY` Actions secret in `sushantpawar84/automation_tools`.
   The workflow tolerates a missing final newline or CRLF line endings, and prints the key fingerprint to compare with
   the deploy key. Never commit either key.
3. Ensure destination `main` branch rules allow that deploy key to push, and that no tag ruleset blocks the workflow
   from pushing `sts-v*` tags in `automation_tools`.

For a local build on Windows x64 (the version must not exist yet):

```powershell
npm ci
npm run build:release -- 0.2.1
npm run test:release -- dist\STS_0.2.1_windows_x64_standalone.zip 0.2.1
npm run test:release -- dist\STS_0.2.1_windows_x64_server.zip 0.2.1
```

Packaging downloads the official Node.js license from GitHub. Running the packages needs no network access except
for the services you test. `npm run build` clears `dist`, so copy local archives elsewhere before the next build.

---

## Step 1 – Check the prerequisites

Open a **PowerShell** terminal and check each item:

| Requirement | Version / notes | Check with |
|---|---|---|
| Windows 10/11 + PowerShell | Windows PowerShell 5.1 or PowerShell 7 | `$PSVersionTable.PSVersion` |
| Node.js | **22.18 or later** (24 LTS recommended). Node must run `.ts` files directly, so older versions will not work. | `node -v` |
| npm | Installed with Node.js | `npm -v` |
| Network access to an npm registry | The public registry `https://registry.npmjs.org/`, **or** a Nexus/private registry as a fallback (see step 3) | `npm ping` |
| Google Chrome | Only needed for the automated UI tests (`npm run test:e2e`) | – |
| Java source code (optional) | A local checkout of the service code, needed only for *Generate from code* | – |

If Node.js is missing or too old, install the LTS version from <https://nodejs.org/> (or with
`winget install OpenJS.NodeJS.LTS`), then **open a new terminal** and check `node -v` again.

> You do not need Java, Maven, SoapUI or a database server. STS reads the Java sources and the SoapUI project XML
> files directly, and stores its data in a single SQLite database file that Node.js handles itself.

---

## Step 2 – Get the studio files

1. Copy or clone the `ServiceTestStudio` folder to the new machine, e.g. `C:\tools\ServiceTestStudio`.
2. **Do not copy** these generated folders: `node_modules`, `dist`, `test-results`, `playwright-report`, `.e2e-data`.
3. Copy `data\` only if you want to bring the users and all their projects, environments and
   run history along (see [Moving your data](#moving-your-data)). Without it, the studio starts with only the default administrator.
4. Open a terminal in the folder:

   ```powershell
   cd C:\tools\ServiceTestStudio
   ```

Example layouts (both work):

```text
Layout A – next to the code                   Layout B – separate folder
C:\repos\my-product\                          C:\tools\ServiceTestStudio\      ← the studio
 ├─ my-service\src\...                         C:\repos\my-product\             ← the code
 ├─ soapui-projects\*.xml                       ├─ my-service\src\...
 └─ ServiceTestStudio\   ← the studio           └─ soapui-projects\*.xml
```

In both layouts each user links the code from the browser after signing in (step 7).

---

## Step 3 – Install the dependencies

### 3a. Public npm registry (default)

`.npmrc` points to the public registry, so a normal install is enough:

```powershell
npm install
```

If this succeeds, go to [step 4](#step-4--configure-optional).

### 3b. Fallback: Nexus registry (when the public registry cannot be reached)

Use this if `npm install` fails with network, proxy, `ETIMEDOUT`, `ECONNREFUSED`, `403` or certificate errors.

1. Set your Nexus credentials once as **User** environment variables. Skip this if they already exist
   (`[Environment]::GetEnvironmentVariable('NEXUS_USERNAME','User')`):

   ```powershell
   [Environment]::SetEnvironmentVariable('NEXUS_USERNAME', '<your user>', 'User')
   [Environment]::SetEnvironmentVariable('NEXUS_PASSWORD', '<your password or token>', 'User')
   ```

2. Optional: if your Nexus npm repository has a different URL from the default in `scripts\npm-nexus.ps1`, set it:

   ```powershell
   [Environment]::SetEnvironmentVariable('NEXUS_NPM_REGISTRY', 'https://<your-nexus>/repository/<npm-repo>/', 'User')
   ```

3. **Open a new terminal** in the studio folder and install through the script:

   ```powershell
   .\scripts\npm-nexus.ps1 install
   ```

   If PowerShell blocks the script, run
   `powershell -ExecutionPolicy Bypass -File .\scripts\npm-nexus.ps1 install` instead.

The script:

* reads the credentials from the Process, User or Machine environment;
* passes the Nexus URL to npm for that one command (`.npmrc` is not changed);
* writes the credentials to a temporary npm config, which it deletes when npm exits;
* sets `NODE_USE_SYSTEM_CA=1`, so a corporate root certificate in the Windows certificate store is trusted.

Never put credentials in `.npmrc` or in any project file. `.npmrc` sets `replace-registry-host=always`, so the
download URLs in `package-lock.json` follow whichever registry you use.

> You do **not** need `npx playwright install`. The UI tests use the installed Google Chrome.

---

## Step 4 – Configure (optional)

The defaults work for most setups. All settings are environment variables. Set them in the terminal before
`npm start`, or put them in a start script (see [step 5](#step-5--build-and-start)).

| Variable | Default | When to change it |
|---|---|---|
| `STS_PORT` / `STS_HOST` | `4173` / `0.0.0.0` | Change the port if 4173 is taken. The default host lets other users open the studio from their own machines (`http://<server-name>:4173`) once the port is allowed in the Windows firewall; set `STS_HOST=127.0.0.1` to accept connections from this machine only. |
| `STS_DATA_DIR` | `./data` | Folder of the database file `sts.db` that holds users, sessions and all users' data. |
| `STS_SESSION_HOURS` | `12` | Users are signed out after this many hours without activity. |
| `STS_SECURE_COOKIES` | `false` | Set to `true` when users reach the studio over HTTPS (e.g. behind a TLS reverse proxy). |
| `STS_ALLOWED_HOSTS` | `*` (all hosts) | Set only to restrict the hosts the studio may call for WSDLs and test runs. Use comma-separated `host`, `host:port` or `*.domain` entries, e.g. `*.example.com,10.1.2.3:8443`. Loopback (`127.0.0.1`, `localhost`), link-local/cloud-metadata (`169.254.x.x`) and multicast addresses are never called unless that exact host is listed (e.g. a service on this machine: `127.0.0.1:8080`). |
| `STS_BLOCK_PRIVATE_NETWORKS` | `false` | Set to `true` to also refuse private network addresses (10.x, 172.16–31.x, 192.168.x) unless the exact host is listed in `STS_ALLOWED_HOSTS`. |
| `STS_ENV_VARIABLES` | *(none)* | Server environment variables that environments may read with `env:NAME`, e.g. `QA_SVC_PASSWORD,QA_SECRET_*`. No other server variable can be read. |
| `STS_ADMIN_PASSWORD` | *(random)* | One-time password of the first administrator; without it a random one is printed once at the first start. |
| `STS_CODEBASE_ROOTS` | *(empty)* | Extra folders in which non-administrators may link their codebase directory (besides `STS_WORKSPACE_ROOT` and `STS_SOURCE_ROOTS`). |
| `STS_SESSION_MAX_HOURS` | `72` | A sign-in session ends after this many hours however active it is. |
| `STS_SOURCE_ROOTS` | *(empty)* | Optional. Pre-links Java source folders (`;`-separated) for every user who has not linked their own codebase directory, so they can skip that step. A directory a user links takes precedence for that user. |
| `STS_WORKSPACE_ROOT` | `..` (the folder that contains the studio) | Base for relative paths while no codebase directory is linked, and the limit for `STS_RESTRICT_FOLDERS`. Once a directory is linked, relative folders typed in *Find the class* are resolved against it. |
| `STS_RESTRICT_FOLDERS` | *(non-admins)* | By default non-administrators can link a codebase directory only inside `STS_CODEBASE_ROOTS`, `STS_WORKSPACE_ROOT` or `STS_SOURCE_ROOTS`; `1` applies this to administrators too, `0` lifts it. *Find the class* always stays inside the user's own codebase directory. |
| `STS_REQUEST_TIMEOUT_MS` | `30000` | Per-request timeout for test runs. |
| `STS_MAX_RESPONSE_BYTES` / `STS_MAX_IMPORT_BYTES` | 5 MB / 15 MB | Size limits for responses and imported files. |
| `NODE_USE_SYSTEM_CA` | *(unset)* | Set to `1` if the services you test use certificates from a corporate CA in the Windows certificate store. |

Secrets used by tests (passwords, tokens) belong in environment variables as well. Allow them with
`STS_ENV_VARIABLES` and reference them in an environment as `env:NAME` (see [Moving your data](#moving-your-data)).
These variables are read on the server, so all users of one server share them; variables that are not allowed (such as
the studio's own `STS_*` settings) can never be read.

---

## Step 5 – Build and start

```powershell
npm run build          # type-checks and builds the UI into dist\
npm start              # → http://127.0.0.1:4173
```

On the very first start the console shows:

```text
Created the administrator "admin". One-time password: Xy3…(random)
Sign in and change it now; it is shown only once.
```

Copy that password: it is printed only once (set `STS_ADMIN_PASSWORD` before the first start to choose it yourself).

Leave the terminal open while the studio is in use. Stop it with **Ctrl+C**.

### Optional: start script

To start the studio with your settings in one command, save this as `start-sts.ps1` in the studio folder. Adjust the
paths, then run `.\start-sts.ps1`:

```powershell
Set-Location $PSScriptRoot
$env:STS_WORKSPACE_ROOT = 'C:\repos\my-product'     # optional: base for relative source paths
# $env:STS_HOST          = '127.0.0.1'               # optional: only this machine can sign in (default: all machines)
# $env:STS_ALLOWED_HOSTS = '*.example.com'           # optional: restrict outbound hosts (default: all)
# $env:STS_DATA_DIR      = 'C:\tools\sts-data'       # optional: keep the database outside the install folder
# $env:NODE_USE_SYSTEM_CA = '1'                      # optional: trust the Windows certificate store
if (-not (Test-Path .\dist\index.html)) { npm run build }
npm start
```

---

## Step 6 – First sign-in and user setup

1. Open <http://127.0.0.1:4173> (or `http://<server-name>:4173` from another machine).
2. Sign in with user name **`admin`** and the one-time password printed on the console at the first start.
3. You are asked to **choose a new password** (at least 10 characters, not containing the user name, not a common
   password). The one-time password stops working after this.
4. Open **Administration** and add the people who will use the studio:
   * enter a **user name**, an optional **display name**, the **role** and a **temporary password**, then click *Add user*;
   * **User**: works only on their own code settings, environments, projects and reports (test cases and workflows are files on their own computer);
   * **Administrator**: additionally manages users and roles, manages every user's projects, and can *Act as* any user.
5. Give each user their user name and temporary password. At their first sign-in they must choose their own password.

What administrators can do later on the **Administration** page:

| Task | How |
|---|---|
| Change a user's name, display name or role | *Edit* in the user list → *Save user* |
| Reset a forgotten password | *Edit* → enter a new temporary password → *Save user* (the user is signed out and must change it at the next sign-in) |
| Delete a user | *Delete* (removes the user **and all their data**) |
| Rename or delete any user's project | *All projects* → *Rename* / *Delete* |
| Work on behalf of a user | *Act as* (users list) or *Open* (projects list). A banner shows whose data you are working on; click *Back to my data* to return. |

The last administrator cannot be demoted or deleted, and administrators cannot delete their own account.

---

## Step 7 – Link your code (every user)

Each user does this once after signing in. The settings are personal: other users link their own code.

1. The Home page asks for the **codebase directory**, the folder on the **server machine** that contains your services'
   Java source, e.g. `C:\repos\my-product`.
   * Pick a folder that covers **every** source folder your services call into (helpers, DAOs, beans). This gives
     the best *Generate from code* results.
2. Under **Service class naming**, enter how your service entry classes are named:

   | Field | Default | Meaning |
   |---|---|---|
   | SOAP class prefix / suffix | *(none)* / `Processor` | A SOAP operation `GetBalance` is implemented by `<prefix>GetBalance<suffix>`, e.g. `GetBalanceProcessor`. |
   | REST class prefix / suffix | *(none)* / `Controller` | REST handler methods are searched in classes named `<prefix>…<suffix>`, e.g. `AccountController`. |

   The form shows an example of the resulting class names as you type. A REST prefix or suffix is required.
3. Click *Link codebase directory*. The studio checks the folder in the background (with a progress bar), then enables
   the other tabs. The naming is saved at the same time and used everywhere in the studio.
4. To change the naming later, edit it on the **Environments** page and click *Save class naming*. To use a different
   folder, click *Delink codebase directory* there and link the new one.
5. On the **Environments** page, add an environment (e.g. `QA`) with each service's endpoint URL and any
   variables. Use `env:NAME` for secrets (the administrator allows `NAME` with `STS_ENV_VARIABLES`), so the value is
   read from the server's environment variable `NAME` and never shown.

---

## Step 8 – Verify the installation

1. Sign in as a normal user and check that only *Administration* is missing from the menu.
2. **Projects → Import** a SoapUI project (`*.xml`), or add a service from a **WSDL URL** or **REST URL**. Check the preview, then import it.
3. **Services** should list the imported operations.
4. **Test cases → Generate from code**: pick operations and click *Analyse code and suggest tests*. Use
   **■ Stop generating** to cancel; finished operations are kept. The first analysis indexes all Java files
   (this starts in the background when you sign in), which can take up to about a minute for a large code base. Later runs are fast.
   If an operation shows *No …java was found*, check the class naming (step 7).
5. Optional: in *Find the class*, enter a folder and part of a class name. Matches should be listed.
6. **Run tests** for a few cases against your environment, then open **Reports**.
7. Sign in as a second user (e.g. in a private browser window) and check that the first user's projects are not visible.

### Folders in *Generate from code → Find the class*

The **Folder** field accepts:

* a **full path** to any folder on the machine, e.g. `C:\repos\my-product\my-service\src\main\java`
  (quotes from Explorer's *Copy as path* are removed automatically);
* a **relative path**, resolved against the codebase directory, e.g. `my-service/src`. Relative paths cannot leave that folder.

If the chosen class is outside the codebase directory, STS works out its source root from the `package` line. It
indexes that root too, so calls into helper, DAO and bean classes next to the class are still followed.

---

## Step 9 – Run the automated tests (optional)

```powershell
npm test               # type-check + build + unit tests + Playwright UI regression (Chrome)
npm run test:unit      # unit tests only
powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite full     # Full E2E regression
powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite sanity   # Sanity E2E (core features only)
```

The UI tests start their own studio on port 4174 and a mock service on port 4010. They use their own database in
`.e2e-data` and fixture sources in `tests\fixtures\src`, and do not touch your `data\` folder.
Set `PW_CHANNEL=chromium` to use a Playwright-installed Chromium instead of Chrome.

---

## Moving your data

Everything is stored in one SQLite database under `STS_DATA_DIR` (default `data\`):

```text
data\sts.db       users, sessions, each user's code settings, projects,
                  environments (secrets are only referenced as env:NAME) and run results
                  (test cases, workflows and test data are files on the users' computers, never stored here)
data\sts.db-wal   recent changes not yet merged into sts.db (present while the studio runs)
data\sts.db-shm   shared-memory index for sts.db-wal
```

To back up or migrate:

1. **Stop the studio** (Ctrl+C) so all changes are written into `sts.db`.
2. Copy the `data\` folder (all `sts.db*` files) to the new machine.
3. On the new machine, set the same `env:NAME` environment variables that environments reference.
4. If the code is in a different location, each user delinks their codebase directory and links the new path (step 7).

> Versions before 0.2.0 stored data as JSON files (`data\projects\`, `data\testcases\`, …). These are not imported;
> the files are left untouched.

---

## Updating

```powershell
# 1. stop the studio (Ctrl+C)
# 2. replace the files, but keep data\
npm install                       # or: .\scripts\npm-nexus.ps1 install
npm run build
npm start
```

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `npm install` fails with `ETIMEDOUT`, `ECONNREFUSED`, `ENOTFOUND` or `403` | The public registry is blocked from this network. Use the Nexus fallback ([step 3b](#3b-fallback-nexus-registry-when-the-public-registry-cannot-be-reached)). |
| `NEXUS_USERNAME and NEXUS_PASSWORD must be set.` | Set the variables (step 3b), then open a new terminal. |
| `401` / `E401` from npm via Nexus | Wrong or expired Nexus credentials. Update the variables. |
| `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` / `SELF_SIGNED_CERT_IN_CHAIN` | A proxy uses a corporate certificate. Use `scripts\npm-nexus.ps1`, which sets `NODE_USE_SYSTEM_CA=1`, or set `$env:NODE_USE_SYSTEM_CA='1'` before `npm install` / `npm start`. |
| `ERR_UNKNOWN_FILE_EXTENSION ".ts"` or a syntax error on start | Node is older than 22.18. Upgrade Node and open a new terminal. |
| `EADDRINUSE :4173` | Another process uses the port. Stop it, or set `STS_PORT` to another port. |
| `Cannot GET /` or a blank page | The UI is not built. Run `npm run build`, then restart. |
| "Host … is not in the allowed host list" when importing a WSDL or running tests | `STS_ALLOWED_HOSTS` restricts hosts. Add the host (or `*.domain`), or remove the variable to allow all hosts, then restart. |
| *Generate from code* finds no class | Check the codebase directory on the *Environments* page (also shown on the Generate page), or use *Find the class* with a full folder path. |
| *No XyzProcessor.java was found* (or a controller mapping is not found) | The class naming does not match your code. Fix the SOAP/REST class prefix and suffix on the *Environments* page and click *Save class naming*. |
| Every administrator forgot their password | Run `npm run admin:reset` in the studio folder (the studio may keep running). It restores user `admin` with the one-time password `admin` and the administrator role. |
| "The user name or password is incorrect" | Check the spelling (user names are not case-sensitive, passwords are). An administrator can reset the password on the *Administration* page. |
| "Too many failed sign-in attempts" | Wait one minute, then try again. |
| You are sent back to *Sign in* | The session expired (`STS_SESSION_HOURS`), an administrator reset your password, or your account was deleted. Sign in again. |
| Other machines cannot open the studio | Make sure `STS_HOST` is not set to `127.0.0.1`, restart, and allow port 4173 (or `STS_PORT`) in the Windows firewall (elevated PowerShell: `New-NetFirewallRule -DisplayName "Service Test Studio" -Direction Inbound -Protocol TCP -LocalPort 4173 -Action Allow`). Corporate group policy or VPN client isolation may still block inbound connections. |
| `ERR_UNKNOWN_BUILTIN_MODULE: node:sqlite` | Node is too old. Install Node 22.18 or later (24 LTS recommended). |
| `database is locked` | Another program (e.g. a backup tool or a second studio) has `sts.db` open. Stop it, or give each studio its own `STS_DATA_DIR`. |
| `… is outside the workspace folder` in *Find the class* | The relative path climbs out of `STS_WORKSPACE_ROOT`. Enter a full path instead. If full paths are rejected too, `STS_RESTRICT_FOLDERS=true` is set. |
| The first generation is slow | Normal. The Java index is built once per start and begins warming at startup. |
| UI tests fail to launch the browser | Install Google Chrome, or set `PW_CHANNEL=chromium` and run `npx playwright install chromium`. |
| The studio stopped working after the folder was moved | Run `npm install` and `npm run build` again in the new location. Users whose code moved as well relink their codebase directory. |
