const { getReadingsCollection, isDatabaseConnected } = require('../config/db');

const DEVICE_ID = 'WattWise-ESP32-01';
const TICK_INTERVAL_MS = 5000;

let cumulativeEnergy = 0.0;
let lastTickTime = null;
let simulationInterval = null;
let isInitialized = false;
let isRestoredFromDb = false;
let latestReadingCache = null;
let tickCount = 0;

/**
 * Generates stable and technically consistent electrical telemetry for a 10W, 60Hz AC bulb:
 *   - Active Power (P): 9.9 - 10.0 W (nominal ~9.96 W, smooth sinusoidal micro-variance)
 *   - AC Voltage (V): 229.0 - 231.0 V (nominal 230.0 V, stable grid voltage)
 *   - Power Factor (PF): 0.99 (nearly constant)
 *   - Load Current (I): I = P / (V * PF) (~0.0435 - 0.0440 A, strictly mathematically coupled)
 *   - AC Frequency (F): 59.9 - 60.1 Hz (nominal 60.0 Hz, tiny realistic jitter)
 *   - Cumulative Energy: Delta kWh = P * elapsedSeconds / 3,600,000 (strictly monotonic)
 */
function generateTelemetryReading(elapsedSeconds = 0) {
  tickCount++;

  // 1. Grid Voltage: target 230 V, stable between 229.0 and 231.0 V
  const voltOffset = (Math.sin(tickCount * 0.2) * 0.6) + (Math.sin(tickCount * 0.47) * 0.2);
  let voltage = 230.0 + voltOffset;
  if (voltage < 229.0) voltage = 229.0;
  if (voltage > 231.0) voltage = 231.0;
  voltage = Math.round(voltage * 10) / 10;

  // 2. Active Power: target 10.0 W, stable, approximately 9.9 - 10.0 W (smooth micro-drift)
  const powerOffset = (Math.cos(tickCount * 0.25) * 0.04) + (Math.sin(tickCount * 0.53) * 0.015);
  let power = 9.96 + powerOffset;
  if (power < 9.90) power = 9.90;
  if (power > 10.00) power = 10.00;
  power = Math.round(power * 100) / 100;

  // 3. Power Factor: target 0.99 (nearly constant)
  const powerFactor = 0.99;

  // 4. Load Current: strictly derived from AC formula I = P / (V * PF)
  let current = power / (voltage * powerFactor);
  current = Math.round(current * 10000) / 10000;

  // 5. Utility Grid Frequency: target 60 Hz, micro-variation between 59.9 and 60.1 Hz
  const freqOffsets = [0.0, 0.1, 0.0, -0.1, 0.0, 0.1];
  const freqOffset = freqOffsets[Math.abs(tickCount) % freqOffsets.length];
  let frequency = 60.0 + freqOffset;
  if (frequency < 59.9) frequency = 59.9;
  if (frequency > 60.1) frequency = 60.1;
  frequency = Math.round(frequency * 10) / 10;

  // 6. Cumulative energy accumulation (kWh) based on actual elapsed time
  if (elapsedSeconds > 0) {
    const deltaKWh = (power * elapsedSeconds) / 3600000.0;
    cumulativeEnergy += deltaKWh;
  }

  const reading = {
    deviceId: DEVICE_ID,
    voltage,
    current,
    power,
    energy: Math.round(cumulativeEnergy * 1000000) / 1000000,
    powerFactor,
    frequency,
    source: 'simulated',
    timestamp: new Date(),
  };

  latestReadingCache = reading;
  return reading;
}

/**
 * Restores cumulative energy from MongoDB if available and not yet synchronized.
 */
async function syncCumulativeEnergyFromDatabase() {
  if (!isDatabaseConnected()) return false;
  try {
    const collection = getReadingsCollection();
    const latestDoc = await collection.findOne(
      { deviceId: DEVICE_ID },
      { sort: { timestamp: -1, _id: -1 } }
    );
    if (latestDoc && typeof latestDoc.energy === 'number' && latestDoc.energy >= 0) {
      if (latestDoc.energy > cumulativeEnergy) {
        cumulativeEnergy = latestDoc.energy;
      }
      latestReadingCache = latestDoc;
      isRestoredFromDb = true;
      return true;
    }
  } catch (err) {
    console.warn('[SIMULATION] Could not query latest reading from MongoDB:', err.message);
  }
  return false;
}

/**
 * Persists a reading document to the MongoDB readings collection if connected.
 */
async function saveReadingToDatabase(reading) {
  if (!isDatabaseConnected()) return null;
  try {
    // If not yet synced with DB (e.g. initial connection established after startup), sync once
    if (!isRestoredFromDb) {
      await syncCumulativeEnergyFromDatabase();
      reading.energy = Math.round(cumulativeEnergy * 1000000) / 1000000;
    }

    const collection = getReadingsCollection();
    const result = await collection.insertOne(reading);
    return { ...reading, _id: result.insertedId };
  } catch (err) {
    console.error('[SIMULATION] Failed to save reading to database:', err.message);
    return null;
  }
}

/**
 * Starts the continuous 5-second simulation ticker.
 * Automatically clears any existing interval to prevent duplicate or overlapping timers.
 */
function startSimulationLoop() {
  stopSimulationLoop();
  lastTickTime = Date.now();

  simulationInterval = setInterval(async () => {
    const now = Date.now();
    const elapsedSeconds = (now - lastTickTime) / 1000.0;
    lastTickTime = now;

    const reading = generateTelemetryReading(elapsedSeconds);
    await saveReadingToDatabase(reading);
  }, TICK_INTERVAL_MS);

  if (simulationInterval.unref) {
    simulationInterval.unref();
  }
}

/**
 * Stops the simulation ticker.
 */
function stopSimulationLoop() {
  if (simulationInterval) {
    clearInterval(simulationInterval);
    simulationInterval = null;
  }
}

/**
 * Returns true only when ENABLE_SIMULATOR is explicitly set to "true".
 * Safe default is false so real hardware captures are never contaminated.
 */
function isSimulatorEnabled() {
  const raw = process.env.ENABLE_SIMULATOR;
  return typeof raw === 'string' && raw.trim().toLowerCase() === 'true';
}

/**
 * Initializes continuous energy simulation from MongoDB or creates initial baseline document.
 * Does nothing unless ENABLE_SIMULATOR=true.
 */
async function initSimulation() {
  if (!isSimulatorEnabled()) {
    stopSimulationLoop();
    return { enabled: false };
  }

  if (isInitialized) {
    if (!isRestoredFromDb && isDatabaseConnected()) {
      await syncCumulativeEnergyFromDatabase();
    }
    return { enabled: true };
  }

  isInitialized = true;

  if (isDatabaseConnected()) {
    await syncCumulativeEnergyFromDatabase();
  }

  if (cumulativeEnergy <= 0) {
    cumulativeEnergy = 0.0001;
  }

  // Generate initial reading to prime the cache immediately
  const initialReading = generateTelemetryReading(0);
  if (isDatabaseConnected()) {
    await saveReadingToDatabase(initialReading);
  }

  lastTickTime = Date.now();
  startSimulationLoop();
  console.log(`[SIMULATION] Stabilized 10W, 60Hz telemetry active for ${DEVICE_ID}. Energy starts at ${cumulativeEnergy.toFixed(6)} kWh.`);
  return { enabled: true };
}

/**
 * Returns current continuous simulation status and latest reading.
 * When ENABLE_SIMULATOR is disabled, does not initialize or write simulated readings.
 */
async function getSimulationStatus() {
  if (!isSimulatorEnabled()) {
    return {
      enabled: false,
      deviceId: DEVICE_ID,
      reading: null,
    };
  }

  if (!isInitialized) {
    await initSimulation();
  }

  let reading = latestReadingCache;
  if (isDatabaseConnected()) {
    try {
      const collection = getReadingsCollection();
      const latestDoc = await collection.findOne(
        { deviceId: DEVICE_ID },
        { sort: { timestamp: -1, _id: -1 } }
      );
      if (latestDoc) {
        reading = latestDoc;
        if (typeof latestDoc.energy === 'number' && latestDoc.energy > cumulativeEnergy) {
          cumulativeEnergy = latestDoc.energy;
        }
      }
    } catch (_) {}
  }

  if (!reading) {
    reading = generateTelemetryReading(0);
  }

  return {
    enabled: true,
    deviceId: DEVICE_ID,
    power: reading.power,
    voltage: reading.voltage,
    current: reading.current,
    energy: reading.energy,
    powerFactor: reading.powerFactor,
    frequency: reading.frequency,
    source: reading.source,
    timestamp: reading.timestamp,
    reading,
  };
}

module.exports = {
  DEVICE_ID,
  isSimulatorEnabled,
  initSimulation,
  getSimulationStatus,
  generateTelemetryReading,
  stopSimulationLoop,
  startSimulationLoop,
  syncCumulativeEnergyFromDatabase,
};
