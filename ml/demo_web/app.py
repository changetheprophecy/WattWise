"""WattWise — Emergency Synthetic ML Web Demonstration (Streamlit).

Demonstrates multi-label household appliance state identification from single-point
aggregate electrical features using illustrative SYNTHETIC data and a session-grouped
MultiOutputClassifier(RandomForestClassifier).

Runs 100% locally and offline (no MongoDB, backend, ESP32, or internet needed).
"""

from __future__ import annotations

import os
from pathlib import Path
import sys

os.environ.setdefault("STREAMLIT_BROWSER_GATHER_USAGE_STATS", "false")

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import streamlit as st

ML_ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ML_ROOT / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from train_demo_model import (  # noqa: E402
    derive_electrical_inputs,
    ensure_demo_assets,
    predict_appliance_states,
)

# ---------------------------------------------------------------------------
# Page Config & Dark-Navy Energy Monitoring Theme
# ---------------------------------------------------------------------------
st.set_page_config(
    page_title="WattWise | Synthetic ML Demonstration",
    page_icon="⚡",
    layout="wide",
    initial_sidebar_state="collapsed",
)

CUSTOM_CSS = """
<style>
  .stApp {
    background-color: #09111E;
    color: #E2E8F0;
  }
  [data-testid="stHeader"] {
    background-color: rgba(9, 17, 30, 0.9);
  }
  .ww-hero {
    background: linear-gradient(135deg, #0F1D32 0%, #102A3A 60%, #0D262D 100%);
    border: 1px solid rgba(34, 211, 238, 0.28);
    border-radius: 14px;
    padding: 1.4rem 1.7rem;
    margin-bottom: 1.1rem;
  }
  .ww-badge {
    display: inline-block;
    background: rgba(245, 158, 11, 0.16);
    border: 1px solid rgba(245, 158, 11, 0.55);
    color: #FCD34D;
    font-size: 0.78rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    padding: 0.22rem 0.65rem;
    border-radius: 999px;
    margin-bottom: 0.5rem;
  }
  .ww-title {
    font-size: 2rem;
    font-weight: 800;
    color: #F8FAFC;
    margin: 0.15rem 0 0.25rem 0;
  }
  .ww-accent {
    color: #22D3EE;
  }
  .ww-subtitle {
    color: #94A3B8;
    font-size: 0.98rem;
    margin: 0;
  }
  .ww-card {
    background-color: #101C2F;
    border: 1px solid rgba(148, 163, 184, 0.18);
    border-radius: 12px;
    padding: 1.05rem 1.15rem;
    margin-bottom: 0.9rem;
  }
  .ww-kpi-label {
    color: #94A3B8;
    font-size: 0.76rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    margin-bottom: 0.25rem;
  }
  .ww-kpi-val {
    color: #F8FAFC;
    font-size: 1.55rem;
    font-weight: 700;
  }
  .ww-kpi-sub {
    color: #34D399;
    font-size: 0.8rem;
    margin-top: 0.15rem;
  }
  .ww-state-on {
    background: linear-gradient(135deg, rgba(16, 185, 129, 0.18), rgba(6, 182, 212, 0.14));
    border: 1px solid #10B981;
    border-radius: 12px;
    padding: 1rem;
    text-align: center;
  }
  .ww-state-off {
    background: rgba(15, 23, 42, 0.85);
    border: 1px solid rgba(148, 163, 184, 0.25);
    border-radius: 12px;
    padding: 1rem;
    text-align: center;
  }
  .ww-pill-on {
    color: #34D399;
    font-size: 1.45rem;
    font-weight: 800;
  }
  .ww-pill-off {
    color: #64748B;
    font-size: 1.45rem;
    font-weight: 800;
  }
  .ww-disclosure {
    background: rgba(245, 158, 11, 0.10);
    border-left: 4px solid #F59E0B;
    border-radius: 8px;
    padding: 0.85rem 1rem;
    color: #FDE68A;
    font-size: 0.9rem;
    margin: 0.75rem 0 1rem 0;
  }
</style>
"""
st.markdown(CUSTOM_CSS, unsafe_allow_html=True)

APPLIANCE_DISPLAY = {
    "bulb_state": "Light Bulb",
    "diffuser_state": "Diffuser",
    "fan_state": "Table Fan",
}

PRESET_SCENARIOS = {
    "All OFF (000)": {"voltage": 230.0, "power": 0.0, "pf": 0.00, "freq": 50.0},
    "Bulb Only (~10W)": {"voltage": 231.0, "power": 10.1, "pf": 0.90, "freq": 50.0},
    "Diffuser Only (~12W)": {"voltage": 230.5, "power": 12.2, "pf": 0.76, "freq": 50.0},
    "Table Fan Only (~40W)": {"voltage": 229.8, "power": 40.5, "pf": 0.82, "freq": 50.0},
    "Bulb + Fan (~50W)": {"voltage": 232.0, "power": 50.2, "pf": 0.84, "freq": 50.0},
    "All Three ON (~62W)": {"voltage": 230.4, "power": 62.0, "pf": 0.82, "freq": 50.0},
}


@st.cache_resource(show_spinner="Loading synthetic demo dataset and trained model...")
def load_assets() -> tuple[pd.DataFrame, dict]:
    return ensure_demo_assets()


def style_dark_ax(ax: plt.Axes, fig: plt.Figure) -> None:
    fig.patch.set_facecolor("#101C2F")
    ax.set_facecolor("#0C1524")
    ax.tick_params(colors="#CBD5E1", labelsize=9)
    ax.xaxis.label.set_color("#CBD5E1")
    ax.yaxis.label.set_color("#CBD5E1")
    ax.title.set_color("#F8FAFC")
    for spine in ax.spines.values():
        spine.set_edgecolor("#334155")
    ax.grid(True, color="#1E293B", linestyle="--", alpha=0.7)


def kpi_card(label: str, value: str, sub: str = "") -> None:
    st.markdown(
        f"""
        <div class="ww-card">
          <div class="ww-kpi-label">{label}</div>
          <div class="ww-kpi-val">{value}</div>
          <div class="ww-kpi-sub">{sub}</div>
        </div>
        """,
        unsafe_allow_html=True,
    )


df_synth, artifact = load_assets()
eval_data = artifact["synthetic_evaluation"]
per_app = eval_data["per_appliance"]

# ---------------------------------------------------------------------------
# Persistent Hero Header
# ---------------------------------------------------------------------------
st.markdown(
    """
    <div class="ww-hero">
      <div class="ww-badge">SYNTHETIC ML DEMONSTRATION &bull; NOT REAL HARDWARE</div>
      <div class="ww-title">Watt<span class="ww-accent">Wise</span>. Edge AI Appliance Identification</div>
      <p class="ww-subtitle">
        Single Point: IoT-Based Household Energy Monitoring and Appliance Identification Using Edge AI &mdash;
        Multi-Label Disaggregation Proof-of-Concept on Illustrative Synthetic Profiles
      </p>
    </div>
    """,
    unsafe_allow_html=True,
)

tabs = st.tabs(
    [
        "A. Overview",
        "B. Dataset Explorer",
        "C. Model Evaluation (Synthetic)",
        "D. Live Prediction Playground",
        "E. Methodology & Limitations",
    ]
)

# ---------------------------------------------------------------------------
# A. OVERVIEW
# ---------------------------------------------------------------------------
with tabs[0]:
    st.subheader("System & Demonstration Overview")
    st.markdown(
        """
        <div class="ww-disclosure">
          <strong>Important Disclosure:</strong> Physical appliance hardware is currently unavailable, and the existing
          real hardware file (<code>hardware_readings.csv</code>, 1,163 rows) contains no appliance labels. This web
          application trains and evaluates solely on an <strong>explicitly labelled synthetic dataset</strong> to
          demonstrate the complete WattWise multi-label ML pipeline.
        </div>
        """,
        unsafe_allow_html=True,
    )

    c1, c2, c3, c4 = st.columns(4)
    with c1:
        kpi_card("Model Architecture", "Multi-Output RF", artifact["model_name"])
    with c2:
        kpi_card(
            "Synthetic Training Samples",
            f"{artifact['train_shape'][0]:,}",
            f"Total dataset: {artifact['dataset_shape'][0]:,} rows",
        )
    with c3:
        kpi_card(
            "Independent Sessions",
            f"{artifact['total_sessions']}",
            f"{len(artifact['train_sessions'])} train / {len(artifact['test_sessions'])} test sessions",
        )
    with c4:
        kpi_card("Target Appliances", "3 Labels (8 Combos)", "Light Bulb | Diffuser | Table Fan")

    st.markdown("#### Illustrative Synthetic Appliance Profiles (Demo Assumptions Only)")
    profiles = artifact.get("profile_assumptions", {})
    if profiles:
        prof_rows = []
        for key, p in profiles.items():
            prof_rows.append(
                {
                    "Appliance": APPLIANCE_DISPLAY.get(f"{key}_state", key.title()),
                    "Illustrative Nominal Power (W)": p["nominal_power_w"],
                    "Illustrative Nominal PF": p["nominal_pf"],
                    "Session Power Spread (Rel Std)": p["session_power_spread"],
                    "Note": "DEMO ASSUMPTION ONLY (not measured lab spec)",
                }
            )
        st.dataframe(pd.DataFrame(prof_rows), width="stretch", hide_index=True)

# ---------------------------------------------------------------------------
# B. DATASET EXPLORER
# ---------------------------------------------------------------------------
with tabs[1]:
    st.subheader("Synthetic Dataset Explorer")
    st.caption(
        f"Loaded from ml/datasets/synthetic/demo_appliance_dataset.csv | "
        f"Dimensions: {df_synth.shape[0]:,} rows x {df_synth.shape[1]} columns | "
        f"Missing values: {int(df_synth.isna().sum().sum())}"
    )

    d1, d2 = st.columns([1.3, 1.0])
    with d1:
        st.markdown("**Dataset Preview (First 15 Rows)**")
        st.dataframe(df_synth.head(15), width="stretch", hide_index=True)
    with d2:
        st.markdown("**All 8 Binary ON/OFF Combinations**")
        combo_summary = (
            df_synth.groupby(["bulb_state", "diffuser_state", "fan_state"])
            .agg(
                samples=("power", "count"),
                power_mean_w=("power", "mean"),
                pf_mean=("powerFactor", "mean"),
            )
            .reset_index()
        )
        combo_summary["power_mean_w"] = combo_summary["power_mean_w"].round(2)
        combo_summary["pf_mean"] = combo_summary["pf_mean"].round(2)
        st.dataframe(combo_summary, width="stretch", hide_index=True)

    c_left, c_right = st.columns(2)
    with c_left:
        st.markdown("**Per-Appliance ON vs OFF Distribution**")
        fig_app, ax_app = plt.subplots(figsize=(6.5, 3.8))
        style_dark_ax(ax_app, fig_app)
        labels = [APPLIANCE_DISPLAY[t] for t in artifact["target_names"]]
        on_counts = [artifact["class_distribution"][t]["on_1"] for t in artifact["target_names"]]
        off_counts = [artifact["class_distribution"][t]["off_0"] for t in artifact["target_names"]]
        x = np.arange(len(labels))
        w = 0.35
        ax_app.bar(x - w / 2, off_counts, width=w, label="OFF (0)", color="#475569")
        ax_app.bar(x + w / 2, on_counts, width=w, label="ON (1)", color="#10B981")
        ax_app.set_xticks(x)
        ax_app.set_xticklabels(labels)
        ax_app.set_ylabel("Sample Count")
        ax_app.set_title("Appliance Label Balance (Synthetic)")
        ax_app.legend(facecolor="#101C2F", edgecolor="#334155", labelcolor="#E2E8F0")
        fig_app.tight_layout()
        st.pyplot(fig_app)
        plt.close(fig_app)

    with c_right:
        st.markdown("**Electrical Feature Distribution**")
        dist_col = st.selectbox(
            "Select electrical feature",
            options=["power", "apparent_power", "reactive_power", "current", "powerFactor", "voltage", "frequency"],
            index=0,
        )
        fig_hist, ax_hist = plt.subplots(figsize=(6.5, 3.8))
        style_dark_ax(ax_hist, fig_hist)
        ax_hist.hist(df_synth[dist_col], bins=30, color="#22D3EE", edgecolor="#0F172A", alpha=0.85)
        ax_hist.set_xlabel(dist_col)
        ax_hist.set_ylabel("Frequency")
        ax_hist.set_title(f"Distribution of {dist_col} (Synthetic Dataset)")
        fig_hist.tight_layout()
        st.pyplot(fig_hist)
        plt.close(fig_hist)

# ---------------------------------------------------------------------------
# C. MODEL EVALUATION (SYNTHETIC TEST PERFORMANCE)
# ---------------------------------------------------------------------------
with tabs[2]:
    st.subheader("Model Evaluation — SYNTHETIC TEST PERFORMANCE")
    st.markdown(
        """
        <div class="ww-disclosure">
          <strong>SYNTHETIC TEST PERFORMANCE ONLY:</strong> These metrics evaluate generalization across held-out
          <strong>synthetic</strong> sessions via <code>GroupShuffleSplit(groups=session_id)</code>. They do
          <strong>not</strong> represent accuracy on real physical ESP32/PZEM-004T hardware captures.
        </div>
        """,
        unsafe_allow_html=True,
    )

    m1, m2, m3, m4 = st.columns(4)
    with m1:
        kpi_card("Model", "RandomForest", "MultiOutputClassifier (150 trees)")
    with m2:
        kpi_card(
            "Session-Grouped Split",
            f"{len(artifact['train_sessions'])} / {len(artifact['test_sessions'])}",
            f"Train rows: {artifact['train_shape'][0]:,} | Test rows: {artifact['test_shape'][0]:,}",
        )
    with m3:
        kpi_card(
            "Subset Accuracy (Exact 3-Label Match)",
            f"{eval_data['subset_accuracy'] * 100:.2f}%",
            "SYNTHETIC TEST PERFORMANCE",
        )
    with m4:
        kpi_card(
            "Hamming Loss (Lower is Better)",
            f"{eval_data['hamming_loss']:.4f}",
            "SYNTHETIC TEST PERFORMANCE",
        )

    st.caption(
        f"Train sessions: {', '.join(artifact['train_sessions'])} | "
        f"Held-out test sessions: {', '.join(artifact['test_sessions'])}"
    )

    metrics_rows = []
    for target in artifact["target_names"]:
        m = per_app[target]
        metrics_rows.append(
            {
                "Appliance (Synthetic Test)": APPLIANCE_DISPLAY[target],
                "Precision": round(m["precision"], 4),
                "Recall": round(m["recall"], 4),
                "F1-Score": round(m["f1"], 4),
                "Test ON Support": m["support_on"],
                "Test OFF Support": m["support_off"],
            }
        )
    st.dataframe(pd.DataFrame(metrics_rows), width="stretch", hide_index=True)

    st.markdown("#### Confusion Matrices (SYNTHETIC TEST PERFORMANCE)")
    cm_cols = st.columns(3)
    for idx, target in enumerate(artifact["target_names"]):
        cm = np.array(per_app[target]["confusion_matrix"])
        with cm_cols[idx]:
            fig_cm, ax_cm = plt.subplots(figsize=(4.2, 3.6))
            fig_cm.patch.set_facecolor("#101C2F")
            ax_cm.set_facecolor("#0C1524")
            ax_cm.imshow(cm, cmap="Blues")
            ax_cm.set_xticks([0, 1])
            ax_cm.set_yticks([0, 1])
            ax_cm.set_xticklabels(["Pred OFF", "Pred ON"], color="#E2E8F0", fontsize=9)
            ax_cm.set_yticklabels(["True OFF", "True ON"], color="#E2E8F0", fontsize=9)
            ax_cm.set_title(f"{APPLIANCE_DISPLAY[target]}\n(Synthetic Test)", color="#F8FAFC", fontsize=10)
            thresh = cm.max() / 2.0 if cm.max() > 0 else 0.5
            for i in range(2):
                for j in range(2):
                    ax_cm.text(
                        j,
                        i,
                        str(int(cm[i, j])),
                        ha="center",
                        va="center",
                        color="#09111E" if cm[i, j] > thresh else "#F8FAFC",
                        fontweight="bold",
                        fontsize=12,
                    )
            fig_cm.tight_layout()
            st.pyplot(fig_cm)
            plt.close(fig_cm)

# ---------------------------------------------------------------------------
# D. LIVE PREDICTION PLAYGROUND
# ---------------------------------------------------------------------------
with tabs[3]:
    st.subheader("Live Prediction Playground (Synthetic Model)")
    st.markdown(
        """
        <div class="ww-disclosure">
          Predictions below are generated strictly from <strong>illustrative synthetic appliance profiles</strong>
          (~10 W bulb, ~12 W diffuser, ~40 W fan) and are <strong>not</strong> real hardware identification results.
        </div>
        """,
        unsafe_allow_html=True,
    )

    if "pg_voltage" not in st.session_state:
        st.session_state["pg_voltage"] = 232.0
        st.session_state["pg_power"] = 50.2
        st.session_state["pg_pf"] = 0.84
        st.session_state["pg_freq"] = 50.0

    st.markdown("**One-Click Example Scenarios:**")
    btn_cols = st.columns(len(PRESET_SCENARIOS))
    for i, (label, vals) in enumerate(PRESET_SCENARIOS.items()):
        if btn_cols[i].button(label, width="stretch"):
            st.session_state["pg_voltage"] = vals["voltage"]
            st.session_state["pg_power"] = vals["power"]
            st.session_state["pg_pf"] = vals["pf"]
            st.session_state["pg_freq"] = vals["freq"]
            try:
                derived = derive_electrical_inputs(vals["voltage"], vals["power"], vals["pf"], vals["freq"])
                st.session_state["pg_result"] = {
                    "derived": derived,
                    "output": predict_appliance_states(artifact, derived),
                    "error": None,
                }
            except ValueError as exc:
                st.session_state["pg_result"] = {"error": str(exc)}

    in_col, out_col = st.columns([1.0, 1.35])
    with in_col:
        with st.form("prediction_form"):
            st.markdown("**Input Aggregate Measurements**")
            v_in = st.number_input("Voltage (V)", min_value=0.0, max_value=500.0, step=0.5, key="pg_voltage")
            p_in = st.number_input("Active Power (W)", min_value=0.0, max_value=5000.0, step=0.5, key="pg_power")
            pf_in = st.number_input(
                "Power Factor (0.00 - 1.00)",
                min_value=0.0,
                max_value=1.0,
                step=0.01,
                key="pg_pf",
            )
            f_in = st.number_input("Frequency (Hz)", min_value=40.0, max_value=70.0, step=0.1, key="pg_freq")
            submitted = st.form_submit_button("Predict Appliance States", type="primary", width="stretch")

        if submitted or "pg_result" not in st.session_state:
            try:
                derived = derive_electrical_inputs(v_in, p_in, pf_in, f_in)
                st.session_state["pg_result"] = {
                    "derived": derived,
                    "output": predict_appliance_states(artifact, derived),
                    "error": None,
                }
            except ValueError as exc:
                st.session_state["pg_result"] = {"error": str(exc)}

    with out_col:
        res = st.session_state.get("pg_result", {})
        if res.get("error"):
            st.error(f"Invalid electrical input: {res['error']}")
        elif "output" in res:
            derived = res["derived"]
            preds = res["output"]["predictions"]
            probs = res["output"]["probabilities"]

            st.markdown("**Predicted Appliance States (Synthetic Profile Inference)**")
            p_cols = st.columns(3)
            for idx, target in enumerate(artifact["target_names"]):
                is_on = preds[target] == 1
                prob = probs.get(target)
                prob_txt = f"P(ON) = {prob * 100:.1f}%" if prob is not None else "N/A"
                card_cls = "ww-state-on" if is_on else "ww-state-off"
                pill_cls = "ww-pill-on" if is_on else "ww-pill-off"
                state_str = "ON" if is_on else "OFF"
                with p_cols[idx]:
                    st.markdown(
                        f"""
                        <div class="{card_cls}">
                          <div class="ww-kpi-label">{APPLIANCE_DISPLAY[target]}</div>
                          <div class="{pill_cls}">{state_str}</div>
                          <div class="ww-kpi-sub">{prob_txt}</div>
                        </div>
                        """,
                        unsafe_allow_html=True,
                    )

            st.markdown("**Input & Derived Electrical Quantities (`I = P / (V * PF)`, `S = V * I`)**")
            m_df = pd.DataFrame(
                [
                    {
                        "Voltage (V)": derived["voltage"],
                        "Derived Current (A)": derived["current"],
                        "Active Power (W)": derived["power"],
                        "Power Factor": derived["powerFactor"],
                        "Frequency (Hz)": derived["frequency"],
                        "Apparent Power S (VA)": derived["apparent_power"],
                        "Reactive Power Mag Q (VAR)": derived["reactive_power"],
                    }
                ]
            )
            st.dataframe(m_df, width="stretch", hide_index=True)

# ---------------------------------------------------------------------------
# E. METHODOLOGY & LIMITATIONS
# ---------------------------------------------------------------------------
with tabs[4]:
    st.subheader("Research Methodology & Current Disclosures")

    st.markdown(
        """
        1. **Aggregate Electrical Measurement:** A single-point PZEM-004T sensor measures RMS voltage ($V$),
           current ($I$), active power ($P$), cumulative energy ($E$), power factor ($PF$), and utility grid
           frequency ($f$) at the common supply point.
        2. **Feature Extraction:** Derived electrical invariants — apparent power $S = V \\times I$ and non-active /
           reactive magnitude $Q = \\sqrt{S^2 - P^2}$ — capture load phase characteristics beyond wattage alone
           (helpful when two loads have similar wattage, e.g., ~10 W vs. ~12 W, but different power factors).
        3. **Multi-Label Classification:** Multiple appliances can operate at once ($2^3 = 8$ ON/OFF states).
           Wrapping `RandomForestClassifier` inside `MultiOutputClassifier` outputs three simultaneous binary
           predictions (`bulb_state`, `diffuser_state`, `fan_state`).
        4. **Session-Based Evaluation:** Adjacent time-series samples are strongly autocorrelated. Splitting with
           `GroupShuffleSplit(groups=session_id)` holds out whole unseen sessions for testing instead of leaking
           neighboring rows across train and test sets.
        5. **Future ESP32 + PZEM-004T Integration:** Once hardware captures follow `appliance_data_collection_protocol.md`
           using `export-hardware-readings.js` (`deviceId="wattwise-esp32"`, `source="hardware"`) and
           `label_hardware_readings.py`, this same offline training pipeline can be re-run on real labelled sessions.
        """
    )

    st.markdown(
        """
        <div class="ww-disclosure">
          <strong>Mandatory Research Disclosures:</strong>
          <ul>
            <li>The current demonstration uses <strong>synthetic data only</strong>.</li>
            <li>Actual appliance power characteristics (especially for the diffuser and fan speed steps) have <strong>not yet been measured</strong> for this experiment.</li>
            <li><strong>Real hardware validation is pending</strong> until physical ESP32 + PZEM-004T labelled sessions are collected.</li>
            <li>The existing historical hardware dataset (<code>hardware_readings.csv</code>, 1,163 rows) has <strong>no appliance labels</strong> and cannot be used for supervised classification.</li>
            <li>Synthetic test metrics (subset accuracy / Hamming loss / per-appliance F1) <strong>cannot establish real-world accuracy</strong>.</li>
          </ul>
        </div>
        """,
        unsafe_allow_html=True,
    )
