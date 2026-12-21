# ACMS - Advocate Client Management System - Copyright 2026 Sushant Singh Pawar
# SPDX-License-Identifier: Apache-2.0
"""Verify that slide boundaries, narration and subtitle clocks cannot drift apart."""
import importlib.util
from pathlib import Path
import re
import subprocess
import sys
import wave

import imageio_ffmpeg
from PIL import Image

SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
sys.path.insert(0, str(SCRIPTS))
spec = importlib.util.spec_from_file_location("acms_tutorial", SCRIPTS / "make_tutorial.py")
tutorial = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tutorial)


def test_video_narration_and_subtitles_share_frame_aligned_clock(tmp_path, monkeypatch):
    output = tmp_path / "output"
    output.mkdir()
    frames = tmp_path / "slides"
    frames.mkdir()
    monkeypatch.setattr(tutorial, "OUT", output)
    monkeypatch.setattr(tutorial, "LESSONS", [
        {"title": "First lesson", "chapter": "Demo"},
        {"title": "Second lesson", "chapter": "Demo"},
    ])
    jobs = []
    for i, samples in enumerate((22051, 33077), 1):
        Image.new("RGB", (320, 180), ("navy", "gold")[i-1]).save(frames / f"{i:03}.png")
        speech = tmp_path / f"speech{i}.wav"
        with wave.open(str(speech), "wb") as target:
            target.setparams((1, 2, 22050, 0, "NONE", "not compressed"))
            target.writeframes(b"\x10\x00" * samples)
        jobs.append({"slide": i, "path": str(speech), "text": f"Lesson {i} narration."})
    chapters, subtitles = tutorial.encode(tmp_path, frames, jobs)
    assert all(abs((row["end"] - row["start"]) * 5 - round((row["end"] - row["start"]) * 5)) < 1e-8
               for row in chapters)
    assert abs(subtitles[1][0] - chapters[1]["start"] - .7) < 1e-8
    with wave.open(str(tmp_path / "narration.wav"), "rb") as source:
        assert abs(source.getnframes() / source.getframerate() - chapters[-1]["end"]) < 1e-8
    inspection = subprocess.run(
        [imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-i", str(output / "ACMS_Tutorial.mp4")],
        capture_output=True, text=True, check=False,
    )
    match = re.search(r"Duration: (\d+):(\d+):([\d.]+)", inspection.stderr)
    assert match, inspection.stderr
    hours, minutes, seconds = map(float, match.groups())
    duration = hours * 3600 + minutes * 60 + seconds
    assert abs(duration - chapters[-1]["end"]) < .05
    assert "Video: h264" in inspection.stderr and "Audio: aac" in inspection.stderr
    assert "Subtitle: mov_text" in inspection.stderr
    assert subtitles[-1][1] < duration
