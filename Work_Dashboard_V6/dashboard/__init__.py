# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Today Work Dashboard backend. Started by today_dashboard.py (see docs/development/ARCHITECTURE.md).

Modules
  config            paths, settings file, constants
  state             Today list / week plan state
  utils             shared value helpers
  file_dialogs      native open/save dialogs
  excel/            workbook access (live Excel via COM, or the file via openpyxl) with rollback
  layout            header/column detection, dropdown lists
  workbook_setup    selecting and inspecting a workbook
  workbook_template 'Create new Excel'
  tasks             reading tasks, today's recommendations, planning, status updates
  task_editor       Create / Edit task (validated, all-or-nothing)
  validation        form validation rules
  dependencies      task dependency rules
  task_ids          Task ID generation
  server            web server + JSON API
"""
