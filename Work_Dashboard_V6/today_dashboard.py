# Today Work Dashboard
# Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
# Source: https://github.com/sushantpawar84/automation_tools
"""Master entry point: starts the local dashboard server and opens it in the browser.

The application code lives in the `dashboard` package and the web page in `static/`;
see docs/development/ARCHITECTURE.md for the module map.
"""
from dashboard.server import main

if __name__=='__main__':
    main()
