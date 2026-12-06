"""Train and evaluate a synthetic multi-label RandomForest demo model for WattWise.

SYNTHETIC DEMO MODEL ONLY — NEVER USES UNLABELLED REAL HARDWARE DATA.
Uses GroupShuffleSplit by session_id to prevent row-level data leakage, evaluates
on unseen synthetic sessions, and saves the model + metadata to:
  ml/models/demo_synthetic_model.joblib
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys
from typing import Any, Optional

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    hamming_loss,
    precision_score,
    recall_score,
)
from sklearn.model_selection import GroupShuffleSplit
from sklearn.multioutput import MultiOutputClassifier

SRC_DIR = Path(__file__).resolve().parent
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from generate_demo_data import (  # noqa: E402
    DemoDatasetConfig,
    FEATURE_COLUMNS,
    TARGET_COLUMNS,
    default_output_path as default_dataset_path,
    generate_synthetic_dataset,
)

MODEL_NAME = "MultiOutputClassifier(RandomForestClassifier)"


def default_model_path() -> Path:
    ml_root = Path(__file__).resolve().parent.parent
    models_dir = ml_root / "models"
    models_dir.mkdir(parents=True, exist_ok=True)
    return models_dir / "demo_synthetic_model.joblib"


def derive_electrical_inputs(
    voltage: float,
    power: float,
    power_factor: float,
    frequency: float,
) -> dict[str, float]:
    """Validate manual electrical inputs and derive current, apparent power, and reactive power.

    Raises:
        ValueError: If inputs are non-finite, out of physical range, or division by zero would occur.
    """
    vals = {"voltage": voltage, "power": power, "powerFactor": power_factor, "frequency": frequency}
    for name, val in vals.items():
        if val is None or not np.isfinite(float(val)):
            raise ValueError(f"{name} must be a finite number.")

    v = float(voltage)
    p = float(power)
    pf = float(power_factor)
    f = float(frequency)

    if v <= 0 or v > 500:
        raise ValueError("Voltage must be > 0 V and <= 500 V.")
    if p < 0 or p > 50000:
        raise ValueError("Active power must be between 0 W and 50,000 W.")
    if f < 40 or f > 70:
        raise ValueError("Frequency must be between 40 Hz and 70 Hz.")

    if p == 0.0:
        if pf < 0 or pf > 1:
            raise ValueError("Power factor must be between 0.0 and 1.0.")
        return {
            "voltage": round(v, 2),
            "current": 0.0,
            "power": 0.0,
            "powerFactor": round(pf, 2),
            "frequency": round(f, 2),
            "apparent_power": 0.0,
            "reactive_power": 0.0,
        }

    if pf <= 0 or pf > 1:
        raise ValueError("Power factor must be in (0.0, 1.0] when active power > 0 W.")

    current = p / (v * pf)
    apparent_power = v * current
    reactive_power = float(np.sqrt(max(apparent_power ** 2 - p ** 2, 0.0)))

    return {
        "voltage": round(v, 2),
        "current": round(current, 4),
        "power": round(p, 2),
        "powerFactor": round(pf, 2),
        "frequency": round(f, 2),
        "apparent_power": round(apparent_power, 4),
        "reactive_power": round(reactive_power, 4),
    }


def predict_appliance_states(
    artifact: dict[str, Any],
    derived_inputs: dict[str, float],
) -> dict[str, Any]:
    """Run multi-label prediction and extract per-appliance probabilities from a loaded artifact."""
    model = artifact["model"]
    feature_names = artifact["feature_names"]
    target_names = artifact["target_names"]

    X = pd.DataFrame([[derived_inputs[col] for col in feature_names]], columns=feature_names)
    pred = model.predict(X)[0]

    probabilities: dict[str, Optional[float]] = {}
    if hasattr(model, "estimators_"):
        for idx, target in enumerate(target_names):
            est = model.estimators_[idx]
            if hasattr(est, "predict_proba"):
                proba = est.predict_proba(X)[0]
                classes = list(est.classes_)
                if 1 in classes:
                    probabilities[target] = float(proba[classes.index(1)])
                else:
                    probabilities[target] = 1.0 if int(pred[idx]) == 1 else 0.0
            else:
                probabilities[target] = None
    else:
        for target in target_names:
            probabilities[target] = None

    return {
        "predictions": {target: int(pred[idx]) for idx, target in enumerate(target_names)},
        "probabilities": probabilities,
    }


def _validate_synthetic_dataframe(df: pd.DataFrame) -> None:
    """Validate dataset completeness, absence of NaNs, and presence of all 8 combinations."""
    required = set(FEATURE_COLUMNS) | set(TARGET_COLUMNS) | {"session_id"}
    missing = required - set(df.columns)
    if missing:
        raise ValueError(f"Dataset is missing required columns: {sorted(missing)}")

    if df[list(required)].isna().any().any():
        raise ValueError("Dataset contains missing values in required feature, target, or session columns.")

    combos = df.groupby(TARGET_COLUMNS).ngroups
    if combos != 8:
        raise ValueError(f"Expected all 8 ON/OFF combinations in dataset, found {combos}.")

    if df["session_id"].nunique() < 2:
        raise ValueError("At least 2 distinct sessions are required for GroupShuffleSplit.")


def train_and_evaluate(
    df: pd.DataFrame,
    dataset_metadata: Optional[dict] = None,
    test_size: float = 0.25,
    random_seed: int = 42,
    n_estimators: int = 150,
) -> dict[str, Any]:
    """Train MultiOutputClassifier(RandomForestClassifier) using session-grouped splits."""
    _validate_synthetic_dataframe(df)

    splitter = GroupShuffleSplit(n_splits=1, test_size=test_size, random_state=random_seed)
    X_all = df[FEATURE_COLUMNS]
    y_all = df[TARGET_COLUMNS].astype(int)
    groups = df["session_id"]

    train_idx, test_idx = next(splitter.split(X_all, y_all, groups=groups))

    train_sessions = sorted(df.iloc[train_idx]["session_id"].unique().tolist())
    test_sessions = sorted(df.iloc[test_idx]["session_id"].unique().tolist())
    overlap = set(train_sessions) & set(test_sessions)
    if overlap:
        raise RuntimeError(f"Session leakage detected across split: {overlap}")

    X_train, X_test = X_all.iloc[train_idx], X_all.iloc[test_idx]
    y_train, y_test = y_all.iloc[train_idx], y_all.iloc[test_idx]

    base_rf = RandomForestClassifier(
        n_estimators=n_estimators,
        max_depth=12,
        min_samples_leaf=2,
        random_state=random_seed,
        n_jobs=-1,
    )
    clf = MultiOutputClassifier(base_rf)
    clf.fit(X_train, y_train)

    y_pred = pd.DataFrame(clf.predict(X_test), columns=TARGET_COLUMNS, index=y_test.index)

    subset_acc = float(accuracy_score(y_test, y_pred))
    h_loss = float(hamming_loss(y_test, y_pred))

    per_appliance: dict[str, dict[str, Any]] = {}
    for target in TARGET_COLUMNS:
        yt = y_test[target]
        yp = y_pred[target]
        cm = confusion_matrix(yt, yp, labels=[0, 1])
        per_appliance[target] = {
            "precision": float(precision_score(yt, yp, zero_division=0)),
            "recall": float(recall_score(yt, yp, zero_division=0)),
            "f1": float(f1_score(yt, yp, zero_division=0)),
            "support_on": int((yt == 1).sum()),
            "support_off": int((yt == 0).sum()),
            "confusion_matrix": cm.tolist(),
        }

    # Summarize class and combination counts
    class_dist = {
        target: {
            "off_0": int((df[target] == 0).sum()),
            "on_1": int((df[target] == 1).sum()),
        }
        for target in TARGET_COLUMNS
    }
    combo_df = (
        df.groupby(TARGET_COLUMNS)
        .size()
        .reset_index(name="count")
        .sort_values(TARGET_COLUMNS)
    )
    combination_counts = combo_df.to_dict(orient="records")

    meta = dataset_metadata or {}
    return {
        "model": clf,
        "model_name": MODEL_NAME,
        "is_synthetic": True,
        "warning": "SYNTHETIC DEMO MODEL ONLY — TRAINED ON ILLUSTRATIVE SYNTHETIC DATA, NOT REAL HARDWARE.",
        "feature_names": list(FEATURE_COLUMNS),
        "target_names": list(TARGET_COLUMNS),
        "random_seed": random_seed,
        "n_estimators": n_estimators,
        "split_method": "GroupShuffleSplit(groups=session_id)",
        "test_size": test_size,
        "dataset_shape": list(df.shape),
        "train_shape": list(X_train.shape),
        "test_shape": list(X_test.shape),
        "total_sessions": int(df["session_id"].nunique()),
        "train_sessions": train_sessions,
        "test_sessions": test_sessions,
        "class_distribution": class_dist,
        "combination_counts": combination_counts,
        "synthetic_evaluation": {
            "subset_accuracy": subset_acc,
            "hamming_loss": h_loss,
            "per_appliance": per_appliance,
        },
        "profile_assumptions": meta.get("illustrative_profiles", {}),
        "dataset_metadata": meta,
    }


def ensure_demo_assets(
    dataset_path: Optional[Path] = None,
    model_path: Optional[Path] = None,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Load existing synthetic demo dataset & model, or generate/train them if missing."""
    ds_path = dataset_path or default_dataset_path()
    mdl_path = model_path or default_model_path()

    meta_path = ds_path.with_suffix(".meta.json")
    dataset_meta: dict[str, Any] = {}

    if ds_path.exists():
        df = pd.read_csv(ds_path)
        if meta_path.exists():
            dataset_meta = json.loads(meta_path.read_text(encoding="utf-8"))
    else:
        cfg = DemoDatasetConfig()
        df, dataset_meta = generate_synthetic_dataset(cfg)
        ds_path.parent.mkdir(parents=True, exist_ok=True)
        df.to_csv(ds_path, index=False)
        meta_path.write_text(json.dumps(dataset_meta, indent=2), encoding="utf-8")

    if mdl_path.exists():
        artifact = joblib.load(mdl_path)
    else:
        artifact = train_and_evaluate(df, dataset_metadata=dataset_meta)
        mdl_path.parent.mkdir(parents=True, exist_ok=True)
        joblib.dump(artifact, mdl_path)

    return df, artifact


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Train synthetic multi-label RandomForest demo model for WattWise."
    )
    parser.add_argument(
        "--dataset",
        type=Path,
        default=default_dataset_path(),
        help="Path to synthetic CSV (default: ml/datasets/synthetic/demo_appliance_dataset.csv).",
    )
    parser.add_argument(
        "--model-out",
        type=Path,
        default=default_model_path(),
        help="Path to save model bundle (default: ml/models/demo_synthetic_model.joblib).",
    )
    parser.add_argument("--test-size", type=float, default=0.25, help="Fraction of sessions held out for test.")
    parser.add_argument("--seed", type=int, default=42, help="Random seed for split and RandomForest.")
    args = parser.parse_args(argv)

    real_paths = {
        (Path(__file__).resolve().parent.parent / "datasets" / "raw" / "hardware_readings.csv").resolve(),
        (Path(__file__).resolve().parent.parent / "datasets" / "processed" / "hardware_features.csv").resolve(),
    }
    if args.dataset.resolve() in real_paths:
        raise ValueError("Refusing to train supervised model on unlabelled real hardware datasets.")

    if not args.dataset.exists():
        raise FileNotFoundError(f"Synthetic dataset not found: {args.dataset}")

    df = pd.read_csv(args.dataset)
    meta_path = args.dataset.with_suffix(".meta.json")
    dataset_meta = json.loads(meta_path.read_text(encoding="utf-8")) if meta_path.exists() else {}

    artifact = train_and_evaluate(
        df=df,
        dataset_metadata=dataset_meta,
        test_size=args.test_size,
        random_seed=args.seed,
    )

    args.model_out.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(artifact, args.model_out)

    ev = artifact["synthetic_evaluation"]
    print("[SYNTHETIC DEMO] Model trained successfully.")
    print(f"Model           : {artifact['model_name']}")
    print(f"Dataset shape   : {tuple(artifact['dataset_shape'])} ({artifact['total_sessions']} sessions)")
    print(f"Train / Test    : {tuple(artifact['train_shape'])} ({len(artifact['train_sessions'])} sessions) / {tuple(artifact['test_shape'])} ({len(artifact['test_sessions'])} sessions)")
    print(f"Subset accuracy : {ev['subset_accuracy']:.4f} (SYNTHETIC TEST)")
    print(f"Hamming loss    : {ev['hamming_loss']:.4f} (SYNTHETIC TEST)")
    for target, metrics in ev["per_appliance"].items():
        print(
            f"  {target:<15} P={metrics['precision']:.4f} R={metrics['recall']:.4f} "
            f"F1={metrics['f1']:.4f} CM={metrics['confusion_matrix']}"
        )
    print(f"Saved model     : {args.model_out.resolve()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
