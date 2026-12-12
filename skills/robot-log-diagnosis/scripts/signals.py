#!/usr/bin/env python3
"""Every input, sensor and state flag that changed in a time window, from all the places the
robot logs them, in one time-ordered list:

  nav_info     state fields of the nav_info snapshots (~10 Hz): buttons and e-stop
               (ce_button_status, emc_button_pressed, remote_emc_triggered), bumper/field
               violations, chassis/tray/axis states, location state, controller, and on C56
               the arm sensors (clamp_beam_sensor_state, *_CM_zero/ninety_sensor_state, ...)
  nav_default  signal edges ("CE_BTN_4_INACT InActive", "TrayZeroPositionAct Active"),
               events ("on event:ChassisError") and context variables (ContextSetData)
  mcu          mcu_logger IO updates (DevIOUpdate) and waits for an IO (WaitIoLimitTrigger)
  io           MCU IO bits in motion_control_chip status_update (estop, limit/zero switches)
  qcan         CAN inputs as nav_qcan passes them after its frame filter ("[FrameFilter]
               VALUE_UPDATED": suction / vacuum switches, load sensors, buttons, charge state)

    python -I signals.py <dump> <start> <end | +seconds> [--name RX] [--source nav_info,mcu]
                         [--initial] [--max-changes 10] [--all]

--name RX: only names matching (e.g. 'clamp|beam', 'CE_BTN|emc|estop', 'tray_lift_limit').
--initial: also print each field's value at the window start. A field that changes more than
--max-changes times shows its first and last changes and a count. Busy context variables
(linkage_*, move_info_*, action ids) are left out unless --all.
Use params.py signal <name> for what an input is wired to (CAN register / IO bit) and which
script runs when it changes. Times are robot-local log time, "HH:MM:SS[.fff]" (date =
collection date) or "YYYY-MM-DD HH:MM:SS".
"""

import os
import sys

sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
sys.path.insert(
    0, os.path.dirname(os.path.abspath(__file__))
)  # python -I leaves this folder off sys.path

import argparse
import ast
import collections
import re

from agvcommon import DEFAULT_YEAR, Dump, fmt_t, iter_window
from axis import chip_samples
from window import parse_end

NAVINFO_SKIP = re.compile(
    r"nav_actions_status|required_resources|timestamp|load_info\.details|client_robot_info"
    r"|(^|\.)(x|y|heading|point_x|point_y|point_code|bar_code|chassis_height|map_version|map_code"
    r"|scanned_code|weight|angle|controller_priority)$"
    r"|battery\.(cycle_count|battery_cycle_count|health_percent|battery_health_percent|main_voltage_[hl])$"
)
CTX_SKIP = re.compile(
    r"^(linkage_position_info|linkage_info|last_chassis_action_id|move_info_\w+|IDLE_AT|\w*_action_id"
    r"|action_before_check|is_check_action|Q\d+|check_path_id|QLSetLimitSpeed_pathid|last_bar_code|last_point_\w+)$"
)
RX_SIG = re.compile(r"\] name : (\S+) (Active|InActive)\b")
RX_EVT = re.compile(r"on event:(\S+)")
RX_CTX = re.compile(
    r"\[ContextSetData\] type:\w+ key:(\S+) (?:changed from (.*?) to (.*)|set to (.*))$"
)
RX_IOUPD = re.compile(r"DevIOUpdate \d+\] (\w+):filted:(-?\d+),new:(-?\d+)")
RX_IOWAIT = re.compile(r"WaitIoLimitTrigger \d+\] io (\w+) value: (-?\d+)")
RX_QCAN = re.compile(r"\[FrameFilter\] .*VALUE_UPDATED: (\w+) \| (-?\d+) -> (-?\d+)")


def walk(v, path):
    if isinstance(v, dict):
        for k, x in v.items():
            yield from walk(x, "%s.%s" % (path, k) if path else str(k))
    elif not isinstance(v, (list, float)):
        yield path, v


def short(path):
    return path.replace("nav_robot_info.up_equipment_info.", "").replace(
        "nav_robot_info.", ""
    )


def navinfo_states(d, a, b):
    last_line = None
    for t, line in iter_window(d.files("nav_client/nav_info/*.log"), a, b):
        if "nav_robot_info" not in line or line == last_line:
            continue
        last_line = line
        try:
            j = ast.literal_eval(line[line.index("{") :])
        except Exception:
            continue
        for p, v in walk(j, ""):
            if not NAVINFO_SKIP.search(p):
                yield t, short(p), v


def collect(d, a, b, sources, all_ctx):
    """[(t, source, name, kind, value, old)]; kind = state (value tracking) or edge (each occurrence)."""
    out = []
    if "nav_info" in sources:
        out += [
            (t, "nav_info", n, "state", v, None) for t, n, v in navinfo_states(d, a, b)
        ]
    if "nav_default" in sources:
        last_sig = (None, None)
        for t, line in iter_window(d.nav("nav_default"), a, b):
            m = RX_SIG.search(line)
            if m:
                out.append(
                    (t, "nav_default", "signal " + m.group(1), "edge", m.group(2), None)
                )
                last_sig = (t, m.group(1))
                continue
            m = RX_EVT.search(line)
            if m:
                ev = m.group(1)
                # each signal edge is also logged as the events "<type>" and "<signal>": keep the signal line only
                if ev in ("Active", "InActive") or (
                    ev == last_sig[1] and (t - last_sig[0]).total_seconds() < 0.05
                ):
                    continue
                out.append((t, "nav_default", "event " + ev, "edge", "", None))
                continue
            m = RX_CTX.search(line)
            if m and (all_ctx or not CTX_SKIP.match(m.group(1))):
                key, old, new, setv = m.groups()
                out.append(
                    (
                        t,
                        "nav_default",
                        "ctx " + key,
                        "state",
                        setv if setv is not None else new,
                        old,
                    )
                )
    if "mcu" in sources:
        for t, line in iter_window(d.files("mcu_logger/default.log"), a, b, carry=True):
            m = RX_IOUPD.search(line)
            if m:
                out.append(
                    (
                        t,
                        "mcu",
                        "io " + m.group(1),
                        "edge",
                        "new %s (filtered %s)" % (m.group(3), m.group(2)),
                        None,
                    )
                )
                continue
            m = RX_IOWAIT.search(line)
            if m:
                out.append(
                    (t, "mcu", "wait io " + m.group(1), "watch", int(m.group(2)), None)
                )
    if "qcan" in sources:
        for t, line in iter_window(d.nav("nav_qcan"), a, b):
            m = RX_QCAN.search(line)
            if m:
                out.append((t, "qcan", m.group(1), "state", m.group(3), m.group(2)))
    if "io" in sources:
        for t, data in chip_samples(d, a, b):
            for n, v in (data.get("io") or {}).items():
                out.append(
                    (
                        t,
                        "io",
                        n,
                        "state",
                        v.get("io_value") if isinstance(v, dict) else v,
                        None,
                    )
                )
    out.sort(key=lambda r: r[0])
    return out


def clip(v, n=70):
    s = str(v)
    return s if len(s) <= n else s[: n - 1] + "…"


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("dump")
    ap.add_argument("start")
    ap.add_argument("end", help="end time, or +SECONDS after start")
    ap.add_argument("--name", help="only names matching this regex")
    ap.add_argument(
        "--source",
        default="nav_info,nav_default,mcu,io,qcan",
        help="comma list of nav_info, nav_default, mcu, io, qcan",
    )
    ap.add_argument(
        "--initial",
        action="store_true",
        help="print each field's value at the window start",
    )
    ap.add_argument(
        "--max-changes",
        type=int,
        default=10,
        help="changes shown per field (first and last)",
    )
    ap.add_argument(
        "--all",
        action="store_true",
        help="include busy context variables (linkage_*, move_info_*, ids)",
    )
    args = ap.parse_args()
    d = Dump(args.dump)
    if d.collected:
        DEFAULT_YEAR[0] = d.collected.year
    a = d.parse_when(args.start)
    b = parse_end(d, a, args.end)
    sources = {s.strip() for s in args.source.split(",")}
    rx = re.compile(args.name, re.I) if args.name else None
    rows = [r for r in collect(d, a, b, sources, args.all) if not rx or rx.search(r[2])]

    last, initial, changes = {}, {}, collections.defaultdict(list)
    for t, src, name, kind, val, old in rows:
        k = (src, name)
        if kind == "edge":
            changes[k].append((t, "%s" % val if val else ""))
        elif k not in last:
            initial[k] = (t, val)
            if (
                kind == "watch"
            ):  # first sight is news too (e.g. the MCU starts waiting for a limit switch)
                changes[k].append((t, "%s (first seen)" % clip(val)))
            if old is not None and str(old) != str(
                val
            ):  # ContextSetData says what it was before
                changes[k].append((t, "%s -> %s" % (clip(old), clip(val))))
        elif str(last[k]) != str(val):
            changes[k].append((t, "%s -> %s" % (clip(last[k]), clip(val))))
        last[k] = val

    srcw = 11
    namew = max([len(k[1]) for k in changes] + [20])
    lines = []
    for k, cs in changes.items():
        src, name = k
        show = cs
        if len(cs) > args.max_changes:
            head, tail = cs[: args.max_changes - 3], cs[-3:]
            mid = cs[len(head) : -3]
            lines.append(
                (
                    mid[0][0],
                    "%s %-*s %-*s ... %d more change%s until %s"
                    % (
                        fmt_t(mid[0][0]),
                        srcw,
                        src,
                        namew,
                        name,
                        len(mid),
                        "" if len(mid) == 1 else "s",
                        fmt_t(mid[-1][0]),
                    ),
                )
            )
            show = head + tail
        for t, text in show:
            lines.append(
                (t, "%s %-*s %-*s %s" % (fmt_t(t), srcw, src, namew, name, text))
            )
    lines.sort(key=lambda x: x[0])
    print(
        "# signals %s .. %s robot-local (UTC%+g h): %d changes in %d fields/signals (sources: %s)"
        % (
            fmt_t(a),
            fmt_t(b),
            d.offset_h,
            sum(len(c) for c in changes.values()),
            len(changes),
            ", ".join(sorted(sources)),
        )
    )
    if args.initial and initial:
        print("# at window start:")
        by_src = collections.defaultdict(list)
        for (src, name), (t, v) in sorted(initial.items()):
            by_src[src].append("%s=%s" % (name, clip(v, 40)))
        for src, items in by_src.items():
            print("#   %s: %s" % (src, ", ".join(items)))
    for _, line in lines:
        print(line)
    if not rows:
        print(
            "# Nothing logged for these sources in this window (times without a date use the collection date %s)."
            % (d.collected.date() if d.collected else "?")
        )
    else:
        steady = len(initial) - len([k for k in initial if k in changes])
        if steady:
            print(
                "# %d more fields did not change in the window (--initial shows their values)"
                % steady
            )


if __name__ == "__main__":
    main()
