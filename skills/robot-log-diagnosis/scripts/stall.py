#!/usr/bin/env python3
"""Silent stalls: the robot stands still while a navigation action is still running, with no
error code, until someone takes it offline or switches it off. RCS and VOS see a robot that is
working at speed 0 with no fault, so nothing else in the dump flags it.

    python -I stall.py <dump> [start end] [--min 60]

How a stall is found (nav_default): an action keeps reporting `action_id:<id>,action_status:1`
(running) while the planner pose (`[nav_planner.cc] pose:(x,y) ... ctl_state:N,mcu_state:N`, in mm)
moves less than 30 mm, for at least --min seconds. Between stops no action is running, so normal
waits for the next task do not count. In three M100 dumps (2026-11-27/28, 3,000-5,600 running
reports each) only the two real stalls passed 60 s. A wait during which a fault code was active, or
masked by nav_default ("ignore all errors ,CODE"), is not silent: it is only counted (seen: an operator's
TrayHome after a bumper stop, waiting on drives without power). Nor is an arm or lift action that ends ok a
stall: the robot always stands while it works (seen: C56 homings of 104 and 80 s).
Do not use planner_control `cs: 1 ... ms: 0` with `mcs.cmd_cmpl_pct` < 1 on its own: every normal
stop ends at ~98-99 % and rests in that state, for minutes when there is no next task.

For each stall the script adds what explains it:
- planner_control: moves the planner accepted (`[ChassisController] MoveL/MoveR ... id: N`) but
  never started (the MCU path id `mcs.id` never reached N), the last controller state (cs, ms,
  mcs.id, cmd_cmpl_pct), and the pause / start lines (PauseAsync, Pause(Sync), Start) around the
  moment it stopped: a pause that arrived as a move was ending is the known trigger;
- nav_default: `path id: N, motion:move has not complete yet` repeats (the navigation layer waiting
  for a move the MCU will never finish), and the obstacle-avoid status while it stood (non-zero =
  an obstacle wait, not a silent stall);
- how it ended: the action's next status (finished / failed), `Action <id> cancelled` after
  CancelAction (optionally preceded by `PowerSwitch InActive`), or the last running report
  (power-off, log end).

Times are robot-local log time; [start end] limits the search ("HH:MM[:SS]" on the collection
date, or "YYYY-MM-DD HH:MM:SS"; end may be "+SECONDS").
"""

import os
import sys

sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
sys.path.insert(
    0, os.path.dirname(os.path.abspath(__file__))
)  # python -I leaves this folder off sys.path

import argparse
import collections
import datetime as dt
import re

from agvcommon import DEFAULT_YEAR, Dump, fmt_dt, fmt_t, iter_window

ACT = re.compile(r"action_id:([^,\s]+),action_status:(-?\d+)")
CANCELLED = re.compile(r"Action (\S+) cancelled")
NAMED = re.compile(r"update bt action:(\S+) name:(\w+) status:(\d+)")
MASKED = re.compile(r"ignore all errors ,(\w+)")
ERRSET = re.compile(r"errors code changed new errors:\[(.*?)\]")
PWR_OFF = re.compile(r"PowerSwitch InActive")
NAV_POSE = re.compile(
    r"pose:\((-?\d+),(-?\d+)\) heading:(-?\d+), id:(\d+),ctl_state:(-?\d+),mcu_state:(-?\d+)"
)
OBST = re.compile(r"obstacle avoid status:(-?\d+)")
NOT_DONE = re.compile(r"path id: ?(\d+), motion:(\w+) has not complete yet")
CTRL = re.compile(
    r"x: (-?[\d.]+), y: (-?[\d.]+), h: (-?[\d.]+), v: (-?[\d.]+), omega: (-?[\d.]+), cs: (-?\d+), "
    r"mcs\.mt: (-?\d+), mcs\.id: (-?\d+), mcs\.cmd_cmpl_pct: ([\d.]+), ms: (-?\d+)"
)
MOVE = re.compile(
    r"\[ChassisController\] (Move[LR]): start: \[([^\]]*)\], target: \[([^\]]*)\].*?id: (\d+)"
)
PAUSE_START = ("PauseAsync", "Pause(Sync)", "[ChassisController] Start")

STILL_MM = 30
EVER = (dt.datetime(2000, 1, 1), dt.datetime(2100, 1, 1))


def _covered(spans, a, b):
    """Seconds of [a, b] that the (start, end) spans cover."""
    total, upto = 0.0, a
    for s, e in sorted(spans):
        s, e = max(s, upto), min(e, b)
        if e > s:
            total += (e - s).total_seconds()
            upto = e
    return total


def find_stalls(d, start=None, end=None, min_s=60.0, coded=None):
    """Stalls in nav_default, as dicts (see module docstring), oldest first. Waits with a fault code
    active or masked for at least half of the time are left out, and added to the list `coded`.
    """
    a, b = start or EVER[0], end or EVER[1]
    names, finished = {}, set()  # finished: actions that ended ok
    code_spans = []  # [code, from, to]
    active, active_since = set(), None
    last_t = None
    still_pose = still_since = None
    nav_state = None
    running = {}  # action -> {"since", "best": (seconds, from, to), "pose", "nav"}
    done = []
    last_pwr_off = None
    for t, line in iter_window(d.nav("nav_default"), a, b):
        last_t = t
        if PWR_OFF.search(line):
            last_pwr_off = t
            continue
        if "ignore all errors ," in line:
            m = MASKED.search(line)
            if m:
                s = code_spans[-1] if code_spans else None
                if s and s[0] == m.group(1) and (t - s[2]).total_seconds() <= 2:
                    s[2] = t
                else:
                    code_spans.append([m.group(1), t, t])
            continue
        if "errors code changed new errors:" in line:
            m = ERRSET.search(line)
            if m:
                code_spans += [[c, active_since, t] for c in active]
                active, active_since = set(re.findall(r'"(\w+)"', m.group(1))), t
            continue
        if "update bt action:" in line:
            m = NAMED.search(line)
            if m:
                names[m.group(1)] = m.group(2)
                if m.group(3) == "2":
                    finished.add(m.group(1))
            continue
        m = CANCELLED.search(line)
        if m:
            r = running.pop(m.group(1), None)
            if r and r["best"][0] >= min_s:
                if last_pwr_off and 0 <= (t - last_pwr_off).total_seconds() <= 5.0:
                    why = (
                        "PowerSwitch InActive at %s, then cancelled (CancelAction) at %s"
                        % (fmt_t(last_pwr_off), fmt_t(t))
                    )
                else:
                    why = "cancelled (CancelAction) at %s" % fmt_t(t)
                r["end"] = (t, why)
                done.append(r)
            continue
        m = NAV_POSE.search(line)
        if m:
            p = (int(m.group(1)), int(m.group(2)))
            if (
                still_pose is None
                or abs(p[0] - still_pose[0]) + abs(p[1] - still_pose[1]) > STILL_MM
            ):
                still_pose, still_since = p, t
            nav_state = {
                "pose": p,
                "planner_id": m.group(4),
                "ctl_state": m.group(5),
                "mcu_state": m.group(6),
            }
            continue
        m = ACT.search(line)
        if not m:
            continue
        act, status = m.group(1), m.group(2)
        if status != "1":
            r = running.pop(act, None)
            if r and r["best"][0] >= min_s:
                r["end"] = (t, "action status %s at %s" % (status, fmt_t(t)))
                done.append(r)
            continue
        r = running.setdefault(
            act, {"action": act, "since": t, "best": (0.0, None, None)}
        )
        r["last"] = t
        if still_since is not None:
            frm = max(still_since, r["since"])
            secs = (t - frm).total_seconds()
            if secs >= r["best"][0]:
                r["best"] = (secs, frm, t)
                r["nav"] = dict(nav_state or {})
    for r in running.values():
        if r["best"][0] >= min_s:
            r["end"] = (
                r["last"],
                "no status after its last running report at %s (power-off or log end)"
                % fmt_t(r["last"]),
            )
            done.append(r)
    code_spans += [[c, active_since, last_t] for c in active]
    stalls = []
    for r in sorted(done, key=lambda r: r["best"][1]):
        secs, frm, to = r["best"]
        hits = [x for x in code_spans if x[1] < to and x[2] > frm]
        name = names.get(r["action"])
        if name and not name.startswith("Chassis") and r["action"] in finished:
            continue
        s = {
            "action": "%s (id %s)" % (name, r["action"]) if name else r["action"],
            "running_since": r["since"],
            "from": frm,
            "to": to,
            "seconds": secs,
            "ended": r["end"][1],
            "nav": r.get("nav", {}),
            "codes": sorted({x[0] for x in hits}),
        }
        if _covered([(x[1], x[2]) for x in hits], frm, to) >= secs / 2:
            if coded is not None:
                coded.append(s)
            continue
        s.update(_nav_details(d, frm, to))
        s.update(_planner_details(d, frm, to))
        stalls.append(s)
    return stalls


def _nav_details(d, frm, to):
    not_done = collections.Counter()
    obstacle = collections.Counter()
    for t, line in iter_window(d.nav("nav_default"), frm, to):
        m = NOT_DONE.search(line)
        if m:
            not_done["path %s %s" % (m.group(1), m.group(2))] += 1
            continue
        m = OBST.search(line)
        if m:
            obstacle[m.group(1)] += 1
    return {"not_complete": dict(not_done), "obstacle_status": dict(obstacle)}


def _planner_details(d, frm, to):
    files = d.nav("planner_control")
    out = {
        "moves_not_started": [],
        "controller": None,
        "pause_start": [],
        "planner_log": bool(files),
    }
    if not files:
        return out
    accepted = {}
    mcs_id = None
    for t, line in iter_window(files, frm - dt.timedelta(seconds=10), to, carry=True):
        m = MOVE.search(line)
        if m:
            accepted[int(m.group(4))] = (t, m.group(1), m.group(3))
            continue
        if (
            any(k in line for k in PAUSE_START)
            and t <= frm + dt.timedelta(seconds=5)
            and len(out["pause_start"]) < 10
        ):
            msg = line.split("] ", 3)[-1].strip()
            out["pause_start"].append("%s %s" % (fmt_t(t), msg[:150]))
            continue
        m = CTRL.search(line)
        if m:
            mcs_id = int(m.group(8))
            out["controller"] = (
                "cs=%s ms=%s v=%s mcs.id=%s cmd_cmpl_pct=%s at (%s, %s)"
                % (
                    m.group(6),
                    m.group(10),
                    m.group(4),
                    m.group(8),
                    m.group(9),
                    m.group(1),
                    m.group(2),
                )
            )
            for cid in [c for c in accepted if mcs_id >= c]:
                del accepted[cid]
    out["moves_not_started"] = [
        "%s id %d -> [%s] (accepted %s)" % (k, cid, tgt, fmt_t(t))
        for cid, (t, k, tgt) in sorted(accepted.items())
    ]
    return out


def print_stalls(stalls, w=print, indent=""):
    for i, s in enumerate(stalls, 1):
        w(
            "%sSilent stall %d: %s -> %s, standing %.0f s while action %s ran (no error code)"
            % (indent, i, fmt_dt(s["from"]), fmt_t(s["to"]), s["seconds"], s["action"])
        )
        nav = s["nav"]
        if nav:
            w(
                "%s  pose (%.3f, %.3f); nav planner path id %s, ctl_state %s, mcu_state %s"
                % (
                    indent,
                    nav["pose"][0] / 1000,
                    nav["pose"][1] / 1000,
                    nav["planner_id"],
                    nav["ctl_state"],
                    nav["mcu_state"],
                )
            )
        w(
            "%s  action running since %s; ended: %s"
            % (indent, fmt_t(s["running_since"]), s["ended"])
        )
        obs = s["obstacle_status"]
        busy = {k: v for k, v in obs.items() if k != "0"}
        w(
            "%s  obstacle avoid status while standing: %s%s"
            % (
                indent,
                ", ".join("%s x%d" % kv for kv in sorted(obs.items())) or "not logged",
                (
                    "  <- an obstacle wait, not a silent stall"
                    if busy and sum(busy.values()) >= sum(obs.values()) / 2
                    else ""
                ),
            )
        )
        if s["not_complete"]:
            w(
                "%s  nav_default 'has not complete yet': %s"
                % (indent, ", ".join("%s x%d" % kv for kv in s["not_complete"].items()))
            )
        if not s["planner_log"]:
            w("%s  planner_control: no log in this dump" % indent)
            continue
        if s["controller"]:
            w(
                "%s  planner_control last controller state: %s"
                % (indent, s["controller"])
            )
        if s["moves_not_started"]:
            w(
                "%s  moves accepted but never started: %s"
                % (indent, "; ".join(s["moves_not_started"]))
            )
        if s["pause_start"]:
            w("%s  pause / start just before and after it stopped:" % indent)
            for x in s["pause_start"]:
                w("%s    %s" % (indent, x))
        w("")


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("dump")
    ap.add_argument("start", nargs="?")
    ap.add_argument("end", nargs="?")
    ap.add_argument(
        "--min",
        type=float,
        default=60.0,
        help="seconds standing while an action runs (default 60)",
    )
    args = ap.parse_args()
    d = Dump(args.dump)
    if d.collected:
        DEFAULT_YEAR[0] = d.collected.year
    start = d.parse_when(args.start) if args.start else None
    end = d.parse_end(start, args.end) if args.start and args.end else None
    if not d.nav("nav_default"):
        sys.exit("no nav_default logs in this dump")
    coded = []
    stalls = find_stalls(d, start, end, args.min, coded)
    if stalls:
        print_stalls(stalls)
    else:
        print(
            "No silent stalls: no action stayed running while the robot stood still for %.0f s or more."
            % args.min
        )
    if coded:
        print(
            "Not silent, a fault code was active or masked meanwhile: "
            + "; ".join(
                "%s %s %.0f s, %s"
                % (fmt_dt(s["from"]), s["action"], s["seconds"], ", ".join(s["codes"]))
                for s in coded
            )
        )


if __name__ == "__main__":
    main()
