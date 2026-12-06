# WattWise — Developer Handover Guide

This document gives an incoming developer everything needed to take over WattWise cleanly without verbal handover.

---

## 1. What Is Already Implemented

1. **Backend (`backend/`):**
   - Express 5 server (`backend/server.js`) with CORS, JSON parsing, resilient MongoDB Atlas startup + auto-reconnection (`backend/src/config/db.js`).
   - Telemetry routes (`backend/src/routes/readingsRoutes.js`): `POST /api/readings` (preserving optional `sampleId`, `deviceConnected`, `pzemConnected`, `source`), `GET /api/readings/latest`, `GET /api/readings/history` (`MAX_LIMIT = 500`), `POST /api/readings/simulate`.
   - Simulator safety gating (`ENABLE_SIMULATOR`, default `false`) across `server.js`, `simulationService.js`, `simulationRoutes.js`, and `readingsRoutes.js`.
   - Read-only MongoDB cursor exporter (`backend/scripts/export-hardware-readings.js`) filtering strictly by `deviceId = "wattwise-esp32"` and `source = "hardware"` with no 500-row cap.
   - Complete authentication backend (`authRoutes.js`, `tokenService.js`, `emailService.js`, `rateLimiter.js`, `authMiddleware.js`).
2. **Mobile App (`mobile/`):**
   - Expo Router tab app (`index.tsx` Home, `explore.tsx` Live, `history.tsx` History, `settings.tsx` Settings, `profile.tsx` Profile) polling `/api/readings/latest` and `/api/readings/history` (`services/api.ts`, `services/config.ts`).
   - Local profile persistence via `AsyncStorage` (`contexts/profile-context.tsx`, `services/storage.ts`).
3. **Firmware (`firmware/`):**
   - ESP32 Wi-Fi + HTTP POST 10 W / 60 Hz bulb simulator (`firmware/WattWise_ESP32_Simulator/WattWise_ESP32_Simulator.ino`).
4. **Machine Learning Infrastructure (`ml/`):**
   - Exploratory notebook (`01_data_exploration.ipynb`) and dataset audit + feature engineering notebook (`02_feature_engineering.ipynb`) executed on the `1,163` real historical `wattwise-esp32` readings.
   - Label synchronization pipeline (`ml/src/label_hardware_readings.py`), templates (`appliance_state_events.csv`, `appliance_capture_template.csv`), capture protocol (`ml/docs/appliance_data_collection_protocol.md`), and `12` automated tests (`ml/tests/`).
   - Synthetic ML pipeline (`generate_demo_data.py`, `train_demo_model.py`, `demo_synthetic_model.joblib`) and offline Streamlit web UI (`ml/demo_web/app.py`).

---

## 2. What Works Today vs. What Is Only Simulated

- **Works with real infrastructure:** Backend Express routes, MongoDB Atlas connection/indexing, read-only cursor CSV export (`1,163` historical `wattwise-esp32` records verified), ML notebooks, timestamp-labelling pipeline, and mobile TypeScript compilation.
- **Simulated only:**
  - Continuous `10 W / 60 Hz` live dashboard telemetry (`ENABLE_SIMULATOR=true` or `backend/scripts/simulate-readings.js` or `WattWise_ESP32_Simulator.ino`).
  - Multi-label appliance classification in Streamlit (`ml/demo_web/app.py`, trained on `demo_appliance_dataset.csv`).
- **Not yet wired or collected:**
  - Physical multi-appliance labelled captures (`Light bulb`, `Diffuser`, `Table fan`).
  - Real-time ML inference on live backend/ESP32 telemetry.
  - Mobile app authentication wired to `/api/auth/*`.
  - Actual PZEM-004T reading firmware (only the simulator `.ino` sketch is in `firmware/`).

---

## 3. Critical Files to Know

| Area | Key Files |
|---|---|
| **Backend Entry & DB** | [server.js](file:///d:/WattWise/backend/server.js), [db.js](file:///d:/WattWise/backend/src/config/db.js), [backend/.env.example](file:///d:/WattWise/backend/.env.example) |
| **Telemetry & Export** | [readingsRoutes.js](file:///d:/WattWise/backend/src/routes/readingsRoutes.js), [simulationService.js](file:///d:/WattWise/backend/src/services/simulationService.js), [export-hardware-readings.js](file:///d:/WattWise/backend/scripts/export-hardware-readings.js) |
| **Mobile API & Screens** | [config.ts](file:///d:/WattWise/mobile/src/services/config.ts), [api.ts](file:///d:/WattWise/mobile/src/services/api.ts), [index.tsx](file:///d:/WattWise/mobile/src/app/index.tsx), [explore.tsx](file:///d:/WattWise/mobile/src/app/explore.tsx), [history.tsx](file:///d:/WattWise/mobile/src/app/history.tsx) |
| **ML Protocols & Labelling** | [appliance_data_collection_protocol.md](file:///d:/WattWise/ml/docs/appliance_data_collection_protocol.md), [data_labelling_guide.md](file:///d:/WattWise/ml/docs/data_labelling_guide.md), [hardware_export_guide.md](file:///d:/WattWise/ml/docs/hardware_export_guide.md), [label_hardware_readings.py](file:///d:/WattWise/ml/src/label_hardware_readings.py) |
| **ML Synthetic Demo** | [generate_demo_data.py](file:///d:/WattWise/ml/src/generate_demo_data.py), [train_demo_model.py](file:///d:/WattWise/ml/src/train_demo_model.py), [app.py](file:///d:/WattWise/ml/demo_web/app.py) |

---

## 4. Protected Files — Do NOT Overwrite

- [hardware_readings.csv](file:///d:/WattWise/ml/datasets/raw/hardware_readings.csv) — Original `1,163` real hardware readings from MongoDB Atlas (`export-hardware-readings.js` explicitly blocks overwriting this file).
- [hardware_features.csv](file:///d:/WattWise/ml/datasets/processed/hardware_features.csv) — Phase 2 processed audit dataset (`1,131` rows).
- [appliance_capture_template.csv](file:///d:/WattWise/ml/datasets/templates/appliance_capture_template.csv) & [appliance_state_events.csv](file:///d:/WattWise/ml/datasets/templates/appliance_state_events.csv) — Always copy templates to new dated files rather than editing headers in place.
- Never commit `backend/.env`, `mobile/.env`, or virtual environments (`ml/venv/`, `.venv/`).

---

## 5. Step-by-Step Guide for the Next Developer

### Step A — Verify Your Environment
1. Confirm backend & DB connectivity:
   ```powershell
   cd D:\WattWise\backend
   node test-db.js
   ```
2. Run ML & labelling test suite (`12` tests):
   ```powershell
   D:\WattWise\ml\venv\Scripts\python.exe -m unittest discover -s D:\WattWise\ml\tests -v
   ```
3. Keep `ENABLE_SIMULATOR=false` (default) whenever working with real hardware.

### Step B — Collect Real Labelled Appliance Measurements
Follow [appliance_data_collection_protocol.md](file:///d:/WattWise/ml/docs/appliance_data_collection_protocol.md) and [pre_capture_readiness_report.md](file:///d:/WattWise/ml/docs/pre_capture_readiness_report.md):
1. **Safety:** Use only the enclosed test setup and qualified supervision; do not modify exposed mains wiring.
2. **Firmware check:** Confirm the physical ESP32 + PZEM-004T firmware (kept safely on the hardware branch/device) sends `deviceId: "wattwise-esp32"`, `source: "hardware"`, `pzemConnected: true`, and `sampleId` to `POST /api/readings` every ~2 seconds.
3. **Clock sync:** Ensure the host recording the event log is NTP-synced to UTC (`< 1 s` skew).
4. **Capture runs:** Record all **8 ON/OFF combinations (`000`–`111`)** across **4–5 independent sessions** on multiple days/times of day, capturing all supported table-fan speeds and the diffuser's true operating cycles.
5. **Event logging:** Copy [appliance_state_events.csv](file:///d:/WattWise/ml/datasets/templates/appliance_state_events.csv) to a dated file (e.g., `ml/datasets/raw/events_20261215.csv`). Repeat **all 4 state columns** (`bulb_state`, `diffuser_state`, `fan_state`, `fan_speed`) on every `session_start`, `state_change`, and `phase_change` row, and close **every** session with `session_end`.

### Step C — Export & Label the Real Dataset
1. Export raw telemetry from MongoDB Atlas without the 500-row API limit:
   ```powershell
   node D:\WattWise\backend\scripts\export-hardware-readings.js `
     --start <START_UTC_ISO> `
     --end <END_UTC_ISO> `
     --output D:\WattWise\ml\datasets\raw\capture_YYYYMMDD.csv
   ```
2. Synchronize and label telemetry:
   ```powershell
   D:\WattWise\ml\venv\Scripts\python.exe D:\WattWise\ml\src\label_hardware_readings.py `
     --telemetry D:\WattWise\ml\datasets\raw\capture_YYYYMMDD.csv `
     --events D:\WattWise\ml\datasets\raw\events_YYYYMMDD.csv `
     --output D:\WattWise\ml\datasets\processed\capture_YYYYMMDD_labelled.csv `
     --guard-seconds 8.0
   ```
3. Inspect the output: verify `0` unexpected `ambiguous` / `unclosed_session` rows and confirm `unlabelled` rows only correspond to gaps outside `[session_start, session_end]`.

### Step D — Train & Evaluate a Real-Data Model
1. Filter training rows carefully (e.g., `(label_status == "labelled") & (~near_transition)` — keep `startup_transient` separate or explicitly test steady-state vs. transient models).
2. Engineer session-aware features (`apparent_power`, `reactive_power`, intra-session lags/rolling features — **never** cross `dt > 30 s` or reboot boundaries).
3. Exclude metadata and leakage columns (`timestamp`, `session_id`, `experiment_id`, `sampleId`, cumulative `energy`).
4. Split **strictly by session/day** using `GroupShuffleSplit` or `StratifiedGroupKFold` (`groups=session_id`), never random row shuffling.
5. Save real-data models separately (e.g., `ml/models/real_appliance_model.joblib`) rather than overwriting `demo_synthetic_model.joblib` until verified.

### Step E — Remaining App & Edge AI Tasks
- Update `mobile/.env` LAN IP configuration or test auto-detection; wire `settings.tsx` device status & persistent tariff; wire `history.tsx` period selector (`Daily`/`Weekly`/`Monthly`) to backend `from`/`aggregate` params.
- Wire mobile authentication UI to `/api/auth/*` if multi-user accounts are needed.
- Once real-data model accuracy is validated across unseen days, implement Edge AI deployment on ESP32 (or server-side inference endpoint consumed by the mobile app).

---

## 6. Git Branching & Contribution Workflow

- Primary branch in this repository: `main` (`origin/main`).
- Create focused feature branches from `main` for new work (for example: `feat/real-hardware-capture`, `feat/mobile-settings-sync`, `feat/edge-ai-inference`).
- **Pre-commit check (`git status`):**
  - Never commit `.env` files, API secrets, or database URIs.
  - Note that the root `.gitignore` currently does not list `.venv/` or `venv/` or `*.joblib` — always check `git status` carefully before staging (`git add`) so virtual environments are never committed.
- Run before pushing:
  ```powershell
  D:\WattWise\ml\venv\Scripts\python.exe -m unittest discover -s D:\WattWise\ml\tests -v
  node D:\WattWise\mobile\node_modules\typescript\bin\tsc --project D:\WattWise\mobile\tsconfig.json --noEmit
  ```
