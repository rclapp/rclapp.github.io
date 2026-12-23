---
title: "Humidifying the bedrooms with three Levoit Studios and Home Assistant"
description: "A Levoit Superior Studio in each bedroom, a Zigbee humidity sensor in each room, and a schedule that follows the outside temperature."
image: /assets/img/home-climate-bedroom.png
tags: [home-assistant, humidity, levoit, vesync]
---
{% raw %}

Our house gets dry in the winter. Last February it got down to 15%. This December, before any of this, the bedrooms were at 38–42% during the day and 36–38% overnight.

The usual answer is a whole-home humidifier on the furnace. That's an install, a water line, a drain, and one setting for the whole house. I put a humidifier in each bedroom instead and let Home Assistant run them. Each room has its own sensor, the humidifiers mostly run in the evening and overnight, and the target drops when it's cold outside.

## The humidifier

I used the Levoit Superior Studio Smart 450S. Three of them cost a lot less than a whole-home unit plus the install, and they're easy to clean, which matters when one is in a kid's room. They're on Wi-Fi and report humidity, mode, mist level and when the tank is low.

Home Assistant's VeSync integration didn't support the Studio yet. Support is in an open pull request to the `pyvesync` library ([webdjoe/pyvesync#554](https://github.com/webdjoe/pyvesync/pull/554)), so I made a copy of the `vesync` integration that uses that pull request and installed it as a custom component ([rclapp/vesync-custom](https://github.com/rclapp/vesync-custom)). I left the polling interval alone. The VeSync cloud rate-limits, and polling it harder has dropped connections for me before. Once Studio support is in Home Assistant itself, I'll remove the custom copy.

## Room sensors

The Studio has its own humidity sensor, but it sits in the mist, so it reads high. In auto mode the Studio would see a high number and turn itself down while the rest of the room was still dry.

So each room is controlled by a separate sensor, and the Studio's reading is only shown for reference:

| Room | Controlling sensor | Also shown |
| --- | --- | --- |
| Main bedroom | Sonoff SNZB-02D by the bed (the Ecobee until Dec 23) | Ecobee, Studio's own reading, nightstand Echo temperature |
| Kid's room 1 | Sonoff SNZB-02D | Studio's own reading, Ecobee room sensor |
| Kid's room 2 | Sonoff SNZB-02D | Studio's own reading, sensor battery |

Each room also has a dew point sensor. It's a template that uses the Magnus formula (a = 17.62, b = 243.12) with the room's temperature and humidity. Relative humidity changes with temperature; dew point doesn't, so it's a better measure of how much moisture is actually in the air, and of how close the windows are to fogging.

## One hygrostat per room

Each room has a Generic Hygrostat, the humidistat helper built into Home Assistant. It reads the room sensor and turns the Studio on and off.

- **Tolerance:** 1% each way. It turns on at the target minus 1 and off at the target plus 1.
- **Minimum cycle:** 10 minutes, so it doesn't flip on and off.
- **On the Studio:** child lock on, and its own auto mode set to 60% as a backstop in case Home Assistant goes down.

I never set the hygrostat targets by hand. An automation sets them, below.

Two things I found out along the way: turning a Generic Hygrostat off also turns off its humidifier, and a new hygrostat starts with a target of 0.

## Targets and the daytime floor

The bedtime target goes down when it's cold outside: 45% at 35 °F and warmer, 1% lower for every 2 °F below that, and never under 30%. Cold windows are where the moisture condenses, so the colder it is, the less humidity the windows can take.

```
target = clamp(30 + (outside_°F − 5) × 0.5, 30, 45)
```

| Outside | Bedtime target | Daytime floor |
| --- | --- | --- |
| 35 °F and up | 45% | 40% |
| 25 °F | 40% | 35% |
| 15 °F | 35% | 30% |
| 5 °F and below | 30% | 25% |

During the day the rooms are held at a floor 5 points below the bedtime target, never under 25%. That keeps them from drying out completely, so there's less to make up in the evening.

Both numbers are template sensors, `sensor.humidity_bedtime_target` and `sensor.humidity_daytime_floor`, based on the outside temperature from the weather entity. The schedule and the dashboard both read these sensors, so what's on the charts is what the automation uses.

```yaml
# Bedtime target
{{ [30, [45, (30 + (state_attr('weather.home', 'temperature') - 5) * 0.5) | round(0)] | min] | max }}

# Daytime floor
{{ [25, states('sensor.humidity_bedtime_target') | int(45) - 5] | max }}
```

## The schedule

The rooms only need to be at target at night, so from 3 pm to 7 am the hygrostats use the bedtime target, and the rest of the day they use the floor. That uses less water than keeping empty rooms humid all day.

I picked 3 pm from the history:

- **Main bedroom, 38% to 45% (Ecobee readings):** about 2.5–3 hours with the Studio running the whole time.
- **Kid's room, during the day, 41% to 45%:** about 5 hours, probably with the door open. At night with the door shut it was much faster.

Each room has its own start time. After a week I moved the main bedroom to 6 pm to save water.

The automation runs every 15 minutes and when Home Assistant starts. For each room it checks the time, sets the hygrostat to the bedtime target or the floor, and turns the hygrostat back on if it's off. If you change a target by hand it gets changed back within 15 minutes. To stop it, turn the automation off.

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

## Run time and empty tanks

Each Studio has two `history_stats` sensors: hours on today, and the percentage of the last 24 hours it was on. On one day the main bedroom Studio was on 83% of the time and one of the kids' rooms 21%, with the same target.

The tanks run out. One night two of the Studios ran dry around 8 pm and stayed off until they were refilled the next day. Now when a Studio's low-water sensor has been on for 2 minutes, I get:

- a notification on my phone, any time;
- an announcement on the kitchen Echo, only between 7 am and 9 pm.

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

## The dashboard

The dashboard uses only the cards that come with Home Assistant.

- **Top:** outside weather, both thermostats, and a humidity gauge for each room. The gauges are red under 30%, amber 30–38%, green 38–52%, amber 52–60% and red over 60%.
- **A section for each room:** a 24-hour chart of the room's humidity with the bedtime target and daytime floor as lines, then the hygrostat, the Studio, low water, run time and dew point.
- **Last 24 hours:** temperature, humidity and dew point for every room, and when each hygrostat and Studio was on.
- **Trends:** 7 days of hourly averages, and 30 days of the main bedroom's daily low, average and high.

{% endraw %}
![Main bedroom section of the dashboard: 24-hour humidity with the bedtime target and daytime floor lines, the hygrostat, the Studio, duty cycle and dew point]({{ "/assets/img/home-climate-bedroom.png" | relative_url }})
*The main bedroom on a mild, rainy night, when it was still controlled by the Ecobee. It was at 50%, over the 45% target, so the Studio stayed off.*

{% raw %}
If a room drops below the floor during the day, it's usually an empty tank or an open door.

## Update, Dec 23: the Ecobee and the Sonoffs don't agree

After a week, the main bedroom Studio was running 12–13 hours a day, going through a tank a day, and often not reaching 45%. Moving its start to 6 pm didn't help. It ran from 6 pm to 7 am without stopping and got to 44%.

Then I added four more SNZB-02Ds: one by our bed, and one each in the dining room, playroom and front entry. Both Ecobees read about 5 points lower than the Sonoffs:

| Floor | Ecobee | Sonoff |
| --- | --- | --- |
| Main bedroom | 40% | 44.9% |
| Main floor | 36% | 40.7–41.3% (three sensors) |

The Sonoffs are within a point of each other. The kids' rooms were already on Sonoffs, so their 45% was a Sonoff 45%. The bedroom's 45% was an Ecobee 45%, which is about 50% on the Sonoffs. One Studio couldn't get our room there, so it never turned off.

The bedroom hygrostat now uses the Sonoff by the bed. I don't know which brand is right; a salt test would tell me. For running the humidifiers it doesn't matter, as long as every room uses the same kind of sensor.

Downstairs now has a "main floor humidity" sensor, the average of the dining room and playroom Sonoffs, made with Home Assistant's Min/Max helper. It's there for when we get a bigger humidifier for the main floor. The Ecobee is still on the dashboard for comparison but isn't in the average. The front entry isn't in it either, because it's open to the second floor and next to the front door.

## Results

The bedrooms now go from the daytime floor up to the bedtime target in the evening and stay there overnight, instead of dropping to 36–38%. On a mild, rainy night (62 °F outside) every room was at 47–52% on its own, and none of the hygrostats turned on.

What I learned:

1. **Don't use the humidifier's own sensor.** Put a separate sensor somewhere else in the room.
2. **Use the same sensor model in every room.** Ours differ by about 5 points between brands, and that was enough to keep one humidifier running all night.
3. **Keep the targets in sensors, not in the automation.** Then the charts, the schedule and the hygrostats all use the same numbers.
4. **Look at how long each room takes before picking a schedule.** Ours took anywhere from under 3 hours to 5.
5. **Set up an alert for empty tanks.**
6. **Leave the VeSync polling interval alone.**

Next: a bigger humidifier for the main floor, using the new average; adjusting the start times now that every room uses the same kind of sensor; and deciding between the Studio's auto mode and fan mode with a fixed mist level. Fan mode is more predictable but loses the Studio's own 60% limit. When Studio support is in Home Assistant itself, the custom integration goes away.

{% endraw %}
