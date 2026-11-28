#!/usr/bin/env python3
"""Every action the robot ran (take, put, lift, homing, moves, resets ...), with its result,
duration, parameters and key numbers, and the runs that stand out from the others of the same
kind. Use it to compare a failed action with all the ones that worked.

    python -I actions.py <dump> [<start> <end | +seconds>] [--name RX] [--no-axes]

Without --name: a summary per action name (runs, failures, typical duration and numbers) and
the failed or unusual runs. With --name RX: every run of the matching actions, one per line.
Without a window: the whole nav_default span.

Per run, from nav_default (lifecycle: "update bt action:<id> name:<name> status:1 / 2 ok / 3
failed"): parameters sent by the RCS/VOS, axis targets ("get arm_stretch_position: 0.881"),
how each axis move ended ("reached target", or "finished, no position check"), axis_stop commands
(a sensor condition stopping the axis, e.g. the clamp beam clearing),
side-camera deltas ("compare delta x/y/z"), the error code reported right after a failure
(nav_com report_error_code), the source (RCS/VOS, from nav_client ctx). From motion_control_chip
status_update where it covers the run (unless --no-axes): how far each axis went (max), and
target - max ("margin") when there is a target.
"Unusual" = a margin far from the other successful runs of the same action (robust z-score
> 3.5), or no axis_stop where most runs have one. Margins are only computed for axes that a
sensor normally stops (axis_stop in most successful runs, e.g. the C56 arm stretch stopped by the
clamp beam). Durations are listed, not flagged: they depend on travel (slot height, path).
Times are robot-local log time, "HH:MM:SS[.fff]" (date = collection date) or "YYYY-MM-DD HH:MM:SS".
"""
import os
import sys

sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # python -I leaves this folder off sys.path

import argparse
import ast
import collections
import datetime as dt
import json
import re
import statistics

from agvcommon import DEFAULT_YEAR, Dump, fmt_t, iter_window
from axis import chip_samples
from window import parse_end

RX_RECV = re.compile(r"received data: (\{.*)")
RX_UPD = re.compile(r"update bt action:(\S+) name:(\w+) status:(\d+)")
RX_TARGET = re.compile(r"get (\w+?)_position: ([-\d.]+)")
RX_CAM = re.compile(r"compare delta x:([-\d.]+), y:([-\d.]+), z:([-\d.]+)")
RX_MOVE_END = re.compile(r"AxisMoveAbsolute \[\S+\] axis \[(\w+)\] (truly reached target|finished normally without position check)")
RX_AXSTOP = re.compile(r"axis_stop\.cc:\d+\] .*?\"action_params\":\{\"(\w+)\"")
RX_ERRCHG = re.compile(r"errors code changed new errors:\[(.*?)\]")
RX_REPORT = re.compile(r"report_error_code:(\w+)")
RX_SEND = re.compile(r"send nav action (\{.*)")
CHASSIS = {"ChassisMove", "ChassisRotate"}
RESULT = {"2": "ok", "3": "FAILED"}
DEC = json.JSONDecoder()


class Action:
    def __init__(self, aid, name):
        self.id, self.name = aid, name
        self.start = self.end = None
        self.result = "running"
        self.params, self.source, self.errors = {}, "", []
        self.targets, self.ends, self.stops, self.cam = {}, {}, collections.Counter(), None
        self.axes = {}  # axis -> [max, final, peak |I|, min]
        self.flags = []
        self.sensor_axes = set()  # axes that most runs of this action stop with axis_stop (sensor condition)

    @property
    def dur(self):
        return (self.end - self.start).total_seconds() if self.start and self.end else None

    def margin(self, axis):
        """target - max for an axis a sensor normally stops (see sensor_axes), else None."""
        if axis in self.sensor_axes and axis in self.targets and axis in self.axes:
            return self.targets[axis] - self.axes[axis][0]
        return None


def read_actions(d, a, b):
    acts, recv, order = {}, {}, []
    metric_lines, err_changes = [], []
    for t, line in iter_window(d.nav("nav_default"), a, b):
        m = RX_UPD.search(line)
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
            continue
        m = RX_RECV.search(line)
        if m:
            try:
                j, _ = DEC.raw_decode(m.group(1))
                recv[j.get("id")] = j
            except ValueError:
                pass
            continue
        for rx, kind in ((RX_TARGET, "target"), (RX_MOVE_END, "end"), (RX_AXSTOP, "stop"), (RX_CAM, "cam")):
            m = rx.search(line)
            if m:
                metric_lines.append((t, kind, m.groups()))
                break
        else:
            m = RX_ERRCHG.search(line)
            if m:
                err_changes.append((t, re.findall(r'"(\w+)"', m.group(1))))
    for act in order:
        j = recv.get(act.id) or {}
        act.params = {k: v for k, v in (j.get("params") or {}).items() if not isinstance(v, (dict, list))}
    # metric lines belong to the non-chassis actions running at that moment
    arm = sorted((x for x in order if x.name not in CHASSIS and x.start), key=lambda x: x.start)
    for t, kind, g in metric_lines:
        for act in arm:
            if act.start > t:
                break
            if act.end and act.end < t:
                continue
            if kind == "target":
                act.targets[g[0]] = max(act.targets.get(g[0], float(g[1])), float(g[1]))
            elif kind == "end":
                act.ends[g[0]] = "finished, no position check" if g[1].startswith("finished") else "reached target"
            elif kind == "stop":
                act.stops[g[0]] += 1
            elif kind == "cam":
                act.cam = tuple(float(x) for x in g)
    # error codes: nav_com report_error_code right after a failure, else the codes nav_default adds
    reports = []
    for t, line in iter_window(d.files("nav_client/nav_com/*.log"), a, b + dt.timedelta(seconds=15)):
        m = RX_REPORT.search(line)
        if m:
            reports.append((t, m.group(1)))
    for t, line in iter_window(d.files("nav_client/ctx/*.log"), a - dt.timedelta(seconds=5), b):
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
            near += [c for t, cs in added if act.start and act.start <= t <= act.end + dt.timedelta(seconds=5) for c in cs]
            act.errors = list(dict.fromkeys(near))
    return order


def add_axis_stats(d, acts, window_end):
    arm = sorted((x for x in acts if x.name not in CHASSIS and x.start), key=lambda x: x.start)
    if not arm:
        return 0
    end_of = {id(x): x.end or window_end for x in arm}  # still running: up to the window end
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
                s[0], s[1], s[2], s[3] = max(s[0], pos), pos, max(s[2], cur), min(s[3], pos)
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
            r.flags.append("%s %s (typical %s)" % (label, fmt_num(v, unit_mm), fmt_num(med, unit_mm)))


def fmt_num(v, mm=False):
    return "%.0f mm" % (v * 1000) if mm else "%.2f s" % v if isinstance(v, float) else str(v)


def detail(act):
    parts = []
    if act.params:
        parts.append(" ".join("%s=%s" % (k, ("%.3f" % v).rstrip("0").rstrip(".") if isinstance(v, float) else v) for k, v in act.params.items())[:160])
    for ax in sorted(set(act.targets) | set(act.ends) | set(act.stops) | set(act.axes)):
        s = ax
        if ax in act.targets:
            s += " target %.3f" % act.targets[ax]
        if ax in act.axes:
            hi, _, peak, lo = act.axes[ax]
            s += " max %.3f" % hi if hi - lo < 0.002 or ax in act.targets and lo >= 0 else " range %.4f..%.4f" % (lo, hi)
            if peak >= 1:
                s += ", peak %.1f A" % peak
            m = act.margin(ax)
            if m is not None:
                s += " (margin %.0f mm)" % (m * 1000)
        if ax in act.ends:
            s += ", " + act.ends[ax]
        if act.stops.get(ax):
            s += ", axis_stop x%d" % act.stops[ax]
        if ax in act.targets or ax in act.ends or act.stops.get(ax) or (ax in act.axes and act.axes[ax][0] - act.axes[ax][3] > 0.002):
            parts.append(s)
    if act.cam:
        parts.append("camera dx %.1f dy %.1f dz %.1f" % act.cam)
    return "; ".join(parts)


def row(act):
    return "%s  %7s  %-7s %-24s %-24s %-4s %s" % (
        fmt_t(act.start) if act.start else "  (before)  ", "%.1f s" % act.dur if act.dur is not None else "-",
        act.result, act.name, act.id, act.source[:4], ("err " + ",".join(act.errors)) if act.errors else "")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("dump"); ap.add_argument("start", nargs="?"); ap.add_argument("end", nargs="?", help="end time, or +SECONDS after start")
    ap.add_argument("--name", help="list every run of the actions matching this regex")
    ap.add_argument("--no-axes", action="store_true", help="skip the motion_control_chip axis numbers (faster)")
    args = ap.parse_args()
    d = Dump(args.dump)
    if d.collected:
        DEFAULT_YEAR[0] = d.collected.year
    if args.start:
        a = d.parse_when(args.start)
        b = parse_end(d, a, args.end) if args.end else dt.datetime(2100, 1, 1)
    else:
        a, b = dt.datetime(2000, 1, 1), dt.datetime(2100, 1, 1)
    acts = read_actions(d, a, b)
    if not acts:
        print("No actions in nav_default for this window (times without a date use the collection date %s)." % (
            d.collected.date() if d.collected else "?"))
        return
    samples = 0 if args.no_axes else add_axis_stats(d, acts, b)
    by = collections.defaultdict(list)
    for x in acts:
        by[x.name].append(x)
    for name, runs in by.items():
        if name in CHASSIS:
            continue
        ok = [r for r in runs if r.result == "ok"]
        sensor = {ax for ax in {ax for r in runs for ax in r.stops} if ok and sum(1 for r in ok if r.stops.get(ax)) >= 0.5 * len(ok)}
        for r in runs:
            r.sensor_axes = sensor
        for ax in sensor:
            robust_flags(runs, lambda r, ax=ax: r.margin(ax), "%s margin" % ax, unit_mm=True)
            have = sum(1 for r in runs if r.stops.get(ax))
            if have >= 0.8 * len(runs) and len(runs) >= 5:
                for r in runs:
                    if not r.stops.get(ax) and ax in r.targets:
                        r.flags.append("no %s axis_stop (sensor stop) - %d of %d runs have one" % (ax, have, len(runs)))
    first = min((x.start or x.end) for x in acts)
    last = max((x.end or x.start) for x in acts)
    print("# actions %s .. %s robot-local (UTC%+g h): %d runs of %d kinds; axis numbers from %s" % (
        fmt_t(first), fmt_t(last), d.offset_h, len(acts), len(by), "%d status_update samples" % samples if samples else "no motion_control_chip samples"))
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
    print("  %-26s %5s %6s %7s  %-22s %s" % ("action", "runs", "failed", "other", "duration median (min..max)", "typical numbers (successful runs)"))
    for name, runs in sorted(by.items(), key=lambda kv: -len(kv[1])):
        ok = [r for r in runs if r.result == "ok"]
        durs = [r.dur for r in ok if r.dur is not None]
        nums = []
        for ax in sorted(runs[0].sensor_axes):
            ms = [r.margin(ax) for r in ok if r.margin(ax) is not None]
            if ms:
                nums.append("%s margin %.0f mm (%.0f..%.0f)" % (ax, statistics.median(ms) * 1000, min(ms) * 1000, max(ms) * 1000))
            stops = sum(1 for r in ok if r.stops.get(ax))
            if stops:
                nums.append("%s axis_stop in %d/%d" % (ax, stops, len(ok)))
        print("  %-26s %5d %6d %7d  %-22s %s" % (
            name, len(runs), sum(r.result == "FAILED" for r in runs), sum(r.result not in ("ok", "FAILED") for r in runs),
            "%.1f s (%.1f..%.1f)" % (statistics.median(durs), min(durs), max(durs)) if durs else "-", "; ".join(nums)))
    odd = [r for r in acts if r.result not in ("ok",) or r.flags]
    if odd:
        print("## failed, unfinished or unusual runs (--name <action> lists all runs with details)")
        for r in odd:
            print(row(r) + ("  <-- " + "; ".join(r.flags) if r.flags else ""))
            det = detail(r)
            if det:
                print("      " + det)


if __name__ == "__main__":
    main()
