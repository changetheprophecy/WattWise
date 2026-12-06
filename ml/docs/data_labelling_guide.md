# WattWise ML — Data Labelling & Synchronization Guide

This guide explains how to record ground-truth appliance state events alongside real hardware telemetry, synchronize them in UTC using `ml/src/label_hardware_readings.py`, and validate the resulting labelled CSV before feature engineering or future ML training.

---

## 1. Recording State-Change Events (`appliance_state_events.csv`)

Use the header-only template at [appliance_state_events.csv](file:///d:/WattWise/ml/datasets/templates/appliance_state_events.csv). Copy it per capture day/experiment (for example, `ml/datasets/raw/events_20261210.csv`) and record **every** session start, appliance switch transition, phase change, and session end.

### Event Schema

| Column | Required Values | Description |
|---|---|---|
| `timestamp_utc` | ISO-8601 UTC (`2026-12-10T10:00:00Z`) | Exact UTC timestamp of the event |
| `experiment_id` | string (`EXP_101_FAN2_R01`) | Experiment run identifier |
| `session_id` | string (`S01_20261210`) | Continuous capture session identifier |
| `event_type` | `session_start`, `state_change`, `phase_change`, `session_end` | Lifecycle or switch event type |
| `bulb_state` | `0` or `1` | `0` = OFF, `1` = ON |
| `diffuser_state` | `0` or `1` | `0` = OFF, `1` = ON |
| `fan_state` | `0` or `1` | `0` = OFF, `1` = ON |
| `fan_speed` | `0`, `1`, `2`, `3` | Must be `0` when `fan_state=0`; `>=1` when `fan_state=1` |
| `operating_phase` | `idle`, `startup_transient`, `steady_state`, `cooldown`, `ended` | Physical operating phase |
| `notes` | string | Hardware notes (e.g., diffuser mode, observation remarks) |

### Event Recording Rules (Strict Full-State Format)
1. **Always start with `session_start` and close with `session_end`:** Every session must begin with `session_start` and end with `session_end` sharing the same `session_id`. Events logged outside an open session, or sessions missing `session_end`, are automatically marked unusable (`label_status = "ambiguous"`, `operating_phase = "unclosed_session"`, `<NA>` labels) — the script will never silently treat an unclosed session as complete.
2. **Always provide a complete 4-column state snapshot on EVERY active event:** On **every** `session_start`, `state_change`, and `phase_change` row, you **must repeat all four appliance state columns** (`bulb_state`, `diffuser_state`, `fan_state`, `fan_speed`), including appliances whose state did **not** change. Leaving unchanged columns blank is treated as an incomplete snapshot (`label_status = "ambiguous"`).
3. **Never guess missing states:** If an appliance state was uncertain during a run, close the session with `session_end` or leave state fields blank so the script marks affected rows **`ambiguous`**.
4. **Log `startup_transient` then `steady_state`:** When turning on a load, log `state_change` with `operating_phase=startup_transient` (repeating all 4 state columns), then log `phase_change` ~30 seconds later with `operating_phase=steady_state` (again repeating all 4 state columns).

### Example Event Sequence (Illustrative Text Only)
```csv
timestamp_utc,experiment_id,session_id,event_type,bulb_state,diffuser_state,fan_state,fan_speed,operating_phase,notes
2026-12-10T10:00:00Z,EXP_RUN01,S01,session_start,0,0,0,0,idle,All appliances OFF baseline
2026-12-10T10:03:00Z,EXP_RUN01,S01,state_change,1,0,0,0,startup_transient,Light bulb switched ON
2026-12-10T10:03:30Z,EXP_RUN01,S01,phase_change,1,0,0,0,steady_state,Light bulb steady state
2026-12-10T10:08:00Z,EXP_RUN01,S01,state_change,1,0,1,2,startup_transient,Table fan speed 2 added
2026-12-10T10:08:30Z,EXP_RUN01,S01,phase_change,1,0,1,2,steady_state,Bulb + Fan speed 2 steady
2026-12-10T10:13:00Z,EXP_RUN01,S01,session_end,1,0,1,2,ended,End of S01 capture
```

---

## 2. Synchronizing Timestamps

- **NTP Synchronization:** Ensure the backend/logging host clock is synchronized via NTP before capture (`< 1 s` offset).
- **Timezone Safety:** Always record UTC timestamps (`Z` suffix or explicit `+00:00` / `+06:00` offset). `label_hardware_readings.py` converts both telemetry and event timestamps to UTC automatically.
- **Switching Transition Guard Band (`--guard-seconds`, default `8.0` s):** Every telemetry row within `±8.0` seconds of a `session_start`, `state_change`, or `session_end` event receives `near_transition = True` and `seconds_to_nearest_transition`. These rows are **preserved** (never silently dropped) so you can inspect startup dynamics or exclude them during steady-state model training.

---

## 3. Running the Labelling Script

Activate or call the existing virtual environment at `D:\WattWise\ml\venv\Scripts\python.exe`:

```powershell
D:\WattWise\ml\venv\Scripts\python.exe D:\WattWise\ml\src\label_hardware_readings.py `
  --telemetry D:\WattWise\ml\datasets\raw\<raw_capture>.csv `
  --events D:\WattWise\ml\datasets\raw\<events_capture>.csv `
  --output D:\WattWise\ml\datasets\processed\<labelled_capture>.csv `
  --guard-seconds 8.0
```

- `--output` is optional; if omitted, output is saved to `ml/datasets/processed/<telemetry_stem>_labelled.csv`.
- The raw telemetry CSV is **read-only** and never modified.

---

## 4. Validating the Resulting Dataset & Identifying Unlabelled Rows

After running the script, verify the output CSV in Python (`D:\WattWise\ml\venv\Scripts\python.exe`):

1. **Check Row Preservation & Label Status Breakdown:**
   ```python
   import pandas as pd
   df = pd.read_csv(r"D:\WattWise\ml\datasets\processed\<labelled_capture>.csv")
   print("Total rows:", len(df))
   print(df["label_status"].value_counts(dropna=False))
   print("Near-transition rows:", int(df["near_transition"].sum()))
   ```
2. **Inspect Unlabelled or Ambiguous Rows:**
   - Any telemetry reading outside `[session_start, session_end]` has `label_status == "unlabelled"` and `<NA>` in `bulb_state`, `diffuser_state`, `fan_state`, `fan_speed`.
   - Any conflicting simultaneous event or contradictory fan rule (`fan_state=0` with `fan_speed>0`, or `fan_state=1` with `fan_speed=0`, or missing event state values) produces `label_status == "ambiguous"`.
   ```python
   unlabelled = df[df["label_status"] == "unlabelled"]
   ambiguous = df[df["label_status"] == "ambiguous"]
   ```
3. **Prepare Clean Steady-State Rows for Future Analysis:**
   Keep `unlabelled`, `ambiguous`, `startup_transient`, and `near_transition` rows explicitly separated:
   ```python
   steady_clean = df[
       (df["label_status"] == "labelled")
       & (~df["near_transition"])
       & (df["operating_phase"] == "steady_state")
   ]
   ```

---

## 5. Running the Labelling Unit Tests

Run the synthetic unit tests (completely separate from `hardware_readings.csv`) to verify synchronization logic:

```powershell
D:\WattWise\ml\venv\Scripts\python.exe -m unittest discover -s D:\WattWise\ml\tests -v
```
