# Security review – Service Test Studio

**Date:** 21 Dec 2026 · **Scope:** `server/`, `client/src`, `shared/` (Node/Express API, React UI, SQLite) ·
**Standards:** OWASP Top 10 (2021), OWASP API Security Top 10 (2023), ASVS (authentication, session, access control).

**Method:**
- **Review:** code review of every API route and library.
- **Exploitation:** each finding was exploited on a throwaway instance (isolated data folder, admin and two ordinary
  users).
- **Re-test:** after the fixes, the same exploits were run again (all blocked, see *Verification*).

## Findings and fixes

| # | Severity | OWASP | Vulnerability | Status |
|---|----------|-------|---------------|--------|
| 1 | 🟠 High | A01, A02 · API3 | Server environment variables could be stolen by any user (`env:NAME`) | Fixed |
| 2 | 🟠 High | A10 · API7 | SSRF: requests to the studio itself, localhost and cloud metadata, with full responses | Fixed |
| 3 | 🟠 High | A01 · API1 | Path traversal: `.java` files and folders anywhere on the server could be read, including other users' code | Fixed |
| 4 | 🟡 Medium | A08 | Prototype pollution through *Enter at run time* data, breaking the server for every user | Fixed |
| 5 | 🟡 Medium | A07, A05 | Fixed default `admin` / `admin` account | Fixed |
| 6 | 🟡 Medium | A07 | Weak brute-force protection and password policy | Fixed |
| 7 | ⚪ Low | A05 (XXE) | DTD check could be bypassed with a comment containing `<![CDATA[` | Fixed |
| 8 | ⚪ Low | A07, A01 (CSRF) | No absolute session lifetime; session kept after a password change; `Origin: null` caused an error | Fixed |
| 9 | ⚪ Low | A02 | Masking gaps: assertion and extraction messages, values extracted under sensitive names | Fixed |
| 10 | ⚪ Low | A04 | No per-user limit on concurrent runs; long error messages could repeat fetched content | Fixed |

### 1. Server environment variables readable by any user — High
- **Problem:**
  - A value `env:NAME` in an environment read *any* variable of the server process, for example the studio's own
    settings or the secrets of other teams.
  - A run then sent it to a host chosen by the user.
  - Assertion messages repeated it without masking (e.g. ``Expected $.echo = "nope", got "TopSecretValue123"``).
- **Fix:**
  - `env:NAME` only reads variables an administrator allows with **`STS_ENV_VARIABLES`** (names or `PREFIX_*`; none by
    default). `STS_*` settings are never readable unless listed by name.
  - Environments naming another variable are rejected when saved, and are reported as unavailable at run time.
  - Assertion and extraction messages are now masked.
  - Code: `server/lib/runner.ts` (`envVariableAllowed`, `resolveEnvironment`), `server/app.ts` (`PUT /environments`).

### 2. Server-side request forgery — High
- **Problem:**
  - With the default `STS_ALLOWED_HOSTS=*` any user could make the server call `127.0.0.1` (the studio itself),
    `169.254.169.254` (cloud metadata) or other local services, and read the response in the run report.
  - Host names were not resolved, so a DNS name pointing at those addresses also worked.
- **Fix** (`server/lib/http.ts`):
  - **Always refused**, unless the exact host is listed in `STS_ALLOWED_HOSTS` (`*` does not count):
    - loopback (`127/8`, `::1`) and link-local, which includes cloud metadata (`169.254/16`, `fe80::/10`);
    - `0/8`, multicast, reserved, and IPv4-mapped IPv6 forms of all of these.
  - **DNS:** host names are resolved and **every address** is checked before connecting. The connection uses the
    checked address, so DNS rebinding does not work.
  - **Redirects:** each hop is checked the same way.
  - **Optional:** `STS_BLOCK_PRIVATE_NETWORKS=1` also refuses private networks. They stay allowed by default because
    the services under test usually live there.

### 3. Path traversal / reading files outside one's codebase — High
- **Problem:**
  - Any user could link any folder as "codebase" (e.g. another user's checkout).
  - *Find the class* and *analyse a class* accepted any folder or file (e.g. `C:\Windows`) and returned matching source
    lines, such as hard-coded passwords.
- **Fix** (`server/lib/paths.ts`):
  - *Find the class* and *analyse a class* only accept paths inside the user's **own** codebase directory (or the
    administrator's `STS_SOURCE_ROOTS`), with symbolic links and junctions resolved.
  - **Non-administrators** can only link codebase folders inside `STS_CODEBASE_ROOTS`, `STS_WORKSPACE_ROOT` or
    `STS_SOURCE_ROOTS`. `STS_RESTRICT_FOLDERS=1` applies this to administrators too.

### 4. Prototype pollution — Medium
- **Problem:**
  - Answering an *Enter at run time* prompt with the field `__proto__.toString` overwrote `Object.prototype.toString`
    for the whole server process.
  - After that, requests failed with HTTP 500 for every user until a restart.
- **Fix:**
  - `setJson` (`shared/requestFields.ts`) only follows the object's **own** properties and refuses `__proto__`,
    `constructor` and `prototype`.
  - The input endpoint rejects such keys.
  - The runner only applies fields that were shown to the user.

### 5. Default admin / admin — Medium
- **Problem:** A fresh or reset server accepted `admin` / `admin` from any machine on the network (the studio listens
  on all interfaces).
- **Fix:**
  - The first administrator, and `npm run admin:reset`, get a **random one-time password** printed once on the server
    console, or `STS_ADMIN_PASSWORD` if set.
  - It must be changed at the first sign-in.

### 6. Brute force and password policy — Medium
- **Problem:**
  - The lockout was kept in memory, counted per user name only, and reset on restart: about 7,200 guesses per account
    per day, and unlimited spraying across accounts.
  - Passwords needed only 8 characters.
- **Fix** (`server/lib/auth.ts`):
  - Failures are counted **per user name and per client address**, stored in the database (`login_failures`).
    5 failures per user name or 20 per address cause a lock that doubles with every further failure, up to 1 hour.
  - Failures are logged.
  - An administrator's password reset lifts the user's lock.
  - Passwords need at least 10 characters and at least 4 different characters, may not contain the user name, and
    common passwords are refused.

### 7. XML DTD check bypass — Low
- **Problem:** The check removed CDATA sections before looking for `<!DOCTYPE`, so `<!-- <![CDATA[ --><!DOCTYPE …><!-- ]]> -->`
  hid a DTD. No entity expansion was observed.
- **Fix:** The document is scanned in order the way a parser reads it: comments and CDATA end at their first terminator,
  and any DTD or entity declaration outside them is rejected (`server/lib/xml.ts`).

### 8. Sessions and CSRF — Low
- **Fix:**
  - **Absolute session lifetime:** `STS_SESSION_MAX_HOURS`, default 72 hours, in addition to the idle timeout.
  - **Password change:** a password change ends **every** session, including the current one, and issues a new token.
  - **CSRF check:** requests with `Origin: null` or a malformed `Origin` are rejected with 403, instead of an error.

### 9. Masking gaps — Low
- **Fix:**
  - Assertion and extraction messages are masked.
  - Values extracted under sensitive names (token, session, password, …) are masked in later requests and responses.
  - Secrets are masked longest first, so a secret that contains another one is masked as a whole.

### 10. Resource limits and error messages — Low
- **Fix:**
  - At most 5 runs in progress, 10 open schedules and 50 workflows per schedule per user.
  - Client-error messages are capped at 1,500 characters, so they cannot carry large parts of a fetched document.

### Checked and found sound
- **SQL:** every query is parameterised.
- **Access control:**
  - Every query is scoped to the user of the request, and no IDOR was found between users (runs, projects,
    environments, exports, schedules).
  - *Act as* is restricted to administrators.
- **Output encoding:** the HTML report escapes its content, the UI uses no `dangerouslySetInnerHTML`, and the CSP is strict
  (`script-src 'self'`).
- **Passwords and tokens:** scrypt password hashing, session tokens stored only as hashes, and `HttpOnly` +
  `SameSite=Strict` cookies.

### Remaining recommendations (deployment)
- **Use HTTPS:** serve the studio behind HTTPS and set `STS_SECURE_COOKIES=1`. Over plain HTTP, passwords and cookies
  are not encrypted; the server prints a reminder at start-up.
- **Restrict listening if possible:** set `STS_HOST=127.0.0.1` when only this machine uses the studio. Set
  `STS_ALLOWED_HOSTS` and `STS_BLOCK_PRIVATE_NETWORKS` where the services under test are known.
- **Dependencies:** run `npm audit` regularly and install with `npm ci` from the lock file.

## Verification
- **Exploit re-run:** the exploits were run again against an isolated instance after the fixes. All 15 attempts were
  refused:
  - default admin sign-in;
  - a weak password;
  - `env:` of a server variable;
  - SSRF to the studio itself and to `169.254.169.254`;
  - linking another folder of the server;
  - searching outside the user's own codebase and in `C:\Windows`;
  - the prototype-pollution key, with the server still healthy afterwards;
  - brute force (6th attempt locked, even with the right password);
  - `Origin: null` and a foreign `Origin`;
  - reusing a session after a password change.
- **Regression tests:**
  - Unit tests in `tests/unit/core.test.ts` (*Security fixes*) and `tests/unit/deep.test.ts` reproduce the exploits.
  - The full E2E suite passes with the fixes.
