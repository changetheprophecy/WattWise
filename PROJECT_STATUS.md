# WattWise — Project Status Matrix

**Research Title:** *Single Point: IoT-Based Household Energy Monitoring and Appliance Identification Using Edge AI*  
**Last Verified:** 2026-12-06

This document reports the verified implementation status of every WattWise component using only evidence observed in repository code, outputs, and test runs.

---

| Component / Capability | Status | Evidence & Notes |
|---|---|---|
| **Backend Express API & MongoDB Atlas Connection** (`server.js`, `db.js`, `/api/health`) | **Completed and verified** | Tested live against MongoDB Atlas (`database: "Connected"`, `HTTP 200`). Server recovers gracefully in offline/reconnecting mode if DB is unreachable. |
| **Telemetry Ingestion & Metadata Preservation** (`POST /api/readings`) | **Completed and verified** *(mocked DB)* / **Implemented but not physically verified** *(live ESP32)* | Preserves `sampleId`, `deviceConnected`, `pzemConnected`, `source` when supplied without fabricating absent fields (`HTTP 201` verified in-process). Live physical ESP32 POST not run in this environment. |
| **Simulator Safety Gating** (`ENABLE_SIMULATOR`, default `false`) | **Completed and verified** | Verified `ENABLE_SIMULATOR` defaults to `false` (`initSimulation()` skipped, `/api/simulation` returns `enabled: false`, `/latest` disables simulator fallback), and starts `10 W / 60 Hz` telemetry when `ENABLE_SIMULATOR=true`. |
| **Read-Only MongoDB Hardware Exporter** (`backend/scripts/export-hardware-readings.js`) | **Completed and verified** | Streamed all `1,163` real `wattwise-esp32` (`source: "hardware"`) documents from Atlas via cursor (bypassing `/history`'s 500-row cap), matching `hardware_readings.csv` identically. |
| **Backend Auth & Token Rotation** (`authRoutes.js`, `tokenService.js`, `test-auth.js`) | **Implemented but not physically verified** *(code present; not re-run in this audit)* | Complete JWT + refresh token rotation, email verification, and password reset endpoints exist; mobile UI is not wired to them yet. |
| **Hardware Telemetry Audit & Feature Engineering** (`01_data_exploration.ipynb`, `02_feature_engineering.ipynb`) | **Completed and verified** | Both notebooks executed end-to-end (`ml/venv`) on `1,163` unlabelled `wattwise-esp32` rows, producing `hardware_features.csv` `(1131, 18)` with session-isolated features (`dt > 30 s` or prefix reset). |
| **Ground-Truth Event Labelling Pipeline** (`label_hardware_readings.py`, `appliance_state_events.csv`) | **Completed and verified** *(synthetic unit tests)* | `8 / 8` synthetic labelling unit tests pass (full-state snapshots, `session_start`/`session_end` lifecycle, unclosed session rejection, guard bands, UTC alignment). |
| **ESP32 & Node.js Telemetry Simulators** (`WattWise_ESP32_Simulator.ino`, `simulate-readings.js`) | **Synthetic demonstration only** / **Implemented but not physically verified** *(Arduino `.ino`)* | Node CLI simulator (`simulate-readings.js`) simulates `10 W / 60 Hz` readings; ESP32 `.ino` simulator sketch inspected but not flashed to physical hardware here. |
| **Mobile App Dashboard, Live & History Screens** (`index.tsx`, `explore.tsx`, `history.tsx`) | **Completed and verified** *(TypeScript compile)* / **Synthetic demonstration only** *(telemetry)* | `tsc --noEmit` exits `0`. Displays live/historical readings from backend for configured `EXPO_PUBLIC_DEVICE_ID`; `mobile/.env` LAN IP must match current `ipconfig` IPv4 for physical phone testing. |
| **Mobile Settings Device Card, Persistent Tariff & History Period Querying** (`settings.tsx`, `history.tsx`) | **Pending** *(partially implemented)* | `settings.tsx` renders static `wattwise-001` status and local-only tariff state; `history.tsx` Daily/Weekly/Monthly buttons only change subtitle text without re-querying API. |
| **Mobile User Authentication Flow** | **Pending** | Profile screen (`profile.tsx`) persists name/email locally in `AsyncStorage` (`profile-context.tsx`), without calling `/api/auth/*`. |
| **Synthetic Multi-Label ML Pipeline & Streamlit App** (`generate_demo_data.py`, `train_demo_model.py`, `ml/demo_web/app.py`) | **Synthetic demonstration only** | Trains `MultiOutputClassifier(RandomForestClassifier)` on `2,880` synthetic rows (`8` ON/OFF combos across Bulb, Diffuser, Fan) with `GroupShuffleSplit` (`78.19%` subset accuracy, `0.0861` Hamming loss). `12 / 12` tests pass and Streamlit server verified `HTTP 200 ok`. Not real hardware accuracy. |
| **Physical Multi-Appliance Labelled Data Collection** (`Light bulb`, `Diffuser`, `Table fan`) | **Pending** | Pre-capture protocol (`appliance_data_collection_protocol.md`) and exporter/labeller are ready; physical multi-session capture awaits hardware access. |
| **Real-World Multi-Appliance Model Training & Validation** | **Future work** | Blocked until labelled multi-appliance hardware sessions are collected and audited. |
| **ESP32 On-Device Edge AI Deployment & Live Mobile Appliance Identification** | **Future work** | Requires validated real-data model, quantization/export for ESP32 inference, and backend/mobile API integration. |
