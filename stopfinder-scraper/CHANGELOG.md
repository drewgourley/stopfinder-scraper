## 2026.08.18.2
* Fix: default latitude/longitude are now truly optional (removed from the options defaults so Home Assistant no longer requires them). Leave them blank to auto-park each bus at the student's school.

## 2026.08.18.1
* Replace the deprecated `device_tracker.see` action (removed in Home Assistant 2027.5) with a webhook that feeds a template device tracker. See DOCS for the one-time per-student setup.

## 2026.08.18.0
* Live bus tracking is working. Polls the Stopfinder /gps endpoint (groupName = clientId_dataSourceId_busNumber) and updates each student's device_tracker with the real-time position, falling back to the school when no bus is running. Adds refresh-token auth and auto-park at the student's school.

## 2026.08.07.0
* Initial scaffold: Stopfinder API auth + student discovery, device tracker sync, park-at-default fallback. Live GPS endpoint pending capture.
