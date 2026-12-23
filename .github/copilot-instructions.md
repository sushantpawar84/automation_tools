# Copilot instructions - automation_tools

This repository contains several independent tools. Tool-specific rules live in `.github/instructions/`:

- `Work_Dashboard_V6/` (Today Work Dashboard) - see `instructions/work-dashboard.instructions.md`.
  After any change to it, ask the user whether to run the **Full E2E regression** or the **Sanity E2E** suite
  (`Work_Dashboard_V6/scripts/run_e2e.ps1 -Suite full|sanity`), run it, and report the result. New features must come
  with new E2E tests and a Full regression run.
- `ServiceTestStudio/` (Service Test Studio, STS) - see `instructions/service-test-studio.instructions.md`.
  After any file change in it, always ask the user whether to run the **Full E2E (silent and UI)**, the **Sanity E2E
  (silent and UI)** or **Skip** (`ServiceTestStudio/scripts/run_e2e.ps1 -Suite full|sanity`, then the same with
  `-Headed -SkipBuild`), run only the chosen option, and report the result.
  New features must come with new E2E tests (core path tagged `@sanity`) and a Full regression run.
