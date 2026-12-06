#!/usr/bin/env node

/**
 * WattWise Read-Only Hardware Telemetry Exporter
 *
 * Streams verified real hardware readings from MongoDB Atlas directly to CSV
 * using a cursor (no 500-record API cap). Read-only: never inserts, updates,
 * or deletes database documents, and never prints credentials.
 *
 * Usage:
 *   node backend/scripts/export-hardware-readings.js \
 *     --start 2026-11-16T15:45:00Z \
 *     --end 2026-11-17T07:30:00Z \
 *     --output D:\WattWise\ml\datasets\raw\capture_session.csv
 */

const fs = require('fs');
const path = require('path');

const {
  initDatabase,
  getReadingsCollection,
  getClient,
} = require('../src/config/db');

const HARDWARE_DEVICE_ID = 'wattwise-esp32';
const HARDWARE_SOURCE = 'hardware';

const CSV_COLUMNS = [
  'timestamp',
  'deviceId',
  'sampleId',
  'source',
  'pzemConnected',
  'deviceConnected',
  'voltage',
  'current',
  'power',
  'energy',
  'powerFactor',
  'frequency',
];

function sanitizeErrorMessage(err) {
  const raw = (err && err.message) ? String(err.message) : String(err || 'Unknown error');
  // Redact any accidental MongoDB URI / credential strings
  return raw.replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, 'mongodb://<REDACTED>');
}

function csvEscape(value) {
  if (value === undefined || value === null) return '';
  const str = value instanceof Date ? value.toISOString() : String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function parseUtcDateArg(value, label) {
  if (!value || typeof value !== 'string') {
    throw new Error(`Missing value for ${label}. Provide an ISO-8601 UTC timestamp (e.g. 2026-12-10T10:00:00Z).`);
  }
  const parsed = new Date(value.trim());
  if (isNaN(parsed.getTime())) {
    throw new Error(`Invalid UTC timestamp for ${label}: "${value}". Expected ISO-8601 format (e.g. 2026-12-10T10:00:00Z).`);
  }
  return parsed;
}

function parseCliArgs(argv) {
  const opts = {
    start: null,
    end: null,
    output: null,
    overwrite: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--overwrite') {
      opts.overwrite = true;
    } else if (arg === '--start') {
      opts.start = parseUtcDateArg(argv[++i], '--start');
    } else if (arg === '--end') {
      opts.end = parseUtcDateArg(argv[++i], '--end');
    } else if (arg === '--output' || arg === '--out') {
      opts.output = argv[++i];
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (opts.start && opts.end && opts.start > opts.end) {
    throw new Error(`--start (${opts.start.toISOString()}) cannot be later than --end (${opts.end.toISOString()}).`);
  }

  return opts;
}

function buildHardwareFilter(startDate, endDate) {
  // Strictly isolate real ESP32 hardware packets from simulated/demo records
  const filter = {
    deviceId: HARDWARE_DEVICE_ID,
    source: HARDWARE_SOURCE,
  };

  if (startDate || endDate) {
    filter.timestamp = {};
    if (startDate) filter.timestamp.$gte = startDate;
    if (endDate) filter.timestamp.$lte = endDate;
  }

  return filter;
}

function formatDocumentRow(doc) {
  return CSV_COLUMNS.map((col) => {
    if (col === 'timestamp') {
      if (!doc.timestamp) return '';
      const d = doc.timestamp instanceof Date ? doc.timestamp : new Date(doc.timestamp);
      return isNaN(d.getTime()) ? '' : csvEscape(d.toISOString());
    }
    return csvEscape(doc[col]);
  }).join(',');
}

/**
 * Exports matching real hardware records chronologically via a database cursor.
 * Read-only operation: only invokes collection.find().sort().
 */
async function exportHardwareReadings({
  collection,
  start = null,
  end = null,
  outputPath,
  overwrite = false,
}) {
  if (!collection || typeof collection.find !== 'function') {
    throw new Error('A valid MongoDB readings collection is required.');
  }
  if (!outputPath || typeof outputPath !== 'string' || !outputPath.trim()) {
    throw new Error('Output CSV path (--output) is required.');
  }

  const resolvedOutput = path.resolve(outputPath);
  const protectedBaseline = path.resolve(__dirname, '../../ml/datasets/raw/hardware_readings.csv');

  if (resolvedOutput.toLowerCase() === protectedBaseline.toLowerCase()) {
    throw new Error(
      'Refusing to overwrite protected baseline dataset ml/datasets/raw/hardware_readings.csv. Choose a new output filename.'
    );
  }

  if (fs.existsSync(resolvedOutput) && !overwrite) {
    throw new Error(
      `Output file already exists: ${resolvedOutput}. Pass --overwrite to replace it or choose a new filename.`
    );
  }

  const filter = buildHardwareFilter(start, end);
  const cursor = collection.find(filter).sort({ timestamp: 1, _id: 1 });

  let count = 0;
  let firstTimestamp = null;
  let lastTimestamp = null;
  const lines = [CSV_COLUMNS.join(',')];

  for await (const doc of cursor) {
    count++;
    const ts = doc.timestamp instanceof Date ? doc.timestamp : new Date(doc.timestamp);
    if (!isNaN(ts.getTime())) {
      const iso = ts.toISOString();
      if (!firstTimestamp) firstTimestamp = iso;
      lastTimestamp = iso;
    }
    lines.push(formatDocumentRow(doc));
  }

  if (count === 0) {
    return {
      count: 0,
      firstTimestamp: null,
      lastTimestamp: null,
      outputPath: null,
      filter,
    };
  }

  fs.mkdirSync(path.dirname(resolvedOutput), { recursive: true });
  fs.writeFileSync(resolvedOutput, lines.join('\n') + '\n', 'utf8');

  return {
    count,
    firstTimestamp,
    lastTimestamp,
    outputPath: resolvedOutput,
    filter,
  };
}

async function main(argv = process.argv.slice(2)) {
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    console.error(`[ERROR] ${err.message}`);
    return 1;
  }

  if (opts.help) {
    console.log(
      'Usage: node backend/scripts/export-hardware-readings.js --output <csv_path> [--start <ISO_UTC>] [--end <ISO_UTC>] [--overwrite]'
    );
    return 0;
  }

  if (!opts.output) {
    console.error('[ERROR] Missing required --output <csv_path> argument.');
    return 1;
  }

  try {
    await initDatabase();
    const collection = getReadingsCollection();

    const result = await exportHardwareReadings({
      collection,
      start: opts.start,
      end: opts.end,
      outputPath: opts.output,
      overwrite: opts.overwrite,
    });

    if (result.count === 0) {
      console.log('[INFO] No matching hardware readings found for deviceId="wattwise-esp32", source="hardware".');
      if (opts.start || opts.end) {
        console.log(
          `[INFO] Requested UTC window: ${opts.start ? opts.start.toISOString() : '-inf'} to ${opts.end ? opts.end.toISOString() : '+inf'}`
        );
      }
      console.log('[INFO] No CSV file was written.');
      return 0;
    }

    console.log(`Exported records : ${result.count}`);
    console.log(`Device filter    : deviceId="${HARDWARE_DEVICE_ID}", source="${HARDWARE_SOURCE}"`);
    console.log(`Date range (UTC) : ${result.firstTimestamp} -> ${result.lastTimestamp}`);
    console.log(`Saved CSV path   : ${result.outputPath}`);
    return 0;
  } catch (err) {
    console.error(`[ERROR] Export failed: ${sanitizeErrorMessage(err)}`);
    return 1;
  } finally {
    const client = getClient();
    if (client) {
      try {
        await client.close();
      } catch (_) {}
    }
  }
}

if (require.main === module) {
  main().then((code) => {
    process.exitCode = code;
  });
}

module.exports = {
  HARDWARE_DEVICE_ID,
  HARDWARE_SOURCE,
  CSV_COLUMNS,
  parseCliArgs,
  buildHardwareFilter,
  exportHardwareReadings,
  sanitizeErrorMessage,
};
