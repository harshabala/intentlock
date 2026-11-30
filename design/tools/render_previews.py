"""Render every screen in design/preview/scenarios.json from the real extension pages, with fixture data only.

Usage: python3 -I design/tools/render_previews.py <repo> [id-substring ...]

Starts design/preview/serve.py on 127.0.0.1, then runs a headless Chromium (the Playwright-cached
chrome-headless-shell, or $PREVIEW_CHROME) with a throwaway profile for each screen and theme, writing
design/preview/renders/<id>-<theme>.png. These are the reference captures placed beside each frame on the
Screens page of the .fig. Nothing is installed and no network outside 127.0.0.1 is used.
"""

import glob
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

try:
    from PIL import Image  # optional: verifies each render reached its scripted state
except ImportError:
    Image = None

repo = Path(sys.argv[1]).resolve()
only = sys.argv[2:]
design = repo / "design"
scenarios = json.loads((design / "preview" / "scenarios.json").read_text(encoding="utf-8"))["screens"]
out = design / "preview" / "renders"
out.mkdir(parents=True, exist_ok=True)


def find_chrome() -> str:
    if os.environ.get("PREVIEW_CHROME"):
        return os.environ["PREVIEW_CHROME"]
    hits = sorted(glob.glob(os.path.expanduser(
        "~/Library/Caches/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-*/chrome-headless-shell")))
    hits += sorted(glob.glob(os.path.expanduser("~/.cache/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell")))
    if not hits:
        sys.exit("No headless Chromium found. Set PREVIEW_CHROME to a chrome-headless-shell binary.")
    return hits[-1]


chrome = find_chrome()
with socket.socket() as probe:  # a free loopback port, so a stray server cannot answer instead
    probe.bind(("127.0.0.1", 0))
    port = probe.getsockname()[1]
server = subprocess.Popen([sys.executable, "-I", str(design / "preview" / "serve.py"), str(port)],
                          stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    for _ in range(50):
        try:
            urllib.request.urlopen(f"http://127.0.0.1:{port}/manifest.json", timeout=1)
            break
        except OSError:
            time.sleep(0.1)
    profile = Path(tempfile.mkdtemp(prefix="intentlock-preview-"))
    count = 0
    for sc in scenarios:
        if only and not any(o in sc["id"] for o in only):
            continue
        for theme in sc["themes"]:
            w, h = sc["size"]
            sep = "&" if "?" in sc["url"] else "?"
            path = sc["url"].replace("#", "%23").replace(" ", "%20")  # selectors in do= carry '#'
            url = f"http://127.0.0.1:{port}{path}{sep}theme={theme}"
            dest = out / f"{sc['id']}-{theme}.png"
            for attempt in range(4):
                budget = 8000 + attempt * 4000
                subprocess.run([chrome, "--headless", "--disable-gpu", "--no-first-run", "--hide-scrollbars",
                                "--disable-background-networking", "--force-device-scale-factor=1",
                                # Headless virtual time never advances CSS transitions, so captures would freeze
                                # mid-transition. Reduced motion is a supported mode with every transition off.
                                *([] if sc.get("motion") == "full" else ["--force-prefers-reduced-motion"]),
                                f"--user-data-dir={profile}", f"--window-size={w},{h}",
                                f"--virtual-time-budget={budget}", f"--screenshot={dest}", url],
                               check=True, capture_output=True, timeout=90)
                if Image is None:
                    break
                im = Image.open(dest).convert("RGB")
                if im.getpixel((0, 0)) == (255, 0, 255):  # chrome-shim.js marks a finished scripted state
                    im.putpixel((0, 0), im.getpixel((1, 0)))
                    im.save(dest)
                    break
                print(f"  {sc['id']}-{theme}: not ready, retrying", file=sys.stderr)
            else:
                print(f"  {sc['id']}-{theme}: never reached its state", file=sys.stderr)
            count += 1
            print(f"rendered {dest.relative_to(repo)}")
    shutil.rmtree(profile, ignore_errors=True)
    print(f"{count} renders")
finally:
    server.terminate()
