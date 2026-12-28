#!/usr/bin/env python3
"""Every action the robot ran (take, put, lift, homing, moves, resets ...), with its result,
duration, parameters and key numbers, and the runs that stand out from the others of the same
kind. Use it to compare a failed action with all the ones that worked.

    python -I actions.py <dump> [<start> <end | +seconds>] [--name RX] [--no-axes]
    python -I actions.py <dump> --path 1550_1551        # every pass over a path segment, to compare with the bad one

Without --name: a summary per action name (runs, failures, typical duration and numbers) and
the failed or unusual runs. With --name RX: every run of the matching actions, one per line.
Without a window: the whole nav_default span.
With --path RX: every ChassisMove whose line_code matches, measured from the robot's poses
(nav_client/agv_location, days): when it started moving, drive time, how far along the segment
it got, largest lateral offset (left +), heading deviation, top speed, peak wheel currents and the
largest left/right ratio (only where motion_control_chip covers it, ~40 min on M100), and the
error codes added while driving it. On M100 a ChassisMove "ends" when the path is accepted, before
the robot moves, so its duration says nothing about the drive.

Per run, from nav_default (lifecycle: "update bt action:<id> name:<name> status:1 / 2 ok / 3
failed"): parameters sent by the RCS/VOS, axis targets ("get arm_stretch_position: 0.881"),
how each axis move ended ("reached target", or "finished, no position check"), axis_stop commands
(a sensor condition stopping the axis, e.g. the clamp beam clearing),
side-camera deltas ("compare delta x/y/z"), the error code reported right after a failure
(nav_com report_error_code), the source (RCS/VOS, from nav_client ctx). From motion_control_chip
status_update where it covers the run (unless --no-axes): how far each axis went (max), and
target - max ("margin") when there is a target.
Picks and puts (TrayLiftUp / TrayPutDown, WorkbinArmTake / WorkbinArmPut) also show the robot's load
sensor (nav_default OnLoadSig / NoLoadSig on M5F, LoadSig / *NoLoad on C56): on or off at the end of a
pick and at the start of a put, and how often it changed while carrying. A Charge run shows the charger
and how far the robot moved back after docking (its springs push when the wheels are freed), to compare
chargers.
"Unusual" = a margin far from the other successful runs of the same action (robust z-score
> 3.5), or no axis_stop where most runs have one; a pick that "worked" with no load on board, a
TrayPutDown with none, a put that failed with the load signal off. Margins are only computed for axes
that a sensor normally stops (axis_stop in most successful runs, e.g. the C56 arm stretch stopped by the
clamp beam). Durations are listed, not flagged: they depend on travel (slot height, path).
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
import bisect
import collections
import datetime as dt
import json
import math
import re
import statistics

from agvcommon import DEFAULT_YEAR, Dump, fmt_t, iter_window, open_text, parse_ts
from axis import chip_samples
from window import parse_end

RX_RECV = re.compile(r"received data: (\{.*)")
RX_UPD = re.compile(r"update bt action:(\S+) name:(\w+) status:(\d+)")
RX_TARGET = re.compile(r"get (\w+?)_position: ([-\d.]+)")
RX_CAM = re.compile(r"compare delta x:([-\d.]+), y:([-\d.]+), z:([-\d.]+)")
RX_MOVE_END = re.compile(
    r"AxisMoveAbsolute \[\S+\] axis \[(\w+)\] (truly reached target|finished normally without position check)"
)
RX_AXSTOP = re.compile(r"axis_stop\.cc:\d+\] .*?\"action_params\":\{\"(\w+)\"")
RX_ERRCHG = re.compile(r"errors code changed new errors:\[(.*?)\]")
RX_REPORT = re.compile(r"report_error_code:(\w+)")
RX_SEND = re.compile(r"send nav action (\{.*)")
RX_KEY = re.compile(r"begin process action:\w+ key:(\S+) id:(\S+)")
RX_LOAD = re.compile(
    r"\] name : (OnLoadSig|LoadSig|NoLoadSig|\w+NoLoad) (?:Active|InActive)\b"
)
RX_CHARGER = re.compile(r"Found charge point: pointCode=(\w+)")
RX_DOCK = re.compile(r"record charge dock pose: \((-?\d+), ?(-?\d+)\)")
RX_DOCK_OFFSET = re.compile(
    r"charge dock pose offset: .*distance=(\d+)mm, threshold=(\d+)mm"
)
RX_PLANNER_POSE = re.compile(r"\] pose:\((-?\d+),(-?\d+)\)")
PICKS = ("TrayLiftUp", "WorkbinArmTake")
PUTS = ("TrayPutDown", "WorkbinArmPut")
CHASSIS = {"ChassisMove", "ChassisRotate"}
RESULT = {"2": "ok", "3": "FAILED"}
DEC = json.JSONDecoder()


class Action:
    def __init__(self, aid, name):
        self.id, self.name = aid, name
        self.start = self.end = None
        self.result = "running"
        self.params, self.source, self.errors, self.load = {}, "", [], {}
        self.targets, self.ends, self.stops, self.cam = (
            {},
            {},
            collections.Counter(),
            None,
        )
        self.axes = {}  # axis -> [max, final, peak |I|, min]
        self.key = ""  # the RCS order: the same key again = the same order sent again
        self.load_on = None  # load sensor at the end of a pick / the start of a put
        self.notes = []  # load sensor and charger, in words
        self.charge = {}
        self.flags = []
        self.sensor_axes = (
            set()
        )  # axes that most runs of this action stop with axis_stop (sensor condition)

    @property
    def dur(self):
        return (
            (self.end - self.start).total_seconds() if self.start and self.end else None
        )

    def margin(self, axis):
        """target - max for an axis a sensor normally stops (see sensor_axes), else None."""
        if axis in self.sensor_axes and axis in self.targets and axis in self.axes:
            return self.targets[axis] - self.axes[axis][0]
        return None


def read_actions(d, a, b):
    acts, recv, order = {}, {}, []
    metric_lines, err_changes, load_edges, keys = [], [], [], {}
    charging = None  # the Charge run in progress
    for t, line in iter_window(d.nav("nav_default"), a, b):
        m = RX_UPD.search(line) if "update bt action:" in line else None
        if m:
            aid, name, st = m.groups()
            act = acts.get(aid)
            if act is None:
                act = acts[aid] = Action(aid, name)
                order.append(act)
            if st == "1":
                act.start = act.start or t
            else:
                act.end, act.result = t, RESULT.get(st, "status " + st)
            if name == "Charge":
                charging = act if st == "1" else None
            continue
        if "] name : " in line:
            m = RX_LOAD.search(line)
            if m:
                load_edges.append((t, m.group(1)))
            continue
        if "begin process action:" in line:
            m = RX_KEY.search(line)
            if m:
                keys[m.group(2)] = m.group(1)
            continue
        if charging and charge_line(charging.charge, line):
            continue
        m = RX_RECV.search(line) if "received data: {" in line else None
        if m:
            try:
                j, _ = DEC.raw_decode(m.group(1))
                recv[j.get("id")] = j
            except ValueError:
                pass
            continue
        for text, rx, kind in (
            ("_position: ", RX_TARGET, "target"),
            ("AxisMoveAbsolute", RX_MOVE_END, "end"),
            ("axis_stop.cc", RX_AXSTOP, "stop"),
            ("compare delta x:", RX_CAM, "cam"),
        ):
            m = rx.search(line) if text in line else None
            if m:
                metric_lines.append((t, kind, m.groups()))
                break
        else:
            m = RX_ERRCHG.search(line) if "errors code changed" in line else None
            if m:
                err_changes.append((t, re.findall(r'"(\w+)"', m.group(1))))
    for act in order:
        act.key = keys.get(act.id, "")
        j = recv.get(act.id) or {}
        act.params = {
            k: v
            for k, v in (j.get("params") or {}).items()
            if not isinstance(v, (dict, list))
        }
        act.load = (j.get("params") or {}).get("load_info") or {}
    # metric lines belong to the non-chassis actions running at that moment
    arm = sorted(
        (x for x in order if x.name not in CHASSIS and x.start), key=lambda x: x.start
    )
    for t, kind, g in metric_lines:
        for act in arm:
            if act.start > t:
                break
            if act.end and act.end < t:
                continue
            if kind == "target":
                act.targets[g[0]] = max(act.targets.get(g[0], float(g[1])), float(g[1]))
            elif kind == "end":
                act.ends[g[0]] = (
                    "finished, no position check"
                    if g[1].startswith("finished")
                    else "reached target"
                )
            elif kind == "stop":
                act.stops[g[0]] += 1
            elif kind == "cam":
                act.cam = tuple(float(x) for x in g)
    # error codes: nav_com report_error_code right after a failure, else the codes nav_default adds
    reports = []
    for t, line in iter_window(
        d.files("nav_client/nav_com/*.log"), a, b + dt.timedelta(seconds=15)
    ):
        m = RX_REPORT.search(line)
        if m:
            reports.append((t, m.group(1)))
    for t, line in iter_window(
        d.files("nav_client/ctx/*.log"), a - dt.timedelta(seconds=5), b
    ):
        m = RX_SEND.search(line)
        if m:
            try:
                j = ast.literal_eval(m.group(1))
                if j.get("id") in acts:
                    acts[j["id"]].source = j.get("source") or ""
            except Exception:
                pass
    prev = set()
    added = []
    for t, codes in err_changes:
        new = [c for c in codes if c not in prev]
        if new:
            added.append((t, new))
        prev = set(codes)
    for act in order:
        if act.result == "FAILED" and act.end:
            near = [c for t, c in reports if -1 <= (t - act.end).total_seconds() <= 10]
            near += [
                c
                for t, cs in added
                if act.start and act.start <= t <= act.end + dt.timedelta(seconds=5)
                for c in cs
            ]
            act.errors = list(dict.fromkeys(near))
    add_load(order, load_edges)
    for act in order:
        if act.charge:
            act.notes.append(charge_note(act.charge))
    return order, added


def charge_line(c, line):
    """Take the charger, dock pose, tries and offsets of a Charge run from one nav_default line."""
    if "Found charge point" in line:
        m = RX_CHARGER.search(line)
        if m:
            c["charger"] = m.group(1)
    elif "record charge dock pose" in line:
        m = RX_DOCK.search(line)
        if m:
            c["dock"] = (int(m.group(1)), int(m.group(2)))
    elif "on event:BeginCharge" in line:
        c["tries"] = c.get("tries", 0) + 1
    elif "charge dock pose offset:" in line:
        m = RX_DOCK_OFFSET.search(line)
        if m and "limit" not in c:
            c["back"], c["limit"] = int(m.group(1)), int(m.group(2))
    elif "] pose:(" in line:
        # where the robot stands once the wheels hold again (the first pose after BeginCharge)
        m = RX_PLANNER_POSE.search(line)
        if m and c.get("tries") and "dock" in c and "back" not in c:
            x, y = int(m.group(1)), int(m.group(2))
            c["back"] = round(math.hypot(x - c["dock"][0], y - c["dock"][1]))
    else:
        return False
    return True


def charge_note(c):
    s = "charger %s" % c.get("charger", "?")
    if "back" in c:
        s += ", moved back %d mm after docking" % c["back"]
        if "limit" in c:
            s += " (limit %d mm)" % c["limit"]
    if c.get("tries", 0) > 1:
        s += ", %d tries" % c["tries"]
    return s


def add_load(acts, edges):
    """The load sensor at the end of every pick and the start of every put, and what is odd about it.
    Nothing when the robot has no such signals."""
    if not edges:
        return
    sensors = {n for _, n in edges if n not in ("OnLoadSig", "LoadSig")}
    states, off = [], set()  # [(t, on)] of every change
    for t, n in sorted(edges):
        if n in ("OnLoadSig", "LoadSig"):
            off.clear()
        else:
            off.add(n)
        on = not (off and off >= sensors)  # two sensors: no load only when both say so
        if not states or states[-1][1] != on:
            states.append((t, on))
    times = [t for t, _ in states]

    def at(t):
        i = bisect.bisect_right(times, t)
        return states[i - 1][1] if i else None

    picked, failed = (
        None,
        {},
    )  # end of the last pick; order key -> start of its failed put
    for act in sorted((x for x in acts if x.start), key=lambda x: x.start):
        if act.name in PICKS and act.end:
            act.load_on = at(act.end + dt.timedelta(seconds=0.5))
            if act.load_on is not None:
                act.notes.append(
                    "load sensor %s at the end" % ("on" if act.load_on else "OFF")
                )
            if act.result == "ok":
                picked, failed = act.end, {}
                # a C56 checks its load itself (its sensor only flickers); an M5F does not
                if act.load_on is False and act.name == "TrayLiftUp":
                    act.flags.append("no load on board after this pick")
        elif act.name in PUTS:
            act.load_on = at(act.start)
            if act.load_on is None:
                continue
            s = "load sensor %s at the start" % ("on" if act.load_on else "OFF")
            if picked:
                n = bisect.bisect_right(times, act.start) - bisect.bisect_right(
                    times, picked
                )
                s += ", %d changes in the %.0f s since the pick" % (
                    n,
                    (act.start - picked).total_seconds(),
                )
            if act.key and act.key in failed:
                s += (
                    "; the same order as the failed put at %s, with no pick between"
                    % fmt_t(failed[act.key])
                )
            act.notes.append(s)
            if act.load_on is False and (
                act.result == "FAILED" or act.name == "TrayPutDown"
            ):
                act.flags.append("load sensor off when this put started")
            if act.result == "FAILED" and act.key:
                failed.setdefault(act.key, act.start)


def add_axis_stats(d, acts, window_end):
    arm = sorted(
        (x for x in acts if x.name not in CHASSIS and x.start), key=lambda x: x.start
    )
    if not arm:
        return 0
    end_of = {
        id(x): x.end or window_end for x in arm
    }  # still running: up to the window end
    i, n = 0, 0
    for t, data in chip_samples(d, arm[0].start, min(max(end_of.values()), window_end)):
        n += 1
        while i < len(arm) and end_of[id(arm[i])] < t:
            i += 1
        for act in arm[i:]:
            if act.start > t:
                break
            if end_of[id(act)] < t:
                continue
            for name, r in (data.get("axis") or {}).items():
                pos = r.get("position")
                cur = abs((r.get("motor_driver") or {}).get("I") or 0)
                if pos is None:
                    continue
                s = act.axes.setdefault(name, [pos, pos, cur, pos])
                s[0], s[1], s[2], s[3] = (
                    max(s[0], pos),
                    pos,
                    max(s[2], cur),
                    min(s[3], pos),
                )
    return n


def robust_flags(runs, getter, label, unit_mm=False):
    vals = [(r, getter(r)) for r in runs if r.result == "ok" and getter(r) is not None]
    if len(vals) < 5:
        return
    xs = [v for _, v in vals]
    med = statistics.median(xs)
    mad = statistics.median(abs(x - med) for x in xs) * 1.4826
    scale = max(mad, 0.05 * abs(med), 0.002 if unit_mm else 0.05)
    for r in runs:
        v = getter(r)
        if v is not None and abs(v - med) / scale > 3.5:
            r.flags.append(
                "%s %s (typical %s)"
                % (label, fmt_num(v, unit_mm), fmt_num(med, unit_mm))
            )


def fmt_num(v, mm=False):
    return (
        "%.0f mm" % (v * 1000)
        if mm
        else "%.2f s" % v if isinstance(v, float) else str(v)
    )


def detail(act):
    parts = []
    if act.params:
        parts.append(
            " ".join(
                "%s=%s"
                % (
                    k,
                    ("%.3f" % v).rstrip("0").rstrip(".") if isinstance(v, float) else v,
                )
                for k, v in act.params.items()
            )[:160]
        )
    for ax in sorted(set(act.targets) | set(act.ends) | set(act.stops) | set(act.axes)):
        s = ax
        if ax in act.targets:
            s += " target %.3f" % act.targets[ax]
        if ax in act.axes:
            hi, _, peak, lo = act.axes[ax]
            s += (
                " max %.3f" % hi
                if hi - lo < 0.002 or ax in act.targets and lo >= 0
                else " range %.4f..%.4f" % (lo, hi)
            )
            if peak >= 1:
                s += ", peak %.1f A" % peak
            m = act.margin(ax)
            if m is not None:
                s += " (margin %.0f mm)" % (m * 1000)
        if ax in act.ends:
            s += ", " + act.ends[ax]
        if act.stops.get(ax):
            s += ", axis_stop x%d" % act.stops[ax]
        if (
            ax in act.targets
            or ax in act.ends
            or act.stops.get(ax)
            or (ax in act.axes and act.axes[ax][0] - act.axes[ax][3] > 0.002)
        ):
            parts.append(s)
    if act.cam:
        parts.append("camera dx %.1f dy %.1f dz %.1f" % act.cam)
    return "; ".join(parts + act.notes)


RX_LOC = re.compile(r"now x:(-?\d+) y:(-?\d+) heading:(-?\d+) robot_state:(-?\d+)")


def poses_in(d, windows):
    """{window index: [(t, x m, y m, heading deg, robot_state)]} from nav_client/agv_location (10 Hz, days)."""
    windows = sorted(enumerate(windows), key=lambda iw: iw[1][0])
    out = collections.defaultdict(list)
    if not windows:
        return out
    lo, hi = windows[0][1][0], max(w[1] for _, w in windows)
    for f in d.files("nav_client/agv_location/*.log"):
        with open_text(f) as fh:
            for line in fh:
                if "now x:" not in line:
                    continue
                t = parse_ts(line)
                if t is None or t < lo or t > hi:
                    continue
                m = RX_LOC.search(line)
                if not m:
                    continue
                for i, (a, b) in windows:
                    if a > t:
                        break
                    if t <= b:
                        out[i].append(
                            (
                                t,
                                int(m.group(1)) / 1000,
                                int(m.group(2)) / 1000,
                                int(m.group(3)) / 100,
                                int(m.group(4)),
                            )
                        )
    for v in out.values():
        v.sort()
    return out


def traversal(act, poses):
    """How the robot drove one ChassisMove segment, from its poses; a string says why there is nothing."""
    p = act.params
    try:
        sx, sy, tx, ty = (
            p["start_x"] / 1000,
            p["start_y"] / 1000,
            p["target_x"] / 1000,
            p["target_y"] / 1000,
        )
    except (KeyError, TypeError):
        return "no start / target in the params"
    length = math.hypot(tx - sx, ty - sy)
    if length < 0.05:
        return "only %.0f mm to go" % (length * 1000)
    if not poses:
        return "agv_location does not cover it"
    ux, uy = (tx - sx) / length, (ty - sy) / length
    on, left_seg = [], False
    for t, x, y, h, st in poses:
        s = ((x - sx) * ux + (y - sy) * uy) / length
        lat = ux * (y - sy) - uy * (x - sx)  # left of the path = +
        if -0.05 <= s <= 1.05 and abs(lat) <= 0.5:
            on.append((t, x, y, h, st, s, lat))
            if s >= 0.995:
                break
        elif on:
            left_seg = True
            break
    if not on:
        return "not on this segment within 90 s"
    x0, y0 = on[0][1], on[0][2]
    moving = [r for r in on if math.hypot(r[1] - x0, r[2] - y0) > 0.02] or on
    # the drive ends at arrival or when the robot stops for 2 s (it can stand on the segment long after a fault)
    ref, end = moving[0], len(moving)
    for i, r in enumerate(moving):
        if math.hypot(r[1] - ref[1], r[2] - ref[2]) > 0.01:
            ref = r
        elif (r[0] - ref[0]).total_seconds() > 2.0:
            end = moving.index(ref) + 1
            break
    moving = moving[:end]
    path_h = math.degrees(math.atan2(uy, ux))
    dev = [
        abs((r[3] - path_h + 90) % 180 - 90) for r in moving
    ]  # forward or backward along the path
    v = [
        math.hypot(moving[i + 3][1] - moving[i][1], moving[i + 3][2] - moving[i][2])
        / max(0.05, (moving[i + 3][0] - moving[i][0]).total_seconds())
        for i in range(len(moving) - 3)
    ]
    lat = max((r[6] for r in moving), key=abs)
    return {
        "t0": moving[0][0],
        "t1": moving[-1][0],
        # not a jog or a push after the stop
        "reached": max(r[5] for r in moving),
        "lat": lat,
        "dev": max(dev),
        "vmax": max(v) if v else 0.0,
        "states": sorted({r[4] for r in on}),
        "left": left_seg,
        "length": length,
    }


def wheel_peaks(d, a, b):
    """Peak |I| of the left and right wheel in [a, b] and the largest left/right current ratio held for 3
    samples in a row (counting samples with >= 5 A), or None when motion_control_chip does not cover the
    window (it keeps ~40 min on M100). A loaded M100 often shows 2-3x while accelerating.
    """
    pl = pr = 0.0
    ratios = []
    for t, data in chip_samples(d, a, b):
        cm = (data.get("chassis") or {}).get("chassis_model") or {}
        try:
            il = abs(
                float(
                    ((cm.get("left_wheel") or {}).get("motor_driver") or {}).get("I")
                    or 0
                )
            )
            ir = abs(
                float(
                    ((cm.get("right_wheel") or {}).get("motor_driver") or {}).get("I")
                    or 0
                )
            )
        except (TypeError, ValueError):
            continue
        pl, pr = max(pl, il), max(pr, ir)
        ratios.append(max(il, ir) / max(min(il, ir), 0.5) if max(il, ir) >= 5 else 1.0)
    if not ratios:
        return None
    held = max([min(ratios[i : i + 3]) for i in range(len(ratios) - 2)] or [1.0])
    return pl, pr, held


def print_path_runs(d, acts, added, rx):
    runs = [
        x
        for x in acts
        if x.name == "ChassisMove"
        and x.start
        and rx.search(str(x.params.get("line_code", "")))
    ]
    print(
        "## passes over line_code /%s/: %d ChassisMove runs (poses: nav_client/agv_location; wheel currents where "
        "motion_control_chip covers them)" % (rx.pattern, len(runs))
    )
    if not runs:
        return
    poses = poses_in(d, [(r.start, r.start + dt.timedelta(seconds=90)) for r in runs])
    rows = []
    for i, r in enumerate(runs):
        tr = traversal(r, poses.get(i, []))
        if isinstance(tr, str):
            rows.append((r, None, tr, []))
            continue
        wp = wheel_peaks(d, tr["t0"], tr["t1"])
        errs = list(
            dict.fromkeys(
                c
                for t, cs in added
                if tr["t0"] <= t <= tr["t1"] + dt.timedelta(seconds=2)
                for c in cs
            )
        )
        rows.append((r, tr, wp, errs))
    last_day = max(r.start for r in runs).date()

    def when(t):
        return (t.strftime("%m-%d ") if t.date() != last_day else "") + fmt_t(t)

    good = [tr for _, tr, _, errs in rows if tr and not errs and tr["reached"] >= 0.97]
    med_lat = statistics.median(abs(tr["lat"]) for tr in good) if good else None
    print(
        "  %-18s %-12s %-5s %7s %8s %9s %7s %7s  %-24s %s"
        % (
            "moving from",
            "line_code",
            "load",
            "drive",
            "reached",
            "lat max",
            "hdg dev",
            "v max",
            "wheels peak L/R (ratio)",
            "errors / notes",
        )
    )
    for r, tr, wp, errs in rows:
        load = str(r.load.get("type") or "-")
        if tr is None:
            print(
                "  %-18s %-12s %-5s  - (%s)"
                % (when(r.start), r.params.get("line_code"), load, wp)
            )
            continue
        notes = list(errs)
        if tr["reached"] < 0.97:
            notes.append("stopped %.2f m short" % ((1 - tr["reached"]) * tr["length"]))
        if (
            med_lat is not None
            and len(good) >= 3
            and abs(tr["lat"]) > max(0.03, 3 * med_lat)
        ):
            notes.append("off the line (typical %.0f mm)" % (med_lat * 1000))
        if wp and wp[2] >= 4:
            notes.append("one wheel %.0fx the other" % wp[2])
        if [s for s in tr["states"] if s not in (0, 1, 2)]:
            notes.append("robot_state %s" % ",".join(map(str, tr["states"])))
        print(
            "  %-18s %-12s %-5s %5.1f s %7.0f%% %+6.0f mm %6.1f° %5.2f  %-24s %s"
            % (
                when(tr["t0"]),
                r.params.get("line_code"),
                load,
                (tr["t1"] - tr["t0"]).total_seconds(),
                tr["reached"] * 100,
                tr["lat"] * 1000,
                tr["dev"],
                tr["vmax"],
                "%.1f/%.1f A (%.1fx)" % wp if wp else "-",
                ("<-- " + "; ".join(notes)) if notes else "",
            )
        )


def row(act):
    return "%s  %7s  %-7s %-24s %-24s %-4s %s" % (
        fmt_t(act.start) if act.start else "  (before)  ",
        "%.1f s" % act.dur if act.dur is not None else "-",
        act.result,
        act.name,
        act.id,
        act.source[:4],
        ("err " + ",".join(act.errors)) if act.errors else "",
    )


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("dump")
    ap.add_argument("start", nargs="?")
    ap.add_argument("end", nargs="?", help="end time, or +SECONDS after start")
    ap.add_argument("--name", help="list every run of the actions matching this regex")
    ap.add_argument(
        "--path",
        metavar="RX",
        help="every pass over the path segments whose line_code matches this regex "
        "(e.g. 1550_1551, or 1550 for every segment touching point 1550): drive time, how far, lateral offset, "
        "speed, wheel currents, errors",
    )
    ap.add_argument(
        "--no-axes",
        action="store_true",
        help="skip the motion_control_chip axis numbers (faster)",
    )
    args = ap.parse_args()
    d = Dump(args.dump)
    if d.collected:
        DEFAULT_YEAR[0] = d.collected.year
    if args.start:
        a = d.parse_when(args.start)
        b = parse_end(d, a, args.end) if args.end else dt.datetime(2100, 1, 1)
    else:
        a, b = dt.datetime(2000, 1, 1), dt.datetime(2100, 1, 1)
    acts, added = read_actions(d, a, b)
    if not acts:
        print(
            "No actions in nav_default for this window (times without a date use the collection date %s)."
            % (d.collected.date() if d.collected else "?")
        )
        return
    if args.path:
        print(
            "# actions %s .. %s robot-local (UTC%+g h)"
            % (
                fmt_t(min((x.start or x.end) for x in acts)),
                fmt_t(max((x.end or x.start) for x in acts)),
                d.offset_h,
            )
        )
        print_path_runs(d, acts, added, re.compile(args.path))
        return
    samples = 0 if args.no_axes else add_axis_stats(d, acts, b)
    by = collections.defaultdict(list)
    for x in acts:
        by[x.name].append(x)
    for name, runs in by.items():
        if name in CHASSIS:
            continue
        ok = [r for r in runs if r.result == "ok"]
        sensor = {
            ax
            for ax in {ax for r in runs for ax in r.stops}
            if ok and sum(1 for r in ok if r.stops.get(ax)) >= 0.5 * len(ok)
        }
        for r in runs:
            r.sensor_axes = sensor
        for ax in sensor:
            robust_flags(
                runs, lambda r, ax=ax: r.margin(ax), "%s margin" % ax, unit_mm=True
            )
            have = sum(1 for r in runs if r.stops.get(ax))
            if have >= 0.8 * len(runs) and len(runs) >= 5:
                for r in runs:
                    if not r.stops.get(ax) and ax in r.targets:
                        r.flags.append(
                            "no %s axis_stop (sensor stop) - %d of %d runs have one"
                            % (ax, have, len(runs))
                        )
    first = min((x.start or x.end) for x in acts)
    last = max((x.end or x.start) for x in acts)
    print(
        "# actions %s .. %s robot-local (UTC%+g h): %d runs of %d kinds; axis numbers from %s"
        % (
            fmt_t(first),
            fmt_t(last),
            d.offset_h,
            len(acts),
            len(by),
            (
                "%d status_update samples" % samples
                if samples
                else "no motion_control_chip samples"
            ),
        )
    )
    rx = re.compile(args.name) if args.name else None
    if rx:
        for name, runs in by.items():
            if not rx.search(name):
                continue
            print("## %s (%d runs)" % (name, len(runs)))
            for r in runs:
                print(row(r) + ("  <-- " + "; ".join(r.flags) if r.flags else ""))
                det = detail(r)
                if det:
                    print("      " + det)
        return
    print("## per action")
    print(
        "  %-26s %5s %6s %7s  %-22s %s"
        % (
            "action",
            "runs",
            "failed",
            "other",
            "duration median (min..max)",
            "typical numbers (successful runs)",
        )
    )
    for name, runs in sorted(by.items(), key=lambda kv: -len(kv[1])):
        ok = [r for r in runs if r.result == "ok"]
        durs = [r.dur for r in ok if r.dur is not None]
        nums = []
        for ax in sorted(runs[0].sensor_axes):
            ms = [r.margin(ax) for r in ok if r.margin(ax) is not None]
            if ms:
                nums.append(
                    "%s margin %.0f mm (%.0f..%.0f)"
                    % (ax, statistics.median(ms) * 1000, min(ms) * 1000, max(ms) * 1000)
                )
            stops = sum(1 for r in ok if r.stops.get(ax))
            if stops:
                nums.append("%s axis_stop in %d/%d" % (ax, stops, len(ok)))
        seen = [r.load_on for r in ok if r.load_on is not None]
        if seen:
            nums.append(
                "load sensor on at the %s in %d/%d"
                % ("end" if name in PICKS else "start", sum(seen), len(seen))
            )
        back = collections.defaultdict(list)
        for r in runs:
            if "back" in r.charge:
                back[r.charge.get("charger", "?")].append(r.charge["back"])
        if back:
            nums.append(
                "moved back after docking: "
                + ", ".join(
                    "charger %s %s mm x%d"
                    % (
                        c,
                        (
                            "%d" % min(v)
                            if min(v) == max(v)
                            else "%d-%d" % (min(v), max(v))
                        ),
                        len(v),
                    )
                    for c, v in sorted(back.items())
                )
            )
        print(
            "  %-26s %5d %6d %7d  %-22s %s"
            % (
                name,
                len(runs),
                sum(r.result == "FAILED" for r in runs),
                sum(r.result not in ("ok", "FAILED") for r in runs),
                (
                    "%.1f s (%.1f..%.1f)"
                    % (statistics.median(durs), min(durs), max(durs))
                    if durs
                    else "-"
                ),
                "; ".join(nums),
            )
        )
    odd = [r for r in acts if r.result not in ("ok",) or r.flags]
    if odd:
        print(
            "## failed, unfinished or unusual runs (--name <action> lists all runs with details)"
        )
        for r in odd:
            print(row(r) + ("  <-- " + "; ".join(r.flags) if r.flags else ""))
            det = detail(r)
            if det:
                print("      " + det)


if __name__ == "__main__":
    main()
