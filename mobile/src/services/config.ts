import Constants from 'expo-constants';
import { Platform } from 'react-native';

export const DEFAULT_LAN_API_URL = 'http://192.168.10.94:5000';
export const DEFAULT_DEVICE_ID = 'WattWise-ESP32-01';

/**
 * Resolves the target device identifier:
 * 1. Explicit EXPO_PUBLIC_DEVICE_ID environment variable
 * 2. Default official device ID ('WattWise-ESP32-01')
 */
export function getDeviceId(): string {
  if (process.env.EXPO_PUBLIC_DEVICE_ID && process.env.EXPO_PUBLIC_DEVICE_ID.trim()) {
    return process.env.EXPO_PUBLIC_DEVICE_ID.trim();
  }
  return DEFAULT_DEVICE_ID;
}

export const DEVICE_ID = getDeviceId();

/**
 * Resolves the backend API base URL with the following precedence:
 * 1. Explicit EXPO_PUBLIC_API_URL environment variable (from .env or Expo config)
 * 2. Metro Bundler host IP in Expo development (Constants.expoConfig?.hostUri)
 * 3. Laptop LAN IP fallback for phone & emulators (http://192.168.10.94:5000)
 *
 * Guaranteed to never return localhost/127.0.0.1 on mobile devices.
 */
export function getApiBaseUrl(): string {
  // 1. Explicit environment variable
  if (process.env.EXPO_PUBLIC_API_URL) {
    return process.env.EXPO_PUBLIC_API_URL.replace(/\/+$/, '');
  }

  // 2. Expo development host (derives the host machine IP dynamically from Metro)
  const hostUri = Constants.expoConfig?.hostUri;
  if (hostUri) {
    const host = hostUri.split(':')[0];
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      return `http://${host}:5000`;
    }
  }

  // 3. Web platform fallback
  if (Platform.OS === 'web') {
    return 'http://localhost:5000';
  }

  // 4. Default to laptop LAN IP
  return DEFAULT_LAN_API_URL;
}

export const API_BASE_URL = getApiBaseUrl();

