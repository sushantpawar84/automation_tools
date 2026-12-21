# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""Command-line options for the test suites (must live at the tests root so pytest sees them at start-up)."""
import os


def pytest_addoption(parser):
    parser.addoption('--headed', action='store_true', help='show the browser while the E2E tests run')
    parser.addoption('--slowmo', type=int, default=0, help='slow every browser action down by this many ms')
    parser.addoption('--browser-channel', default=os.environ.get('E2E_BROWSER_CHANNEL', 'chrome'),
                     help='installed browser for E2E tests: chrome (default), msedge, or chromium (Playwright download)')
