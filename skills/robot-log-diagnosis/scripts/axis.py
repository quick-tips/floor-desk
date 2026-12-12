#!/usr/bin/env python3
"""Axis motion over a time window: position, velocity, motor RPM (actual/set), current,
temperature and status of the lift / arm / rotate axes (and wheels on request), plus the MCU IO
bits, error lists, e-stop flag and action states that changed.

    python -I axis.py <dump> <start> <end | +seconds> [--axis RX] [--step 0.2] [--every] [--source chip|mcu]

--source chip (default): nav_process/motion_control_chip `status_update` JSON, 20 Hz, all axes,
    IO bits and errors. --source mcu: mcu_logger DevAxisUpdate lines, ~100 Hz, position, RPM and
    current only (finer for spikes, e.g. a homing stall), plus DiffChassisModelMC wheel RPM/current.
--axis RX: axes to show, a regex or a comma list (default: every axis that moved or changed state
    in the window; wheels only when named, e.g. --axis wheel). --step: while moving, a row at least every STEP seconds.
    When stopped, rows only when something changes (state, errors, current by >= 0.5 A / 25%).
    --every: every sample.
Columns: pos (m, or degrees for rotate axes), vel, rpm actual/set, I (A), T (deg C), st (axis
status: 1 = moving), home (home_status), drv (driver state). Use params.py axis for the limits
(current_threshold, sensors) to compare against.
Times are robot-local log time, "HH:MM:SS[.fff]" (date = collection date) or "YYYY-MM-DD HH:MM:SS".
"""

import os
import sys

sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
sys.path.insert(
    0, os.path.dirname(os.path.abspath(__file__))
)  # python -I leaves this folder off sys.path

import argparse
import collections
import json
import re

from agvcommon import DEFAULT_YEAR, Dump, fmt_t, iter_window
from window import parse_end

Row = collections.namedtuple("Row", "t pos vel rpm rpm_set I T st home drv state")
DEC = json.JSONDecoder()


def chip_samples(d, a, b):
    for t, line in iter_window(d.nav("motion_control_chip"), a, b):
        if '"status_update"' not in line:
            continue
        try:
            j, _ = DEC.raw_decode(line[line.index("{") :])
        except ValueError:
            continue
        yield t, j.get("data") or {}


def axis_records(data):
    for name, rec in (data.get("axis") or {}).items():
        yield name, rec
    cm = (data.get("chassis") or {}).get("chassis_model") or {}
    for name in ("left_wheel", "right_wheel"):
        if isinstance(cm.get(name), dict):
            yield name, cm[name]


def errtext(v):
    """MCU error numbers as hex: 8450 -> 0x2102 (= vendor code MOC002102)."""
    flat = []

    def rec(x):
        if isinstance(x, list):
            for y in x:
                rec(y)
        else:
            flat.append(x)

    rec(v)
    return ", ".join(
        "0x%04X (MOC%06X)" % (x, x) if isinstance(x, int) else str(x) for x in flat
    )


def chip_rows(d, a, b):
    """{axis: [Row]}, [(t, event text)]"""
    rows, events = collections.defaultdict(list), []
    prev_io, prev_err, prev_act, prev_mc = {}, {}, {}, {}
    for t, data in chip_samples(d, a, b):
        for name, r in axis_records(data):
            md = r.get("motor_driver") or {}
            errs = [x for x in (r.get("error_list"), md.get("error_list")) if x]
            state = (
                r.get("status"),
                r.get("home_status"),
                md.get("state"),
                md.get("err"),
                json.dumps(errs),
            )
            rows[name].append(
                Row(
                    t,
                    r.get("position"),
                    r.get("velocity"),
                    md.get("rpm"),
                    md.get("rpm_set"),
                    md.get("I"),
                    md.get("T"),
                    r.get("status"),
                    r.get("home_status"),
                    md.get("state"),
                    state,
                )
            )
            if errs and prev_err.get(name) != errs:
                events.append((t, "%s errors: %s" % (name, errtext(errs))))
            elif not errs and prev_err.get(name):
                events.append((t, "%s errors cleared" % name))
            prev_err[name] = errs
        for name, v in (data.get("io") or {}).items():
            val = v.get("io_value") if isinstance(v, dict) else v
            if name in prev_io and prev_io[name] != val:
                events.append((t, "io %s %s -> %s" % (name, prev_io[name], val)))
            prev_io[name] = val
        ch = data.get("chassis") or {}
        for sect in ("motion_control", "location", "imu", "chassis_model"):
            el = (ch.get(sect) or {}).get("error_list")
            key = "chassis." + sect
            if el and prev_err.get(key) != el:
                events.append((t, "%s errors: %s" % (key, errtext(el))))
            elif not el and prev_err.get(key):
                events.append((t, "%s errors cleared" % key))
            prev_err[key] = el
        mc = ch.get("motion_control") or {}
        for k in ("estop_flag", "motion_state", "control_type"):
            if k in prev_mc and prev_mc[k] != mc.get(k):
                events.append(
                    (t, "motion_control.%s %s -> %s" % (k, prev_mc[k], mc.get(k)))
                )
            prev_mc[k] = mc.get(k)
        for aid, st in (data.get("action") or {}).items():
            s = (st.get("action_status"), st.get("error_code"))
            if prev_act.get(aid) != s:
                events.append(
                    (
                        t,
                        "action %s status %s%s"
                        % (aid, s[0], ", error_code %s" % s[1] if s[1] else ""),
                    )
                )
            prev_act[aid] = s
    return rows, events


# Each number must end at a separator: serial garbage inside a number ("Pos:0.8V6925,Round:") then
# drops the sample instead of reading a wrong prefix ("0.8").
_N = r"(-?\d+(?:\.\d+)?)(?=[,;\s]|$)"
RX_DEVAXIS = re.compile(
    r"DevAxisUpdate \d+\] & Axis:(\w+) AxisId:\d+,Set_RPM:%s,RPM:%s,Curt:%s,vel:%s,Pos:%s"
    % ((_N,) * 5)
)
RX_WHEELS = re.compile(
    r"DiffChassisModelMC_s.*?L_RPMSet:%s,RPM:%s,Curt:%s,R_RPMSet:%s,RPM:%s,Curt:%s"
    % ((_N,) * 6)
)


def mcu_rows(d, a, b):
    rows = collections.defaultdict(list)
    for t, line in iter_window(d.files("mcu_logger/default.log"), a, b, carry=True):
        m = RX_DEVAXIS.search(line)
        if m:
            n, sr, r, c, v, p = m.groups()
            rows[n].append(
                Row(
                    t,
                    float(p),
                    float(v),
                    float(r),
                    float(sr),
                    float(c),
                    None,
                    None,
                    None,
                    None,
                    (),
                )
            )
            continue
        m = RX_WHEELS.search(line)
        if m:
            lsr, lr, lc, rsr, rr, rc = map(float, m.groups())
            rows["left_wheel"].append(
                Row(t, None, None, lr, lsr, lc, None, None, None, None, ())
            )
            rows["right_wheel"].append(
                Row(t, None, None, rr, rsr, rc, None, None, None, None, ())
            )
    return rows, []


def moving(r):
    """Commanded, or turning faster than the +-2 rpm jitter of a holding motor."""
    return abs(r.rpm_set or 0) > 0.5 or abs(r.rpm or 0) > 3 or abs(r.vel or 0) > 0.005


def num(v, f):
    return f % v if isinstance(v, (int, float)) else "-"


def fmt_row(name, r, note, deg):
    return (
        "%s %-12s pos %10s vel %7s rpm %7s/%7s I %6s A T %3s st %s home %s drv %s%s"
        % (
            fmt_t(r.t),
            name,
            num(r.pos, "%.2f" if deg else "%.4f"),
            num(r.vel, "%.3f"),
            num(r.rpm, "%.1f"),
            num(r.rpm_set, "%.1f"),
            num(r.I, "%.2f"),
            num(r.T, "%d"),
            num(r.st, "%d"),
            num(r.home, "%d"),
            num(r.drv, "%d"),
            "  " + note if note else "",
        )
    )


def thin(rows, step, every):
    """Yield (row, note) for the rows worth printing."""
    last_p, prev = None, None
    cur = [(abs(r.I), i) for i, r in enumerate(rows) if r.I is not None]
    peak = max(cur)[1] if cur else -1
    for i, r in enumerate(rows):
        note = ""
        if prev is not None and r.state != prev.state:
            note = "state"
        if prev is not None and moving(r) != moving(prev):
            note = "start" if moving(r) else "stop"
        if i == peak:
            note = (note + ", " if note else "") + "peak current"
        show = every or i == 0 or i == len(rows) - 1 or bool(note)
        if not show and last_p is not None:
            gap = (r.t - last_p.t).total_seconds()
            if moving(r):
                show = gap >= step
            elif r.I is not None and last_p.I is not None:
                show = gap >= step and abs(r.I - last_p.I) >= max(
                    0.5, 0.25 * abs(last_p.I)
                )
        if show:
            yield r, note
            last_p = r
        prev = r


def summary(name, rows):
    pos = [r.pos for r in rows if r.pos is not None]
    cur = [(abs(r.I), r) for r in rows if r.I is not None]
    rpm = [abs(r.rpm) for r in rows if r.rpm is not None]
    mv = sum(1 for r in rows if moving(r))
    s = "# %s: %d samples" % (name, len(rows))
    if pos:
        s += ", pos %.4f -> %.4f (min %.4f, max %.4f)" % (
            pos[0],
            pos[-1],
            min(pos),
            max(pos),
        )
    if cur:
        top = max(cur, key=lambda x: x[0])
        s += ", max |I| %.2f A at %s" % (top[0], fmt_t(top[1].t))
    if rpm:
        s += ", max |rpm| %.0f" % max(rpm)
    if rows and mv:
        s += ", moving in %d%% of samples" % (100 * mv // len(rows))
    return s


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("dump")
    ap.add_argument("start")
    ap.add_argument("end", help="end time, or +SECONDS after start")
    ap.add_argument(
        "--axis",
        help="axes to show: a regex or a comma list, e.g. arm_rotate,arm_stretch (default: those that moved or changed state; wheels only when named)",
    )
    ap.add_argument(
        "--step",
        type=float,
        default=0.2,
        help="while moving, a row at least every STEP seconds",
    )
    ap.add_argument("--every", action="store_true", help="print every sample")
    ap.add_argument("--source", choices=("chip", "mcu"), default="chip")
    ap.add_argument(
        "--no-events", action="store_true", help="leave out IO/error/action changes"
    )
    args = ap.parse_args()
    d = Dump(args.dump)
    if d.collected:
        DEFAULT_YEAR[0] = d.collected.year
    a = d.parse_when(args.start)
    b = parse_end(d, a, args.end)
    rows, events = (chip_rows if args.source == "chip" else mcu_rows)(d, a, b)
    if not rows:
        other = "mcu" if args.source == "chip" else "chip"
        print(
            "No %s samples in this window (try --source %s). Times without a date use the collection date %s."
            % (
                (
                    "motion_control_chip status_update"
                    if args.source == "chip"
                    else "mcu_logger DevAxisUpdate"
                ),
                other,
                d.collected.date() if d.collected else "?",
            )
        )
        return
    rx = (
        re.compile("|".join(x.strip() for x in args.axis.split(",") if x.strip()), re.I)
        if args.axis
        else None
    )

    def wanted(name, rs):
        if rx:
            return bool(rx.search(name))
        if name.endswith("_wheel"):
            return False
        return any(moving(r) for r in rs) or len({r.state for r in rs}) > 1

    names = [n for n in rows if wanted(n, rows[n])]
    if rx and not names:
        sys.stderr.write(
            "# --axis %r matched none of: %s\n" % (args.axis, ", ".join(rows))
        )
    print(
        "# axes %s .. %s robot-local (UTC%+g h), source %s; shown: %s; not shown: %s"
        % (
            fmt_t(a),
            fmt_t(b),
            d.offset_h,
            args.source,
            ", ".join(names) or "-",
            ", ".join(n for n in rows if n not in names) or "-",
        )
    )
    for n in names:
        deg = "rotate" in n
        print("## %s" % n)
        for r, note in thin(rows[n], args.step, args.every):
            print(fmt_row(n, r, note, deg))
        print(summary(n, rows[n]))
    if events and not args.no_events:
        print("## IO, errors and actions that changed")
        for t, e in events:
            print("%s %s" % (fmt_t(t), e))


if __name__ == "__main__":
    main()
