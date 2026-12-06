export interface Reading {
  _id?: string;
  deviceId: string;
  voltage: number;
  current: number;
  power: number;
  energy: number;
  powerFactor: number;
  frequency?: number;
  bulbOn?: boolean;
  pzemConnected?: boolean;
  source?: string;
  timestamp?: string;
}

export interface ApiResponse<T> {
  success: boolean;
  message?: string;
  code?: string;
  count?: number;
  data: T;
  summary?: any;
  aggregated?: any[];
}

export interface HealthResponse {
  success: boolean;
  service: string;
  status: string;
  database: string;
}

export interface ApiResult<T> {
  data: T | null;
  error: string | null;
  isEmpty?: boolean;
}

export interface DailyUsageItem {
  day: string;
  dateKey: string;
  energy: number;
  count: number;
}

export interface BulbState {
  deviceId: string;
  bulbOn: boolean;
  power: number;
  voltage: number;
  current: number;
  energy: number;
  powerFactor: number;
  frequency: number;
  source?: string;
  timestamp?: string;
  reading?: Reading;
}
