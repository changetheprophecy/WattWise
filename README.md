# WattWise

**Research Title:** *Single Point: IoT-Based Household Energy Monitoring and Appliance Identification Using Edge AI*

WattWise is a full-stack IoT and machine learning research project for monitoring household electrical consumption from a single AC sensing point (ESP32 + PZEM-004T 100A CT), storing telemetry in MongoDB Atlas, visualizing energy usage in a React Native (Expo) mobile application, and prototyping multi-label appliance identification using Python, scikit-learn, and Streamlit.

> **Important Technical Scope:** Physical multi-appliance labelled captures and on-device ESP32 Edge AI deployment are **not yet complete**. Current live IoT dashboard demos use simulated `10 W / 60 Hz` telemetry (`ENABLE_SIMULATOR=true`), and the current ML classifier is trained exclusively on **synthetic** data. The `1,163` historical hardware readings stored in MongoDB Atlas (`hardware_readings.csv`) contain no appliance labels and are used only for exploratory analysis and pipeline readiness.

---

## 1. Problem Statement & Motivation

Conventional sub-metering installs individual smart plugs on every appliance, increasing cost, wiring clutter, and maintenance. WattWise explores a **single-point Non-Intrusive Load Monitoring (NILM) / Edge AI** approach: measuring aggregate electrical parameters (`voltage`, `current`, `power`, `energy`, `powerFactor`, `frequency`) at one common supply point and identifying which target appliances (**Light bulb**, **Diffuser**, **Table fan**) are operating simultaneously.

---

## 2. Project Features

- **Backend Telemetry & Auth API (`backend/`):** Node.js + Express REST API connected to MongoDB Atlas with telemetry ingestion (`POST /api/readings`), latest/history queries, configurable simulator (`ENABLE_SIMULATOR`), energy/cost/CO2 aggregation, JWT + refresh-token rotation auth (`/api/auth/*`), and a read-only MongoDB cursor exporter (`export-hardware-readings.js`).
- **ESP32 Firmware Simulator (`firmware/`):** Arduino sketch (`WattWise_ESP32_Simulator.ino`) simulating a continuous 10 W, 60 Hz AC bulb over Wi-Fi + HTTP POST every 5 seconds.
- **Mobile Application (`mobile/`):** Expo Router React Native dashboard displaying live active power, voltage, current, power factor, frequency, cumulative energy (kWh), estimated electricity cost (`৳8.63/kWh`), historical charts, and local user profile persistence.
- **ML Pipeline & Offline Demo (`ml/`):** Data exploration and session-aware feature engineering notebooks, UTC event-synchronization and labelling tools (`label_hardware_readings.py`), synthetic multi-label generator + Random Forest pipeline, and an offline Streamlit web demo (`ml/demo_web/app.py`).

---

## 3. System Architecture

WattWise currently runs **two decoupled pipelines** that will unify once labelled multi-appliance hardware sessions are collected:

1. **IoT Telemetry & Mobile Monitoring Pipeline:**
   ```text
   ESP32 / Simulator ──(HTTP POST /api/readings)──▶ Node.js + Express ──▶ MongoDB Atlas ──(5s REST Poll)──▶ Expo Mobile App
   ```
2. **ML & Edge AI Prototype Pipeline (Offline Synthetic Prototype):**
   ```text
   Synthetic Dataset (2,880 rows, 8 combos) ──▶ Feature Prep + GroupShuffleSplit ──▶ MultiOutputClassifier(RandomForest) ──▶ Streamlit Demo
   ```

---

## 4. Technology Stack

| Layer | Technologies |
|---|---|
| **Hardware Target** | ESP32 (`ESP32-WROOM-32`), PZEM-004T 100A CT *(simulator sketch included; real multi-appliance capture pending)* |
| **Backend** | Node.js (`v22.17.0` tested), Express `5.3.0`, MongoDB Node Driver `7.9.0`, `dotenv`, `bcryptjs`, `jsonwebtoken`, `nodemailer`, `cors`, `express-rate-limit` |
| **Database** | MongoDB Atlas |
| **Mobile Frontend** | React Native `0.88.1`, Expo `~58.0.25`, Expo Router `~58.0.31`, TypeScript `~6.0.3`, AsyncStorage |
| **ML & Data Visualization** | Python `3.14.6` (`ml/venv`), `numpy`, `pandas`, `scikit-learn`, `joblib`, `matplotlib`, `seaborn`, `jupyter`, `streamlit` |

---

## 5. Project Directory Structure

```text
WattWise/
├── README.md                          # Project overview and setup guide (this file)
├── DEMO_GUIDE.md                      # Step-by-step live demonstration & fallback guide
├── DEMO_CHECKLIST.md                  # Pre-presentation verification checklist
├── DEVELOPER_HANDOVER.md              # Onboarding & next-steps guide for contributors
├── PROJECT_STATUS.md                  # Honest implementation status matrix
├── .gitignore
├── backend/
│   ├── server.js                      # Express server entrypoint (port 5000)
│   ├── package.json                   # start, dev, simulate scripts
│   ├── .env.example                   # Safe backend env template (copy to .env)
│   ├── scripts/
│   │   ├── simulate-readings.js       # Node CLI ESP32 simulator
│   │   └── export-hardware-readings.js# Read-only MongoDB cursor CSV exporter
│   └── src/
│       ├── config/db.js               # MongoDB Atlas client, reconnects & indexes
│       ├── middleware/                # JWT auth & express-rate-limit
│       ├── routes/                    # authRoutes.js, readingsRoutes.js, simulationRoutes.js
│       └── services/                  # simulationService.js, energyCalculationService.js, tokenService.js, emailService.js
├── firmware/
│   └── WattWise_ESP32_Simulator/
│       └── WattWise_ESP32_Simulator.ino
├── mobile/
│   ├── package.json                   # Expo scripts (start, android, ios, web, lint)
│   ├── .env.example                   # Mobile env template (EXPO_PUBLIC_API_URL, EXPO_PUBLIC_DEVICE_ID)
│   ├── tsconfig.json
│   └── src/
│       ├── app/                       # index.tsx (Home), explore.tsx (Live), history.tsx, settings.tsx, profile.tsx
│       ├── components/                # Floating tab bar & UI helpers
│       ├── contexts/                  # profile-context.tsx (AsyncStorage persistence)
│       └── services/                  # api.ts, config.ts, types.ts, storage.ts, mockData.ts
└── ml/
    ├── README.md                      # Detailed ML architecture, labelling & status docs
    ├── requirements.txt               # Core ML & Jupyter dependencies
    ├── requirements-demo.txt          # Core dependencies + Streamlit for demo_web
    ├── datasets/
    │   ├── raw/hardware_readings.csv  # 1,163 real unlabelled wattwise-esp32 readings (DO NOT OVERWRITE)
    │   ├── processed/hardware_features.csv # 1,131 session-isolated engineered rows (DO NOT OVERWRITE)
    │   ├── synthetic/                 # demo_appliance_dataset.csv + .meta.json
    │   └── templates/                 # appliance_capture_template.csv, appliance_state_events.csv
    ├── demo_web/                      # app.py (Streamlit UI) + README.md
    ├── docs/                          # Capture protocol, labelling guide, export guide, readiness report
    ├── models/                        # demo_synthetic_model.joblib
    ├── notebooks/                     # 01_data_exploration.ipynb, 02_feature_engineering.ipynb
    ├── src/                           # generate_demo_data.py, train_demo_model.py, label_hardware_readings.py
    └── tests/                         # test_label_hardware_readings.py, test_demo_pipeline.py
```

---

## 6. Prerequisites

- **Git**
- **Node.js** (LTS / `v22+`) and **npm**
- **Python 3.12+** (workspace tested on `3.14.6`)
- **MongoDB Atlas cluster** (connection URI) for backend persistence
- **Expo Go** mobile app (Android/iOS), Android Studio emulator, or modern web browser
- *(Optional, for ESP32 firmware)* Arduino IDE with ESP32 board package installed

---

## 7. Backend Setup & MongoDB Configuration

### A. Install Dependencies
```powershell
cd D:\WattWise\backend
npm install
```

### B. Configure Environment Variables (`backend/.env`)
Copy `backend/.env.example` to `backend/.env` and fill in your values (never commit `backend/.env`):

```powershell
Copy-Item D:\WattWise\backend\.env.example D:\WattWise\backend\.env
```

| Variable | Required | Notes |
|---|---|---|
| `PORT` | No (default `5000`) | HTTP listening port |
| `MONGODB_URI` | **Yes** | MongoDB Atlas `mongodb+srv://...` connection string (server stays online in offline/reconnecting mode if unreachable) |
| `JWT_ACCESS_SECRET` | **Yes** | Minimum **32 characters** (`tokenService.js` aborts startup if shorter or missing) |
| `ENABLE_SIMULATOR` | No (default `false`) | Safe default `false`; set `true` only for simulated demos without hardware |
| `DEFAULT_DEVICE_ID` | No | Overrides default `/api/readings/latest` fallback device (`WattWise-ESP32-01`) |
| `TARIFF_RATE` | No (default `8.63`) | Energy calculation tariff rate |
| `CO2_FACTOR_KG_PER_KWH` | No (default `0.5`) | Carbon emission factor |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE`, `FROM_EMAIL`, `APP_URL` | No | Optional email transport for `/api/auth` verification & password reset emails |

### C. Start the Backend Server
- **Default mode (Simulator OFF — safe for real hardware):**
  ```powershell
  cd D:\WattWise\backend
  npm start
  ```
- **Demo mode (Simulator ON — streams simulated `10 W / 60 Hz` data every 5 s):**
  ```powershell
  cd D:\WattWise\backend
  $env:ENABLE_SIMULATOR="true"
  node server.js
  ```

### D. Implemented Backend Endpoints
- `GET /` — API welcome & endpoint index
- `GET /api/health` — Backend & MongoDB connectivity status
- `POST /api/readings` — Ingest sensor reading (preserves optional `sampleId`, `deviceConnected`, `pzemConnected`, `source`)
- `GET /api/readings/latest` — Latest reading (supports `?deviceId=...`)
- `GET /api/readings/history` — Historical readings (supports `deviceId`, `from`/`to`, `limit` up to `500`, `aggregate=hourly|daily`, `tariff`)
- `POST /api/readings/simulate` — On-demand synthetic test burst into MongoDB
- `GET /api/simulation`, `GET /api/simulation/status` — Simulator status (`enabled: false` when `ENABLE_SIMULATOR` is not `true`)
- `POST/GET /api/auth/*` — User auth (`register`, `login`, `refresh`, `logout`, `logout-all`, `resend-verification`, `verify-email`, `forgot-password`, `reset-password`, `me`, `protected-test`)

---

## 8. Mobile Application Setup & Startup

### A. Install Dependencies
```powershell
cd D:\WattWise\mobile
npm install
```

### B. Configure Environment (`mobile/.env`)
Copy `mobile/.env.example` to `mobile/.env`:
```powershell
Copy-Item D:\WattWise\mobile\.env.example D:\WattWise\mobile\.env
```
Find your laptop's current Wi-Fi IPv4 address:
```powershell
ipconfig | Select-String "IPv4"
```
Update `mobile/.env`:
- `EXPO_PUBLIC_API_URL=http://<YOUR_LAN_IPV4>:5000` (or `http://localhost:5000` for web browser on the same machine)
- `EXPO_PUBLIC_DEVICE_ID=WattWise-ESP32-01` (or `wattwise-esp32` for real hardware records)

### C. Start Expo
```powershell
cd D:\WattWise\mobile
npx expo start -c
```
Press `w` for web, `a` for Android emulator, or scan the QR code in Expo Go (phone and laptop must be on the same Wi-Fi network).

---

## 9. ESP32 Firmware & Simulator Instructions

1. **Node.js CLI Hardware Simulator** (posts to `http://127.0.0.1:5000/api/readings` every 5 s):
   ```powershell
   cd D:\WattWise\backend
   npm run simulate
   ```
   Or customize device/profile:
   ```powershell
   node scripts/simulate-readings.js --profile 10w-bulb --count 20 --interval 5000 --device WattWise-ESP32-01
   ```
2. **ESP32 Arduino Simulator (`firmware/WattWise_ESP32_Simulator/WattWise_ESP32_Simulator.ino`):**
   - Open in Arduino IDE, select your **ESP32 Dev Module**.
   - Update `WIFI_SSID`, `WIFI_PASSWORD` (must be 2.4 GHz Wi-Fi), and `BACKEND_URL` (`http://<YOUR_LAPTOP_IPV4>:5000/api/readings`).
   - Upload and monitor at `115200` baud.

---

## 10. Python ML Environment & Streamlit Dashboard

### A. Create / Reuse the Virtual Environment (`ml/venv`)
If cloning fresh:
```powershell
cd D:\WattWise\ml
python -m venv venv
D:\WattWise\ml\venv\Scripts\python.exe -m pip install --upgrade pip
D:\WattWise\ml\venv\Scripts\python.exe -m pip install -r D:\WattWise\ml\requirements-demo.txt
```
*(In this existing workspace, `D:\WattWise\ml\venv` is already configured with all packages installed.)*

### B. Launch the Streamlit Demo Dashboard (`Port 8501`)
```powershell
D:\WattWise\ml\venv\Scripts\python.exe -m streamlit run D:\WattWise\ml\demo_web\app.py
```
Runs 100% offline using [demo_appliance_dataset.csv](file:///d:/WattWise/ml/datasets/synthetic/demo_appliance_dataset.csv) and `ml/models/demo_synthetic_model.joblib`. See [ml/README.md](file:///d:/WattWise/ml/README.md) for dataset, notebook, labelling, and training details.

---

## 11. Testing Instructions

- **ML & Labelling Unit Tests (12 tests, runs completely offline):**
  ```powershell
  D:\WattWise\ml\venv\Scripts\python.exe -m unittest discover -s D:\WattWise\ml\tests -v
  ```
- **Mobile TypeScript Typecheck:**
  ```powershell
  cd D:\WattWise
  node mobile/node_modules/typescript/bin/tsc --project mobile/tsconfig.json --noEmit
  ```
- **Backend Database Connectivity Test** (requires valid `MONGODB_URI` in `backend/.env` when run from `backend/`):
  ```powershell
  cd D:\WattWise\backend
  node test-db.js
  ```
- **Backend Auth Integration Suite** (uses MongoDB Atlas + test port `5055`):
  ```powershell
  cd D:\WattWise\backend
  node test-auth.js
  ```

---

## 12. Troubleshooting

- **`JWT_ACCESS_SECRET` startup error:** Ensure `JWT_ACCESS_SECRET` in `backend/.env` is at least 32 characters long.
- **Mobile app shows `Backend Offline`:** Verify `EXPO_PUBLIC_API_URL` in `mobile/.env` matches your current `ipconfig` IPv4 address, allow Node.js through Windows Defender Firewall for private networks, and run `npx expo start -c`.
- **No readings returned or stale simulated data:** Ensure either `$env:ENABLE_SIMULATOR="true"` is set when starting `backend/server.js`, or run `npm run simulate`.
- **MongoDB Atlas connection failure (`ETIMEOUT` / TLS alert):** Verify active internet connectivity and check your IP address in MongoDB Atlas Network Access.

---

## 13. Current Implementation Status, Limitations & Roadmap

See [PROJECT_STATUS.md](file:///d:/WattWise/PROJECT_STATUS.md) for the full feature matrix and [DEVELOPER_HANDOVER.md](file:///d:/WattWise/DEVELOPER_HANDOVER.md) for next steps.

- **Key Known Limitations:**
  - Real `wattwise-esp32` hardware data (`1,163` rows) has no appliance labels and covers one ~5 W steady load; supervised ML uses synthetic data only.
  - Mobile app Settings (`settings.tsx`) displays a static device card (`wattwise-001`) and local-only tariff state, and History period tabs (`Daily`/`Weekly`/`Monthly`) do not re-query the API.
  - Mobile authentication screens are not wired to `/api/auth/*` yet.
- **Next Milestones:** Collect multi-session labelled hardware captures across all 8 combinations of Bulb, Diffuser, and Table Fan (`ml/docs/appliance_data_collection_protocol.md`), retrain on real labelled sessions, integrate live inference, and deploy quantized models for ESP32 Edge AI.
