# Stopfinder Scraper Documentation

## Account Setup
You must provide your Stopfinder email and password so the scraper can log into your account and get data. This is no different than logging into the Stopfinder app itself, and your credentials will not leave HomeAssistant.

You must also provide your school district's **Transfinder Base URL** (for example `https://www.mytransfinder.com`). This is the same server the Stopfinder app connects to. The add-on uses it to discover the Stopfinder API endpoint for your district. If you are unsure of your district URL, ask your school's transportation department, or capture it from the app.

## Device Setup
The add-on will find the students set up within your Stopfinder account. For each student, a device tracker will be added to HomeAssistant with the student's first name followed by '_bus'.

You can still use [known_devices](https://www.home-assistant.io/integrations/device_tracker/#known_devicesyaml) to extend these entities with things like a friendly name and an icon for use when adding the devices to a map on your dashboard.

If you also want schedule information (next pickup/drop-off times, bus number, etc.), the [ha_stopfinder](https://github.com/dakahler/ha_stopfinder) HACS integration exposes those as sensors and can be run alongside this add-on.

## Parking the Bus
Stopfinder only reports a live bus location while a route is running, otherwise there is no location to report. For these situations, HomeAssistant doesn't really have a way to "disappear" a device_tracker, so we must "park the bus" somewhere.

By default the add-on automatically parks each student's bus at **their own school**, using the school coordinates Stopfinder already returns for that student — so you don't need to configure anything. If you'd rather park everything at one fixed spot, set a default latitude and longitude in the configuration (you can find coordinates with [latlong.net](https://www.latlong.net/)).

## Scheduling
Because we poll Stopfinder to get location changes, task scheduling has been implemented to keep this process as efficient as possible. This add-on runs every 10 seconds based on a cron schedule that you can provide if you wish. By default, the schedule is set to a normal school year for most kids in the US. If you need to run checks on a different schedule, you can formulate a crontab string at [crontab.guru](https://crontab.guru/). Keep in mind that you will only be providing the final four entries of a crontab, as the seconds and minutes are baked in.

## Live Location
While a bus is on a route, the add-on pulls its real-time position from Stopfinder and updates the student's device tracker every few seconds. When no bus is running, the tracker is parked at the school (see "Parking the Bus" above).
