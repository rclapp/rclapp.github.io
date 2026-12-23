---
title: "Whole-house humidity on a budget: three Levoit Studios and Home Assistant"
description: "Three room humidifiers, real room sensors and a weather-aware bedtime schedule keep our bedrooms at 40–45% all winter, without a whole-home system."
image: /assets/img/home-climate-bedroom.png
tags: [home-assistant, humidity, levoit, vesync]
---
{% raw %}

Three room humidifiers and a few Home Assistant automations now keep our bedrooms at 40–45% humidity overnight, all winter. That's the comfortable, no-condensation range, and we got there without a whole-home system.

Our house dries out fast in winter. Last February it bottomed out at 15%. Even in December, with no humidifier, the rooms sat at 38–42% during the day and fell to 36–38% overnight, which is exactly when we're in them. The obvious fix is a whole-home humidifier on the furnace. That means an install, a water line, a drain, a pad to replace, and one setpoint for every room whether anyone is in it or not.

I went the other way. One small humidifier in each bedroom, each one controlled by a real room sensor, on a schedule that only works hard before bedtime. The targets also move with the weather outside. This post walks through how it's built and what the data showed.

## Why the Levoit Superior Studio 450S

I chose the Levoit Superior Studio Smart 450S for two reasons. It costs a fraction of a whole-home install, and it's easy to clean. With a humidifier in a kid's room, cleaning is the part that decides whether you keep using it.

- **Cost:** you can buy one per bedroom and still come in well under a furnace-mounted unit plus the install.
- **Cleaning:** it's genuinely easy to clean, so the regular clean actually happens.
- **Per-room control:** each room gets its own target and schedule, and an empty room isn't humidified.
- **Smart:** it's on Wi-Fi and reports its own humidity, mode, mist level and a low-water flag.

The catch was Home Assistant. The core VeSync integration didn't support the Studio yet. Support existed in an open pull request to the `pyvesync` library ([webdjoe/pyvesync#554](https://github.com/webdjoe/pyvesync/pull/554)) that hadn't been merged. So I made a temporary custom copy of HA's `vesync` integration, pinned to that PR, and installed it through `custom_components` ([rclapp/vesync-custom](https://github.com/rclapp/vesync-custom)). Core files stayed untouched, and so did core's polling interval, because the VeSync cloud rate-limits and aggressive polling has dropped connections before. When upstream ships Studio support, the custom copy gets deleted.

## Trusting the right humidity reading

The humidifier's own humidity number isn't the room's humidity. The Studio's sensor sits in its own mist plume, so it reads high. In auto mode with a 60% ceiling it would decide the room was humid and throttle itself while the bed across the room was still dry.

So every room is controlled by a sensor away from the humidifier, and the Studio's reading is kept only as a reference:

| Room | Controlling sensor | Also shown |
| --- | --- | --- |
| Main bedroom | Sonoff SNZB-02D by the bed (the Ecobee until Dec 23, see the update below) | Ecobee upstairs RH, Studio in-plume RH, nightstand Echo temperature |
| Kid's room 1 | Sonoff SNZB-02D (Zigbee) | Studio in-plume RH, Ecobee room sensor |
| Kid's room 2 | Sonoff SNZB-02D (Zigbee) | Studio in-plume RH, sensor battery |

Each room also gets a dew-point sensor, a template using the Magnus formula (a = 17.62, b = 243.12) on that room's temperature and humidity. Relative humidity swings with temperature, but dew point tracks the actual moisture in the air. It's also the number that tells you whether you're heading for condensation on cold windows.

The dashboard plots the room sensor and the Studio's in-plume reading together. The gap between them is a quick check that the controller is reading the right thing.

## One hygrostat per room

Each room runs a Generic Hygrostat, HA's built-in humidistat helper. It reads the room sensor and switches the Studio on or off through a power switch entity.

- **Tolerance:** ±1%, so it switches on at target − 1 and off at target + 1.
- **Minimum cycle:** 10 minutes, so it doesn't chatter on and off around the setpoint.
- **Studio settings:** child lock on, and the unit's own auto mode left with a 60% ceiling as a backstop if HA ever loses control.

The hygrostat decides *when* to humidify. Its target is never set by hand; an automation owns it, which is the next part.

One gotcha worth knowing: turning a Generic Hygrostat off also turns its switch off, so the humidifier stops too. And a newly created hygrostat starts off with a target of 0, so set the target before relying on it.

## Targets that follow the weather, plus a daytime floor

The bedtime target drops as it gets colder outside: 45% at 35 °F and above, down 1 point for every 2 °F colder, to a minimum of 30% at 5 °F and below. Cold windows are where indoor moisture condenses, and the colder it is outside the lower the humidity a window can take before it fogs or frosts.

```
target = clamp(30 + (outside_°F − 5) × 0.5, 30, 45)
```

| Outside | Bedtime target | Daytime floor |
| --- | --- | --- |
| 35 °F and up | 45% | 40% |
| 25 °F | 40% | 35% |
| 15 °F | 35% | 30% |
| 5 °F and below | 30% | 25% |

The daytime floor sits 5 points below the bedtime target and never goes under 25%. It stops the rooms drying out completely during the day, so the evening ramp starts from close to the target instead of far below it.

Both numbers are template sensors in HA, `sensor.humidity_bedtime_target` and `sensor.humidity_daytime_floor`, fed by the outdoor temperature from the weather entity. Having them as sensors keeps one source of truth. The schedule reads them, and the dashboard charts them, so the band on screen is exactly what the automation enforces.

```yaml
# Bedtime target
{{ [30, [45, (30 + (state_attr('weather.home', 'temperature') - 5) * 0.5) | round(0)] | min] | max }}

# Daytime floor
{{ [25, states('sensor.humidity_bedtime_target') | int(45) - 5] | max }}
```

## A bedtime schedule, sized from real ramp-up data

The rooms only need to be at target while we sleep, so the hygrostats chase the bedtime target from 3 pm to 7 am and hold the daytime floor the rest of the day. That saves water and refills compared with keeping empty rooms humid all day.

The 3 pm start came from the history, not a guess:

- **Main bedroom, 38% → 45% (Ecobee readings):** about 2.5–3 hours with the Studio running continuously.
- **Kid's room, daytime, 41% → 45%:** about 5 hours, most likely with the door open. The same climb at night, door shut, was much faster.

Starting at 3 pm leaves enough margin for the slow case to land by bedtime. Each room has its own `ramp_start` in the automation, so a room can start later once there's more data. After a week the main bedroom moved to 6 pm to save water.

The automation runs every 15 minutes and at HA startup. For each room it works out whether it's inside the bedtime window, sets the hygrostat to the bedtime target or the daytime floor, and turns the hygrostat back on if it's off. A manual change is undone within 15 minutes; to pause the whole thing, turn the automation off.

```yaml
alias: Bedtime humidity schedule
mode: single
triggers:
  - trigger: time_pattern
    minutes: /15
  - trigger: homeassistant
    event: start
variables:
  end_time: "07:00"
  rooms:
    - hygrostat: humidifier.bedroom_humidity
      ramp_start: "18:00"
    - hygrostat: humidifier.kid1_room_humidity
      ramp_start: "15:00"
    - hygrostat: humidifier.kid2_room_humidity
      ramp_start: "15:00"
actions:
  - variables:
      now_hm: "{{ now().strftime('%H:%M') }}"
      night_target: "{{ states('sensor.humidity_bedtime_target') | int(45) }}"
      day_target: "{{ states('sensor.humidity_daytime_floor') | int(40) }}"
  - repeat:
      for_each: "{{ rooms }}"
      sequence:
        - variables:
            in_window: "{{ now_hm >= repeat.item.ramp_start or now_hm < end_time }}"
            want: "{{ (night_target if in_window else day_target) | int }}"
        - if:
            - condition: template
              value_template: "{{ state_attr(repeat.item.hygrostat, 'humidity') | int(0) != want | int }}"
          then:
            - action: humidifier.set_humidity
              target:
                entity_id: "{{ repeat.item.hygrostat }}"
              data:
                humidity: "{{ want | int }}"
        - if:
            - condition: template
              value_template: "{{ not is_state(repeat.item.hygrostat, 'on') }}"
          then:
            - action: humidifier.turn_on
              target:
                entity_id: "{{ repeat.item.hygrostat }}"
```

## Knowing when it's working, and when it's out of water

**Runtime tracking.** Each Studio has two `history_stats` sensors: hours on today, and a rolling 24-hour duty cycle. These showed the real story quickly. On one day the main bedroom Studio ran 83% of the time and a kid's room only 21%. Rooms on the same target can need very different amounts of water.

**Water-empty alert.** A humidifier that runs dry overnight is worse than none, because you assume it's working. The history showed exactly that: two Studios ran their tanks dry around 8 pm one night and sat idle until they were refilled the next day. So now each Studio's low-water sensor triggers an alert after 2 minutes on:

- a phone notification, any time;
- an announcement on the kitchen Echo, but only between 7 am and 9 pm.

```yaml
alias: Humidifier needs water
triggers:
  - trigger: state
    entity_id:
      - binary_sensor.bedroom_humidifier_low_water
      - binary_sensor.kid1_humidifier_low_water
      - binary_sensor.kid2_humidifier_low_water
    to: "on"
    for: "00:02:00"
actions:
  - variables:
      msg: "{{ device_attr(device_id(trigger.entity_id), 'name') }} is out of water."
  - action: notify.mobile_app_phone
    data:
      message: "{{ msg }}"
  - if:
      - condition: time
        after: "07:00:00"
        before: "21:00:00"
    then:
      - action: notify.alexa_media
        data:
          target: media_player.kitchen_dot
          message: "{{ msg }}"
          data:
            type: announce
```

## The Home Climate dashboard

The dashboard answers one question per room at a glance: is the humidity inside the band? It's built only from HA's stock cards, no custom frontend add-ons.

- **Top row:** outside weather, both thermostats, and a humidity gauge per room. The gauges are coloured red below 30%, amber 30–38%, green 38–52%, amber 52–60% and red above 60%.
- **One section per room:** a 24-hour chart of the room's humidity with the bedtime target and the daytime floor drawn as lines. If the room line sits between them, the system is doing its job. Under the chart: the hygrostat (action · target · current), the Studio, low-water status, duty cycle, hours on today and dew point.
- **Last 24 hours:** all room temperatures, all humidity, dew point, and an on/off timeline of every hygrostat and Studio.
- **Trends tab:** 7 days of hourly averages for temperature, humidity and duty cycle, plus 30 days of the main bedroom's daily min, mean and max.

{% endraw %}
![Main bedroom section of the dashboard: 24-hour humidity with the bedtime target and daytime floor lines, the hygrostat, the Studio, duty cycle and dew point]({{ "/assets/img/home-climate-bedroom.png" | relative_url }})
*The main bedroom on a mild, rainy night, back when it was controlled by the Ecobee. The room sat at 50%, above the 45% target, so the hygrostat stayed idle and the Studio stayed off.*

{% raw %}
A dip below the floor in the daytime is almost always an empty tank or a door left open, and it shows up as a line falling out of the band.

## Update, Dec 23: the bedroom was chasing the wrong number

After a week, the main bedroom was the problem room. Its Studio ran 12–13 hours a day, went through a full tank a day, and often still stopped short of 45%. Moving its start from 3 pm to 6 pm didn't help. It just ran nonstop from 6 pm to 7 am instead, 13 hours, and topped out at 44%.

Then I added four more SNZB-02Ds: one by the bed, and three downstairs in the dining room, playroom and front entry. Side by side, both Ecobees read about 5 points lower than the Sonoffs:

| Floor | Ecobee | Sonoff |
| --- | --- | --- |
| Main bedroom | 40% | 44.9% |
| Main floor | 36% | 40.7–41.3% (three sensors) |

The Sonoffs agree with each other within a point. So the kids' rooms were held to 45% on the Sonoff scale, while the bedroom was held to 45% on the Ecobee scale, roughly 50% by the Sonoff. One Studio can't do that in our room, so it never shut off.

The bedroom hygrostat now reads its own Sonoff, like the kids' rooms. I don't know yet which brand is closer to the truth; a salt test would tell. For control it doesn't matter, as long as every room uses the same kind of sensor.

Downstairs now has a "main floor humidity" sensor: the mean of the dining room and playroom Sonoffs, from HA's Min/Max helper. It's ready for a bigger humidifier. The Ecobee stays on the dashboard as a reference line, out of the average, and the front entry is shown but not averaged, because the two-story foyer and the front door make it swing.

## Results and lessons

The bedrooms now climb from the daytime floor to the bedtime target before we go to bed and hold it overnight, instead of sliding to 36–38%. On a mild, rainy night (62 °F outside) every room sat at 47–52% on its own, and all three hygrostats correctly stayed idle.

What I'd tell anyone copying this:

1. **Never control on the humidifier's own sensor.** A cheap Zigbee sensor across the room is the best money in the whole build.
2. **Use the same sensor model in every room.** Our Ecobees and Sonoffs disagree by about 5 points, enough to make one room run nonstop while the others cycled normally.
3. **Put targets in sensors, not inside automations.** One source of truth means the chart, the schedule and the hygrostats can't disagree.
4. **Measure the ramp before you pick a schedule.** Ours varied from under 3 hours to 5 depending on the room and the door.
5. **Alert on empty tanks.** Most "it isn't working" moments were really "it ran out of water".
6. **Don't poll the cloud harder.** Leave the integration's polling interval alone; the VeSync cloud punishes it.

Next up: a bigger humidifier for the main floor, controlled on the new average, tuning each room's ramp start now that every room reads the same kind of sensor, and deciding between the Studio's auto mode and a fixed mist level in fan mode, which is quieter to reason about but loses the unit's own 60% backstop. And once Studio support lands upstream in `pyvesync` and HA core, the custom integration goes away.

{% endraw %}
