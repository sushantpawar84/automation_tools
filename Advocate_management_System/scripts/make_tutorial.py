# ACMS - Copyright 2026 Sushant Singh Pawar - Apache License 2.0.
"""Create a detailed ACMS PPTX, narrated MP4 and synchronized SRT from real UI screenshots.

    python scripts\\make_tutorial.py --work-dir <session-storage-folder>
    python scripts\\make_tutorial.py --work-dir <session-storage-folder> --capture-only

Uses synthetic data, an isolated server, Chrome, local Windows speech and ffmpeg.
The video is explicitly a narrated screen-based presentation, not a continuous screencast.
"""
import argparse
import json
import math
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
import time
import urllib.request
import wave

from tutorial_content import LESSONS

APP = Path(__file__).resolve().parents[1]
OUT = APP / "docs" / "tutorial"
WIDTH, HEIGHT = 1600, 900
TODAY = "2026-12-09"
NAVY, GOLD, WHITE = "#102A43", "#D5A843", "#FFFFFF"


def api(base, action, **values):
    req = urllib.request.Request(
        base + "/api/action", data=json.dumps(dict(action=action, **values)).encode(),
        headers={"Content-Type": "application/json", "Origin": base},
    )
    with urllib.request.urlopen(req, timeout=90) as response:
        result = json.load(response)
    if result.get("error"):
        raise RuntimeError(result["error"])
    return result


def prepare(work):
    data = work / "demo-data"
    data.mkdir(exist_ok=True)
    workbook = data / "ACMS_Training.xlsx"
    if workbook.exists():
        raise FileExistsError(f"Use a fresh work directory; demo workbook already exists: {workbook}")
    from PIL import Image, ImageDraw, ImageFont
    image = Image.new("RGB", (1400, 850), "white")
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype(r"C:\Windows\Fonts\arial.ttf", 32)
    lines = [
        "FICTIONAL TRAINING DOCUMENT - NOT A COURT RECORD",
        "Civil Court, Pune | Civil Suit 125/2026",
        "Asha Mehta v. Sunrise Estates",
        "Order dated 09/12/2026",
        "",
        "Respondent directed to file reply affidavit within four weeks.",
        "Parties to exchange copies before the next hearing.",
        "Adjourned to 15/01/2027 for further directions.",
    ]
    for i, line in enumerate(lines):
        draw.text((55, 60 + i * 75), line, font=font, fill="black")
    image.save(data / "Fictional_Order.png")
    image.save(data / "Located_Order.png")
    (data / "Fictional_Order.txt").write_text("\n".join(lines), encoding="utf-8")
    (data / "Fictional_Order_v2.txt").write_text(
        "\n".join(lines).replace("four weeks", "three weeks").replace("15/01/2027", "12/01/2027"),
        encoding="utf-8")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = dict(os.environ, TODAY_DASHBOARD_DATA_DIR=str(data), TODAY_DASHBOARD_PORT=str(port),
               TODAY_DASHBOARD_NO_BROWSER="1", TODAY_DASHBOARD_NO_EXCEL="1", TODAY_DASHBOARD_TODAY=TODAY,
               TODAY_DASHBOARD_SAVE_PATH=str(workbook),
               TODAY_DASHBOARD_PICK_FILE=str(data / "ACMS_Moved_Training.xlsx"),
               TODAY_DASHBOARD_PICK_DOC=str(data / "Located_Order.png"))
    return data, env, f"http://127.0.0.1:{port}"


def seed(base, data):
    def save(entity, **values):
        result = api(base, "acms.save", entity=entity, values=values)
        return result["id"]
    client = save("clients", clientType="Individual", name="Asha Mehta", city="Pune",
                  email="asha@example.com", engagement="Active", conflictCheck="Cleared", portalAccess="Yes")
    case = save("cases", clientId=client, title="Mehta v. Sunrise Estates", category="Property",
                stage="Proceedings", status="Open", court="Civil Court", location="Pune", caseNumber="CS 125/2026",
                oppositeParty="Sunrise Estates", shared="Yes", agreedFee=50000)
    hearing = save("hearings", caseId=case, date=TODAY, time="10:30", purpose="Reply and directions",
                   court="Civil Court", itemNo="12", listingVerified="Yes")
    save("hearings", caseId=case, date="2026-12-01", purpose="Notice", court="Civil Court")
    invoice = save("invoices", clientId=client, caseId=case, invoiceDate="2026-12-01",
                   dueDate="2026-12-08", description="Professional fees - first milestone", amount=20000, taxRate=18)
    payment = save("payments", invoiceId=invoice, date="2026-12-05", amount=5000, method="UPI",
                   reference="DEMO-REFERENCE")
    document = save("documents", title="Fictional order - scanned image", category="Court Order",
                    caseId=case, filePath=str(data / "Fictional_Order.png"), documentDate=TODAY, shared="Yes")
    textdoc = save("documents", title="Fictional order - text", category="Court Order",
                   caseId=case, filePath=str(data / "Fictional_Order.txt"), documentDate=TODAY)
    revision = save("documents", title="Fictional revised order - text", category="Court Order",
                    caseId=case, filePath=str(data / "Fictional_Order_v2.txt"), previousVersion=textdoc)
    save("events", title="Prepare reply affidavit", type="Filing Deadline", caseId=case, date="2026-12-23")
    save("events", title="Client evidence conference", type="Client Meeting", caseId=case,
         date=TODAY, time="16:00", location="Office")
    comm = save("communications", clientId=client, caseId=case, channel="Email", direction="Outbound",
                type="Case Update", summary="Draft update: hearing held; reply and next date require advocate verification.",
                approval="Draft", nextAction="Verify order and approve update", nextActionDate="2026-12-10")
    save("communications", clientId=client, caseId=case, channel="Call", type="Document Request",
         summary="Please provide the signed agreement.", nextAction="Follow up for signed agreement",
         nextActionDate="2026-12-10")
    save("expenses", clientId=client, caseId=case, date="2026-12-07", category="Other", amount=750,
         billable="Yes", paidBy="Firm")
    save("staff", name="Training Advocate", role="Senior Advocate", active="Yes", email="advocate@example.com")
    api(base, "acms.addDefaultTemplates")
    return dict(client=client, case=case, hearing=hearing, invoice=invoice, payment=payment,
                document=document, textdoc=textdoc, revision=revision, comm=comm)


def capture(base, work):
    from playwright.sync_api import sync_playwright, expect
    shots = work / "screens"
    shots.mkdir(exist_ok=True)
    errors = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", headless=True)
        page = browser.new_page(viewport={"width": WIDTH, "height": HEIGHT}, device_scale_factor=1)
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.add_init_script("localStorage.setItem('dashLang','en')")
        page.goto(base + "/#dashboard")
        page.wait_for_selector("#workbookSetup")

        def snap(name):
            page.wait_for_timeout(350)
            page.screenshot(path=str(shots / (name + ".png")))
            print(f"Captured: {name}", flush=True)

        def module(name, tab=None):
            page.select_option("#moduleSelect", name)
            page.wait_for_timeout(300)
            if tab:
                page.click(f'.aTab[data-tab="{tab}"]')
                page.wait_for_timeout(300)

        def close():
            while page.locator("dialog[open]").count():
                page.locator("dialog[open]").last.get_by_role("button", name="Close", exact=True).click()
                page.wait_for_timeout(100)

        def record(list_id, record_id):
            page.locator(f'#{list_id} tr[data-id="{record_id}"]').click()

        snap("first-launch")
        page.click("#setupCreateExcel")
        snap("create-workbook")
        page.click("#createWbBtn")
        expect(page.locator("#kpi_cases b")).to_have_text("0")
        snap("fresh-dashboard")
        data_dir = work / "demo-data"
        (data_dir / "ACMS_Training.xlsx").rename(data_dir / "ACMS_Moved_Training.xlsx")
        page.reload()
        expect(page.locator("#missingWorkbook")).to_be_visible()
        snap("missing-workbook")
        page.click("#setupSelectExcel")
        expect(page.locator("#inspectMsg")).to_contain_text("column headers found")
        page.click("#useSheetBtn")
        expect(page.locator("#kpi_cases b")).to_have_text("0")
        ids = seed(base, data_dir)
        page.reload()
        expect(page.locator("#kpi_cases b")).to_have_text("1")
        snap("dashboard")
        page.locator("#briefing").scroll_into_view_if_needed()
        snap("briefing")
        page.evaluate("scrollTo(0,0)")
        module("clients", "all")
        snap("clients")
        page.click("#clientList [data-add]")
        page.locator("dialog form input[name=name]").fill("Example new client")
        snap("client-form")
        close()
        record("clientList", ids["client"])
        expect(page.locator(".c360")).to_contain_text("Asha Mehta")
        snap("client360")
        close()
        module("cases", "all")
        page.click("#caseList [data-add]")
        page.select_option("dialog select[name=clientId]", ids["client"])
        page.fill("dialog input[name=title]", "Example linked matter")
        snap("case-form")
        close()
        record("caseList", ids["case"])
        snap("case")
        close()
        module("cases", "timeline")
        page.select_option(".aPick select", ids["case"])
        snap("timeline")
        module("hearings", "today")
        page.click("#hearingList [data-add]")
        page.select_option("dialog select[name=caseId]", ids["case"])
        snap("hearing-form")
        close()
        module("hearings", "causeList")
        expect(page.locator("#causeList")).to_contain_text("CS 125/2026")
        snap("cause-list")
        module("hearings", "today")
        page.locator(f'tr[data-id="{ids["hearing"]}"]').get_by_role("button", name="Record outcome").click()
        page.select_option("dialog select[name=status]", "Adjourned")
        page.fill("dialog input[name=nextDate]", "2027-01-15")
        page.fill("dialog input[name=nextPurpose]", "Further directions")
        page.fill("dialog textarea[name=outcome]", "Respondent directed to file reply affidavit within four weeks.")
        snap("outcome-form")
        page.click("dialog.acmsDlg button[type=submit]")
        expect(page.locator(".aSuggest .aOk")).to_contain_text("scheduled")
        expect(page.locator(".aSuggest input[name=task0]")).to_have_value("File reply affidavit")
        snap("outcome-review")
        page.get_by_role("button", name="Create selected tasks").click()
        expect(page.locator("dialog[open]")).to_have_count(0)
        module("calendar", "month")
        page.wait_for_selector(".calGrid")
        snap("calendar")
        module("calendar", "events")
        snap("calendar-events")
        module("tasks")
        page.wait_for_selector("#btnCreateTask")
        snap("tasks")
        page.click("#btnFindTasks")
        expect(page.locator("#taskFinderResults")).to_contain_text("File reply affidavit")
        snap("task-finder")
        close()
        module("documents", "caseDocs")
        page.click("#docList [data-add]")
        page.fill("dialog input[name=title]", "Example document link")
        page.fill("dialog input[name=filePath]", str(data_dir))
        page.locator("dialog [data-browse]").click()
        expect(page.locator("dialog input[name=filePath]")).to_have_value(str(data_dir / "Located_Order.png"))
        page.select_option("dialog select[name=caseId]", ids["case"])
        snap("document-form")
        close()
        snap("documents")
        record("docList", ids["document"])
        expect(page.locator(".aFileStatus")).to_contain_text("File available")
        snap("document")
        close()
        (data_dir / "Fictional_Order.png").replace(data_dir / "Located_Order.png")
        record("docList", ids["document"])
        expect(page.locator(".aFileStatus")).to_contain_text("The file was not found")
        snap("missing-document")
        page.locator("[data-locate]").click()
        page.locator("dialog form [data-browse]").click()
        expect(page.locator("dialog form input[name=filePath]")).to_have_value(str(data_dir / "Located_Order.png"))
        snap("locate-document")
        page.locator("dialog.acmsDlg form button[type=submit]").click()
        expect(page.locator(".aFileStatus")).to_contain_text("File available")
        expect(page.locator(".aFileStatus")).to_contain_text("Located_Order.png")
        snap("relinked-document")
        page.get_by_role("button", name="Text / OCR", exact=True).click()
        expect(page.locator("textarea.aText")).to_contain_text("reply", timeout=90000)
        snap("ocr")
        close()
        module("documents", "templates")
        expect(page.locator("#templateList tbody tr")).to_have_count(4)
        snap("templates")
        module("fees", "invoices")
        record("invList", ids["invoice"])
        snap("invoice")
        close()
        module("fees", "payments")
        record("payList", ids["payment"])
        snap("payment")
        close()
        module("fees", "outstanding")
        snap("outstanding")
        module("communications")
        snap("communications")
        record("commList", ids["comm"])
        snap("communication")
        close()
        module("portal")
        page.select_option(".aPick select", ids["client"])
        page.wait_for_selector("#portalPreview")
        expect(page.locator("#portalPreview")).not_to_contain_text("Draft update")
        snap("portal")
        module("reports")
        page.wait_for_selector("#repBody .aKpis")
        snap("reports")
        module("ai")
        snap("ai")
        page.select_option("#aiAnalyse select[name=documentId]", ids["textdoc"])
        page.click('#aiAnalyse [data-op="extract"]')
        page.wait_for_selector("#aiTasksBtn")
        page.locator("#aiOut").scroll_into_view_if_needed()
        snap("ai-extract")
        page.click('#aiAnalyse [data-op="summarize"]')
        page.wait_for_selector("#aiOut .aPoints")
        page.locator("#aiOut").scroll_into_view_if_needed()
        snap("ai-summary")
        page.select_option("#aiCompare select[name=a]", ids["textdoc"])
        page.select_option("#aiCompare select[name=b]", ids["revision"])
        page.click("#aiCompare button[type=submit]")
        page.wait_for_selector("#aiOut .aDiff")
        page.locator("#aiOut").scroll_into_view_if_needed()
        snap("ai-compare")
        for tab, screen in [("staff", "staff"), ("roles", "roles"), ("notifications", "notifications"),
                            ("firm", "firm"), ("lists", "lists"), ("aiOcr", "ai-settings"), ("audit", "audit")]:
            module("admin", tab)
            if tab == "audit":
                page.wait_for_selector("#auditTable")
            snap(screen)
        browser.close()
    if errors:
        raise RuntimeError("Browser errors: " + "; ".join(errors))
    needed = {entry["screen"] for entry in LESSONS}
    missing = needed - {p.stem for p in shots.glob("*.png")}
    if missing:
        raise RuntimeError(f"Missing screenshots: {missing}")
    return shots


def font(size, bold=False):
    from PIL import ImageFont
    return ImageFont.truetype(r"C:\Windows\Fonts\arialbd.ttf" if bold else r"C:\Windows\Fonts\arial.ttf", size)


def wrap(draw, text, face, width):
    lines, line = [], ""
    for word in text.split():
        trial = f"{line} {word}".strip()
        if line and draw.textlength(trial, font=face) > width:
            lines.append(line)
            line = word
        else:
            line = trial
    return lines + [line]


def create_slides(work, shots):
    from PIL import Image, ImageDraw
    from pptx import Presentation
    from pptx.util import Inches, Pt
    from pptx.dml.color import RGBColor
    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(16), Inches(9)
    frames = work / "slides"
    frames.mkdir(exist_ok=True)

    def text(slide, x, y, w, h, value, size, color, bold=False):
        box = slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
        tf = box.text_frame
        tf.word_wrap = True
        p = tf.paragraphs[0]
        p.text = value
        p.font.name, p.font.size, p.font.bold = "Arial", Pt(size), bold
        p.font.color.rgb = RGBColor.from_string(color.lstrip("#"))
        return box

    for i, entry in enumerate(LESSONS, 1):
        slide = prs.slides.add_slide(prs.slide_layouts[6])
        slide.background.fill.solid()
        slide.background.fill.fore_color.rgb = RGBColor.from_string("102A43")
        text(slide, .45, .2, 15, .4, f"ACMS   /   {entry['chapter'].upper()}", 16, GOLD, True)
        text(slide, .45, .7, 15.1, 1.0, entry["title"], 27, WHITE, True)
        for j, step in enumerate(entry["steps"]):
            text(slide, .5, 2.1 + j * 1.45, 4.6, 1.25, f"{j+1}. {step}", 20, WHITE)
        shot = Image.open(shots / (entry["screen"] + ".png")).convert("RGB")
        shot.thumbnail((1020, 630))
        slide.shapes.add_picture(str(shots / (entry["screen"] + ".png")), Inches(5.35), Inches(2.05), width=Inches(10.2))
        text(slide, .5, 7.4, 4.6, .7, "Pause, practise, verify the saved result.", 15, GOLD)
        text(slide, .5, 8.5, 15, .3,
             f"Fictional training data | Advocate review required                         {i:02} / {len(LESSONS):02}", 12, WHITE)
        slide.notes_slide.notes_text_frame.text = entry["narration"]

        canvas = Image.new("RGB", (WIDTH, HEIGHT), NAVY)
        draw = ImageDraw.Draw(canvas)
        draw.text((45, 25), f"ACMS   /   {entry['chapter'].upper()}", font=font(22, True), fill=GOLD)
        title_lines = wrap(draw, entry["title"], font(37, True), 1500)
        for n, line in enumerate(title_lines):
            draw.text((45, 77 + n * 45), line, font=font(37, True), fill=WHITE)
        draw.line((45, 173, 1555, 173), fill=GOLD, width=3)
        for j, step in enumerate(entry["steps"]):
            lines = wrap(draw, f"{j+1}. {step}", font(26), 450)
            if len(lines) > 4:
                raise ValueError(f"Slide {i}: step does not fit: {step}")
            for n, line in enumerate(lines):
                draw.text((50, 215 + j * 145 + n * 34), line, font=font(26), fill=WHITE)
        canvas.paste(shot, (535, 205))
        draw.rectangle((534, 204, 535 + shot.width, 205 + shot.height), outline=GOLD, width=2)
        for n, line in enumerate(wrap(draw, "Pause, practise, verify the saved result.", font(21), 450)):
            draw.text((50, 745 + n * 27), line, font=font(21), fill=GOLD)
        draw.text((50, 855), "Fictional training data | Advocate review required", font=font(18), fill=WHITE)
        draw.text((1430, 855), f"{i:02} / {len(LESSONS):02}", font=font(18), fill=GOLD)
        canvas.save(frames / f"{i:03}.png")
        print(f"Slide {i}/{len(LESSONS)}: {entry['title']}", flush=True)
    prs.core_properties.title = "ACMS - Detailed User Training"
    prs.core_properties.subject = "Advocate Client Management System"
    prs.core_properties.author = "ACMS"
    OUT.mkdir(parents=True, exist_ok=True)
    prs.save(OUT / "ACMS_Tutorial.pptx")
    return frames


def make_narration(work):
    jobs = []
    for i, entry in enumerate(LESSONS, 1):
        for j, sentence in enumerate(re.split(r"(?<=[.!?])\s+", entry["narration"])):
            jobs.append(dict(slide=i, path=str(work / f"voice-{i:03}-{j:02}.wav"), text=sentence))
    path = work / "speech-jobs.json"
    path.write_text(json.dumps(jobs), encoding="utf-8")
    ps = work / "narrate.ps1"
    ps.write_text(
        "param([string]$Jobs)\n$ErrorActionPreference='Stop'\n"
        "Add-Type -AssemblyName System.Speech\n"
        "$voice=New-Object System.Speech.Synthesis.SpeechSynthesizer\n"
        "try {\n $voice.SelectVoice('Microsoft Zira Desktop')\n $voice.Rate=0\n"
        " foreach($job in (Get-Content -LiteralPath $Jobs -Raw -Encoding UTF8 | ConvertFrom-Json)) {\n"
        "  $voice.SetOutputToWaveFile($job.path)\n  $voice.Speak($job.text)\n }\n"
        "} finally {$voice.Dispose()}\n", encoding="utf-8")
    subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ps), "-Jobs", str(path)], check=True)
    return jobs


def timestamp(seconds):
    ms = round(seconds * 1000)
    seconds, ms = divmod(ms, 1000)
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    return f"{hours:02}:{minutes:02}:{seconds:02},{ms:03}"


def encode(work, frames, jobs):
    import imageio_ffmpeg
    ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
    entries, subtitles, chapters = [], [], []
    narration = bytearray()
    master_params = None
    clock = 0.0
    segments = work / "segments"
    segments.mkdir(exist_ok=True)
    for i, entry in enumerate(LESSONS, 1):
        selected = [j for j in jobs if j["slide"] == i]
        with wave.open(selected[0]["path"], "rb") as source:
            params = source.getparams()
        if master_params is None:
            master_params = params
        elif params[:3] != master_params[:3]:
            raise ValueError("Speech format changed between slides")
        rate = params.framerate
        size = params.sampwidth * params.nchannels
        pause = bytes(int(rate * .35) * size)
        audio = bytearray(bytes(int(rate * .7) * size))
        local = .7
        start = clock
        for job in selected:
            with wave.open(job["path"], "rb") as source:
                if source.getparams()[:3] != params[:3]:
                    raise ValueError("Speech format changed within slide")
                data = source.readframes(source.getnframes())
            duration = len(data) / size / rate
            subtitles.append((clock + local, clock + local + duration, job["text"]))
            audio.extend(data)
            audio.extend(pause)
            local += duration + .35
        audio.extend(bytes(int(rate * .65) * size))
        frame_count = math.ceil(len(audio) / size / rate * 5)
        duration = frame_count / 5
        target_bytes = round(duration * rate) * size
        audio.extend(bytes(target_bytes - len(audio)))
        narration.extend(audio)
        segment = segments / f"{i:03}.mp4"
        subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-loop", "1", "-framerate", "5",
                        "-i", str(frames / f"{i:03}.png"), "-frames:v", str(frame_count), "-an",
                        "-c:v", "libx264", "-tune", "stillimage", "-preset", "ultrafast", "-crf", "22",
                        "-pix_fmt", "yuv420p", "-r", "5",
                        "-threads", "2", str(segment)], check=True)
        entries.append(f"file '{segment.as_posix()}'")
        clock += duration
        chapters.append(dict(number=i, start=start, end=clock, title=entry["title"], chapter=entry["chapter"]))
        print(f"Encoded {i}/{len(LESSONS)} ({clock/60:.1f} minutes)", flush=True)
    manifest = work / "concat.txt"
    manifest.write_text("\n".join(entries), encoding="utf-8")
    track = work / "narration.wav"
    with wave.open(str(track), "wb") as target:
        target.setparams(master_params)
        target.writeframes(narration)
    srt = OUT / "ACMS_Tutorial.srt"
    srt.write_text("\n\n".join(f"{i}\n{timestamp(a)} --> {timestamp(b)}\n{text}"
                              for i, (a, b, text) in enumerate(subtitles, 1)) + "\n", encoding="utf-8")
    subprocess.run([ffmpeg, "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(manifest),
                    "-i", str(track), "-i", str(srt), "-map", "0:v", "-map", "1:a", "-map", "2:0",
                    "-c:v", "copy", "-c:a", "aac", "-b:a", "96k", "-c:s", "mov_text",
                    "-metadata:s:s:0", "language=eng", "-movflags", "+faststart",
                    str(OUT / "ACMS_Tutorial.mp4")], check=True)
    (work / "timeline.json").write_text(json.dumps(chapters, indent=2), encoding="utf-8")
    return chapters, subtitles


def documentation(chapters):
    lines = [
        "# ACMS - detailed user training", "",
        "- [Narrated MP4 tutorial](ACMS_Tutorial.mp4)",
        "- [PowerPoint training deck](ACMS_Tutorial.pptx) (editable slides with full speaker notes)",
        "- [Synchronized English subtitles](ACMS_Tutorial.srt)", "",
        f"**{len(LESSONS)} lessons; approximately {chapters[-1]['end']/60:.1f} minutes.** "
        "The video is a narrated screen-based presentation using screenshots captured from the running ACMS application, "
        "not an uninterrupted screencast. English narration uses offline Windows speech. The MP4 also includes a selectable subtitle track.", "",
        "All clients, cases, documents and financial examples are fictional. No live client workbook, credentials or external "
        "AI service is used. Legal facts, deadlines, taxes, sharing and drafts require advocate verification.", "",
        "## Chapters", "", "| Start | Lesson |", "|---|---|",
    ]
    for ch in chapters:
        lines.append(f"| {timestamp(ch['start']).split(',')[0]} | {ch['number']}. {ch['title']} |")
    lines += ["", "## Important product boundaries", "",
              "- The client portal is a reviewed static export, not an authenticated online service.",
              "- Email/WhatsApp actions open composers; there is no automatic delivery guarantee.",
              "- The built-in assistant is local rule-based/extractive processing, not a local LLM.",
              "- OCR requires an available operating-system engine or Tesseract and supporting tools.",
              "- PIN sign-in is not MFA; protect workbook files, documents and backups independently.",
              "- Compiled Windows shipping omits the editable project but cannot prevent reverse engineering.",
              "- Source launchers support Windows/macOS Python setup; native Mac binaries require a Mac build.", "",
              "## Recreate the training", "",
              "Install the development dependencies, then run on Windows with Chrome and the Microsoft Zira voice:", "",
              "```powershell", "python scripts\\make_tutorial.py --work-dir C:\\ACMS-training-session", "```", "",
              "Use a fresh work directory outside the source tree. It holds only synthetic demo data, screenshots, narration "
              "and encoding intermediates; the final three deliverables are written here. `--capture-only` stops after UI capture. "
              "Generation fails on UI assertions, missing screenshots, speech errors or encoding failures.", "",
              "## Detailed transcript", ""]
    for entry in LESSONS:
        lines += [f"### {entry['title']}", "", *[f"{i}. {s}" for i, s in enumerate(entry["steps"], 1)],
                  "", entry["narration"], ""]
    lines += ["---", "", "© 2026 Sushant Singh Pawar · ACMS - Advocate Client Management System · "
              "Licensed under the Apache License, Version 2.0 (see LICENSE and NOTICE).", ""]
    (OUT / "README.md").write_text("\n".join(lines), encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work-dir", required=True, type=Path)
    parser.add_argument("--capture-only", action="store_true")
    parser.add_argument("--reuse-screens", action="store_true",
                        help="Regenerate media from screenshots in an existing work directory.")
    args = parser.parse_args()
    work = args.work_dir.resolve()
    work.mkdir(parents=True, exist_ok=True)
    if work == APP or APP in work.parents:
        raise ValueError("Use session storage outside the source project for temporary training assets")
    if args.reuse_screens:
        shots = work / "screens"
    else:
        data, env, base = prepare(work)
        with (work / "server.log").open("w", encoding="utf-8") as log:
            server = subprocess.Popen([sys.executable, str(APP / "today_dashboard.py")], cwd=APP,
                                      env=env, stdout=log, stderr=subprocess.STDOUT)
            try:
                for _ in range(150):
                    if server.poll() is not None:
                        raise RuntimeError(f"Training server exited: {(work / 'server.log').read_text()}")
                    try:
                        with urllib.request.urlopen(base + "/", timeout=1):
                            break
                    except OSError:
                        time.sleep(.2)
                else:
                    raise TimeoutError("Training server did not become ready")
                shots = capture(base, work)
            finally:
                server.terminate()
                server.wait(timeout=20)
    if args.capture_only:
        print(f"Captured screenshots in {shots}")
        return
    frames = create_slides(work, shots)
    print("Creating offline narration...", flush=True)
    jobs = make_narration(work)
    chapters, subtitles = encode(work, frames, jobs)
    documentation(chapters)
    print(f"Created {len(LESSONS)} slides, {len(subtitles)} subtitles, {chapters[-1]['end']/60:.1f} minutes in {OUT}")


if __name__ == "__main__":
    main()
