import cron, { type TaskContext } from 'node-cron';
import fetch from 'node-fetch';
import { randomBytes } from 'node:crypto';
import { API_VERSION, APP_VERSION, USER_AGENT, X_REQUESTED_WITH } from './const.js';
import { getLocation } from './location.js';
import {
  type ApiVersion,
  type AuthInput,
  type Config,
  type HAState,
  type Location,
  type RefreshInput,
  type ScheduleDay,
  type Session,
  type StateInput,
  type Student,
  type TokenResponse,
  type Trip,
  type Zone,
} from './models.js';

const config: Config = process.env as unknown as Config;
const baseurl: string = (config.STOPFINDER_BASEURL ?? '').replace(/\/+$/, '');
// A stable device id per run, as the app would present.
const deviceId: string = randomBytes(8).toString('hex');
// Refresh the token a little before its ~30-min expiry.
const SESSION_TTL_MS = 25 * 60 * 1000;
// Poll GPS only within each trip's pickup..dropoff window, padded by this buffer.
const BUFFER_MS = (Number(config.BUFFER_MINUTES) > 0 ? Number(config.BUFFER_MINUTES) : 30) * 60 * 1000;
let session: Session | null = null;
let students: Student[] = [];
let studentsDate = '';
let zones: Zone[] = [];
let zonesExpires = 0;

function apiHeaders(withToken = false, withClientKeys = false): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': USER_AGENT,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'en-US,en;q=0.9',
    Origin: 'file://',
    'X-Requested-With': X_REQUESTED_WITH,
    'X-StopfinderApp-Version': APP_VERSION,
  };
  if (withToken && session?.token) headers['Token'] = session.token;
  if (withClientKeys && session?.clientId) headers['X-Client-Keys'] = session.clientId;
  return headers;
}

console.log('Stopfinder Scraper started');
cron.schedule(`*/10 * ${config.SCHEDULE}`, async (ctx: TaskContext) => { await task(ctx); }, { noOverlap: true });

function isNumeric(value: string | undefined): boolean {
  return !!value && value !== 'null' && !Number.isNaN(Number.parseFloat(value));
}

async function ensureZones(): Promise<void> {
  if (zones.length && Date.now() < zonesExpires) return;
  try {
    const res = await fetch(`${config.SUPERVISOR_URI}/api/states`, {
      headers: { Authorization: `Bearer ${config.SUPERVISOR_TOKEN}` },
      method: 'GET',
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(res.status.toString());
    const states = (await res.json()) as HAState[];
    const parsed: Zone[] = [];
    for (const state of states) {
      if (!state.entity_id.startsWith('zone.')) continue;
      const lat: number = Number(state.attributes.latitude);
      const lon: number = Number(state.attributes.longitude);
      const radius: number = Number(state.attributes.radius);
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(radius)) continue;
      parsed.push({
        entity_id: state.entity_id,
        name: state.attributes.friendly_name ?? state.entity_id.replace(/^zone\./, ''),
        lat,
        lon,
        radius,
        passive: Boolean(state.attributes.passive),
        isHome: state.entity_id === 'zone.home',
      });
    }
    zones = parsed;
    zonesExpires = Date.now() + 60 * 60 * 1000;
  } catch (error) {
    console.error('  Zone fetch error:', error);
  }
}

// Great-circle distance in meters
function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Resolve the tracker state the way Home Assistant would: smallest non-passive
// zone the point falls inside -> 'home' for the home zone, else the zone name.
function zoneStateFor(lat: number, lon: number): string {
  let best: Zone | null = null;
  for (const zone of zones) {
    if (zone.passive) continue;
    if (haversine(lat, lon, zone.lat, zone.lon) > zone.radius) continue;
    if (!best || zone.radius < best.radius) best = zone;
  }
  if (!best) return 'not_home';
  return best.isHome ? 'home' : best.name;
}

// Where to "park" a student's device_tracker when no live GPS is available:
// the configured default if set, otherwise the student's own school.
function parkLocation(student: Student): Location {
  if (isNumeric(config.DEFAULT_LAT) && isNumeric(config.DEFAULT_LON)) {
    return { lat: config.DEFAULT_LAT, lon: config.DEFAULT_LON };
  }
  return student.schoolLocation;
}

function todayString(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

// Trip times from the API carry an unreliable date but a correct local time-of-day.
function tripTimeToday(iso: string, adjustMinutes: number): number | null {
  const match = iso.match(/T(\d{2}):(\d{2}):(\d{2})/);
  if (!match) return null;
  const now = new Date();
  const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), Number(match[1]), Number(match[2]), Number(match[3]));
  return dt.getTime() + adjustMinutes * 60000;
}

// Only poll a student's bus during their trip windows (pickup..dropoff +/- buffer),
// so a shared bus running other routes doesn't hijack the tracker.
function isWithinWindow(student: Student): boolean {
  const now = Date.now();
  for (const trip of student.trips) {
    const pickup = tripTimeToday(trip.pickUpTime, trip.adjustMinutes);
    const dropoff = tripTimeToday(trip.dropOffTime, trip.adjustMinutes);
    if (pickup == null || dropoff == null) continue;
    const start = Math.min(pickup, dropoff) - BUFFER_MS;
    const end = Math.max(pickup, dropoff) + BUFFER_MS;
    if (now >= start && now <= end) return true;
  }
  return false;
}

async function discover(): Promise<string> {
  const url = `${baseurl}/$xcom/getStopfinder.asp?/email=test`;
  const res = await fetch(url, {
    headers: apiHeaders(),
    method: 'GET',
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Discovery failed: ${res.status}`);
  const text: string = (await res.text()).trim();
  if (!text.startsWith('http')) throw new Error('Invalid discovery response');
  return text.replace(/\/+$/, '');
}

async function requestTokens(apiBaseUrl: string, body: AuthInput | RefreshInput): Promise<TokenResponse> {
  const res = await fetch(`${apiBaseUrl}/tokens`, {
    headers: { ...apiHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    method: 'POST',
    signal: AbortSignal.timeout(5000),
  });
  if (res.status === 400 || res.status === 401) throw new Error('Invalid credentials');
  if (res.status !== 200 && res.status !== 201) throw new Error(`Token request failed: ${res.status}`);
  const json = (await res.json()) as TokenResponse;
  if (!json.token) throw new Error('No token in response');
  return json;
}

async function passwordLogin(apiBaseUrl: string): Promise<TokenResponse> {
  const body: AuthInput = {
    grantType: 'password',
    username: config.STOPFINDER_USERNAME,
    password: config.STOPFINDER_PASSWORD,
    deviceId,
    rfApiVersion: API_VERSION,
  };
  return requestTokens(apiBaseUrl, body);
}

async function refreshTokens(apiBaseUrl: string, refreshToken: string): Promise<TokenResponse> {
  const body: RefreshInput = {
    grantType: 'refresh',
    refreshToken,
    deviceId,
    rfApiVersion: API_VERSION,
  };
  return requestTokens(apiBaseUrl, body);
}

async function fetchClientId(apiBaseUrl: string, token: string): Promise<string | undefined> {
  const res = await fetch(`${apiBaseUrl}/systems/apiversions`, {
    headers: { ...apiHeaders(), Token: token },
    method: 'GET',
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Failed to get API versions: ${res.status}`);
  const json = (await res.json()) as ApiVersion[];
  return Array.isArray(json) && json[0] ? json[0].clientId : undefined;
}

function parseStudents(days: ScheduleDay[]): Student[] {
  const byId = new Map<string, Student>();
  for (const day of days ?? []) {
    for (const schedule of day.studentSchedules ?? []) {
      const riderId: string = schedule.riderId != null ? String(schedule.riderId) : '';
      if (!riderId || byId.has(riderId)) continue;
      const trips: Trip[] = (schedule.trips ?? []).map((trip) => ({
        name: trip.name ?? '',
        busNumber: trip.busNumber ?? '',
        vehicleId: trip.vehicleId != null ? String(trip.vehicleId) : '',
        toSchool: trip.toSchool ?? false,
        startTime: trip.startTime ?? '',
        finishTime: trip.finishTime ?? '',
        pickUpTime: trip.pickUpTime ?? '',
        dropOffTime: trip.dropOffTime ?? '',
        adjustMinutes: trip.adjustMinutes ?? 0,
      }));
      const vehicleIds: string[] = [...new Set(trips.map((trip) => trip.vehicleId).filter((id) => id))];
      const student: Student = {
        name: `${schedule.firstName ?? ''} ${schedule.lastName ?? ''}`.trim(),
        riderId,
        subscriptionId: schedule.subscriptionId != null ? String(schedule.subscriptionId) : '',
        clientId: schedule.clientId != null ? String(schedule.clientId) : '',
        dataSourceId: schedule.dataSourceId != null ? String(schedule.dataSourceId) : '',
        grade: schedule.grade ?? '',
        school: schedule.school ?? '',
        home: { lat: String(schedule.yCoord ?? ''), lon: String(schedule.xCoord ?? '') },
        schoolLocation: { lat: String(schedule.schoolY ?? ''), lon: String(schedule.schoolX ?? '') },
        trips,
        vehicleIds,
        active: false,
        location: { lat: '', lon: '' },
      };
      student.location = parkLocation(student);
      byId.set(riderId, student);
    }
  }
  return [...byId.values()];
}

async function fetchStudents(apiBaseUrl: string, token: string, clientId: string | undefined): Promise<Student[]> {
  const today: string = todayString();
  const url = `${apiBaseUrl}/students?dateStart=${today}&dateEnd=${today}`;
  const headers: Record<string, string> = { ...apiHeaders(), Token: token };
  if (clientId) headers['X-Client-Keys'] = clientId;
  const res = await fetch(url, { headers, method: 'GET', signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`Failed to get students: ${res.status}`);
  const json = (await res.json()) as ScheduleDay[];
  return parseStudents(json);
}

async function login(ctx: TaskContext): Promise<void> {
  try {
    if (session && ctx.triggeredAt.getTime() > session.expires.getTime()) {
      if (session.refreshToken) {
        try {
          console.info('  Refreshing session');
          const tokens: TokenResponse = await refreshTokens(session.apiBaseUrl, session.refreshToken);
          session.token = tokens.token as string;
          session.opaqueToken = tokens.opaqueToken;
          if (tokens.refreshToken) session.refreshToken = tokens.refreshToken;
          session.expires = new Date(new Date().getTime() + SESSION_TTL_MS);
        } catch (error) {
          console.info('  Refresh failed, re-authenticating:', error);
          session = null;
        }
      } else {
        session = null;
      }
    }
    if (!session) {
      console.info('  Logging in');
      const apiBaseUrl: string = await discover();
      const tokens: TokenResponse = await passwordLogin(apiBaseUrl);
      const token: string = tokens.token as string;
      const clientId: string | undefined = await fetchClientId(apiBaseUrl, token);
      session = {
        apiBaseUrl,
        token,
        refreshToken: tokens.refreshToken,
        opaqueToken: tokens.opaqueToken,
        clientId,
        expires: new Date(new Date().getTime() + SESSION_TTL_MS),
      };
      console.info('  Session started');
    }
  } catch (error) {
    console.error('  Login error:', error);
    session = null;
  }
}

// Fetch the day's schedule once per day; trip windows decide when we poll GPS.
async function ensureStudents(): Promise<void> {
  if (!session) return;
  const today = todayString();
  if (studentsDate === today && students.length) return;
  try {
    students = await fetchStudents(session.apiBaseUrl, session.token, session.clientId);
    studentsDate = today;
    console.info(`  Schedule loaded for ${today}: ${students.length} student(s)`);
  } catch (error) {
    console.error('  Could not load schedule:', error);
  }
}

async function scrape(student: Student): Promise<void> {
  try {
    if (!session) throw new Error('Session not established');
    if (!isWithinWindow(student)) {
      student.location = parkLocation(student);
      student.active = false;
      return;
    }
    console.info(`  Scraping data for ${student.name}`);
    const location: Location | null = await getLocation(student, session);
    if (location) {
      student.location = location;
      student.active = true;
      console.info(`  Location found for ${student.name}`);
    } else {
      student.location = parkLocation(student);
      student.active = false;
      console.info(`  No live location for ${student.name}, parking at ${student.school || 'default'}`);
    }
  } catch (error) {
    console.error('  Scrape error:', error);
  }
}

async function sync(student: Student): Promise<void> {
  try {
    if (!session) throw new Error('Session not established');
    const firstname: string | undefined = student.name.split(' ')[0]?.toLowerCase();
    if (!firstname) throw new Error('Device ID could not be resolved');
    const device: string = `${firstname}_bus`;
    const lat: number = Number(student.location.lat);
    const lon: number = Number(student.location.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      console.info(`  No valid location to sync for '${device}'`);
      return;
    }
    await ensureZones();
    const body: StateInput = {
      state: zoneStateFor(lat, lon),
      attributes: {
        source_type: 'gps',
        latitude: lat,
        longitude: lon,
        gps_accuracy: 10,
        friendly_name: `${firstname.charAt(0).toUpperCase()}${firstname.slice(1)} Bus`,
        icon: 'mdi:bus',
      },
    };
    const res = await fetch(`${config.SUPERVISOR_URI}/api/states/device_tracker.${device}`, {
      headers: { Authorization: `Bearer ${config.SUPERVISOR_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      method: 'POST',
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(res.status.toString());
    console.info(`  Synced device_tracker.${device} (${body.state})`);
  } catch (error) {
    console.error('  Sync Error:', error);
  }
}

async function task(ctx: TaskContext): Promise<void> {
  console.info('Bus location task started:', ctx.triggeredAt.toISOString());
  await login(ctx);
  await ensureStudents();
  for (const student of students) {
    await scrape(student);
    await sync(student);
  }
  console.info(`Bus location task finished in ${new Date().getTime() - ctx.triggeredAt.getTime()}ms`);
}
