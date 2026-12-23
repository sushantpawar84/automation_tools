---
applyTo: "ServiceTestStudio/**"
---
# Service Test Studio (STS) - rules for Copilot

## E2E testing after every change (mandatory)
The studio has an automated UI suite in `ServiceTestStudio/tests/e2e` (Playwright + installed Chrome, mock services in
`tests/mock-server.ts`) and unit tests in `tests/unit`.

- **After any file change** in `ServiceTestStudio` (server, client, shared code, styles, tests, scripts), **always ask the
  user which E2E suite to run before finishing**, using the ask-user tool with exactly these choices, and **run only what
  the user chooses**:
  - **Full E2E (silent and UI)** - every test of every page and feature, first headless, then in a visible Chrome window
    with the UI screenshot report (recommended for new features, refactoring, server or data-format changes):
    `powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite full`, then
    `powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite full -Headed -SkipBuild`
  - **Sanity E2E (silent and UI)** - only the tests tagged `@sanity`, headless and then headed with the screenshot report
    (fine for small, local fixes): `... -Suite sanity`, then `... -Suite sanity -Headed -SkipBuild`
  - **Skip** - run no E2E suite.
- Run the chosen suite from `ServiceTestStudio`, report the pass/fail summary, and fix failures before calling the work done.
  Also run `npm run typecheck` and `npm run test:unit` for code changes.
- **When a new feature is added**, add E2E tests for it to `tests/e2e/regression.spec.ts` (tag the core happy path with
  `@sanity` in the test title) and recommend the **Full** regression, so nothing that already worked is broken.
- When a change alters behaviour that an existing test checks, update that test in the same change.
- **UI E2E in an external browser:** add `-Headed` (`run_e2e.ps1 -Suite full -Headed`); it runs in a visible Chrome
  window and writes the UI screenshot report `e2e-screenshot-report/index.html` (`tests/e2e/screenshot-reporter.ts`;
  screenshots are taken at every `axe()` check and at the end of each test). Report its path with the result.
- **Workflow module only:** `run_e2e.ps1 -Suite workflow [-Headed]` selects the Workflows / Run workflow tests (titles
  starting `workflows:` or `run workflow:`, plus their setup tests) and writes `e2e-workflow-report/index.html`. Name new
  workflow tests with one of those prefixes so they are included.
- The suite is isolated: it builds the UI, starts its own studio on port 4174 with data in `.e2e-data` (wiped on start)
  and the mock services on port 4010. It never touches `data/`, so it is always safe to run.

## Conventions
- Test cases, workflows and test data are **files on the user's computer**: always saved to a location and opened from a
  location (`client/src/fileSave.ts`). Never store them in the database or on the server. The server only
  validates them (`/api/testcases/validate`, `/api/workflows/validate|plan|run`).
- The **Studio Library** (`client/src/state.tsx`, `StudioLibrary`) lives in the browser tab's `sessionStorage` (key
  `sts.library.<userId>:<ownerId>`) and is cleared on sign-out (`clearStudioLibrary`). `sets` keeps the open cases per
  service (survive service switches and reloads); `items` are named sets saved with "Save in Studio Library" (opened and
  imported files are added automatically) and can be picked in workflow steps. Save still writes to the user's file.
- E2E tests replace the native Open/Save dialogs with in-memory files via `tests/e2e/files.ts`
  (`installFilePickers`, `queueOpen`, `saveNextAs`, `savedFile`).
- Shared logic used by client and server lives in `shared/` (e.g. `requestFields.ts`, `testData.ts`, `variables.ts`).
- Every user-visible error must say what is wrong and how to fix it; mapping problems (test data) are listed one by one.
- Security (see `SECURITY-REVIEW.md`): outbound calls go through `safeFetch`/`checkUrl` in `server/lib/http.ts` (SSRF
  checks after DNS resolution); user-typed code paths through `resolveUserPath` (inside the user's own codebase only);
  `env:NAME` only for names in `STS_ENV_VARIABLES`; never write user-controlled keys into objects without own-property
  checks (prototype pollution).
- Test cases carry a readable `testCaseId` (`TC001`…) and workflows an `id` (`WF001`…), assigned in the client
  (`client/src/ids.ts`, `setWorking` / `setOpenWorkflow` in `state.tsx`). Test data is written as
  `{"testCases": {"TC001": [values]}}` or `{"WF001": {"TC001": [values]}}`; values map in order onto the case's distinct
  `${name}` placeholders (path, headers, body — not onto XML/JSON fields), apply to that case only, and are not asked for
  at run time (`shared/testData.ts`: `caseVariables`, `readTestData`); every problem names the test-case id.
