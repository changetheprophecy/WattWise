const express = require('express');
const { ObjectId } = require('mongodb');

const {
  isDatabaseConnected,
  getReadingsCollection,
} = require('../config/db');
const {
  resolveTariffRate,
  calculateConsumptionSummary,
  aggregateReadings,
} = require('../services/energyCalculationService');

const router = express.Router();

/**
 * Middleware: Verifies database connectivity before processing DB operations.
 * Returns HTTP 503 instead of crashing the server process when MongoDB is temporarily disconnected.
 */
function requireDatabase(req, res, next) {
  if (!isDatabaseConnected()) {
    return res.status(503).json({
      success: false,
      code: 'DATABASE_UNAVAILABLE',
      message: 'Database service is temporarily unavailable. The server is attempting to reconnect.',
    });
  }
  next();
}

/**
 * Validates incoming sensor reading payload from ESP32 or test client.
 * Returns an array of validation error strings, or an empty array if valid.
 */
function validateReadingPayload(body) {
  const errors = [];

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return ['Request body must be a JSON object containing sensor reading fields.'];
  }

  const {
    deviceId,
    sampleId,
    voltage,
    current,
    power,
    energy,
    powerFactor,
    frequency,
    timestamp,
    bulbOn,
    pzemConnected,
    deviceConnected,
    source,
  } = body;

  // 1. deviceId: Required non-empty string (2-64 chars)
  if (!deviceId || typeof deviceId !== 'string' || deviceId.trim().length < 2 || deviceId.trim().length > 64) {
    errors.push('deviceId is required and must be a string between 2 and 64 characters.');
  }

  // 2. voltage: Required finite number between 0 and 500 V (RMS AC)
  if (voltage === undefined || typeof voltage !== 'number' || !Number.isFinite(voltage) || voltage < 0 || voltage > 500) {
    errors.push('voltage is required and must be a finite number between 0 and 500 (Volts).');
  }

  // 3. current: Required finite number between 0 and 100 A
  if (current === undefined || typeof current !== 'number' || !Number.isFinite(current) || current < 0 || current > 100) {
    errors.push('current is required and must be a finite number between 0 and 100 (Amperes).');
  }

  // 4. power: Required finite number between 0 and 50000 W
  if (power === undefined || typeof power !== 'number' || !Number.isFinite(power) || power < 0 || power > 50000) {
    errors.push('power is required and must be a finite number between 0 and 50000 (Watts).');
  }

  // 5. energy: Required finite number >= 0 (cumulative kWh)
  if (energy === undefined || typeof energy !== 'number' || !Number.isFinite(energy) || energy < 0) {
    errors.push('energy is required and must be a non-negative finite number (cumulative kWh).');
  }

  // 6. powerFactor: Required finite number between 0.0 and 1.0
  if (powerFactor === undefined || typeof powerFactor !== 'number' || !Number.isFinite(powerFactor) || powerFactor < 0 || powerFactor > 1) {
    errors.push('powerFactor is required and must be a finite number between 0.0 and 1.0.');
  }

  // 7. frequency (Optional PZEM-004T field): between 40 and 70 Hz
  if (frequency !== undefined && (typeof frequency !== 'number' || !Number.isFinite(frequency) || frequency < 40 || frequency > 70)) {
    errors.push('frequency, if provided, must be a finite number between 40 and 70 (Hz).');
  }

  // 8. timestamp (Optional): must parse to a valid date if provided
  if (timestamp !== undefined) {
    const parsed = new Date(timestamp);
    if (isNaN(parsed.getTime())) {
      errors.push('timestamp, if provided, must be a valid ISO 8601 date string.');
    }
  }

  // 9. bulbOn (Optional): must be a boolean if provided
  if (bulbOn !== undefined && typeof bulbOn !== 'boolean') {
    errors.push('bulbOn, if provided, must be a boolean (true or false).');
  }

  // 10. pzemConnected (Optional): must be a boolean if provided
  if (pzemConnected !== undefined && typeof pzemConnected !== 'boolean') {
    errors.push('pzemConnected, if provided, must be a boolean (true or false).');
  }

  // 11. source (Optional): must be a string between 1 and 64 characters if provided
  if (source !== undefined && (typeof source !== 'string' || source.trim().length === 0 || source.trim().length > 64)) {
    errors.push('source, if provided, must be a string between 1 and 64 characters.');
  }

  // 12. sampleId (Optional): must be a non-empty string (1-128 chars) if provided
  if (sampleId !== undefined && (typeof sampleId !== 'string' || sampleId.trim().length === 0 || sampleId.trim().length > 128)) {
    errors.push('sampleId, if provided, must be a non-empty string between 1 and 128 characters.');
  }

  // 13. deviceConnected (Optional): must be a boolean if provided
  if (deviceConnected !== undefined && typeof deviceConnected !== 'boolean') {
    errors.push('deviceConnected, if provided, must be a boolean (true or false).');
  }

  return errors;
}

/**
 * POST /api/readings
 * Ingests a new standardized sensor reading from ESP32 + PZEM-004T.
 */
router.post('/', requireDatabase, async (req, res) => {
  try {
    const validationErrors = validateReadingPayload(req.body);
    if (validationErrors.length > 0) {
      return res.status(400).json({
        success: false,
        code: 'INVALID_READING_PAYLOAD',
        message: 'Invalid sensor reading payload.',
        errors: validationErrors,
      });
    }

    const {
      deviceId,
      sampleId,
      voltage,
      current,
      power,
      energy,
      powerFactor,
      frequency,
      timestamp,
      bulbOn,
      pzemConnected,
      deviceConnected,
      source,
    } = req.body;

    const readingTimestamp = timestamp ? new Date(timestamp) : new Date();

    const standardizedReading = {
      deviceId: deviceId.trim(),
      voltage: Math.round(Number(voltage) * 10) / 10,
      current: Math.round(Number(current) * 10000) / 10000,
      power: Math.round(Number(power) * 10) / 10,
      energy: Math.round(Number(energy) * 1000000) / 1000000,
      powerFactor: Math.round(Number(powerFactor) * 100) / 100,
      timestamp: readingTimestamp,
    };

    if (sampleId !== undefined) {
      standardizedReading.sampleId = sampleId.trim();
    }

    if (frequency !== undefined) {
      standardizedReading.frequency = Math.round(Number(frequency) * 10) / 10;
    }

    if (bulbOn !== undefined) {
      standardizedReading.bulbOn = Boolean(bulbOn);
    } else {
      standardizedReading.bulbOn = standardizedReading.power > 0;
    }

    if (pzemConnected !== undefined) {
      standardizedReading.pzemConnected = Boolean(pzemConnected);
    }

    if (deviceConnected !== undefined) {
      standardizedReading.deviceConnected = Boolean(deviceConnected);
    }

    if (source !== undefined) {
      standardizedReading.source = String(source).trim();
    }

    const readingsCollection = getReadingsCollection();
    const result = await readingsCollection.insertOne(standardizedReading);

    return res.status(201).json({
      success: true,
      message: 'Reading saved successfully',
      data: {
        _id: result.insertedId,
        ...standardizedReading,
      },
    });
  } catch (error) {
    console.error('[READINGS INGESTION ERROR]', error);
    return res.status(500).json({
      success: false,
      code: 'SERVER_ERROR',
      message: 'Failed to save sensor reading.',
    });
  }
});

/**
 * GET /api/readings/latest
 * Retrieves the most recent sensor reading from the database.
 * Prioritizes the official deviceId (WattWise-ESP32-01).
 * Resiliently falls back to the live simulation cache if MongoDB is empty or reconnecting.
 */
router.get('/latest', async (req, res) => {
  try {
    const { deviceId } = req.query;
    let reading = null;

    if (isDatabaseConnected()) {
      const readingsCollection = getReadingsCollection();

      if (typeof deviceId === 'string' && deviceId.trim().length > 0 && deviceId.trim() !== '*') {
        // 1. Explicit deviceId requested
        reading = await readingsCollection.findOne(
          { deviceId: deviceId.trim() },
          { sort: { timestamp: -1, _id: -1 } }
        );
      } else {
        // 2. Default preference to official deviceId 'WattWise-ESP32-01'
        const defaultDevice = process.env.DEFAULT_DEVICE_ID || 'WattWise-ESP32-01';
        reading = await readingsCollection.findOne(
          { deviceId: defaultDevice },
          { sort: { timestamp: -1, _id: -1 } }
        );

        // 3. Fallback to any latest reading if official device has no documents yet
        if (!reading) {
          reading = await readingsCollection.findOne(
            {},
            { sort: { timestamp: -1, _id: -1 } }
          );
        }
      }
    }

    // Resilient fallback to active simulation service ONLY when ENABLE_SIMULATOR=true
    if (!reading) {
      try {
        const { getSimulationStatus, isSimulatorEnabled } = require('../services/simulationService');
        if (isSimulatorEnabled()) {
          const sim = await getSimulationStatus();
          if (sim && sim.reading) {
            reading = sim.reading;
          }
        }
      } catch (_) {}
    }

    if (!reading) {
      return res.status(404).json({
        success: false,
        code: 'NO_READINGS_FOUND',
        message: 'No readings available yet',
      });
    }

    return res.json({
      success: true,
      data: reading,
    });
  } catch (error) {
    console.error('[GET LATEST READING ERROR]', error);
    return res.status(500).json({
      success: false,
      code: 'SERVER_ERROR',
      message: 'Failed to fetch latest reading.',
    });
  }
});

/**
 * GET /api/readings/history
 * Retrieves historical readings with configurable date range, limits, and chart aggregation.
 */
router.get('/history', requireDatabase, async (req, res) => {
  try {
    const { deviceId, limit, from, to, startDate, endDate, tariff, aggregate } = req.query;

    const filter = {};

    // 1. Filter by deviceId
    if (typeof deviceId === 'string' && deviceId.trim().length > 0) {
      filter.deviceId = deviceId.trim();
    }

    // 2. Filter by date range (supports 'from'/'to' or 'startDate'/'endDate')
    const rangeStart = from || startDate;
    const rangeEnd = to || endDate;

    if (rangeStart || rangeEnd) {
      filter.timestamp = {};

      if (rangeStart) {
        const parsedStart = new Date(rangeStart);
        if (isNaN(parsedStart.getTime())) {
          return res.status(400).json({
            success: false,
            code: 'INVALID_DATE_FORMAT',
            message: 'Invalid starting date format. Provide a valid ISO 8601 date string.',
          });
        }
        filter.timestamp.$gte = parsedStart;
      }

      if (rangeEnd) {
        const parsedEnd = new Date(rangeEnd);
        if (isNaN(parsedEnd.getTime())) {
          return res.status(400).json({
            success: false,
            code: 'INVALID_DATE_FORMAT',
            message: 'Invalid ending date format. Provide a valid ISO 8601 date string.',
          });
        }
        filter.timestamp.$lte = parsedEnd;
      }
    }

    // 3. Limit validation (default 50, maximum 500)
    const DEFAULT_LIMIT = 50;
    const MAX_LIMIT = 500;
    let parsedLimit = DEFAULT_LIMIT;

    if (limit !== undefined) {
      const isPositiveInt = typeof limit === 'string' && /^[1-9]\d*$/.test(limit.trim());
      if (isPositiveInt) {
        parsedLimit = Math.min(parseInt(limit.trim(), 10), MAX_LIMIT);
      }
    }

    const readingsCollection = getReadingsCollection();

    // Query sorted newest first for limiting, then reverse to chronological order
    const readings = await readingsCollection
      .find(filter)
      .sort({ timestamp: -1, _id: -1 })
      .limit(parsedLimit)
      .toArray();

    readings.reverse();

    // 4. Calculate energy consumption and cost summary
    const tariffRate = resolveTariffRate(tariff);
    const summary = calculateConsumptionSummary(readings, { tariffRate });

    // 5. Optional time-series aggregation for weekly/monthly charts
    let aggregated = undefined;
    if (aggregate === 'hourly' || aggregate === 'daily') {
      aggregated = aggregateReadings(readings, aggregate, tariffRate);
    }

    return res.json({
      success: true,
      count: readings.length,
      tariffRate: summary.tariffRate,
      summary,
      data: readings,
      ...(aggregated ? { aggregated } : {}),
    });
  } catch (error) {
    console.error('[GET READINGS HISTORY ERROR]', error);
    return res.status(500).json({
      success: false,
      code: 'SERVER_ERROR',
      message: 'Failed to fetch readings history.',
    });
  }
});

/**
 * POST /api/readings/simulate
 * Development test mechanism to generate realistic simulated readings without physical hardware.
 */
router.post('/simulate', requireDatabase, async (req, res) => {
  try {
    const {
      deviceId = 'ESP32_WATTWISE_DEV',
      profile = 'appliance_cycle',
      count = 1,
      intervalSeconds = 60,
    } = req.body || {};

    const safeCount = Math.min(Math.max(1, parseInt(count, 10) || 1), 100);
    const readingsCollection = getReadingsCollection();

    // Fetch latest reading to make cumulative energy realistic
    const lastDoc = await readingsCollection.findOne(
      { deviceId },
      { sort: { timestamp: -1 } }
    );
    let baseEnergy = lastDoc ? Number(lastDoc.energy) || 10.0 : 10.0;

    const createdReadings = [];
    const now = Date.now();

    for (let i = 0; i < safeCount; i++) {
      // Calculate realistic metrics based on load profile
      let voltage = 218 + Math.random() * 6; // 218 - 224 V typical AC mains
      let current, power, powerFactor;

      if (profile === 'idle') {
        current = 0.05 + Math.random() * 0.03;
        power = current * voltage * 0.65;
        powerFactor = 0.65;
      } else if (profile === 'heavy') {
        // e.g. Electric Kettle / Microwave (~1500W - 2000W resistive)
        current = 6.5 + Math.random() * 2.0;
        power = current * voltage * 0.98;
        powerFactor = 0.98;
      } else {
        // Default: Refrigerator / TV mixed dynamic cycle
        const isCompressorOn = (i % 3 !== 0);
        current = isCompressorOn ? 1.1 + Math.random() * 0.4 : 0.1;
        powerFactor = isCompressorOn ? 0.88 + Math.random() * 0.08 : 0.70;
        power = current * voltage * powerFactor;
      }

      // Energy delta = (power in kW) * (time in hours)
      const deltaKWh = (power / 1000) * (intervalSeconds / 3600);
      baseEnergy += deltaKWh;

      const readingTime = new Date(now - (safeCount - 1 - i) * intervalSeconds * 1000);

      const doc = {
        deviceId: String(deviceId).trim(),
        voltage: Math.round(voltage * 10) / 10,
        current: Math.round(current * 100) / 100,
        power: Math.round(power * 10) / 10,
        energy: Math.round(baseEnergy * 1000) / 1000,
        powerFactor: Math.round(powerFactor * 100) / 100,
        frequency: 50.0,
        timestamp: readingTime,
      };

      createdReadings.push(doc);
    }

    await readingsCollection.insertMany(createdReadings);

    return res.status(201).json({
      success: true,
      message: `Successfully simulated ${createdReadings.length} reading(s).`,
      count: createdReadings.length,
      data: createdReadings,
    });
  } catch (error) {
    console.error('[SIMULATE READINGS ERROR]', error);
    return res.status(500).json({
      success: false,
      code: 'SERVER_ERROR',
      message: 'Failed to generate simulated readings.',
    });
  }
});

module.exports = router;
