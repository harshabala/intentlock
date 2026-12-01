"""Build the complete design/intentlock.fig: Tokens, Motion, Components, States, Screens and Flows (2026-11-30).

Usage: python3 -I design/tools/build_full_fig.py <repo> [--no-base] [--no-export]

1. Runs build_fig.py (Tokens and Motion pages, colour and dimension variables) unless --no-base.
2. Reads design/inventory.md (Screens, Components and Flows tables), design/preview/scenarios.json and the reference
   captures in design/preview/renders/ (run render_previews.py first), writes design/flows.json from the inventory
   flows and the HOTSPOTS table below, then runs build_full_fig.js inside `openpencil eval -w`.
3. Writes design/component-map.json and checks coverage: every inventory component variant, screen and flow must
   exist in the file, or the script exits 1.
4. Exports each page to design/screenshots/<page>.png at 0.5x unless --no-export.
Requires the openpencil CLI (0.17.0). Pillow is used to shrink the reference captures when present, else `sips`.
"""

import base64
import io
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

repo = Path(sys.argv[1]).resolve()
args = set(sys.argv[2:])
design = repo / "design"
tools = design / "tools"
fig = design / "intentlock.fig"

# ───────────── inventory ─────────────
inv_text = (design / "inventory.md").read_text(encoding="utf-8")


def table(heading: str) -> list[list[str]]:
    sec = inv_text.split(f"## {heading}", 1)[1].split("\n## ", 1)[0]
    rows = []
    for line in sec.splitlines():
        if not line.startswith("| ") or line.startswith("|---"):
            continue
        cells = [c.strip() for c in line.strip().strip("|").split("|")]
        if cells[0] in ("Frame", "Component", "Flow", "Mode"):
            continue
        rows.append(cells)
    return rows


inv_screens = table("Screens")
inv_components: dict[str, list[dict]] = {}
comp_sources: dict[str, list[str]] = {}
for name, variant, states, source in table("Components"):
    inv_components.setdefault(name, []).append({"variant": variant, "states": [s.strip() for s in states.split(",")]})
    for s in source.split(","):
        s = s.strip()
        if s and s not in comp_sources.setdefault(name, []):
            comp_sources[name].append(s)
inv_flows = [{"name": n, "screens": ["Screen / " + s.strip() for s in frames.split("→")], "source": src}
             for n, frames, src in table("Flows")]

scenarios = json.loads((design / "preview" / "scenarios.json").read_text(encoding="utf-8"))["screens"]
missing = {r[0] for r in inv_screens} ^ {s["name"] for s in scenarios}
if missing:
    sys.exit(f"inventory.md and scenarios.json disagree on screens: {sorted(missing)}")

# ───────────── flows.json ─────────────
# (from, to) -> (hotspot node name inside the `from` frame, label). Hotspots are instance names set in build_full_fig.js.
HOTSPOTS = {
    ("Onboarding / Declare intent", "Onboarding / Lock strength"): ("Button / Continue", "Continue"),
    ("Onboarding / Lock strength", "Onboarding / Lock rehearsal"): ("Button / Save and continue", "Save and continue"),
    ("Onboarding / Lock rehearsal", "New tab"): ("Button / Got it", "Got it"),
    ("Onboarding / Lock strength", "Onboarding / Lock strength saving"): ("Button / Save and continue", "Save and continue"),
    ("Onboarding / Lock strength saving", "Onboarding / Lock strength error"): ("Button / Saving...", "Save fails"),
    ("New tab", "New tab / Filled"): ("Input / Intent", "Type an intent and minutes"),
    ("New tab / Filled", "New tab / Starting"): ("Button / Lock in", "Lock in"),
    ("New tab / Starting", "Active session"): ("Button / Starting session…", "Session starts"),
    ("New tab", "New tab / Intent missing"): ("Button / Lock in", "Lock in with no intent"),
    ("New tab / Intent missing", "New tab / Filled"): ("Input / Intent", "Type an intent"),
    ("New tab / Filled", "New tab / Budget invalid"): ("Input / Minutes", "Minutes not 1–480, Lock in"),
    ("New tab", "New tab / Keyboard shortcuts"): ("Button / Keyboard shortcuts", "?"),
    ("New tab / Keyboard shortcuts", "New tab"): ("Button / Close", "Close"),
    ("Active session", "Active session / Try the lock failed"): ("Button / Try the lock", "Try the lock"),
    ("Active session", "Active session / Paused"): ("Button / Pause timer", "Pause timer"),
    ("Active session / Paused", "Active session"): ("Button / Resume timer", "Resume timer"),
    ("Active session", "Web page"): ("Next step", "Go to a page"),
    ("Web page", "Check-in"): ("Page / Content", "Page looks unrelated"),
    ("Check-in", "Web page"): ("Check-in / Yes", "Yes, this is for my task"),
    ("Web page", "Lock"): ("Page / Content", "Drift detected"),
    ("Lock", "Lock / Why missing"): ("Button / Continue anyway", "Continue anyway, no why"),
    ("Lock / Why missing", "Lock / Sending"): ("Button / Continue anyway", "Write why, Continue anyway"),
    ("Lock / Sending", "Web page"): ("Input / Why", "Allowed for 5 minutes"),
    ("Lock", "Lock / End session dialog"): ("Link / End session", "End session"),
    ("Lock / End session dialog", "Web page"): ("Dialog / End session", "End session"),
    ("Active session / Budget exceeded", "Lock / Time budget"): ("Session timer", "Budget runs out"),
    ("Lock / Time budget", "Lock / End session dialog"): ("Link / End session", "End session"),
    ("Active session", "Active session / End session dialog"): ("Button / End session", "End session"),
    ("Active session / End session dialog", "Session report"): ("Dialog / End session", "End session"),
    ("Session report", "History"): ("Link / View in history", "View in history"),
    ("Popup / Active", "Popup / End session dialog"): ("Button / End session", "End session"),
    ("Popup / End session dialog", "Session report"): ("Dialog / End session", "End session"),
    ("Popup / Last session", "Settings"): ("Link / Settings", "Settings"),
    ("Settings", "Settings / Saved"): ("Button / Save site policies", "Save site policies"),
    ("Settings", "Settings / Advanced open"): ("Disclosure / Advanced", "Advanced"),
    ("Settings / Advanced open", "Settings / API key error"): ("Button / Save provider settings", "Save without a key"),
    ("Settings", "Settings / Delete armed"): ("Button / Delete all data", "Delete all data"),
    ("Settings / Delete armed", "Settings / Deleting"): ("Button / Confirm delete", "Confirm delete"),
    ("Popup / Active", "Stats"): ("Link / View stats", "View stats"),
    ("Stats", "History"): ("Link / Session history", "Session history"),
    ("History", "History / No match"): ("Input / Search", "Search"),
    ("Settings", "Diagnostics"): ("Button / Open diagnostics log", "Open diagnostics log"),
    ("Diagnostics", "Diagnostics / Copied"): ("Button / Copy log", "Copy log"),
    ("Diagnostics", "Diagnostics / Hold to clear"): ("Button / Clear log", "Press and hold"),
    ("Diagnostics / Hold to clear", "Diagnostics / Empty"): ("Button / Clear log", "Hold 1.2 s"),
    ("Fallback lock", "Fallback lock / Why missing"): ("Button / Continue anyway", "Continue anyway, no why"),
    ("Fallback lock / Why missing", "Fallback lock / Override accepted"): ("Button / Continue anyway", "Write why, Continue anyway"),
    ("Fallback lock / Could not load", "Fallback lock"): ("Button / Try again", "Try again"),
    ("Fallback lock", "Fallback lock / Update failed"): ("Input / Why", "Write why, update fails"),
    ("Fallback lock", "Fallback lock / End session dialog"): ("Link / End session", "End session"),
    ("Fallback lock / End session dialog", "Fallback lock / Session ended"): ("Dialog / End session", "End session"),
    ("Fallback lock / No longer active", "New tab"): ("Button / Start a new session", "Start a new session"),
}
links, seen = [], set()
for fl in inv_flows:
    for a, b in zip(fl["screens"], fl["screens"][1:]):
        key = (a.removeprefix("Screen / "), b.removeprefix("Screen / "))
        if key not in HOTSPOTS:
            sys.exit(f"flow {fl['name']}: no hotspot for {key}")
        if key in seen:
            continue
        seen.add(key)
        hs, label = HOTSPOTS[key]
        links.append({"from": a, "hotspot": hs, "to": b, "label": label, "back": key[1] in ("New tab",) and "shortcuts" in key[0].lower()})
flows_json = {"page": "Screens", "start": "Screen / New tab", "links": links,
              "flows": [{"name": f["name"], "screens": f["screens"]} for f in inv_flows]}
(design / "flows.json").write_text(json.dumps(flows_json, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")

# ───────────── reference captures ─────────────
try:
    from PIL import Image
except ImportError:
    Image = None


def png_b64(path: Path, scale: float) -> dict:
    if Image is not None:
        im = Image.open(path).convert("RGB")
        w, h = round(im.width * scale), round(im.height * scale)
        im = im.resize((w, h), Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "PNG", optimize=True)
        return {"b64": base64.b64encode(buf.getvalue()).decode(), "w": w, "h": h, "scale": scale}
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "x.png"
        info = subprocess.run(["sips", "-g", "pixelWidth", str(path)], capture_output=True, text=True).stdout.split()
        w = round(int(info[-1]) * scale)
        subprocess.run(["sips", "--resampleWidth", str(w), str(path), "--out", str(out)], check=True, capture_output=True)
        info = subprocess.run(["sips", "-g", "pixelHeight", str(out)], capture_output=True, text=True).stdout.split()
        return {"b64": base64.b64encode(out.read_bytes()).decode(), "w": w, "h": int(info[-1]), "scale": scale}


renders = design / "preview" / "renders"
refs = {}
for sc in scenarios:
    for theme in sc["themes"]:
        p = renders / f"{sc['id']}-{theme}.png"
        if p.exists():
            refs[f"{sc['id']}-{theme}"] = png_b64(p, 0.5)
        else:
            print(f"warning: no reference capture {p.name} (run render_previews.py)", file=sys.stderr)
if (renders / "web-page-light.png").exists():
    refs["web-page-full"] = png_b64(renders / "web-page-light.png", 1.0)

# ───────────── fixture copy (all invented; strings from the code are cited) ─────────────
STORED = "Stored in session memory and cleared when the browser closes."
copy = {
    "intent": "Draft the Q3 planning doc",
    "reason": "This looks like Short video during Deep Work.",  # drift-decision.js:267
    "driftExplanation": "Continue anyway allows this site for 5 minutes. Tick \"related\" to allow it for the rest of this session. Your time budget runs separately.",  # intervention-overlay.js:10
    "budgetExplanation": "Your time budget has run out. Continuing does not add time; end the session when you are done.",  # intervention-overlay.js:12
    "privacy": "Stored locally by default. An enabled remote provider receives minimized intent context.",  # session-metrics.js:9
    "onIntentMethod": "On-intent % is time on sites that matched your intent policy vs total active browsing in this session. It is an estimate from active-tab time and does not need an API key.",  # session-metrics.js:10
    "aiPrivacy": "When AI is enabled, your declared intent and minimized origin-only browsing context are sent directly to your chosen provider. Data is not sent through IntentLock servers.",  # options.html:19
    "providers": {  # providers.js:17-80
        "openai": {"label": "OpenAI", "description": "GPT-4o-mini for fast drift checks and plan generation.", "needsKey": True,
                   "keyHint": f"sk-.... {STORED}", "keyPlaceholder": "sk-...", "defaultModel": "gpt-4o-mini",
                   "defaultBaseUrl": "https://api.openai.com/v1/chat/completions"},
        "custom": {"label": "Custom provider", "description": "Any OpenAI-compatible, Gemini, or Ollama endpoint.", "needsKey": True,
                   "keyHint": f"Provider API key. {STORED}", "keyPlaceholder": "Your API key", "model": "test-model",
                   "baseUrl": "http://localhost:8080/v1/chat/completions", "baseUrlHint": "Full URL to your provider endpoint."},
        "ollama": {"label": "Ollama (local)", "description": "Run models locally with Ollama on port 11434.", "needsKey": False,
                   "model": "llama3.2", "baseUrl": "http://localhost:11434/api/chat",
                   "baseUrlHint": "Make sure your local server is running before starting a session."},
    },
    "history": [
        ["Draft the Q3 planning doc", "Nov 30, 2026 · 62 min · 64% on-intent · 3 drifts · 12 min over"],
        ["Fix the sign-up form validation", "Nov 29, 2026 · 30 min · 91% on-intent · 0 drifts · Under budget"],
        ["Outline the onboarding guide", "Nov 28, 2026 · 48 min · 82% on-intent · 2 drifts · 3 min over"],
    ],
    "errors": [
        {"type": "api", "meta": "11/30/2026, 8:40:12 PM · api · drift_check", "message": "Provider returned 429: rate limited. Local rules still apply.",
         "details": '{\n  "providerId": "openai",\n  "status": 429\n}'},
        {"type": "validation", "meta": "11/30/2026, 8:58:12 PM · validation · session_start",
         "message": "Time budget must be whole minutes between 1 and 480, or blank.", "details": '{\n  "value": "90m"\n}'},
        {"type": "storage", "meta": "11/30/2026, 9:15:12 PM · storage · options", "message": "Unable to persist the change.", "details": None},
    ],
}
data = {"product": "IntentLock", "components": inv_components, "componentSources": comp_sources, "scenarios": scenarios,
        "refs": refs, "copy": copy, "flows": {"links": links, "flows": inv_flows}}

# ───────────── build ─────────────
if "--no-base" not in args:
    r = subprocess.run([sys.executable, "-I", str(tools / "build_fig.py"), str(repo)], capture_output=True, text=True)
    if r.returncode:
        sys.exit(r.stderr[-3000:])
js = (tools / "build_full_fig.js").read_text(encoding="utf-8").replace("__DATA__", json.dumps(data, ensure_ascii=False))
res = subprocess.run(["openpencil", "eval", str(fig), "-w", "--stdin"], input=js, text=True, capture_output=True)
if res.returncode or not res.stdout.strip().startswith("{"):
    sys.exit(f"openpencil eval failed ({res.returncode}):\n{(res.stderr or res.stdout)[-4000:]}")
out = json.loads(res.stdout.strip().split("\nWritten to")[0])
m = out["map"]

# ───────────── component-map.json ─────────────
cmap = {
    "$description": "Component sets and screen frames in design/intentlock.fig: node id and source. Generated by build_full_fig.py.",
    "fig": "design/intentlock.fig",
    "components": [{"name": n, "id": v["id"], "page": "Components", "variants": v["variants"], "source": v["source"]}
                   for n, v in m["components"].items()],
    "screens": [{"name": n, "id": v["id"], "page": "Screens", "theme": v["theme"], "source": v["source"]}
                for n, v in m["screens"].items()],
    "flows": [{"name": f["name"], "page": "Flows", "screens": f["screens"]} for f in m["flows"]],
}
(design / "component-map.json").write_text(json.dumps(cmap, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")

# ───────────── coverage ─────────────
problems = []
inv_variant_count = sum(max(1, len([s for s in r["states"] if s != "—"])) for rows in inv_components.values() for r in rows)
got_variants = sum(v["variants"] for v in m["components"].values())
for n in inv_components:
    if n not in m["components"]:
        problems.append(f"component set missing: {n}")
expected_frames = sum(len([t for t in sc["themes"] if t != "auto"]) for sc in scenarios)
for sc in scenarios:
    if sc["name"] not in m["screens"]:
        problems.append(f"screen missing: {sc['name']}")
for src in {s for v in comp_sources.values() for s in v} | {sc["source"].split(",")[0].strip() for sc in scenarios}:
    f, _, line = src.partition(":")
    path = repo / f
    if not path.exists() or (line.isdigit() and int(line) > len(path.read_text(encoding="utf-8").splitlines())):
        problems.append(f"source does not resolve: {src}")
coverage = {"screens": [len(scenarios), len({v['scenario'] for v in m['screens'].values()})],
            "frames": [expected_frames, len(m["screens"])], "components": [len(inv_components), len(m["components"])],
            "states": [inv_variant_count, got_variants], "stateInstances": [inv_variant_count, out["stateInstances"]],
            "flows": [len(inv_flows), len(m["flows"])]}
print(json.dumps({"pages": out["pages"], "coverage (inventory, fig)": coverage}, indent=1))
if got_variants != inv_variant_count:
    problems.append(f"variant count {got_variants} != inventory {inv_variant_count}")
if problems:
    print("\n".join(problems), file=sys.stderr)
    sys.exit(1)

# ───────────── screenshots ─────────────
if "--no-export" not in args:
    shots = design / "screenshots"
    shots.mkdir(exist_ok=True)
    for page in out["pages"]:
        dest = shots / f"{page.lower()}.png"
        for scale in ("0.5", "0.35", "0.25"):  # an export holds at most 64 Mpx; the Screens page needs a smaller scale
            r = subprocess.run(["openpencil", "export", str(fig), "-f", "png", "--page", page, "-s", scale, "-o", str(dest)],
                               capture_output=True, text=True)
            if r.returncode == 0:
                break
        print(("exported " if r.returncode == 0 else "export failed ") + str(dest.relative_to(repo)))
