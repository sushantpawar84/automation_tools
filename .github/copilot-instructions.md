# Copilot instructions - automation_tools

This repository contains several independent tools. Tool-specific rules live in `.github/instructions/`:

- `Work_Dashboard_V6/` (Today Work Dashboard) - see `instructions/work-dashboard.instructions.md`.
  After any change to it, ask the user whether to run the **Full E2E regression** or the **Sanity E2E** suite
  (`Work_Dashboard_V6/scripts/run_e2e.ps1 -Suite full|sanity`), run it, and report the result. New features must come
  with new E2E tests and a Full regression run.
