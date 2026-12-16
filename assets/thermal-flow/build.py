"""Thermal Flow: generate a Home Assistant dashboard that shows how windows, doors
and the weather outside affect a two-floor HVAC system.

Usage: python3 build.py CONFIG.json OUT_DIR

Writes OUT_DIR/dashboard.yaml (paste into a dashboard's raw configuration editor),
OUT_DIR/<layer>.svg (the artwork, also embedded in the YAML) and
OUT_DIR/elements.json (used by preview.js).

The artwork is drawn as SVG layers on a 1200 x 900 canvas. The house is fixed at
two floors of six rooms; each room's width, name and temperature sensor, and each
window or door sensor's position, come from the config file.
"""
import html
import json
import os
import sys
from urllib.parse import quote

import yaml

W, H = 1200, 900
FONT = "Roboto,Helvetica,Arial,sans-serif"
ORANGE, BLUE, FAN, RED = "#ff8a3d", "#3fb8ff", "#b9c7d6", "#ff4d5e"

ROOMS_LEFT, ROOMS_RIGHT = 75, 955          # room strip; the system cell sits to its right
FLOOR_TOPS = (205, 525)                    # top edge of floor 1 (upper) and floor 2 (lower)
FLOOR_HEIGHT = 310
CORE_X = 1065
OUTSIDE = (120, 100)

# Font sizes for the live numbers: they scale with the screen but stay readable on a phone.
BIG = "clamp(13px, 2.4vw, 36px)"
MID = "clamp(8px, 1.4vw, 21px)"
SMALL = "clamp(7px, 1vw, 14px)"


# ---------------------------------------------------------------- config ----
def load_config(path):
    cfg = json.load(open(path))
    if len(cfg["floors"]) != 2:
        sys.exit("config: exactly two floors are supported")
    for i, f in enumerate(cfg["floors"]):
        top = FLOOR_TOPS[i]
        f.update(top=top, bot=top + FLOOR_HEIGHT, trunk=top + 30, drop=top + 63,
                 core=(CORE_X, top + 155), sensor_y=top + 115)
        x = ROOMS_LEFT
        for r in f["rooms"]:
            r["a"], r["z"] = x, x + r["width"]
            x = r["z"]
        if x != ROOMS_RIGHT:
            sys.exit(f"config: room widths on {f['id']} add up to {x - ROOMS_LEFT}, "
                     f"they must add up to {ROOMS_RIGHT - ROOMS_LEFT}")
        names = {r["name"]: r for r in f["rooms"]}
        for s in f["sensors"]:
            r = names.get(s["room"])
            if r is None:
                sys.exit(f"config: {s['entity']} is in room {s['room']!r}, which is not on {f['id']}")
            if not r["a"] + 26 <= s["x"] <= r["z"] - 26:
                sys.exit(f"config: {s['entity']} x={s['x']} is outside {s['room']} ({r['a']}-{r['z']})")
            if s["kind"] not in ("window", "door"):
                sys.exit(f"config: {s['entity']} kind must be window or door")
    return cfg


# --------------------------------------------------------------- drawing ----
def svg(body, style=""):
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}">'
            f'<style>{style}</style>{body}</svg>')


def text(x, y, s, size, fill, weight=None, spacing=None, anchor="middle"):
    extra = (f' font-weight="{weight}"' if weight else "") + (f' letter-spacing="{spacing}"' if spacing else "")
    return (f'<text x="{x}" y="{y}" text-anchor="{anchor}" font-family="{FONT}" font-size="{size}"'
            f'{extra} fill="{fill}">{html.escape(s)}</text>')


def duct_paths(f):
    cx, cy = f["core"]
    trunk = f"M{cx - 64},{cy} H970 V{f['trunk']} H110"
    drops = [f"M{(r['a'] + r['z']) / 2},{f['trunk']} V{f['drop']}" for r in f["rooms"]]
    return trunk, drops


def loss_path(f):
    return f"M{ROOMS_LEFT},{f['core'][1]} H40 V180 Q40,148 64,136"


def background(cfg):
    ox, oy = OUTSIDE
    b = ['<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">'
         '<stop offset="0" stop-color="#0a1018"/><stop offset="1" stop-color="#05080c"/></linearGradient>'
         '<pattern id="grid" width="30" height="30" patternUnits="userSpaceOnUse">'
         '<path d="M30 0H0V30" fill="none" stroke="#0f1822" stroke-width="1"/></pattern>'
         '<pattern id="hatch" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
         '<line x1="0" y1="0" x2="0" y2="12" stroke="#16202b" stroke-width="4"/></pattern></defs>',
         f'<rect width="{W}" height="{H}" fill="url(#sky)"/><rect width="{W}" height="{H}" fill="url(#grid)"/>',
         text(1170, 44, "THERMAL FLOW", 30, "#d8e3ee", 700, 6, "end"),
         text(1170, 70, "HVAC · OPENINGS · OUTSIDE", 15, "#5f7184", None, 4, "end"),
         f'<circle cx="{ox}" cy="{oy}" r="76" fill="none" stroke="#1c2a38" stroke-width="10"/>'
         f'<circle cx="{ox}" cy="{oy}" r="68" fill="#0d151e" stroke="#2c3e52" stroke-width="2"/>',
         text(ox, oy - 34, "OUTSIDE", 14, "#6b8096", None, 3),
         '<path d="M58,205 L620,72 L1182,205 Z" fill="#0c131b" stroke="#2a3a4c" stroke-width="3" '
         'stroke-linejoin="round"/>']
    for f in cfg["floors"]:
        b.append(f'<path d="{loss_path(f)}" fill="none" stroke="#17222e" stroke-width="6"/>')
    for f in cfg["floors"]:
        top, bot = f["top"], f["bot"]
        b.append(f'<rect x="70" y="{top}" width="1100" height="{bot - top}" fill="#0b1219" '
                 f'stroke="#2a3a4c" stroke-width="3"/>')
        for r in f["rooms"]:
            b.append(f'<rect x="{r["a"] + 4}" y="{top + 4}" width="{r["width"] - 8}" height="{bot - top - 8}" '
                     f'rx="6" fill="#0f1822" stroke="#1d2a38" stroke-width="2"/>')
            b.append(text((r["a"] + r["z"]) / 2, bot - 22, r["name"], 22, "#4f6378", 700, 2))
        cx, cy = f["core"]
        b.append(f'<rect x="963" y="{top + 4}" width="203" height="{bot - top - 8}" rx="6" '
                 f'fill="#0d141c" stroke="#1d2a38" stroke-width="2"/>')
        b.append(text(cx, top + 32, f["label"], 16, "#6b8096", 700, 4))
        b.append(f'<circle cx="{cx}" cy="{cy}" r="74" fill="none" stroke="#162230" stroke-width="12"/>'
                 f'<circle cx="{cx}" cy="{cy}" r="64" fill="#0a1118" stroke="#33475c" stroke-width="3"/>')
        trunk, drops = duct_paths(f)
        b.append(f'<path d="{trunk}" fill="none" stroke="#1a2734" stroke-width="10" stroke-linecap="round"/>')
        b += [f'<path d="{d}" fill="none" stroke="#1a2734" stroke-width="8" stroke-linecap="round"/>' for d in drops]
        for r in f["rooms"]:
            x = (r["a"] + r["z"]) / 2
            b.append(f'<rect x="{x - 18}" y="{f["drop"]}" width="36" height="7" rx="2" fill="#22313f"/>')
        for s in f["sensors"]:
            x, y = s["x"], f["sensor_y"]
            if s["kind"] == "window":
                b.append(f'<rect x="{x - 24}" y="{y - 24}" width="48" height="48" rx="5" fill="#0b131b" '
                         f'stroke="#2b3d50" stroke-width="2"/>')
            else:
                b.append(f'<rect x="{x - 22}" y="{y - 26}" width="44" height="52" rx="5" fill="#0b131b" '
                         f'stroke="#2b3d50" stroke-width="2" stroke-dasharray="4 3"/>')
    b.append('<rect x="40" y="845" width="1150" height="40" fill="url(#hatch)"/>'
             '<line x1="30" y1="845" x2="1190" y2="845" stroke="#2a3a4c" stroke-width="3"/>')
    for i, (c, t) in enumerate([(ORANGE, "HEAT"), (BLUE, "COOL"), (FAN, "FAN"), (RED, "LOSS / PAUSED")]):
        x = 300 + i * 150
        b.append(f'<line x1="{x}" y1="872" x2="{x + 28}" y2="872" stroke="{c}" stroke-width="5" '
                 f'stroke-linecap="round"/>' + text(x + 38, 878, t, 15, "#7d90a4", None, 2, "start"))
    return svg("".join(b))


FLOW_CSS = ("@keyframes d{to{stroke-dashoffset:-64}}@keyframes p{50%{opacity:.3}}"
            ".f{fill:none;stroke-linecap:round;stroke-dasharray:16 16;animation:d 1.1s linear infinite}"
            ".s{animation-duration:2.4s}.g{fill:none;stroke-linecap:round;opacity:.22}"
            ".p{animation:p 1.8s ease-in-out infinite}")


def ring(f, color):
    cx, cy = f["core"]
    return (f'<circle class="p" cx="{cx}" cy="{cy}" r="74" fill="none" stroke="{color}" stroke-width="10"/>'
            f'<circle cx="{cx}" cy="{cy}" r="64" fill="none" stroke="{color}" stroke-width="3"/>')


def flow(f, color, slow=False):
    """Air moving from the system out to every room's vent."""
    trunk, drops = duct_paths(f)
    cls = "f s" if slow else "f"
    b = [f'<path class="g" d="{trunk}" stroke="{color}" stroke-width="22"/>']
    b += [f'<path class="g" d="{d}" stroke="{color}" stroke-width="18"/>' for d in drops]
    b.append(f'<path class="{cls}" d="{trunk}" stroke="{color}" stroke-width="7"/>')
    b += [f'<path class="{cls}" d="{d}" stroke="{color}" stroke-width="6"/>' for d in drops]
    b.append(ring(f, color))
    for r in f["rooms"]:
        x, y = (r["a"] + r["z"]) / 2, f["drop"] + 14
        b.append(f'<path class="p" d="M{x - 14},{y} q7,10 14,0 t14,0" fill="none" stroke="{color}" '
                 f'stroke-width="3" stroke-linecap="round"/>')
    return svg("".join(b), FLOW_CSS)


def pill(f, label, fill, stroke, color, width):
    cx = f["core"][0]
    return (f'<rect x="{cx - width / 2}" y="{f["bot"] - 44}" width="{width}" height="30" rx="15" '
            f'fill="{fill}" stroke="{stroke}" stroke-width="2"/>'
            + text(cx, f["bot"] - 23, label, 15, color, 700, 2))


def paused(f):
    """The system is off because something on this floor is open."""
    trunk, _ = duct_paths(f)
    b = [f'<path d="{trunk}" fill="none" stroke="{RED}" stroke-width="4" stroke-dasharray="6 10" opacity=".7"/>',
         ring(f, RED), pill(f, "PAUSED · OPEN", RED, RED, "#1a0306", 184)]
    return svg("".join(b), FLOW_CSS)


def system_off(f):
    return svg(pill(f, "SYSTEM OFF", "none", "#6b8096", "#6b8096", 160))


def loss(f):
    """Something on this floor is open: heat (or cool) is leaking outside."""
    d = loss_path(f)
    ox, oy = OUTSIDE
    b = [f'<path class="g" d="{d}" stroke="{RED}" stroke-width="18"/>',
         f'<path class="f" d="{d}" stroke="{RED}" stroke-width="6"/>',
         f'<circle class="p" cx="{ox}" cy="{oy}" r="76" fill="none" stroke="{RED}" stroke-width="8"/>',
         f'<rect class="p" x="70" y="{f["top"]}" width="6" height="{f["bot"] - f["top"]}" fill="{RED}"/>']
    return svg("".join(b), FLOW_CSS)


LEAK_CSS = ("@keyframes u{0%{transform:translateY(0);opacity:0}25%{opacity:1}100%{transform:translateY(-54px);"
            "opacity:0}}.c{animation:u 1.5s ease-out infinite}.c2{animation-delay:.5s}.c3{animation-delay:1s}"
            "@keyframes p{50%{opacity:.35}}.p{animation:p 1.5s ease-in-out infinite}")


def leak(f, s):
    """One window or door is open: its room glows and heat rises out of it."""
    r = next(r for r in f["rooms"] if r["name"] == s["room"])
    x, y = s["x"], f["sensor_y"]
    b = [f'<rect class="p" x="{r["a"] + 4}" y="{f["top"] + 4}" width="{r["width"] - 8}" '
         f'height="{f["bot"] - f["top"] - 8}" rx="6" fill="{RED}" fill-opacity=".14" stroke="{RED}" stroke-width="3"/>',
         f'<rect x="{x - 26}" y="{y - 27}" width="52" height="54" rx="6" fill="none" stroke="{RED}" stroke-width="3"/>']
    for cls in ("c", "c c2", "c c3"):
        b.append(f'<path class="{cls}" d="M{x - 12},{y - 34} l12,-10 l12,10" fill="none" stroke="{ORANGE}" '
                 f'stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>')
    return svg("".join(b), LEAK_CSS)


def data_uri(s):
    """SVG as a text data URI: smaller than base64 and still valid in an <img>."""
    return "data:image/svg+xml," + quote(s.replace('"', "'"), safe=" '/=:;,.-_()!*{}~@+?$")


# ------------------------------------------------------------- dashboard ----
def pct(x, y):
    return {"left": f"{x / W * 100:.2f}%", "top": f"{y / H * 100:.2f}%"}


def is_state(entity, state):
    return {"condition": "state", "entity": entity, "state": state}


def overlay(svg_text, conditions):
    """A full-canvas animated layer, shown only while all conditions hold."""
    return {"type": "conditional", "conditions": conditions,
            "elements": [{"type": "image", "image": data_uri(svg_text), "tap_action": {"action": "none"},
                          "style": {"left": "50%", "top": "50%", "width": "100%", "pointer-events": "none"}}]}


def label(entity, x, y, size, color="#e6eef6", attribute=None, suffix=None, spacing=None, upper=False):
    style = {**pct(x, y), "color": color, "font-size": size, "font-weight": "700", "line-height": "1",
             "white-space": "nowrap", "font-variant-numeric": "tabular-nums",
             "text-shadow": "0 0 8px rgba(0,0,0,.8)"}
    if spacing:
        style["letter-spacing"] = spacing
    if upper:
        style["text-transform"] = "uppercase"
    e = {"type": "state-label", "entity": entity, "style": style}
    if attribute:
        e["attribute"] = attribute
    if suffix:
        e["suffix"] = suffix
    return e


def flow_card(cfg, layers):
    els = []
    for f in cfg["floors"]:
        fid = f["id"]
        els += [overlay(layers[f"heat_{fid}"], [is_state(f["action"], "heating")]),
                overlay(layers[f"cool_{fid}"], [is_state(f["action"], "cooling")]),
                overlay(layers[f"fan_{fid}"], [is_state(f["action"], "fan")]),
                overlay(layers[f"loss_{fid}"], [is_state(f["openings"], "on")]),
                overlay(layers[f"paused_{fid}"], [is_state(f["climate"], "off"), is_state(f["openings"], "on")]),
                overlay(layers[f"off_{fid}"], [is_state(f["climate"], "off"), is_state(f["openings"], "off")])]
        for s in f["sensors"]:
            els.append(overlay(layers["leak_" + s["entity"].split(".", 1)[1]], [is_state(s["entity"], "on")]))
    ox, oy = OUTSIDE
    els.append(label(cfg["outside"]["temperature"], ox, oy - 2, BIG))
    els.append({"type": "state-icon", "entity": cfg["outside"]["weather"],
                "style": {**pct(ox, oy + 38), "--mdc-icon-size": "clamp(14px, 2vw, 30px)", "color": "#9fb3c8"}})
    for f in cfg["floors"]:
        cx, cy = f["core"]
        # Home Assistant formats temperature attributes with their unit, so no suffix here.
        els.append(label(f["climate"], cx, cy - 8, BIG, attribute="current_temperature"))
        # Setpoints, stacked inside the ring: orange is "heat to", blue is "cool to".
        # heat_cool has both; heat and cool have a single `temperature`.
        els.append({"type": "conditional", "conditions": [is_state(f["climate"], "heat_cool")], "elements": [
            label(f["climate"], cx, cy + 24, SMALL, "#ffb47e", attribute="target_temp_low"),
            label(f["climate"], cx, cy + 42, SMALL, "#8fd3ff", attribute="target_temp_high")]})
        for mode, color in (("heat", "#ffb47e"), ("cool", "#8fd3ff")):
            els.append({"type": "conditional", "conditions": [is_state(f["climate"], mode)], "elements": [
                label(f["climate"], cx, cy + 30, SMALL, color, attribute="temperature")]})
        els.append(label(f["action"], cx, f["bot"] - 58, SMALL, "#cfe0ef", spacing="0.15em", upper=True))
        els += [label(r["temperature"], (r["a"] + r["z"]) / 2, f["top"] + 165, MID)
                for r in f["rooms"] if r.get("temperature")]
    for f in cfg["floors"]:
        for s in f["sensors"]:
            els.append({"type": "state-icon", "entity": s["entity"],
                        "style": {**pct(s["x"], f["sensor_y"]), "--mdc-icon-size": "clamp(14px, 2.4vw, 32px)"}})
    return {"type": "picture-elements", "image": data_uri(layers["bg"]), "elements": els,
            "grid_options": {"columns": "full"}}


TRIP = """{%% set c = '%(climate)s' %%}
{%% set act = states('%(action)s') %%}
{%% set ents = floor_areas('%(id)s') | map('area_entities') | sum(start=[]) %%}
{%% set win = ents | select('match', 'binary_sensor\\\\.') | expand
   | selectattr('attributes.device_class', 'defined')
   | selectattr('attributes.device_class', 'eq', 'window')
   | map(attribute='entity_id') | list %%}
{%% set doors = label_entities('hvac_pause') | select('in', ents) | list %%}
{%% set watched = (win + doors) | reject('in', label_entities('hvac_ignore')) | list %%}
{%% set open = watched | select('is_state', 'on') | list %%}
{%% if is_state(c, 'off') and open %%}<ha-alert alert-type="error">Paused: {{ open | map('state_attr', 'friendly_name') | join(', ') }} open</ha-alert>
{%% elif is_state(c, 'off') %%}<ha-alert alert-type="info">System off</ha-alert>
{%% elif open %%}<ha-alert alert-type="warning">Open: {{ open | map('state_attr', 'friendly_name') | join(', ') }}. Pauses after 1 minute.</ha-alert>
{%% else %%}<ha-alert alert-type="success">Sealed: all {{ watched | count }} openings closed</ha-alert>
{%% endif %%}

{%% set lo, hi = state_attr(c, 'target_temp_low'), state_attr(c, 'target_temp_high') %%}
**{{ act | upper }}** · {{ state_attr(c, 'current_temperature') }}° now{%% if lo is not none and hi is not none %%} · holding {{ lo }}–{{ hi }}°{%% elif state_attr(c, 'temperature') is not none %%} · holding {{ state_attr(c, 'temperature') }}°{%% endif %%}

| | Opening | Since |
|:-:|:--|--:|
{%% for e in watched | sort %%}| <ha-icon icon="{{ 'mdi:alert-circle' if is_state(e, 'on') else 'mdi:check-circle-outline' }}"></ha-icon> | {{ state_attr(e, 'friendly_name') }} | {{ relative_time(states[e].last_changed) }} |
{%% endfor %%}

Runtime today **{{ (states('%(runtime_today)s') | float(0) * 60) | round(0) | int }} min** · Openings open today **{{ (states('%(openings_today)s') | float(0) * 60) | round(0) | int }} min**"""


def trip_computer(f):
    return {"type": "grid", "column_span": 2, "cards": [
        {"type": "heading", "heading": f["heading"], "icon": f["icon"]},
        {"type": "markdown", "content": TRIP % f}]}


def dashboard(cfg, layers):
    timeline = []
    for f in cfg["floors"]:
        timeline += [{"entity": f["action"], "name": f"{f['heading']} system"},
                     {"entity": f["openings"], "name": f"{f['heading']} openings"}]
    temps = [{"entity": cfg["outside"]["temperature"], "name": "Outside"}]
    temps += [{"entity": r["temperature"], "name": r.get("title", r["name"].title())}
              for f in cfg["floors"] for r in f["rooms"] if r.get("temperature")]
    return {"title": cfg["title"], "views": [{
        "title": "Flow", "path": "flow", "icon": "mdi:home-thermometer-outline", "type": "sections",
        "max_columns": 4,
        "sections": [
            {"type": "grid", "column_span": 4, "cards": [flow_card(cfg, layers)]},
            *[trip_computer(f) for f in cfg["floors"]],
            {"type": "grid", "column_span": 4, "cards": [
                {"type": "heading", "heading": "Last 24 hours", "icon": "mdi:chart-timeline"},
                {"type": "history-graph", "hours_to_show": 24, "grid_options": {"columns": "full"},
                 "entities": timeline},
                {"type": "history-graph", "hours_to_show": 24, "grid_options": {"columns": "full"},
                 "entities": temps}]}]}]}


class Dumper(yaml.SafeDumper):
    pass


Dumper.add_representer(str, lambda d, v: d.represent_scalar(
    "tag:yaml.org,2002:str", v, style="|" if "\n" in v else None))


def main():
    cfg_path, out = sys.argv[1], sys.argv[2]
    cfg = load_config(cfg_path)
    os.makedirs(out, exist_ok=True)
    layers = {"bg": background(cfg)}
    for f in cfg["floors"]:
        fid = f["id"]
        layers.update({f"heat_{fid}": flow(f, ORANGE), f"cool_{fid}": flow(f, BLUE),
                       f"fan_{fid}": flow(f, FAN, slow=True), f"paused_{fid}": paused(f),
                       f"off_{fid}": system_off(f), f"loss_{fid}": loss(f)})
        for s in f["sensors"]:
            layers["leak_" + s["entity"].split(".", 1)[1]] = leak(f, s)
    for name, s in layers.items():
        with open(os.path.join(out, name + ".svg"), "w") as fh:
            fh.write(s)
    dash = dashboard(cfg, layers)
    text_yaml = yaml.dump(dash, Dumper=Dumper, sort_keys=False, width=100000, allow_unicode=True)
    assert yaml.safe_load(text_yaml) == dash
    with open(os.path.join(out, "dashboard.yaml"), "w") as fh:
        fh.write(text_yaml)
    with open(os.path.join(out, "elements.json"), "w") as fh:
        json.dump(dash["views"][0]["sections"][0]["cards"][0], fh)
    print(f"{len(layers)} layers, {len(text_yaml) // 1024} KB of YAML -> {out}/dashboard.yaml")


if __name__ == "__main__":
    main()
