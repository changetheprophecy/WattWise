# WattWise ML — Phase 3.6 Pre-Capture Readiness Audit Report

**Project:** Single Point: IoT-Based Household Energy Monitoring and Appliance Identification Using Edge AI  
**Audit Scope:** Read-only readiness audit of backend ingestion/export, simulator isolation, event logging schema, and synchronization script (`ml/src/label_hardware_readings.py`)  
**Audit Date:** 2026-12-06  
**Target Hardware & Appliances:** ESP32 + PZEM-004T 100A CT (`deviceId: "wattwise-esp32"`), Light bulb, Diffuser, Table fan  

---

## Executive Verdict: **NO-GO (As-Is) → CONDITIONAL GO After Pre-Capture Fixes**

The offline labelling template, synchronization script (`label_hardware_readings.py`), unit tests, and capture protocol are in place, **but collecting multi-session real hardware data directly against the current backend and scripts as-is carries critical data-loss and labelling-failure risks**.

Specifically, **four confirmed blockers** must be resolved (or strictly mitigated via read-only DB export and full-row event logging) before starting hardware data collection:
1. Backend auto-simulation (`initSimulation()`) writes simulated readings to MongoDB Atlas every 5 seconds unconditionally on startup.
2. `GET /api/readings/history` enforces a hard `500`-record cap (~16.7 minutes at 2 s cadence) with no cursor pagination, and no MongoDB export script is committed yet.
3. Current `POST /api/readings` strips `sampleId` and `deviceConnected` on ingestion and rejects `frequency: 0` with HTTP `400`.
4. `label_hardware_readings.py` marks `state_change` and `phase_change` rows **`ambiguous`** unless **all four** state columns (`bulb_state`, `diffuser_state`, `fan_state`, `fan_speed`) are repeated on every event row.

---

## 1. Simulator Contamination Audit

### Findings (Observed in Code)
- **Automatic startup:** `startServer()` in [server.js](file:///d:/WattWise/backend/server.js#L73-L78) unconditionally calls `await initSimulation()` on boot. There is no environment toggle to disable simulation.
- **Periodic MongoDB writes:** [simulationService.js](file:///d:/WattWise/backend/src/services/simulationService.js#L127-L180) writes 1 initial reading on startup and then executes `saveReadingToDatabase()` every **5,000 ms (5 s)** inside `startSimulationLoop()`, inserting documents into the shared `readings` collection in MongoDB Atlas whenever the database is connected.
- **How simulated vs. real hardware readings are distinguished:**
  - Built-in backend simulator writes `deviceId: "WattWise-ESP32-01"` and `source: "simulated"` (`10 W`, `60 Hz`).
  - Existing real hardware captures in Atlas use `deviceId: "wattwise-esp32"`, `source: "hardware"`, and `pzemConnected: true`.
- **Contamination risk during real-data export:** **HIGH** if queries are unfiltered or if ESP32 firmware uses `"WattWise-ESP32-01"`:
  - Notice [WattWise_ESP32_Simulator.ino](file:///d:/WattWise/firmware/WattWise_ESP32_Simulator/WattWise_ESP32_Simulator.ino#L40) uses `"WattWise-ESP32-01"`. If physical hardware firmware ever used `"WattWise-ESP32-01"`, real and simulated packets would interleave inside the exact same `deviceId`.
  - Calling `GET /api/readings/history` without `?deviceId=wattwise-esp32` mixes simulated `WattWise-ESP32-01`, legacy `wattwise-esp32-demo`, and test-suite documents into the export.
  - Calling `GET /api/readings/latest` without `?deviceId=` defaults to `WattWise-ESP32-01` ([readingsRoutes.js](file:///d:/WattWise/backend/src/routes/readingsRoutes.js#L220)), hiding `wattwise-esp32` real readings.

### Recommended Isolation Procedure During Experiments
1. Keep physical ESP32 firmware configured strictly as `deviceId = "wattwise-esp32"` and `source = "hardware"` (never `"WattWise-ESP32-01"`).
2. Do **not** run `npm run simulate` (`backend/scripts/simulate-readings.js`) or `POST /api/readings/simulate` during any capture window.
3. On every telemetry export, filter strictly by **both** `deviceId: "wattwise-esp32"` **and** `source: "hardware"` **and** the UTC `[experiment_start, experiment_end]` range, then assert `source == "hardware"`, `deviceId == "wattwise-esp32"`, and `pzemConnected == True` on 100% of exported rows.
4. *(Recommended pre-capture code fix)* Gate `initSimulation()` behind an opt-in environment variable (e.g., `ENABLE_SIMULATION=true`) in `server.js` so running the backend for hardware capture writes zero simulated records to MongoDB Atlas.

---

## 2. Telemetry Export Audit

### Findings (Observed in [readingsRoutes.js](file:///d:/WattWise/backend/src/routes/readingsRoutes.js#L270-L365) & `backend/scripts/`)
- **500-record hard limit:** Confirmed. `GET /api/readings/history` enforces `DEFAULT_LIMIT = 50` and `MAX_LIMIT = 500` (lines `317–326`). At ~2-second hardware cadence (~30 readings/min), `500` records holds at most **~16.7 minutes** of data.
- **Silent truncation behavior on >500-row ranges:** Because the endpoint queries `.sort({ timestamp: -1, _id: -1 }).limit(parsedLimit)` before reversing (lines `331–337`), any date range containing `> 500` readings returns only the **latest 500** and silently drops earlier readings at the start of the window.
- **Date-range filtering:** Supported via `from`/`to` (or `startDate`/`endDate`), parsed as ISO 8601 UTC (`$gte` / `$lte`). Reliable **only** when the window holds `<= 500` documents. It does **not** filter by `source`.
- **Pagination / chunked export:**
  - **Offset/cursor pagination (`page`, `skip`, `cursor`):** Not supported by `/api/readings/history`.
  - **Chunked HTTP export:** Only possible manually via narrow `< 15 min` `[from, to]` slices, which risks duplicates on inclusive `$gte`/`$lte` boundaries or silent truncation if sampling accelerates.
- **Existing MongoDB export script:** **None.** `backend/scripts/` contains only `simulate-readings.js`; no committed raw-telemetry MongoDB export script exists in `backend/` or `ml/src/`.

### Safest Export Recommendation
Do **not** rely on `/api/readings/history` for multi-session ML captures. Instead, before Phase 4 capture, create a dedicated **read-only MongoDB export script** (reusing [db.js](file:///d:/WattWise/backend/src/config/db.js) with credentials kept strictly in `backend/.env`) that streams `.find({ deviceId: "wattwise-esp32", source: "hardware", timestamp: { $gte: start, $lte: end } }).sort({ timestamp: 1, _id: 1 }).toArray()` directly to `ml/datasets/raw/`, with no 500-row cap and post-export row-count verification against `countDocuments()`.

---

## 3. Telemetry Metadata Audit (`POST /api/readings` vs. MongoDB Documents)

### Comparison Table

| Field | In Historic Atlas `wattwise-esp32` Docs & `hardware_readings.csv` | Accepted & Persisted by Current `POST /api/readings`? | Notes / Findings |
|---|:---:|:---:|---|
| `timestamp` | Yes (Date UTC) | **Yes** | Server defaults to `new Date()` if omitted |
| `deviceId` | Yes (`wattwise-esp32`) | **Yes** | Required string (`2–64` chars) |
| `sampleId` | Yes (`<hex>-<seq>`) | **NO (Stripped)** | Discarded by `readingsRoutes.js` lines `133–175` |
| `source` | Yes (`hardware`) | Optional | Saved only if sent by firmware; omitted if absent |
| `pzemConnected` | Yes (`true`) | Optional | Saved only if sent by firmware; omitted if absent |
| `deviceConnected` | Yes (`true`) | **NO (Stripped)** | Discarded by `readingsRoutes.js` lines `133–175` |
| `voltage` | Yes | **Yes** | Required `0–500`, rounded to `0.1` V |
| `current` | Yes | **Yes** | Required `0–100`, rounded to `0.0001` A |
| `power` | Yes | **Yes** | Required `0–50000`, rounded to `0.1` W |
| `energy` | Yes | **Yes** | Required `>= 0`, rounded to `0.000001` kWh |
| `powerFactor` | Yes | **Yes** | Required `0.0–1.0`, rounded to `0.01` |
| `frequency` | Yes | **Conditional** | Optional, **rejected (HTTP 400)** if `< 40` or `> 70` Hz |

### Confirmed Metadata Limitations
1. **`sampleId` and `deviceConnected` are stripped by current `POST /api/readings`:** Historic `wattwise-esp32` documents contained both fields (and Phase 2 relied on `sampleId` prefixes to detect ESP32 reboots and dropped packets), but the current `readingsRoutes.js` whitelist drops them. New captures through this route will lack `sampleId` unless the route is updated first.
2. **No `experiment_id`, `session_id`, or appliance fields in MongoDB:** Any label fields included in telemetry payloads are stripped by `POST /api/readings` (which is fine if using external timestamped event logs, provided timestamps stay NTP-synced).
3. **`frequency = 0` rejection:** During OFF/idle captures or transient sensor read drops, if hardware sends `frequency: 0`, `validateReadingPayload` ([readingsRoutes.js](file:///d:/WattWise/backend/src/routes/readingsRoutes.js#L87-L89)) returns HTTP `400 INVALID_READING_PAYLOAD` and drops the reading.
4. **API responses vs. DB contents:** `POST /api/readings` returns `standardizedReading` (excluding stripped fields); `GET /api/readings/latest` falls back to `simulationService` if the DB query returns `null`.

---

## 4. Event Logging & Labelling Script Readiness Audit

Inspected [appliance_state_events.csv](file:///d:/WattWise/ml/datasets/templates/appliance_state_events.csv) and [label_hardware_readings.py](file:///d:/WattWise/ml/src/label_hardware_readings.py):

| Behavior Checked | Audit Result | Details & Risk |
|---|---|---|
| `session_start` initializes all appliance states | **PASS** | Works when all 4 state columns (`bulb_state`, `diffuser_state`, `fan_state`, `fan_speed`) are explicitly populated. |
| `state_change` updates only changed appliance & retains others | **FAIL (Limitation)** | `_extract_valid_states(row)` requires **all 4 state columns** on every `state_change` row. Leaving unchanged appliances blank marks the interval **`ambiguous`** (`missing_or_invalid_state_value`). |
| `phase_change` preserves current appliance states | **FAIL (Limitation)** | `phase_change` runs through the same `_extract_valid_states(row)` check. Leaving state columns blank on `phase_change` marks the interval **`ambiguous`**. |
| `session_end` closes session coverage | **PASS (with caveat)** | Explicitly closes the segment (`end_inclusive=True`), marking subsequent telemetry `unlabelled`. **Risk:** Forgetting `session_end` at the end of a file leaves the last segment open (`end_ns=None`), labelling all trailing telemetry. |
| Missing / contradictory events handled safely | **PASS** | Uncovered telemetry is marked `unlabelled` (`<NA>`); conflicting simultaneous events, missing values, and invalid fan combinations (`fan_state=0, fan_speed>0` or `fan_state=1, fan_speed=0`) are marked `ambiguous` (`<NA>`). **Minor edge case:** An orphan `state_change` or `phase_change` written after `session_end` without a `session_start` starts a new segment instead of raising an error. |
| Telemetry associated with `session_id` | **PASS (with caveat)** | Assigns the event log's `session_id` and `experiment_id` to rows inside `[session_start, session_end]`. Does not inspect telemetry `dt > 30 s` gaps automatically; downstream feature engineering must still re-check intra-session gaps. |
| Guard-band observations identifiable | **PASS** | Preserves all rows and flags `near_transition` (`bool`, default `±8.0 s` around `session_start`, `state_change`, `session_end`) plus `seconds_to_nearest_transition`. Downstream filtering must filter both `~near_transition` and `operating_phase == "steady_state"`. |

---

## 5. Practical Operator Capture Workflow

### Safety & Preparation
- Use the existing properly enclosed test outlet/power strip setup with qualified supervision where necessary; never modify or touch exposed mains wiring.
- Verify NTP UTC time synchronization on the logging laptop (`w32tm /query /status` or equivalent, target skew `< 1 s`).
- Copy [appliance_state_events.csv](file:///d:/WattWise/ml/datasets/templates/appliance_state_events.csv) to a dated event log (e.g., `ml/datasets/raw/events_YYYYMMDD.csv`).
- Ensure the ESP32 + PZEM-004T (`deviceId: "wattwise-esp32"`, `source: "hardware"`) is online and streaming at `~2 s` cadence, and record exact appliance nameplates (especially diffuser model and observed operating mode).

### Step-by-Step Session Execution
1. **Start Idle Baseline:** Leave all 3 appliances OFF (`0,0,0,0`). Record `session_start` in UTC (`timestamp_utc`), wait **3–5 minutes**, and verify stable baseline packets.
2. **Switch Transition & Startup Window:** Actuate a switch (or fan speed dial) safely on the enclosed setup, immediately log a `state_change` row with **all 4 state columns populated** and `operating_phase = startup_transient`.
3. **Transition to Steady State:** After **30 seconds**, log a `phase_change` row repeating **all 4 state columns** with `operating_phase = steady_state`. Hold steady for **4–5 minutes** (or **10–15 minutes** / 2–3 cycles for the diffuser).
4. **Repeat Across Combinations:** Continue `state_change` → `phase_change` steps across target combinations (`000`–`111` + fan speeds), or close each independent session cleanly with `session_end` before resting/reordering conditions.
5. **Always Close Session:** Log `session_end` immediately when stopping a capture block, and export raw telemetry for `[session_start - 1 min, session_end + 1 min]`.
6. **Run Synchronization & Validate:** Execute `label_hardware_readings.py`, verify `0` unexpected `ambiguous` rows, inspect `unlabelled` boundary counts, and save under `ml/datasets/processed/`.

### Illustrative Example Event Session *(Synthetic / Illustrative Only — Not Real Measurements)*

> **Notice:** The rows below are strictly **illustrative examples** demonstrating full-state encoding compatible with the current `label_hardware_readings.py`. They are **not** real hardware measurements.

```csv
timestamp_utc,experiment_id,session_id,event_type,bulb_state,diffuser_state,fan_state,fan_speed,operating_phase,notes
2026-12-15T14:00:00Z,EXP_ILLUSTRATIVE_01,S01_ILLUSTRATIVE,session_start,0,0,0,0,idle,Illustrative only: all appliances OFF baseline
2026-12-15T14:03:00Z,EXP_ILLUSTRATIVE_01,S01_ILLUSTRATIVE,state_change,1,0,0,0,startup_transient,Illustrative only: light bulb switched ON
2026-12-15T14:03:30Z,EXP_ILLUSTRATIVE_01,S01_ILLUSTRATIVE,phase_change,1,0,0,0,steady_state,Illustrative only: light bulb steady state
2026-12-15T14:08:00Z,EXP_ILLUSTRATIVE_01,S01_ILLUSTRATIVE,state_change,1,0,1,2,startup_transient,Illustrative only: table fan speed 2 added
2026-12-15T14:08:30Z,EXP_ILLUSTRATIVE_01,S01_ILLUSTRATIVE,phase_change,1,0,1,2,steady_state,Illustrative only: bulb + fan speed 2 steady state
2026-12-15T14:13:00Z,EXP_ILLUSTRATIVE_01,S01_ILLUSTRATIVE,state_change,0,0,0,0,idle,Illustrative only: all switched OFF cooldown check
2026-12-15T14:15:00Z,EXP_ILLUSTRATIVE_01,S01_ILLUSTRATIVE,session_end,0,0,0,0,ended,Illustrative only: end of session S01
```

---

## 6. Consolidated Risk Register & Recommended Fixes

| # | Risk / Limitation | Severity | Recommended Fix Before Phase 4 Capture |
|---|---|---|---|
| 1 | `server.js` runs `initSimulation()` unconditionally every 5 s | High | Gate `initSimulation()` behind `ENABLE_SIMULATION=true` (disabled by default during hardware capture) + strictly filter exports by `deviceId="wattwise-esp32"` and `source="hardware"`. |
| 2 | `GET /api/readings/history` caps at 500 records & no DB export script exists | High | Add a dedicated read-only MongoDB export script (`ml/src/export_hardware_readings.py` or Node helper) streaming full UTC windows without the 500-row limit. |
| 3 | `POST /api/readings` strips `sampleId` & `deviceConnected` and rejects `frequency: 0` | Medium | Preserve optional `sampleId` and `deviceConnected` in `readingsRoutes.js`, and allow `frequency === 0` when `power === 0` or `pzemConnected === false`. |
| 4 | `label_hardware_readings.py` rejects partial `state_change` / blank `phase_change` rows | High | Either update `label_hardware_readings.py` to inherit unchanged states during an open session (recommended), or strictly require all 4 state columns on every event row (as shown in Section 5). Also warn/error if trailing session lacks `session_end` or `state_change` precedes `session_start`. |
| 5 | Operator clock skew between manual switch log & backend server | Medium | Run NTP sync before capture and keep `±8.0 s` `near_transition` guard bands during steady-state dataset creation. |

---

## 7. Pre-Capture Checklist

- [ ] **Safety:** Enclosed mains test setup inspected; no exposed wiring modifications required.
- [ ] **Backend isolation:** Auto-simulation disabled during capture (or verified zero `WattWise-ESP32-01` contamination in filtered export).
- [ ] **Backend ingestion ready:** `POST /api/readings` preserves `sampleId`, `pzemConnected`, `deviceConnected`, `source` (and allows `frequency: 0` if idle/sensor drop occurs).
- [ ] **Export path ready:** Read-only MongoDB export script tested without hitting the 500-row `/history` limit and without printing secrets.
- [ ] **Labelling script behavior confirmed:** `label_hardware_readings.py` updated to support state inheritance on `state_change`/`phase_change` (or operator trained to repeat all 4 state columns on every row and always end with `session_end`).
- [ ] **Clock sync:** NTP UTC offset verified (`< 1 s`) on backend/logging host.
- [ ] **Hardware inventory logged:** Exact ratings recorded for Light bulb, Table fan (all speed levels), and Diffuser (exact model + observed operating cycle).
- [ ] **Firmware verification:** ESP32 confirmed posting `deviceId: "wattwise-esp32"`, `source: "hardware"`, `pzemConnected: true` every ~2 seconds.
