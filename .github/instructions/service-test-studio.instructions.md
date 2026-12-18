---
applyTo: "ServiceTestStudio/**"
---
# Service Test Studio (STS) - rules for Copilot

## E2E testing after every change (mandatory)
The studio has an automated UI suite in `ServiceTestStudio/tests/e2e` (Playwright + installed Chrome, mock services in
`tests/mock-server.ts`) and unit tests in `tests/unit`.

- **After any file change** in `ServiceTestStudio` (server, client, shared code, styles, tests, scripts), **ask the user
  which E2E suite to run before finishing**, using the ask-user tool with these choices:
  - **Full E2E regression** - every test of every page and feature (recommended for new features, refactoring, server or
    data-format changes): `powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite full`
  - **Sanity E2E** - only the tests tagged `@sanity`, a quick check that each core feature still works (fine for small,
    local fixes): `powershell -ExecutionPolicy Bypass -File .\scripts\run_e2e.ps1 -Suite sanity`
  - **Skip** - only when the user explicitly chooses it.
- Run the chosen suite from `ServiceTestStudio`, report the pass/fail summary, and fix failures before calling the work done.
  Also run `npm run typecheck` and `npm run test:unit` for code changes.
- **When a new feature is added**, add E2E tests for it to `tests/e2e/regression.spec.ts` (tag the core happy path with
  `@sanity` in the test title) and recommend the **Full** regression, so nothing that already worked is broken.
- When a change alters behaviour that an existing test checks, update that test in the same change.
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
