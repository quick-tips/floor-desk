#!/usr/bin/env python3
"""Robot state over a time window from nav_client/nav_info snapshots: QR code, pose,
confidence, speed, state, obstacle flag, error codes. Falls back to fusion_server poses
when nav_info does not cover the window (it usually holds only the current hour).

    python -I timeline.py <dump> <start> <end | +seconds> [--step 1] [--limit 400]

A row is printed whenever something changes, and at least every --step seconds.
nav_info `qr` is the code the nav stack associates with the position, not proof it was decoded.
Columns: pt = map point, conf = position/heading confidence, loc = location_state/status (0/64 =
lost), v (m/s), w (angular speed), st = robot_state, obs = obstacle_avoidance, bd = barrier_distance
(m to the obstacle ahead, 0 = none), err = active codes.
Times are robot-local log time, "HH:MM:SS[.fff]" (date = collection date) or "YYYY-MM-DD HH:MM:SS".
"""

import os
import sys

sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
sys.path.insert(
    0, os.path.dirname(os.path.abspath(__file__))
)  # python -I leaves this folder off sys.path

import argparse
import ast
import math
import re

from agvcommon import Dump, fmt_t, iter_window


def nav_info_rows(d, start, end):
    rows = []
    for t, line in iter_window(d.files("nav_client/nav_info/*.log"), start, end):
        if "nav_robot_info" not in line:
            continue
        try:
            j = ast.literal_eval(line[line.index("{") :])
        except Exception:
            continue
        r = j.get("nav_robot_info") or {}
        loc, ch, ns = (
            r.get("location") or {},
            r.get("chassis") or {},
            j.get("nav_status") or {},
        )
        rows.append(
            {
                "t": t,
                "qr": r.get("bar_code"),
                "pt": r.get("point_code"),
                "x": loc.get("pos_x", 0) or 0,
                "y": loc.get("pos_y", 0) or 0,
                "h": loc.get("pos_heading", 0) or 0,
                "conf": loc.get("pos_confidence", 0) or 0,
                "hconf": loc.get("heading_confidence", 0) or 0,
                "lst": loc.get("location_state"),
                "lstat": loc.get("status"),
                "v": ch.get("speed", 0) or 0,
                "w": ch.get("angle_speed", 0) or 0,
                "st": r.get("robot_state"),
                "err": ",".join(r.get("error_codes") or []),
                "obs": ns.get("obstacle_avoidance"),
                "bd": ns.get("barrier_distance", 0) or 0,
                "lift": r.get("lift_height"),
                "drv": ch.get("motor_driver_error_status"),
            }
        )
    return rows


def print_nav_rows(rows, step=1.0, limit=80, collapse_still=False):
    """collapse_still: while the robot stands still and nothing in the row changes, leave out the
    rows due every `step` and say how many."""
    out, prev, lastt, lastr, held = [], None, None, None, []
    for r in rows:
        key = (r["qr"], r["err"], r["st"], r["lst"], r["lstat"], r["obs"])
        if key != prev or lastt is None or (r["t"] - lastt).total_seconds() >= step:
            if (
                collapse_still
                and key == prev
                and lastr
                and abs(r["v"]) < 0.005
                and abs(r["x"] - lastr["x"]) < 0.005
                and abs(r["y"] - lastr["y"]) < 0.005
                and abs(r["h"] - lastr["h"]) < 0.3
                and r["conf"] == lastr["conf"]
            ):
                held.append(r["t"])
                lastt = r["t"]
                continue
            if held:
                out.append(
                    "   ... standing still, no change (%d rows) until %s"
                    % (len(held), fmt_t(held[-1]))
                )
                held = []
            lastr = r
            out.append(
                "%s qr=%-6s pt=%-6s x=%9.3f y=%8.3f hdg=%7.2f conf=%5.1f/%5.1f loc=%s/%s v=%5.2f w=%6.1f st=%s obs=%s bd=%.2f err=%s"
                % (
                    fmt_t(r["t"]),
                    r["qr"],
                    r["pt"],
                    r["x"],
                    r["y"],
                    r["h"],
                    r["conf"],
                    r["hconf"],
                    r["lst"],
                    r["lstat"],
                    r["v"],
                    r["w"],
                    r["st"],
                    r["obs"],
                    r["bd"],
                    r["err"],
                )
            )
            prev, lastt = key, r["t"]
    if held:
        out.append(
            "   ... standing still, no change (%d rows) until %s"
            % (len(held), fmt_t(held[-1]))
        )
    if len(out) > limit:
        out = (
            out[: limit // 2]
            + [
                "   ... (%d rows omitted; use `timeline.py` with a narrower window)"
                % (len(out) - limit)
            ]
            + out[-limit // 2 :]
        )
    hi = [r for r in rows if r["conf"] >= 90]
    if len(hi) >= 2:
        qrs = {r["qr"] for r in hi}
        dist = math.hypot(hi[-1]["x"] - hi[0]["x"], hi[-1]["y"] - hi[0]["y"])
        if len(qrs) == 1 and next(iter(qrs)) and dist > 2.0:
            out.append(
                "# note: nav_info bar_code stayed fixed at %s while the robot moved %.1f m with conf >= 90 (common on M100; confirm QR reads in fusion_server)"
                % (next(iter(qrs)), dist)
            )
    return out


RX_FUS_ADD = re.compile(
    r"add barcode: ([\d.]+), ([\d.-]+), ([\d.-]+), ([\d.-]+)°, id:(\d+)"
)
RX_FUS_PUB = re.compile(
    r"pub: ([\d.]+), stamp: [\d.]+, pose: ([\d.-]+), ([\d.-]+), ([\d.-]+)°, conf: (\d+)"
)
RX_FUS_STAT = re.compile(
    r"Manual:(\d), Static:[\d.]+, Rotate:(\d), Stop:(\d), Scram:(\d), MissBarcode:(\d+), dis_barcode:([\d.]+), dis_update:([\d.]+)(?:, CheckBarcodeMode:(\d))?"
)


def fusion_window(d, start, end):
    """fusion_server (EKF): accepted barcodes, published poses, status flags, other events."""
    adds, pubs, stats, events = [], [], [], []
    for t, line in iter_window(
        d.files(
            "fusion_server/fusion_server_gz/*.gz",
            "fusion_server/previous.log",
            "fusion_server/latest.log",
            "fusion_server/default.log",
        ),
        start,
        end,
    ):
        m = RX_FUS_ADD.search(line)
        if m:
            adds.append(
                (
                    t,
                    int(m.group(5)),
                    float(m.group(2)),
                    float(m.group(3)),
                    float(m.group(4)),
                )
            )
            continue
        m = RX_FUS_PUB.search(line)
        if m:
            pubs.append(
                (
                    t,
                    float(m.group(2)),
                    float(m.group(3)),
                    float(m.group(4)),
                    int(m.group(5)),
                )
            )
            continue
        m = RX_FUS_STAT.search(line)
        if m:
            stats.append((t,) + tuple(m.groups()))
            continue
        if line[:1] in "EF" or re.search(r"signal|scram|mode", line, re.I):
            events.append(
                (
                    t,
                    (
                        line[line.find("]") + 1 :].strip()[:160]
                        if "]" in line
                        else line[:160]
                    ),
                )
            )
    return adds, pubs, stats, events


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("dump")
    ap.add_argument("start")
    ap.add_argument("end", help="end time, or +SECONDS after start")
    ap.add_argument(
        "--step",
        type=float,
        default=1.0,
        help="print at least one row every STEP seconds",
    )
    ap.add_argument(
        "--limit", type=int, default=400, help="max rows (middle rows are omitted)"
    )
    args = ap.parse_args()
    d = Dump(args.dump)
    a = d.parse_when(args.start)
    b = d.parse_end(a, args.end)
    rows = nav_info_rows(d, a, b)
    if not rows:
        print(
            "No nav_info snapshots in window (nav_info usually only holds the current hour). Falling back to fusion_server poses."
        )
        _, pubs, _, _ = fusion_window(d, a, b)
        lastp = None
        for p in pubs:
            if lastp is None or (p[0] - lastp).total_seconds() >= args.step:
                print(
                    "%s pose (%.3f, %.3f, %.1f°) conf %d"
                    % (fmt_t(p[0]), p[1], p[2], p[3], p[4])
                )
                lastp = p[0]
        return
    for l in print_nav_rows(rows, args.step, args.limit):
        print(l)


if __name__ == "__main__":
    main()
