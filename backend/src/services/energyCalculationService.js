/**
 * Energy Calculation Service for WattWise
 *
 * Provides standardized electricity consumption, cost estimation, and aggregation functions.
 * Keeps electricity tariffs fully configurable via environment variables, runtime parameters,
 * or user preferences (never hardcoded as an assumed fixed official tariff).
 */

// Configurable default tariff rate (e.g. BDT/kWh or local currency) from environment or default
const DEFAULT_TARIFF_RATE = Number(process.env.TARIFF_RATE) || 8.63;

// Carbon intensity factor (standard average: ~0.50 kg CO2 per kWh)
const CO2_FACTOR_KG_PER_KWH = Number(process.env.CO2_FACTOR_KG_PER_KWH) || 0.5;

/**
 * Resolves the applicable tariff rate, giving precedence to:
 * 1. Runtime override parameter (customTariffRate)
 * 2. Environment variable (process.env.TARIFF_RATE)
 * 3. Default fallback (8.63)
 */
function resolveTariffRate(customTariffRate) {
  if (customTariffRate !== undefined && customTariffRate !== null) {
    const parsed = Number(customTariffRate);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return parsed;
    }
  }
  return DEFAULT_TARIFF_RATE;
}

/**
 * Calculates estimated electricity cost for a given kWh energy consumption.
 *
 * @param {number} energyKWh - Energy consumed in kilowatt-hours
 * @param {number} [customTariffRate] - Optional custom tariff rate per kWh
 * @returns {number} Estimated electricity cost rounded to 2 decimal places
 */
function calculateCost(energyKWh, customTariffRate) {
  const energy = Number(energyKWh);
  if (!Number.isFinite(energy) || energy <= 0) {
    return 0.0;
  }
  const tariff = resolveTariffRate(customTariffRate);
  const cost = energy * tariff;
  return Math.round(cost * 100) / 100;
}

/**
 * Calculates estimated CO2 emissions in kilograms for a given kWh consumption.
 *
 * @param {number} energyKWh - Energy consumed in kilowatt-hours
 * @returns {number} Estimated CO2 in kg rounded to 3 decimal places
 */
function calculateCarbonEmissions(energyKWh) {
  const energy = Number(energyKWh);
  if (!Number.isFinite(energy) || energy <= 0) {
    return 0.0;
  }
  const emissions = energy * CO2_FACTOR_KG_PER_KWH;
  return Math.round(emissions * 1000) / 1000;
}

/**
 * Computes comprehensive energy consumption and cost summary for an array of readings.
 * Handles cumulative PZEM-004T energy counter behavior and counter resets safely.
 *
 * @param {Array<Object>} readings - Array of sensor readings (chronologically ordered)
 * @param {Object} [options]
 * @param {number} [options.tariffRate] - Optional custom tariff override
 * @returns {Object} Structured summary metrics
 */
function calculateConsumptionSummary(readings = [], options = {}) {
  const tariffRate = resolveTariffRate(options.tariffRate);

  if (!Array.isArray(readings) || readings.length === 0) {
    return {
      readingCount: 0,
      totalEnergyKWh: 0.0,
      estimatedCost: 0.0,
      tariffRate,
      peakPowerWatts: 0.0,
      minPowerWatts: 0.0,
      avgPowerWatts: 0.0,
      avgVoltage: 0.0,
      avgCurrent: 0.0,
      avgPowerFactor: 0.0,
      co2EmissionsKg: 0.0,
      firstTimestamp: null,
      lastTimestamp: null,
    };
  }

  let totalPower = 0;
  let totalVoltage = 0;
  let totalCurrent = 0;
  let totalPF = 0;
  let peakPower = -Infinity;
  let minPower = Infinity;

  for (const r of readings) {
    const p = Number(r.power) || 0;
    const v = Number(r.voltage) || 0;
    const i = Number(r.current) || 0;
    const pf = Number(r.powerFactor) || 0;

    totalPower += p;
    totalVoltage += v;
    totalCurrent += i;
    totalPF += pf;

    if (p > peakPower) peakPower = p;
    if (p < minPower) minPower = p;
  }

  const count = readings.length;
  const avgPower = count > 0 ? Math.round((totalPower / count) * 10) / 10 : 0;
  const avgVoltage = count > 0 ? Math.round((totalVoltage / count) * 10) / 10 : 0;
  const avgCurrent = count > 0 ? Math.round((totalCurrent / count) * 100) / 100 : 0;
  const avgPowerFactor = count > 0 ? Math.round((totalPF / count) * 100) / 100 : 0;

  // Calculate total consumed energy (kWh)
  // For PZEM-004T, energy field is cumulative lifetime/session kWh
  let totalEnergyKWh = 0;
  if (readings.length === 1) {
    totalEnergyKWh = Number(readings[0].energy) || 0;
  } else {
    const firstEnergy = Number(readings[0].energy) || 0;
    const lastEnergy = Number(readings[readings.length - 1].energy) || 0;

    if (lastEnergy >= firstEnergy) {
      // Normal cumulative delta
      totalEnergyKWh = Math.round((lastEnergy - firstEnergy) * 1000) / 1000;
    } else {
      // Counter was reset during observation: sum contiguous deltas
      let deltaSum = 0;
      for (let i = 1; i < readings.length; i++) {
        const prev = Number(readings[i - 1].energy) || 0;
        const curr = Number(readings[i].energy) || 0;
        if (curr >= prev) {
          deltaSum += curr - prev;
        } else {
          deltaSum += curr; // new cycle after reset
        }
      }
      totalEnergyKWh = Math.round(deltaSum * 1000) / 1000;
    }
  }

  const estimatedCost = calculateCost(totalEnergyKWh, tariffRate);
  const co2EmissionsKg = calculateCarbonEmissions(totalEnergyKWh);

  const firstTimestamp = readings[0].timestamp || null;
  const lastTimestamp = readings[readings.length - 1].timestamp || null;

  return {
    readingCount: count,
    totalEnergyKWh,
    estimatedCost,
    tariffRate,
    peakPowerWatts: peakPower === -Infinity ? 0.0 : Math.round(peakPower * 10) / 10,
    minPowerWatts: minPower === Infinity ? 0.0 : Math.round(minPower * 10) / 10,
    avgPowerWatts: avgPower,
    avgVoltage,
    avgCurrent,
    avgPowerFactor,
    co2EmissionsKg,
    firstTimestamp,
    lastTimestamp,
  };
}

/**
 * Aggregates sensor readings into time buckets (e.g. 'hourly' or 'daily')
 * for mobile charts (weekly & monthly consumption views).
 *
 * @param {Array<Object>} readings - Chronologically ordered readings
 * @param {'hourly'|'daily'} interval - Aggregation bucket size
 * @param {number} [customTariffRate] - Optional custom tariff override
 * @returns {Array<Object>} Aggregated time series buckets
 */
function aggregateReadings(readings = [], interval = 'daily', customTariffRate) {
  if (!Array.isArray(readings) || readings.length === 0) {
    return [];
  }

  const tariffRate = resolveTariffRate(customTariffRate);
  const buckets = new Map();

  for (const r of readings) {
    const date = new Date(r.timestamp);
    if (isNaN(date.getTime())) continue;

    let key;
    if (interval === 'hourly') {
      // Format: YYYY-MM-DDTHH:00
      key = date.toISOString().substring(0, 13) + ':00:00.000Z';
    } else {
      // Default: daily (YYYY-MM-DD)
      key = date.toISOString().substring(0, 10);
    }

    if (!buckets.has(key)) {
      buckets.set(key, []);
    }
    buckets.get(key).push(r);
  }

  const result = [];
  for (const [timeKey, bucketReadings] of buckets.entries()) {
    const summary = calculateConsumptionSummary(bucketReadings, { tariffRate });
    result.push({
      timeKey,
      readingCount: summary.readingCount,
      energyKWh: summary.totalEnergyKWh,
      estimatedCost: summary.estimatedCost,
      avgPowerWatts: summary.avgPowerWatts,
      peakPowerWatts: summary.peakPowerWatts,
      avgVoltage: summary.avgVoltage,
      avgCurrent: summary.avgCurrent,
      avgPowerFactor: summary.avgPowerFactor,
      co2EmissionsKg: summary.co2EmissionsKg,
    });
  }

  return result;
}

module.exports = {
  DEFAULT_TARIFF_RATE,
  CO2_FACTOR_KG_PER_KWH,
  resolveTariffRate,
  calculateCost,
  calculateCarbonEmissions,
  calculateConsumptionSummary,
  aggregateReadings,
};
