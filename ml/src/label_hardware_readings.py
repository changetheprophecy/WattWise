"""Timestamp synchronization and ground-truth labelling tool for WattWise hardware telemetry.

Reads a raw hardware telemetry CSV (e.g. exported from MongoDB Atlas) and an
explicit appliance state event log CSV, synchronizes both in UTC, maps each
telemetry row to active appliance states without altering raw measurements or
fabricating missing labels, flags switching-transition guard bands, and writes
the labelled dataset under ml/datasets/processed/.
"""

from __future__ import annotations

import argparse
from dataclasses import dataclass
from pathlib import Path
import sys
from typing import Any, Optional

import numpy as np
import pandas as pd

DEFAULT_GUARD_SECONDS = 8.0

REQUIRED_TELEMETRY_COLUMNS = {"timestamp"}
REQUIRED_EVENT_COLUMNS = {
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
}

VALID_EVENT_TYPES = {"session_start", "state_change", "phase_change", "session_end"}
ACTIVE_EVENT_TYPES = {"session_start", "state_change", "phase_change"}
STATE_COLUMNS = ["bulb_state", "diffuser_state", "fan_state", "fan_speed"]


@dataclass(frozen=True)
class CoverageSegment:
    """Represents a half-open or closed state interval derived from event logs."""

    start_ns: int
    end_ns: Optional[int]  # None means open until next event or end of capture
    end_inclusive: bool
    experiment_id: Any
    session_id: Any
    bulb_state: Any
    diffuser_state: Any
    fan_state: Any
    fan_speed: Any
    operating_phase: str
    label_status: str  # "labelled" | "ambiguous"
    notes: str


def _parse_utc_series(series: pd.Series, column_name: str) -> pd.Series:
    """Parse a timestamp column to timezone-aware UTC datetimes, failing on invalid values."""
    if series.isna().any():
        bad_count = int(series.isna().sum())
        raise ValueError(f"Column '{column_name}' contains {bad_count} missing timestamp value(s).")
    try:
        parsed = pd.to_datetime(series, format="ISO8601", utc=True, errors="coerce")
    except (TypeError, ValueError):
        parsed = pd.to_datetime(series, format="mixed", utc=True, errors="coerce")
    if parsed.isna().any():
        # Retry with format="mixed" in case non-ISO date strings were provided
        parsed_mixed = pd.to_datetime(series, format="mixed", utc=True, errors="coerce")
        parsed = parsed.fillna(parsed_mixed)
    if parsed.isna().any():
        bad_examples = series[parsed.isna()].head(5).tolist()
        raise ValueError(
            f"Column '{column_name}' contains unparseable timestamp(s): {bad_examples}"
        )
    # Normalize resolution to nanoseconds across pandas 2.x (ns) and pandas 3.x (us)
    return parsed.dt.as_unit("ns")


def _parse_binary_or_int(val: Any, min_val: int, max_val: Optional[int] = None) -> Optional[int]:
    """Safely parse integer state values; return None if missing/invalid."""
    if val is None or (isinstance(val, float) and np.isnan(val)) or pd.isna(val):
        return None
    if isinstance(val, bool):
        num = int(val)
    elif isinstance(val, (int, np.integer)):
        num = int(val)
    elif isinstance(val, (float, np.floating)):
        if not float(val).is_integer():
            return None
        num = int(val)
    else:
        text = str(val).strip()
        if text == "" or text.lower() in {"nan", "na", "none", "null"}:
            return None
        try:
            fval = float(text)
            if not fval.is_integer():
                return None
            num = int(fval)
        except ValueError:
            return None

    if num < min_val:
        return None
    if max_val is not None and num > max_val:
        return None
    return num


def _clean_str(val: Any) -> str:
    """Convert optional string metadata safely without producing literal 'nan'."""
    if val is None or pd.isna(val):
        return ""
    text = str(val).strip()
    return "" if text.lower() == "nan" else text


def _validate_and_normalize_events(events_df: pd.DataFrame) -> pd.DataFrame:
    """Validate required columns, parse UTC timestamps, and sort events chronologically."""
    missing_cols = REQUIRED_EVENT_COLUMNS - set(events_df.columns)
    if missing_cols:
        raise ValueError(f"Event CSV is missing required columns: {sorted(missing_cols)}")

    df = events_df.copy()
    if len(df) == 0:
        df["timestamp_utc"] = pd.to_datetime(df["timestamp_utc"], utc=True)
        return df

    df["timestamp_utc"] = _parse_utc_series(df["timestamp_utc"], "timestamp_utc")
    df["_event_type_norm"] = df["event_type"].astype(str).str.strip().str.lower()

    unknown_types = sorted(set(df["_event_type_norm"]) - VALID_EVENT_TYPES)
    if unknown_types:
        raise ValueError(
            f"Unknown event_type value(s): {unknown_types}. "
            f"Expected one of: {sorted(VALID_EVENT_TYPES)}"
        )

    # Sort chronologically; at identical timestamps place session_end before session_start
    event_order = {"session_end": 0, "session_start": 1, "state_change": 2, "phase_change": 3}
    df["_sort_rank"] = df["_event_type_norm"].map(event_order)
    df = df.sort_values(["timestamp_utc", "_sort_rank"], kind="mergesort").reset_index(drop=True)
    return df


def _extract_valid_states(row: pd.Series) -> tuple[Optional[tuple[int, int, int, int]], str]:
    """Validate state fields on an active event row; returns (states_tuple, reason_if_invalid)."""
    bulb = _parse_binary_or_int(row["bulb_state"], 0, 1)
    diffuser = _parse_binary_or_int(row["diffuser_state"], 0, 1)
    fan = _parse_binary_or_int(row["fan_state"], 0, 1)
    fan_speed = _parse_binary_or_int(row["fan_speed"], 0, None)

    if None in (bulb, diffuser, fan, fan_speed):
        return None, "missing_or_invalid_state_value"
    if fan == 0 and fan_speed != 0:
        return None, "fan_off_with_nonzero_speed"
    if fan == 1 and fan_speed == 0:
        return None, "fan_on_with_zero_speed"
    return (bulb, diffuser, fan, fan_speed), ""


def _build_segments(events_df: pd.DataFrame) -> tuple[list[CoverageSegment], np.ndarray]:
    """Build ordered coverage segments and transition timestamps from normalized events.

    Returns:
        segments: Chronologically ordered, non-overlapping CoverageSegment objects.
        transition_ns: Sorted unique nanosecond UTC timestamps of state/session transitions.
    """
    if len(events_df) == 0:
        return [], np.array([], dtype=np.int64)

    # Collapse exact duplicate rows (preserving original event order)
    dedup_cols = [
        "timestamp_utc",
        "experiment_id",
        "session_id",
        "_event_type_norm",
        "bulb_state",
        "diffuser_state",
        "fan_state",
        "fan_speed",
        "operating_phase",
        "notes",
    ]
    df = events_df.drop_duplicates(subset=dedup_cols, keep="first").reset_index(drop=True)

    # Group events by identical timestamp_utc to detect simultaneous conflicts
    grouped_times = []
    for ts, grp in df.groupby("timestamp_utc", sort=True):
        grouped_times.append((int(ts.value), grp.reset_index(drop=True)))

    segments: list[CoverageSegment] = []
    transition_times_ns: list[int] = []
    unclosed_sessions: list[str] = []

    open_session_id: Optional[str] = None
    open_segment_indices: list[int] = []

    def _close_last_segment(end_ns: int, end_inclusive: bool) -> None:
        if segments and segments[-1].end_ns is None:
            prev = segments[-1]
            segments[-1] = CoverageSegment(
                start_ns=prev.start_ns,
                end_ns=end_ns,
                end_inclusive=end_inclusive,
                experiment_id=prev.experiment_id,
                session_id=prev.session_id,
                bulb_state=prev.bulb_state,
                diffuser_state=prev.diffuser_state,
                fan_state=prev.fan_state,
                fan_speed=prev.fan_speed,
                operating_phase=prev.operating_phase,
                label_status=prev.label_status,
                notes=prev.notes,
            )

    def _mark_segments_unusable(seg_indices: list[int], reason: str, phase_label: str = "unclosed_session") -> None:
        for seg_idx in seg_indices:
            prev = segments[seg_idx]
            combined_note = f"{reason}: {prev.notes}".strip(": ") if prev.notes else reason
            segments[seg_idx] = CoverageSegment(
                start_ns=prev.start_ns,
                end_ns=prev.end_ns,
                end_inclusive=prev.end_inclusive,
                experiment_id=prev.experiment_id,
                session_id=prev.session_id,
                bulb_state=pd.NA,
                diffuser_state=pd.NA,
                fan_state=pd.NA,
                fan_speed=pd.NA,
                operating_phase=phase_label,
                label_status="ambiguous",
                notes=combined_note,
            )

    for _, (ts_ns, grp) in enumerate(grouped_times):
        event_types = grp["_event_type_norm"].tolist()
        if any(et in {"session_start", "state_change", "session_end"} for et in event_types):
            transition_times_ns.append(ts_ns)

        has_end_only = all(et == "session_end" for et in event_types)
        active_rows = grp[grp["_event_type_norm"].isin(ACTIVE_EVENT_TYPES)]

        # 1. Handle session_end closing any open session at ts_ns
        if "session_end" in event_types:
            end_rows = grp[grp["_event_type_norm"] == "session_end"]
            end_sess_id = _clean_str(end_rows.iloc[-1]["session_id"])
            if open_session_id is not None:
                _close_last_segment(ts_ns, end_inclusive=True)
                if end_sess_id and end_sess_id != open_session_id:
                    unclosed_sessions.append(open_session_id)
                    _mark_segments_unusable(
                        open_segment_indices,
                        reason=f"mismatched_session_end (expected {open_session_id}, got {end_sess_id})",
                    )
                open_session_id = None
                open_segment_indices = []

        if has_end_only or len(active_rows) == 0:
            continue

        # Close previous open segment before opening the next segment at ts_ns
        _close_last_segment(ts_ns, end_inclusive=False)

        active_types = active_rows["_event_type_norm"].tolist()
        first_row = active_rows.iloc[0]
        last_row = active_rows.iloc[-1]
        sess_val = _clean_str(last_row["session_id"]) or pd.NA
        exp_val = _clean_str(last_row["experiment_id"]) or pd.NA
        has_session_start = "session_start" in active_types

        # 2. Enforce session lifecycle: every session must start with session_start and end with session_end
        if has_session_start:
            if open_session_id is not None:
                unclosed_sessions.append(open_session_id)
                _mark_segments_unusable(open_segment_indices, reason="missing_session_end")
                open_session_id = None
                open_segment_indices = []
            if pd.isna(sess_val):
                segments.append(
                    CoverageSegment(
                        start_ns=ts_ns,
                        end_ns=None,
                        end_inclusive=False,
                        experiment_id=exp_val,
                        session_id=pd.NA,
                        bulb_state=pd.NA,
                        diffuser_state=pd.NA,
                        fan_state=pd.NA,
                        fan_speed=pd.NA,
                        operating_phase="ambiguous",
                        label_status="ambiguous",
                        notes="missing_session_id_on_session_start",
                    )
                )
                continue
            open_session_id = str(sess_val)
            open_segment_indices = []
        else:
            # state_change / phase_change outside an open session -> unusable/ambiguous
            if open_session_id is None:
                segments.append(
                    CoverageSegment(
                        start_ns=ts_ns,
                        end_ns=None,
                        end_inclusive=False,
                        experiment_id=exp_val,
                        session_id=sess_val,
                        bulb_state=pd.NA,
                        diffuser_state=pd.NA,
                        fan_state=pd.NA,
                        fan_speed=pd.NA,
                        operating_phase="ambiguous",
                        label_status="ambiguous",
                        notes="event_outside_open_session",
                    )
                )
                continue
            if not pd.isna(sess_val) and str(sess_val) != open_session_id:
                unclosed_sessions.append(open_session_id)
                _mark_segments_unusable(open_segment_indices, reason="missing_session_end")
                open_session_id = None
                open_segment_indices = []
                segments.append(
                    CoverageSegment(
                        start_ns=ts_ns,
                        end_ns=None,
                        end_inclusive=False,
                        experiment_id=exp_val,
                        session_id=sess_val,
                        bulb_state=pd.NA,
                        diffuser_state=pd.NA,
                        fan_state=pd.NA,
                        fan_speed=pd.NA,
                        operating_phase="ambiguous",
                        label_status="ambiguous",
                        notes="session_id_changed_without_session_end_and_session_start",
                    )
                )
                continue

        # 3. Check for conflicting simultaneous active events at ts_ns
        if len(active_rows) > 1:
            parsed_set = {_extract_valid_states(r)[0] for _, r in active_rows.iterrows()}
            if len(parsed_set) > 1 or None in parsed_set:
                seg_idx = len(segments)
                segments.append(
                    CoverageSegment(
                        start_ns=ts_ns,
                        end_ns=None,
                        end_inclusive=False,
                        experiment_id=_clean_str(first_row["experiment_id"]) or pd.NA,
                        session_id=open_session_id,
                        bulb_state=pd.NA,
                        diffuser_state=pd.NA,
                        fan_state=pd.NA,
                        fan_speed=pd.NA,
                        operating_phase="ambiguous",
                        label_status="ambiguous",
                        notes="conflicting_simultaneous_events",
                    )
                )
                open_segment_indices.append(seg_idx)
                continue

        # 4. Require full-state snapshot on every session_start, state_change, and phase_change
        states, invalid_reason = _extract_valid_states(last_row)
        phase_val = _clean_str(last_row["operating_phase"]) or "unspecified"
        note_val = _clean_str(last_row["notes"])

        if states is None:
            seg_idx = len(segments)
            segments.append(
                CoverageSegment(
                    start_ns=ts_ns,
                    end_ns=None,
                    end_inclusive=False,
                    experiment_id=exp_val,
                    session_id=open_session_id,
                    bulb_state=pd.NA,
                    diffuser_state=pd.NA,
                    fan_state=pd.NA,
                    fan_speed=pd.NA,
                    operating_phase="ambiguous",
                    label_status="ambiguous",
                    notes=f"{invalid_reason}: {note_val}".strip(": "),
                )
            )
            open_segment_indices.append(seg_idx)
            continue

        seg_idx = len(segments)
        segments.append(
            CoverageSegment(
                start_ns=ts_ns,
                end_ns=None,
                end_inclusive=False,
                experiment_id=exp_val,
                session_id=open_session_id,
                bulb_state=states[0],
                diffuser_state=states[1],
                fan_state=states[2],
                fan_speed=states[3],
                operating_phase=phase_val,
                label_status="labelled",
                notes=note_val,
            )
        )
        open_segment_indices.append(seg_idx)

    # 5. Any session still open at EOF is missing session_end -> mark unusable
    if open_session_id is not None:
        unclosed_sessions.append(open_session_id)
        _mark_segments_unusable(open_segment_indices, reason="missing_session_end")

    return segments, np.array(sorted(set(transition_times_ns)), dtype=np.int64)


def label_telemetry(
    telemetry_df: pd.DataFrame,
    events_df: pd.DataFrame,
    guard_seconds: float = DEFAULT_GUARD_SECONDS,
) -> pd.DataFrame:
    """Synchronize and label raw hardware telemetry rows from explicit appliance state events.

    Args:
        telemetry_df: Raw hardware readings DataFrame containing at least 'timestamp'.
        events_df: Appliance state event log DataFrame matching appliance_state_events.csv schema.
        guard_seconds: Half-width window (seconds) around transition events flagged as near_transition.

    Returns:
        A chronologically sorted DataFrame preserving all original telemetry columns and appending
        appliance labels, operating_phase, label_status, transition proximity flags, and notes.
    """
    if guard_seconds < 0:
        raise ValueError("guard_seconds must be non-negative.")

    missing_tel = REQUIRED_TELEMETRY_COLUMNS - set(telemetry_df.columns)
    if missing_tel:
        raise ValueError(f"Telemetry CSV is missing required columns: {sorted(missing_tel)}")

    raw_columns = list(telemetry_df.columns)
    tel = telemetry_df.copy()

    if len(tel) == 0:
        for col in [
            "bulb_state",
            "diffuser_state",
            "fan_state",
            "fan_speed",
            "session_id",
            "experiment_id",
            "operating_phase",
            "label_status",
            "near_transition",
            "seconds_to_nearest_transition",
        ]:
            tel[col] = pd.Series(dtype="object")
        if "notes" not in tel.columns:
            tel["notes"] = pd.Series(dtype="object")
        return tel

    tel["_ts_utc"] = _parse_utc_series(tel["timestamp"], "timestamp")

    sort_keys = ["_ts_utc"]
    if "sampleId" in tel.columns:
        sort_keys.append("sampleId")
    tel = tel.sort_values(sort_keys, kind="mergesort").reset_index(drop=True)

    # Preserve canonical UTC ISO-8601 string format in timestamp output
    tel["timestamp"] = tel["_ts_utc"].dt.strftime("%Y-%m-%dT%H:%M:%S.%f").str[:-3] + "Z"

    events_norm = _validate_and_normalize_events(events_df)
    segments, transition_ns = _build_segments(events_norm)

    n = len(tel)
    tel_ns = tel["_ts_utc"].astype("int64").to_numpy()

    bulb_arr = [pd.NA] * n
    diffuser_arr = [pd.NA] * n
    fan_arr = [pd.NA] * n
    speed_arr = [pd.NA] * n
    session_arr = [pd.NA] * n
    experiment_arr = [pd.NA] * n
    phase_arr = ["unlabelled"] * n
    status_arr = ["unlabelled"] * n
    notes_arr = [""] * n

    if segments:
        seg_starts = np.array([s.start_ns for s in segments], dtype=np.int64)
        # Rightmost segment start <= tel_ns
        cand_indices = np.searchsorted(seg_starts, tel_ns, side="right") - 1

        for row_idx in range(n):
            seg_idx = int(cand_indices[row_idx])
            if seg_idx < 0:
                continue
            seg = segments[seg_idx]
            t = int(tel_ns[row_idx])

            if seg.end_ns is not None:
                inside = (t <= seg.end_ns) if seg.end_inclusive else (t < seg.end_ns)
                if not inside:
                    continue

            bulb_arr[row_idx] = seg.bulb_state
            diffuser_arr[row_idx] = seg.diffuser_state
            fan_arr[row_idx] = seg.fan_state
            speed_arr[row_idx] = seg.fan_speed
            session_arr[row_idx] = seg.session_id
            experiment_arr[row_idx] = seg.experiment_id
            phase_arr[row_idx] = seg.operating_phase
            status_arr[row_idx] = seg.label_status
            notes_arr[row_idx] = seg.notes

    # Compute distance to nearest transition event (handles unsorted or repeated telemetry safely)
    if len(transition_ns) > 0:
        pos = np.searchsorted(transition_ns, tel_ns)
        dist_ns = np.full(n, np.iinfo(np.int64).max, dtype=np.int64)

        left_mask = pos > 0
        dist_ns[left_mask] = np.minimum(
            dist_ns[left_mask],
            np.abs(tel_ns[left_mask] - transition_ns[pos[left_mask] - 1]),
        )

        right_mask = pos < len(transition_ns)
        dist_ns[right_mask] = np.minimum(
            dist_ns[right_mask],
            np.abs(transition_ns[pos[right_mask]] - tel_ns[right_mask]),
        )

        seconds_to_transition = np.round(dist_ns / 1e9, 3)
        near_transition = seconds_to_transition <= guard_seconds
    else:
        seconds_to_transition = np.full(n, np.nan, dtype=float)
        near_transition = np.zeros(n, dtype=bool)

    result = tel[raw_columns].copy()
    result["bulb_state"] = pd.Series(bulb_arr, dtype="Int64")
    result["diffuser_state"] = pd.Series(diffuser_arr, dtype="Int64")
    result["fan_state"] = pd.Series(fan_arr, dtype="Int64")
    result["fan_speed"] = pd.Series(speed_arr, dtype="Int64")
    result["session_id"] = pd.Series(session_arr, dtype="string")
    result["experiment_id"] = pd.Series(experiment_arr, dtype="string")
    result["operating_phase"] = pd.Series(phase_arr, dtype="string")
    result["label_status"] = pd.Series(status_arr, dtype="string")
    result["near_transition"] = pd.Series(near_transition, dtype="bool")
    result["seconds_to_nearest_transition"] = pd.Series(seconds_to_transition, dtype="float64")
    if "notes" in raw_columns:
        orig_notes = tel["notes"].fillna("").astype(str).str.strip()
        combined_notes = [
            " | ".join([p for p in (orig, evt) if p and p.lower() != "nan"])
            for orig, evt in zip(orig_notes.tolist(), notes_arr)
        ]
        result["notes"] = pd.Series(combined_notes, dtype="string")
    else:
        result["notes"] = pd.Series(notes_arr, dtype="string")

    return result


def default_output_path(telemetry_path: Path) -> Path:
    """Resolve default output CSV path inside ml/datasets/processed/."""
    ml_root = Path(__file__).resolve().parent.parent
    processed_dir = ml_root / "datasets" / "processed"
    processed_dir.mkdir(parents=True, exist_ok=True)
    stem = telemetry_path.stem
    return processed_dir / f"{stem}_labelled.csv"


def main(argv: Optional[list[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Synchronize and label WattWise hardware telemetry using explicit appliance state events."
    )
    parser.add_argument(
        "--telemetry",
        type=Path,
        required=True,
        help="Path to raw hardware telemetry CSV (never modified).",
    )
    parser.add_argument(
        "--events",
        type=Path,
        required=True,
        help="Path to appliance state event log CSV.",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=None,
        help="Optional output path under ml/datasets/processed/. Defaults to ml/datasets/processed/<telemetry_stem>_labelled.csv.",
    )
    parser.add_argument(
        "--guard-seconds",
        type=float,
        default=DEFAULT_GUARD_SECONDS,
        help=f"Transition guard band radius in seconds (default: {DEFAULT_GUARD_SECONDS}).",
    )

    args = parser.parse_args(argv)

    if not args.telemetry.exists():
        print(f"[ERROR] Telemetry file not found: {args.telemetry}", file=sys.stderr)
        return 1
    if not args.events.exists():
        print(f"[ERROR] Events file not found: {args.events}", file=sys.stderr)
        return 1

    telemetry_df = pd.read_csv(args.telemetry)
    events_df = pd.read_csv(args.events)

    labelled_df = label_telemetry(
        telemetry_df=telemetry_df,
        events_df=events_df,
        guard_seconds=args.guard_seconds,
    )

    out_path = args.output if args.output is not None else default_output_path(args.telemetry)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    labelled_df.to_csv(out_path, index=False)

    status_counts = labelled_df["label_status"].value_counts(dropna=False).to_dict()
    near_count = int(labelled_df["near_transition"].sum()) if len(labelled_df) else 0
    unclosed_count = int((labelled_df["operating_phase"] == "unclosed_session").sum()) if len(labelled_df) else 0

    print(f"Telemetry input rows : {len(telemetry_df)}")
    print(f"Event log rows       : {len(events_df)}")
    print(f"Output rows written  : {len(labelled_df)}")
    print(f"Label status counts  : {status_counts}")
    print(f"Near transition rows : {near_count} (guard=+/-{args.guard_seconds}s)")
    if unclosed_count > 0:
        print(
            f"[WARN] {unclosed_count} row(s) belong to unclosed session(s) missing session_end "
            "and were marked label_status='ambiguous' / operating_phase='unclosed_session'."
        )
    print(f"Saved labelled CSV   : {out_path.resolve()}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
