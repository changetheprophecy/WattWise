# WattWise — Emergency ML Web Demonstration (Streamlit)

**Project:** Single Point: IoT-Based Household Energy Monitoring and Appliance Identification Using Edge AI  
**Status:** Offline Synthetic ML Demonstration (No physical hardware, MongoDB, backend, or internet required at runtime)

---

## 1. What This Demo Demonstrates

This Streamlit dashboard presents the end-to-end WattWise multi-label appliance identification workflow across three target household appliances (**Light bulb**, **Diffuser**, and **Table fan**), covering all **$2^3 = 8$** simultaneous ON/OFF combinations:

- Synthetic dataset generation (`ml/src/generate_demo_data.py`)
- Session-grouped multi-label model training & evaluation (`ml/src/train_demo_model.py`)
- Interactive inspection, synthetic test metrics, and a live single-point electrical prediction playground (`ml/demo_web/app.py`)

---

## 2. What "Synthetic Data" Means Here

Because physical hardware is currently unavailable and the existing historical hardware dataset (`ml/datasets/raw/hardware_readings.csv`, 1,163 rows) has **no appliance labels**, this demo trains exclusively on **synthetic data** generated from illustrative appliance assumptions:

- Light bulb: ~10 W nominal (demo assumption)
- Diffuser: ~12 W nominal (demo assumption)
- Table fan: ~40 W nominal (demo assumption)

With per-session variation, measurement noise, and AC power factor / apparent power coupling (`S = V * I`, `P = V * I * PF`, `I = P / (V * PF)`), the synthetic data creates a realistic disaggregation problem without claiming to match unmeasured physical hardware.

---

## 3. Model Architecture & Session-Based Evaluation

- **Model:** `MultiOutputClassifier(RandomForestClassifier(n_estimators=150, max_depth=12, min_samples_leaf=2, random_state=42))`
- **Features:** `voltage`, `current`, `power`, `powerFactor`, `frequency`, `apparent_power`
- **Targets:** `bulb_state`, `diffuser_state`, `fan_state` (each binary `0`/`1`)
- **Evaluation:** `GroupShuffleSplit(test_size=0.25, random_state=42)` grouped by `session_id` (`9` train sessions / `3` held-out test sessions) so neighboring time-series rows from the same session never leak between train and test.

---

## 4. Known Limitations

- **Synthetic data only:** Actual appliance electrical curves (including real diffuser cycles and table fan speeds) have not been measured for this demo.
- **Real hardware validation is pending:** Synthetic metrics do not establish real-world Edge AI accuracy.
- **Historic hardware data excluded from training:** `hardware_readings.csv` remains untouched and unlabelled.
- **Steady-state assumption in playground:** Playground predicts from single instantaneous tuples (`V, P, PF, f`), whereas real NILM deployment will also leverage transition/rolling features.

---

## 5. Installation & Launch Commands

All commands use the existing virtual environment (`D:\WattWise\ml\venv`):

### Install Demo Dependencies (Already Installed in `ml/venv`)
```powershell
D:\WattWise\ml\venv\Scripts\python.exe -m pip install -r D:\WattWise\ml\requirements-demo.txt
```

### Optional: Regenerate Synthetic Dataset & Retrain Model
```powershell
D:\WattWise\ml\venv\Scripts\python.exe D:\WattWise\ml\src\generate_demo_data.py
D:\WattWise\ml\venv\Scripts\python.exe D:\WattWise\ml\src\train_demo_model.py
```

### Launch the Streamlit Web Application
```powershell
D:\WattWise\ml\venv\Scripts\python.exe -m streamlit run D:\WattWise\ml\demo_web\app.py
```

---

## 6. Presentation Demonstration Sequence (Tomorrow)

1. **Tab A (Overview):** Highlight the *Single Point* research goal, clearly state up front that hardware capture is pending and this demo runs on labelled **synthetic** data, and show the 3 targets / 12 independent sessions.
2. **Tab B (Dataset Explorer):** Show all 8 ON/OFF combinations and explain how overlapping wattages (e.g., 10 W vs 12 W) motivate electrical features (`powerFactor`, `apparent_power`).
3. **Tab C (Model Evaluation):** Show `GroupShuffleSplit` session isolation, subset accuracy, Hamming loss, and per-appliance confusion matrices (explicitly framed as **SYNTHETIC TEST PERFORMANCE**).
4. **Tab D (Live Prediction Playground):** Click `"Bulb Only (~10W)"`, `"Diffuser Only (~12W)"`, `"Bulb + Fan (~50W)"`, and `"All Three ON (~62W)"` to show live current derivation `I = P / (V * PF)` and simultaneous multi-label probabilities.
5. **Tab E (Methodology & Limitations):** Close with the future ESP32 + PZEM-004T capture protocol (`ml/docs/appliance_data_collection_protocol.md`) and hardware validation plan.
