# ACMS - Consolidated Development Context

## 1. Objective
Build a local, app-like HTML dashboard backed by an existing Excel work tracker. The dashboard is intended to answer one question every day: **What should I work on today?**

The application must read tasks from a user-selected Excel workbook and user-selected worksheet, recommend five open tasks, allow day-level task management, and write task changes back to the same Excel workbook.

This document consolidates requirements and refinements made through Versions 1-6. Treat the latest requirement in any conflicting area as authoritative.

### Brand and navigation
- Show **ACMS** and the tagline **Advocate Client Management System** prominently in the application header and footer, presentation, and tutorial video.
- Use the ACMS logo (`static/img/acms-logo.svg`: open orchestration rings with a gold conductor's baton forming the tail of the Q) in the header, as the browser icon, on the tutorial title cards and on the presentation cover. It is an original design and must not copy third-party marks.
- Tutorial captions are translucent and are placed away from the control being highlighted, so they never hide it; the presentation uses caption-free screenshots in which the explained control is fully visible and ringed.
- Place Find tasks, Refresh from Excel, and Enable reminders / Update-Disable reminders as inline link-style controls at the top right of the header, with the language selector below them. On narrow screens the controls may wrap.
- Place another Refresh from Excel control, styled as a link like the header ones, at the right of the footer.
- Provide a task finder popup covering all workbook tasks regardless of status, with text, category, subcategory, status, priority, owner, source, and selectable date-field/range filters. A Today dashboard control opens the same finder scoped to today's list.
- Keep the workbook source panel focused on workbook information; do not add another panel for these controls.

---

## 2. Application Model

- Local application with HTML frontend and local Python backend.
- Launchable from a Windows desktop shortcut like an app.
- Workbook may be located anywhere accessible through the Windows filesystem, including locally synced OneDrive folders.
- The workbook must not be required to reside in the application installation folder.
- Persist the selected workbook path and selected task worksheet so they are reused when the application is opened again.
- User must be able to change the workbook and/or worksheet later by using **Select Excel File** again.

---

## 3. Excel Context Selection

### 3.1 Select Excel File
Provide a **Select Excel File** button.

On selection:
1. Open the Windows file picker.
2. Allow the user to choose an `.xlsx` workbook from any accessible location.
3. Read all worksheet names from the selected workbook.
4. Show a second selection UI asking the user which worksheet contains the tasks.
5. Allow the user to explicitly select this worksheet.
6. Save both:
   - Workbook absolute path
   - Task worksheet name
7. Reuse these settings on subsequent launches.
8. **Select Excel File must continue working after initial configuration**, so the workbook can be changed at any time.

### 3.2 Task Sheet Detection and Validation
Do not assume the task worksheet is named `Task Tracker`.

For the selected worksheet:
- Dynamically identify the header row within the first 25 rows.
- At minimum, identify:
  - `Task / Outcome`
  - `Status`
- Other fields should be mapped by header name rather than fixed worksheet name.
- If the selected worksheet does not contain the required task structure, show a useful validation error rather than silently returning an empty list.

### 3.2.1 Generic Workbooks and Column Selection
The application must work with any workbook whose task worksheet has a Status column.
- After selecting the worksheet, show the detected header row and let the user choose which column holds the **Task** and which holds the **Status** (both mandatory), plus optional **Task ID**, **Last Updated** and **Notes / Comments** columns.
- Auto-suggest columns from common header names (e.g. Task, Title, Status, State, Assignee, Comments).
- Persist the header row and column choices with the workbook path and worksheet; allow changing them later via **Column settings**.
- If Task ID is not mapped, identify tasks by row number.
- Create New Task only shows fields whose columns exist in the worksheet.

### 3.5 Create New Workbook
For users without a task workbook, provide **Create new Excel**:
1. Show the standard columns and let the user arrange their order (drag or move up/down): Task Id, Task, Category, Sub Category, Owner, Priority, Source, Start Date, Due Date, Status, Progress, Next Action, Waiting On/Dependency, Last Update, Comments/Notes.
2. Ask for the save location with the Windows Save dialog (no loader while it is open).
3. Create the workbook with a `Task Tracker` sheet (headers in row 1 in the chosen order, Excel table, dropdown validation for Category, Sub Category, Priority, Source and Status, date and percentage formats) and a `Master Lists` sheet containing:
   - Category: Administrative, Delivery, Follow-up, Hiring, Initiatives, Learning, Other, Production Support, Release Management, Security / Compliance, Team Management
   - Sub Category: 1:1, Action Item, ADHOC, AI, Automation, Change, CI/CD, Code Quality, Code Review, Compliance, Customer, Cyber, Decision, Defect, Dependency, Deployment, Discussion Point, Documentation, Email, Escalation, Improvements, Incident, JIRA, Modernization, Planning, POC, Presentation, Problem, Production Support, Release, Requirement, Risk, Sprint, Talking Point, Team, Testing, Training, UVM, UX Improvement, Vendor
   - Status: Not Started, Ready, In Progress, Waiting, Blocked, Ready For Validation, Completed, Closed, Cancelled
   - Priority: Urgent, Critical, High, Medium, Low
   - Source: Email, Teams, Meeting, 1:1, Self, Jira Board, Other
4. Configure the dashboard to use the new workbook (worksheet, header row and column mapping), reset daily state, and load it.

### 3.4 Selected Excel Source Panel
A left side panel must always show the currently selected workbook file name and folder location, the task worksheet, the Status column, the header row, the access mode (live copy open in Excel vs. file) and last sync time.

### 3.3 Master Lists
The existing V2 behavior for list values must remain:
- Category values fetched from Excel.
- Sub-Category values fetched from Excel.
- Priority values fetched from Excel.
- Source values fetched from Excel.

The existing workbook used `Master Lists` for these values. Preserve that behavior unless deliberately redesigned later. When the workbook has no `Master Lists` sheet, use the distinct values already present in the corresponding task-sheet columns.

---

## 4. Initial Daily Recommendation
Immediately after the workbook and task worksheet are selected and successfully loaded:

1. Read all tasks from the selected task worksheet.
2. Exclude tasks whose `Status` is:
   - `Closed`
   - `Completed`
   - `Cancelled`
3. Analyze the remaining open tasks.
4. Automatically recommend **5 tasks for today**.

Existing ranking behavior should consider, where available:
- Priority
- Due Date
- Current Status
- Owner
- Last Updated / staleness

The daily five should appear without the user needing to manually use **Add Existing Task** first.

When a different workbook/worksheet is selected, clear the old workbook's daily selection and recalculate the five recommendations from the new task source.

---

## 5. Current Task Display
Each task card on the dashboard must clearly display:

- Task / Outcome
- Task ID, when available
- **Current Status**, prominently and unambiguously
- Priority
- Due Date
- Progress percentage
- Next Action, when available

Status must be read directly from the Excel `Status` column.

---

## 6. Add Existing Task
Provide an **Add Existing Task** button.

Behavior:
1. Refresh/read the currently configured workbook and selected task worksheet.
2. Load all tasks from that worksheet.
3. Exclude tasks whose Status is `Closed`, `Completed`, or `Cancelled`.
4. Exclude tasks already selected on today's dashboard.
5. Display all remaining open tasks in the popup/list.
6. Show useful metadata such as task title, Task ID, Status and Priority.
7. User can select an item and add it to today's dashboard.

The popup must not be blank merely because the task worksheet is not named `Task Tracker` or because headers are not on row 3.

---

## 7. Create New Task
Provide a **Create New Task** capability for tasks that do not yet exist in Excel.

After creation:
1. Add the task as a new item/row in the selected Excel task worksheet.
2. Generate a new Task ID when the worksheet uses Task IDs.
3. Set the initial status to `Not Started`.
4. Set initial progress to `0%`.
5. Add the comment `[MM/DD - Not Started] Task Created on <date>` to the Notes / Comments column (created if missing).
6. An **Add to Today's Dashboard** checkbox at the top of the popup (checked by default) decides where the task goes:
   checked - added to today's dashboard (Start Date defaults to today); unchecked - only added to the task list
   (Add Existing Task), and Start Date stays empty unless the user entered one.
   Tasks created from **Plan my week** are added to the selected day instead (no checkbox).

### Required New Task Fields

| Field | Requirement | Input behavior |
|---|---|---|
| Task / Outcome | Mandatory | Text |
| Category | Mandatory | Dropdown populated from Excel |
| Sub-Category | Optional | Dropdown populated from Excel |
| Owner | Mandatory | Text |
| Priority | Mandatory | Dropdown populated from Excel |
| Source | Mandatory | Dropdown populated from Excel |
| Start Date | Optional | Calendar/date picker |
| Due Date | Optional | Calendar/date picker |

Validate mandatory fields before creating the task.

---

## 8. Task Actions
Each selected task should support the following actions.

### 8.1 Mark Completed
When a task is marked **Completed** in the dashboard, update the same task in the selected Excel worksheet:

- `Status` = `Completed`
- `Progress %` = `100%`
- `Last Updated` = current date/time
- Append to `Closure Evidence / Notes` using exactly this pattern:
  - `[MM/DD - Completed]`

If `Closure Evidence / Notes` already contains content, preserve the existing content and append the completion entry rather than overwriting it.

If the worksheet has no Last Updated or Notes column, create them as new header columns (`Last Updated`, `Notes`) in the first blank columns after the existing headers, extending an Excel table on that header row, and remember them in the configuration. `Progress %` is only updated when that column exists.

After writing, refresh the dashboard from Excel.

### 8.2 Change Status
The **Change Status** button (replaces Mark In Progress) opens a popup listing all Status values for the sheet (`Master Lists` task statuses plus any other values used in the Status column), with the current status preselected and an optional comment.
On save:
- Update Excel `Status` to the chosen value.
- `Last Updated` = current date/time.
- Append `[MM/DD - <Status>]` (followed by the comment, if given) to the Notes / Comments column, preserving existing content.
- Create missing Last Updated / Notes columns as in 8.1.
- If the new status is Closed, Completed or Cancelled, remove the task from today's dashboard.
- Refresh the dashboard from Excel.

### 8.3 Remove from Dashboard
- Remove the task only from today's dashboard.
- Do not mark it completed or closed in Excel.

### 8.4 Spill to Tomorrow
- Remove it from today's active list.
- Carry it into the next working day's (Mon-Fri) list.
- Set its Excel `Start Date` to that day (see 8.7).
- Do not incorrectly change its Excel Status merely because it was spilled.

### 8.5 Automatic Carry-Over
If a task on today's list is not completed (or closed/cancelled), not removed and not spilled by the end of the day, it automatically moves to the **next working day** and its `Start Date` is set to that day. On weekends no automatic recommendations are generated; only tasks planned for that day are listed.

### 8.6 Reorder Today's Tasks
Task cards on Today's Focus can be dragged and dropped to reorder them by priority. The order is persisted.

### 8.7 Plan My Week
A **Plan my week** popup lets the user plan at most one week (today + 6 days):
1. Select a date.
2. A panel for that date shows its planned tasks with an **Add task** button listing unplanned open tasks.
3. Add tasks to the panel (and remove with ✕), then **Save**. Repeat for other days.
- A task planned for a day does not appear in any other list (other days, Add Existing Task, or Today's Focus) until that day arrives; planning today's date edits today's list.
- When a task is placed on a day (planner, spill, Add Existing Task or automatic carry-over), the Excel `Start Date` column is set to that date. If the worksheet has no Start Date column, add one after the last column (extending an Excel table on the header row).

### 8.8 Day Arrows on the Dashboard
At the top right of the dashboard (below the header) **<** and **>** arrows with the shown date switch the dashboard
between today and each planned day of the week (today + 6 days). A future day shows that day's planned tasks as cards:
- Complete, Change status, Edit and comments work as on today; **Remove** takes the task off that day; Spill to tomorrow is only shown for today.
- Drag-to-reorder, **Add existing task(s)** and **Create new task** (checkbox "Add to the dashboard of <date>") act on the day being shown.

---

## 9. Excel Write-Back Requirements
Excel is the source of truth for task status.

All write operations must target the **currently configured workbook and selected task worksheet**, not a copy placed in the installation directory.

After a write:
1. Save the same workbook.
2. Refresh/re-read task information.
3. Ensure the dashboard visibly reflects the new Excel value.

Be aware that desktop Excel can lock an `.xlsx` file while it is open. When the workbook is open in desktop Excel on the same PC, read and write through that running Excel instance (COM automation) and save via Excel, so the dashboard keeps working while the workbook is open. Surface a clear error if the file still cannot be written (open read-only, in a browser, by another user, or Excel is busy).

---

## 10. Loader Behavior
The loader behavior is intentionally strict.

### Loader must NOT appear:
- During normal application startup.
- Merely because the dashboard page opened.
- While the Windows file picker is waiting for the user to select an Excel file.
- Indefinitely because no workbook has been configured.

### Loader SHOULD appear:
After:
1. User selects an Excel workbook.
2. User selects the task worksheet.
3. User confirms that worksheet for use.

Then show the loader while the program:
- Analyzes the selected worksheet.
- Detects task headers.
- Loads all tasks.
- Creates the five-task daily recommendation.
- Prepares the data used by **Add Existing Task**.

### Loader must disappear:
- Immediately after loading is complete and the dashboard is ready.
- Also on load failure/error. Never leave the loader spinning indefinitely.

The loader lifecycle must use reliable `try/finally`-style cleanup so both success and errors hide it.

---

## 11. Notifications
For tasks selected for today:

- At **3:00 PM** every day, notify if selected tasks are still not marked `In Progress`.
- At **5:00 PM** every day, notify again if selected tasks are still not marked `In Progress`.
- Use the current status from Excel/dashboard data.
- Browser/system notification permission may be requested through **Enable Reminders**.

Current local implementation may require the dashboard/local server to remain running for reminders.

---

## 12. Desktop/App Experience
Provide:
- Windows launcher script.
- Desktop shortcut creation script.
- App-like browser experience opening the local dashboard automatically.

Expected package components from previous versions included:
- `today_dashboard.py` (master entry point; the code lives in the `dashboard/` package)
- `static/index.html` with `static/css/` and `static/js/` (the dashboard page)
- `Start_ACMS.bat`
- `scripts/Create_Desktop_Shortcut.ps1`
- `docs/user-guide/SETUP_README.txt`
- Runtime configuration such as `dashboard_config.json`
- Runtime daily selection state such as `today_state.json`

Runtime configuration/state files should not have to be manually edited by the user.
The folder layout and module responsibilities are described in `docs/development/ARCHITECTURE.md`.

Cross-platform setup (V6+):
- `scripts/check_prerequisites.py` checks Python ≥ 3.8, pip, tkinter, openpyxl, pywin32 (Windows, optional), app files, folder write access and port 8765; `--install` installs missing packages. Both launchers run it.
- Windows startup (`Start_ACMS.bat` -> `scripts/start_acms.ps1`): the checklist checks Windows, free space, a spreadsheet app, Python and packages, application files and the port. The shipped `runtime\` is installed on first start into `Python\` in the app folder (override: `ACMS_PYTHON_DIR`, then app-local `launcher.json`); the runtime marker triggers updates. **Python folder...** can choose a different folder. The install does not modify user PATH. Without a complete bundle it downloads Python and packages via the configured mirrors. If installation fails, a dialog explains Company Portal (Intune) and python.org; Continue checks for an external Python and its packages instead of retrying automatically. The bundled Python runs with `-s`; external Python uses its normal site packages. Pip output is logged in `%TEMP%\ACMS`; `-InstallPython` runs the install without the window and `-SavePackages` prepares the offline bundle. Continue starts the server only after the checks pass; Stop server stops it. Without Tk the file dialogs use Windows dialogs.
- macOS / Linux startup (`start_acms.sh`; on macOS also `Start_ACMS.command` for Finder): the same checklist appears as a terminal menu. **P** downloads python-build-standalone 3.12.8 for the platform into the app's `Python` folder (or `ACMS_PYTHON_DIR`) without changing shell profiles; the Windows bundle cannot be used there. **S** helps install a spreadsheet app; **D** helps free disk space; **C** checks again; **Q** closes. On success it shows "Application started", opens the browser and offers **S** Stop server / **O** Open / **Q** Close. macOS installs missing Python packages automatically; Linux only checks and shows the commands, then waits for the user to confirm with C (the Python install is offered but runs only when chosen). `--check` prints the checks without starting anything.
- Any desktop spreadsheet app is supported (Excel, LibreOffice, Apache OpenOffice, Numbers, ONLYOFFICE, Gnumeric, WPS Office). Only Excel on Windows can stay open while ACMS writes (through COM); otherwise ACMS refuses to save while the workbook's lock file exists (`.~lock.<name>#` from LibreOffice / OpenOffice, `~$<name>` from Excel outside Windows) and tells the user to close it there.
- `requirements.txt` lists the Python packages.
- `start_acms.sh` is the Linux/macOS launcher (terminal startup checklist, see above); `scripts/create_desktop_shortcut.sh` creates a Linux app-menu entry + desktop icon (opened in a terminal), or a macOS `.app` in ~/Applications + Desktop alias (optionally added to the Dock) that opens the checklist in Terminal.
- `scripts/Create_Desktop_Shortcut.ps1` creates Desktop and Start-menu shortcuts that can be pinned to the taskbar.
- Starting the app while it is already running only reopens the browser.
- `docs/user-guide/SETUP_README.txt` contains step-by-step installation for Windows, macOS and Linux.

---

## 13. State Management
Persist at least:

### Application configuration
- Selected workbook path
- Selected task worksheet name

### Daily dashboard state
- Today's explicitly selected tasks
- Tasks removed from today's view
- Tasks spilled to tomorrow

When the workbook or worksheet changes, avoid carrying stale task IDs/selections into the new workbook's task set.

---

## 14. Status Filtering Rule
Define open task filtering consistently throughout the application.

A task is excluded from recommendations and the Add Existing Task list when `Status`, case-insensitively, is one of:

```text
Closed
Completed
Cancelled
```

All other statuses should remain eligible unless another explicit rule is introduced.

---

## 15. Important Regression Requirements
Future development must not reintroduce the following issues:

1. Marking Completed in the dashboard without changing Excel.
2. Showing task cards without a clear current Status.
3. Requiring the Excel workbook to reside in the application folder.
4. Hardcoding `Task Tracker` as the task worksheet.
5. Assuming headers are always on row 3.
6. Returning a blank Add Existing Task list when valid open tasks exist.
7. Making **Select Excel File** usable only once.
8. Failing to reset/recalculate recommendations after switching workbook/worksheet.
9. Showing an endless loader when the application starts.
10. Leaving the loader visible after worksheet loading succeeds or fails.
11. Overwriting existing Closure Evidence / Notes when completing a task.
12. Displaying tasks already Closed, Completed or Cancelled as recommended/open tasks.

---

## 16. Recommended Acceptance Tests

### Test A - Fresh Launch
- Start app with no configured workbook.
- Dashboard opens without an endless loader.
- User can select an Excel file.

### Test B - Workbook and Sheet Selection
- Select an Excel workbook from an arbitrary folder.
- All worksheet names appear.
- Choose the task worksheet.
- Loader begins only after task worksheet confirmation.
- Loader disappears after tasks are loaded.

### Test C - Initial Recommendation
Given at least 10 rows, including 3 Completed/Closed/Cancelled rows:
- Only open tasks are eligible.
- Exactly 5 are selected when at least 5 eligible tasks exist.
- Fewer than 5 is acceptable only when the worksheet contains fewer than 5 eligible tasks.

### Test D - Add Existing Task
- Open popup after initial five are displayed.
- All other eligible open tasks are visible.
- Initial five are not duplicated in the popup.
- Closed/Completed/Cancelled tasks are not shown.

### Test E - Switch Workbook
- Use Select Excel File a second time.
- Select a different workbook and task worksheet.
- New tasks load.
- Old daily selections do not leak into the second workbook.

### Test F - Complete Task
- Mark a dashboard task Completed.
- Verify in the actual selected workbook:
  - Status = Completed
  - Progress = 100%
  - Last Updated = current date/time
  - Closure Evidence / Notes contains appended `[MM/DD - Completed]`

### Test G - Create Task
- Create a task using required fields and Excel-driven dropdowns.
- Verify a new Excel row is created in the selected task sheet.
- Verify it immediately appears on today's dashboard.

### Test H - Workbook Locked
- Open workbook in desktop Excel if it locks writes.
- Attempt a write from dashboard.
- Application shows a clear file-lock/write error instead of silently failing.

### Test I - Loader Error Path
- Select an invalid/incompatible worksheet.
- Error is displayed.
- Loader is removed despite the error.

---

## 17. Development Principle for VS Code/Copilot
When modifying the application:

1. Preserve existing working functionality unless the requirement explicitly changes it.
2. Make changes incrementally.
3. Treat Excel as the persistent source of truth.
4. Avoid fixed workbook locations, fixed worksheet names, and avoid unnecessary fixed row assumptions.
5. Map task fields by normalized header names where possible.
6. Verify both read and write behavior against the actual selected workbook.
7. Test UI state after success and failure, especially loader/dialog cleanup.
8. Run the acceptance tests above before declaring a new version complete.

---

## 18. Current Target State
The desired next implementation should behave as follows:

**Launch app -> Select workbook if needed -> Select task worksheet -> Confirm -> Show loader -> Analyze sheet and load tasks -> Hide loader -> Display five recommended open tasks -> Add Existing Task exposes all other open tasks -> User manages today's work -> Changes are persisted back into that same Excel workbook.**

---

© 2026 Sushant Singh Pawar · ACMS - Advocate Client Management System · Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE).
