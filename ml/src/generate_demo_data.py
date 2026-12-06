"""Synthetic multi-label appliance telemetry generator for the WattWise Streamlit demo.

SYNTHETIC DATA ONLY — NOT REAL HARDWARE MEASUREMENTS.
Generates reproducible, session-grouped electrical telemetry across all 8 binary
ON/OFF combinations of (bulb_state, diffuser_state, fan_state) using configurable
illustrative profiles and AC power relationships.

Never modifies hardware_readings.csv or hardware_features.csv.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass, asdict
from itertools import product
import json
from pathlib import Path
from typing import Optional

import numpy as np
import pandas as pd

TARGET_COLUMNS = ["bulb_state", "diffuser_state", "fan_state"]
FEATURE_COLUMNS = [
    "voltage",
    "current",
    "power",
    "powerFactor",
    "frequency",
    "apparent_power",
]


@dataclass(frozen=True)
class ApplianceProfile:
    """Illustrative synthetic electrical profile for a single demo appliance."""

    name: str
    nominal_power_w: float
    nominal_pf: float
    session_power_spread: float  # Relative std across sessions (simulates unit/speed variance)
    session_pf_spread: float     # Absolute std of PF across sessions


@dataclass(frozen=True)
class DemoDatasetConfig:
    """Configuration for generating the synthetic WattWise demo dataset."""

    n_sessions: int = 12
    samples_per_combination: int = 30
    noise_level: float = 0.035
    random_seed: int = 42
    nominal_voltage_v: float = 230.0
    nominal_frequency_hz: float = 50.0
    bulb_nominal_w: float = 10.0
    diffuser_nominal_w: float = 12.0
    fan_nominal_w: float = 40.0


def default_output_path() -> Path:
    ml_root = Path(__file__).resolve().parent.parent
    out_dir = ml_root / "datasets" / "synthetic"
    out_dir.mkdir(parents=True, exist_ok=True)
    return out_dir / "demo_appliance_dataset.csv"


def build_profiles(config: DemoDatasetConfig) -> dict[str, ApplianceProfile]:
    """Build illustrative appliance profiles (DEMO ASSUMPTIONS ONLY, not lab specs)."""
    return {
        "bulb": ApplianceProfile(
            name="bulb",
            nominal_power_w=config.bulb_nominal_w,
            nominal_pf=0.90,
            session_power_spread=0.10,
            session_pf_spread=0.03,
        ),
        "diffuser": ApplianceProfile(
            name="diffuser",
            nominal_power_w=config.diffuser_nominal_w,
            nominal_pf=0.76,
            session_power_spread=0.14,
            session_pf_spread=0.05,
        ),
        "fan": ApplianceProfile(
            name="fan",
            nominal_power_w=config.fan_nominal_w,
            nominal_pf=0.82,
            session_power_spread=0.15,
            session_pf_spread=0.04,
        ),
    }


def generate_synthetic_dataset(config: Optional[DemoDatasetConfig] = None) -> tuple[pd.DataFrame, dict]:
    """Generate a synthetic multi-label telemetry DataFrame covering all 8 ON/OFF combinations.

    Returns:
        (df, metadata_dict) where df is clearly synthetic and contains zero NaNs.
    """
    cfg = config or DemoDatasetConfig()
    if cfg.n_sessions < 2:
        raise ValueError("n_sessions must be at least 2 for session-grouped train/test splitting.")
    if cfg.samples_per_combination < 1:
        raise ValueError("samples_per_combination must be >= 1.")
    if cfg.noise_level < 0:
        raise ValueError("noise_level must be non-negative.")

    rng = np.random.default_rng(cfg.random_seed)
    profiles = build_profiles(cfg)
    combinations = list(product([0, 1], [0, 1], [0, 1]))

    rows = []
    for sess_idx in range(1, cfg.n_sessions + 1):
        session_id = f"SYN_S{sess_idx:02d}"

        # Independent session-level grid baseline and appliance draw variations
        session_voltage_base = float(np.clip(rng.normal(cfg.nominal_voltage_v, 3.2), 222.0, 240.0))

        bulb_p_sess = float(np.clip(
            profiles["bulb"].nominal_power_w * rng.normal(1.0, profiles["bulb"].session_power_spread),
            7.5,
            13.0,
        ))
        bulb_pf_sess = float(np.clip(
            rng.normal(profiles["bulb"].nominal_pf, profiles["bulb"].session_pf_spread),
            0.80,
            0.98,
        ))

        diff_p_sess = float(np.clip(
            profiles["diffuser"].nominal_power_w * rng.normal(1.0, profiles["diffuser"].session_power_spread),
            8.5,
            16.0,
        ))
        diff_pf_sess = float(np.clip(
            rng.normal(profiles["diffuser"].nominal_pf, profiles["diffuser"].session_pf_spread),
            0.62,
            0.88,
        ))

        fan_p_sess = float(np.clip(
            profiles["fan"].nominal_power_w * rng.normal(1.0, profiles["fan"].session_power_spread),
            30.0,
            50.0,
        ))
        fan_pf_sess = float(np.clip(
            rng.normal(profiles["fan"].nominal_pf, profiles["fan"].session_pf_spread),
            0.70,
            0.93,
        ))

        # Per-appliance reactive power Q = P * tan(arccos(PF))
        bulb_q_sess = bulb_p_sess * float(np.tan(np.arccos(bulb_pf_sess)))
        diff_q_sess = diff_p_sess * float(np.tan(np.arccos(diff_pf_sess)))
        fan_q_sess = fan_p_sess * float(np.tan(np.arccos(fan_pf_sess)))

        # Randomize combination sequence per session to avoid order artifacts
        combo_order = [combinations[i] for i in rng.permutation(len(combinations))]

        for bulb_on, diff_on, fan_on in combo_order:
            for _ in range(cfg.samples_per_combination):
                voltage = round(float(np.clip(session_voltage_base + rng.normal(0.0, 0.55), 220.0, 242.0)), 1)
                frequency = round(float(np.clip(cfg.nominal_frequency_hz + rng.normal(0.0, 0.06), 49.7, 50.3)), 1)

                if bulb_on == 0 and diff_on == 0 and fan_on == 0:
                    # OFF / idle baseline: near-zero power & current
                    power = 0.0
                    current = 0.0
                    power_factor = 0.0
                    apparent_power = 0.0
                    reactive_power = 0.0
                else:
                    base_p = bulb_on * bulb_p_sess + diff_on * diff_p_sess + fan_on * fan_p_sess
                    base_q = bulb_on * bulb_q_sess + diff_on * diff_q_sess + fan_on * fan_q_sess

                    # Add proportional + small floor measurement noise
                    p_noisy = max(
                        0.5,
                        base_p + rng.normal(0.0, base_p * cfg.noise_level + 0.15),
                    )
                    q_noisy = max(
                        0.1,
                        base_q + rng.normal(0.0, max(base_q, 1.0) * cfg.noise_level + 0.10),
                    )
                    s_true = float(np.hypot(p_noisy, q_noisy))
                    pf_raw = float(np.clip(p_noisy / s_true, 0.35, 0.99))

                    power = round(p_noisy, 2)
                    power_factor = round(pf_raw, 2)
                    # Derive current consistently from P = V * I * PF -> I = P / (V * PF)
                    current = round(power / (voltage * power_factor), 4)
                    apparent_power = round(voltage * current, 4)

                    # Re-check S >= P after quantization; adjust Q safely if rounding caused tiny <0 gap
                    diff_sq = apparent_power ** 2 - power ** 2
                    if diff_sq < 0:
                        apparent_power = round(power / power_factor, 4)
                        current = round(apparent_power / voltage, 4)
                        diff_sq = max(apparent_power ** 2 - power ** 2, 0.0)
                    reactive_power = round(float(np.sqrt(diff_sq)), 4)

                rows.append(
                    {
                        "session_id": session_id,
                        "voltage": voltage,
                        "current": current,
                        "power": power,
                        "powerFactor": power_factor,
                        "frequency": frequency,
                        "apparent_power": apparent_power,
                        "reactive_power": reactive_power,
                        "bulb_state": int(bulb_on),
                        "diffuser_state": int(diff_on),
                        "fan_state": int(fan_on),
                    }
                )

    df = pd.DataFrame(rows)
    metadata = {
        "is_synthetic": True,
        "warning": "SYNTHETIC DEMO DATA ONLY. NOT REAL HARDWARE MEASUREMENTS.",
        "config": asdict(cfg),
        "illustrative_profiles": {k: asdict(v) for k, v in profiles.items()},
        "row_count": int(len(df)),
        "session_count": int(df["session_id"].nunique()),
        "combinations_present": int(
            df.groupby(TARGET_COLUMNS).ngroups
        ),
    }
    return df, metadata


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Generate synthetic multi-label WattWise appliance telemetry for the Streamlit demo."
    )
    parser.add_argument("--sessions", type=int, default=12, help="Number of synthetic sessions (default: 12).")
    parser.add_argument(
        "--samples-per-combo",
        type=int,
        default=30,
        help="Samples per ON/OFF combination per session (default: 30).",
    )
    parser.add_argument("--noise-level", type=float, default=0.035, help="Relative measurement noise level.")
    parser.add_argument("--seed", type=int, default=42, help="Random seed for reproducibility.")
    parser.add_argument("--bulb-power", type=float, default=10.0, help="Illustrative bulb nominal power (W).")
    parser.add_argument("--diffuser-power", type=float, default=12.0, help="Illustrative diffuser nominal power (W).")
    parser.add_argument("--fan-power", type=float, default=40.0, help="Illustrative fan nominal power (W).")
    parser.add_argument(
        "--output",
        type=Path,
        default=default_output_path(),
        help="Output CSV path inside ml/datasets/synthetic/.",
    )
    args = parser.parse_args(argv)

    cfg = DemoDatasetConfig(
        n_sessions=args.sessions,
        samples_per_combination=args.samples_per_combo,
        noise_level=args.noise_level,
        random_seed=args.seed,
        bulb_nominal_w=args.bulb_power,
        diffuser_nominal_w=args.diffuser_power,
        fan_nominal_w=args.fan_power,
    )

    df, metadata = generate_synthetic_dataset(cfg)

    protected = {
        (Path(__file__).resolve().parent.parent / "datasets" / "raw" / "hardware_readings.csv").resolve(),
        (Path(__file__).resolve().parent.parent / "datasets" / "processed" / "hardware_features.csv").resolve(),
    }
    if args.output.resolve() in protected:
        raise ValueError("Refusing to write synthetic data to real hardware dataset paths.")

    args.output.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(args.output, index=False)

    meta_path = args.output.with_suffix(".meta.json")
    meta_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")

    print("[SYNTHETIC DEMO] Dataset generated successfully.")
    print(f"Shape        : {df.shape}")
    print(f"Sessions     : {metadata['session_count']}")
    print(f"Combinations : {metadata['combinations_present']} / 8")
    print(f"Saved CSV    : {args.output.resolve()}")
    print(f"Saved Meta   : {meta_path.resolve()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
