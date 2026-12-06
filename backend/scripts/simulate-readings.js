#!/usr/bin/env node

/**
 * WattWise ESP32 + PZEM-004T Hardware Simulator
 *
 * Simulates real-time telemetry from an ESP32 microcontroller with a PZEM-004T sensor.
 * Emits standardized sensor readings via HTTP POST to the WattWise backend.
 *
 * Usage:
 *   node scripts/simulate-readings.js
 *   node scripts/simulate-readings.js --count 10 --interval 2000 --device ESP32_LIVING_ROOM
 *   node scripts/simulate-readings.js --profile kettle --count 5
 */

const http = require('http');

// Parse CLI arguments
const args = process.argv.slice(2);
function getArg(name, defaultValue) {
  const index = args.indexOf(`--${name}`);
  if (index !== -1 && index + 1 < args.length) {
    return args[index + 1];
  }
  return defaultValue;
}

const COUNT = parseInt(getArg('count', '5'), 10);
const INTERVAL_MS = parseInt(getArg('interval', '5000'), 10);
const DEVICE_ID = getArg('device', 'WattWise-ESP32-01');
const PROFILE = getArg('profile', '10w-bulb'); // '10w-bulb', 'kettle', 'refrigerator', 'idle', 'mixed'
const API_URL = getArg('url', 'http://127.0.0.1:5000/api/readings');

let cumulativeKWh = 0.0001;

function generateReading(index) {
  let voltage, current, power, powerFactor;

  switch (PROFILE) {
    case '10w-bulb':
    default:
      // Stable 10W, 60Hz AC Bulb
      voltage = Math.round((229.0 + Math.random() * 2.0) * 10) / 10; // 229.0 - 231.0 V
      power = Math.round((9.90 + Math.random() * 0.10) * 100) / 100; // 9.90 - 10.00 W
      powerFactor = 0.99;
      current = Math.round((power / (voltage * powerFactor)) * 10000) / 10000; // ~0.0435 - 0.0440 A
      frequency = Math.round((60.0 + (Math.random() * 0.2 - 0.1)) * 10) / 10; // 59.9 - 60.1 Hz
      break;

    case 'kettle':
      voltage = Math.round((220.0 + Math.random() * 10.0) * 10) / 10;
      current = Math.round((7.8 + Math.random() * 0.4) * 100) / 100;
      powerFactor = 0.99;
      power = Math.round(voltage * current * powerFactor * 10) / 10;
      break;

    case 'idle':
      voltage = Math.round((220.0 + Math.random() * 10.0) * 10) / 10;
      current = Math.round((0.06 + Math.random() * 0.02) * 100) / 100;
      powerFactor = 0.65;
      power = Math.round(voltage * current * powerFactor * 10) / 10;
      break;

    case 'refrigerator':
      voltage = Math.round((220.0 + Math.random() * 10.0) * 10) / 10;
      const compressorRunning = index % 4 !== 0;
      current = compressorRunning ? Math.round((1.0 + Math.random() * 0.25) * 100) / 100 : 0.08;
      powerFactor = compressorRunning ? 0.86 : 0.65;
      power = Math.round(voltage * current * powerFactor * 10) / 10;
      break;

    case 'mixed':
      voltage = Math.round((220.0 + Math.random() * 10.0) * 10) / 10;
      const isBurst = index % 3 === 0;
      current = isBurst
        ? Math.round((3.2 + Math.random() * 1.5) * 100) / 100
        : Math.round((0.8 + Math.random() * 0.5) * 100) / 100;
      powerFactor = Math.round((0.85 + Math.random() * 0.12) * 100) / 100;
      power = Math.round(voltage * current * powerFactor * 10) / 10;
      break;
  }

  // Energy increment: (power in kW) * (interval in hours)
  const deltaKWh = (power / 1000) * (INTERVAL_MS / 3600000);
  cumulativeKWh = Math.round((cumulativeKWh + deltaKWh) * 1000000) / 1000000;

  return {
    deviceId: DEVICE_ID,
    voltage,
    current,
    power,
    energy: cumulativeKWh,
    powerFactor,
    frequency: frequency || 60.0,
    bulbOn: true,
    pzemConnected: false,
    source: 'simulated',
    timestamp: new Date().toISOString(),
  };
}

async function sendReading(payload) {
  const url = new URL(API_URL);
  const data = JSON.stringify(payload);

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port || 5000,
        path: url.pathname,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(data),
          'User-Agent': 'ESP32-HTTP-Client/1.0',
        },
        timeout: 5000,
      },
      (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          resolve({ status: res.statusCode, body });
        });
      }
    );

    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Connection timed out'));
    });

    req.write(data);
    req.end();
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runSimulator() {
  console.log('============================================================');
  console.log('⚡ WattWise ESP32 + PZEM-004T Hardware Simulator');
  console.log('============================================================');
  console.log(`Device ID:    ${DEVICE_ID}`);
  console.log(`Profile:      ${PROFILE}`);
  console.log(`Target URL:   ${API_URL}`);
  console.log(`Total Cycles: ${COUNT}`);
  console.log(`Interval:     ${INTERVAL_MS} ms\n`);

  for (let i = 1; i <= COUNT; i++) {
    const reading = generateReading(i);

    try {
      const res = await sendReading(reading);
      const icon = res.status === 201 ? '✔' : '✖';
      console.log(
        `[${i}/${COUNT}] ${icon} HTTP ${res.status} | ${reading.deviceId} | ` +
        `${reading.voltage}V | ${reading.current}A | ${reading.power}W | ` +
        `${reading.energy}kWh | PF:${reading.powerFactor}`
      );
    } catch (err) {
      console.error(`[${i}/${COUNT}] ✖ Failed to send reading: ${err.message}`);
    }

    if (i < COUNT) {
      await sleep(INTERVAL_MS);
    }
  }

  console.log('\n============================================================');
  console.log('Simulation complete.');
  console.log('============================================================');
}

runSimulator().catch((err) => {
  console.error('Fatal simulator error:', err);
  process.exit(1);
});
