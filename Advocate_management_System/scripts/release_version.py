# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""Reserve a new semantic version for each build attempt; never silently reuse a release."""
import argparse
from pathlib import Path
import re
import subprocess

APP = Path(__file__).resolve().parents[1]


def version_parts(value):
    if not re.fullmatch(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)", value):
        raise ValueError(f"Expected major.minor.patch, got {value!r}")
    parts = tuple(map(int, value.split(".")))
    if any(n > 65535 for n in parts):
        raise ValueError("Windows version components must not exceed 65535")
    return parts


def next_version(current, requested=None):
    previous = version_parts(current)
    if requested:
        candidate = version_parts(requested)
        if candidate <= previous:
            raise ValueError(f"Build version {requested} must be newer than {current}")
    else:
        candidate = (*previous[:2], previous[2] + 1)
    value = ".".join(map(str, candidate))
    version_parts(value)
    return value


def reserve_version(app, requested=None, include_git_tags=False):
    version_file = app / "app_version.txt"
    previous = version_file.read_text(encoding="ascii").strip()
    versions = [previous]
    for path in (app / "dist").glob("ACMS_*.zip"):
        match = re.fullmatch(r"ACMS_(\d+\.\d+\.\d+)_(?:windows|macos_(?:arm64|x86_64))\.zip", path.name)
        if match:
            versions.append(match.group(1))
    if include_git_tags:
        tags = subprocess.check_output(['git', 'tag', '--list', 'acms-v*'], cwd=app, text=True)
        for tag in tags.splitlines():
            match = re.fullmatch(r"acms-v(\d+\.\d+\.\d+)", tag)
            if match:
                versions.append(match.group(1))
    latest = max(versions, key=version_parts)
    value = next_version(latest, requested)
    version_file.write_text(value + "\n", encoding="ascii")
    return value


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version")
    parser.add_argument("--include-git-tags", action="store_true")
    args = parser.parse_args()
    print(reserve_version(APP, args.version, args.include_git_tags))
