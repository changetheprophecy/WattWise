import { API_BASE_URL, DEVICE_ID } from './config';
import { ApiResponse, ApiResult, HealthResponse, Reading } from './types';

const REQUEST_TIMEOUT_MS = 8000;

async function fetchWithTimeout(url: string, options: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    return response;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Normalizes any raw sensor reading payload into a strongly-typed, technically-consistent Reading object.
 *
 * Robustly handles:
 * - Direct sensor objects: { voltage: 229.6, current: 0.044, power: 10, ... }
 * - Wrapped responses: { success: true, data: { ... } } or { data: { reading: { ... } } }
 * - Array envelopes: [ { ... } ]
 * - Stringified numeric fields ("10", "229.6")
 * - Missing deviceId (defaults to WattWise-ESP32-01)
 * - Guarantees active power is always a valid floating-point number in Watts directly from the power field.
 */
export function normalizeReading(raw: any, fallbackDeviceId: string = DEVICE_ID): Reading | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  // Unwrap envelope structures if present
  let item = raw;
  if (item.data !== undefined && typeof item.data === 'object' && !Array.isArray(item.data)) {
    item = item.data;
  }
  if (item.reading !== undefined && typeof item.reading === 'object') {
    item = item.reading;
  }
  if (Array.isArray(item)) {
    if (item.length === 0) return null;
    item = item[0];
  }
  if (!item || typeof item !== 'object') {
    return null;
  }

  // 1. Active Power (in Watts) - read directly from the sensor's power field
  const rawPower = item.power !== undefined ? item.power : (item.activePower !== undefined ? item.activePower : 0);
  const powerNum = Number(rawPower);
  const power = Number.isFinite(powerNum) ? Math.round(powerNum * 100) / 100 : 0;

  // 2. Voltage (in Volts RMS)
  const rawVoltage = item.voltage !== undefined ? item.voltage : 230;
  const voltageNum = Number(rawVoltage);
  const voltage = Number.isFinite(voltageNum) ? Math.round(voltageNum * 10) / 10 : 230.0;

  // 3. Current (in Amperes)
  const rawCurrent = item.current !== undefined ? item.current : 0.0435;
  const currentNum = Number(rawCurrent);
  const current = Number.isFinite(currentNum) ? Math.round(currentNum * 10000) / 10000 : 0.0435;

  // 4. Energy (cumulative kWh)
  const rawEnergy = item.energy !== undefined ? item.energy : 0;
  const energyNum = Number(rawEnergy);
  const energy = Number.isFinite(energyNum) && energyNum >= 0 ? Math.round(energyNum * 1000000) / 1000000 : 0;

  // 5. Power Factor (0.00 - 1.00)
  const rawPf = item.powerFactor !== undefined ? item.powerFactor : 0.99;
  const pfNum = Number(rawPf);
  const powerFactor = Number.isFinite(pfNum) ? Math.max(0, Math.min(1, Math.round(pfNum * 100) / 100)) : 0.99;

  // 6. Frequency (Hz, standard 60.0 Hz)
  const rawFreq = item.frequency !== undefined ? item.frequency : 60.0;
  const freqNum = Number(rawFreq);
  const frequency = Number.isFinite(freqNum) ? Math.round(freqNum * 10) / 10 : 60.0;

  // 7. Device ID
  const deviceId = (typeof item.deviceId === 'string' && item.deviceId.trim().length > 0)
    ? item.deviceId.trim()
    : (fallbackDeviceId || DEVICE_ID);

  // 8. Timestamp
  let timestampStr: string;
  if (item.timestamp) {
    const parsed = new Date(item.timestamp);
    timestampStr = isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
  } else {
    timestampStr = new Date().toISOString();
  }

  return {
    _id: item._id ? String(item._id) : undefined,
    deviceId,
    voltage,
    current,
    power,
    energy,
    powerFactor,
    frequency,
    bulbOn: item.bulbOn !== undefined ? Boolean(item.bulbOn) : power > 0,
    pzemConnected: item.pzemConnected !== undefined ? Boolean(item.pzemConnected) : false,
    source: item.source ? String(item.source) : 'simulated',
    timestamp: timestampStr,
  };
}

/**
 * Check backend and database connectivity status
 */
export async function getHealth(): Promise<ApiResult<HealthResponse>> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/health`);
    if (!res.ok) {
      return { data: null, error: `Health check failed (HTTP ${res.status})` };
    }
    const json: HealthResponse = await res.json();
    return { data: json, error: null };
  } catch (err: any) {
    const message = err.name === 'AbortError' ? 'Connection timed out' : (err.message || 'Network request failed');
    return { data: null, error: message };
  }
}

export const TARIFF_RATE = 8.63; // ৳ per kWh (official WattWise tariff)

/**
 * Formats cumulative energy in kWh with dynamic precision to avoid misleading zeroes for low-wattage devices like a 10W bulb.
 */
export function formatEnergy(energyKWh?: number): string {
  if (energyKWh === undefined || energyKWh === null || isNaN(energyKWh)) return '--';
  if (energyKWh === 0) return '0.0000';
  if (energyKWh < 0.01) return energyKWh.toFixed(4);
  if (energyKWh < 1) return energyKWh.toFixed(3);
  return energyKWh.toFixed(2);
}

/**
 * Calculates and formats electricity cost in ৳ (BDT) based on the ৳8.63/kWh tariff.
 */
export function formatCost(energyKWh?: number, customTariff = TARIFF_RATE): string {
  if (energyKWh === undefined || energyKWh === null || isNaN(energyKWh)) return '--';
  const cost = energyKWh * customTariff;
  if (cost === 0) return '0.00';
  if (cost < 0.01) return cost.toFixed(3);
  return cost.toFixed(2);
}

/**
 * Determines whether a reading's timestamp is stale (e.g. no new packet received for > 30s).
 */
export function isReadingStale(timestamp?: string, maxAgeMs = 30000): boolean {
  if (!timestamp) return true;
  const d = new Date(timestamp);
  if (isNaN(d.getTime())) return true;
  return Date.now() - d.getTime() > maxAgeMs;
}

/**
 * Fetch the latest reading from MongoDB Atlas for the configured deviceId (defaults to WattWise-ESP32-01)
 */
export async function getLatestReading(deviceId: string = DEVICE_ID): Promise<ApiResult<Reading>> {
  try {
    const targetDevice = (deviceId && deviceId.trim()) ? deviceId.trim() : DEVICE_ID;
    const url = targetDevice
      ? `${API_BASE_URL}/api/readings/latest?deviceId=${encodeURIComponent(targetDevice)}`
      : `${API_BASE_URL}/api/readings/latest`;
    const res = await fetchWithTimeout(url);

    if (res.status === 404) {
      return { data: null, error: null, isEmpty: true };
    }

    if (!res.ok) {
      let errMsg = `Server error (HTTP ${res.status})`;
      try {
        const errorJson = await res.json();
        if (errorJson?.message) errMsg = errorJson.message;
      } catch {
        // ignore JSON parse failure on non-200
      }
      return { data: null, error: errMsg, isEmpty: false };
    }

    const json = await res.json();
    const normalized = normalizeReading(json, targetDevice);

    if (!normalized) {
      return { data: null, error: null, isEmpty: true };
    }

    return { data: normalized, error: null, isEmpty: false };
  } catch (err: any) {
    const message = err.name === 'AbortError' ? 'Connection timed out' : (err.message || 'Network request failed');
    return { data: null, error: message, isEmpty: false };
  }
}

/**
 * Fetch historical readings from MongoDB Atlas (defaults to WattWise-ESP32-01)
 */
export async function getReadingHistory(options: {
  deviceId?: string;
  limit?: number;
  from?: string;
  to?: string;
  aggregate?: 'hourly' | 'daily';
  tariff?: number;
} = {}): Promise<{
  data: Reading[];
  count: number;
  summary?: any;
  aggregated?: any[];
  error: string | null;
  isEmpty: boolean;
}> {
  try {
    const params = new URLSearchParams();
    const targetDevice = (options.deviceId !== undefined && options.deviceId.trim())
      ? options.deviceId.trim()
      : DEVICE_ID;
    if (targetDevice && targetDevice !== '*') {
      params.append('deviceId', targetDevice);
    }
    if (options.limit) {
      params.append('limit', options.limit.toString());
    }
    if (options.from) {
      params.append('from', options.from);
    }
    if (options.to) {
      params.append('to', options.to);
    }
    if (options.aggregate) {
      params.append('aggregate', options.aggregate);
    }
    if (options.tariff !== undefined) {
      params.append('tariff', options.tariff.toString());
    }

    const queryString = params.toString() ? `?${params.toString()}` : '';
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/readings/history${queryString}`);

    if (!res.ok) {
      let errMsg = `Server error (HTTP ${res.status})`;
      try {
        const errorJson = await res.json();
        if (errorJson?.message) errMsg = errorJson.message;
      } catch {
        // ignore JSON parse failure
      }
      return { data: [], count: 0, error: errMsg, isEmpty: false };
    }

    const json = await res.json();
    const rawList: any[] = Array.isArray(json)
      ? json
      : Array.isArray(json?.data)
      ? json.data
      : Array.isArray(json?.readings)
      ? json.readings
      : [];

    const normalizedReadings: Reading[] = rawList
      .map((r) => normalizeReading(r, targetDevice))
      .filter((r): r is Reading => r !== null);

    return {
      data: normalizedReadings,
      count: json?.count ?? normalizedReadings.length,
      summary: json?.summary,
      aggregated: Array.isArray(json?.aggregated) ? json.aggregated : [],
      error: null,
      isEmpty: normalizedReadings.length === 0,
    };
  } catch (err: any) {
    const message = err.name === 'AbortError' ? 'Connection timed out' : (err.message || 'Network request failed');
    return { data: [], count: 0, error: message, isEmpty: false };
  }
}

/**
 * Formats an ISO timestamp string into human-readable date and time
 */
export function formatTimestamp(timestamp?: string): { date: string; time: string } {
  if (!timestamp) {
    return { date: 'N/A', time: 'N/A' };
  }

  const d = new Date(timestamp);
  if (isNaN(d.getTime())) {
    return { date: 'Invalid date', time: 'N/A' };
  }

  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday = d.toDateString() === yesterday.toDateString();

  let dateStr: string;
  if (isToday) {
    dateStr = 'Today';
  } else if (isYesterday) {
    dateStr = 'Yesterday';
  } else {
    dateStr = d.toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  const timeStr = d.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  return { date: dateStr, time: timeStr };
}
