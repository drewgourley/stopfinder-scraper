export interface Config {
  SUPERVISOR_TOKEN: string;
  SUPERVISOR_URI: string;
  STOPFINDER_BASEURL: string;
  STOPFINDER_USERNAME: string;
  STOPFINDER_PASSWORD: string;
  DEFAULT_LAT: string;
  DEFAULT_LON: string;
  SCHEDULE: string;
  BUFFER_MINUTES: string;
}

export interface Location {
  lat: string;
  lon: string;
}

export interface Trip {
  name: string;
  busNumber: string;
  vehicleId: string;
  toSchool: boolean;
  startTime: string;
  finishTime: string;
  pickUpTime: string;
  dropOffTime: string;
  adjustMinutes: number;
}

export interface Student {
  name: string;
  riderId: string;
  subscriptionId: string;
  clientId: string;
  dataSourceId: string;
  grade: string;
  school: string;
  home: Location;            // student's stop/home (xCoord/yCoord)
  schoolLocation: Location;  // school (schoolX/schoolY)
  trips: Trip[];
  vehicleIds: string[];      // distinct vehicle ids this student rides (live hub join key)
  active: boolean;
  location: Location;        // current position; parked until live GPS arrives
}

export interface Session {
  apiBaseUrl: string;
  token: string;
  refreshToken: string | undefined;
  opaqueToken: string | undefined;
  clientId: string | undefined;
  expires: Date;
}

// POST /tokens request body
export interface AuthInput {
  grantType: 'password';
  username: string;
  password: string;
  deviceId: string;
  rfApiVersion: string;
}

// POST /tokens refresh body
export interface RefreshInput {
  grantType: 'refresh';
  refreshToken: string;
  deviceId: string;
  rfApiVersion: string;
}

// POST /tokens response (grantType password or refresh). opaqueToken is the hub
// access_token; refreshToken rotates on every refresh and must be re-stored.
export interface TokenResponse {
  token?: string;
  refreshToken?: string;
  opaqueToken?: string;
  expiration?: string;
}

// GET /systems/apiversions response item
export interface ApiVersion {
  clientId?: string;
  version?: string;
}

// GET /students response shapes (coords are WGS84; x = longitude, y = latitude)
export interface ScheduleTripRaw {
  name?: string;
  vehicleId?: number;
  busNumber?: string;
  toSchool?: boolean;
  startTime?: string;
  finishTime?: string;
  pickUpTime?: string;
  dropOffTime?: string;
  adjustMinutes?: number;
}

export interface StudentScheduleRaw {
  riderId?: number;
  subscriptionId?: number;
  clientId?: number;
  dataSourceId?: number;
  firstName?: string;
  lastName?: string;
  grade?: string;
  school?: string;
  xCoord?: number;
  yCoord?: number;
  schoolX?: number;
  schoolY?: number;
  trips?: ScheduleTripRaw[];
}

export interface ScheduleDay {
  date?: string;
  studentSchedules?: StudentScheduleRaw[];
}

type GpsArray = [string, string];

// POST /api/services/device_tracker/see request body
export interface SyncInput {
  dev_id: string;
  gps: GpsArray;
}

// GET /api/states/device_tracker.<device> response
export interface DeviceResponse {
  attributes: {
    latitude: number;
    longitude: number;
  };
}

// GET /api/states entry (used to read zone.* entities)
export interface HAState {
  entity_id: string;
  state: string;
  attributes: Record<string, any>;
}

export interface Zone {
  entity_id: string;
  name: string;
  lat: number;
  lon: number;
  radius: number;
  passive: boolean;
  isHome: boolean;
}

// GET /gps?groupName=<clientId>_<dataSourceId>_<busNumber>
export interface GpsResponse {
  rowId?: number;
  startTime?: string;
  timestamp?: number;
  longitude?: number;
  latitude?: number;
}

// POST /api/states/device_tracker.<device> body
export interface StateInput {
  state: string;
  attributes: {
    source_type: 'gps';
    latitude: number;
    longitude: number;
    gps_accuracy: number;
    friendly_name: string;
    icon: string;
  };
}
