## 2026.09.10.0
* The tracker state now reflects the zone the bus is in. Because the add-on writes the entity directly through the states API, Home Assistant does not resolve zones for it, so the state was stuck at `not_home`/`Away`. The add-on now reads your zones and sets the state to `home`, the matching zone's name, or `not_home` (smallest non-passive zone wins), just like a normal device tracker.

## 2026.08.19.3
* Only track each student's bus during their own trip windows. The schedule is loaded once per day, and GPS is polled only from pickup time minus the buffer to drop-off time plus the buffer (default 30 minutes, configurable), so a bus shared with other routes no longer moves the tracker when your student isn't aboard. Outside the window the bus parks at the school.

## 2026.08.19.2
* Removed in-add-on zone computation; the tracker just publishes GPS with a static state, so the bus icon is no longer overridden by a zone. Home Assistant's `zone` triggers work off the coordinates for enter/leave alert automations (see DOCS).

## 2026.08.19.1
* Write the device tracker directly via Home Assistant's states API (with a bus icon, friendly name, and automatic home/zone/not_home state) instead of a webhook + template. No YAML or webhook setup needed. Not deprecated, unlike device_tracker.see.

## 2026.08.19.0
* Post the location webhook directly to Home Assistant Core so the template device tracker webhook can stay `local_only: true` (more secure) even when run as an add-on.

## 2026.08.18.2
* Fix: default latitude/longitude are now truly optional (removed from the options defaults so Home Assistant no longer requires them). Leave them blank to auto-park each bus at the student's school.

## 2026.08.18.1
* Replace the deprecated `device_tracker.see` action (removed in Home Assistant 2027.5) with a webhook that feeds a template device tracker. See DOCS for the one-time per-student setup.

## 2026.08.18.0
* Live bus tracking is working. Polls the Stopfinder /gps endpoint (groupName = clientId_dataSourceId_busNumber) and updates each student's device_tracker with the real-time position, falling back to the school when no bus is running. Adds refresh-token auth and auto-park at the student's school.

## 2026.08.07.0
* Initial scaffold: Stopfinder API auth + student discovery, device tracker sync, park-at-default fallback. Live GPS endpoint pending capture.
