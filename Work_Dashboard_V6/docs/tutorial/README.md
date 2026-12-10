# ORQESTRA - tutorial video

**[ORQESTRA_Tutorial.mp4](ORQESTRA_Tutorial.mp4)** - 8 min 35 s, narrated, with captions (subtitles: [ORQESTRA_Tutorial.srt](ORQESTRA_Tutorial.srt)).

[Interactive tutorial slides](ORQESTRA_Tutorial.pptx) accompany the video: 33 slides with a clickable contents page,
a lesson per feature (highlighted on the real screen, click-to-reveal steps), animated step-by-step flows and a slide
listing all 15 supported languages. Open it in PowerPoint and start the Slide Show.

Recorded automatically on a demo workbook by `scripts/make_tutorial.py`; re-run it after changing the app.

## Chapters

| Time | Chapter |
|---|---|
| 00:00 | Welcome |
| 00:33 | Layout |
| 01:08 | Find tasks |
| 01:47 | Filter today's tasks |
| 02:06 | Today's tasks |
| 03:11 | Add existing tasks |
| 03:41 | Create a task |
| 04:37 | Edit a task |
| 04:51 | Plan my week |
| 05:33 | Completed tasks |
| 05:52 | Reports |
| 06:28 | Reminders |
| 07:13 | Languages |
| 07:35 | Workbook setup |
| 08:23 | That's it |

## Transcript


### Welcome

- `00:00` Welcome to ORQESTRA: Orchestrate Your Work. Own Your Outcomes. This tutorial walks you through every feature: the daily focus list, finding and filtering tasks, creating and editing tasks, dependencies, the week planner, completed tasks, reports, reminders, languages and workbook setup.
- `00:23` The dashboard is a small app that runs on your own computer and works directly with your Excel task tracker. Your data always stays in your Excel file.

### Layout

- `00:33` On the left, the Excel source panel shows which workbook and worksheet are in use, the status column, the header row, and whether the dashboard is working on the file directly, or live inside an open Excel window.
- `00:48` The counters show how many tasks are on today's list, and how many open tasks your tracker has.
- `00:55` The main area is today's focus list. Every working day, the dashboard recommends up to five open tasks, ranked by priority, due date, status, and how long they have been waiting.

### Find tasks

- `01:08` Find tasks sits with the links at the top right of the header. It opens every task in your tracker, whatever its status: open, completed, closed or cancelled. The counter shows how many tasks are in view.
- `01:24` Type in the search box to look through every task detail at once: name, ID, status, category, owner or notes.
- `01:33` Or combine filters: category, subcategory, status, priority, owner, source, and a date range on the due date, start date or last update. The results update as you refine them.

### Filter today's tasks

- `01:47` On the dashboard, Filter today's tasks opens the same finder already limited to today's focus list.
- `01:55` Pick a status, priority or any other filter to see just that slice of today. Switch Show tasks back to All tasks whenever you need the whole tracker.

### Today's tasks

- `02:06` Each card shows the task name, its current status, the task ID, priority, due date, progress, and the next action from your sheet. Urgent and critical tasks get a red edge.
- `02:19` Drag a card by its handle to reorder the list by priority. The new order is saved straight away.
- `02:27` Change Status opens every status from your Master Lists sheet. Pick one and add an optional comment. Both are written to Excel, and the comment is added to the notes column with today's date.
- `02:40` Completed marks a task as done in one click. Excel gets the new status, one hundred percent progress and a dated note, and the card leaves today's list.
- `02:51` Spill to tomorrow moves a task you could not finish to the next working day. Its start date in Excel is updated, and it comes back on that day's list.
- `03:02` Remove takes a task off today's list without changing anything in Excel. It simply goes back to the pool of open tasks.

### Add existing tasks

- `03:11` Add existing tasks lists every open task that is not on today's list or planned for another day. Type in the search box to filter by name, ID, status or priority.
- `03:23` Tick as many tasks as you like. The Add selected button counts your choice, and Select all ticks every visible task. Each row also has its own Add button for a single task.
- `03:36` Click Add selected, and all of them join today's list together.

### Create a task

- `03:41` Create new task opens a form that adapts to the columns in your sheet. Mandatory fields are marked with a star. If something is missing, the message appears right inside the form, and the fields are outlined in red.
- `03:56` Dates are checked as well. The start date must be on or before the due date, and the calendar greys out impossible days.
- `04:06` Dependencies are the tasks that must be finished first. Click the box, search by name, ID or owner, and click tasks to select them. They appear as tags that you can remove with the cross.
- `04:20` Click Create, and the task is written to a new row in Excel with the next task ID, and added to today's list. If Excel refuses the change, nothing is saved at all: the dashboard undoes everything, so your workbook is never half updated.

### Edit a task

- `04:37` Edit opens the same form, filled in with the task's current values. Only the fields you change are written back, and the same checks apply, including protection against circular dependencies.

### Plan my week

- `04:51` Plan my week shows today and the next six days. The number on each day is how many tasks are planned for it, and weekends are shaded.
- `05:00` Pick a day, then use Add existing task to choose the tasks for it.
- `05:07` You can also create a brand new task directly for that day. It is saved to Excel and added to the day's plan.
- `05:17` The pencil edits a task right from the planner, and the cross removes it from that day.
- `05:24` Click Save. Planned tasks are hidden from the other lists until their day arrives, and their start date in Excel is set to that day.

### Completed tasks

- `05:33` Completed tasks lists everything that is completed, closed or cancelled, with priority, due date, and closing notes.
- `05:43` Search filters the list by name, ID, status, priority or notes, and the counter shows how many tasks match.

### Reports

- `05:52` Reports cover open and closed tasks together. The doughnut chart shows how tasks are spread across statuses, and the bar chart shows the priorities.
- `06:03` Owner workload counts each person's tasks, split into open and closed. Click an owner to see all of their tasks, with start date, due date and status. Overdue dates are red, and closed tasks are greyed out.
- `06:19` Due date analysis shows what is overdue, due this week, due this month or later, and which open tasks have no due date at all.

### Reminders

- `06:28` Enable reminders opens the reminder settings. The note explains that reminders appear only on the selected days, and keep repeating until you update them or disable them.
- `06:40` Choose a repeating reminder every one, two, three or five hours, and add as many always remind at times as you need. Then tick the days of the week.
- `06:51` Save, and the header button changes to Update, Disable reminders. Each reminder is a browser notification telling you how many of today's tasks are not in progress yet.
- `07:04` Open it again to change the settings, or click Disable reminders to switch them off. The button then says Enable reminders again.

### Languages

- `07:13` The dashboard speaks fifteen languages. Pick one from the language list at the top, and every screen, button and message switches, including messages from the server. Your choice is remembered.
- `07:27` Your task data from Excel is never translated. Switching back to English is just as quick.

### Workbook setup

- `07:35` Column settings shows the worksheet and the columns the dashboard detected: task, status, task ID, start date, last updated and notes. Correct anything that was detected wrongly, and click Use this worksheet.
- `07:51` Select Excel file lets you switch to a different tracker. The same worksheet and column dialog then opens for it.
- `08:00` No tracker yet? Create new Excel lets you arrange the columns, then creates a ready-made workbook, with dropdown lists from a Master Lists sheet.
- `08:11` Refresh from Excel is available at the top and bottom of the app. It reloads your tracker after workbook edits; when Excel is open, the dashboard refreshes its live copy.

### That's it

- `08:23` That is the complete tour. Start the dashboard any time with Start Today Dashboard, or with the desktop shortcut. Happy planning!
