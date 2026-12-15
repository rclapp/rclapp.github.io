---
title: "Open a window, pause the right floor: HVAC automation with floors, areas and labels"
description: "Two thermostats, a growing pile of window sensors and one Home Assistant automation that never needs editing when a new sensor goes in, because the sensors are found by room, floor and label instead of by name."
tags: [home-assistant, hvac, ecobee, zigbee, floors, areas, labels]
---
{% raw %}

Open a window on our main floor for more than a minute and the main floor's heat or AC turns off. Close it and the system goes back to what it was doing. Open one upstairs and only the upstairs unit stops. And when I add a window sensor, which I'm doing a few at a time, I don't touch the automation at all.

It didn't start that way. The first version was one automation with three sensors typed into it: the patio door, the living room window and the dining room window. It only knew about the main floor thermostat, so upstairs had nothing. Every new sensor meant opening the YAML, adding an entity ID to the trigger, and adding it again to the "are they all closed?" check. With sensors arriving in batches, that list was going to get forgotten.

So I rebuilt it around something Home Assistant already has: **floors, areas and labels**. The automation no longer lists sensors. It asks "which windows are in rooms on the upstairs floor?", and the answer updates itself when a sensor is put in a room. This post covers how it's built, the gotchas I hit, and the YAML.

## The house, as Home Assistant sees it

We have two Ecobee thermostats, one per floor, and they're the only things that actually heat and cool. So the model has to answer one question for every sensor: *which thermostat does this one belong to?*

Home Assistant has three layers for that, and since 2024 the top one is built in:

- **Floors** group rooms. Ours are *Main Floor* and *Upstairs*.
- **Areas** are rooms, and each one is assigned to a floor.
- **Devices and entities** are assigned to an area. An entity inherits its device's area unless you give the entity its own.

| Floor | Rooms | Thermostat |
| --- | --- | --- |
| Main Floor | Living room, dining room, kitchen, entry, playroom, downstairs hall | `climate.main_floor` |
| Upstairs | Main bedroom, both kids' rooms, bathroom, both offices | `climate.upstairs` |
| *(no floor)* | Basement, garage, attic, outdoor areas | none |

Leaving the basement, garage and outside areas **without a floor** is deliberate. Anything in those rooms simply never counts, which is exactly right for a freezer door or a detached garage.

## What makes a sensor count

A sensor pauses its floor's HVAC when it's on that floor and it's either a window or a door I've opted in. Three settings decide it, and all of them are in the normal UI:

| Setting | Where | What it does |
| --- | --- | --- |
| **Area** | Device page | Puts the sensor on a floor, so it pauses that floor's thermostat. |
| **Show as: Window** | Entity settings ⚙️ | Windows are included automatically. |
| **Label: HVAC Pause** | Entity settings ⚙️ | Opts a door in. Doors are *not* included by default. |
| **Label: HVAC Ignore** | Entity settings ⚙️ | Opts anything out, even a window. |

Windows are opt-out and doors are opt-in. Almost every window should pause the HVAC. Doors are a mix: the patio door and the door to the garage should, the freezer and the oven absolutely should not. A door gets in only if I put the label on it.

Today that comes to:

- **Main Floor:** living room, dining room and both kitchen windows, plus the patio door, front door and the door to the garage (all three labelled HVAC Pause).
- **Upstairs:** both office windows and both windows in one of the kids' rooms.

## Gotchas I hit while setting it up

**Zigbee contact sensors arrive as "Opening", not "Window".** Every one of my sensors, ZHA and HomeKit alike, showed up with device class `opening`. So did the freezer door, the oven door and the door to the garage. You can't tell a window from a freezer by type until you change it. "Show as: Window" in the entity settings is the step that's easiest to miss, and when it's missed the sensor silently does nothing.

**The patio door's sensor lives on the lock, and the lock was in an outdoor area.** The door sensor comes from the smart lock's integration, and the lock device sat in "Patio", which has no floor. Moving the whole device would have moved the lock too. Instead I set the area on the *sensor entity only*, to the kitchen it opens from. The entity's own area wins over the device's.

**Two new sensors, one name.** I paired two window sensors for one kid's room back to back, and both came up as "Window Left". HA quietly gave the second one `_2` on every entity ID: contact, battery, tamper, firmware. Name each device as soon as it pairs (room + window + left/right) and let HA rename the entity IDs when it offers.

**A floor that holds a room called "Downstairs" is fine.** Area names and floor names are separate. Our "Downstairs" hall is an area on the Main Floor, and nothing gets confused because the templates use IDs (`main_floor`), not names.

## One "openings" sensor per floor

The building block is a template binary sensor for each floor: **on** if anything that counts on that floor is open. I made them as UI helpers (Settings → Devices & services → Helpers → Create helper → Template → Binary sensor) with device class *Window*, so they also look right on a dashboard.

Main Floor Openings, state template:

```jinja
{% set floor = 'main_floor' %}
{% set ents = floor_areas(floor) | map('area_entities') | sum(start=[]) %}
{% set windows = ents | select('match', 'binary_sensor\.') | expand
   | selectattr('attributes.device_class', 'defined')
   | selectattr('attributes.device_class', 'eq', 'window')
   | map(attribute='entity_id') | list %}
{% set doors = label_entities('hvac_pause') | select('in', ents) | list %}
{{ (windows + doors) | reject('in', label_entities('hvac_ignore'))
   | select('is_state', 'on') | list | count > 0 }}
```

Upstairs Openings is the same template with `{% set floor = 'upstairs' %}`.

Reading it top to bottom:

1. `floor_areas()` gives the rooms on the floor, and `area_entities()` gives every entity in each room, including entities that inherit the area from their device.
2. Keep the binary sensors whose device class is `window`. The `defined` check matters: plenty of binary sensors have no device class at all, and without it the template throws an error instead of skipping them.
3. Add any entity with the **HVAC Pause** label that's also on this floor. A labelled door in the garage still won't count.
4. Remove anything labelled **HVAC Ignore**, then ask whether any of what's left is `on`.

Template entities re-evaluate when a state they read changes, so a sensor added to a room is picked up without restarting anything.

## One automation for both floors

With a sensor per floor, the automation gets short. There's one automation with one trigger per floor, and each trigger carries its own variables, so the same actions work on whichever floor fired.

```yaml
alias: HVAC - pause per floor when windows/doors open
description: >
  Turns a floor's HVAC off when any window (or door labeled HVAC Pause) on that
  floor is open for 1 minute, then restores the previous mode once everything on
  that floor is closed. Sensors are picked up from Floors/Areas automatically.
mode: parallel
triggers:
  - trigger: state
    entity_id: binary_sensor.main_floor_openings
    to: "on"
    for: "00:01:00"
    variables:
      thermostat: climate.main_floor
      openings: binary_sensor.main_floor_openings
  - trigger: state
    entity_id: binary_sensor.upstairs_openings
    to: "on"
    for: "00:01:00"
    variables:
      thermostat: climate.upstairs
      openings: binary_sensor.upstairs_openings
conditions:
  - condition: template
    value_template: "{{ states(thermostat) not in ['off', 'unavailable', 'unknown'] }}"
actions:
  - variables:
      resume_mode: "{{ states(thermostat) }}"
  - action: climate.set_hvac_mode
    target:
      entity_id: "{{ thermostat }}"
    data:
      hvac_mode: "off"
  - wait_template: "{{ is_state(openings, 'off') }}"
  - condition: template
    alias: Only resume if nobody changed the thermostat while it was paused
    value_template: "{{ is_state(thermostat, 'off') }}"
  - action: climate.set_hvac_mode
    target:
      entity_id: "{{ thermostat }}"
    data:
      hvac_mode: "{{ resume_mode }}"
```

The details that matter:

- **One minute before pausing.** Walking out to the patio and back shouldn't cycle the furnace.
- **It remembers the mode.** Ours run `heat_cool` most of the year, but it restores whatever was set (heat, cool or auto), so the same automation works in every season.
- **It waits for the whole floor.** The wait is on the floor's openings sensor, not the sensor that fired. If someone opens a second window while the first is still open, nothing resumes until both are closed.
- **A manual change wins.** If someone turns the thermostat back on by hand while a window is open, the automation doesn't override it when the window closes.
- **`mode: parallel`.** Both floors can be paused at the same time without one run cancelling the other.

## The nightly security check learns about floors too

We already had a nightly automation that runs after the doors lock and reports anything open, unlocked or offline. Once the windows were correctly typed as *Window* it started seeing them, and that raised a new question. Upstairs windows are *allowed* to be open at night. A main-floor window open at 10 pm is worth a heads-up, but not a "the house is not secure" announcement on every Echo.

So the check uses the same floor lookup, with two levels of alert:

- **A door, a lock or an offline device:** the full alert, as before. Phones, Echos, a notification in HA, and the kitchen lights flash.
- **Only main-floor windows open:** a quiet "Heads up: these windows are open: …" on our phones, with no announcement and no flashing lights.
- **Upstairs windows:** ignored completely, open or offline.

The window list is the same pattern as the openings sensors:

```yaml
windows: >
  {{ floor_areas('main_floor') | map('area_entities') | sum(start=[])
     | select('match', 'binary_sensor\.') | expand
     | selectattr('attributes.device_class', 'defined')
     | selectattr('attributes.device_class', 'eq', 'window')
     | selectattr('state', 'eq', 'on')
     | map(attribute='name') | list }}
```

Here's the whole automation, with the locks and notify targets swapped for generic ones:

```yaml
alias: Nightly security check — doors, windows, locks
description: >-
  Full alert for open doors, locks not locked, bolt-out-on-open-door and devices
  not reporting. Main-floor windows get a gentle heads-up only; upstairs windows
  are ignored entirely (open or offline).
triggers:
  - trigger: time
    at: "22:02:00"
  - trigger: time
    at: "23:32:00"
actions:
  - variables:
      pairs:
        lock.patio_door: binary_sensor.patio_door
        lock.back_door: binary_sensor.back_door
        lock.front_door: binary_sensor.front_door
      doors: >
        {{ states.binary_sensor
           | selectattr('attributes.device_class', 'defined')
           | selectattr('attributes.device_class', 'in', ['door', 'garage_door'])
           | selectattr('state', 'eq', 'on')
           | map(attribute='name') | list }}
      windows: >
        {{ floor_areas('main_floor') | map('area_entities') | sum(start=[])
           | select('match', 'binary_sensor\.') | expand
           | selectattr('attributes.device_class', 'defined')
           | selectattr('attributes.device_class', 'eq', 'window')
           | selectattr('state', 'eq', 'on')
           | map(attribute='name') | list }}
      unlocked: >
        {{ states.lock
           | rejectattr('state', 'in', ['locked', 'unavailable', 'unknown'])
           | map(attribute='name') | list }}
      bolt_open: >
        {% set ns = namespace(l=[]) %}{% for l, s in pairs.items() %}{% if is_state(l,
        'locked') and is_state(s, 'on') %}{% set ns.l = ns.l +
        [state_attr(l, 'friendly_name')] %}{% endif %}{% endfor %}{{ ns.l }}
      offline: >
        {% set main_windows = floor_areas('main_floor') | map('area_entities') | sum(start=[])
           | select('match', 'binary_sensor\.') | list %}
        {{ (states.lock | list
            + states.binary_sensor
              | selectattr('attributes.device_class', 'defined')
              | selectattr('attributes.device_class', 'in', ['door', 'garage_door'])
              | list
            + states.binary_sensor
              | selectattr('entity_id', 'in', main_windows)
              | selectattr('attributes.device_class', 'defined')
              | selectattr('attributes.device_class', 'eq', 'window')
              | list)
           | selectattr('state', 'in', ['unavailable', 'unknown'])
           | map(attribute='name') | list }}
      problems: "{{ doors + unlocked + offline + bolt_open }}"
  - condition: template
    value_template: "{{ problems | count > 0 or windows | count > 0 }}"
  - variables:
      window_note: >-
        {% if windows %}Heads up: these windows are open: {{ windows | join(', ') }}.{% endif %}
      spoken: >-
        {% set parts = [] %}
        {% if doors %}{% set parts = parts + ['open doors: ' ~ doors | join(', ')] %}{% endif %}
        {% if unlocked %}{% set parts = parts + ['not locked: ' ~ unlocked | join(', ')] %}{% endif %}
        {% if bolt_open %}{% set parts = parts + ['bolt out but door open: ' ~ bolt_open | join(', ')] %}{% endif %}
        {% if offline %}{% set parts = parts + ['not reporting: ' ~ offline | join(', ')] %}{% endif %}
        The house is not secure. {{ parts | join('. ') }}. {{ window_note }}
  - choose:
      - conditions:
          - condition: template
            value_template: "{{ problems | count > 0 }}"
        sequence:
          - action: notify.mobile_app_phone
            data:
              message: "{{ spoken }}"
          - action: notify.alexa_media_kitchen_dot
            data:
              message: "{{ spoken }}"
    default:
      - action: notify.mobile_app_phone
        data:
          title: Windows open
          message: "{{ window_note }}"
mode: single
```

## Adding a sensor now

This was the whole point. For every new window sensor:

1. **Pair it.**
2. **Name it** as room + window + left/right, and accept HA's offer to rename the entity IDs.
3. **Set its room** on the device page.
4. **Set "Show as: Window"** in the entity's ⚙️ settings.

That's it. To check it worked, open the window and watch that floor's openings sensor turn on. If it doesn't, step 3 or step 4 was missed.

When I'm adding several at once I run this in Developer Tools → Template. It lists exactly what each floor is watching:

```jinja
{% for floor in ['main_floor', 'upstairs'] %}
{% set ents = floor_areas(floor) | map('area_entities') | sum(start=[]) %}
{% set win = ents | select('match', 'binary_sensor\.') | expand
   | selectattr('attributes.device_class', 'defined')
   | selectattr('attributes.device_class', 'eq', 'window')
   | map(attribute='name') | list %}
{% set doors = label_entities('hvac_pause') | select('in', ents)
   | map('state_attr', 'friendly_name') | list %}
{{ floor }}: {{ win + doors }}
{% endfor %}
```

A new window that's missing from that list is nearly always still typed "Opening".

## Two editor surprises

**A template shortcut the visual editor can't show.** HA accepts `- condition: "{{ ... }}"` as a shortcut for a template condition, and it runs fine. The visual editor, though, can't display it and flags the step as an error. Writing it out in full (`condition: template` plus `value_template:`) makes the editor happy.

**The red X on a condition isn't an error.** After a run, the editor marks each condition with the result of its last check. An orange X means it came out *false*. On the security check that's the good outcome: nothing was open, so it stopped there. It looks just like an error badge, and I spent longer than I'd like to admit on it.

## Results and lessons

Four new window sensors went in after the rebuild. All four were picked up by the right floor as soon as they had a room and the window type. Neither automation was edited. The upstairs thermostat finally has window logic, and the nightly check knows the difference between "a kid's window is cracked" and "the back door is open".

What I'd tell anyone copying this:

1. **Don't list sensors in automations.** Put the knowledge in floors, areas and labels, which you're maintaining anyway, and let templates read it.
2. **Check the device class on every contact sensor.** "Opening" is the default for a lot of hardware, and a window typed as an opening is invisible.
3. **Make windows opt-out and doors opt-in.** Labels handle the exceptions without special cases in YAML.
4. **Leave non-HVAC spaces off every floor.** The garage, basement and outside then can't trigger anything by accident.
5. **Give the floor a sensor, not just the automation.** A per-floor "openings" sensor is easier to test, chart and reuse than a template buried in a trigger.

Next up: the wait for windows to close doesn't survive a Home Assistant restart. If HA restarts while a window is open, the HVAC stays off until someone notices. Saving the mode to a text helper instead of a variable would fix that. And there are more sensors to install.

{% endraw %}
