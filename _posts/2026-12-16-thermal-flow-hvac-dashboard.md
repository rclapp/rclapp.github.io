---
title: "Thermal Flow: a hybrid-car style dashboard for the HVAC"
description: "A live cross-section of the house where heat flows from each thermostat to its rooms, open windows glow and leak, and a paused floor turns red. One small custom card draws it from the floors, areas and labels in Home Assistant."
image: /assets/img/thermal-flow-demo.png
tags: [home-assistant, hvac, dashboard, svg, picture-elements]
---

A hybrid's dashboard doesn't show you numbers so much as *flow*: the engine charging the battery, the battery driving the wheels, braking feeding energy back. You understand the whole system at a glance. I wanted that for the house.

The [window-pause automation]({% post_url 2026-12-15-hvac-window-pause-floors-areas-labels %}) already knows which windows and doors affect which thermostat. This dashboard draws it. It's a cross-section of the house, live:

![Thermal Flow: upstairs heating with orange flow to every room; the main floor paused because a kitchen window and the patio door are open, with heat rising out of the kitchen and a red loss line running outside]({{ "/assets/img/thermal-flow-demo.png" | relative_url }})
*Upstairs is heating. On the main floor a kitchen window and the patio door are open, so the main floor is paused and the heat is leaking outside.*

- **Each thermostat is a ring** with the current temperature, its setpoint (or both, in heat/cool mode) and what it's doing right now.
- **Ducts animate** from the thermostat out to a vent in every room: orange for heat, blue for cooling, grey for fan only. When the system is idle they sit dark.
- **An open window or door** lights its room red, with heat chevrons rising out of it, and a red loss line runs from that floor to the **Outside** node.
- **A floor that's been paused** by an opening gets a red ring, dashed ducts and a **PAUSED · OPEN** badge.
- **Outside** is the pool controller's air sensor, a real reading at the house rather than the forecast. Rooms with a temperature sensor show their reading.

Tap anything to open its details.

There are two versions:

- **The one I run** is [a small custom card that draws itself](#a-card-that-draws-itself). It reads the floors, areas and labels directly, so a new window sensor shows up once it has an area.
- **The first one** uses only Home Assistant's stock cards, with the artwork made by a script. It still works if you'd rather not add a custom card, and it's where the drawing tricks come from, so I'll start there.

## The first version: stock cards

The display is one **picture-elements** card. That card puts an image down and lets you place live elements on top of it at percentage positions: state labels, icons, other images. It also has **conditional** elements, which show their children only while some entities are in given states.

That's enough to build the whole thing as layers:

1. **A background image:** the house, rooms, dim ducts, window frames and the outside node. Nothing in it changes.
2. **Animated overlays,** each a transparent SVG the exact size of the background. Each one draws a single thing: upstairs heating, main-floor cooling, the loss line, the kitchen window leaking, and so on. A conditional element shows each overlay only while its state is true. Because every overlay is full size and centred, everything lines up without positioning anything by hand.
3. **Live labels and icons** on top: temperatures, setpoints, the current action, and an icon per window and door.

The animation is plain CSS inside the SVGs: a moving `stroke-dashoffset` for the flowing ducts, a fading `opacity` for the pulsing rings, and a `translateY` for the rising chevrons. Browsers run CSS animation inside an SVG even when it's shown as an `<img>`, which is how picture-elements shows images.

**No files to upload.** Every layer is embedded as a `data:image/svg+xml,…` URI right in the dashboard YAML, so installing it is a single paste into the raw configuration editor. The YAML is about 65 KB, nearly all of it artwork. I used URL-encoded text rather than base64, which came out about 15% smaller.

### The overlay pattern

{% raw %}
Every animated layer looks like this:

```yaml
- type: conditional
  conditions:
    - condition: state
      entity: binary_sensor.main_floor_openings
      state: "on"
    - condition: state
      entity: climate.main_floor
      state: "off"
  elements:
    - type: image
      image: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1200 900' ..."
      tap_action:
        action: none
      style:
        left: 50%
        top: 50%
        width: 100%
        pointer-events: none
```

`pointer-events: none` matters: without it the top overlay swallows taps meant for the icons underneath.

### Two helpers the display needs

Conditional elements can only test an entity's **state**, not an attribute. What the thermostat is doing (heating, cooling, fan, idle) lives in the `hvac_action` attribute. So each floor gets a template sensor that exposes it as a state (Settings → Devices & services → Helpers → Template → Sensor):

```jinja
{{ state_attr('climate.main_floor', 'hvac_action') or 'unknown' }}
```

Then the heating overlay is shown on `sensor.main_floor_hvac_action` = `heating`, the cooling one on `cooling`, and so on.

### The trip computer

Under the picture, each floor gets a markdown card that reads like a car's trip computer:

- a status banner: *Sealed*, *Open, pauses in 1 minute*, *Paused* or *System off*;
- every window and door on that floor, with how long since it last changed;
- how long the system ran today, and how long anything was open today.

It doesn't list sensors. It finds them the same way the automation does, from the floor, the rooms on it and the HVAC labels, so a new window shows up here as soon as it has a room and the window type:

```jinja
{% set ents = floor_areas('main_floor') | map('area_entities') | sum(start=[]) %}
{% set win = ents | select('match', 'binary_sensor\\.') | expand
   | selectattr('attributes.device_class', 'defined')
   | selectattr('attributes.device_class', 'eq', 'window')
   | map(attribute='entity_id') | list %}
{% set doors = label_entities('hvac_pause') | select('in', ents) | list %}
{% set watched = (win + doors) | reject('in', label_entities('hvac_ignore')) | list %}
{% set open = watched | select('is_state', 'on') | list %}
```

The two "today" numbers are **History stats** helpers (also in the Helpers UI), each set to start at `{{ today_at() }}` and end at `{{ now() }}`:

| Helper | Entity | States counted |
| --- | --- | --- |
| Main Floor HVAC Runtime Today | `sensor.main_floor_hvac_action` | `heating`, `cooling` |
| Main Floor Openings Open Today | `binary_sensor.main_floor_openings` | `on` |

Plus the same two for upstairs. Below the trip computers, two 24-hour history graphs show each system's activity and openings as timelines, and every room's temperature against outside.
{% endraw %}

### Generating it

Hand-placing 50 elements and writing 24 SVG files is not something I wanted to do twice, and every new window sensor means another overlay. So the whole dashboard comes out of a small script that reads a config file:

- [`build.py`]({{ "/assets/thermal-flow/build.py" | relative_url }}) draws the layers and writes the dashboard YAML. It needs Python 3 and PyYAML.
- [`config.example.json`]({{ "/assets/thermal-flow/config.example.json" | relative_url }}) describes the house: the two floors and their thermostats, the helpers above, each room's width and temperature sensor, and where each window or door sits.
- [`preview.js`]({{ "/assets/thermal-flow/preview.js" | relative_url }}) renders the card in a headless browser with made-up states, so you can check the layout before pasting anything into Home Assistant. It needs Node, Playwright and the `@mdi/font` package.
- [`dashboard.example.yaml`]({{ "/assets/thermal-flow/dashboard.example.yaml" | relative_url }}) is the output for the example config.

```
python3 build.py config.example.json out
node preview.js config.example.json out node_modules/@mdi/font
```

The script checks the config before drawing anything. Room widths on each floor have to add up to the house width, and every sensor has to sit inside its room, so a typo fails loudly instead of drawing a window in the wrong place.

The house shape is fixed: two floors of six rooms, with the thermostat on the right. Each room's name and width, and each sensor's position, come from the config.

To install the output: Settings → Dashboards → **Add dashboard** → *New dashboard from scratch*. Open it, then ✏️ → ⋮ → **Raw configuration editor**, paste `dashboard.yaml` and save.

### Making it readable on a phone

The canvas is 1200 × 900, and on a phone it's drawn about a third that size. Text baked into the SVG scales with it, so the room names are drawn large. The live labels are HTML on top of the image, and their size doesn't scale with the card. A fixed pixel size is either huge on a desktop or overlapping on a phone, so every label uses a clamped viewport size:

```yaml
font-size: clamp(8px, 1.4vw, 21px)
```

It isn't perfect: `vw` follows the screen, not the card. But between a phone and a 1080p desktop it stays readable without overlapping.

![The same dashboard on a phone, idle, with the main floor fan running]({{ "/assets/img/thermal-flow-phone.png" | relative_url }})
*On a phone: upstairs idle, the main floor running its fan, everything closed.*

## A card that draws itself

The generator fixed the hand-placing, but it still left a loop: add a sensor, edit the config, rebuild, paste 65 KB of YAML. Even when an AI assistant did the editing, I was still the one pasting. The window-pause automation never had that problem. It finds sensors by floor, area and label each time it runs, so the dashboard should too.

So the diagram is now a single custom card, [`thermal-flow-card.js`]({{ "/assets/thermal-flow/card/thermal-flow-card.js" | relative_url }}), about 570 lines of plain JavaScript with no build step. It uses the same artwork, drawn at runtime from what Home Assistant already knows:

- **Floors and rooms** come from the floor registry and each floor's areas.
- **Windows** are binary sensors shown as *Window* in one of those areas. The area can be set on the entity or inherited from its device.
- **Doors** are sensors with the `hvac_pause` label. Anything labelled `hvac_ignore` is skipped. These are exactly the automation's rules, so the diagram and the automation can't disagree.
- **Room temperatures** come from each area's own *Temperature sensor* setting, the same one Home Assistant's area cards use. Before this, the mapping lived only in my config file.
- **Order within a room** puts windows before doors, and "Left" before "Right", so pairs of sensors land the way they're mounted.

Here is the test that convinced me. The fixture gets a new bathroom window whose only link to the house is its device's area, plus a vent sensor labelled `hvac_ignore` in the same room. The window appears and glows; the vent doesn't:

![The card after adding a bathroom window: the bath room upstairs is outlined in red with heat rising from a new window icon, without any change to the card's configuration]({{ "/assets/img/thermal-flow-card-new-sensor.png" | relative_url }})
*A window added to the bathroom shows up on its own. Nothing in the card's config changed.*

The whole card config is now the floors, their thermostats, and optional short names for the rooms:

```yaml
type: custom:thermal-flow-card
outside: sensor.outside_temperature
weather: weather.home
floors:
  - floor: upstairs
    climate: climate.upstairs
    openings: binary_sensor.upstairs_openings
    rooms:
      - {area: bedroom, name: BEDROOM}
      - {area: kid_1, name: KID 1}
  - floor: main_floor
    climate: climate.main_floor
    openings: binary_sensor.main_floor_openings
```

Areas you don't list are added after the listed ones, by name, so a new room shows up too. `openings` is optional; without it, the floor counts as open whenever any of its sensors is.

Drawing the SVG in the card also properly fixed the phone problem from the previous section. The card watches its own width, so the numbers grow when the card is narrow, instead of following the screen width.

**Installing it** is a one-time step:

1. Copy `thermal-flow-card.js` into your config's `www` folder. With the File editor add-on that's `homeassistant/www/`. Restart once if you just created the folder.
2. Settings → Dashboards → ⋮ → **Resources** → add `/local/thermal-flow-card.js` as a **JavaScript module**.
3. Add the card with the config above.

It isn't on HACS. This is the version I run, and I don't plan to keep changing it.

[`render.js`]({{ "/assets/thermal-flow/card/render.js" | relative_url }}) renders the card in headless Chromium with a mocked `hass` built from [`fixture.json`]({{ "/assets/thermal-flow/card/fixture.json" | relative_url }}). It checks:

- room order and sensor placement;
- the device-area and `hvac_ignore` cases above;
- the paused state and the setpoints;
- that tapping an icon opens its details.

## Lessons

1. **picture-elements plus conditional layers goes a long way.** If every overlay is a full-size transparent image, the positioning problem disappears.
2. **Embed the artwork.** Data URIs make the dashboard a single paste, with no `www` folder or file uploads to keep in sync.
3. **Expose attributes as sensors when you need to branch on them.** One template helper per thermostat unlocked the whole animation.
4. **Generate it, don't hand-write it.** The config file is the only thing that changes when a sensor goes in. The script also catches layout mistakes before Home Assistant ever sees them.
5. **Preview without Home Assistant.** A 90-line Playwright script that mimics picture-elements' positioning caught every overlap before I pasted anything.
6. **Let the registry be the config.** Floors, areas and labels were already the single source of truth for the automation. Once the dashboard reads them too, adding a sensor is one step in Home Assistant and nothing else.

Next up: more window sensors, which now means setting each one's area and nothing else.
