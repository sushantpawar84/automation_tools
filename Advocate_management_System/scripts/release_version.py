"""Reserve a new semantic version for each build attempt; never silently reuse a release."""
import argparse
from pathlib import Path
import re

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


def reserve_version(app, requested=None):
    version_file = app / "app_version.txt"
    previous = version_file.read_text(encoding="ascii").strip()
    versions = [previous]
    for path in (app / "dist").glob("ACMS_*_windows.zip"):
        match = re.fullmatch(r"ACMS_(\d+\.\d+\.\d+)_windows\.zip", path.name)
        if match:
            versions.append(match.group(1))
    latest = max(versions, key=version_parts)
    value = next_version(latest, requested)
    version_file.write_text(value + "\n", encoding="ascii")
    return value


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version")
    args = parser.parse_args()
    print(reserve_version(APP, args.version))
