# Today Work Dashboard - Copyright 2026 Sushant Singh Pawar
# Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE in the repository root).
"""Excel access. Use `use_book(fn, write=...)`; it picks the live Excel copy (COM) or the file (openpyxl)."""
from .errors import WorkbookLocked
from .access import use_book
from .com_backend import ComBook

__all__=['use_book','ComBook','WorkbookLocked']
