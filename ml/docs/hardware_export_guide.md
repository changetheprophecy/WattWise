# WattWise — Simulator Control & Hardware Telemetry Export Guide

This guide explains how to keep simulated data disabled during real hardware captures and how to safely export complete real-hardware telemetry sessions from MongoDB Atlas to CSV.

---

## 1. Simulator Configuration (`ENABLE_SIMULATOR`)

The backend simulator (`backend/src/services/simulationService.js`) is **disabled by default** (`ENABLE_SIMULATOR` unset or `false`) so real ESP32 captures are never mixed with simulated readings.

### Disable Simulator (Default / Real Hardware Capture)
- Leave `ENABLE_SIMULATOR` unset or explicitly set in `backend/.env`:
  ```env
  ENABLE_SIMULATOR=false
  ```
- When disabled:
  - `backend/server.js` skips automatic simulator startup (`initSimulation()`).
  - `GET /api/simulation` and `GET /api/simulation/status` report `enabled: false` without starting timers or writing to MongoDB.
  - `GET /api/readings/latest` does not fall back to simulated readings.

### Enable Simulator Explicitly (Demos Without Physical Hardware)
- Set `ENABLE_SIMULATOR=true` in `backend/.env` or inline for a single session:
  ```powershell
  $env:ENABLE_SIMULATOR="true"; node backend/server.js
  ```
- Remember to reset `ENABLE_SIMULATOR=false` before starting any real hardware experiment.

---

## 2. Exporting Real Hardware Readings (`export-hardware-readings.js`)

Use the read-only MongoDB cursor exporter at [export-hardware-readings.js](file:///d:/WattWise/backend/scripts/export-hardware-readings.js) instead of `GET /api/readings/history` (which caps results at `500` rows).

### Exporter Guarantees
- **Read-only:** Connects using `backend/src/config/db.js` (`backend/.env` credentials, never printed) and only executes `.find(...).sort({ timestamp: 1, _id: 1 })` via a MongoDB cursor.
- **No 500-record limit:** Streams all matching records chronologically regardless of session length.
- **Strict hardware isolation:** Always filters by `deviceId = "wattwise-esp32"` **and** `source = "hardware"`.
- **Metadata preservation:** Exports `timestamp, deviceId, sampleId, source, pzemConnected, deviceConnected, voltage, current, power, energy, powerFactor, frequency` when present (leaving missing optional fields blank rather than fabricating defaults).
- **Dataset protection:** Refuses to overwrite `ml/datasets/raw/hardware_readings.csv` or any existing CSV unless `--overwrite` is explicitly passed for a non-baseline path.

### Example Command (UTC Time Window)

```powershell
node D:\WattWise\backend\scripts\export-hardware-readings.js `
  --start 2026-12-15T14:00:00Z `
  --end 2026-12-15T16:30:00Z `
  --output D:\WattWise\ml\datasets\raw\capture_20261215.csv
```

### CLI Options
- `--output <path>` *(required)*: Destination CSV path (for example under `D:\WattWise\ml\datasets\raw\`).
- `--start <ISO_UTC>` *(optional)*: Inclusive UTC start timestamp (`$gte`).
- `--end <ISO_UTC>` *(optional)*: Inclusive UTC end timestamp (`$lte`).
- `--overwrite` *(optional)*: Allow overwriting an existing target file (never allowed on `hardware_readings.csv`).

---

## 3. Incoming Telemetry Metadata & Validation Notes (`POST /api/readings`)

- When `sampleId` (non-empty string `1–128` chars) or `deviceConnected` (`boolean`) are sent by hardware in `POST /api/readings`, they are validated and persisted directly to MongoDB; when omitted, they are **not** fabricated.
- **Frequency validation:** Optional `frequency` continues to require finite AC utility values within `40–70 Hz` (consistent with observed real grid readings `49.7–50.1 Hz`). Zero-frequency validation relaxation was intentionally **not** added without verified hardware evidence requiring it.

---

## 4. Next Step: Synchronizing Labels

Once raw telemetry is exported to `ml/datasets/raw/<capture>.csv`, follow [data_labelling_guide.md](file:///d:/WattWise/ml/docs/data_labelling_guide.md) to join it with your UTC `appliance_state_events.csv` log using `ml/src/label_hardware_readings.py`.
