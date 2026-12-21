/*
 * Thermal Flow card for Home Assistant
 *
 * A self-drawing diagram of a house's HVAC system: one band per floor, one
 * room per area, and an icon for every window and door that can pause the
 * heating or cooling. It reads Home Assistant's floors, areas and labels each
 * time the page updates, so a new sensor appears on its own once its area is
 * set. Nothing to paste.
 *
 *   Windows: binary sensors shown as Window, in an area on a listed floor.
 *   Doors:   binary sensors with the `hvac_pause` label (configurable).
 *   Skipped: anything with the `hvac_ignore` label (configurable).
 *   Room temperature: the area's own temperature sensor (area settings).
 *
 * MIT licensed. Icon outlines from Material Design Icons (Apache 2.0).
 */

const VERSION = "1.0.0";

const W = 1200;
const H = 900;
const ROOMS_LEFT = 75;
const ROOMS_RIGHT = 955;
const CORE_X = 1065;
const OUTSIDE = [120, 100];
const FLOORS_TOP = 205;
const FLOORS_BOTTOM = 835;
const FLOOR_GAP = 10;
const FONT = "Roboto,Helvetica,Arial,sans-serif";
const ORANGE = "#ff8a3d";
const BLUE = "#3fb8ff";
const FAN = "#b9c7d6";
const RED = "#ff4d5e";

const ICONS = {
  windowClosed:
    "M21 20V2H3V20H1V23H23V20M19 4V11H13V4M5 4H11V11H5M5 20V13H11V20M13 20V13H19V20Z",
  windowOpen:
    "M21 20V2H3V20H1V23H23V20M19 4V11H17V4M5 4H7V11H5M5 20V13H7V20M9 20V4H15V20M17 20V13H19V20Z",
  doorClosed:
    "M16,11H18V13H16V11M12,3H19C20.11,3 21,3.89 21,5V19H22V21H2V19H10V5C10,3.89 10.89,3 12,3M12,5V19H19V5H12Z",
  doorOpen:
    "M12,3C10.89,3 10,3.89 10,5H3V19H2V21H22V19H21V5C21,3.89 20.11,3 19,3H12M12,5H19V19H12V5M5,11H7V13H5V11Z",
};

const ACTION_COLORS = {
  heating: ORANGE,
  preheating: ORANGE,
  cooling: BLUE,
  drying: BLUE,
  fan: FAN,
};

const CSS = `
  :host { display: block; }
  ha-card { overflow: hidden; background: #05080c; }
  .wrap { position: relative; line-height: 0; }
  svg { width: 100%; height: auto; display: block; }
  .click { cursor: pointer; }
  .weather { position: absolute; transform: translate(-50%, -50%); color: #9fb3c8;
             --mdc-icon-size: var(--tf-weather-size, 28px); line-height: normal; }
  @keyframes d { to { stroke-dashoffset: -64; } }
  @keyframes p { 50% { opacity: .3; } }
  @keyframes u { 0% { transform: translateY(0); opacity: 0; } 25% { opacity: 1; }
                 100% { transform: translateY(-54px); opacity: 0; } }
  .f { fill: none; stroke-linecap: round; stroke-dasharray: 16 16;
       animation: d 1.1s linear infinite; }
  .s { animation-duration: 2.4s; }
  .g { fill: none; stroke-linecap: round; opacity: .22; }
  .p { animation: p 1.8s ease-in-out infinite; }
  .c { animation: u 1.5s ease-out infinite; }
  .c2 { animation-delay: .5s; }
  .c3 { animation-delay: 1s; }
  @media (prefers-reduced-motion: reduce) {
    .f, .p, .c { animation: none; }
  }
`;

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

function text(x, y, s, size, fill, opts = {}) {
  const { weight, spacing, anchor = "middle", entity, fit } = opts;
  let attrs = `x="${x}" y="${y}" text-anchor="${anchor}" font-family="${FONT}" font-size="${size}" fill="${fill}"`;
  if (weight) attrs += ` font-weight="${weight}"`;
  if (spacing) attrs += ` letter-spacing="${spacing}"`;
  if (fit) attrs += ` textLength="${fit}" lengthAdjust="spacingAndGlyphs"`;
  if (entity) attrs += ` class="click" data-entity="${esc(entity)}"`;
  return `<text ${attrs}>${esc(s)}</text>`;
}

// Left before unmarked before right, then windows before doors, then by name.
function sensorOrder(a, b) {
  const side = (s) => (/\bleft\b/i.test(s.name) ? 0 : /\bright\b/i.test(s.name) ? 2 : 1);
  return (
    (a.kind === "door") - (b.kind === "door") ||
    side(a) - side(b) ||
    a.name.localeCompare(b.name)
  );
}

class ThermalFlowCard extends HTMLElement {
  static getStubConfig() {
    return { floors: [{ floor: "", climate: "" }] };
  }

  setConfig(config) {
    if (!config || !Array.isArray(config.floors) || !config.floors.length) {
      throw new Error("Add at least one floor: floors: [{floor: <floor_id>, climate: <climate entity>}]");
    }
    for (const f of config.floors) {
      if (!f.floor || !f.climate) {
        throw new Error("Every floor needs `floor` (a floor ID) and `climate` (its thermostat)");
      }
    }
    if (config.floors.length > 3) throw new Error("Up to three floors are supported");
    this._config = {
      pause_label: "hvac_pause",
      ignore_label: "hvac_ignore",
      title: "THERMAL FLOW",
      subtitle: "HVAC · OPENINGS · OUTSIDE",
      ...config,
    };
    this._sig = undefined;
    this._update();
  }

  set hass(hass) {
    this._hass = hass;
    this._update();
  }

  getCardSize() {
    return 9;
  }

  getGridOptions() {
    return { columns: "full", min_columns: 6 };
  }

  connectedCallback() {
    if (!this.shadowRoot) {
      this.attachShadow({ mode: "open" });
      this.shadowRoot.innerHTML = `<style>${CSS}</style><ha-card><div class="wrap"></div></ha-card>`;
      this.shadowRoot.addEventListener("click", (ev) => {
        const el = ev.composedPath().find((n) => n.dataset && n.dataset.entity);
        if (!el) return;
        this.dispatchEvent(new CustomEvent("hass-more-info", {
          bubbles: true, composed: true, detail: { entityId: el.dataset.entity },
        }));
      });
    }
    if (!this._ro) {
      this._ro = new ResizeObserver(() => {
        const scale = this._scale();
        if (scale !== this._lastScale) {
          this._sig = undefined;
          this._update();
        }
      });
    }
    this._ro.observe(this);
    this._update();
  }

  disconnectedCallback() {
    if (this._ro) this._ro.disconnect();
  }

  // Live numbers grow on narrow screens so they stay readable on a phone.
  _scale() {
    const width = this.clientWidth || W;
    return Math.min(2.2, Math.max(1, 640 / width));
  }

  _areaOf(ent) {
    if (ent.area_id) return ent.area_id;
    const dev = ent.device_id && this._hass.devices && this._hass.devices[ent.device_id];
    return dev ? dev.area_id : undefined;
  }

  _model() {
    const hass = this._hass;
    const cfg = this._config;
    const areas = Object.values(hass.areas || {});
    const entities = Object.values(hass.entities || {});
    const floorsCfg = cfg.floors;
    const n = floorsCfg.length;
    const height = (FLOORS_BOTTOM - FLOORS_TOP - FLOOR_GAP * (n - 1)) / n;
    const k = height / 310;

    return floorsCfg.map((fc, i) => {
      const top = FLOORS_TOP + i * (height + FLOOR_GAP);
      const bot = top + height;
      const floorReg = (hass.floors || {})[fc.floor];
      const onFloor = areas.filter((a) => a.floor_id === fc.floor);
      const hidden = new Set(fc.hide_areas || []);
      const listed = (fc.rooms || []).map((r) => (typeof r === "string" ? { area: r } : r));
      const order = [
        ...listed.filter((r) => hass.areas && hass.areas[r.area]),
        ...onFloor
          .filter((a) => !listed.some((r) => r.area === a.area_id))
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((a) => ({ area: a.area_id })),
      ].filter((r) => !hidden.has(r.area));

      const sensorsByArea = {};
      for (const ent of entities) {
        if (!ent.entity_id.startsWith("binary_sensor.")) continue;
        const labels = ent.labels || [];
        if (labels.includes(cfg.ignore_label)) continue;
        const st = hass.states[ent.entity_id];
        if (!st) continue;
        const isWindow = st.attributes.device_class === "window";
        const isPause = labels.includes(cfg.pause_label);
        if (!isWindow && !isPause) continue;
        const area = this._areaOf(ent);
        if (!area) continue;
        (sensorsByArea[area] = sensorsByArea[area] || []).push({
          entity: ent.entity_id,
          name: st.attributes.friendly_name || ent.entity_id,
          kind: isWindow ? "window" : "door",
          open: st.state === "on",
        });
      }

      const rooms = order.map((r) => {
        const area = hass.areas[r.area];
        const sensors = (sensorsByArea[r.area] || []).sort(sensorOrder);
        return {
          area: r.area,
          name: r.name || area.name.toUpperCase(),
          temperature: r.temperature || area.temperature_entity_id || null,
          sensors,
          weight: 1 + 0.4 * Math.max(0, sensors.length - 2),
        };
      });
      const total = rooms.reduce((s, r) => s + r.weight, 0) || 1;
      let x = ROOMS_LEFT;
      for (const r of rooms) {
        r.a = x;
        r.z = x + ((ROOMS_RIGHT - ROOMS_LEFT) * r.weight) / total;
        x = r.z;
        const w = r.z - r.a;
        const step = Math.min(64, (w - 20) / Math.max(1, r.sensors.length));
        const start = (r.a + r.z) / 2 - (step * (r.sensors.length - 1)) / 2;
        r.sensors.forEach((s, j) => (s.x = start + j * step));
        r.iconSize = Math.min(48, step - 8);
      }

      const climate = hass.states[fc.climate];
      const allSensors = rooms.flatMap((r) => r.sensors);
      const openingsState = fc.openings && hass.states[fc.openings];
      const anyOpen = openingsState
        ? openingsState.state === "on"
        : allSensors.some((s) => s.open);

      return {
        cfg: fc,
        label: (fc.label || (floorReg && floorReg.name) || fc.floor).toUpperCase(),
        top, bot, k,
        trunk: top + 30 * k,
        drop: top + 63 * k,
        core: [CORE_X, top + 155 * k],
        sensorY: top + 115 * k,
        rooms,
        climate,
        mode: climate ? climate.state : "unavailable",
        action: climate ? climate.attributes.hvac_action || climate.state : "unavailable",
        anyOpen,
      };
    });
  }

  _signature(floors) {
    const h = this._hass;
    const ids = [this._config.outside, this._config.weather];
    for (const f of floors) {
      ids.push(f.cfg.climate, f.cfg.openings);
      for (const r of f.rooms) {
        ids.push(r.temperature);
        for (const s of r.sensors) ids.push(s.entity);
      }
    }
    const states = ids.filter(Boolean).map((id) => {
      const s = h.states[id];
      return s ? [id, s.state, s.attributes] : [id];
    });
    const layout = floors.map((f) => f.rooms.map((r) => [r.area, r.name, r.temperature, r.sensors.map((s) => s.entity)]));
    return JSON.stringify([states, layout, this._lastScale, h.locale && h.locale.language]);
  }

  _fmtState(id) {
    const h = this._hass;
    const s = id && h.states[id];
    if (!s || s.state === "unavailable" || s.state === "unknown") return "—";
    if (h.formatEntityState) return h.formatEntityState(s);
    const unit = s.attributes.unit_of_measurement;
    return unit ? `${s.state} ${unit}` : s.state;
  }

  _fmtAttr(stateObj, attr) {
    const v = stateObj && stateObj.attributes[attr];
    if (v === undefined || v === null) return null;
    if (this._hass.formatEntityAttributeValue) {
      return this._hass.formatEntityAttributeValue(stateObj, attr);
    }
    const unit = (this._hass.config && this._hass.config.unit_system && this._hass.config.unit_system.temperature) || "";
    return `${v} ${unit}`.trim();
  }

  _update() {
    if (!this._hass || !this._config || !this.shadowRoot) return;
    let floors;
    try {
      floors = this._model();
    } catch (err) {
      this.shadowRoot.querySelector(".wrap").innerHTML =
        `<div style="padding:16px;line-height:normal;color:${RED}">Thermal Flow: ${esc(err.message)}</div>`;
      return;
    }
    this._lastScale = this._scale();
    const sig = this._signature(floors);
    if (sig === this._sig) return;
    this._sig = sig;
    this._render(floors);
  }

  _render(floors) {
    const cfg = this._config;
    const s = this._lastScale;
    const BIG = 36 * s;
    const MID = 21 * s;
    const SMALL = 14 * s;
    const [ox, oy] = OUTSIDE;
    const b = [];

    // Background
    b.push(
      `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0a1018"/>` +
        `<stop offset="1" stop-color="#05080c"/></linearGradient>` +
        `<pattern id="grid" width="30" height="30" patternUnits="userSpaceOnUse"><path d="M30 0H0V30" fill="none" stroke="#0f1822" stroke-width="1"/></pattern>` +
        `<pattern id="hatch" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="12" stroke="#16202b" stroke-width="4"/></pattern></defs>`,
      `<rect width="${W}" height="${H}" fill="url(#sky)"/><rect width="${W}" height="${H}" fill="url(#grid)"/>`,
      text(1170, 44, cfg.title, 30, "#d8e3ee", { weight: 700, spacing: 6, anchor: "end" }),
      text(1170, 70, cfg.subtitle, 15, "#5f7184", { spacing: 4, anchor: "end" }),
      `<path d="M58,205 L620,72 L1182,205 Z" fill="#0c131b" stroke="#2a3a4c" stroke-width="3" stroke-linejoin="round"/>`,
    );
    for (const f of floors) {
      b.push(`<path d="${this._lossPath(f)}" fill="none" stroke="#17222e" stroke-width="6"/>`);
    }

    const anyLoss = floors.some((f) => f.anyOpen);
    b.push(
      `<circle cx="${ox}" cy="${oy}" r="76" fill="none" stroke="${anyLoss ? RED : "#1c2a38"}" stroke-width="${anyLoss ? 8 : 10}"${anyLoss ? ' class="p"' : ""}/>` +
        `<circle cx="${ox}" cy="${oy}" r="68" fill="#0d151e" stroke="#2c3e52" stroke-width="2"/>`,
      text(ox, oy - 34, "OUTSIDE", 14, "#6b8096", { spacing: 3 }),
    );
    if (cfg.outside) {
      b.push(text(ox, oy + 10, this._fmtState(cfg.outside), Math.min(BIG, 44), "#e6eef6", { weight: 700, entity: cfg.outside }));
    }

    for (const f of floors) b.push(this._floor(f, { BIG, MID, SMALL }));

    b.push(
      `<rect x="40" y="845" width="1150" height="40" fill="url(#hatch)"/>` +
        `<line x1="30" y1="845" x2="1190" y2="845" stroke="#2a3a4c" stroke-width="3"/>`,
    );
    [[ORANGE, "HEAT"], [BLUE, "COOL"], [FAN, "FAN"], [RED, "LOSS / PAUSED"]].forEach(([c, t], i) => {
      const x = 300 + i * 150;
      b.push(
        `<line x1="${x}" y1="872" x2="${x + 28}" y2="872" stroke="${c}" stroke-width="5" stroke-linecap="round"/>` +
          text(x + 38, 878, t, 15, "#7d90a4", { spacing: 2, anchor: "start" }),
      );
    });

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(cfg.title)}">${b.join("")}</svg>`;
    const weather = cfg.weather
      ? `<ha-state-icon class="weather click" data-entity="${esc(cfg.weather)}" style="left:${(ox / W) * 100}%;top:${((oy + 42) / H) * 100}%"></ha-state-icon>`
      : "";
    const wrap = this.shadowRoot.querySelector(".wrap");
    wrap.innerHTML = svg + weather;
    wrap.style.setProperty("--tf-weather-size", `${Math.round(28 * s * Math.min(1, (this.clientWidth || W) / W) + 6)}px`);
    const icon = wrap.querySelector("ha-state-icon");
    if (icon) {
      icon.hass = this._hass;
      icon.stateObj = this._hass.states[cfg.weather];
    }
  }

  _lossPath(f) {
    return `M${ROOMS_LEFT},${f.core[1]} H40 V180 Q40,148 64,136`;
  }

  _ducts(f) {
    const [cx, cy] = f.core;
    return {
      trunk: `M${cx - 64},${cy} H970 V${f.trunk} H110`,
      drops: f.rooms.map((r) => `M${(r.a + r.z) / 2},${f.trunk} V${f.drop}`),
    };
  }

  _floor(f, { BIG, MID, SMALL }) {
    const { top, bot } = f;
    const [cx, cy] = f.core;
    const { trunk, drops } = this._ducts(f);
    const b = [];

    // Structure
    b.push(`<rect x="70" y="${top}" width="1100" height="${bot - top}" fill="#0b1219" stroke="#2a3a4c" stroke-width="3"/>`);
    for (const r of f.rooms) {
      const w = r.z - r.a;
      const open = r.sensors.some((x) => x.open);
      b.push(
        `<rect x="${r.a + 4}" y="${top + 4}" width="${w - 8}" height="${bot - top - 8}" rx="6" fill="#0f1822" stroke="#1d2a38" stroke-width="2"/>`,
      );
      if (open) {
        b.push(
          `<rect class="p" x="${r.a + 4}" y="${top + 4}" width="${w - 8}" height="${bot - top - 8}" rx="6" fill="${RED}" fill-opacity=".14" stroke="${RED}" stroke-width="3"/>`,
        );
      }
      const size = Math.min(22 * this._lastScale, (w - 16) / (r.name.length * 0.62 + 0.4));
      const natural = r.name.length * size * 0.62 + (r.name.length - 1) * 2;
      b.push(
        text((r.a + r.z) / 2, bot - 22 * f.k, r.name, size.toFixed(1), open ? "#c98a92" : "#4f6378", {
          weight: 700, spacing: 2, fit: natural > w - 14 ? (w - 14).toFixed(0) : undefined,
        }),
      );
    }
    b.push(
      `<rect x="963" y="${top + 4}" width="203" height="${bot - top - 8}" rx="6" fill="#0d141c" stroke="#1d2a38" stroke-width="2"/>`,
      text(cx, top + 32, f.label, 16, "#6b8096", { weight: 700, spacing: 4 }),
      `<circle cx="${cx}" cy="${cy}" r="74" fill="none" stroke="#162230" stroke-width="12"/>` +
        `<circle cx="${cx}" cy="${cy}" r="64" fill="#0a1118" stroke="#33475c" stroke-width="3"/>`,
      `<path d="${trunk}" fill="none" stroke="#1a2734" stroke-width="10" stroke-linecap="round"/>`,
      ...drops.map((d) => `<path d="${d}" fill="none" stroke="#1a2734" stroke-width="8" stroke-linecap="round"/>`),
      ...f.rooms.map((r) => `<rect x="${(r.a + r.z) / 2 - 18}" y="${f.drop}" width="36" height="7" rx="2" fill="#22313f"/>`),
    );

    // Air flow
    const color = ACTION_COLORS[f.action];
    if (color) {
      const cls = f.action === "fan" ? "f s" : "f";
      b.push(
        `<path class="g" d="${trunk}" stroke="${color}" stroke-width="22"/>`,
        ...drops.map((d) => `<path class="g" d="${d}" stroke="${color}" stroke-width="18"/>`),
        `<path class="${cls}" d="${trunk}" stroke="${color}" stroke-width="7"/>`,
        ...drops.map((d) => `<path class="${cls}" d="${d}" stroke="${color}" stroke-width="6"/>`),
        this._ring(f, color),
        ...f.rooms.map((r) => {
          const x = (r.a + r.z) / 2;
          const y = f.drop + 14;
          return `<path class="p" d="M${x - 14},${y} q7,10 14,0 t14,0" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round"/>`;
        }),
      );
    }

    // Losses, pause and off
    if (f.anyOpen) {
      const d = this._lossPath(f);
      b.push(
        `<path class="g" d="${d}" stroke="${RED}" stroke-width="18"/>`,
        `<path class="f" d="${d}" stroke="${RED}" stroke-width="6"/>`,
        `<rect class="p" x="70" y="${top}" width="6" height="${bot - top}" fill="${RED}"/>`,
      );
    }
    if (f.mode === "off" && f.anyOpen) {
      b.push(
        `<path d="${trunk}" fill="none" stroke="${RED}" stroke-width="4" stroke-dasharray="6 10" opacity=".7"/>`,
        this._ring(f, RED),
        this._pill(f, "PAUSED · OPEN", RED, RED, "#1a0306", 184),
      );
    } else if (f.mode === "off") {
      b.push(this._pill(f, "SYSTEM OFF", "none", "#6b8096", "#6b8096", 160));
    }

    // Sensors
    for (const r of f.rooms) {
      for (const sn of r.sensors) b.push(this._sensor(f, sn, r.iconSize));
    }

    // Live numbers
    const climate = f.climate;
    const cur = this._fmtAttr(climate, "current_temperature");
    b.push(`<circle cx="${cx}" cy="${cy}" r="74" fill="transparent" class="click" data-entity="${esc(f.cfg.climate)}"/>`);
    if (cur) {
      const size = Math.min(BIG, 40, 116 / (cur.length * 0.56));
      b.push(text(cx, cy + 4, cur, size.toFixed(1), "#e6eef6", { weight: 700, entity: f.cfg.climate }));
    }
    const low = this._fmtAttr(climate, "target_temp_low");
    const high = this._fmtAttr(climate, "target_temp_high");
    const target = this._fmtAttr(climate, "temperature");
    const small = Math.min(SMALL, 22);
    if (f.mode === "heat_cool" && low && high) {
      b.push(
        text(cx, cy + 30, low, small, "#ffb47e", { weight: 700 }),
        text(cx, cy + 30 + small * 1.2, high, small, "#8fd3ff", { weight: 700 }),
      );
    } else if ((f.mode === "heat" || f.mode === "cool") && target) {
      b.push(text(cx, cy + 34, target, small, f.mode === "heat" ? "#ffb47e" : "#8fd3ff", { weight: 700 }));
    }
    const actionLabel = String(f.action).replace(/_/g, " ").toUpperCase();
    b.push(text(cx, bot - 52 * f.k, actionLabel, Math.min(SMALL, 22), "#cfe0ef", { weight: 700, spacing: 2 }));
    for (const r of f.rooms) {
      if (!r.temperature) continue;
      const w = r.z - r.a;
      b.push(
        text((r.a + r.z) / 2, top + 175 * f.k, this._fmtState(r.temperature), Math.min(MID, (w - 12) / 4.2), "#e6eef6", {
          weight: 700, entity: r.temperature,
        }),
      );
    }
    return b.join("");
  }

  _ring(f, color) {
    const [cx, cy] = f.core;
    return (
      `<circle class="p" cx="${cx}" cy="${cy}" r="74" fill="none" stroke="${color}" stroke-width="10"/>` +
      `<circle cx="${cx}" cy="${cy}" r="64" fill="none" stroke="${color}" stroke-width="3"/>`
    );
  }

  _pill(f, label, fill, stroke, color, width) {
    const cx = f.core[0];
    return (
      `<rect x="${cx - width / 2}" y="${f.bot - 44}" width="${width}" height="30" rx="15" fill="${fill}" stroke="${stroke}" stroke-width="2"/>` +
      text(cx, f.bot - 23, label, 15, color, { weight: 700, spacing: 2 })
    );
  }

  _sensor(f, sn, size) {
    const x = sn.x;
    const y = f.sensorY;
    const half = size / 2;
    const b = [];
    const box = sn.kind === "window"
      ? `<rect x="${x - half}" y="${y - half}" width="${size}" height="${size}" rx="5" fill="#0b131b" stroke="${sn.open ? RED : "#2b3d50"}" stroke-width="${sn.open ? 3 : 2}"/>`
      : `<rect x="${x - half + 2}" y="${y - half - 2}" width="${size - 4}" height="${size + 4}" rx="5" fill="#0b131b" stroke="${sn.open ? RED : "#2b3d50"}" stroke-width="${sn.open ? 3 : 2}"${sn.open ? "" : ' stroke-dasharray="4 3"'}/>`;
    b.push(box);
    if (sn.open) {
      for (const cls of ["c", "c c2", "c c3"]) {
        b.push(
          `<path class="${cls}" d="M${x - 12},${y - half - 10} l12,-10 l12,10" fill="none" stroke="${ORANGE}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>`,
        );
      }
    }
    const icon = sn.kind === "window"
      ? sn.open ? ICONS.windowOpen : ICONS.windowClosed
      : sn.open ? ICONS.doorOpen : ICONS.doorClosed;
    const k = (size * 0.66) / 24;
    b.push(
      `<path d="${icon}" fill="${sn.open ? ORANGE : "#9fb3c8"}" transform="translate(${x - 12 * k},${y - 12 * k}) scale(${k})"/>`,
      `<rect x="${x - half}" y="${y - half - 2}" width="${size}" height="${size + 4}" fill="transparent" class="click" data-entity="${esc(sn.entity)}"><title>${esc(sn.name)}</title></rect>`,
    );
    return b.join("");
  }
}

if (!customElements.get("thermal-flow-card")) {
  customElements.define("thermal-flow-card", ThermalFlowCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: "thermal-flow-card",
    name: "Thermal Flow",
    description: "Live HVAC diagram that draws itself from your floors, areas, windows and doors.",
    documentationURL: "https://rclapp.github.io/thermal-flow-hvac-dashboard/",
  });
  console.info(`%c THERMAL-FLOW-CARD %c ${VERSION} `, "color:#05080c;background:#ff8a3d;font-weight:700", "color:#ff8a3d;background:#05080c");
}
