"""Unit tests for the WattWise synthetic ML demonstration pipeline.

SYNTHETIC FIXTURES ONLY — DOES NOT TOUCH REAL HARDWARE DATASETS.
"""

from __future__ import annotations

from pathlib import Path
import sys
import tempfile
import unittest

import joblib
import numpy as np
import pandas as pd

ML_ROOT = Path(__file__).resolve().parent.parent
SRC_DIR = ML_ROOT / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from generate_demo_data import (  # noqa: E402
    DemoDatasetConfig,
    FEATURE_COLUMNS,
    TARGET_COLUMNS,
    generate_synthetic_dataset,
)
from train_demo_model import (  # noqa: E402
    derive_electrical_inputs,
    predict_appliance_states,
    train_and_evaluate,
)


class TestDemoPipeline(unittest.TestCase):
    """Test synthetic dataset generation, physics checks, training, reload, and Streamlit app."""

    def test_synthetic_dataset_and_electrical_consistency(self) -> None:
        cfg = DemoDatasetConfig(n_sessions=6, samples_per_combination=10, random_seed=123)
        df, meta = generate_synthetic_dataset(cfg)

        self.assertTrue(meta["is_synthetic"])
        self.assertEqual(len(df), 6 * 8 * 10)
        self.assertEqual(df.groupby(TARGET_COLUMNS).ngroups, 8)
        self.assertEqual(int(df.isna().sum().sum()), 0)

        # Verify each session covers all 8 combinations
        for _, grp in df.groupby("session_id"):
            self.assertEqual(grp.groupby(TARGET_COLUMNS).ngroups, 8)

        # Electrical consistency: S = V * I, S >= P, P ~= V * I * PF
        s_calc = df["voltage"] * df["current"]
        self.assertTrue(np.allclose(df["apparent_power"], s_calc, atol=1e-3))
        self.assertTrue((df["apparent_power"] + 1e-4 >= df["power"]).all())

        active = df[df["power"] > 0]
        p_calc = active["voltage"] * active["current"] * active["powerFactor"]
        self.assertTrue((np.abs(active["power"] - p_calc) <= 0.35).all())

    def test_session_split_training_reload_and_prediction(self) -> None:
        cfg = DemoDatasetConfig(n_sessions=8, samples_per_combination=15, random_seed=7)
        df, meta = generate_synthetic_dataset(cfg)

        artifact = train_and_evaluate(df, dataset_metadata=meta, test_size=0.25, random_seed=7, n_estimators=40)

        # Zero session leakage between train and test
        train_sess = set(artifact["train_sessions"])
        test_sess = set(artifact["test_sessions"])
        self.assertTrue(len(train_sess) > 0 and len(test_sess) > 0)
        self.assertTrue(train_sess.isdisjoint(test_sess))

        ev = artifact["synthetic_evaluation"]
        self.assertGreaterEqual(ev["subset_accuracy"], 0.0)
        self.assertLessEqual(ev["subset_accuracy"], 1.0)
        self.assertGreaterEqual(ev["hamming_loss"], 0.0)
        self.assertLessEqual(ev["hamming_loss"], 1.0)

        # Serialize and reload model artifact
        with tempfile.TemporaryDirectory() as tmpdir:
            mdl_path = Path(tmpdir) / "test_demo_model.joblib"
            joblib.dump(artifact, mdl_path)
            reloaded = joblib.load(mdl_path)

        derived = derive_electrical_inputs(voltage=230.0, power=50.0, power_factor=0.84, frequency=50.0)
        self.assertAlmostEqual(derived["current"], 50.0 / (230.0 * 0.84), places=3)
        self.assertAlmostEqual(derived["apparent_power"], derived["voltage"] * derived["current"], places=2)

        res = predict_appliance_states(reloaded, derived)
        preds = res["predictions"]
        probs = res["probabilities"]

        # Must output three binary predictions + probabilities in [0, 1]
        self.assertEqual(list(preds.keys()), TARGET_COLUMNS)
        for t in TARGET_COLUMNS:
            self.assertIn(preds[t], (0, 1))
            self.assertGreaterEqual(probs[t], 0.0)
            self.assertLessEqual(probs[t], 1.0)

    def test_invalid_input_handling(self) -> None:
        # OFF baseline (0 W, 0 PF) must succeed without ZeroDivisionError
        off_inputs = derive_electrical_inputs(voltage=230.0, power=0.0, power_factor=0.0, frequency=50.0)
        self.assertEqual(off_inputs["current"], 0.0)
        self.assertEqual(off_inputs["apparent_power"], 0.0)

        with self.assertRaises(ValueError):
            derive_electrical_inputs(voltage=230.0, power=10.0, power_factor=0.0, frequency=50.0)
        with self.assertRaises(ValueError):
            derive_electrical_inputs(voltage=230.0, power=10.0, power_factor=1.2, frequency=50.0)
        with self.assertRaises(ValueError):
            derive_electrical_inputs(voltage=0.0, power=10.0, power_factor=0.9, frequency=50.0)
        with self.assertRaises(ValueError):
            derive_electrical_inputs(voltage=230.0, power=-5.0, power_factor=0.9, frequency=50.0)
        with self.assertRaises(ValueError):
            derive_electrical_inputs(voltage=230.0, power=10.0, power_factor=0.9, frequency=25.0)
        with self.assertRaises(ValueError):
            derive_electrical_inputs(voltage=float("nan"), power=10.0, power_factor=0.9, frequency=50.0)

    def test_streamlit_app_renders_cleanly(self) -> None:
        from streamlit.testing.v1 import AppTest

        app_path = ML_ROOT / "demo_web" / "app.py"
        at = AppTest.from_file(str(app_path), default_timeout=20)
        at.run()
        self.assertFalse(at.exception, f"Streamlit AppTest raised exception: {at.exception}")

        # Test one-click scenario preset button & prediction rerun
        bulb_fan_btn = next((b for b in at.button if "Bulb + Fan" in b.label), None)
        self.assertIsNotNone(bulb_fan_btn, "Expected Bulb + Fan preset button in Playground")
        bulb_fan_btn.click().run()
        self.assertFalse(at.exception, f"Preset button click raised exception: {at.exception}")
        self.assertIn("pg_result", at.session_state)
        self.assertIsNone(at.session_state["pg_result"]["error"])
        preds = at.session_state["pg_result"]["output"]["predictions"]
        self.assertEqual(set(preds.keys()), set(TARGET_COLUMNS))


if __name__ == "__main__":
    unittest.main()
