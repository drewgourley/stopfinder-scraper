import cron, { type TaskContext } from 'node-cron';
import fetch from 'node-fetch';
import { randomBytes } from 'node:crypto';
import { API_VERSION, APP_VERSION, USER_AGENT, X_REQUESTED_WITH } from './const.js';
import { getLocation } from './location.js';
import {
  type ApiVersion,
  type AuthInput,
  type Config,
  type DeviceResponse,
  type Location,
  type RefreshInput,
  type ScheduleDay,
  type Session,
  type Student,
  type SyncInput,
  type TokenResponse,
  type Trip,
} from './models.js';

const config: Config = process.env as unknown as Config;
const baseurl: string = (config.STOPFINDER_BASEURL ?? '').replace(/\/+$/, '');
// A stable device id per run, as the app would present.
const deviceId: string = randomBytes(8).toString('hex');
// Refresh the token a little before its ~30-min expiry.
const SESSION_TTL_MS = 25 * 60 * 1000;
let session: Session | null = null;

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

// Where to "park" a student's device_tracker when no live GPS is available:
// the configured default if set, otherwise the student's own school.
function parkLocation(student: Student): Location {
  if (isNumeric(config.DEFAULT_LAT) && isNumeric(config.DEFAULT_LON)) {
    return { lat: config.DEFAULT_LAT, lon: config.DEFAULT_LON };
  }
  return student.schoolLocation;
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
  const today: string = new Date().toISOString().slice(0, 10);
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
      const students: Student[] = await fetchStudents(apiBaseUrl, token, clientId);
      if (students.length) {
        session = {
          apiBaseUrl,
          token,
          refreshToken: tokens.refreshToken,
          opaqueToken: tokens.opaqueToken,
          clientId,
          students,
          expires: new Date(new Date().getTime() + SESSION_TTL_MS),
        };
        console.info(`  Session started with ${students.length} student(s)`);
      } else {
        throw new Error('No students found on account');
      }
    }
  } catch (error) {
    console.error('  Login error:', error);
    session = null;
  }
}

async function scrape(student: Student): Promise<void> {
  try {
    if (!session) throw new Error('Session not established');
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
    console.info(`  Syncing location for ${student.name}`);
    const firstname: string | undefined = student.name.split(' ')[0]?.toLowerCase();
    if (!firstname) throw new Error('Device ID could not be resolved');
    const device: string = `${firstname}_bus`;
    let previous: Location | undefined;
    await fetch(`${config.SUPERVISOR_URI}/api/states/device_tracker.${device}`, {
      headers: {
        Authorization: `Bearer ${config.SUPERVISOR_TOKEN}`,
        'Content-Type': 'application/json',
      },
      method: 'GET',
      signal: AbortSignal.timeout(5000),
    })
    .then((res) => {
      if (res?.ok) {
        console.info(`  Device state received for '${device}'`);
        return res.json();
      }
      if (res?.status === 404) {
        console.info(`  Create device '${device}'`);
        return res;
      }
      throw new Error(res?.status?.toString());
    })
    .then((json: unknown) => {
      const data = json as Partial<DeviceResponse>;
      if (data && data.attributes && data.attributes.latitude && data.attributes.longitude) {
        previous = { lat: data.attributes.latitude.toString(), lon: data.attributes.longitude.toString() };
      }
      return json;
    });
    if (!previous || (previous.lat !== student.location.lat && previous.lon !== student.location.lon)) {
      const syncbody: SyncInput = { dev_id: device, gps: [student.location.lat, student.location.lon] };
      await fetch(`${config.SUPERVISOR_URI}/api/services/device_tracker/see`, {
        headers: {
          Authorization: `Bearer ${config.SUPERVISOR_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(syncbody),
        method: 'POST',
        signal: AbortSignal.timeout(5000),
      })
      .then((res) => {
        if (res?.ok) {
          console.info(`  Location sent to HomeAssistant device '${device}'`);
          return res;
        }
        throw new Error(res?.status?.toString());
      });
    } else {
      console.info(`  Location did not change for '${device}'`);
    }
  } catch (error) {
    console.error('  Sync Error:', error);
  }
}

async function task(ctx: TaskContext): Promise<void> {
  console.info('Bus location task started:', ctx.triggeredAt.toISOString());
  await login(ctx);
  for (const student of session?.students ?? []) {
    await scrape(student);
    await sync(student);
  }
  console.info(`Bus location task finished in ${new Date().getTime() - ctx.triggeredAt.getTime()}ms`);
}
