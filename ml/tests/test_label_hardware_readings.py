"""Unit tests for ml/src/label_hardware_readings.py.

SYNTHETIC TEST FIXTURES ONLY — COMPLETELY SEPARATE FROM REAL HARDWARE DATA.
None of the telemetry values below come from real hardware or touch datasets/raw/.
"""

from __future__ import annotations

from pathlib import Path
import sys
import tempfile
import unittest

import pandas as pd

# Allow importing from ml/src cleanly regardless of test runner CWD
SRC_DIR = Path(__file__).resolve().parent.parent / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from label_hardware_readings import label_telemetry, main  # noqa: E402


def _make_synthetic_telemetry(rows: list[tuple[str, str, float]]) -> pd.DataFrame:
    """Create synthetic telemetry fixture rows (timestamp, sampleId, power)."""
    return pd.DataFrame(
        [
            {
                "timestamp": ts,
                "deviceId": "SYNTHETIC_TEST_DEVICE",
                "sampleId": sid,
                "source": "synthetic_unit_test",
                "pzemConnected": True,
                "deviceConnected": True,
                "voltage": 230.0,
                "current": 0.05,
                "power": pwr,
                "energy": 0.01,
                "powerFactor": 0.9,
                "frequency": 50.0,
            }
            for ts, sid, pwr in rows
        ]
    )


def _make_synthetic_events(rows: list[tuple]) -> pd.DataFrame:
    """Create synthetic appliance state events matching appliance_state_events.csv schema."""
    columns = [
        "timestamp_utc",
        "experiment_id",
        "session_id",
        "event_type",
        "bulb_state",
        "diffuser_state",
        "fan_state",
        "fan_speed",
        "operating_phase",
        "notes",
    ]
    return pd.DataFrame(rows, columns=columns)


class TestLabelHardwareReadings(unittest.TestCase):
    """Verify timestamp synchronization, labelling, guard bands, and edge cases."""

    def test_appliance_on_off_multi_and_guard_bands(self) -> None:
        # SYNTHETIC TEST FIXTURE ONLY
        telemetry = _make_synthetic_telemetry(
            [
                ("2026-12-10T10:00:00.000Z", "syn-1", 0.0),   # session_start (000), near transition (0s)
                ("2026-12-10T10:00:20.000Z", "syn-2", 0.0),   # idle steady (000), outside +/-8s guard (20s)
                ("2026-12-10T10:01:02.000Z", "syn-3", 9.8),   # 2s after bulb ON -> near_transition=True
                ("2026-12-10T10:01:25.000Z", "syn-4", 9.9),   # steady bulb ON -> near_transition=False
                ("2026-12-10T10:02:05.000Z", "syn-5", 45.0),  # 5s after multi-appliance ON -> near_transition=True
                ("2026-12-10T10:02:30.000Z", "syn-6", 44.5),  # steady multi ON (1,1,1,speed=2)
                ("2026-12-10T10:03:00.000Z", "syn-7", 0.0),   # exact switch OFF (0,0,0,0) -> near_transition=True
                ("2026-12-10T10:03:20.000Z", "syn-8", 0.0),   # steady OFF before session_end (dist to 10:04:00 is 40s)
            ]
        )

        events = _make_synthetic_events(
            [
                ("2026-12-10T10:00:00Z", "EXP_SYN_01", "S1", "session_start", 0, 0, 0, 0, "idle", "baseline"),
                ("2026-12-10T10:01:00Z", "EXP_SYN_01", "S1", "state_change", 1, 0, 0, 0, "startup_transient", "bulb on"),
                ("2026-12-10T10:02:00Z", "EXP_SYN_01", "S1", "state_change", 1, 1, 1, 2, "steady_state", "all on fan spd 2"),
                ("2026-12-10T10:03:00Z", "EXP_SYN_01", "S1", "state_change", 0, 0, 0, 0, "idle", "all off"),
                ("2026-12-10T10:04:00Z", "EXP_SYN_01", "S1", "session_end", 0, 0, 0, 0, "ended", "end S1"),
            ]
        )

        out = label_telemetry(telemetry, events, guard_seconds=8.0)

        # All 8 rows preserved (transitions & startup kept)
        self.assertEqual(len(out), 8)
        self.assertTrue((out["label_status"] == "labelled").all())

        # Row 0 & 1: Idle (0, 0, 0, 0)
        self.assertEqual((out.loc[0, "bulb_state"], out.loc[0, "fan_state"]), (0, 0))
        self.assertTrue(bool(out.loc[0, "near_transition"]))
        self.assertFalse(bool(out.loc[1, "near_transition"]))

        # Row 2 & 3: Bulb switched ON (1, 0, 0, 0)
        self.assertEqual(
            tuple(out.loc[2, ["bulb_state", "diffuser_state", "fan_state", "fan_speed"]]),
            (1, 0, 0, 0),
        )
        self.assertEqual(out.loc[2, "operating_phase"], "startup_transient")
        self.assertTrue(bool(out.loc[2, "near_transition"]))
        self.assertAlmostEqual(float(out.loc[2, "seconds_to_nearest_transition"]), 2.0, places=3)
        self.assertFalse(bool(out.loc[3, "near_transition"]))

        # Row 4 & 5: Multiple appliances ON simultaneously (1, 1, 1, 2)
        self.assertEqual(
            tuple(out.loc[5, ["bulb_state", "diffuser_state", "fan_state", "fan_speed"]]),
            (1, 1, 1, 2),
        )
        self.assertTrue(bool(out.loc[4, "near_transition"]))
        self.assertFalse(bool(out.loc[5, "near_transition"]))

        # Row 6 & 7: Switched back OFF (0, 0, 0, 0)
        self.assertEqual(
            tuple(out.loc[7, ["bulb_state", "diffuser_state", "fan_state", "fan_speed"]]),
            (0, 0, 0, 0),
        )
        self.assertTrue(bool(out.loc[6, "near_transition"]))
        self.assertFalse(bool(out.loc[7, "near_transition"]))

    def test_missing_event_coverage_marked_unlabelled(self) -> None:
        # SYNTHETIC TEST FIXTURE ONLY
        telemetry = _make_synthetic_telemetry(
            [
                ("2026-12-10T09:59:00Z", "syn-before", 5.0),  # Before session_start -> unlabelled
                ("2026-12-10T10:00:30Z", "syn-s1", 10.0),     # Inside S1 -> labelled
                ("2026-12-10T10:02:00Z", "syn-gap", 5.0),     # Between S1 end and S2 start -> unlabelled
                ("2026-12-10T10:05:30Z", "syn-s2", 25.0),     # Inside S2 -> labelled
                ("2026-12-10T10:07:00Z", "syn-after", 0.0),   # After S2 end -> unlabelled
            ]
        )

        events = _make_synthetic_events(
            [
                ("2026-12-10T10:00:00Z", "EXP_1", "S1", "session_start", 1, 0, 0, 0, "steady_state", "S1"),
                ("2026-12-10T10:01:00Z", "EXP_1", "S1", "session_end", 1, 0, 0, 0, "ended", "end S1"),
                ("2026-12-10T10:05:00Z", "EXP_2", "S2", "session_start", 0, 1, 0, 0, "steady_state", "S2"),
                ("2026-12-10T10:06:00Z", "EXP_2", "S2", "session_end", 0, 1, 0, 0, "ended", "end S2"),
            ]
        )

        out = label_telemetry(telemetry, events, guard_seconds=5.0)

        self.assertEqual(
            out["label_status"].tolist(),
            ["unlabelled", "labelled", "unlabelled", "labelled", "unlabelled"],
        )
        for idx in (0, 2, 4):
            self.assertTrue(pd.isna(out.loc[idx, "bulb_state"]))
            self.assertTrue(pd.isna(out.loc[idx, "diffuser_state"]))
            self.assertTrue(pd.isna(out.loc[idx, "fan_state"]))
            self.assertTrue(pd.isna(out.loc[idx, "fan_speed"]))
            self.assertEqual(out.loc[idx, "operating_phase"], "unlabelled")

        self.assertEqual(out.loc[1, "bulb_state"], 1)
        self.assertEqual(out.loc[3, "diffuser_state"], 1)

    def test_utc_timezone_unsorted_and_repeated_timestamps(self) -> None:
        # SYNTHETIC TEST FIXTURE ONLY: +06:00 local timestamps must align with UTC Z events
        # 2026-12-10T16:00:20+06:00 == 2026-12-10T10:00:20Z
        telemetry = _make_synthetic_telemetry(
            [
                ("2026-12-10T16:00:20+06:00", "syn-rep-b", 12.0),  # Repeated timestamp (unsorted first)
                ("2026-12-10T10:00:05Z", "syn-early", 12.0),
                ("2026-12-10T10:00:20.000Z", "syn-rep-a", 12.1),   # Identical UTC instant as syn-rep-b
            ]
        )
        events = _make_synthetic_events(
            [
                ("2026-12-10T16:00:00+06:00", "EXP_TZ", "S_TZ", "session_start", 1, 0, 0, 0, "steady_state", "tz test"),
                ("2026-12-10T10:01:00Z", "EXP_TZ", "S_TZ", "session_end", 1, 0, 0, 0, "ended", "end"),
            ]
        )

        out = label_telemetry(telemetry, events, guard_seconds=8.0)

        # Must be sorted chronologically and preserve repeated timestamps without dropping/duplicating rows
        self.assertEqual(len(out), 3)
        self.assertEqual(out["sampleId"].tolist(), ["syn-early", "syn-rep-a", "syn-rep-b"])
        self.assertTrue((out["label_status"] == "labelled").all())
        self.assertTrue((out["bulb_state"] == 1).all())

    def test_conflicting_and_invalid_events_marked_ambiguous(self) -> None:
        # SYNTHETIC TEST FIXTURE ONLY
        telemetry = _make_synthetic_telemetry(
            [
                ("2026-12-10T10:00:15Z", "syn-conflict", 10.0),
                ("2026-12-10T10:01:15Z", "syn-invalid-fan", 10.0),
            ]
        )
        events = _make_synthetic_events(
            [
                ("2026-12-10T09:59:30Z", "EXP_BAD", "S_BAD", "session_start", 0, 0, 0, 0, "idle", "open"),
                # Two conflicting state declarations at identical UTC timestamp
                ("2026-12-10T10:00:00Z", "EXP_BAD", "S_BAD", "state_change", 1, 0, 0, 0, "steady_state", "a"),
                ("2026-12-10T10:00:00Z", "EXP_BAD", "S_BAD", "state_change", 0, 1, 0, 0, "steady_state", "b"),
                # Contradictory fan_state=0 with fan_speed=2
                ("2026-12-10T10:01:00Z", "EXP_BAD", "S_BAD", "state_change", 0, 0, 0, 2, "steady_state", "bad fan"),
                ("2026-12-10T10:02:00Z", "EXP_BAD", "S_BAD", "session_end", 0, 0, 0, 0, "ended", "close"),
            ]
        )

        out = label_telemetry(telemetry, events, guard_seconds=5.0)
        self.assertEqual(out["label_status"].tolist(), ["ambiguous", "ambiguous"])
        self.assertTrue(out["bulb_state"].isna().all())
        self.assertTrue(out["fan_speed"].isna().all())

    def test_missing_session_end_marks_session_unusable(self) -> None:
        # SYNTHETIC TEST FIXTURE ONLY: S_UNCLOSED lacks session_end; S_CLOSED is properly closed
        telemetry = _make_synthetic_telemetry(
            [
                ("2026-12-10T10:00:20Z", "syn-u1", 5.0),
                ("2026-12-10T10:01:20Z", "syn-u2", 10.0),
                ("2026-12-10T10:05:20Z", "syn-c1", 20.0),
            ]
        )
        events = _make_synthetic_events(
            [
                ("2026-12-10T10:00:00Z", "EXP_U", "S_UNCLOSED", "session_start", 0, 0, 0, 0, "idle", "no end"),
                ("2026-12-10T10:01:00Z", "EXP_U", "S_UNCLOSED", "state_change", 1, 0, 0, 0, "steady_state", "still unclosed"),
                # S_CLOSED begins without S_UNCLOSED ever closing
                ("2026-12-10T10:05:00Z", "EXP_C", "S_CLOSED", "session_start", 0, 1, 0, 0, "steady_state", "properly closed"),
                ("2026-12-10T10:06:00Z", "EXP_C", "S_CLOSED", "session_end", 0, 1, 0, 0, "ended", "end S_CLOSED"),
            ]
        )

        out = label_telemetry(telemetry, events, guard_seconds=5.0)
        # Rows in S_UNCLOSED must be marked unusable (ambiguous / unclosed_session, NA labels)
        self.assertEqual(out.loc[0, "label_status"], "ambiguous")
        self.assertEqual(out.loc[1, "label_status"], "ambiguous")
        self.assertEqual(out.loc[0, "operating_phase"], "unclosed_session")
        self.assertEqual(out.loc[1, "operating_phase"], "unclosed_session")
        self.assertTrue(pd.isna(out.loc[0, "bulb_state"]))
        self.assertTrue(pd.isna(out.loc[1, "bulb_state"]))
        # Properly closed S_CLOSED must remain valid
        self.assertEqual(out.loc[2, "label_status"], "labelled")
        self.assertEqual(int(out.loc[2, "diffuser_state"]), 1)

    def test_missing_final_session_end_at_eof_marks_unusable(self) -> None:
        # SYNTHETIC TEST FIXTURE ONLY: single session never closed before EOF
        telemetry = _make_synthetic_telemetry(
            [
                ("2026-12-10T11:00:20Z", "syn-eof-1", 10.0),
                ("2026-12-10T11:05:00Z", "syn-eof-2", 10.0),
            ]
        )
        events = _make_synthetic_events(
            [
                ("2026-12-10T11:00:00Z", "EXP_EOF", "S_EOF", "session_start", 1, 0, 0, 0, "steady_state", "missing close"),
            ]
        )

        out = label_telemetry(telemetry, events, guard_seconds=5.0)
        self.assertTrue((out["label_status"] == "ambiguous").all())
        self.assertTrue((out["operating_phase"] == "unclosed_session").all())
        self.assertTrue(out["bulb_state"].isna().all())

    def test_incomplete_state_snapshot_and_valid_full_state_updates(self) -> None:
        # SYNTHETIC TEST FIXTURE ONLY
        telemetry = _make_synthetic_telemetry(
            [
                ("2026-12-10T12:00:20Z", "syn-full-start", 0.0),
                ("2026-12-10T12:01:20Z", "syn-full-phase", 9.8),
                ("2026-12-10T12:02:20Z", "syn-partial-change", 25.0),
                ("2026-12-10T12:03:20Z", "syn-partial-phase", 25.0),
            ]
        )
        events = _make_synthetic_events(
            [
                ("2026-12-10T12:00:00Z", "EXP_F", "S_F", "session_start", 0, 0, 0, 0, "idle", "start"),
                ("2026-12-10T12:00:40Z", "EXP_F", "S_F", "state_change", 1, 0, 0, 0, "startup_transient", "full state"),
                ("2026-12-10T12:01:10Z", "EXP_F", "S_F", "phase_change", 1, 0, 0, 0, "steady_state", "full phase"),
                # Incomplete snapshot: blank bulb_state/diffuser_state on state_change
                ("2026-12-10T12:02:00Z", "EXP_F", "S_F", "state_change", pd.NA, pd.NA, 1, 1, "startup_transient", "incomplete"),
                # Incomplete snapshot: blank states on phase_change
                ("2026-12-10T12:03:00Z", "EXP_F", "S_F", "phase_change", pd.NA, pd.NA, pd.NA, pd.NA, "steady_state", "incomplete phase"),
                ("2026-12-10T12:04:00Z", "EXP_F", "S_F", "session_end", 1, 0, 1, 1, "ended", "close"),
            ]
        )

        out = label_telemetry(telemetry, events, guard_seconds=5.0)
        # First two readings have valid full snapshots -> labelled
        self.assertEqual(out.loc[0, "label_status"], "labelled")
        self.assertEqual(out.loc[1, "label_status"], "labelled")
        self.assertEqual((int(out.loc[1, "bulb_state"]), out.loc[1, "operating_phase"]), (1, "steady_state"))
        # Incomplete snapshots must be marked ambiguous with NA labels
        self.assertEqual(out.loc[2, "label_status"], "ambiguous")
        self.assertEqual(out.loc[3, "label_status"], "ambiguous")
        self.assertTrue(pd.isna(out.loc[2, "fan_state"]))
        self.assertTrue(pd.isna(out.loc[3, "bulb_state"]))

    def test_cli_end_to_end_with_temp_files(self) -> None:
        # SYNTHETIC TEST FIXTURE ONLY
        telemetry = _make_synthetic_telemetry(
            [
                ("2026-12-10T10:00:20Z", "syn-cli-1", 10.0),
            ]
        )
        events = _make_synthetic_events(
            [
                ("2026-12-10T10:00:00Z", "EXP_CLI", "S_CLI", "session_start", 1, 0, 0, 0, "steady_state", "cli"),
                ("2026-12-10T10:01:00Z", "EXP_CLI", "S_CLI", "session_end", 1, 0, 0, 0, "ended", "end"),
            ]
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            tel_path = tmp / "synthetic_telemetry.csv"
            evt_path = tmp / "synthetic_events.csv"
            out_path = tmp / "synthetic_labelled.csv"

            telemetry.to_csv(tel_path, index=False)
            events.to_csv(evt_path, index=False)

            rc = main(
                [
                    "--telemetry",
                    str(tel_path),
                    "--events",
                    str(evt_path),
                    "--output",
                    str(out_path),
                    "--guard-seconds",
                    "8",
                ]
            )
            self.assertEqual(rc, 0)
            self.assertTrue(out_path.exists())
            saved = pd.read_csv(out_path)
            self.assertEqual(len(saved), 1)
            self.assertEqual(saved.loc[0, "label_status"], "labelled")
            self.assertEqual(int(saved.loc[0, "bulb_state"]), 1)


if __name__ == "__main__":
    unittest.main()
