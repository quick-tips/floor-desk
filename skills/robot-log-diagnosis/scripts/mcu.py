#!/usr/bin/env python3
"""Motion-controller log (mcu_logger/default.log) for a time window: errors and warnings,
Pe / location checks, and odometry: wheel yaw rate vs gyro yaw rate, position confidence.

    python -I mcu.py <dump> <start> <end | +seconds> [--every 10]

wheelW and gyroW should match within ~0.05 rad/s in turns; a gap means slip or an odometry fault.
mcu_logger is the one MCU for chassis and upper structure (M5 lift, C56 arm axes): the
odometry columns work on both. For axis motion use axis.py --source mcu.
Times are robot-local log time, "HH:MM:SS[.fff]" (date = collection date) or "YYYY-MM-DD HH:MM:SS".
"""

import os
import sys

sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
sys.path.insert(
    0, os.path.dirname(os.path.abspath(__file__))
)  # python -I leaves this folder off sys.path

import argparse
import math
import re
import statistics

from agvcommon import Dump, fmt_t, iter_window

RX_MCU_RAW = re.compile(r"location raw data,ts:([\d.]+),conf:(\d+)")
RX_MCU_CAL = re.compile(
    r"LocationCal_s.*?curPosGnd_x:([\d.-]+),y:([\d.-]+),head:([\d.-]+),wOmega:([\d.-]+),gOmega:([\d.-]+),set_omega:([\d.-]+),cur_vel:([\d.-]+),Conf_P:([\d.-]+)"
)
MCU_INTEREST = re.compile(
    r"PushError|Pe position|DevLocationCheck|LOG_ERROR|LOG_WARN|MotionErrorUpdate|Location is initialized|stop|Stop|emergency|Emergency"
)


def mcu_window(d, start, end):
    files = d.files("mcu_logger/default.log")
    ev, cal = [], []
    for t, line in iter_window(files, start, end, carry=True):
        if "qmg_update" in line or "lri2zb_len" in line or "gyroZ bias" in line:
            continue
        m = RX_MCU_CAL.search(line)
        if m:
            cal.append((t,) + tuple(float(x) for x in m.groups()))
            continue
        if MCU_INTEREST.search(line):
            msg = re.sub(
                r"^\[[^\]]*\] \[mcu_logger_H\] \[\w+\] \[McuSaveLogNode.cc:\d+\] ",
                "",
                line,
            ).strip()
            ev.append((t, msg[:220]))
    return ev, cal


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("dump")
    ap.add_argument("start")
    ap.add_argument("end", help="end time, or +SECONDS after start")
    ap.add_argument(
        "--every", type=int, default=10, help="print every N-th LocationCal sample"
    )
    args = ap.parse_args()
    d = Dump(args.dump)
    a = d.parse_when(args.start)
    b = d.parse_end(a, args.end)
    ev, cal = mcu_window(d, a, b)
    for t, m in ev:
        print(fmt_t(t), m)
    print(
        "--- LocationCal (every %d-th): x y heading wheelOmega gyroOmega setOmega v ConfP"
        % args.every
    )
    for i, c in enumerate(cal):
        if i % args.every == 0:
            print(
                "%s x=%.3f y=%.3f h=%7.1f wheelW=%6.3f gyroW=%6.3f setW=%6.3f v=%.2f conf=%.1f"
                % (
                    fmt_t(c[0]),
                    c[1],
                    c[2],
                    math.degrees(c[3]),
                    c[4],
                    c[5],
                    c[6],
                    c[7],
                    c[8],
                )
            )
    turn = [c for c in cal if abs(c[6]) > 0.3]
    if turn:
        print(
            "turning samples %d: mean(wheel-gyro)=%.3f rad/s"
            % (len(turn), statistics.mean(c[4] - c[5] for c in turn))
        )


if __name__ == "__main__":
    main()
