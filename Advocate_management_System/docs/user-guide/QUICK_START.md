# ACMS - Quick Start Guide

*Advocate Client Management System*

## 🚀 Starting the Dashboard

1. Double-click `Start_ACMS.bat` (Windows) or `Start_ACMS.command` (macOS), or run
   `./start_acms.sh` (macOS / Linux). The ACMS startup checklist checks the system, 2 GB of free
   disk space, a spreadsheet app (Excel, LibreOffice, OpenOffice, Numbers ...), Python and its packages, ticks each
   requirement that passes and crosses each that fails:
   - Python missing: **Install Python** (`P` on macOS) downloads the official python.org installer, verifies its
     signature and installs it (Windows: for your user only, no admin rights; macOS: asks for an administrator
     password). **Install packages** (`K`) installs the Python packages. Linux shows the package-manager command.
   - **Install MS Office** / **Get LibreOffice** / **Free up disk space** (`S` / `D`) help with the rest; fix the item,
     then press **Continue** (`C`). On Linux the launcher only shows the commands to run.
   - ACMS starts only when everything is ticked; it then opens in your browser. Use **Stop server** (`S`) to stop it.

   Or execute:
   ```
   python today_dashboard.py
   ```
2. Browser opens automatically
3. Select your Excel file or create a new one

## ⚖️ ACMS modules

Pick a module from the **Module** dropdown next to **Language**: Dashboard (Daily Advocate Briefing), Clients
(Client 360°), Cases (timeline), Hearings (cause list, record outcome -> next hearing + suggested tasks), Calendar,
Tasks & Activities (the task screens below), Documents (OCR, templates), Fees & Payments, Communications, Client
Portal, Reports, AI Assistant and Administration. Typical first steps:

1. **Administration > Firm & Billing**: firm name, GSTIN, invoice/receipt prefixes, tax rate.
2. **Administration > Staff**: add your team; set a PIN for each person to require sign-in.
3. **Clients > Add Client**, then **Create case** from the Client 360° view and **Schedule hearing** from the case.
4. After a hearing: **Hearings > Today > Record outcome**; confirm the suggested follow-up tasks.

Everything is saved in new sheets of the same workbook (`Clients`, `Cases`, `Hearings`, ...); documents stay where they
are - the workbook stores their file path.

---

## Finding and Filtering Tasks

Select **Find tasks** among the links at the top right of the header to browse every task in the workbook, including open, completed, closed and cancelled tasks. Search all task details or combine filters for status, category, subcategory, priority, owner, source, and a date range. Choose whether the date range applies to the due date, start date, or last-updated date.

On the Today dashboard, select **Filter today's tasks** to open the same popup already scoped to today's list. Change the scope to **All tasks** at any time, or clear filters to start over.

**Refresh from Excel** is a link at the top right of the header and at the right of the footer. The header's reminder link is alongside it, with the language selector below.

New to ACMS? Watch the [tutorial video](../tutorial/README.md) or click through the [interactive tutorial slides](../tutorial/ACMS_Tutorial.pptx).

---

## 📝 Editing Tasks (NEW!)

### How to Edit an Existing Task

1. **Find the task** on "Today" list
2. **Click the "Edit" button** (blue button)
3. **Update any field**:
   - Task name/description
   - Category, Owner, Priority, Source
   - Start Date, Due Date
   - Dependencies (new field)
4. **Click "Save changes"**
5. ✅ Changes saved to Excel

### Dependencies Field Format
```
Single task:    T-001
Multiple tasks: T-001,T-002,T-003
No spaces required (auto-formatted)
```

---

## ➕ Adding Multiple Tasks at Once (NEW!)

### Single Task (Original Method)
1. Click "Add existing task(s)"
2. Find task in list
3. Uncheck other tasks
4. Click "Add selected tasks"

### Multiple Tasks (NEW!)
1. Click "Add existing task(s)"
2. **Check boxes** next to multiple tasks
3. Click **"Add selected tasks"** button
4. ✅ All tasks added to today's list
5. Click "Clear selection" to reset

---

## 📅 Create Tasks During Week Planning (NEW!)

### Standard Way (Still Works)
1. Click "Plan my week"
2. Select a day
3. Click "Add existing task"
4. Pick from available tasks

### NEW: Create Task for Specific Day
1. Click "Plan my week"
2. Select the day you want
3. Click **"Create new task"** button
4. Fill in task details:
   - **Task** (required)
   - Category, Owner, Priority, Source (optional)
   - Start/Due dates (optional)
5. Click "Create and add to this day"
6. ✅ Task created and added to your planned day

---

## 🔗 Managing Task Dependencies (NEW!)

### In "Create New Excel"
- Dependencies column is now available
- Drag to include it in your template
- Position before or after other columns as preferred

### In Existing Workbooks
- Dependencies column auto-added on first use
- Edit existing tasks to add dependencies
- Format: `T-001` or `T-001,T-002`

### Edit Dependencies
1. Click "Edit" on a task
2. Find "Dependencies" field at bottom
3. Enter Task IDs (comma-separated)
4. Click "Save changes"
5. ✅ Dependencies visible in Excel

---

## ✅ Viewing Completed Tasks (NEW!)

### How to View Closed Tasks

1. **On left panel**, click **"Completed tasks"** button
2. See all tasks with status:
   - Completed
   - Closed
   - Cancelled
3. Each task shows:
   - Task name and ID
   - Current status
   - Priority level
   - Due date (if set)
   - Closure notes (first 200 characters)
4. Close dialog when done

### Visual Indicator
- Completed tasks have a **green left border**
- Easily distinguish from active tasks

---

## 📊 Reports & Analytics Dashboard (NEW!)

### Opening Reports

1. **On left panel**, click **"Reports"** button
2. Dashboard displays 4 key metrics

### Report 1: Task Status Distribution
- **Type**: Pie chart
- **Shows**: Breakdown of all task statuses
- **Colors**: Different color per status
- **Use**: See overall task health

### Report 2: Priority Distribution
- **Type**: Horizontal bar chart
- **Shows**: Count of tasks by priority
- **Options**: Urgent, Critical, High, Medium, Low
- **Use**: Identify if too many high-priority tasks

### Report 3: Owner Workload
- **Type**: Card-based stats
- **Shows**: Number of tasks assigned to each person
- **Also shows**: "Unassigned" count
- **Use**: Balance work among team members

### Report 4: Due Date Analysis
- **Type**: 4-card summary
- **Shows**:
  - 🔴 **Overdue**: Past due date
  - 🟠 **This Week**: Due in next 7 days
  - 🟡 **This Month**: Due in next 30 days
  - 🟢 **Later**: Due after 30 days
- **Use**: Prioritize urgent work

### Tips
- Reports update automatically when you change tasks
- Close and reopen for latest data
- Charts require internet (Chart.js from CDN)
- Works best with modern browsers

---

## 🔒 Security Improvements

### What's Protected
- ✅ All inputs validated
- ✅ No dangerous characters allowed
- ✅ Excel formulas are safe
- ✅ Error messages don't expose sensitive info
- ✅ Files saved atomically (no corruption)
- ✅ Local-only server (no external connections)

### Your Data
- 📄 Excel file is your source of truth
- 🔄 All changes written to Excel
- 🔐 No cloud storage (stays on your computer)
- 🛡️ No passwords or credentials needed

---

## ⚡ Tips & Tricks

### Keyboard Shortcuts
- **Enter** in forms = Submit
- **Escape** = Close dialogs
- **Tab** = Next field in forms

### Workflow Optimization
1. Create tasks → Plan week → Today's list → Edit/Update
2. Use dependencies to track blockers
3. Weekly reports for status updates
4. Completed tasks view for retrospectives

### Best Practices
- Always set a due date (helps with prioritization)
- Use Owner field to track accountability
- Add dependencies for related tasks
- Keep task names concise and clear
- Use notes/comments for context

### Troubleshooting

**"Workbook is locked" error**
- Close Excel
- Reload browser
- Try again

**Chart.js not loading**
- Check internet connection
- Try different browser
- Data still shows in card format

**Can't edit a task**
- Ensure Excel file isn't open in Excel
- Reload the dashboard
- Verify task exists

**Multiple selection not working**
- Ensure JavaScript is enabled
- Try different browser
- Reload page

---

## 🎯 Common Workflows

### Workflow 1: Daily Stand-up Prep
1. Click "Refresh from Excel" in the header or footer
2. View "Today" section
3. Click "Reports" to see priority distribution
4. Update status as work progresses
5. Mark completed tasks

### Workflow 2: Weekly Planning
1. Click "Plan my week"
2. For each day:
   - Click day button
   - Add existing tasks OR create new ones
   - Save when done
3. Use reports to validate workload balance

### Workflow 3: Managing Blockers
1. Create task for blocker
2. Edit the task
3. Add dependent task ID in Dependencies field
4. Track in "Edit" to see blocker status
5. Close when dependency resolved

### Workflow 4: Status Update
1. Click "Change Status" on task
2. Select new status (In Progress, Waiting, etc.)
3. Add comment/note (optional)
4. Save
5. Status updates in Excel

### Workflow 5: End-of-Week Review
1. Click "Completed tasks" to see what's done
2. Click "Reports" to view week summary
3. Identify patterns in work
4. Plan next week

---

## 📚 More Information

- See **UPDATES_SUMMARY.md** for technical details
- See **IMPLEMENTATION_CHECKLIST.md** for feature checklist
- See **SETUP_README.txt** for initial configuration

---

## 🆘 Support & Questions

If you encounter issues:
1. Check this guide first
2. Review the error message carefully
3. Try refreshing the browser
4. Restart the dashboard
5. Check Excel file is accessible

---

**Last Updated**: December 4, 2026  
**Version**: 6.1.0

---

© 2026 Sushant Singh Pawar · ACMS - Advocate Client Management System · Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE).
