# Copyright (c) 2026 Sushant Singh Pawar, Senior Manager Development. Licensed under the Apache License, Version 2.0. See LICENSE.
"""Builds the training video (MP4) and the animated slide deck (PPTX) from tutorial/record.ts output.

    python tutorial/build.py [work-dir] [out-dir]

Requires: pip install pillow python-pptx imageio-ffmpeg numpy  (narration uses the offline Windows voices via tutorial/speak.ps1)
"""
from __future__ import annotations

import bisect
import hashlib
import json
import os
import re
import subprocess
import sys
import textwrap
import wave
from functools import lru_cache
from pathlib import Path

import imageio_ffmpeg
import numpy as np
from lxml import etree
from PIL import Image, ImageDraw, ImageFont
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Emu, Inches, Pt

ROOT = Path(__file__).resolve().parent.parent
WORK = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / ".tutorial-work"
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "docs" / "training"
VIDEO = OUT / "Service-Test-Studio-Tutorial.mp4"
DECK = OUT / "Service-Test-Studio-Training.pptx"
FPS = 12
W, H = 1280, 720

BG = (11, 11, 36)
BG2 = (27, 10, 53)
CYAN = (34, 228, 255)
MAGENTA = (255, 43, 214)
YELLOW = (255, 225, 77)
TEXT = (232, 234, 255)
MUTED = (154, 163, 217)

FONTS = Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts"


@lru_cache(None)
def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    for name in (["segoeuib.ttf", "arialbd.ttf"] if bold else ["segoeui.ttf", "arial.ttf"]):
        p = FONTS / name
        if p.exists():
            return ImageFont.truetype(str(p), size)
    return ImageFont.load_default(size)


def wrap(draw: ImageDraw.ImageDraw, text: str, fnt: ImageFont.FreeTypeFont, width: int) -> list[str]:
    lines: list[str] = []
    for para in text.split("\n"):
        line = ""
        for word in para.split(" "):
            trial = f"{line} {word}".strip()
            if draw.textlength(trial, font=fnt) <= width or not line:
                line = trial
            else:
                lines.append(line)
                line = word
        lines.append(line)
    return lines


# ---------------------------------------------------------------- video ----


def gradient() -> Image.Image:
    img = Image.new("RGB", (W, H), BG)
    px = ImageDraw.Draw(img)
    for y in range(H):
        f = y / H
        px.line([(0, y), (W, y)], fill=tuple(int(BG[i] + (BG2[i] - BG[i]) * f) for i in range(3)))
    return img


def render_card(card: dict) -> Image.Image:
    img = gradient()
    d = ImageDraw.Draw(img)
    d.rectangle([0, 0, W, 6], fill=MAGENTA)
    d.rectangle([0, 6, W, 10], fill=CYAN)
    kind = card["kind"]
    if kind == "title":
        d.text((W // 2, 280), card["title"], font=font(64, True), fill=CYAN, anchor="mm")
        for i, line in enumerate(wrap(d, card.get("subtitle", ""), font(28), 1000)):
            d.text((W // 2, 360 + i * 40), line, font=font(28), fill=TEXT, anchor="mm")
        d.text((W // 2, 640), "Service Test Studio · Training", font=font(18), fill=MUTED, anchor="mm")
        return img
    d.text((80, 70), card["title"], font=font(46, True), fill=CYAN)
    y = 150
    if card.get("subtitle"):
        d.text((80, 140), card["subtitle"], font=font(28), fill=TEXT)
        y = 210
    if card.get("columns"):
        cw = (W - 80 * 2 - 40) // 2
        for ci, col in enumerate(card["columns"]):
            x = 80 + ci * (cw + 40)
            d.rounded_rectangle([x, y, x + cw, 640], 18, fill=(20, 20, 58), outline=CYAN if ci == 0 else MAGENTA, width=3)
            d.text((x + 28, y + 22), col["heading"], font=font(32, True), fill=CYAN if ci == 0 else MAGENTA)
            yy = y + 90
            for b in col["bullets"]:
                for li, line in enumerate(wrap(d, b, font(24), cw - 80)):
                    if li == 0:
                        d.ellipse([x + 30, yy + 12, x + 40, yy + 22], fill=YELLOW)
                    d.text((x + 56, yy), line, font=font(24), fill=TEXT)
                    yy += 34
                yy += 14
        return img
    for i, b in enumerate(card.get("bullets", [])):
        lines = wrap(d, b, font(28), W - 260)
        d.rounded_rectangle([80, y + 2, 120, y + 42], 10, fill=YELLOW)
        d.text((100, y + 22), str(i + 1), font=font(22, True), fill=(20, 16, 0), anchor="mm")
        for li, line in enumerate(lines):
            d.text((140, y + li * 38), line, font=font(28), fill=TEXT)
        y += len(lines) * 38 + 26
    return img


def caption_overlay(chapter: str, text: str) -> tuple[Image.Image, tuple[int, int]]:
    tmp = ImageDraw.Draw(Image.new("RGB", (1, 1)))
    lines = wrap(tmp, text, font(24), W - 160)[:3]
    h = 24 + len(lines) * 34 + (34 if chapter else 0)
    ov = Image.new("RGBA", (W - 80, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    d.rounded_rectangle([0, 0, W - 81, h - 1], 16, fill=(8, 8, 30, 226), outline=CYAN + (255,), width=2)
    y = 12
    if chapter:
        tw = d.textlength(chapter, font=font(16, True))
        d.rounded_rectangle([20, y, 20 + tw + 24, y + 26], 13, fill=MAGENTA + (255,))
        d.text((32, y + 13), chapter, font=font(16, True), fill=(255, 255, 255), anchor="lm")
        y += 34
    for line in lines:
        d.text((24, y), line, font=font(24), fill=TEXT)
        y += 34
    return ov, (40, H - h - 16)


CURSOR = [(0, 0), (0, 22), (6, 17), (10, 26), (14, 24), (10, 16), (17, 16)]


def draw_cursor(img: Image.Image, x: float, y: float) -> None:
    d = ImageDraw.Draw(img)
    pts = [(x + px, y + py) for px, py in CURSOR]
    d.polygon(pts, fill=(255, 255, 255), outline=(0, 0, 0))
    d.line(pts + [pts[0]], fill=(0, 0, 0), width=2)


# ------------------------------------------------------------ narration ----

SR = 32000  # audio sample rate of the final mix
VOICE = os.environ.get("TUTORIAL_VOICE", "Microsoft Zira Desktop")


def speakable(text: str) -> str:
    """Rewrites caption text so the speech engine reads it naturally."""
    t = text.replace("${variables}", "dollar-brace variables")
    t = re.sub(r"\$\{(\w+)\}", r"variable \1", t)
    t = t.replace("http://<server>:4173", "the server address on port 4173")
    t = re.sub(r"\benv:(\w+)", r"env colon \1", t)
    t = t.replace("→", " to ").replace("…", "").replace("—", ", ").replace("·", ", ")
    t = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", t)  # GetBalanceProcessor -> Get Balance Processor
    t = re.sub(r"\s+([,.])", r"\1", t)
    return re.sub(r"\s+", " ", t).strip()


def narration_items(tl: dict) -> list[dict]:
    """One narration line per caption and per title card, with the source time it starts and the latest point to hold at."""
    card_notes = {s["card"]: s.get("notes", "") for s in tl["slides"] if s.get("card") is not None}
    items = []
    for i, c in enumerate(tl["cards"]):
        text = card_notes.get(i) or ". ".join([c["title"], *( [c["subtitle"]] if c.get("subtitle") else []), *c.get("bullets", [])])
        items.append({"t": c["t"] + 0.3, "hold_max": c["t"] + c["dur"] - 0.5, "text": text})
    for c in tl["captions"]:
        if c["text"]:
            items.append({"t": c["t"], "hold_max": None, "text": c["text"]})
    items.sort(key=lambda x: x["t"])
    starts = [x["t"] for x in items] + [tl["end"]]
    card_starts = sorted(c["t"] for c in tl["cards"])
    for i, it in enumerate(items):
        nxt = min([starts[i + 1]] + [cs for cs in card_starts if cs > it["t"]])
        it["hold_at"] = min(nxt - 0.05, it["hold_max"]) if it["hold_max"] else nxt - 0.05
        it["speech"] = speakable(it["text"])
        it["id"] = "n" + hashlib.sha1(f"{VOICE}|{it['speech']}".encode()).hexdigest()[:12]
    return items


def synthesize(items: list[dict]) -> None:
    folder = WORK / "narration"
    folder.mkdir(exist_ok=True)
    todo = [{"id": it["id"], "text": it["speech"]} for it in items if not (folder / f"{it['id']}.wav").exists()]
    if todo:
        (WORK / "narration.json").write_text(json.dumps(todo), encoding="utf-8")
        subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ROOT / "tutorial" / "speak.ps1"),
                        "-List", str(WORK / "narration.json"), "-OutDir", str(folder), "-Voice", VOICE], check=True)
    for it in items:
        with wave.open(str(folder / f"{it['id']}.wav"), "rb") as w:
            raw = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
            src_rate = w.getframerate()
        n = int(len(raw) * SR / src_rate)
        it["audio"] = np.interp(np.linspace(0, len(raw) - 1, n), np.arange(len(raw)), raw).astype(np.float32)
        it["dur"] = n / SR


class TimeMap:
    """Maps output time to recording time; the recording is frozen during holds so the narration can finish."""

    def __init__(self, holds: list[tuple[float, float]]):
        self.holds = sorted(holds)

    def to_src(self, o: float) -> float:
        offset = 0.0
        for h, length in self.holds:
            if o < h + offset:
                return o - offset
            if o < h + offset + length:
                return h
            offset += length
        return o - offset

    def to_out(self, s: float) -> float:
        return s + sum(length for h, length in self.holds if h < s)

    @property
    def extra(self) -> float:
        return sum(length for _, length in self.holds)


def plan_holds(items: list[dict], t0: float) -> TimeMap:
    holds = []
    for it in items:
        need = it["dur"] + 0.45
        available = it["hold_at"] - it["t"]
        if need > available:
            holds.append((it["hold_at"] - t0, need - available))
    return TimeMap(holds)


def music(seconds: float) -> np.ndarray:
    """Soft ambient pad with a gentle arpeggio (synthesised here, so there are no licensing concerns)."""
    rng = np.random.default_rng(7)
    chords = [[60, 64, 67, 71], [57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 67]]  # Cmaj7 Am7 Fmaj7 G
    bar = 4.0
    hz = lambda m: 440.0 * 2 ** ((m - 69) / 12)  # noqa: E731
    total = int(seconds * SR)
    out = np.zeros(total + SR * 6, dtype=np.float32)
    t_bar = np.arange(int(bar * SR) + SR * 2) / SR
    for b in range(int(seconds / bar) + 1):
        start = int(b * bar * SR)
        chord = chords[b % len(chords)]
        env = np.minimum(1, t_bar / 1.2) * np.clip((bar + 1.6 - t_bar) / 1.6, 0, 1)
        pad = np.zeros_like(t_bar)
        for m in chord:
            for det in (-0.12, 0.12):
                f = hz(m - 12) * 2 ** (det / 12)
                pad += np.sin(2 * np.pi * f * t_bar + rng.uniform(0, 6.28)) + 0.25 * np.sin(4 * np.pi * f * t_bar)
        pad += 0.8 * np.sin(2 * np.pi * hz(chord[0] - 24) * t_bar)
        out[start:start + len(t_bar)] += (pad * env * 0.05).astype(np.float32)
        step = bar / 8
        t_note = np.arange(int(1.6 * SR)) / SR
        for k in range(8):
            m = chord[[0, 1, 2, 3, 2, 1, 2, 3][k]] + 12
            note = np.sin(2 * np.pi * hz(m) * t_note) * np.exp(-t_note * 3.2) * np.minimum(1, t_note / 0.01)
            s = start + int(k * step * SR)
            out[s:s + len(note)] += (note * 0.035).astype(np.float32)
    out = out[:total]
    # Gentle low-pass (short moving average) for a warm sound.
    k = 6
    out = np.convolve(out, np.ones(k, dtype=np.float32) / k, mode="same").astype(np.float32)
    fade = np.ones(total, dtype=np.float32)
    fi, fo = int(2 * SR), int(5 * SR)
    fade[:fi] = np.linspace(0, 1, fi)
    fade[-fo:] = np.linspace(1, 0, fo)
    return out * fade / max(1e-6, float(np.abs(out).max()))


def smooth(x: np.ndarray, win: int) -> np.ndarray:
    """Centred moving average in O(n), for long audio signals."""
    c = np.concatenate([[0.0], np.cumsum(x, dtype=np.float64)])
    half = win // 2
    idx = np.arange(len(x))
    lo, hi = np.clip(idx - half, 0, len(x)), np.clip(idx + half + 1, 0, len(x))
    return ((c[hi] - c[lo]) / (hi - lo)).astype(np.float32)


def mix_audio(items: list[dict], tm: TimeMap, t0: float, seconds: float) -> Path:
    total = int(seconds * SR) + SR
    voice = np.zeros(total, dtype=np.float32)
    for it in items:
        s = int(tm.to_out(it["t"] - t0) * SR)
        a = it["audio"][: max(0, total - s)]
        voice[s:s + len(a)] += a
    peak = float(np.abs(voice).max()) or 1.0
    voice *= 0.9 / peak
    # Duck the music while someone speaks: smoothed speech envelope -> music gain.
    speaking = np.clip(smooth(np.abs(voice), int(0.25 * SR)) / 0.02, 0, 1)
    speaking = smooth(speaking, int(0.4 * SR))
    gain = 0.20 - 0.13 * np.clip(speaking, 0, 1)
    mix = voice + music(total / SR) * gain
    mix = np.clip(mix, -0.98, 0.98)
    path = WORK / "soundtrack.wav"
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((mix * 32767).astype(np.int16).tobytes())
    return path


def build_video(tl: dict) -> None:
    frames = tl["frames"]
    events_start = min([c["t"] for c in tl["captions"]] + [c["t"] for c in tl["cards"]])
    # Screencast timestamps are wall-clock seconds; guard against a different clock base.
    if frames and abs(frames[0]["t"] - events_start) > 600:
        shift = frames[0]["t"] - events_start
        for f in frames:
            f["t"] -= shift
    t0 = min(events_start, frames[0]["t"] if frames else events_start)
    ftimes = [f["t"] for f in frames]
    caps = tl["captions"]
    ctimes = [c["t"] for c in caps]
    cards = tl["cards"]
    moves = tl["moves"]
    clicks = tl["clicks"]

    print("  narration: synthesising speech", flush=True)
    items = narration_items(tl)
    synthesize(items)
    tm = plan_holds(items, t0)
    total = (tl["end"] - t0) + tm.extra
    print(f"  narration: {len(items)} lines, {tm.extra:.0f} s of pauses added for speech", flush=True)
    soundtrack = mix_audio(items, tm, t0, total)

    card_imgs = {i: render_card(c) for i, c in enumerate(cards)}
    cap_cache: dict[int, tuple[Image.Image, tuple[int, int]]] = {}
    frame_cache: dict[str, Image.Image] = {}
    click_out = [tm.to_out(c["t"] - t0) for c in clicks]

    def base_frame(t: float) -> Image.Image:
        i = bisect.bisect_right(ftimes, t) - 1
        if i < 0:
            return gradient()
        f = frames[i]["file"]
        if f not in frame_cache:
            frame_cache.clear()
            frame_cache[f] = Image.open(WORK / "frames" / f).convert("RGB").resize((W, H))
        return frame_cache[f]

    def cursor_at(t: float) -> tuple[float, float]:
        pos = (W / 2, H / 2)
        for m in moves:
            if m["t0"] > t:
                break
            if t >= m["t1"]:
                pos = (m["x1"], m["y1"])
            else:
                f = (t - m["t0"]) / (m["t1"] - m["t0"])
                f = f * f * (3 - 2 * f)
                pos = (m["x0"] + (m["x1"] - m["x0"]) * f, m["y0"] + (m["y1"] - m["y0"]) * f)
        return pos

    OUT.mkdir(parents=True, exist_ok=True)
    meta = WORK / "chapters.txt"
    chapters: list[tuple[float, str]] = [(tm.to_out(c["t"] - t0), c["title"]) for c in cards]
    last = None
    for c in caps:
        if c["chapter"] and c["chapter"] != last:
            chapters.append((tm.to_out(c["t"] - t0), c["chapter"]))
        last = c["chapter"] or last
    chapters.sort()
    with meta.open("w", encoding="utf-8") as fh:
        fh.write(";FFMETADATA1\ntitle=Service Test Studio - Training\n")
        for i, (start, name) in enumerate(chapters):
            end = chapters[i + 1][0] if i + 1 < len(chapters) else total
            fh.write(f"[CHAPTER]\nTIMEBASE=1/1000\nSTART={int(start * 1000)}\nEND={int(end * 1000)}\ntitle={name}\n")

    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg, "-y", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
        "-i", str(soundtrack),
        "-f", "ffmetadata", "-i", str(meta), "-map", "0:v", "-map", "1:a", "-map_metadata", "2", "-map_chapters", "2",
        "-c:v", "libx264", "-preset", "slow", "-crf", "24", "-tune", "stillimage", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "96k", "-shortest", "-movflags", "+faststart", str(VIDEO),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    n = int(total * FPS)
    for k in range(n):
        o = k / FPS
        t = t0 + tm.to_src(o)
        active_card = next((i for i, c in enumerate(cards) if c["t"] <= t < c["t"] + c["dur"]), None)
        img = base_frame(t).copy()
        if active_card is None:
            ci = bisect.bisect_right(ctimes, t) - 1
            if ci >= 0 and caps[ci]["text"]:
                if ci not in cap_cache:
                    cap_cache[ci] = caption_overlay(caps[ci]["chapter"], caps[ci]["text"])
                ov, pos = cap_cache[ci]
                img.paste(ov, pos, ov)
            d = ImageDraw.Draw(img, "RGBA")
            for c, co in zip(clicks, click_out):
                age = o - co
                if 0 <= age < 0.6:
                    r = 10 + age * 60
                    a = int(220 * (1 - age / 0.6))
                    d.ellipse([c["x"] - r, c["y"] - r, c["x"] + r, c["y"] + r], outline=YELLOW + (a,), width=4)
            cx, cy = cursor_at(t)
            draw_cursor(img, cx, cy)
        else:
            c = cards[active_card]
            alpha = min(1.0, (t - c["t"]) / 0.4, (c["t"] + c["dur"] - t) / 0.4)
            img = Image.blend(img, card_imgs[active_card], max(0.0, alpha))
        proc.stdin.write(img.tobytes())
        if k % (FPS * 60) == 0:
            print(f"  video {o / 60:.0f} / {total / 60:.1f} min", flush=True)
    proc.stdin.close()
    if proc.wait() != 0:
        raise SystemExit("ffmpeg failed")
    print(f"Video: {VIDEO} ({VIDEO.stat().st_size / 1e6:.1f} MB, {total / 60:.1f} min, narrated with music)")


# ----------------------------------------------------------------- deck ----

SLIDE_W, SLIDE_H = Inches(13.333), Inches(7.5)
HEX = lambda c: RGBColor(*c)  # noqa: E731


class Animator:
    """Adds automatic ("after previous") fade-in entrance animations and a fade transition to a slide."""

    def __init__(self) -> None:
        self.steps: list[list[int]] = []

    def step(self, *shapes) -> None:
        self.steps.append([s.shape_id for s in shapes])

    def apply(self, slide, transition: str = "fade") -> None:
        sld = slide._element
        P = "http://schemas.openxmlformats.org/presentationml/2006/main"
        trans = etree.SubElement(sld, qn("p:transition"), spd="med")
        etree.SubElement(trans, qn("p:push" if transition == "push" else "p:fade"), **({"dir": "u"} if transition == "push" else {}))
        if not self.steps:
            return
        ids = iter(range(3, 10_000))
        groups = []
        delay = 0
        dur = 500
        for step in self.steps:
            effects = []
            for j, spid in enumerate(step):
                effects.append(f"""
<p:par><p:cTn id="{next(ids)}" presetID="10" presetClass="entr" presetSubtype="0" fill="hold" grpId="0" nodeType="{'afterEffect' if j == 0 else 'withEffect'}">
 <p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>
  <p:set><p:cBhvr><p:cTn id="{next(ids)}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>
   <p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr>
   <p:to><p:strVal val="visible"/></p:to></p:set>
  <p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="{next(ids)}" dur="{dur}"/><p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl></p:cBhvr></p:animEffect>
 </p:childTnLst></p:cTn></p:par>""")
            groups.append(f'<p:par><p:cTn id="{next(ids)}" fill="hold"><p:stCondLst><p:cond delay="{delay}"/></p:stCondLst><p:childTnLst>{"".join(effects)}</p:childTnLst></p:cTn></p:par>')
            delay += dur + 350
        bld = "".join(f'<p:bldP spid="{spid}" grpId="0" animBg="1"/>' for step in self.steps for spid in step if self._is_sp(slide, spid))
        xml = f"""<p:timing xmlns:p="{P}"><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>
<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>
<p:par><p:cTn id="{next(ids)}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst>
<p:childTnLst>{"".join(groups)}</p:childTnLst></p:cTn></p:par>
</p:childTnLst></p:cTn>
<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>
<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>
</p:childTnLst></p:cTn></p:par></p:tnLst>{f"<p:bldLst>{bld}</p:bldLst>" if bld else ""}</p:timing>"""
        sld.append(etree.fromstring(xml))

    @staticmethod
    def _is_sp(slide, spid: int) -> bool:
        return any(s.shape_id == spid and s._element.tag == qn("p:sp") for s in slide.shapes)


def background(slide) -> None:
    fill = slide.background.fill
    fill.gradient()
    fill.gradient_angle = 90
    stops = fill.gradient_stops
    stops[0].color.rgb = HEX(BG2)
    stops[0].position = 0
    stops[1].color.rgb = HEX(BG)
    stops[1].position = 1.0
    for i, col in enumerate((MAGENTA, CYAN)):
        bar = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, Emu(i * Inches(0.06)), SLIDE_W, Inches(0.06))
        bar.fill.solid()
        bar.fill.fore_color.rgb = HEX(col)
        bar.line.fill.background()


def textbox(slide, x, y, w, h, text, size=18, color=TEXT, bold=False, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP):
    tb = slide.shapes.add_textbox(x, y, w, h)
    tf = tb.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = anchor
    tf.margin_left = tf.margin_right = Inches(0.05)
    p = tf.paragraphs[0]
    p.alignment = align
    r = p.add_run()
    r.text = text
    r.font.size = Pt(size)
    r.font.bold = bold
    r.font.name = "Segoe UI"
    r.font.color.rgb = HEX(color)
    return tb


def pill(slide, x, y, w, h, text, fill, color=(20, 16, 0), size=12, shape=MSO_SHAPE.ROUNDED_RECTANGLE):
    s = slide.shapes.add_shape(shape, x, y, w, h)
    s.fill.solid()
    s.fill.fore_color.rgb = HEX(fill)
    s.line.fill.background()
    tf = s.text_frame
    tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = Inches(0.02)
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE
    p = tf.paragraphs[0]
    p.alignment = PP_ALIGN.CENTER
    r = p.add_run()
    r.text = text
    r.font.size = Pt(size)
    r.font.bold = True
    r.font.name = "Segoe UI"
    r.font.color.rgb = HEX(color)
    return s


def footer(slide, n: int) -> None:
    textbox(slide, Inches(0.4), Inches(7.05), Inches(6), Inches(0.35), "Service Test Studio · Training", 10, MUTED)
    textbox(slide, Inches(11.9), Inches(7.05), Inches(1.0), Inches(0.35), str(n), 10, MUTED, align=PP_ALIGN.RIGHT)


def notes(slide, text: str) -> None:
    if text:
        slide.notes_slide.notes_text_frame.text = text


def card_slide(prs, card: dict, slide_info: dict, n: int) -> None:
    s = prs.slides.add_slide(prs.slide_layouts[6])
    background(s)
    anim = Animator()
    kind = card["kind"]
    if kind == "title":
        t = textbox(s, Inches(0.8), Inches(2.4), Inches(11.7), Inches(1.2), card["title"], 54, CYAN, True, PP_ALIGN.CENTER)
        sub = textbox(s, Inches(1.5), Inches(3.7), Inches(10.3), Inches(1.0), card.get("subtitle", ""), 24, TEXT, align=PP_ALIGN.CENTER)
        anim.step(t)
        anim.step(sub)
    else:
        title = textbox(s, Inches(0.7), Inches(0.45), Inches(12), Inches(0.9), card["title"], 38, CYAN, True)
        y = Inches(1.45)
        if card.get("subtitle"):
            textbox(s, Inches(0.7), Inches(1.3), Inches(12), Inches(0.6), card["subtitle"], 22, TEXT)
            y = Inches(2.1)
        anim.step(title)
        if card.get("columns"):
            cw = Inches(5.8)
            for ci, col in enumerate(card["columns"]):
                accent = CYAN if ci == 0 else MAGENTA
                box = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(0.7) + ci * (cw + Inches(0.35)), y, cw, Inches(5.1))
                box.adjustments[0] = 0.06
                box.fill.solid()
                box.fill.fore_color.rgb = HEX((20, 20, 58))
                box.line.color.rgb = HEX(accent)
                box.line.width = Pt(2.5)
                tf = box.text_frame
                tf.word_wrap = True
                tf.vertical_anchor = MSO_ANCHOR.TOP
                tf.margin_left = tf.margin_right = Inches(0.3)
                tf.margin_top = Inches(0.25)
                p = tf.paragraphs[0]
                r = p.add_run()
                r.text = col["heading"]
                r.font.size, r.font.bold, r.font.name = Pt(28), True, "Segoe UI"
                r.font.color.rgb = HEX(accent)
                for b in col["bullets"]:
                    p = tf.add_paragraph()
                    p.space_before = Pt(10)
                    r = p.add_run()
                    r.text = f"•  {b}"
                    r.font.size, r.font.name = Pt(18), "Segoe UI"
                    r.font.color.rgb = HEX(TEXT)
                anim.step(box)
        else:
            for i, b in enumerate(card.get("bullets", [])):
                num = pill(s, Inches(0.7), y + Inches(0.05), Inches(0.42), Inches(0.42), str(i + 1), YELLOW, size=14)
                tb = textbox(s, Inches(1.3), y, Inches(11.3), Inches(0.85), b, 22, TEXT)
                anim.step(num, tb)
                y += Inches(0.95)
    footer(s, n)
    notes(s, slide_info.get("notes", ""))
    anim.apply(s, "push" if kind in ("part", "summary") else "fade")


def shot_slide(prs, info: dict, n: int) -> None:
    s = prs.slides.add_slide(prs.slide_layouts[6])
    background(s)
    anim = Animator()
    if info["chapter"]:
        textbox(s, Inches(0.35), Inches(0.22), Inches(8), Inches(0.4), info["chapter"].upper(), 12, MAGENTA, True)
    textbox(s, Inches(0.35), Inches(0.5), Inches(12.5), Inches(0.7), info["title"], 28, CYAN, True)
    img_x, img_y, img_w = Inches(0.35), Inches(1.3), Inches(8.6)
    img_h = int(img_w * H / W)
    frame = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, img_x - Inches(0.03), img_y - Inches(0.03), img_w + Inches(0.06), img_h + Inches(0.06))
    frame.fill.solid()
    frame.fill.fore_color.rgb = HEX(CYAN)
    frame.line.fill.background()
    s.shapes.add_picture(str(WORK / "shots" / info["file"]), img_x, img_y, img_w, img_h)
    scale = img_w / W
    for i, b in enumerate(info["boxes"]):
        x, y = img_x + int(b["x"] * scale), img_y + int(b["y"] * scale)
        w, h = max(int(b["w"] * scale), Inches(0.2)), max(int(b["h"] * scale), Inches(0.15))
        rect = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, x, y, w, h)
        rect.adjustments[0] = 0.04
        rect.fill.background()
        rect.line.color.rgb = HEX(YELLOW)
        rect.line.width = Pt(3)
        label = b.get("label") or str(i + 1)
        tag_w = Inches(0.25 + 0.085 * len(label))
        tag_y = y - Inches(0.3) if y - Inches(0.3) > img_y else y + Inches(0.04)
        tag = pill(s, min(x, img_x + img_w - tag_w), tag_y, tag_w, Inches(0.28), f"{i + 1}  {label}", YELLOW, size=11)
        anim.step(rect, tag)
    panel = s.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(9.2), Inches(1.3), Inches(3.8), img_h)
    panel.adjustments[0] = 0.05
    panel.fill.solid()
    panel.fill.fore_color.rgb = HEX((20, 20, 58))
    panel.line.color.rgb = HEX(MAGENTA)
    panel.line.width = Pt(1.5)
    textbox(s, Inches(9.4), Inches(1.42), Inches(3.4), Inches(0.4), "On this screen", 14, MAGENTA, True)
    y = Inches(1.9)
    for b in info["bullets"]:
        lines = max(1, len(textwrap.wrap(b, 34)))
        tb = textbox(s, Inches(9.4), y, Inches(3.45), Inches(0.33 * lines + 0.1), f"▸ {b}", 14, TEXT)
        anim.step(tb)
        y += Inches(0.33 * lines + 0.22)
    footer(s, n)
    notes(s, info.get("notes", ""))
    anim.apply(s)


def build_deck(tl: dict) -> None:
    prs = Presentation()
    prs.slide_width, prs.slide_height = SLIDE_W, SLIDE_H
    for i, info in enumerate(tl["slides"], start=1):
        if info.get("card") is not None:
            card_slide(prs, tl["cards"][info["card"]], info, i)
        else:
            shot_slide(prs, info, i)
    OUT.mkdir(parents=True, exist_ok=True)
    prs.save(DECK)
    print(f"Deck: {DECK} ({DECK.stat().st_size / 1e6:.1f} MB, {len(tl['slides'])} slides)")


if __name__ == "__main__":
    timeline = json.loads((WORK / "timeline.json").read_text(encoding="utf-8"))
    what = os.environ.get("TUTORIAL_BUILD", "all")
    if what in ("all", "deck"):
        build_deck(timeline)
    if what in ("all", "video"):
        build_video(timeline)
