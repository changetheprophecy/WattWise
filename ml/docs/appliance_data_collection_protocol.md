# WattWise ML — Appliance Data Collection Protocol (Phase 3)

**Project:** Single Point: IoT-Based Household Energy Monitoring and Appliance Identification Using Edge AI  
**Hardware Node:** ESP32 + PZEM-004T 100A CT (`deviceId: "wattwise-esp32"`)  
**Status:** Preparation Only (No backend, firmware, or ML model changes made yet)

---

## 1. Research Objective

The goal of this phase is to establish a rigorous, repeatable, and leak-free data collection methodology for capturing **ground-truth-labelled real electrical telemetry** from a single monitoring point across three household appliances:

1. **Light bulb**
2. **Diffuser**
3. **Table fan** (including supported speed settings)

Prior exploration (`01_data_exploration.ipynb`) and audit/feature engineering (`02_feature_engineering.ipynb`) confirmed that the existing `1,163` hardware readings (`hardware_readings.csv`) contain **no appliance labels** and represent one steady-state condition (~5.05 W, PF ~0.62). Supervised classification and Non-Intrusive Load Monitoring (NILM) require labelled, multi-session recordings spanning all single-appliance, OFF/idle, and multi-appliance combinations.

---

## 2. Safety Guidelines & Hardware Setup

> **Safety Notice:** Do **not** modify electrical wiring or work directly with exposed mains conductors. All appliance switching and measurement captures must be performed using the existing, properly enclosed test outlet/power-strip setup with qualified supervision wherever necessary.

### Measurement Chain
- **Sensing Point:** Single enclosed AC measurement point via PZEM-004T (100A CT) connected to ESP32 (`deviceId: "wattwise-esp32"`).
- **Telemetry Cadence:** Maintain a uniform **~2.0-second** sampling interval (consistent with the existing hardware capture median of `2.022 s`).
- **Pre-Capture Hardware Inventory (Record Before Testing):**
  Before starting experiments, physically inspect and log the nameplate/mode details of each appliance in experiment metadata (`notes` or lab log):
  - **Light bulb:** Bulb type (LED / CFL / incandescent) and rated wattage.
  - **Table fan:** Brand/model, rated wattage, and number of discrete speed settings (`1`, `2`, `3`, etc.).
  - **Diffuser:** Exact model, rated power, and **actual operating modes** (e.g., continuous vs. intermittent mist timer, presence of heating element vs. ultrasonic transducer, built-in LED). *Do not assume the diffuser's electrical behaviour ahead of measurement — observe and log its real active power and power factor cycle during capture.*

---

## 3. Target Appliance Combinations (8 Core States + Fan Speeds)

Every experiment block should cover the full **$2^3 = 8$ binary ON/OFF combinations** (`0` = OFF, `1` = ON), plus fan speed variations whenever `fan_state = 1`:

| Combo ID | `bulb_state` | `diffuser_state` | `fan_state` | `fan_speed` | Operating Description |
|---:|:---:|:---:|:---:|:---:|---|
| `000` | `0` | `0` | `0` | `0` | **All OFF / Idle baseline** (noise floor & zero-load voltage/frequency check) |
| `100` | `1` | `0` | `0` | `0` | Light bulb ON only |
| `010` | `0` | `1` | `0` | `0` | Diffuser ON only *(log exact diffuser mode)* |
| `001` | `0` | `0` | `1` | `1..N` | Table fan ON only *(record **every** supported speed setting separately)* |
| `110` | `1` | `1` | `0` | `0` | Light bulb + Diffuser ON |
| `101` | `1` | `0` | `1` | `1..N` | Light bulb + Table fan ON *(record at least Low & High speeds; ideally all speeds)* |
| `011` | `0` | `1` | `1` | `1..N` | Diffuser + Table fan ON *(record at least Low & High speeds; ideally all speeds)* |
| `111` | `1` | `1` | `1` | `1..N` | All 3 appliances ON *(record at least Low & High speeds; ideally all speeds)* |

### Fan Speed Encoding Rule
- `fan_state = 0` → `fan_speed = 0` (OFF).
- `fan_state = 1` → `fan_speed = 1` (Low), `2` (Medium), `3` (High), matching the fan's physical dial/buttons. If the fan has 2 speeds, use `1` and `2` and document the mapping in `notes`.

---

## 4. Recording Duration, Repetitions & Startup vs. Steady-State Protocol

### A. Duration Per Operating Condition
- **OFF / Idle Baseline (`000`):** Record **3–5 minutes** (~90–150 samples at 2 s) at the beginning and/or end of each capture day to verify zero-current baseline and grid voltage/frequency.
- **Constant / Steady Appliances (e.g., Bulb, Fan at fixed speed):** Record **at least 4–5 minutes** (~120–150 samples at 2 s) per operating condition in each session.
- **Diffuser (Unknown / Potentially Cyclic Behaviour):** Observe the first run for **10–15 minutes** (~300–450 samples). If the diffuser cycles (e.g., mist intervals, heater duty cycles, or auto-shutoff states), capture at least **2–3 complete cycles** per session and document state transitions in `notes`.

### B. Repeated Independent Sessions
- Target **at least 4–5 independent sessions** for every combination and fan speed.
- Spread sessions across **multiple days and times of day** (e.g., morning, afternoon, evening). Prior Phase 2 analysis showed grid voltage drifts meaningfully (`228.0–238.8 V` across hours). Multi-time-of-day capture prevents models from mistaking grid voltage level for appliance identity.
- **Randomize / counterbalance condition order** between sessions so cumulative `energy` or thermal warmup does not correlate systematically with any single combination.

### C. Startup Transients vs. Steady-State Capture
Phase 2 audit uncovered 3 real startup/reconnect transients (`current = 0.105–0.313 A`, `powerFactor = 0.05–0.29`) immediately after power/session breaks. To capture both behaviours cleanly:
1. Begin recording **30 seconds before** switching an appliance ON (pre-transition baseline).
2. Switch the appliance ON (without touching wiring) and log the exact UTC timestamp.
3. Tag the **first 30 seconds** after switching as startup/inrush (`notes = "startup_transient"`), then allow **3–5 minutes** of uninterrupted steady-state operation (`notes = "steady_state"`).
4. Optional transition-step runs (switching appliances ON/OFF sequentially inside a long run) may be collected later specifically for NILM event-detection validation, keeping pure steady-state runs clean for classification.

---

## 5. Ground-Truth Labelling & Timestamp Synchronization

### A. Label Template Structure
File: `D:\WattWise\ml\datasets\templates\appliance_capture_template.csv`

| Column | Type / Values | Description |
|---|---|---|
| `timestamp` | UTC ISO-8601 (`YYYY-MM-DDTHH:MM:SS.sssZ`) | Telemetry sample timestamp |
| `deviceId` | string (`wattwise-esp32`) | Hardware node identifier |
| `sampleId` | string (`<session_hex>-<seq>`) | Packet sequence ID from ESP32 |
| `voltage` | float (V) | RMS AC voltage |
| `current` | float (A) | RMS load current |
| `power` | float (W) | Active power |
| `energy` | float (kWh) | Cumulative meter energy counter |
| `powerFactor` | float (`0.00–1.00`) | Power factor |
| `frequency` | float (Hz) | Utility grid frequency |
| `bulb_state` | `0` or `1` | Ground truth: `0` = OFF, `1` = ON |
| `diffuser_state` | `0` or `1` | Ground truth: `0` = OFF, `1` = ON |
| `fan_state` | `0` or `1` | Ground truth: `0` = OFF, `1` = ON |
| `fan_speed` | `0`, `1`, `2`, `3` | `0` when OFF; speed level when `fan_state = 1` |
| `session_id` | string / int | Unique continuous recording session ID (e.g., `S01_20261210`) |
| `experiment_id` | string | Experiment run/condition ID (e.g., `EXP_101_FAN2_RUN03`) |
| `notes` | string | Free-text phase/hardware note (e.g., `steady_state`, `startup_transient`, diffuser mode) |

### B. Synchronizing Appliance Switches with Telemetry Timestamps
1. **Clock Sync (NTP):** Ensure the laptop/backend host and whatever device records the ground-truth switch log are NTP-synced to UTC (target clock skew `< 1 second`). Record all operator switch events directly in **UTC ISO-8601** (not un-zoned local strings).
2. **State-Change Log Format:** Maintain an independent operator log during capture with columns:
   `experiment_id, session_id, start_utc, end_utc, bulb_state, diffuser_state, fan_state, fan_speed, phase, notes`
3. **Associating Labels to Telemetry Rows (Interval Join):**
   - Export hardware telemetry for the capture window sorted chronologically.
   - Join each telemetry row whose `timestamp` falls inside `[start_utc, end_utc]` using an interval lookup (`pd.merge_asof` or explicit UTC range filter).
   - **Guard Band Around Manual Switches:** Discard or tag as `transition_guard` any telemetry rows falling within **±6 to ±10 seconds** of a manual switch actuation (`start_utc` or `end_utc`) before building steady-state classification datasets. This eliminates human reaction-time lag (~1–3 s) and ESP32 polling-phase offset (~2 s).

---

## 6. Handling Interruptions, Packet Drops & Device Restarts

Following the exact rules validated in Phase 2 (`02_feature_engineering.ipynb`):
1. **New Session on Reboot or Gap:** Increment `session_id` whenever:
   - The ESP32 restarts (`sampleId` prefix changes),
   - Two consecutive samples have a gap **`dt_sec > 30.0` seconds**, or
   - An operator physically changes appliance setup / pauses an experiment.
2. **No Artificial Continuity:** Never forward-fill or linearly interpolate across gaps > 30 seconds, and never compute lag or rolling features across `session_id` boundaries.
3. **Session-Boundary Trimming:** Recompute intra-session time deltas and rolling windows (`window = 5`) strictly per `session_id`, and drop incomplete head rows (`window - 1` rows per session) cleanly.
4. **Discard Corrupted Runs:** If Wi-Fi drops repeatedly during a 4-minute condition (`> 10%` dropped packets or frequent `> 15 s` gaps), flag `notes = "unstable_telemetry"` and re-record the condition as a fresh `experiment_id`.

---

## 7. Research Experiment Design & Preventing Data Leakage

### Why Random Row-Level Train/Test Splitting Causes Data Leakage
Splitting rows randomly (e.g., standard `train_test_split(df, test_size=0.2, shuffle=True)`) is **scientifically invalid** for 2-second time-series telemetry:
1. **Near-Duplicate Adjacent Rows:** In Phase 2, **12.81%** (`149 / 1,163`) of consecutive rows had *identical* 6-metric readings due to PZEM quantization (`0.1 V`, `0.001 A`, `0.1 W`). Random splitting places row `t` in training and an identical row `t + 2 s` in testing.
2. **Overlapping Rolling Windows:** Engineered rolling features (`power_roll_mean_5`, `power_roll_std_5`, `prev_power`) share 4 out of 5 raw observations between row `t` and row `t + 1`. Random splitting leaks test-target context directly into training features.
3. **Session Confounders (Grid Voltage & Cumulative Energy):** Within a 5-minute session, mains `voltage` stays within a tight ~1–2 V band (e.g., `229 V` in one session vs `237 V` in another). A classifier evaluated via random split can memorize session voltage instead of learning true appliance signatures (`power`, `current`, `powerFactor`, `reactive_power`).

### Required Anti-Leakage Splitting Strategy
1. **Session-Level / Day-Level Grouping:** Use `GroupShuffleSplit` or `StratifiedGroupKFold` grouped by **`session_id`** (or capture day/block), ensuring **100%** of rows from any continuous recording session stay in either train, validation, or test — never split across sets.
2. **Minimum Session Diversity:** Hold out **at least 1–2 complete independent sessions per appliance combination** (ideally from a different day/hour) for the test set.
3. **Drop Non-Generalizable Metadata:** Never pass `timestamp`, `session_id`, `experiment_id`, `sampleId`, or cumulative `energy` into supervised model inputs.

---

## 8. Compatibility Review with Existing WattWise Telemetry (Read-Only Audit)

An inspection of [readingsRoutes.js](file:///d:/WattWise/backend/src/routes/readingsRoutes.js), [server.js](file:///d:/WattWise/backend/src/server.js), [db.js](file:///d:/WattWise/backend/src/config/db.js), and [hardware_readings.csv](file:///d:/WattWise/ml/datasets/raw/hardware_readings.csv) identifies the following compatibility facts:

### A. Fields Currently Available vs. Missing
- **Available in existing `hardware_readings.csv`:** `timestamp`, `deviceId`, `sampleId`, `source`, `pzemConnected`, `deviceConnected`, `voltage`, `current`, `power`, `energy`, `powerFactor`, `frequency`.
- **Missing from telemetry:** `bulb_state`, `diffuser_state`, `fan_state`, `fan_speed`, `session_id`, `experiment_id`, `notes`.

### B. Backend Ingestion & Query Compatibility Issues Found
1. **`POST /api/readings` strips `sampleId` and `deviceConnected` ([readingsRoutes.js](file:///d:/WattWise/backend/src/routes/readingsRoutes.js#L149-L175)):**
   The current route only whitelists `{ deviceId, voltage, current, power, energy, powerFactor, timestamp, frequency, bulbOn, pzemConnected, source }`. Any `sampleId`, `experiment_id`, `session_id`, or label fields sent in JSON would currently be dropped on save.
2. **`frequency` validation rejects `0` during OFF/sensor-glitch reads ([readingsRoutes.js](file:///d:/WattWise/backend/src/routes/readingsRoutes.js#L87-L89)):**
   If `frequency` is included and falls outside `40–70 Hz` (e.g., `0` when load/AC sensing drops), `POST /api/readings` returns HTTP `400 INVALID_READING_PAYLOAD` instead of storing the reading. (Note: `power = 0` and `current = 0` *are* valid when all appliances are OFF as long as AC mains voltage/frequency stays normal or `frequency` is omitted.)
3. **History API hard cap of 500 records ([readingsRoutes.js](file:///d:/WattWise/backend/src/routes/readingsRoutes.js#L318)):**
   `GET /api/readings/history` caps `limit` at `500` rows (~16.7 minutes at 2 s cadence). Exporting longer hardware sessions via HTTP requires paginated `from`/`to` time windows (or direct read-only MongoDB export scripts).
4. **Always-on backend simulator ([server.js](file:///d:/WattWise/backend/src/server.js#L73-L78)):**
   `initSimulation()` starts automatically when the backend boots and writes simulated `WattWise-ESP32-01` documents into the same `readings` collection every 5 seconds. While `deviceId` (`"wattwise-esp32"`) separates real hardware from `"WattWise-ESP32-01"`, unfiltered queries and collection storage are polluted unless simulation is gated later.
5. **Default `deviceId` mismatch (`WattWise-ESP32-01` vs `wattwise-esp32`):**
   Both [readingsRoutes.js](file:///d:/WattWise/backend/src/routes/readingsRoutes.js#L220) and mobile [config.ts](file:///d:/WattWise/mobile/src/services/config.ts#L5) default to `"WattWise-ESP32-01"`, so unfiltered `/latest` queries ignore `"wattwise-esp32"` hardware packets.

### C. Joining Current Telemetry with a Separate Appliance-State Log
- **Feasible without modifying backend/firmware right now:** Because MongoDB stores millisecond UTC `timestamp` values (`2026-11-16T15:45:06.011Z`) and optional `deviceId` filtering works cleanly, an external UTC-synced state log (`start_utc`, `end_utc`, appliance states, `session_id`, `experiment_id`) can be joined cleanly onto exported `wattwise-esp32` telemetry rows by timestamp interval, provided `±6–10 s` switch guard bands are applied.
- **Recommended future metadata additions (when hardware & backend prep begins):**
  1. Preserve `sampleId` and add optional `experimentId` / `sessionId` pass-through in `POST /api/readings` (or keep labelling purely server/exporter-side via an `experiments` collection joined by `[start_utc, end_utc]`).
  2. Add an environment toggle (e.g., `ENABLE_SIMULATION=false`) in backend startup so real hardware captures never mix with simulated DB writes.
  3. Allow `frequency: 0` (or `null`) when `power === 0` / `pzemConnected === false` so OFF/idle captures never fail validation.
