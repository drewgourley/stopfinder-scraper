import fetch from 'node-fetch';
import { APP_VERSION, USER_AGENT, X_REQUESTED_WITH } from './const.js';
import type { GpsResponse, Location, Session, Student } from './models.js';

// A GPS fix older than this (seconds) means the bus isn't currently running.
const MAX_FIX_AGE_SEC = 300;

// Live bus position from the Stopfinder /gps endpoint.
// groupName = "<clientId>_<dataSourceId>_<busNumber>" (e.g. "959_58_18").
export async function getLocation(student: Student, session: Session): Promise<Location | null> {
  const busNumbers: string[] = [...new Set(student.trips.map((trip) => trip.busNumber).filter((b) => b))];
  let best: { location: Location; timestamp: number } | null = null;
  for (const busNumber of busNumbers) {
    const groupName = `${student.clientId}_${student.dataSourceId}_${busNumber}`;
    try {
      const res = await fetch(`${session.apiBaseUrl}/gps?groupName=${encodeURIComponent(groupName)}`, {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'application/json, text/plain, */*',
          'Content-Type': 'application/json',
          'X-Requested-With': X_REQUESTED_WITH,
          'X-StopfinderApp-Version': APP_VERSION,
          Token: session.token,
        },
        method: 'GET',
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as GpsResponse;
      if (json.latitude == null || json.longitude == null || !json.timestamp) continue;
      const ageSec: number = Date.now() / 1000 - json.timestamp;
      if (ageSec > MAX_FIX_AGE_SEC) continue; // stale fix — bus not currently running
      if (!best || json.timestamp > best.timestamp) {
        best = { location: { lat: String(json.latitude), lon: String(json.longitude) }, timestamp: json.timestamp };
      }
    } catch {
      // network/parse error for this bus — try the next
    }
  }
  return best ? best.location : null;
}
