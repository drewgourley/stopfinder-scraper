# Stopfinder Scraper Documentation

## Account Setup
You must provide your Stopfinder email and password so the scraper can log into your account and get data. This is no different than logging into the Stopfinder app itself, and your credentials will not leave HomeAssistant.

You must also provide your school district's **Transfinder Base URL** (for example `https://www.mytransfinder.com`). This is the same server the Stopfinder app connects to. The add-on uses it to discover the Stopfinder API endpoint for your district. If you are unsure of your district URL, ask your school's transportation department, or capture it from the app.

## Device Setup
For each student in your Stopfinder account, the add-on creates and updates a Home Assistant `device_tracker` entity named after the student's first name followed by `_bus` (for example `device_tracker.child_bus`), with a bus icon and a friendly name, and continuously writes the bus's live GPS coordinates. It writes this directly through Home Assistant's API using the add-on's built-in access, so there is **nothing to configure** — no webhook, no template, no YAML.

Add the entity to a Map card to watch the bus live.

## Alerts and Automations
Because the add-on writes live GPS coordinates, Home Assistant's built-in **zone** trigger works directly off the bus's location — it detects when the bus enters or leaves a zone. Create a zone for anywhere you care about (your Home zone, or a custom zone such as the bus stop), then trigger on it:

```yaml
automation:
  - alias: "Child's bus is arriving home"
    triggers:
      - trigger: zone
        entity_id: device_tracker.child_bus
        zone: zone.home
        event: enter
    actions:
      - action: notify.notify
        data:
          message: "Child's bus is arriving home!"
```

Use `event: leave` to fire when the bus departs a zone. Note: the tracker's *state* stays a static value (the map and zone triggers use the GPS coordinates, not the state), so use a `zone` trigger rather than a state trigger like `to: "home"`.

If you previously ran this add-on with the old `device_tracker.see` output or the webhook/template approach, you can remove those `*_bus` entries from `known_devices.yaml` and delete the template `device_tracker` from your `configuration.yaml` — they are no longer needed.

If you also want schedule information (next pickup/drop-off times, bus number, etc.), the [ha_stopfinder](https://github.com/dakahler/ha_stopfinder) HACS integration exposes those as sensors and can be run alongside this add-on.

## Parking the Bus
Stopfinder only reports a live bus location while a route is running, otherwise there is no location to report. For these situations, HomeAssistant doesn't really have a way to "disappear" a device_tracker, so we must "park the bus" somewhere.

By default the add-on automatically parks each student's bus at **their own school**, using the school coordinates Stopfinder already returns for that student — so you don't need to configure anything. If you'd rather park everything at one fixed spot, set a default latitude and longitude in the configuration (you can find coordinates with [latlong.net](https://www.latlong.net/)).

## Scheduling
Because we poll Stopfinder to get location changes, task scheduling has been implemented to keep this process as efficient as possible. This add-on runs every 10 seconds based on a cron schedule that you can provide if you wish. By default, the schedule is set to a normal school year for most kids in the US. If you need to run checks on a different schedule, you can formulate a crontab string at [crontab.guru](https://crontab.guru/). Keep in mind that you will only be providing the final four entries of a crontab, as the seconds and minutes are baked in.

## Ride Windows
The add-on loads each student's schedule once per day and only polls the bus's location during that student's own trip windows — from their pickup time minus the buffer to their drop-off time plus the buffer (30 minutes by default, set by the **Ride Window Buffer** option). This matters when your district reuses a bus number across multiple routes: outside your student's window the bus is parked at the school, so another route running on the same bus won't move your tracker. Widen the buffer if you want to see the bus staging before pickup or after drop-off.

## Live Location
While a bus is on a route, the add-on pulls its real-time position from Stopfinder and updates the student's device tracker every few seconds. When no bus is running, the tracker is parked at the school (see "Parking the Bus" above).
