// Renders thermal-flow-card.js in Chromium with a mocked `hass`, checks the
// model it builds, and saves screenshots.
// Usage: node render.js thermal-flow-card.js fixture.json OUT_DIR
// Needs Playwright with Chromium (npm i -D playwright && npx playwright install chromium).
const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const [cardPath, fixturePath, outDir] = process.argv.slice(2);
const fx = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
fs.mkdirSync(outDir, { recursive: true });

const CONFIG = fx.config;

function buildHass(scenario) {
  const st = (id, state, attributes = {}) => ({ entity_id: id, state, attributes });
  const states = {};
  const entities = {};
  for (const e of fx.entities) {
    states[e.entity_id] = st(e.entity_id, e.state, { friendly_name: e.friendly_name, device_class: e.device_class });
    entities[e.entity_id] = { entity_id: e.entity_id, area_id: e.area_id, device_id: null, labels: e.labels };
  }
  for (const [fl, c] of Object.entries(fx.climate)) states[`climate.${fl}`] = st(`climate.${fl}`, c.state, { ...c.attributes, friendly_name: fl });
  for (const [id, v] of Object.entries(fx.temperatures)) states[id] = st(id, String(v), { unit_of_measurement: "°F" });
  states["weather.home"] = st("weather.home", "rainy", {});
  const areas = {};
  for (const a of fx.areas) areas[a.area_id] = a;
  const floors = { upstairs: { floor_id: "upstairs", name: "Upstairs", level: 1 },
    main_floor: { floor_id: "main_floor", name: "Main Floor", level: 0 } };
  scenario(states, entities);
  return { states, entities, areas, floors, devices: {} };
}

const SCENARIOS = {
  live: () => {},
  demo: (s) => {
    s["binary_sensor.patio_door"].state = "on";
    s["binary_sensor.kitchen_window_left"].state = "on";
    s["binary_sensor.main_floor_openings"].state = "on";
    s["climate.main_floor"].state = "off";
    s["climate.main_floor"].attributes.hvac_action = "off";
    s["climate.upstairs"].state = "heat";
    s["climate.upstairs"].attributes = { ...s["climate.upstairs"].attributes, hvac_action: "heating",
      temperature: 69, target_temp_low: null, target_temp_high: null };
  },
  // A sensor added later with nothing but an area: it must show up on its own.
  new_sensor: (s, e) => {
    s["binary_sensor.bath_window"] = { entity_id: "binary_sensor.bath_window", state: "on",
      attributes: { friendly_name: "Bath Window", device_class: "window" } };
    e["binary_sensor.bath_window"] = { entity_id: "binary_sensor.bath_window", area_id: null,
      device_id: "dev1", labels: [] };
    // An ignored window in the same room must not.
    s["binary_sensor.bath_vent"] = { entity_id: "binary_sensor.bath_vent", state: "on",
      attributes: { friendly_name: "Bath Vent", device_class: "window" } };
    e["binary_sensor.bath_vent"] = { entity_id: "binary_sensor.bath_vent", area_id: "bathroom",
      device_id: null, labels: ["hvac_ignore"] };
  },
};

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const results = {};
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    for (const width of [1280, 412]) {
      const page = await browser.newPage({ viewport: { width, height: 1000 }, deviceScaleFactor: 1 });
      page.on("console", (m) => m.type() === "error" && errors.push(`${name}@${width}: ${m.text()}`));
      page.on("pageerror", (e) => errors.push(`${name}@${width}: ${e.message}`));
      await page.setContent(`<html><body style="margin:0;background:#111"><div id="host" style="width:${width}px"></div></body></html>`);
      await page.evaluate(() => {
        customElements.define("ha-card", class extends HTMLElement {});
        customElements.define("ha-state-icon", class extends HTMLElement {
          set stateObj(s) { this.textContent = s ? "☂" : "?"; this.style.font = "24px sans-serif"; }
        });
      });
      await page.addScriptTag({ path: path.resolve(cardPath) });
      const hass = buildHass(scenario);
      if (name === "new_sensor") hass.devices.dev1 = { id: "dev1", area_id: "bathroom" };
      const model = await page.evaluate(({ config, hass }) => {
        hass.formatEntityState = (s) => `${s.state} ${s.attributes.unit_of_measurement || ""}`.trim();
        hass.formatEntityAttributeValue = (s, a) => `${s.attributes[a]} °F`;
        const card = document.createElement("thermal-flow-card");
        card.setConfig(config);
        document.getElementById("host").appendChild(card);
        card.hass = hass;
        let clicked = null;
        card.addEventListener("hass-more-info", (e) => (clicked = e.detail.entityId));
        const target = card.shadowRoot.querySelector('[data-entity="binary_sensor.kitchen_window_left"]');
        target.dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true }));
        const floors = card._model();
        return {
          clicked,
          floors: floors.map((f) => ({
            label: f.label, action: f.action, mode: f.mode, anyOpen: f.anyOpen,
            rooms: f.rooms.map((r) => [r.name, r.temperature, r.sensors.map((s) => s.entity.split(".")[1] + (s.open ? "*" : ""))]),
          })),
          svgOk: !!card.shadowRoot.querySelector("svg"),
          texts: [...card.shadowRoot.querySelectorAll("text")].map((t) => t.textContent),
        };
      }, { config: CONFIG, hass });
      results[`${name}@${width}`] = model;
      await page.waitForTimeout(400);
      await page.locator("thermal-flow-card").screenshot({ path: path.join(outDir, `${name}-${width}.png`) });
      await page.close();
    }
  }
  await browser.close();
  fs.writeFileSync(path.join(outDir, "results.json"), JSON.stringify(results, null, 1));
  const sensorsOf = (r, floor) => Object.fromEntries(r.floors[floor].rooms.map(([name, , s]) => [name, s]));
  const check = (ok, msg) => ok || errors.push(`assertion failed: ${msg}`);
  for (const [key, r] of Object.entries(results)) {
    check(r.svgOk, `${key}: no svg`);
    check(r.clicked === "binary_sensor.kitchen_window_left", `${key}: click opened ${r.clicked}`);
    const main = sensorsOf(r, 1);
    check(JSON.stringify(main.KITCHEN.map((x) => x.replace("*", ""))) ===
      JSON.stringify(["kitchen_window_left", "kitchen_window_right", "patio_door"]),
      `${key}: kitchen order left, right, then door`);
    check(main.DINING[0].startsWith("dining_room_window_left"), `${key}: left window first in dining`);
    const all = r.floors.flatMap((f) => f.rooms.flatMap(([, , s]) => s));
    check(!all.some((x) => x.includes("openings")), `${key}: floor summary sensors have no area and stay off the map`);
  }
  const demo = results["demo@1280"];
  check(demo.floors[1].mode === "off" && demo.floors[1].anyOpen, "demo: main floor paused with openings");
  check(demo.texts.includes("PAUSED · OPEN"), "demo: paused pill shown");
  check(demo.texts.includes("69 °F"), "demo: single heat setpoint shown");
  const added = sensorsOf(results["new_sensor@1280"], 0);
  check(JSON.stringify(added.BATH) === JSON.stringify(["bath_window*"]),
    "new_sensor: window found through its device's area, ignored one skipped");
  if (errors.length) { console.error(errors.join("\n")); process.exit(1); }
  console.log("ok");
})();
