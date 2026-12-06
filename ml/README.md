# WattWise Machine Learning Documentation (`ml/`)

This directory contains the data exploration notebooks, dataset audit and feature engineering pipeline, ground-truth labelling tools, synthetic multi-label demonstration pipeline, and Streamlit web application for:

**Single Point: IoT-Based Household Energy Monitoring and Appliance Identification Using Edge AI**

---

## 1. ML Architecture Overview

```text
  [Existing Historical Hardware]                 [Synthetic Demo Pipeline (Current Web UI)]
  ml/datasets/raw/hardware_readings.csv          ml/src/generate_demo_data.py
        │ (1,163 unlabelled rows)                      │ (2,880 rows, 12 sessions, 8 combos)
        ▼                                              ▼
  01_data_exploration.ipynb                      ml/datasets/synthetic/demo_appliance_dataset.csv
        │                                              │
        ▼                                              ▼
  02_feature_engineering.ipynb                   ml/src/train_demo_model.py
        │ (1,131 leak-free rows, 18 cols)              │ GroupShuffleSplit(groups=session_id)
        ▼                                              │ MultiOutputClassifier(RandomForestClassifier)
  ml/datasets/processed/hardware_features.csv          ▼
                                                 ml/models/demo_synthetic_model.joblib
  [Future Real Hardware Capture Workflow]              │
  backend/scripts/export-hardware-readings.js          ▼
  + ml/datasets/templates/appliance_state_events.csv   ml/demo_web/app.py (Streamlit Dashboard)
  ──▶ ml/src/label_hardware_readings.py
```

---

## 2. Dataset Structure: Real Hardware vs. Synthetic Demo

**Never mix real unlabelled hardware data with synthetic data, and never overwrite the existing raw or processed hardware CSVs.**

| Dataset File | Source | Dimensions | Labels Present? | Purpose |
|---|---|---:|:---:|---|
| [hardware_readings.csv](file:///d:/WattWise/ml/datasets/raw/hardware_readings.csv) | Real ESP32 + PZEM-004T (`deviceId="wattwise-esp32"`, `source="hardware"`) exported from MongoDB Atlas | `(1163, 12)` | **No** | EDA & physics validation (**DO NOT OVERWRITE OR USE FOR SUPERVISED TRAINING**) |
| [hardware_features.csv](file:///d:/WattWise/ml/datasets/processed/hardware_features.csv) | Processed from `hardware_readings.csv` by `02_feature_engineering.ipynb` | `(1131, 18)` | **No** | Session-isolated electrical & rolling feature verification (**DO NOT OVERWRITE**) |
| [demo_appliance_dataset.csv](file:///d:/WattWise/ml/datasets/synthetic/demo_appliance_dataset.csv) | Synthetic generator (`generate_demo_data.py`) | `(2880, 11)` | **Yes (Synthetic)** | Training & evaluating the multi-label Streamlit demonstration model |
| [appliance_capture_template.csv](file:///d:/WattWise/ml/datasets/templates/appliance_capture_template.csv) | Template (header-only) | `(0, 16)` | Schema only | Target schema for future labelled hardware captures |
| [appliance_state_events.csv](file:///d:/WattWise/ml/datasets/templates/appliance_state_events.csv) | Template (header-only) | `(0, 10)` | Schema only | Operator UTC state-transition event log template |

---

## 3. Feature Engineering (`02_feature_engineering.ipynb`)

Audited and engineered strictly per continuous recording session (`session_id`, split whenever `dt > 30.0 s` or `sampleId` prefix changes):

- **Retained Raw Measurements (`5`):** `voltage`, `current`, `power`, `powerFactor`, `frequency`.
- **Engineered Electrical Features (`2`):**
  - `apparent_power`: $S = V \times I$ (VA)
  - `reactive_power`: $Q = \sqrt{S^2 - P^2}$ (VAR — unsigned non-active power magnitude combining reactive and harmonic distortion power since PZEM-004T omits phase sign and THD; validated $S \ge P$ on 100% of raw rows).
- **Session-Isolated Time-Series Features (`9`):**
  - `time_diff_sec`, `prev_power`, `prev_current`, `power_change`, `current_change`
  - `power_roll_mean_5`, `power_roll_std_5`, `current_roll_mean_5`, `current_roll_std_5` (`window=5`, `min_periods=5`; drops `32` incomplete session-head rows so windows never cross restarts or offline gaps up to 9.47 hours).
- **Explicitly Excluded:** Constant metadata (`deviceId`, `source`, `pzemConnected`, `deviceConnected`), `sampleId`, cumulative `energy` (`0.005–0.008 kWh`, severe temporal leakage), `power_factor_calc` ($P/S$, collinear with `powerFactor` at $r=0.9978$), and jitter-sensitive derivatives `dP/dt`, `dI/dt`.

---

## 4. Appliance Labelling Process (For Future Real Captures)

Detailed protocols and commands are in:
- [appliance_data_collection_protocol.md](file:///d:/WattWise/ml/docs/appliance_data_collection_protocol.md)
- [hardware_export_guide.md](file:///d:/WattWise/ml/docs/hardware_export_guide.md)
- [data_labelling_guide.md](file:///d:/WattWise/ml/docs/data_labelling_guide.md)
- [pre_capture_readiness_report.md](file:///d:/WattWise/ml/docs/pre_capture_readiness_report.md)

**Summary workflow:**
1. Export raw telemetry using the read-only MongoDB cursor script (`backend/scripts/export-hardware-readings.js`), avoiding the HTTP API's 500-row limit.
2. Record an NTP-synchronized UTC event CSV matching [appliance_state_events.csv](file:///d:/WattWise/ml/datasets/templates/appliance_state_events.csv), repeating all four states (`bulb_state`, `diffuser_state`, `fan_state`, `fan_speed`) on every `session_start`, `state_change`, and `phase_change`, and closing every session with `session_end`.
3. Run synchronization:
   ```powershell
   D:\WattWise\ml\venv\Scripts\python.exe D:\WattWise\ml\src\label_hardware_readings.py `
     --telemetry D:\WattWise\ml\datasets\raw\<raw_capture>.csv `
     --events D:\WattWise\ml\datasets\raw\<events_capture>.csv `
     --guard-seconds 8.0
   ```
   Rows outside `[session_start, session_end]` are marked `unlabelled`, unclosed/incomplete sessions are marked `ambiguous`, and rows within `±8.0 s` of transitions are flagged `near_transition = True`.

---

## 5. Multi-Label Model & Synthetic Evaluation

### Architecture & Splitting
- **Estimator:** `MultiOutputClassifier(RandomForestClassifier(n_estimators=150, max_depth=12, min_samples_leaf=2, random_state=42))` (`ml/src/train_demo_model.py`).
- **Why Multi-Output:** All 3 target appliances (**Light bulb**, **Diffuser**, **Table fan**) can run simultaneously, forming $2^3 = 8$ ON/OFF combinations rather than mutually exclusive classes.
- **Input Features (`6`):** `voltage`, `current`, `power`, `powerFactor`, `frequency`, `apparent_power`.
- **Targets (`3`):** `bulb_state`, `diffuser_state`, `fan_state`.
- **Split Method:** `GroupShuffleSplit(n_splits=1, test_size=0.25, random_state=42)` grouped by `session_id` (`9` train sessions = `2,160` rows / `3` held-out test sessions = `720` rows). Random row-level splitting is avoided to prevent leakage from adjacent autocorrelated rows.

### Current Metrics (**SYNTHETIC DATA ONLY**)
> **CRITICAL:** These metrics were measured exclusively on held-out **synthetic** sessions (`~10 W` bulb, `~12 W` diffuser, `~40 W` fan assumptions) and **do not represent real-world hardware performance**.

| Metric | Synthetic Test Result |
|---|---:|
| **Subset Accuracy** (exact 3-appliance match) | `78.19%` (`0.7819`) |
| **Hamming Loss** | `0.0861` |
| `bulb_state` (P / R / F1) | `0.8812` / `0.7833` / `0.8294` |
| `diffuser_state` (P / R / F1) | `0.9899` / `0.8139` / `0.8933` |
| `fan_state` (P / R / F1) | `1.0000` / `1.0000` / `1.0000` |

---

## 6. Running the ML Tools & Streamlit App

```powershell
# Run all 12 unit & Streamlit AppTest tests (offline, synthetic fixtures only)
D:\WattWise\ml\venv\Scripts\python.exe -m unittest discover -s D:\WattWise\ml\tests -v

# Regenerate synthetic dataset & retrain demo model (optional)
D:\WattWise\ml\venv\Scripts\python.exe D:\WattWise\ml\src\generate_demo_data.py
D:\WattWise\ml\venv\Scripts\python.exe D:\WattWise\ml\src\train_demo_model.py

# Launch the offline Streamlit demonstration app (http://localhost:8501)
D:\WattWise\ml\venv\Scripts\python.exe -m streamlit run D:\WattWise\ml\demo_web\app.py
```

---

## 7. Real-World Validation Requirements & Edge AI Roadmap

1. **Real-World Validation Prerequisites:**
   - Capture at least `4–5` independent sessions across multiple days/times of day covering all `8` ON/OFF combinations (`000`–`111`) plus supported table-fan speed levels and actual diffuser cycles.
   - Hold out complete unseen sessions (and ideally unseen days) in `GroupShuffleSplit` / `StratifiedGroupKFold` before reporting real accuracy.
2. **Edge AI Deployment Roadmap:**
   - Benchmark compact tree ensembles or lightweight neural classifiers on real labelled captures (evaluating RAM/flash footprint and inference latency).
   - Export or transpile the validated model (e.g., `micromlgen` / C++ decision-tree export or TensorFlow Lite Micro) for on-device ESP32 inference, then integrate real-time appliance predictions back into the backend/mobile API.
