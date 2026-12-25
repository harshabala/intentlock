// build_full_fig.js — runs inside `openpencil eval design/intentlock.fig -w --stdin`, driven by build_full_fig.py,
// which replaces __DATA__ with the inventory, the scenarios and the reference captures.
// Adds the Components, States, Screens and Flows pages on top of the Tokens and Motion pages from build_fig.py.
// Every colour is a bound variable, every font size, padding, gap, radius and stroke weight a bound number variable,
// so a token change in the Variables panel moves components, states, screens and flows together.

const D = __DATA__;
const P = D.product;
const MONO = "IBM Plex Mono", SERIF = "Source Serif 4", DOC = "IBM Plex Mono";
for (const [family, style] of [[MONO, "Regular"], [MONO, "Medium"], [MONO, "SemiBold"], [MONO, "Bold"],
  [SERIF, "Regular"], [SERIF, "Italic"], ["Inter", "Regular"]]) await figma.loadFontAsync({ family, style });

// ───────────────────────────── variables ─────────────────────────────
const cols = figma.variables.getLocalVariableCollections();
const colour = cols.find((c) => c.name === `${P} / Colour`);
const dimension = cols.find((c) => c.name === `${P} / Dimension`);
if (!colour || !dimension) throw new Error("run build_fig.py first: colour or dimension collection missing");
const MODE = {};
for (const m of colour.modes) {
  const n = m.name;
  const label = /intervention/.test(n) ? "Lock" : /theme-dark/.test(n) ? "Dark" : /theme-light/.test(n) ? "Light" : "Root default";
  colour.renameMode(m.modeId, label);
  MODE[label.toLowerCase()] = m.modeId;
}
const V = {};
for (const c of [colour, dimension]) for (const id of c.variableIds) { const v = figma.variables.getVariableById(id); V[v.name] = v; }

const rgba = (hex, a = 1) => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255, a });
// Colours the CSS writes as literals (not custom properties). Each is a variable here so the design can move them,
// and each description names the line an apply-back must edit.
const LITERAL_COLOURS = [
  ["primary-hover", { "root default": rgba("#e5e5e5"), dark: rgba("#e5e5e5"), lock: rgba("#e5e5e5"), light: rgba("#ffffff") },
    "Primary button hover fill. Literal #e5e5e5 at newtab.css:536 (dark, lock); light uses var(--bg) via button:hover newtab.css:362."],
  ["primary-hover-line", { "root default": rgba("#e5e5e5"), dark: rgba("#e5e5e5"), lock: rgba("#e5e5e5"), light: rgba("#000000") },
    "Primary button hover border. Literal #e5e5e5 at newtab.css:537; light keeps var(--fg)."],
  ["scrim", null, "Dialog backdrop. Literal rgba(0, 0, 0, 0.6) at newtab.css:1112 and newtab.css:1200.", rgba("#000000", 0.6)],
  ["hatch-on-light", null, "Hatch line on light cards. Literal rgba(0,0,0,0.06) in the SVG at newtab.css:149.", rgba("#000000", 0.06)],
  ["hatch-on-dark", null, "Hatch line on the lock. Literal rgba(255,255,255,0.06) at newtab.css:160 and intervention-overlay.js:97.", rgba("#ffffff", 0.06)],
  ["card-shadow", null, "Check-in card shadow. Literal rgba(0, 0, 0, 0.35) at checkin-prompt.js:27.", rgba("#000000", 0.35)],
  ["native-accent", null, "Chrome's default checkbox accent: the related checkbox is not styled (intervention.css:59, intervention-overlay.js:272).", rgba("#0075ff")],
  ["native-control", null, "Chrome's default button face: the in-page lock's confirm buttons have no class (intervention-overlay.js:725).", rgba("#efefef")],
];
for (const [name, modes, desc, constant] of LITERAL_COLOURS) {
  const v = figma.variables.createVariable(name, colour, "COLOR");
  for (const m of colour.modes) v.setValueForMode(m.modeId, constant || modes[m.name.toLowerCase()]);
  v.description = `literal, not a CSS custom property · ${desc}`;
  V[name] = v;
}
// Scale: the CSS has no spacing or type custom properties, only literals. These variables name the values it uses so
// the design binds to them; descriptions list example lines (see README "Scale").
const scale = figma.variables.createVariableCollection(`${P} / Scale`);
const scaleMode = scale.modes[0].modeId;
scale.renameMode(scaleMode, "Value");
const SCALE = {
  "type/xs": [11, "newtab.css:786 (.category-radios label), newtab.css:1601"], "type/sm": [12, "newtab.css:76 (body), newtab.css:353"],
  "type/md": [14, "newtab.css:862 (.session-intent), newtab.css:1017"], "type/lg": [16, "newtab.css:623 (.section h2), newtab.css:1141"],
  "type/xl": [18, "newtab.css:171 (.header h1)"], "type/timer": [32, "newtab.css:907 (.timer-value)"], "type/hero": [38.4, "newtab.js:528 (2.4rem)"],
  "space/2": [2, "newtab.css:769"], "space/3": [3, "newtab.css:1255"], "space/4": [4, "newtab.css:1249"], "space/6": [6, "newtab.css:734"],
  "space/8": [8, "newtab.css:200"], "space/10": [10, "newtab.css:500"], "space/12": [12, "newtab.css:316"], "space/14": [14, "newtab.css:858"],
  "space/16": [16, "newtab.css:120"], "space/20": [20, "newtab.css:353"], "space/24": [24, "newtab.css:120"], "space/32": [32, "intervention-overlay.js:82"],
  "space/40": [40, "newtab.css:87"], "space/48": [48, "intervention-overlay.js:82"], "space/60": [60, "newtab.css:602"],
  "size/control": [44, "newtab.css:357 (min-height on every control)"], "size/check": [18, "intervention.css:63"],
  "size/rule": [40, "newtab.css:185 (.header::after)"], "focus/ring": [2, "newtab.css:378 (outline 2px)"],
  "width/card": [480, "newtab.css:122"], "width/options": [540, "newtab.css:610"], "width/popup": [300, "newtab.css:821"],
  "width/dialog": [380, "newtab.css:1134"], "width/shortcuts": [420, "newtab.css:1222"], "width/checkin": [360, "checkin-prompt.js:21"],
  "width/policy": [220, "newtab.css:768"],
};
for (const [name, [value, src]] of Object.entries(SCALE)) {
  const v = figma.variables.createVariable(name, scale, "FLOAT");
  v.setValueForMode(scaleMode, value);
  v.description = `literal in CSS, not a custom property · ${src}`;
  V[name] = v;
}
for (const [name, value, src] of [["font/mono", MONO, "newtab.css:31 --font-mono"], ["font/serif", SERIF, "newtab.css:32 --font-serif"]]) {
  const v = figma.variables.createVariable(name, scale, "STRING");
  v.setValueForMode(scaleMode, value);
  v.description = `source ${src}`;
  V[name] = v;
}

function paint(name, opacity) {
  const v = V[name];
  if (!v) throw new Error(`no colour variable ${name}`);
  return figma.variables.setBoundVariableForPaint({ type: "SOLID", color: { r: 0, g: 0, b: 0 }, opacity: opacity ?? 1 }, "color", v);
}
function bind(node, field, name) {
  const v = V[name];
  if (!v) throw new Error(`no variable ${name} for ${field}`);
  node.setBoundVariable(field, v);
}
const SPACE = new Set([2, 3, 4, 6, 8, 10, 12, 14, 16, 20, 24, 32, 40, 48, 60]);
function num(node, field, value) {
  if (value === 0 || value == null) { node[field] = value || 0; return; }
  if (SPACE.has(value)) bind(node, field, `space/${value}`); else node[field] = value;
}
function radius(node) { for (const k of ["topLeftRadius", "topRightRadius", "bottomLeftRadius", "bottomRightRadius"]) bind(node, k, "corner-radius"); }
function stroke(node, colourName = "line", weightVar = "line-width") {
  node.strokes = [paint(colourName)];
  node.strokeAlign = "INSIDE";
  bind(node, "strokeWeight", weightVar);
}

// ───────────────────────────── primitives ─────────────────────────────
function text(chars, o = {}) {
  const t = figma.createText();
  const family = o.serif ? SERIF : MONO;
  t.fontName = { family, style: o.style || (o.italic ? "Italic" : "Regular") };
  t.characters = String(chars);
  bind(t, "fontFamily", o.serif ? "font/serif" : "font/mono");
  if (o.px) t.fontSize = o.px; else bind(t, "fontSize", o.size || "type/sm");
  t.fills = [paint(o.color || "fg", o.opacity)];
  t.lineHeight = { unit: "PERCENT", value: Math.round((o.lh || 1.6) * 100) };
  if (o.align) t.textAlignHorizontal = o.align;
  if (o.underline) t.textDecoration = "UNDERLINE";
  t.name = o.name || String(chars).slice(0, 48);
  return t;
}
// Auto-layout frame. pad = [top, right, bottom, left] in px (bound to space/* when on the scale).
function box(name, o = {}) {
  const f = figma.createFrame();
  f.name = name;
  f.fills = o.fill ? [paint(o.fill)] : [];
  f.layoutMode = o.dir || "VERTICAL";
  const [pt, pr, pb, pl] = o.pad || [0, 0, 0, 0];
  num(f, "paddingTop", pt); num(f, "paddingRight", pr); num(f, "paddingBottom", pb); num(f, "paddingLeft", pl);
  num(f, "itemSpacing", o.gap || 0);
  f.primaryAxisAlignItems = o.justify || "MIN";
  f.counterAxisAlignItems = o.align || "MIN";
  if (o.wrap) { f.layoutWrap = "WRAP"; num(f, "counterAxisSpacing", o.gap || 0); }
  if (o.stroke) stroke(f, o.stroke === true ? "line" : o.stroke);
  if (o.radius !== false && (o.stroke || o.fill)) radius(f);
  const vertical = f.layoutMode === "VERTICAL";
  if (o.w || o.h) f.resize(o.w || 100, o.h || 100);
  const fixW = Boolean(o.w), fixH = Boolean(o.h);
  f.primaryAxisSizingMode = (vertical ? fixH : fixW) ? "FIXED" : "AUTO";
  f.counterAxisSizingMode = (vertical ? fixW : fixH) ? "FIXED" : "AUTO";
  if (o.minH) bind(f, "minHeight", o.minH);
  f.clipsContent = false;
  return f;
}
// OpenPencil 0.17: resize() turns both axes to FIXED, so the sizing modes are set again after it.
function sizeTo(node, w, h, primary, counter) {
  node.resize(w, h);
  node.primaryAxisSizingMode = primary;
  node.counterAxisSizingMode = counter;
}
function add(parent, ...kids) {
  for (const k of kids.flat()) {
    if (!k) continue;
    parent.appendChild(k);
    if (k._fill) k.layoutSizingHorizontal = "FILL";
    if (k._wrapText) { k.layoutSizingHorizontal = "FILL"; k.textAutoResize = "HEIGHT"; }
    if (k._grow) k.layoutGrow = 1;
  }
  return parent;
}
const fill = (n) => { n._fill = true; return n; };
const para = (chars, o = {}) => { const t = text(chars, o); t._wrapText = true; return t; };
const grow = (n) => { n._grow = true; return n; };
function rule(w = 40, colourName = "fg") {
  const r = figma.createRectangle();
  r.name = "Rule";
  r.resize(w, 1);
  bind(r, "height", "line-width");
  if (w === 40) bind(r, "width", "size/rule");
  r.fills = [paint(colourName)];
  return r;
}
function spacer(h, name = "Spacer") { const f = box(name); f.resize(1, h); f.primaryAxisSizingMode = "FIXED"; return f; }
// Focus outline: 2px ring outside the box with a gap, like `outline: 2px solid var(--fg); outline-offset: 2px`.
function ring(node, offset = 2, colourName = "fg") {
  const r = figma.createRectangle();
  r.name = "Focus ring";
  r.fills = [];
  r.strokes = [paint(colourName)];
  r.strokeAlign = "INSIDE";
  bind(r, "strokeWeight", "focus/ring");
  node.appendChild(r);
  r.layoutPositioning = "ABSOLUTE";
  const o = offset + 2;
  r.x = -o; r.y = -o;
  r.resize(node.width + 2 * o, node.height + 2 * o);
  r.constraints = { horizontal: "STRETCH", vertical: "STRETCH" };
  r.cornerRadius = 4;
  node.clipsContent = false;
  return r;
}
function chevron(dir = "down", size = 14, colourName = "fg") {
  const v = figma.createVector();
  v.name = `Chevron ${dir}`;
  const k = size / 24;
  const d = dir === "down" ? `M ${6 * k} ${9 * k} L ${12 * k} ${15 * k} L ${18 * k} ${9 * k}` : `M ${6 * k} ${15 * k} L ${12 * k} ${9 * k} L ${18 * k} ${15 * k}`;
  v.vectorPaths = [{ windingRule: "NONZERO", data: d }];
  v.strokes = [paint(colourName)];
  v.strokeWeight = 2 * k * 1.2;
  v.strokeCap = "ROUND";
  v.strokeJoin = "ROUND";
  v.fills = [];
  return v;
}
function absolute(parent, node, x, y, constraints) {
  parent.appendChild(node);
  node.layoutPositioning = "ABSOLUTE";
  node.x = x; node.y = y;
  if (constraints) node.constraints = constraints;
  return node;
}

// ───────────────────────────── pages ─────────────────────────────
for (const name of ["States", "Screens"]) figma.root.children.find((p) => p.name === name)?.remove();
function page(name) { const p = figma.createPage(); p.name = name; return p; }
const compPage = page("Components"), statesPage = page("States"), screensPage = page("Screens"), flowsPage = page("Flows");

// ───────────────────────────── components ─────────────────────────────
const SETS = {}, PROPS = {};
const SRC = D.componentSources;
function variantName(set, variant, state) {
  const parts = [];
  if (PROPS[set].variant) parts.push(`Variant=${variant}`);
  if (PROPS[set].state) parts.push(`State=${state}`);
  return parts.join(", ");
}
const B = {}; // builders: B[set](component, variant, state)

// Button: newtab.css:344 (base, primary), :493 (secondary), :710 (danger)
const BUTTON_LABEL = { Primary: "Lock in", Secondary: "End session", Danger: "Delete all data" };
const BUSY_LABEL = { Primary: "Starting session…", Secondary: "Saving...", Danger: "Deleting..." };
B["Button"] = (c, v, s) => {
  const primary = v === "Primary";
  const hover = s === "Hover", pressed = s === "Pressed";
  const pad = primary ? [12, 20, 12, 20] : [10, 16, 10, 16];
  if (pressed) { pad[0] += 1; pad[2] -= 1; }
  Object.assign(c, {});
  c.layoutMode = "HORIZONTAL"; c.primaryAxisAlignItems = "CENTER"; c.counterAxisAlignItems = "CENTER";
  num(c, "paddingTop", pad[0]); num(c, "paddingRight", pad[1]); num(c, "paddingBottom", pad[2]); num(c, "paddingLeft", pad[3]);
  sizeTo(c, 240, 44, "FIXED", "AUTO"); bind(c, "minHeight", "size/control");
  radius(c);
  let fillName = null, lineName = "line", ink = "fg";
  if (primary) { fillName = hover ? "primary-hover" : "fg"; lineName = hover ? "primary-hover-line" : "fg"; ink = hover ? "fg-black" : "bg"; }
  else if (hover) { fillName = "fg"; lineName = "fg"; ink = "bg"; }
  c.fills = fillName ? [paint(fillName)] : [];
  stroke(c, lineName);
  const label = s === "Busy" ? BUSY_LABEL[v] : s === "Armed" ? "Confirm delete" : BUTTON_LABEL[v];
  add(c, text(label, { style: "Medium", color: ink, name: "Label", align: "CENTER" }));
  if (s === "Focus") ring(c);
  if (s === "Disabled" || s === "Busy") c.opacity = 0.4;
};
B["Link button"] = (c, v, s) => {
  const underline = v === "Underline";
  c.layoutMode = "HORIZONTAL"; c.counterAxisAlignItems = "CENTER"; c.primaryAxisAlignItems = underline ? "CENTER" : "MIN";
  if (underline) { num(c, "paddingLeft", 8); num(c, "paddingRight", 8); c.primaryAxisSizingMode = "FIXED"; c.resize(240, 44); }
  else c.primaryAxisSizingMode = "AUTO";
  c.counterAxisSizingMode = "AUTO"; bind(c, "minHeight", "size/control"); c.fills = [];
  const ink = underline ? "fg" : s === "Hover" ? "fg" : "muted";
  add(c, text(underline ? "End session" : "Settings", { style: underline ? "Regular" : "Medium", color: ink, underline, name: "Label" }));
  if (s === "Focus") ring(c);
  if (s === "Disabled") c.opacity = 0.4;
};
B["Icon button"] = (c, v, s) => {
  c.layoutMode = "HORIZONTAL"; c.primaryAxisAlignItems = "CENTER"; c.counterAxisAlignItems = "CENTER";
  sizeTo(c, 44, 44, "FIXED", "FIXED");
  bind(c, "width", "size/control"); bind(c, "height", "size/control");
  c.fills = [paint(s === "Hover" ? "fg" : "bg")]; stroke(c); radius(c);
  add(c, text("?", { size: "type/md", style: "Medium", color: s === "Hover" ? "bg" : "fg", name: "Label" }));
  if (s === "Focus") ring(c);
};
const INPUT_COPY = {
  Text: { Placeholder: "30", Filled: "45" }, Textarea: { Placeholder: "Enter your task (e.g., 'Write Q3 report')", Filled: "Draft the Q3 planning doc" },
  Password: { Placeholder: "sk-...", Saved: "Key saved — enter new key to replace" }, Search: { Placeholder: "Search sessions...", Filled: "planning" },
};
B["Input"] = (c, v, s) => {
  const area = v === "Textarea";
  c.layoutMode = "HORIZONTAL"; c.counterAxisAlignItems = area ? "MIN" : "CENTER";
  num(c, "paddingTop", 12); num(c, "paddingBottom", 12); num(c, "paddingLeft", 16); num(c, "paddingRight", 16);
  sizeTo(c, 320, area ? 100 : 44, "FIXED", area ? "FIXED" : "AUTO");
  c.fills = [paint("bg")]; stroke(c, s === "Error" ? "fg" : "line"); radius(c);
  const filled = s === "Filled" || s === "Error" && v === "Text" || s === "Disabled";
  const copy = INPUT_COPY[v];
  const value = filled ? (copy.Filled || copy.Placeholder) : (copy[s] || copy.Placeholder);
  const t = text(value, { color: filled ? "fg" : "muted", lh: 1.5, name: "Value" });
  t._wrapText = true;
  add(c, t);
  if (s === "Focus") ring(c);
  if (s === "Error") ring(c, 0);
  if (s === "Disabled") c.opacity = 0.5;
};
B["Select"] = (c, v, s) => {
  c.layoutMode = "HORIZONTAL"; c.counterAxisAlignItems = "CENTER"; c.primaryAxisAlignItems = "SPACE_BETWEEN";
  num(c, "paddingTop", 12); num(c, "paddingBottom", 12); num(c, "paddingLeft", 16); num(c, "paddingRight", 14);
  sizeTo(c, 320, 44, "FIXED", "AUTO");
  c.fills = [paint("bg")]; stroke(c); radius(c);
  add(c, grow(text("Deep Work", { lh: 1.5, name: "Value" })), chevron("down", 14));
  if (s === "Focus") ring(c);
};
B["Checkbox"] = (c, v, s) => {
  c.layoutMode = "HORIZONTAL"; c.counterAxisAlignItems = "CENTER"; num(c, "itemSpacing", 8);
  c.counterAxisSizingMode = "AUTO"; bind(c, "minHeight", "size/control"); c.fills = [];
  const boxN = box("Box", { dir: "HORIZONTAL", justify: "CENTER", align: "CENTER" });
  sizeTo(boxN, 18, 18, "FIXED", "FIXED");
  bind(boxN, "width", "size/check"); bind(boxN, "height", "size/check");
  radius(boxN);
  if (s === "Checked") {
    boxN.fills = [paint("native-accent")];
    const tick = figma.createVector(); tick.name = "Tick";
    tick.vectorPaths = [{ windingRule: "NONZERO", data: "M 4 9 L 7.5 12.5 L 14 5.5" }];
    tick.strokes = [paint("bg-white")]; tick.strokeWeight = 2; tick.fills = [];
    add(boxN, tick);
  } else { boxN.fills = [paint("bg-white")]; boxN.strokes = [paint("muted-black")]; boxN.strokeWeight = 1; }
  add(c, boxN, text("This site is related to my intent", { color: "muted", name: "Label" }));
  if (s === "Focus") ring(boxN, 3);
  if (s === "Disabled") c.opacity = 0.5;
};
B["Toggle"] = (c, v, s) => {
  c.layoutMode = "HORIZONTAL"; c.counterAxisAlignItems = "CENTER"; num(c, "itemSpacing", 16); c.fills = [];
  const hit = box("Hit area", { dir: "HORIZONTAL", justify: "CENTER", align: "CENTER" });
  sizeTo(hit, 44, 44, "FIXED", "FIXED");
  const track = figma.createFrame(); track.name = "Track"; track.resize(44, 24);
  const on = s === "On";
  track.fills = [paint(on ? "fg" : "bg")]; stroke(track, on ? "fg" : "line"); radius(track);
  const thumb = figma.createRectangle(); thumb.name = "Thumb"; thumb.resize(18, 18); thumb.x = on ? 22 : 2; thumb.y = 2;
  thumb.fills = [paint(on ? "bg" : "fg")]; radius(thumb);
  track.appendChild(thumb);
  add(hit, track);
  add(c, hit, text("Enable behavior & time tracking", { style: "Medium", color: "muted", name: "Label" }));
  if (s === "Focus") ring(track);
};
B["Segment"] = (c, v, s) => {
  c.layoutMode = "HORIZONTAL"; c.primaryAxisAlignItems = "CENTER"; c.counterAxisAlignItems = "CENTER";
  num(c, "paddingTop", 6); num(c, "paddingBottom", 6);
  sizeTo(c, 72, 44, "FIXED", "AUTO"); bind(c, "minHeight", "size/control");
  c.fills = s === "Selected" ? [paint("fg")] : []; radius(c);
  add(c, text("block", { size: "type/xs", style: "Medium", color: s === "Selected" ? "bg" : s === "Hover" ? "fg" : "muted", name: "Label" }));
  if (s === "Focus") ring(c);
};
B["Policy control"] = (c, v, s) => {
  c.layoutMode = "HORIZONTAL"; num(c, "paddingTop", 2); num(c, "paddingBottom", 2); num(c, "paddingLeft", 2); num(c, "paddingRight", 2);
  sizeTo(c, 220, 48, "FIXED", "AUTO"); bind(c, "width", "width/policy");
  c.fills = [paint("bg")]; stroke(c); radius(c);
  for (const opt of ["block", "warn", "allow"]) {
    const seg = inst("Segment", { State: opt === s.toLowerCase() ? "Selected" : "Default" }, { Label: opt }, `Segment / ${opt}`);
    add(c, fill(seg)); seg.layoutGrow = 1;
  }
};
B["Theme switch"] = (c, v, s) => {
  c.layoutMode = "HORIZONTAL"; num(c, "paddingTop", 2); num(c, "paddingBottom", 2); num(c, "paddingLeft", 2); num(c, "paddingRight", 2); num(c, "itemSpacing", 2);
  sizeTo(c, 490, 48, "FIXED", "AUTO");
  c.fills = [paint("bg")]; stroke(c); radius(c);
  for (const opt of ["Auto", "Dark", "Light"]) {
    const on = opt === s;
    const o = box(`Option / ${opt}`, { dir: "HORIZONTAL", justify: "CENTER", align: "CENTER", pad: [8, 12, 8, 12], fill: on ? "fg" : null, minH: "size/control" });
    if (on) radius(o);
    add(o, text(opt, { style: on ? "SemiBold" : "Medium", color: on ? "bg" : "muted", name: "Label" }));
    add(c, o); o.layoutGrow = 1;
  }
};
const CATEGORY_DEFAULT = "Social Media";
B["Category row"] = (c, v, s) => {
  c.layoutMode = "HORIZONTAL"; c.primaryAxisAlignItems = "SPACE_BETWEEN"; c.counterAxisAlignItems = "CENTER";
  num(c, "paddingTop", 12); num(c, "paddingBottom", 12); num(c, "paddingLeft", 16); num(c, "paddingRight", 16); num(c, "itemSpacing", 16);
  sizeTo(c, 490, 72, "FIXED", "AUTO");
  c.fills = [paint("bg")]; stroke(c, s === "Hover" ? "fg" : "line"); radius(c);
  add(c, text(CATEGORY_DEFAULT, { style: "Medium", name: "Label" }), inst("Policy control", { State: "Block" }, {}, "Policy control"));
};
B["Filter chip"] = (c, v, s) => {
  c.layoutMode = "HORIZONTAL"; c.primaryAxisAlignItems = "CENTER"; c.counterAxisAlignItems = "CENTER";
  num(c, "paddingTop", 8); num(c, "paddingBottom", 8); num(c, "paddingLeft", 16); num(c, "paddingRight", 16);
  c.primaryAxisSizingMode = "AUTO"; c.counterAxisSizingMode = "AUTO"; bind(c, "minHeight", "size/control");
  const active = s === "Active";
  c.fills = [paint(active ? "fg" : "bg")]; stroke(c, active || s === "Hover" ? "fg" : "line"); radius(c);
  add(c, text("All", { style: "Medium", color: active ? "bg" : s === "Hover" ? "fg" : "muted", name: "Label" }));
  if (s === "Focus") ring(c);
};
B["Disclosure"] = (c, v, s) => {
  c.layoutMode = "HORIZONTAL"; c.primaryAxisAlignItems = "SPACE_BETWEEN"; c.counterAxisAlignItems = "CENTER";
  num(c, "paddingTop", 10); num(c, "paddingBottom", 10); num(c, "paddingLeft", 14); num(c, "paddingRight", 14);
  sizeTo(c, 320, 44, "FIXED", "AUTO"); bind(c, "minHeight", "size/control");
  c.fills = [paint("bg")]; stroke(c, s === "Hover" ? "fg" : "line"); radius(c);
  add(c, text("Advanced", { style: "Medium", name: "Label" }), chevron(s === "Expanded" ? "up" : "down", 12));
  if (s === "Focus") ring(c);
};
// Hatch: the 20×12 diagonal tile drawn as continuous lines (newtab.css:147, intervention-overlay.js:96).
function hatchVector(w, h, colourName) {
  const v = figma.createVector();
  v.name = "Hatch lines";
  let d = "";
  // Lines y = 12k - 0.6x, clipped to the box so the vector's bounds stay the box.
  for (let k = 1; 12 * k - 0.6 * w < h; k++) {
    const y0 = 12 * k;
    const x0 = y0 > h ? (y0 - h) / 0.6 : 0, x1 = Math.min(w, y0 / 0.6);
    if (x1 <= x0) continue;
    const r = (n) => Math.round(n * 100) / 100;
    d += `M ${r(x0)} ${r(y0 - 0.6 * x0)} L ${r(x1)} ${r(y0 - 0.6 * x1)} `;
  }
  v.vectorPaths = [{ windingRule: "NONZERO", data: d.trim() }];
  v.strokes = [paint(colourName)]; v.strokeWeight = 1; v.fills = [];
  return v;
}
B["Hatch"] = (c, v) => {
  c.layoutMode = "NONE"; c.resize(560, 960); c.fills = []; c.clipsContent = true;
  const lines = hatchVector(560, 960, v === "Dark" ? "hatch-on-dark" : "hatch-on-light");
  c.appendChild(lines); lines.x = 0; lines.y = 0;
};
function addHatch(frameNode, variant) {
  const h = inst("Hatch", { Variant: variant }, {}, "Hatch");
  absolute(frameNode, h, 0, 0, { horizontal: "MIN", vertical: "MIN" });
  frameNode.insertChild(0, h);
  frameNode.clipsContent = true;
  return h;
}
// Card: container with a slot, so screens fill it with their own content and still follow the component.
const CARD = {
  "Lock container": { w: 480, pad: [16, 24, 16, 24], fill: "bg", stroke: "line", gap: 16 },
  "Section": { w: 540, pad: [24, 24, 24, 24], fill: "bg", stroke: "line", gap: 12 },
  "Popup": { w: 300, pad: [16, 16, 16, 16], fill: "bg", stroke: null, gap: 12 },
  "Lock panel": { w: 480, pad: [48, 32, 48, 32], fill: "bg", stroke: "line", gap: 0, hatch: "Dark", mode: "lock" },
  "Rehearsal": { w: 430, pad: [16, 24, 16, 24], fill: "bg", stroke: "line", gap: 16, hatch: "Dark", mode: "lock" },
};
B["Card"] = (c, v) => {
  const k = CARD[v];
  c.layoutMode = "VERTICAL"; num(c, "paddingTop", k.pad[0]); num(c, "paddingRight", k.pad[1]); num(c, "paddingBottom", k.pad[2]); num(c, "paddingLeft", k.pad[3]);
  sizeTo(c, k.w, 120, "AUTO", "FIXED");
  if (v === "Lock container" || v === "Lock panel") bind(c, "width", "width/card");
  if (v === "Section") { /* fills the 540 options column */ }
  if (v === "Popup") bind(c, "width", "width/popup");
  c.fills = [paint(k.fill)]; if (k.stroke) stroke(c, k.stroke); radius(c);
  c.clipsContent = true;
  if (k.hatch) addHatch(c, k.hatch);
  const slot = c.createSlot();
  slot.name = "Content";
  slot.layoutMode = "VERTICAL"; num(slot, "itemSpacing", k.gap); slot.fills = [];
  slot.layoutSizingHorizontal = "FILL";
  slot.layoutSizingVertical = "HUG";
  if (k.mode) c.setExplicitVariableModeForCollection(colour, MODE[k.mode]);
};
B["Header"] = (c, v) => {
  const left = v === "Left" || v === "Section title", popup = v === "Popup", section = v === "Section title";
  c.layoutMode = "VERTICAL"; c.counterAxisAlignItems = left ? "MIN" : "CENTER"; num(c, "itemSpacing", section ? 8 : 8);
  sizeTo(c, popup ? 268 : section ? 490 : 430, 60, "AUTO", "FIXED"); c.fills = [];
  const title = text(section ? "AI provider (optional)" : popup ? "IntentLock" : left ? "You are drifting from your intent." : "What are you trying to achieve?",
    { serif: true, size: section || popup ? "type/lg" : "type/xl", lh: left && !section ? 1.35 : 1.6, align: left ? "LEFT" : "CENTER", name: "Title" });
  title._wrapText = true;
  add(c, title);
  if (!popup && !section) {
    const sub = para("This looks like Short video during Deep Work.", { color: "muted", align: left ? "LEFT" : "CENTER", name: "Subtitle" });
    add(c, sub);
    add(c, spacer(8, "Rule gap"), rule(40));
  }
  if (section) add(c, rule(40));
};
const QUOTE = {
  Statement: { serif: true, italic: true, size: "type/lg", lh: 1.35, align: "CENTER", hatch: "Light", w: 430 },
  Boxed: { serif: true, italic: true, size: "type/md", lh: 1.5, align: "CENTER", hatch: "Light", w: 268, boxed: true, pad: 14 },
  Lock: { serif: true, italic: true, size: "type/lg", lh: 1.35, align: "LEFT", w: 416 },
  Report: { serif: true, italic: false, size: "type/lg", lh: 1.5, align: "CENTER", w: 430, boxed: true, pad: 16 },
};
B["Intent quote"] = (c, v) => {
  const q = QUOTE[v];
  c.layoutMode = "VERTICAL"; c.counterAxisAlignItems = q.align === "CENTER" ? "CENTER" : "MIN";
  if (q.pad) for (const k of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"]) num(c, k, q.pad);
  sizeTo(c, q.w, 40, "AUTO", "FIXED");
  c.fills = q.boxed ? [paint("bg")] : []; if (q.boxed) { stroke(c); radius(c); }
  if (q.hatch) addHatch(c, q.hatch);
  add(c, para("Draft the Q3 planning doc", { serif: true, italic: q.italic, size: q.size, lh: q.lh, align: q.align, name: "Intent" }));
};
const TIMER = { Remaining: ["Remaining", "26:51"], Elapsed: ["Elapsed", "18:08"], Paused: ["Paused", "29:00"], Exceeded: ["Exceeded by", "7:08"] };
B["Session timer"] = (c, v, s) => {
  const ex = s === "Exceeded";
  c.layoutMode = "VERTICAL"; c.counterAxisAlignItems = "CENTER"; num(c, "itemSpacing", 8);
  num(c, "paddingTop", 16); num(c, "paddingBottom", 16); if (ex) { num(c, "paddingLeft", 16); num(c, "paddingRight", 16); }
  sizeTo(c, 430, 100, "AUTO", "FIXED"); c.fills = [];
  if (ex) { stroke(c, "fg"); radius(c); }
  add(c, text(TIMER[s][0], { style: ex ? "Bold" : "Medium", color: ex ? "fg" : "muted", name: "Label" }),
    text(TIMER[s][1], { size: "type/timer", style: ex ? "Medium" : "Regular", lh: 1.25, name: "Time" }));
};
const TIMELINE = { Remaining: "27 min remaining", Elapsed: "18 min elapsed", Paused: "Paused · 29 min remaining", Exceeded: "Budget exceeded by 7 min" };
B["Time line"] = (c, v, s) => {
  c.layoutMode = "VERTICAL"; c.counterAxisAlignItems = "CENTER";
  sizeTo(c, 268, 20, "AUTO", "FIXED"); c.fills = [];
  add(c, text(TIMELINE[s], { style: s === "Exceeded" ? "Bold" : "Medium", color: s === "Exceeded" ? "fg" : "muted", name: "Time" }));
};
B["Stat"] = (c, v, s) => {
  if (v === "Row") {
    c.layoutMode = "HORIZONTAL"; c.primaryAxisAlignItems = "SPACE_BETWEEN"; c.counterAxisAlignItems = "CENTER";
    num(c, "paddingTop", 10); num(c, "paddingBottom", 10);
    sizeTo(c, 388, 40, "FIXED", "AUTO"); c.fills = [];
    add(c, text("Duration", { color: "muted", name: "Label" }), text("62 min", { style: "SemiBold", name: "Value" }));
    return;
  }
  const scored = s === "Scored";
  c.layoutMode = "VERTICAL"; c.counterAxisAlignItems = "CENTER"; num(c, "itemSpacing", 4);
  num(c, "paddingTop", 16); num(c, "paddingBottom", 16); num(c, "paddingLeft", 20); num(c, "paddingRight", 20);
  sizeTo(c, 430, 100, "AUTO", "FIXED");
  c.fills = [paint("bg")]; stroke(c); radius(c);
  add(c, text(scored ? "64%" : "—", { size: "type/hero", style: "SemiBold", lh: 1.2, name: "Value" }),
    text("On-intent", { color: "muted", name: "Label" }), spacer(4),
    para(scored ? "37 of 58 minutes matched your intent." : "Not enough activity data to score this session.", { color: "muted", align: "CENTER", lh: 1.4, name: "Line" }),
    para(D.copy.onIntentMethod, { color: "muted", align: "CENTER", lh: 1.4, opacity: 0.8, name: "Method" }));
};
B["Glance row"] = (c) => {
  c.layoutMode = "HORIZONTAL"; c.primaryAxisAlignItems = "SPACE_BETWEEN"; c.counterAxisAlignItems = "CENTER";
  num(c, "paddingTop", 6); num(c, "paddingBottom", 6);
  sizeTo(c, 540, 32, "FIXED", "AUTO"); c.fills = [];
  c.strokes = [paint("line")]; c.strokeTopWeight = 0; c.strokeLeftWeight = 0; c.strokeRightWeight = 0; c.strokeBottomWeight = 1; c.dashPattern = [3, 3];
  add(c, text("Sessions", { color: "muted", name: "Label" }), text("3", { style: "SemiBold", name: "Value" }));
};
B["History card"] = (c) => {
  c.layoutMode = "VERTICAL"; num(c, "itemSpacing", 8);
  for (const k of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"]) num(c, k, 24);
  sizeTo(c, 540, 100, "AUTO", "FIXED");
  c.fills = [paint("bg")]; stroke(c); radius(c);
  add(c, para("Draft the Q3 planning doc", { serif: true, size: "type/lg", lh: 1.5, name: "Intent" }),
    para("Nov 30, 2026 · 62 min · 64% on-intent · 3 drifts · 12 min over", { color: "muted", name: "Meta" }));
};
B["Diagnostics entry"] = (c, v) => {
  c.layoutMode = "VERTICAL"; num(c, "itemSpacing", 8);
  for (const k of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"]) num(c, k, 16);
  sizeTo(c, 490, 100, "AUTO", "FIXED");
  c.fills = [paint("bg")]; stroke(c); radius(c);
  add(c, para("11/30/2026, 9:12:57 PM · api · drift_check", { size: "type/xs", style: "Medium", color: "muted", name: "Meta" }),
    para("Provider returned 429: rate limited. Local rules still apply.", { style: "Medium", lh: 1.5, name: "Message" }));
  if (v === "With details") {
    const d = box("Details", { pad: [12, 12, 12, 12], fill: "bg", stroke: true });
    add(d, para('{\n  "providerId": "openai",\n  "status": 429\n}', { color: "muted", name: "Details text" }));
    add(c, fill(d));
  }
};
B["Copy log button"] = (c, v, s) => {
  B["Button"](c, "Secondary", "Default");
  c.findOne((n) => n.name === "Label").characters = s === "Copied" ? "Copied" : "Copy log";
};
B["Hold-to-clear button"] = (c, v, s) => {
  B["Button"](c, "Danger", s === "Hover" ? "Hover" : "Default");
  c.findOne((n) => n.name === "Label").characters = "Clear log";
  if (s === "Holding") {
    const f = figma.createFrame(); f.name = "Hold fill"; f.fills = [paint("fg")]; f.clipsContent = true;
    absolute(c, f, 0, 0, { horizontal: "MIN", vertical: "STRETCH" }); f.resize(144, 44);
    const inner = box("Fill content", { dir: "HORIZONTAL", justify: "CENTER", align: "CENTER" });
    sizeTo(inner, 240, 44, "FIXED", "FIXED");
    add(inner, text("Clear log", { style: "Medium", color: "bg", name: "Fill label" }));
    f.appendChild(inner); inner.x = 0; inner.y = 0;
  }
  if (s === "Disabled") c.opacity = 0.4;
};
B["Confirm dialog"] = (c, v, s) => {
  const lock = v === "Lock", stacked = s === "Stacked";
  c.layoutMode = "VERTICAL";
  for (const k of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"]) num(c, k, 24);
  sizeTo(c, stacked ? 270 : 380, 100, "AUTO", "FIXED");
  if (!stacked) bind(c, "width", "width/dialog");
  c.fills = [paint("bg")]; stroke(c); radius(c);
  const actions = box("Actions", { dir: stacked ? "VERTICAL" : "HORIZONTAL", gap: 12 });
  let cancel, confirm;
  if (lock) {
    const native = (label) => {
      const b = box(`Native button · ${label}`, { dir: "HORIZONTAL", justify: "CENTER", align: "CENTER", fill: "native-control", minH: "size/control" });
      radius(b); add(b, text(label, { color: "fg-black", name: "Label" })); return b;
    };
    cancel = native("Cancel"); confirm = native("End session");
  } else {
    cancel = inst("Button", { Variant: "Secondary", State: "Default" }, { Label: "Cancel" }, "Button / Cancel");
    confirm = inst("Button", { Variant: "Primary", State: "Default" }, { Label: "End session" }, "Button / End session");
  }
  add(actions, fill(cancel), fill(confirm));
  if (!stacked) { cancel.layoutGrow = 1; confirm.layoutGrow = 1; }
  add(c, text("End session?", { serif: true, size: "type/lg", lh: 1.35, name: "Title" }), spacer(12),
    para("18 minutes. 1 override. End this session?", { color: "muted", lh: 1.5, name: "Body" }), spacer(24), fill(actions));
  if (lock) c.setExplicitVariableModeForCollection(colour, MODE.lock);
};
B["Key cap"] = (c) => {
  c.layoutMode = "HORIZONTAL"; num(c, "paddingTop", 3); num(c, "paddingBottom", 3); num(c, "paddingLeft", 8); num(c, "paddingRight", 8);
  c.primaryAxisSizingMode = "AUTO"; c.counterAxisSizingMode = "AUTO"; c.fills = [paint("bg")]; stroke(c); radius(c);
  add(c, text("⌘", { style: "SemiBold", lh: 1.4, name: "Key" }));
};
B["Shortcut row"] = (c) => {
  c.layoutMode = "HORIZONTAL"; c.primaryAxisAlignItems = "SPACE_BETWEEN"; c.counterAxisAlignItems = "CENTER";
  num(c, "paddingTop", 12); num(c, "paddingBottom", 12);
  sizeTo(c, 370, 48, "FIXED", "AUTO"); c.fills = [];
  c.strokes = [paint("line")]; c.strokeTopWeight = 0; c.strokeLeftWeight = 0; c.strokeRightWeight = 0; c.strokeBottomWeight = 1;
  const keys = box("Keys", { dir: "HORIZONTAL", gap: 4 });
  add(keys, inst("Key cap", {}, { Key: "⌘" }, "Key 1"), inst("Key cap", {}, { Key: "Shift" }, "Key 2"), inst("Key cap", {}, { Key: "L" }, "Key 3"));
  add(c, keys, text("Start/End session", { color: "muted", name: "Description" }));
};
B["Shortcuts dialog"] = (c) => {
  c.layoutMode = "VERTICAL";
  for (const k of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"]) num(c, k, 24);
  sizeTo(c, 420, 100, "AUTO", "FIXED"); bind(c, "width", "width/shortcuts");
  c.fills = [paint("bg")]; stroke(c); radius(c);
  add(c, text("Keyboard shortcuts", { serif: true, size: "type/lg", lh: 1.35, name: "Title" }), spacer(16));
  const rows = [[["⌘", "Shift", "L"], "Start/End session"], [["Tab"], "Navigate form fields"], [["Enter"], "Submit form"], [["Esc"], "Close modal"]];
  rows.forEach(([keys, desc], i) => {
    const r = inst("Shortcut row", {}, { Description: desc }, `Shortcut / ${desc}`);
    const caps = r.findAll((n) => n.name.startsWith("Key "));
    caps.forEach((cap, j) => { if (keys[j]) setProp(cap, "Key", keys[j]); else cap.visible = false; });
    if (i === rows.length - 1) r.strokeBottomWeight = 0;
    add(c, fill(r));
  });
  add(c, fill(inst("Button", { Variant: "Secondary", State: "Default" }, { Label: "Close" }, "Button / Close")));
};
const STATUS = {
  Feedback: ["Site policies saved.", "fg", "Medium"], "Field error": ["Please declare your intent.", "fg", "Medium"],
  Hint: ["Write why to continue.", "muted", "Regular"], Alert: ["Write why, or close this tab.", "fg", "Regular"], "Muted note": ["AI check paused (~4 min). Local lock still active.", "muted", "Regular"],
};
B["Status text"] = (c, v) => {
  c.layoutMode = "VERTICAL"; sizeTo(c, 430, 20, "AUTO", "FIXED"); c.fills = [];
  const [copy, ink, style] = STATUS[v];
  add(c, para(copy, { color: ink, style, lh: v === "Hint" || v === "Field error" ? 1.4 : 1.6, name: "Message" }));
};
const EMPTY = {
  Popup: ["No active session."], History: ["No sessions recorded yet.", "Complete a session to see it here."],
  Stats: ["No sessions this week yet."], Diagnostics: ["No errors logged yet.", "If a button does nothing or an API call fails, the issue will appear here."],
};
B["Empty state"] = (c, v) => {
  c.layoutMode = "VERTICAL"; c.counterAxisAlignItems = "CENTER"; num(c, "itemSpacing", 4);
  sizeTo(c, v === "Popup" ? 268 : 490, 20, "AUTO", "FIXED"); c.fills = [];
  EMPTY[v].forEach((line, i) => add(c, para(line, { color: "muted", align: "CENTER", name: i ? "Detail" : "Title" })));
};
B["Popup footer"] = (c) => {
  c.layoutMode = "HORIZONTAL"; c.primaryAxisAlignItems = "CENTER"; num(c, "paddingTop", 14); num(c, "itemSpacing", 10);
  sizeTo(c, 268, 58, "FIXED", "AUTO"); c.fills = [];
  c.strokes = [paint("line")]; c.strokeTopWeight = 1; c.strokeLeftWeight = 0; c.strokeRightWeight = 0; c.strokeBottomWeight = 0;
  add(c, inst("Link button", { Variant: "Muted", State: "Default" }, { Label: "Settings" }, "Link / Settings"));
};
B["Check-in button"] = (c, v, s) => {
  const link = v === "Link", primary = v === "Primary", hover = s === "Hover";
  c.layoutMode = "HORIZONTAL"; c.counterAxisAlignItems = "CENTER";
  num(c, "paddingLeft", link ? 4 : 12); num(c, "paddingRight", link ? 4 : 12);
  if (!link) c.resize(326, 44);
  c.primaryAxisSizingMode = link ? "AUTO" : "FIXED"; c.counterAxisSizingMode = "AUTO";
  c.minHeight = link ? 32 : 44; if (!link) bind(c, "minHeight", "size/control");
  c.fills = primary || hover ? [paint("fg")] : []; if (!link) stroke(c); radius(c);
  const label = primary ? "Yes, this is for my task" : link ? "Close this tab" : "Just a quick check (5 minutes)";
  add(c, text(label, { color: primary || hover ? "bg" : "fg", underline: link, name: "Label" }));
  if (s === "Focus") ring(c, 3);
  if (s === "Disabled") c.opacity = 0.5;
  c.setExplicitVariableModeForCollection(colour, MODE.lock);
};
B["Check-in card"] = (c, v, s) => {
  c.layoutMode = "VERTICAL";
  for (const k of ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"]) num(c, k, 16);
  sizeTo(c, 360, 100, "AUTO", "FIXED"); bind(c, "width", "width/checkin");
  c.fills = [paint("bg")]; stroke(c); radius(c);
  c.effects = [{ type: "DROP_SHADOW", color: { r: 0, g: 0, b: 0, a: 0.35 }, offset: { x: 0, y: 8 }, radius: 24, spread: 0, visible: true, blendMode: "NORMAL" }];
  try { c.setBoundVariable && figma.variables.setBoundVariableForEffect && (c.effects = [figma.variables.setBoundVariableForEffect(c.effects[0], "color", V["card-shadow"])]); } catch (_) { /* older OpenPencil builds cannot bind a shadow variable */ }
  const busy = s === "Busy" ? "Disabled" : "Default";
  const actions = box("Actions", { gap: 8 });
  add(actions,
    fill(inst("Check-in button", { Variant: "Primary", State: busy }, { Label: "Yes, this is for my task" }, "Check-in / Yes")),
    fill(inst("Check-in button", { Variant: "Option", State: busy }, { Label: "Just a quick check (5 minutes)" }, "Check-in / Quick check")),
    fill(inst("Check-in button", { Variant: "Option", State: busy }, { Label: "I drifted, go back" }, "Check-in / I drifted")),
    inst("Check-in button", { Variant: "Link", State: busy }, { Label: "Close this tab" }, "Check-in / Close this tab"));
  const input = box("Reason input", { dir: "HORIZONTAL", align: "CENTER", pad: [0, 10, 0, 10], fill: "bg", stroke: true });
  sizeTo(input, 328, 36, "AUTO", "FIXED");
  add(input, text("Optional: why it is for your task", { color: "muted", name: "Placeholder" }));
  add(c, text("Still on task?", { serif: true, size: "type/lg", lh: 1.35, name: "Title" }), spacer(8),
    para("Your intent: Draft the Q3 planning doc", { serif: true, size: "type/md", name: "Intent" }), spacer(8),
    para("This page does not mention your task. Is it part of it?", { color: "muted", name: "Why" }), spacer(12),
    fill(actions), spacer(8), fill(input),
    para(s === "Error" ? "Unable to send your answer." : "", { name: "Error", lh: 1.2 }));
  c.setExplicitVariableModeForCollection(colour, MODE.lock);
};
B["Lock rehearsal"] = (c) => {
  c.layoutMode = "VERTICAL"; num(c, "paddingTop", 16); num(c, "paddingBottom", 16); num(c, "paddingLeft", 24); num(c, "paddingRight", 24); num(c, "itemSpacing", 12);
  sizeTo(c, 430, 100, "AUTO", "FIXED");
  c.fills = [paint("bg")]; stroke(c); radius(c);
  addHatch(c, "Dark");
  add(c, para("You are drifting from your intent.", { serif: true, size: "type/xl", lh: 1.35, name: "Title" }), spacer(4),
    fill(inst("Button", { Variant: "Primary", State: "Default" }, { Label: "Got it" }, "Button / Got it")));
  const cont = inst("Button", { Variant: "Secondary", State: "Disabled" }, { Label: "Continue anyway" }, "Button / Continue anyway");
  cont.opacity = 0.45;
  add(c, fill(cont));
  c.setExplicitVariableModeForCollection(colour, MODE.lock);
};

// Build order matters: nested components first.
const ORDER = ["Hatch", "Segment", "Policy control", "Button", "Link button", "Icon button", "Input", "Select", "Checkbox", "Toggle",
  "Theme switch", "Category row", "Filter chip", "Disclosure", "Card", "Header", "Intent quote", "Session timer", "Time line", "Stat",
  "Glance row", "History card", "Diagnostics entry", "Copy log button", "Hold-to-clear button", "Key cap", "Shortcut row",
  "Shortcuts dialog", "Status text", "Empty state", "Popup footer", "Confirm dialog", "Check-in button", "Check-in card", "Lock rehearsal"];
const TEXT_PROPS = {
  "Button": [["Label", "Label"]], "Link button": [["Label", "Label"]], "Input": [["Value", "Value"]], "Select": [["Value", "Value"]],
  "Checkbox": [["Label", "Label"]], "Toggle": [["Label", "Label"]], "Segment": [["Label", "Label"]], "Category row": [["Label", "Label"]],
  "Filter chip": [["Label", "Label"]], "Disclosure": [["Label", "Label"]], "Header": [["Title", "Title"], ["Subtitle", "Subtitle"]],
  "Intent quote": [["Intent", "Intent"]], "Session timer": [["Time", "Time"], ["Label", "Label"]], "Time line": [["Time", "Time"]],
  "Stat": [["Label", "Label"], ["Value", "Value"], ["Line", "Line"]], "Glance row": [["Label", "Label"], ["Value", "Value"]],
  "History card": [["Intent", "Intent"], ["Meta", "Meta"]], "Diagnostics entry": [["Meta", "Meta"], ["Message", "Message"], ["Details", "Details text"]],
  "Key cap": [["Key", "Key"]], "Shortcut row": [["Description", "Description"]], "Status text": [["Message", "Message"]],
  "Empty state": [["Title", "Title"], ["Detail", "Detail"]], "Confirm dialog": [["Body", "Body"]], "Check-in button": [["Label", "Label"]],
  "Check-in card": [["Error", "Error"]], "Copy log button": [], "Hold-to-clear button": [],
};
const BOOL_PROPS = { "Header": [["Show subtitle", "Subtitle"]] };

// From the inventory rows: which variants and states each set has.
const INV = D.components; // { set: [{variant, states: []}] }
for (const name of ORDER) {
  const rows = INV[name];
  if (!rows) throw new Error(`component ${name} is not in inventory.md`);
  PROPS[name] = { variant: rows.some((r) => r.variant !== "—"), state: rows.some((r) => r.states[0] !== "—") };
}
const unknown = Object.keys(INV).filter((n) => !ORDER.includes(n));
if (unknown.length) throw new Error(`inventory components without a builder: ${unknown.join(", ")}`);

function variantOf(set, props) {
  const s = SETS[set];
  if (!s) throw new Error(`no component set ${set}`);
  const rows = INV[set];
  const v = props.Variant ?? (PROPS[set].variant ? rows[0].variant : null);
  const st = props.State ?? (PROPS[set].state ? (rows.find((r) => r.variant === v || !PROPS[set].variant)?.states[0] ?? "Default") : null);
  const want = variantName(set, v, st === "—" ? "Default" : st);
  const hit = s.children.find((c) => c.name === want);
  if (!hit) throw new Error(`no variant "${want}" in ${set}`);
  return hit;
}
function setProp(instance, prop, value) {
  const main = instance.mainComponent;
  let defs = instance.componentProperties;
  if (!defs || !Object.keys(defs).length) defs = (main.parent?.type === "COMPONENT_SET" ? main.parent : main).componentPropertyDefinitions;
  const key = Object.keys(defs).find((k) => k === prop || k.startsWith(`${prop}#`));
  if (key) { instance.setProperties({ [key]: value }); return; }
  const nodeName = prop === "Details" ? "Details text" : prop;
  const t = instance.findOne((n) => n.type === "TEXT" && n.name === nodeName);
  if (!t || typeof value !== "string") throw new Error(`no property or text ${prop} on ${instance.name}`);
  t.characters = value;
}
function inst(set, props = {}, texts = {}, name) {
  const i = variantOf(set, props).createInstance();
  for (const [k, v] of Object.entries(texts)) setProp(i, k, v);
  i.name = name || set;
  return i;
}

function insideInstance(node, root) {
  for (let p = node.parent; p && p !== root; p = p.parent) if (p.type === "INSTANCE") return true;
  return false;
}
function ink(instance, colourName, nodeName = "Value") {
  const t = instance.findOne((n) => n.type === "TEXT" && n.name === nodeName);
  if (t) t.fills = [paint(colourName)];
  return instance;
}
const MAP = { components: {}, screens: {}, flows: [] };
// Auto-layout sizes settle only after the whole tree exists, so pages are stacked in a final pass (flushRows).
const ROWS = new Map();
function newRow(pg, gap) {
  const r = { items: [], gap };
  if (!ROWS.has(pg)) ROWS.set(pg, []);
  ROWS.get(pg).push(r);
  return (node, dy = 0, anchor = null) => { r.items.push([node, dy, anchor]); return node; };
}
function flushRows() {
  for (const rows of ROWS.values()) {
    let y = 0;
    for (const r of rows) {
      for (const [n, dy, a] of r.items) if (!a) n.y = y + dy;
      for (const [n, dy, a] of r.items) if (a) n.y = a.y + a.height + dy;
      let h = 0;
      for (const [n] of r.items) h = Math.max(h, n.y + n.height - y);
      y += h + r.gap;
    }
  }
}
let cy = 0;
const DOC_INK = "fg-black", DOC_MUTED = "muted-black";
function docText(chars, size = 12, ink = DOC_INK, style = "Regular") {
  const t = text(chars, { color: ink, style, lh: 1.4, px: size });
  return t;
}
const pageTitle = (pg, title, sub) => {
  const t = docText(title, 40, DOC_INK, "SemiBold"); pg.appendChild(t); t.x = 0; t.y = -220;
  const s = docText(sub, 16, DOC_MUTED); pg.appendChild(s); s.x = 0; s.y = -150; s.resize(2400, s.height); s.textAutoResize = "HEIGHT";
};
pageTitle(compPage, `${P} · Components`, "Every component in design/inventory.md as a component set (Variant × State). Fills, strokes, type sizes, padding, gaps, radius and stroke weights are bound to the Colour, Dimension and Scale variables. Each set's description names its source lines. Shown in the Light mode; lock-only sets carry the Lock mode.");

for (const name of ORDER) {
  const comps = [];
  for (const row of INV[name]) {
    const states = row.states[0] === "—" ? ["Default"] : row.states;
    for (const st of states) {
      const c = figma.createComponent();
      c.name = variantName(name, row.variant, st);
      compPage.appendChild(c);
      B[name](c, row.variant, st);
      comps.push(c);
    }
  }
  const set = figma.combineAsVariants(comps, compPage);
  set.name = name;
  set.description = `${name} · source ${SRC[name].join(", ")}`;
  // A grid by hand: one line per Variant, one column per State. (Wrapped auto layout reports a stale height in 0.17.)
  set.layoutMode = "NONE";
  let gy = 32, gw = 0, k = 0, gx = 32, rh = 0;
  const oneLine = INV[name].every((r) => r.states[0] === "—"); // variant-only sets read best side by side
  for (const row of INV[name]) {
    if (!oneLine || k === 0) { gx = 32; rh = 0; }
    for (const _ of (row.states[0] === "—" ? ["Default"] : row.states)) {
      const c = comps[k++];
      c.x = gx; c.y = gy; gx += c.width + 40; rh = Math.max(rh, c.height);
    }
    gw = Math.max(gw, gx);
    if (!oneLine) gy += rh + 40;
  }
  if (oneLine) gy += rh + 40;
  set.resize(Math.max(gw - 8, 200), gy - 8);
  set.fills = [paint("bg")];
  set.setExplicitVariableModeForCollection(colour, ["Check-in button", "Check-in card", "Lock rehearsal"].includes(name) ? MODE.lock : MODE.light);
  for (const [prop, nodeName] of TEXT_PROPS[name] || []) {
    const own = set.children.flatMap((c) => c.findAll((n) => n.type === "TEXT" && n.name === nodeName && !insideInstance(n, c)));
    const first = own[0];
    // A text property shows its one default in every variant, so only texts that already agree become properties.
    if (!first || own.some((t) => t.characters !== first.characters)) continue;
    const key = set.addComponentProperty(prop, "TEXT", first.characters);
    for (const c of set.children) for (const t of c.findAll((n) => n.type === "TEXT" && n.name === nodeName)) {
      if (insideInstance(t, c)) continue;
      t.componentPropertyReferences = { ...(t.componentPropertyReferences || {}), characters: key };
    }
  }
  for (const [prop, nodeName] of BOOL_PROPS[name] || []) {
    const key = set.addComponentProperty(prop, "BOOLEAN", true);
    for (const c of set.children) for (const n of c.findAll((x) => x.name === nodeName)) n.componentPropertyReferences = { ...(n.componentPropertyReferences || {}), visible: key };
  }
  SETS[name] = set;
  const R = newRow(compPage, 140);
  const title = R(docText(name, 28, DOC_INK, "SemiBold")); compPage.appendChild(title); title.x = 0;
  const desc = R(docText(set.description, 13, DOC_MUTED), 44); compPage.appendChild(desc); desc.x = 0;
  set.x = 0; R(set, 80);
  cy += 80 + set.height + 120;
  MAP.components[name] = { id: set.id, page: "Components", variants: set.children.length, source: SRC[name] };
}

// ───────────────────────────── States page ─────────────────────────────
pageTitle(statesPage, `${P} · States`, "One row per component: every Variant × State as an instance of its component set, in Light and Dark (lock-only components in the Lock mode). Captions use the node name agents should search for.");
const LOCK_ONLY = new Set(["Check-in button", "Check-in card", "Lock rehearsal"]);
let sy = 0, stateCount = 0;
for (const name of ORDER) {
  const rows = INV[name];
  const R = newRow(statesPage, 160);
  const label = R(docText(name, 24, DOC_INK, "SemiBold"), 30); statesPage.appendChild(label); label.x = 0;
  const src = R(docText(SRC[name].join("\n"), 12, DOC_MUTED), 70); statesPage.appendChild(src); src.x = 0; src.resize(320, src.height); src.textAutoResize = "HEIGHT";
  const modes = LOCK_ONLY.has(name) ? [["Lock", MODE.lock]] : [["Light", MODE.light], ["Dark", MODE.dark]];
  const pair = box(`${name} · states`, { dir: "HORIZONTAL", gap: 60, align: "MIN" });
  statesPage.appendChild(pair); pair.x = 380; R(pair, 0);
  for (const [modeName, modeId] of modes) {
    const strip = box(`${name} · ${modeName}`, { gap: 32, pad: [24, 24, 24, 24], fill: "bg" });
    strip.setExplicitVariableModeForCollection(colour, modeId);
    add(strip, text(`${modeName} mode`, { color: "muted", name: "Mode" }));
    for (const row of rows) {
      const line = box(`Row · ${row.variant}`, { dir: "HORIZONTAL", gap: 32 });
      add(strip, line);
      const states = row.states[0] === "—" ? [null] : row.states;
      for (const st of states) {
        const props = {};
        if (PROPS[name].variant) props.Variant = row.variant;
        if (PROPS[name].state) props.State = st || "Default";
        const parts = [name, row.variant !== "—" ? row.variant : null, st].filter(Boolean);
        const cell = box(`Cell · ${parts.slice(1).join(" · ") || "Default"}`, { gap: 10 });
        const i = inst(name, props, {}, parts.join(" / "));
        if (name === "Hatch") { i.resize(240, 240); }
        const cap = text(parts.slice(1).join(" / ") || "Default", { color: "muted", name: "Caption" });
        add(cell, i, cap);
        add(line, cell);
        if (modeName === modes[0][0]) stateCount++;
      }
    }
    add(pair, strip);
  }
}

// ───────────────────────────── Screens ─────────────────────────────
const SC = Object.fromEntries(D.scenarios.map((s) => [s.id, s]));
const W = 1280;
function screenFrame(sc, theme, opts = {}) {
  const c = figma.createComponent();
  c.name = sc.name + (theme === "dark" && sc.themes.length > 1 ? " (dark)" : "");
  c.description = `${sc.name} · ${theme} · source ${sc.source}${sc.note ? ` · ${sc.note}` : ""}`;
  c.layoutMode = "VERTICAL";
  c.counterAxisAlignItems = "CENTER";
  c.primaryAxisAlignItems = opts.top ? "MIN" : "CENTER";
  const pad = opts.pad ?? (opts.top ? [60, 24, 60, 24] : [40, 24, 40, 24]);
  num(c, "paddingTop", pad[0]); num(c, "paddingRight", pad[1]); num(c, "paddingBottom", pad[2]); num(c, "paddingLeft", pad[3]);
  num(c, "itemSpacing", opts.gap ?? 16);
  sizeTo(c, opts.w || W, 100, "AUTO", "FIXED");
  c.fills = [paint("bg")];
  c.setExplicitVariableModeForCollection(colour, theme === "light" ? MODE.light : theme === "dark" ? MODE.dark : MODE.lock);
  c.clipsContent = true;
  return c;
}
function finishFrame(c, minH) {
  if (c.height < minH) { c.primaryAxisSizingMode = "FIXED"; c.resize(c.width, minH); }
}
// Content helpers that read like the DOM.
const field = (label, control, extra = []) => { const g = box(`Field / ${label}`, { gap: 8 }); add(g, text(label, { style: "Medium", color: "muted", name: "Label" }), fill(control), ...extra); return fill(g); };
const btn = (variant, label, state = "Default") => fill(inst("Button", { Variant: variant, State: state }, { Label: label }, `Button / ${label}`));
const link = (variant, label, state = "Default") => inst("Link button", { Variant: variant, State: state }, { Label: label }, `Link / ${label}`);
const input = (kind, state, value, name) => fill(inst("Input", { Variant: kind, State: state }, value != null ? { Value: value } : {}, `Input / ${name}`));
const select = (value, state = "Default", name = value) => fill(inst("Select", { State: state }, { Value: value }, `Select / ${name}`));
const status = (variant, copy, name) => fill(inst("Status text", { Variant: variant }, { Message: copy }, name || `Status / ${variant}`));
const header = (variant, title, subtitle, name = "Header") => {
  const h = inst("Header", { Variant: variant }, { Title: title }, name);
  if (variant === "Centered" || variant === "Left") { if (subtitle) setProp(h, "Subtitle", subtitle); else setProp(h, "Show subtitle", false); }
  return fill(h);
};
function card(variant, name = `Card / ${variant}`) {
  const c = inst("Card", { Variant: variant }, {}, name);
  return c;
}
const slot = (cardInst) => cardInst.findOne((n) => n.type === "SLOT");
function fillCard(cardInst, ...kids) { add(slot(cardInst), ...kids); return cardInst; }
function overlay(frame, colourName = "scrim") {
  const o = figma.createFrame(); o.name = "Overlay"; o.fills = [paint(colourName)];
  o.layoutMode = "VERTICAL"; o.primaryAxisAlignItems = "CENTER"; o.counterAxisAlignItems = "CENTER";
  absolute(frame, o, 0, 0, { horizontal: "STRETCH", vertical: "STRETCH" });
  o.resize(frame.width, frame.height);
  return o;
}
const quote = (variant, intent = D.copy.intent) => fill(inst("Intent quote", { Variant: variant }, { Intent: intent }, `Intent / ${variant}`));

// New tab and onboarding
function newTabCard(o = {}) {
  const c = card("Lock container");
  const intentExtra = o.intentError ? [status("Field error", o.intentError, "Error / Intent")] : [];
  const budgetExtra = o.budgetError ? [status("Field error", o.budgetError, "Error / Minutes")] : [];
  fillCard(c, header("Centered", "What are you trying to achieve?", null), spacer(8),
    field("Intent", ink(inst("Input", { Variant: "Textarea", State: o.intentState || "Placeholder" }, o.intent ? { Value: o.intent } : {}, "Input / Intent"), o.intent ? "fg" : "muted"), intentExtra),
    field("Minutes (optional)", ink(inst("Input", { Variant: "Text", State: o.budgetState || "Placeholder" }, o.budget ? { Value: o.budget } : {}, "Input / Minutes"), o.budget ? "fg" : "muted"), budgetExtra),
    btn("Primary", o.busy ? "Starting session…" : "Lock in", o.busy ? "Busy" : "Default"));
  return c;
}
function withShortcutsButton(frame, minH) {
  finishFrame(frame, minH);
  absolute(frame, inst("Icon button", { State: "Default" }, {}, "Button / Keyboard shortcuts"), frame.width - 64, frame.height - 64, { horizontal: "MAX", vertical: "MAX" });
}
function onboardingCard(step, o = {}) {
  const c = card("Lock container");
  if (step === 1) fillCard(c, header("Centered", "Declare your intent.", "Declare an intent before you browse. If you drift, IntentLock locks the page until you reflect or leave."), spacer(8), btn("Primary", "Continue"));
  if (step === 2) {
    const kids = [header("Centered", "How hard should the lock be?", "Works on this device with no account. You can add optional AI later in Settings."), spacer(8),
      field("What kind of work is this usually?", select("Deep Work", "Focus", "Category")),
      field("How often should it lock?", select("Balanced — lock social, short video, streaming", "Default", "Strictness"))];
    if (o.error) kids.push(fill(inst("Status text", { Variant: "Hint" }, { Message: "Unable to persist the change." }, "Status / Onboarding")));
    kids.push(spacer(8), btn("Primary", o.busy ? "Saving..." : "Save and continue", o.busy ? "Busy" : "Default"));
    fillCard(c, ...kids);
    if (o.error) { const s = c.findOne((n) => n.name === "Status / Onboarding"); s.findOne((n) => n.type === "TEXT").textAlignHorizontal = "CENTER"; }
  }
  if (step === 3) fillCard(c, header("Centered", "This is the lock.", "When you drift, the page looks like this. Write why to continue, or leave."), spacer(8), fill(inst("Lock rehearsal", {}, {}, "Lock rehearsal")));
  return c;
}
function activeCard(o = {}) {
  const c = card("Lock container");
  const kids = [quote("Statement"), para("Use the address bar to go to your work. Drift locks the page.", { color: "muted", align: "CENTER", name: "Next step" }),
    btn("Secondary", "Try the lock")];
  if (o.tryError) kids.push(para(o.tryError, { name: "Try the lock status" }));
  const r = box("Header rule", { align: "CENTER" }); add(r, rule(40)); kids.push(fill(r));
  kids.push(fill(inst("Session timer", { State: o.timer || "Remaining" }, {}, "Session timer")));
  kids.push(btn("Secondary", o.paused ? "Resume timer" : "Pause timer"), btn("Secondary", "End session"));
  if (o.paused) kids.push(para("Timer paused. Dwell locks and the time budget wait until you resume.", { name: "Pause status" }));
  return fillCard(c, ...kids);
}
function reportCard() {
  const c = card("Lock container");
  const stats = box("Summary stats", { pad: [16, 20, 16, 20], fill: "bg", stroke: true });
  [["Duration", "62 min"], ["Interventions", "3"], ["Overrides", "1"], ["Budget", "12 min over"]].forEach(([l, v], i) => {
    const r = fill(inst("Stat", { Variant: "Row" }, { Label: l, Value: v }, `Stat / ${l}`));
    if (i) { r.strokes = [paint("line")]; r.strokeTopWeight = 1; r.strokeBottomWeight = 0; r.strokeLeftWeight = 0; r.strokeRightWeight = 0; }
    add(stats, r);
  });
  const domains = box("Top domains", { pad: [16, 0, 0, 0] });
  domains.strokes = [paint("line")]; domains.strokeTopWeight = 1; domains.strokeBottomWeight = 0; domains.strokeLeftWeight = 0; domains.strokeRightWeight = 0;
  add(domains, text("Top domains", { style: "Medium", color: "muted", name: "Heading" }), spacer(8));
  [["docs.example.com", "38m · aligned"], ["sheets.example.com", "11m · aligned"], ["video.example", "9m · drift"]].forEach(([h, v], i) => {
    const r = fill(inst("Stat", { Variant: "Row" }, { Label: h, Value: v }, `Domain / ${h}`));
    if (i) { r.strokes = [paint("line")]; r.strokeTopWeight = 1; r.strokeBottomWeight = 0; r.strokeLeftWeight = 0; r.strokeRightWeight = 0; }
    add(domains, r);
  });
  return fillCard(c, header("Centered", "Session report", null), spacer(8), quote("Report"),
    fill(inst("Stat", { Variant: "Hero", State: "Scored" }, {}, "Stat / On-intent")), fill(stats), fill(domains),
    status("Hint", D.copy.privacy, "Privacy note"), btn("Secondary", "Start new session"), link("Muted", "View in history"));
}
function confirmOver(frame, variant = "Page", state = "Row", colourName = "scrim") {
  const o = overlay(frame, colourName);
  add(o, inst("Confirm dialog", { Variant: variant, State: state }, {}, "Dialog / End session"));
  return o;
}

// Popup
function popupFrame(sc, theme) {
  const f = screenFrame(sc, theme, { w: 300, pad: [0, 0, 0, 0], top: true, gap: 0 });
  bind(f, "width", "width/popup");
  return f;
}
function popupCard(kind, o = {}) {
  const c = card("Popup");
  const kids = [fill(inst("Header", { Variant: "Popup" }, { Title: "IntentLock" }, "Header"))];
  if (kind === "none") kids.push(fill(inst("Empty state", { Variant: "Popup" }, {}, "Empty / No session")), link("Muted", "Open a new tab to declare intent."));
  if (kind === "last") kids.push(text("Last session", { color: "muted", name: "Kicker" }), quote("Boxed"),
    fill(inst("Time line", { State: "Remaining" }, { Time: "62 min" }, "Time / Last session")), link("Muted", "Open a new tab to declare intent."));
  if (kind === "active") {
    kids.push(quote("Boxed"), fill(inst("Time line", { State: o.time || "Remaining" }, {}, "Time / Remaining")), btn("Secondary", "End session"));
    if (o.backoff) kids.push(status("Muted note", "AI check paused (~4 min). Local lock still active.", "Note / AI paused"));
  }
  if (kind === "storage") kids.push(fill(inst("Empty state", { Variant: "Popup" }, { Title: "Loading..." }, "Empty / Loading")),
    status("Alert", "Data deletion changed this page. Reload before continuing.", "Alert / Storage"));
  if (kind !== "storage") kids.push(link("Muted", "View stats"), fill(inst("Popup footer", {}, {}, "Footer")));
  return fillCard(c, ...kids);
}

// Options-style pages
function optionsFrame(sc, theme, minH) { return screenFrame(sc, theme, { top: true, gap: 16 }); }
function optionsColumn(title, subtitle) {
  const col = box("Options container", { gap: 16 });
  sizeTo(col, 540, 100, "AUTO", "FIXED"); bind(col, "width", "width/options");
  add(col, header("Centered", title, subtitle));
  return col;
}
function section(title, desc, ...kids) {
  const s = fill(card("Section", `Section / ${title}`));
  fillCard(s, fill(inst("Header", { Variant: "Section title" }, { Title: title }, "Section title")), ...(desc ? [para(desc, { color: "muted", lh: 1.5, name: "Description" })] : []), ...kids);
  return s;
}
const CATEGORY_GROUPS = [
  ["Potentially distracting", [["Social Media", "Block"], ["Short Video & YouTube", "Block"], ["Video Streaming", "Block"], ["Gaming", "Warn"], ["Memes & Humor", "Block"], ["Gambling", "Block"], ["News", "Warn"], ["Forums & Discussion", "Warn"], ["Sports", "Warn"]]],
  ["Work tools", [["Email", "Allow"], ["Messaging & Chat", "Allow"], ["Job Boards", "Allow"], ["Professional Network", "Allow"], ["Documentation & Reference", "Allow"], ["Code & Version Control", "Allow"], ["AI Tools", "Allow"], ["Productivity Tools", "Allow"]]],
  ["Neutral / personal", [["Shopping", "Warn"], ["Finance & Markets", "Allow"], ["Health & Medical", "Allow"], ["Travel & Booking", "Allow"]]],
];
function providerSection(kind = "openai", o = {}) {
  const P_ = D.copy.providers[kind];
  const kids = [para(P_.description, { color: "muted", lh: 1.5, name: "Provider description" }),
    status("Hint", D.copy.aiPrivacy, "Privacy note"), field("Provider", select(P_.label, "Default", "Provider"))];
  if (kind === "custom") kids.push(field("Provider name", input("Text", "Filled", "Local test provider", "Provider name")),
    field("API format", select("OpenAI-compatible (chat/completions)", "Default", "API format")), field("Authentication", select("Bearer token", "Default", "Authentication")));
  if (P_.needsKey) {
    const keyState = o.keyError ? "Error" : "Placeholder";
    const extra = [status("Hint", P_.keyHint, "Hint / API key")];
    if (o.keyError) extra.push(status("Field error", "API key is required for this provider.", "Error / API key"));
    kids.push(field("API key", input("Password", keyState, P_.keyPlaceholder, "API key"), extra));
  }
  if (kind === "openai") kids.push(fill(inst("Disclosure", { State: o.advanced ? "Expanded" : "Collapsed" }, {}, "Disclosure / Advanced")));
  if (kind !== "openai" || o.advanced) {
    kids.push(field("Model", input("Text", P_.model ? "Filled" : "Placeholder", P_.model || P_.defaultModel, "Model")));
    const hint = P_.baseUrlHint ? [status("Hint", P_.baseUrlHint, "Hint / API endpoint")] : [];
    kids.push(field("API endpoint", input("Text", P_.baseUrl ? "Filled" : "Placeholder", P_.baseUrl || P_.defaultBaseUrl, "API endpoint"), hint));
  }
  kids.push(btn("Primary", "Save provider settings"));
  return section("AI provider (optional)", null, ...kids);
}
function sitesSection(o = {}) {
  const kids = [];
  for (const [group, cats] of CATEGORY_GROUPS) {
    const g = box(`Group / ${group}`, { pad: [12, 0, 6, 0] });
    g.strokes = [paint("line")]; g.strokeBottomWeight = 1; g.strokeTopWeight = 0; g.strokeLeftWeight = 0; g.strokeRightWeight = 0;
    add(g, text(group, { style: "Medium", color: "muted", name: "Group header" }));
    kids.push(fill(g));
    for (const [label, value] of cats) {
      const row = fill(inst("Category row", { State: "Default" }, { Label: label }, `Category / ${label}`));
      const pc = row.findOne((n) => n.name === "Policy control");
      pc.swapComponent(variantOf("Policy control", { State: value }));
      kids.push(row);
    }
  }
  const blockExtra = o.blockError ? [status("Field error", "Not a domain: not a domain. Use one domain per line, like example.com.", "Error / Always block")] : [];
  kids.push(field("Always block (one domain per line)", input("Textarea", o.blockError ? "Error" : "Placeholder", o.blockError ? "not a domain" : "myexample.com", "Always block"), blockExtra),
    field("Always allow (one domain per line)", input("Textarea", "Placeholder", "internal.company.com", "Always allow")),
    btn("Primary", "Save site policies"));
  if (o.status) kids.push(status("Feedback", o.status, "Status / Site policies"));
  return section("Site policies", "Control how IntentLock handles each site category. Changes apply to all future sessions.", ...kids);
}
function privacySection(o = {}) {
  const kids = [fill(inst("Toggle", { State: "On" }, {}, "Toggle / Tracking")), btn("Secondary", "Export session history (JSON)"),
    btn("Danger", o.danger === "Armed" ? "Confirm delete" : o.danger === "Busy" ? "Deleting..." : "Delete all data", o.danger || "Default")];
  if (o.status) kids.push(status("Feedback", o.status, "Status / Data"));
  return section("Privacy & data", "Manage what the extension tracks on your local machine.", ...kids);
}
function settingsColumn(theme, only, o = {}) {
  const col = optionsColumn("Settings", "Policy, tracking, and data on this device.");
  if (!only || only === "provider") add(col, providerSection(o.provider || "openai", o));
  if (!only || only === "sites") add(col, sitesSection(o));
  if (!only) add(col, section("Test intervention", "Start a session on the new tab, then click below to trigger a test intervention on your current tab. You can also visit youtube.com during an active session — that should intervene without AI.", btn("Primary", "Test intervention on current tab")));
  if (!only || only === "privacy") add(col, privacySection(o));
  if (!only) {
    add(col, section("Diagnostics", "View recent errors — API failures, quota limits, misconfigured keys, validation issues, and actions that did not complete.", btn("Secondary", "Open diagnostics log")));
    add(col, section("Appearance", "Choose your preferred color scheme.", fill(inst("Theme switch", { State: theme === "dark" ? "Dark" : "Light" }, {}, "Theme switch"))));
  }
  return col;
}
function historyColumn(kind) {
  const col = optionsColumn("Session history", "A local summary of completed sessions.");
  if (kind !== "list") add(col, fill(inst("Empty state", { Variant: "History" }, {}, "Empty / History")));
  if (kind !== "empty") {
    const controls = box("History controls", { gap: 16, pad: [0, 0, 8, 0] });
    const chips = box("Filters", { dir: "HORIZONTAL", gap: 8, wrap: true });
    ["All", "Today", "This week", "This month"].forEach((l, i) => add(chips, inst("Filter chip", { State: i ? "Default" : "Active" }, { Label: l }, `Filter / ${l}`)));
    add(controls, field("Search sessions", inst("Input", { Variant: "Search", State: kind === "nomatch" ? "Filled" : "Placeholder" }, kind === "nomatch" ? { Value: "zzz" } : {}, "Input / Search")), fill(chips));
    add(col, fill(controls));
  }
  if (kind === "list") for (const [intent, meta] of D.copy.history) add(col, fill(inst("History card", {}, { Intent: intent, Meta: meta }, `History / ${intent}`)));
  return col;
}
function statsColumn(kind) {
  const col = optionsColumn("This week", "Sessions and average on-intent for the last 7 days.");
  const g = box("Week glance", { pad: [16, 0, 0, 0], gap: 0 });
  g.strokes = [paint("line")]; g.strokeTopWeight = 1; g.strokeBottomWeight = 0; g.strokeLeftWeight = 0; g.strokeRightWeight = 0;
  if (kind === "data") add(g, fill(inst("Glance row", {}, { Label: "Sessions", Value: "3" }, "Glance / Sessions")), fill(inst("Glance row", {}, { Label: "Avg on-intent", Value: "79%" }, "Glance / Avg on-intent")));
  if (kind === "empty") add(g, fill(inst("Empty state", { Variant: "Stats" }, {}, "Empty / Stats")));
  if (kind === "error") add(g, fill(inst("Empty state", { Variant: "Stats" }, { Title: "Could not load stats. Storage is unavailable." }, "Empty / Stats error")));
  if (kind !== "error") add(g, spacer(12), para("Averages cover sessions ended in the last 7 days; unscored sessions are excluded.", { size: "type/xs", color: "muted", align: "CENTER", lh: 1.4, name: "Method caveat" }),
    spacer(6), para(D.copy.privacy, { size: "type/xs", color: "muted", align: "CENTER", lh: 1.4, name: "Privacy copy" }));
  add(col, fill(g), link("Muted", "Open a new tab to declare intent."), link("Muted", "Session history"));
  return col;
}
function diagnosticsColumn(kind) {
  const col = optionsColumn("Diagnostics", "Recent errors and issues logged locally on your device. Copy this log when reporting problems.");
  const s = fill(card("Section", "Section / Diagnostics"));
  const actions = box("Diagnostics actions", { dir: "HORIZONTAL", gap: 12 });
  const copy = fill(inst("Copy log button", { State: kind === "copied" ? "Copied" : "Default" }, {}, "Button / Copy log"));
  const clear = fill(inst("Hold-to-clear button", { State: kind === "holding" ? "Holding" : "Default" }, {}, "Button / Clear log"));
  add(actions, copy, clear); copy.layoutGrow = 1; clear.layoutGrow = 1;
  const chips = box("Filters", { dir: "HORIZONTAL", gap: 8, wrap: true });
  ["All", "API", "Validation", "Storage", "UI", "Runtime"].forEach((l, i) => add(chips, inst("Filter chip", { State: i ? "Default" : "Active" }, { Label: l }, `Filter / ${l}`)));
  const kids = [fill(actions), spacer(8), fill(chips), spacer(8)];
  if (kind === "empty") kids.push(fill(inst("Empty state", { Variant: "Diagnostics" }, {}, "Empty / Diagnostics")));
  else for (const e of D.copy.errors) {
    const entry = fill(inst("Diagnostics entry", { Variant: e.details ? "With details" : "Message only" }, { Meta: e.meta, Message: e.message, ...(e.details ? { Details: e.details } : {}) }, `Entry / ${e.type}`));
    kids.push(entry);
  }
  fillCard(s, ...kids);
  add(col, s);
  return col;
}

// Lock (in-page overlay) and fallback page
// .actions / .intervention-actions: two buttons share a line (flex 1 1 50%), End session takes the next one (flex 100%).
function lockActions(state, name) {
  const actions = box(name, { gap: 12 });
  const pair = box("Button row", { dir: "HORIZONTAL", gap: 12 });
  const close = inst("Button", { Variant: "Primary", State: state }, { Label: "Close this tab" }, "Button / Close this tab");
  const cont = inst("Button", { Variant: "Secondary", State: state }, { Label: "Continue anyway" }, "Button / Continue anyway");
  add(pair, close, cont); close.layoutGrow = 1; cont.layoutGrow = 1;
  const end = inst("Link button", { Variant: "Underline", State: state === "Default" ? "Default" : "Disabled" }, { Label: "End session" }, "Link / End session");
  add(actions, fill(pair), fill(end));
  return actions;
}
function lockPanel(o = {}) {
  const budget = o.budget;
  const panel = card("Lock panel");
  const kids = [para(budget ? "Time budget exceeded." : "You are drifting from your intent.", { serif: true, size: "type/xl", lh: 1.35, name: "Title" }), spacer(12)];
  if (!budget) kids.push(para(D.copy.reason, { color: "muted", name: "Reason" }), spacer(16));
  kids.push(quote("Lock"), spacer(16), para(budget ? D.copy.budgetExplanation : D.copy.driftExplanation, { color: "muted", name: "Explanation" }), spacer(16),
    text("Why?", { color: "muted", name: "Label" }), spacer(8),
    ink(input("Textarea", o.why || "Focus", o.whyText ?? "Enter why this page, given your intent.", "Why"), o.whyText ? "fg" : "muted"), spacer(16),
    inst("Checkbox", { State: o.busy ? "Disabled" : "Unchecked" }, {}, "Checkbox / Related"), spacer(8),
    para(o.error || "", { name: "Error", lh: 1.4 }), spacer(8),
    para("Write why to continue.", { color: "muted", name: "Continue hint" }), spacer(16));
  const actions = lockActions(o.busy ? "Disabled" : "Default", "Actions");
  kids.push(fill(actions));
  return fillCard(panel, ...kids);
}
function fallbackCard(o = {}) {
  const c = card("Lock container");
  const h = inst("Hatch", { Variant: "Dark" }, {}, "Hatch");
  absolute(slot(c), h, -24, -16, { horizontal: "MIN", vertical: "MIN" });
  slot(c).insertChild(0, h);
  if (o.message) {
    const kids = [header("Left", o.message[0], o.message[1]), status("Alert", o.alert || "", "Error / Transition")];
    (o.actions || []).forEach(([variant, label]) => kids.push(btn(variant, label)));
    return fillCard(c, ...kids);
  }
  const budget = o.budget;
  const why = box("Field / Why", { gap: 8 });
  add(why, text("Why?", { style: "Medium", color: "muted", name: "Label" }), ink(input("Textarea", o.why || "Focus", o.whyText ?? "Enter why this page, given your intent.", "Why"), o.whyText ? "fg" : "muted"));
  const actions = lockActions("Default", "Intervention actions");
  return fillCard(c, header("Left", budget ? "Time budget exceeded." : "You are drifting from your intent.", budget ? null : D.copy.reason), quote("Lock"), fill(why),
    inst("Checkbox", { State: "Unchecked" }, {}, "Checkbox / Related"), status("Alert", o.error || "", "Error / Transition"),
    status("Hint", "Write why to continue.", "Hint / Continue"), status("Hint", budget ? D.copy.budgetExplanation : D.copy.driftExplanation, "Hint / Lock explanation"), fill(actions));
}

// Reference captures and the web page backdrop
function imageRect(key, name, scale = 0.5) {
  const ref = D.refs[key];
  if (!ref) return null;
  const bytes = Uint8Array.from(atob(ref.b64), (ch) => ch.charCodeAt(0));
  const img = figma.createImage(bytes);
  const r = figma.createRectangle();
  r.name = name;
  r.resize(ref.w * scale / ref.scale, ref.h * scale / ref.scale);
  r.fills = [{ type: "IMAGE", imageHash: img.hash, scaleMode: "FILL" }];
  return r;
}
function webPage(frame) {
  const bg = imageRect("web-page-full", "Page / Content", 1);
  absolute(frame, bg, 0, 0, { horizontal: "STRETCH", vertical: "STRETCH" });
  bg.resize(frame.width, frame.height);
  frame.insertChild(0, bg);
  return bg;
}

const BUILD = {
  "onboarding-1": (f) => add(f, onboardingCard(1)),
  "onboarding-2": (f) => add(f, onboardingCard(2)),
  "onboarding-2-saving": (f) => add(f, onboardingCard(2, { busy: true })),
  "onboarding-2-error": (f) => add(f, onboardingCard(2, { error: true })),
  "onboarding-3": (f) => add(f, onboardingCard(3)),
  "new-session": (f) => { add(f, newTabCard()); return "shortcuts"; },
  "new-session-filled": (f) => { add(f, newTabCard({ intent: D.copy.intent, intentState: "Filled", budget: "45", budgetState: "Focus" })); return "shortcuts"; },
  "new-session-intent-error": (f) => { add(f, newTabCard({ intentState: "Error", intentError: "Please declare your intent." })); return "shortcuts"; },
  "new-session-budget-error": (f) => { add(f, newTabCard({ intent: D.copy.intent, intentState: "Filled", budget: "90m", budgetState: "Error", budgetError: "Time budget must be whole minutes between 1 and 480, or blank." })); return "shortcuts"; },
  "new-session-starting": (f) => { add(f, newTabCard({ intent: D.copy.intent, intentState: "Filled", busy: true })); return "shortcuts"; },
  "new-session-start-error": (f) => { add(f, newTabCard({ intent: D.copy.intent, intentState: "Error", intentError: "Unable to persist the change." })); return "shortcuts"; },
  "storage-error": (f) => {
    f.layoutMode = "HORIZONTAL"; f.primaryAxisAlignItems = "CENTER"; f.counterAxisAlignItems = "CENTER";
    f.primaryAxisSizingMode = "FIXED"; f.counterAxisSizingMode = "AUTO";
    const a = inst("Status text", { Variant: "Alert" }, { Message: "Data deletion changed this page. Reload before continuing." }, "Alert / Storage");
    add(f, newTabCard(), a); a.resize(300, a.height);
  },
  "shortcuts": (f) => { add(f, newTabCard()); return "shortcuts+modal"; },
  "active": (f) => add(f, activeCard()),
  "active-nobudget": (f) => add(f, activeCard({ timer: "Elapsed" })),
  "active-paused": (f) => add(f, activeCard({ timer: "Paused", paused: true })),
  "active-exceeded": (f) => add(f, activeCard({ timer: "Exceeded" })),
  "active-try-error": (f) => add(f, activeCard({ tryError: "Open a web page first: the lock cannot run on browser pages." })),
  "end-confirm": (f) => { add(f, activeCard()); return "confirm"; },
  "report": (f) => add(f, reportCard()),
  "popup-idle": (f) => add(f, fill(popupCard("none"))),
  "popup-last": (f) => add(f, fill(popupCard("last"))),
  "popup-active": (f) => add(f, fill(popupCard("active"))),
  "popup-paused": (f) => add(f, fill(popupCard("active", { time: "Paused" }))),
  "popup-exceeded": (f) => add(f, fill(popupCard("active", { time: "Exceeded" }))),
  "popup-backoff": (f) => add(f, fill(popupCard("active", { backoff: true }))),
  "popup-end-confirm": (f) => { add(f, fill(popupCard("active"))); return "confirm-stacked"; },
  "popup-storage-error": (f) => add(f, fill(popupCard("storage"))),
  "options": (f, t) => add(f, settingsColumn(t)),
  "options-custom": (f, t) => add(f, settingsColumn(t, "provider", { provider: "custom" })),
  "options-local": (f, t) => add(f, settingsColumn(t, "provider", { provider: "ollama" })),
  "options-advanced": (f, t) => add(f, settingsColumn(t, "provider", { advanced: true })),
  "options-key-error": (f, t) => add(f, settingsColumn(t, "provider", { keyError: true })),
  "options-sites-error": (f, t) => add(f, settingsColumn(t, "sites", { blockError: true, status: "Site policies not saved. Fix the highlighted domain list." })),
  "options-saved": (f, t) => add(f, settingsColumn(t, "sites", { status: "Site policies saved." })),
  "options-delete-armed": (f, t) => add(f, settingsColumn(t, "privacy", { danger: "Armed", status: "Click confirm delete to erase all local IntentLock data." })),
  "options-deleting": (f, t) => add(f, settingsColumn(t, "privacy", { danger: "Busy" })),
  "history": (f) => add(f, historyColumn("list")),
  "history-empty": (f) => add(f, historyColumn("empty")),
  "history-no-match": (f) => add(f, historyColumn("nomatch")),
  "stats": (f) => add(f, statsColumn("data")),
  "stats-empty": (f) => add(f, statsColumn("empty")),
  "stats-error": (f) => add(f, statsColumn("error")),
  "diagnostics": (f) => add(f, diagnosticsColumn("list")),
  "diagnostics-empty": (f) => add(f, diagnosticsColumn("empty")),
  "diagnostics-copied": (f) => add(f, diagnosticsColumn("copied")),
  "diagnostics-holding": (f) => add(f, diagnosticsColumn("holding")),
  "lock": (f) => add(f, lockPanel()),
  "lock-budget": (f) => add(f, lockPanel({ budget: true })),
  "lock-why-error": (f) => add(f, lockPanel({ why: "Error", error: "Write why, or close this tab." })),
  "lock-busy": (f) => add(f, lockPanel({ why: "Disabled", whyText: "Checking the embed for the doc", busy: true })),
  "lock-end-confirm": (f) => { add(f, lockPanel()); return "confirm-lock"; },
  "checkin-card": (f) => "checkin",
  "checkin-card-error": (f) => "checkin-error",
  "fallback-lock": (f) => add(f, fallbackCard()),
  "fallback-budget": (f) => add(f, fallbackCard({ budget: true })),
  "fallback-why-error": (f) => add(f, fallbackCard({ why: "Error", error: "Write why, or close this tab." })),
  "fallback-transition-error": (f) => add(f, fallbackCard({ why: "Filled", whyText: "Checking the embed for the doc", error: "Unable to update the lock." })),
  "fallback-end-confirm": (f) => { add(f, fallbackCard()); return "confirm"; },
  "fallback-lookup-failed": (f) => add(f, fallbackCard({ message: ["Could not load this lock", "IntentLock could not read this lock. Try again, or close this tab."], alert: "The lock lookup failed.", actions: [["Primary", "Try again"], ["Secondary", "Close this tab"]] })),
  "fallback-expired": (f) => add(f, fallbackCard({ message: ["This lock is no longer active", "The session ended or this lock was already resolved."], actions: [["Primary", "Close this tab"], ["Secondary", "Start a new session"]] })),
  "fallback-ended": (f) => add(f, fallbackCard({ message: ["Session ended", "Your session has been recorded. Close this tab to finish."], alert: "The tab could not be closed automatically.", actions: [["Primary", "Close tab"]] })),
  "fallback-accepted": (f) => add(f, fallbackCard({ message: ["Override accepted", "You may continue your session."] })),
  "fallback-disabled": (f) => add(f, fallbackCard({ message: ["Lock disabled", "Tracking is disabled. This lock is no longer active."] })),
  "web-page": (f) => "web",
};
const isOptions = (id) => /^(options|history|stats|diagnostics)/.test(id);
const isPopup = (id) => id.startsWith("popup");
const isLockOverlay = (id) => id.startsWith("lock");

pageTitle(screensPage, `${P} · Screens`, "Every screen state in design/inventory.md, built from component instances (cards hold their content in a slot). Each row: the Light frame, the Dark frame (extension pages follow the theme setting; the lock, the fallback page and the check-in card are always dark), then the reference captures from the running pages with fixture data (design/preview/renders). Frame descriptions name the source line.");
const GROUPS = [["Onboarding", (id) => id.startsWith("onboarding")], ["New tab", (id) => id.startsWith("new-session") || id === "storage-error" || id === "shortcuts"],
  ["Active session and report", (id) => id.startsWith("active") || id === "end-confirm" || id === "report"], ["Popup", isPopup],
  ["Settings", (id) => id.startsWith("options")], ["History, stats, diagnostics", (id) => /^(history|stats|diagnostics)/.test(id)],
  ["In-page lock and check-in", (id) => isLockOverlay(id) || id.startsWith("checkin") || id === "web-page"], ["Fallback lock page", (id) => id.startsWith("fallback")]];
let y = 0;
for (const [group, match] of GROUPS) {
  const G = newRow(screensPage, 40);
  const gt = G(docText(group, 32, DOC_INK, "SemiBold")); screensPage.appendChild(gt); gt.x = 0;
  for (const sc of D.scenarios.filter((s) => match(s.id))) {
    const R = newRow(screensPage, 160);
    const lbl = R(docText(`${sc.name}   ·   ${sc.source}${sc.note ? `   ·   ${sc.note}` : ""}`, 14, DOC_MUTED)); screensPage.appendChild(lbl); lbl.x = 0;
    let x = 0, rowH = 0;
    const themes = sc.themes.filter((t) => t !== "auto");
    for (const theme of themes) {
      const frameTheme = sc.themes.length === 1 && theme === "dark" ? "lock" : theme;
      const opts = isOptions(sc.id) ? { top: true } : isLockOverlay(sc.id) ? { top: true, pad: [80, 24, 40, 24] } : {};
      const f = isPopup(sc.id) ? popupFrame(sc, frameTheme) : screenFrame(sc, frameTheme, opts);
      screensPage.appendChild(f);
      const extra = BUILD[sc.id](f, theme);
      const minH = isPopup(sc.id) ? 0 : sc.size[1] > 1200 ? 800 : sc.size[1];
      if (extra === "web" || extra === "checkin" || extra === "checkin-error") {
        f.primaryAxisSizingMode = "FIXED"; f.resize(W, 800);
        webPage(f);
        if (extra !== "web") {
          const card = inst("Check-in card", { State: extra === "checkin" ? "Default" : "Error" }, {}, "Check-in");
          absolute(f, card, W - 16 - 360, 0, { horizontal: "MAX", vertical: "MAX" });
          card.y = 800 - 16 - card.height;
        }
      } else if (extra === "shortcuts" || extra === "shortcuts+modal") {
        withShortcutsButton(f, minH);
        if (extra === "shortcuts+modal") add(overlay(f), inst("Shortcuts dialog", {}, {}, "Dialog / Keyboard shortcuts"));
      } else {
        finishFrame(f, minH);
        if (extra === "confirm") confirmOver(f);
        if (extra === "confirm-stacked") confirmOver(f, "Page", "Stacked");
        if (extra === "confirm-lock") confirmOver(f, "Lock", "Row", "bg");
      }
      f.x = x; R(f, 30);
      x += f.width + 80; rowH = Math.max(rowH, f.height);
      MAP.screens[f.name] = { id: f.id, theme: frameTheme, source: sc.source, scenario: sc.id };
    }
    for (const theme of sc.themes) {
      const ref = imageRect(`${sc.id}-${theme}`, `Reference / ${sc.name} / ${theme}`);
      if (!ref) continue;
      screensPage.appendChild(ref); ref.x = x; R(ref, 30);
      const cap = docText(`Captured: ${theme}${theme === "auto" ? " (light OS: design finding)" : ""}`, 12, DOC_MUTED); screensPage.appendChild(cap); cap.x = x; R(cap, 6, ref);
      x += ref.width + 60; rowH = Math.max(rowH, ref.height + 30);
    }
    y += 30 + rowH + 140;
  }
  y += 100;
}

// ───────────────────────────── Flows ─────────────────────────────
pageTitle(flowsPage, `${P} · Flows`, "One row per flow in design/inventory.md: instances of the Light screen components, left to right, joined by connectors labelled with the user's action (the same links as design/flows.json).");
const screenByName = {};
for (const n of screensPage.children) if (n.type === "COMPONENT" && n.name.startsWith("Screen /")) screenByName[n.name] = n;
const linkLabel = {};
for (const l of D.flows.links) linkLabel[`${l.from}→${l.to}`] = l.label;
let fy = 0;
// Full-size instances: rescale() on an auto-layout screen instance does not scale its layout in 0.17.
await figma.setCurrentPageAsync(flowsPage); // connectors are created on, and must join nodes of, the current page
for (const flow of D.flows.flows) {
  const R = newRow(flowsPage, 160);
  const t = R(docText(flow.name, 64, DOC_INK, "SemiBold")); flowsPage.appendChild(t); t.x = 0;
  const s = R(docText(flow.source || "", 28, DOC_MUTED), 96); flowsPage.appendChild(s); s.x = 0;
  let fx = 0, rowH = 0;
  const nodes = [];
  for (const name of flow.screens) {
    const main = screenByName[name];
    if (!main) throw new Error(`flow ${flow.name}: no screen ${name}`);
    const i = main.createInstance();
    i.name = name;
    flowsPage.appendChild(i);
    i.x = fx; R(i, 160); i.y = fy + 160;
    i.strokes = [paint(DOC_MUTED)]; i.strokeWeight = 2; i.strokeAlign = "OUTSIDE"; // white screens on a white page
    const cap = docText(name.replace(/^Screen \/ /, ""), 32, DOC_INK, "Medium"); flowsPage.appendChild(cap); cap.x = fx; R(cap, 16, i);
    fx += i.width + 480; rowH = Math.max(rowH, i.height + 40);
    nodes.push(i);
  }
  for (let k = 0; k + 1 < nodes.length; k++) {
    const cn = figma.createConnector();
    cn.name = `Link / ${linkLabel[`${flow.screens[k]}→${flow.screens[k + 1]}`] || "next"}`;
    cn.connectorStart = { endpointNodeId: nodes[k].id, magnet: "RIGHT" };
    cn.connectorEnd = { endpointNodeId: nodes[k + 1].id, magnet: "LEFT" };
    cn.connectorLineType = "STRAIGHT";
    cn.strokes = [paint(DOC_INK)]; cn.strokeWeight = 4;
    cn.connectorEndStrokeCap = "ARROW_LINES";
    await figma.loadFontAsync(cn.text.fontName);
    cn.text.characters = linkLabel[`${flow.screens[k]}→${flow.screens[k + 1]}`] || "";
    cn.text.fontSize = 36;
  }
  MAP.flows.push({ name: flow.name, screens: flow.screens, instances: nodes.map((n) => n.id) });
  fy += 70 + rowH + 160;
}

flushRows();
// Page order: Tokens, Motion, Components, States, Screens, Flows.
return { pages: figma.root.children.map((p) => p.name), map: MAP, stateInstances: stateCount,
  screenFrames: Object.keys(MAP.screens).length, sets: Object.keys(MAP.components).length };
