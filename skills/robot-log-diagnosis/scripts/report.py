#!/usr/bin/env python3
"""Triage report for a Quicktron log dump (markdown): robot and versions, data coverage,
fault inventory with vendor descriptions and solutions, the state at the end of the logs (codes
still active, signals, IO bits, power cycles, online), an automated deep-dive per err-level
episode (and warn-level ones lasting a minute or more), QR/camera health, map integrity and
per-module error patterns.

    python -I report.py <dump> [--out report.md] [--no-errors] [--max-episodes 6] [--at HH:MM:SS] [--full]

<dump> may be the outer folder (<ip>_<yymmddhhmmss>, holds params-v9.json) or the inner one
(holds nav_client/, nav_process/ ...). Takes ~20-60 s; --no-errors skips the slowest part.
Deep-dives cover the latest err-level episodes (nearest the collection), warn-level ones of 60 s or
more, and every code still active at the end (from nav_default's own list when the robot was offline);
codes that start within 2 s of each other share one. Each starts with the nav action running at the
fault and, when it failed, its last failing behaviour-tree step, then shows what fits the kind of fault:
sensors and axes for an arm or load fault, the drives and wheel currents for a motor fault, the
docking for a charging fault, the PLC and button signals for a remote stop, floor camera and position
fixes for the rest (--full prints those for every fault). --at picks the episodes around given times
instead, of any level.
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
import glob
import math
import re
import statistics

from agvcommon import (
    DAMAGED,
    FUTURE,
    DEFAULT_YEAR,
    PM2_LOGS,
    Dump,
    code_info,
    first_last_ts,
    fmt_dt,
    fmt_t,
    head_lines,
    iter_window,
    name_ts,
    noise_tag,
    norm_msg,
    open_text,
    parse_ts,
    runs,
    tail_lines,
)
from actions import RESULT, RX_UPD, charge_line, charge_note, read_actions
from axis import chip_samples, errtext
from bt import CONTROL, executions, run_line, runs_of
from bt import transitions as bt_transitions
from errors import section_errors
from images import image_index, side_images, side_lines
from mcu import mcu_window
from online import (
    hour_files,
    online_transitions,
    parse_utils,
    robot_side_cause,
    vos_clock_line,
)
from params import load_params
from qr import (
    camera_window,
    map_info,
    node_at,
    section_map,
    section_qr_health,
    suggest_code,
    vision_history,
)
from signals import can_rows, change_lines, changes_of
from signals import collect as collect_signals
from stall import find_stalls, print_stalls
from timeline import fusion_window, nav_info_rows, print_nav_rows

EVER = (dt.datetime(2000, 1, 1), dt.datetime(2100, 1, 1))

# --------------------------------------------------------------------------- fault sources


def heartbeat_codes(d):
    """(ts, code) for every heartbeat line that carries a non-empty error code."""
    rx = re.compile(r"'code': '([A-Z]{2,5}\d{3,8})'")
    out = []
    for f in d.files("nav_client/system_pd_heartbeat/*.log"):
        with open_text(f) as fh:
            for line in fh:
                if (
                    "'errorCodes'" not in line
                    or "'code': ''" in line
                    and line.count("'code'") == 1
                ):
                    continue
                codes = rx.findall(line)
                if codes:
                    t = parse_ts(line)
                    for c in sorted(
                        set(codes)
                    ):  # sorted: set order changes between runs
                        out.append((t, c))
    return out


def hmi_codes(d):
    out = []
    rx = re.compile(r'"(\d{10})":\["([^"]+)"')
    for f in d.files("nav_process/nav_hmi_gz/*.gz", "nav_process/nav_hmi.log"):
        with open_text(f) as fh:
            for line in fh:
                i = line.find('"FaultCode":{')
                if i < 0 or line[i + 13] == "}":
                    continue
                t = parse_ts(line)
                for _, code in rx.findall(line[i:]):
                    for c in code.split(","):
                        out.append((t, c.strip()))
    return out


def episodes(pairs, gap_s=10):
    by = collections.defaultdict(list)
    for t, c in pairs:
        if t:
            by[c].append(t)
    eps = []
    for c, ts in by.items():
        ts.sort()
        s = p = ts[0]
        n = 1
        for t in ts[1:]:
            if (t - p).total_seconds() > gap_s:
                eps.append({"code": c, "start": s, "end": p, "n": n})
                s, n = t, 0
            p = t
            n += 1
        eps.append({"code": c, "start": s, "end": p, "n": n})
    eps.sort(key=lambda e: e["start"])
    return eps


RX_ADD_ERR = re.compile(r"add error:([A-Z]+\d+) to cache")
RX_ERRSET = re.compile(r"errors code changed new errors:\[(.*?)\]")
RX_SIG_EDGE = re.compile(r"\] name : (\S+) (Active|InActive)\b")
RX_FILTERED = re.compile(r"\[ReportErrorMsg\] filter (.*?), code=(\w+)")
RX_MASKED = re.compile(r"\[ReportErrorMsg\] ignore all errors ,(\w+)")
# what a set flag means for whoever looks at the robot next
FLAGS = {
    "RESET_FLAG": "a RESET with no START after it; the next RESET is refused",
    "PAUSE_FLAG": "paused; ResetError is refused",
    "REMOTE_EMC_STOP_ACTIVE": "the robot takes the remote stop as still on, and keeps motion faults out of its reports",
}
RX_FLAG = re.compile(
    r"(?:key:(%s) (?:changed from \w+ to|set to)|\[ReportErrorMsg\] (REMOTE_EMC_STOP_ACTIVE)=) ?(true|false)"
    % "|".join(FLAGS)
)
_ND = {}


def scan_nav_default(d):
    """One pass over nav_default (days of logs), cached. Unlike the RCS heartbeat, nav_default keeps
    logging while the robot is offline, so it shows what happened after the operator took it offline.
    added:   [(t, code)]       'add error:CODE to cache'
    errsets: [(t, {codes})]    'errors code changed new errors:[...]' = the robot's own list of active codes
    edges:   [(t, name, Active/InActive)]   signal edges ('name : EdgeTouched Active')
    power_off: [t]  'roboot [Restart]' (power switch off / shutdown);  starts: [t]  nav_process start
    start_gaps: [(start, last line before it)]  starts after a silence of >= 2 s
    resets:  [t]    'begin process action:ResetError'
    filtered: {code: [count, first, last, why]}  '[ReportErrorMsg] filter ..., code=X': codes nav kept out
             of its reports (never in the heartbeat or VOS), e.g. in remote e-stop mode
    hidden:  [[code, first, last, count, why]]  the same, and codes masked by 'ignore all errors', as
             episodes (gaps up to 10 s)
    flags:   {name: (true / false, since)}  the FLAGS above, as last set; a restart clears them
    last:    time of the last line"""
    if d.inner in _ND:
        return _ND[d.inner]
    r = {
        "added": [],
        "errsets": [],
        "edges": [],
        "power_off": [],
        "starts": [],
        "resets": [],
        "start_gaps": [],
        "filtered": {},
        "hidden": [],
        "flags": {},
        "last": None,
    }
    open_hidden = {}
    prev_t = None
    for t, line in iter_window(
        d.nav("nav_default"), dt.datetime(2000, 1, 1), dt.datetime(2100, 1, 1)
    ):
        before, prev_t = prev_t, t
        r["last"] = t if r["last"] is None or t > r["last"] else r["last"]
        if "add error:" in line:
            m = RX_ADD_ERR.search(line)
            if m:
                r["added"].append((t, m.group(1)))
        elif "errors code changed new errors:" in line:
            m = RX_ERRSET.search(line)
            if m:
                r["errsets"].append((t, set(re.findall(r'"(\w+)"', m.group(1)))))
        elif "] name : " in line:
            m = RX_SIG_EDGE.search(line)
            if m:
                r["edges"].append((t, m.group(1), m.group(2)))
        elif "roboot [" in line:
            r["power_off"].append(t)
        elif "init spdlog logger success" in line:
            r["starts"].append(t)
            r["flags"] = {}
            if before is not None and (t - before).total_seconds() >= 2:
                r["start_gaps"].append((t, before))
        elif "begin process action:ResetError" in line:
            r["resets"].append(t)
        elif "[ReportErrorMsg] " in line or "_FLAG " in line or "REMOTE_EMC" in line:
            m = RX_FLAG.search(line)
            if m:
                name, on = m.group(1) or m.group(2), m.group(3) == "true"
                if r["flags"].get(name, (None,))[0] != on:
                    r["flags"][name] = (on, t)
                continue
            m, masked = RX_FILTERED.search(line), RX_MASKED.search(line)
            if not m and not masked:
                continue
            code, why = (m.group(2), m.group(1)) if m else (masked.group(1), "masked")
            if m:
                f = r["filtered"].setdefault(code, [0, t, t, why])
                f[0] += 1
                f[2] = t
            h = open_hidden.get(code)
            if h is None or (t - h[2]).total_seconds() > 10:
                h = open_hidden[code] = [code, t, t, 0, why]
                r["hidden"].append(h)
            h[2] = t
            h[3] += 1
    _ND[d.inner] = r
    return r


def hidden_code(d, t0):
    """[code, first, last, count, why] of a fault that nav_default kept out of its reports at t0, when only
    nav_client's own QSH code got through; an MCU code before a nav one. None if there is none.
    """
    s = dt.timedelta(seconds=2)
    hits = [h for h in scan_nav_default(d)["hidden"] if h[1] - s <= t0 <= h[2] + s]
    return max(hits, key=lambda h: h[0].startswith("MOC"), default=None)


def other_faults(d):
    """MCU PushError, nav_default 'add error', pm2 report_fault records (one line per fault, which pm2
    reports again every minute)."""
    res = []
    for f in d.files("mcu_logger/default.log"):
        last = None
        with open_text(f) as fh:
            for line in fh:
                t = parse_ts(line)
                if t:
                    last = t
                if "PushError" in line:
                    # the first one is the new error; serial garbage can eat the word before it
                    m = re.search(r"err:0x([0-9a-fA-F]{4})\b", line)
                    if m:
                        h = m.group(1).upper()
                        res.append(
                            (last, "MCU PushError 0x%s (-> MOC%s?)" % (h, h.zfill(6)))
                        )
    for t, code in scan_nav_default(d)["added"]:
        res.append((t, "nav_default add error " + code))
    pm2 = {}  # (codes, start) -> [first time, start, reports, last duration, position]
    for f in d.files(*PM2_LOGS):
        with open_text(f) as fh:
            for line in fh:
                if "report_fault" not in line or '"report_fault_details"' not in line:
                    continue
                codes = ",".join(sorted(set(re.findall(r'"code":"([A-Z]+\d+)"', line))))
                if not codes:
                    continue
                m1 = re.search(r'"start_time":(\d+)', line)
                m2 = re.search(r'"duration":([\d.]+)', line)
                mx = re.search(r'"agv_x":(-?\d+),"agv_y":(-?\d+)', line)
                st = fmt_t(d.unix_to_local(int(m1.group(1)))) if m1 else "?"
                x = pm2.setdefault((codes, st), [parse_ts(line), st, 0, "?", "?"])
                x[2] += 1
                x[3] = m2.group(1) if m2 else x[3]
                if mx:
                    x[4] = "%.3f,%.3f" % tuple(int(v) / 1000 for v in mx.groups())
    for (codes, _), (t, st, n, dur, at) in pm2.items():
        res.append(
            (
                t,
                "pm2 report_fault %s start=%s dur=%ss at=(%s)%s"
                % (codes, st, dur, at, ", %d reports" % n if n > 1 else ""),
            )
        )
    res.sort(key=lambda r: r[0] or dt.datetime.min)
    return res


# --------------------------------------------------------------------------- sections

LOCALIZATION_HINT = re.compile(
    r"position|location|locat|confidence|barcode|QR|lost", re.I
)


def section_header(d, w):
    w("# AGV log diagnosis: %s" % d.ip)
    w("")
    w("- Dump: `%s`" % d.inner)
    w(
        "- Collected (folder name): %s   |   log time offset: UTC%+g h"
        % (fmt_dt(d.collected), d.offset_h)
    )
    if d.requested and d.requested != d.collected:
        w(
            "- Asked for (outer folder): %s (requester clock, not robot clock)"
            % fmt_dt(d.requested)
        )
    for name in ("uptime.log", "uname.log"):
        f = os.path.join(d.outer, name)
        if os.path.isfile(f):
            w(
                "- %s: `%s`"
                % (
                    name,
                    open(f, encoding="utf-8", errors="replace").read().strip()[:160],
                )
            )
    f = os.path.join(d.outer, "last_reboot.log")
    if os.path.isfile(f):
        lines = [
            l.strip()
            for l in open(f, encoding="utf-8", errors="replace")
            if l.startswith("reboot")
        ]
        w(
            "- Reboots in wtmp: %d (latest: %s)"
            % (len(lines), lines[0][40:].strip() if lines else "-")
        )
    for line in (
        reversed(tail_lines(d.p("nav_process", "nav_hmi.log"), 3))
        if os.path.isfile(d.p("nav_process", "nav_hmi.log"))
        else []
    ):
        m = re.search(r'"CarNumber":"([^"]+)"', line)
        if m:
            w("- CarNumber: %s" % m.group(1))
            break
    hb = d.files("nav_client/system_pd_heartbeat/*.log")
    if hb:
        for line in reversed(tail_lines(hb[-1], 5)):
            m = re.search(r"'robotCode': '([^']+)'.*?'mapCode': '([^']+)'", line)
            if m:
                w("- robotCode: %s   mapCode: %s" % m.groups())
                break
    f = os.path.join(d.outer, "versions-v9.csv")
    if os.path.isfile(f):
        rows = [
            l.strip().split(",") for l in open(f, encoding="utf-8", errors="replace")
        ][1:]
        keep = [
            r
            for r in rows
            if r
            and r[0]
            in (
                "nav_client",
                "nav_process",
                "camera_server_ipu",
                "fusion_server",
                "lower_computer",
                "FlashHoldMC",
            )
        ]
        if keep:
            w("- Versions: " + "; ".join("%s=%s" % (r[0], r[1]) for r in keep))
        chip = chip_version(d)
        now = next((r[1] for r in keep if r[0] == "FlashHoldMC"), None)
        if chip and now and chip.split(".")[0] != now.split(".")[0]:
            w(
                "- **The robot was updated after these logs**: the MCU logged FlashHoldMC %s; the versions above are "
                "those at the collection." % chip
            )
    clock = vos_clock_line(d)
    if clock:
        w("- %s." % clock)
    w("")


def chip_version(d):
    """The FlashHoldMC version the MCU itself reported at the start of the logs."""
    for f in d.nav("motion_control_chip")[:3]:
        for line in head_lines(f, 100):
            m = re.search(
                r'"version":"FlashHoldMC[^"]*?\.(\d+(?:_\d+){3}[\d.]*)"', line
            )
            if m:
                return m.group(1)
    return None


COVERAGE = [
    (
        "nav_client/system_pd_heartbeat",
        ["nav_client/system_pd_heartbeat/*.log"],
        "RCS heartbeat: pose, errorCodes, battery (0.1-0.2 s)",
    ),
    (
        "nav_client/nav_info",
        ["nav_client/nav_info/*.log"],
        "full robot context snapshots: QR, confidence, speed, errors (~0.1 s)",
    ),
    ("nav_client/agv_location", ["nav_client/agv_location/*.log"], "pose only (0.1 s)"),
    (
        "nav_client/pm2_agent",
        PM2_LOGS,
        "ops agent: report_fault records, remote control",
    ),
    (
        "nav_process/nav_hmi",
        ["nav_process/nav_hmi_gz/*.gz", "nav_process/nav_hmi.log"],
        "HMI JSON incl. FaultCode, obstacle flags",
    ),
    (
        "nav_process/nav_default",
        ["nav_process/nav_default_gz/*.gz", "nav_process/nav_default.log"],
        "navigation core",
    ),
    (
        "nav_process/planner_control",
        ["nav_process/planner_control_gz/*.gz", "nav_process/planner_control.log"],
        "trajectory / manual control",
    ),
    (
        "nav_process/obstacle",
        ["nav_process/obstacle_gz/*.gz", "nav_process/obstacle.log"],
        "obstacle sensors pipeline",
    ),
    (
        "nav_process/oa_detect_result",
        ["nav_process/oa_detect_result_gz/*.gz", "nav_process/oa_detect_result.log"],
        "obstacle-avoidance status",
    ),
    (
        "nav_process/vision_record",
        ["nav_process/vision_record_gz/*.gz", "nav_process/vision_record.log"],
        "QR reads history (~1 Hz, days)",
    ),
    (
        "nav_process/nav_qcan",
        ["nav_process/nav_qcan_gz/*.gz", "nav_process/nav_qcan.log"],
        "CAN panel I/O",
    ),
    (
        "nav_process/motion_control_chip",
        [
            "nav_process/motion_control_chip_gz/*.gz",
            "nav_process/motion_control_chip.log",
        ],
        "axes and wheels at 20 Hz: position, rpm, current, errors, IO bits",
    ),
    (
        "fusion_server",
        [
            "fusion_server/fusion_server_gz/*.gz",
            "fusion_server/previous.log",
            "fusion_server/latest.log",
            "fusion_server/default.log",
            "fusion_server/error.log",
        ],
        "EKF localization: barcode adds, conf, dis_barcode",
    ),
    (
        "camera_server_ipu",
        ["camera_server_ipu/info_gz/*.gz", "camera_server_ipu/info.log"],
        "QR camera decode events, 'barcode broken'",
    ),
    (
        "mcu_logger",
        ["mcu_logger/default.log"],
        "motion controller: errors, odometry vs gyro, QR fusion",
    ),
    ("lidar_driver/h100", ["lidar_driver/h100.log"], "lidar fps stats"),
]


def section_coverage(d, w):
    w("## Data coverage")
    w("")
    w("| log | first | last | files | MB | content |")
    w("|---|---|---|---|---|---|")
    begins = {}
    for name, globs, what in COVERAGE:
        fs = d.files(*globs)
        if not fs:
            w("| %s | - | - | 0 | 0 | **missing/empty** (%s) |" % (name, what))
            continue
        a, b = first_last_ts(fs)
        begins[name] = a
        mb = sum(os.path.getsize(f) for f in fs) / 1e6
        w(
            "| %s | %s | %s | %d | %.1f | %s |"
            % (name, fmt_dt(a), fmt_dt(b), len(fs), mb, what)
        )
    imgs = image_index(d)
    if imgs:
        w(
            "| camera images | %s | %s | %d | - | down/up camera frames (file name = pose + barcode) |"
            % (fmt_dt(imgs[0]["t"]), fmt_dt(imgs[-1]["t"]), len(imgs))
        )
    else:
        w("| camera images | - | - | 0 | - | none collected |")
    empty = []
    large = []
    for sub in sorted(os.listdir(d.inner)):
        p = d.p(sub)
        if os.path.isdir(p):
            total = 0
            for dp, _, fn in os.walk(p):
                for f in fn:
                    fp = os.path.join(dp, f)
                    sz = os.path.getsize(fp)
                    total += sz
                    if not f.endswith(".gz") and sz >= 200_000_000:
                        large.append(
                            (os.path.relpath(fp, d.inner).replace("\\", "/"), sz / 1e6)
                        )
            if total == 0:
                empty.append(sub)
    first = begins.get("nav_process/nav_default")
    if first and d.requested and d.requested < first - requested_slack(d):
        w("")
        w(
            "**These logs do not reach back to the time they were asked for**: nav_default begins %s, %s after %s. "
            "The robot had dropped the older logs before the download; what follows is about later events."
            % (
                fmt_dt(first),
                dur_text((first - d.requested).total_seconds()),
                fmt_dt(d.requested),
            )
        )
    side = side_images(d)
    if side:
        w("")
        w(
            "Side-camera photos of the slots (`images.py` lists a window): %d, %s .. %s."
            % (len(side), fmt_dt(side[0]["t"]), fmt_dt(side[-1]["t"]))
        )
    scans = sorted(glob.glob(d.p("obstacle_driver_png", "png_zip", "*.zip")))
    if scans:
        w("")
        w(
            "Lidar scans the robot saved at an obstacle stop (`obstacle_driver_png/png_zip`; 200 pictures, 2 cm per "
            "pixel, and laser_scans.bag in each): "
            + ", ".join(os.path.basename(f) for f in scans)
        )
    if empty:
        w("")
        w("Empty modules in this dump: " + ", ".join(empty))
    if large:
        w("")
        w(
            "Large unrotated log files (> 200 MB): "
            + ", ".join(
                "`%s` (%.0f MB)" % x for x in sorted(large, key=lambda x: -x[1])
            )
        )
    w("")


def requested_slack(d):
    """How far the outer folder's time can be off the robot's clock: not at all when the robot logged the
    download request with that very time, else a few hours (it is the requester's clock).
    """
    asked = d.requested.strftime("%Y-%m-%d %H:%M:%S")
    for f in d.files(*PM2_LOGS):
        with open_text(f) as fh:
            if any("base_datetime" in line and asked in line for line in fh):
                return dt.timedelta(0)
    return dt.timedelta(hours=3)


def damaged_note(d):
    """Lines for the .gz files found damaged while the report read them (see agvcommon.DAMAGED), and
    for the files left out because their names date them after the collection (agvcommon.FUTURE).
    """
    out = []
    if DAMAGED:
        out += [
            "Damaged .gz files (truncated or corrupt; read up to the damage, the rest of the file is lost):",
            "",
        ]
        out += [
            "- `%s` (%s)" % (os.path.relpath(p, d.inner), e)
            for p, e in sorted(DAMAGED.items())
        ]
        out.append("")
    if FUTURE:
        ts = sorted(FUTURE.values())
        folders = sorted(
            {
                os.path.dirname(os.path.relpath(p, d.inner)).replace("\\", "/")
                for p in FUTURE
            }
        )
        out += [
            "Left out: %d log files whose names date them %s .. %s, after the collection: left over from a "
            "robot clock jump (in %s)."
            % (len(FUTURE), ts[0].date(), ts[-1].date(), ", ".join(folders)),
            "",
        ]
    return out


_NAN = {}


def planner_nan(d):
    """(first, last, lines) with NaN in planner_control, or None. Seen on an M100: one NaN while a pause
    met the last centimetres of a move, and from then on every straight move went to the MCU with the
    lookahead point (0, 0) until nav_process was restarted."""
    if d.inner not in _NAN:
        hits = []
        for f in d.nav("planner_control"):
            with open_text(f) as fh:
                hits += [parse_ts(x) for x in fh if "NAN happend" in x or "lx:nan" in x]
        hits = sorted(t for t in hits if t)
        _NAN[d.inner] = (hits[0], hits[-1], len(hits)) if hits else None
    return _NAN[d.inner]


RX_JOB = re.compile(
    r"'jobSn': '([A-Za-z_]+?)_?(\d+)'.*?'targetPoint': \{'code': '(\w*)'"
)
EVADE = ("DEADLOCK", "CM_IDLE_PARKING")


def traffic_loop(d):
    """The longest row of RCS jobs that only send the robot aside (DEADLOCK) and back to a parking point,
    with no real work between: [(t, kind, point)], or None below 12 jobs with 5 DEADLOCK. Healthy robots
    get single ones all day, at most 10 in a row (37 dumps); two robots in each other's way got 54 and 221.
    """
    best, cur, last = [], [], None
    for f in d.files("nav_client/system_tcp/*.log"):
        with open_text(f) as fh:
            for line in fh:
                if "'jobSn'" not in line or "/qsh/push/action/request" not in line:
                    continue
                m = RX_JOB.search(line)
                if not m or m.group(2) == last:
                    continue
                last = m.group(2)
                if m.group(1) in EVADE:
                    cur.append((parse_ts(line), m.group(1), m.group(3)))
                    best = cur if len(cur) > len(best) else best
                else:
                    cur = []
    if len(best) < 12 or sum(1 for x in best if x[1] == "DEADLOCK") < 5:
        return None
    return best


def section_faults(d, w):
    w("## Fault inventory")
    w("")
    hb = heartbeat_codes(d)
    src = "system_pd_heartbeat"
    if not hb:
        hb = hmi_codes(d)
        src = "nav_hmi FaultCode"
    eps = episodes(hb)
    stalls = find_stalls(d) if d.nav("nav_default") else []
    loop = traffic_loop(d)
    if loop:
        n = collections.Counter((k, p) for _, k, p in loop)
        w(
            "**Traffic loop, no robot fault**: from %s to %s the RCS only sent this robot aside and back, %d jobs in a "
            "row with no work between (%s). Usually two robots stand in each other's way and evade in step: find the other one "
            "(VOS Event Trace of all robots at that time), and take it to the RCS side (playbook_silent_stall.md)."
            % (
                fmt_dt(loop[0][0]),
                fmt_t(loop[-1][0]),
                len(loop),
                ", ".join(
                    "%s to point %s x%d" % (k, p, c) for (k, p), c in n.most_common(3)
                ),
            )
        )
        w("")
    nan = planner_nan(d)
    if nan:
        w(
            "**The planner's steering target was corrupt (NaN)** from %s to at least %s (%d lines in planner_control). "
            "Straight moves then go to the MCU with the lookahead point (0, 0): the robot veers after going online, "
            "MOC002515, obstacle stops. ResetError and offline / online do not clear it, only a restart does "
            "(playbook_trajectory_tracking.md)."
            % (fmt_dt(nan[0]), fmt_dt(nan[1]), nan[2])
        )
        w("")
    if not eps and not stalls:
        w("No error codes found in %s." % src)
    else:
        w(
            "Source: %s (episodes = same code with < 10 s gaps)%s"
            % (src, "; plus silent stalls from nav_default" if stalls else "")
        )
        w("")
        w("| start | end | dur s | code | level | description |")
        w("|---|---|---|---|---|---|")
        rows_tbl = []
        for e in eps:
            lv, desc, _ = code_info(d, e["code"])
            e["level"] = lv
            rows_tbl.append(
                (
                    e["start"],
                    e["end"],
                    (e["end"] - e["start"]).total_seconds(),
                    e["code"],
                    lv,
                    desc,
                )
            )
        for s in stalls:
            rows_tbl.append(
                (
                    s["from"],
                    s["to"],
                    s["seconds"],
                    "STALL",
                    "err",
                    "Silent stall: standing %.0f s while action %s ran (no error code)"
                    % (s["seconds"], s["action"]),
                )
            )
        rows_tbl.sort(key=lambda r: r[0])
        for st, en, dur, code, lv, desc in rows_tbl:
            w(
                "| %s | %s | %.1f | %s | %s | %s |"
                % (fmt_dt(st), fmt_t(en), dur, code, lv, desc)
            )
        sols = {}
        for e in eps:
            lv, desc, sol = code_info(d, e["code"])
            if sol:
                sols[e["code"]] = sol
        if sols:
            w("")
            for c, s in sols.items():
                w("- **%s** vendor solution: %s" % (c, s))
    other = other_faults(d)
    if other:
        w("")
        w("Other fault records:")
        w("")
        seen = collections.Counter()
        for t, s in other:
            key = re.sub(r"\d", "", s)
            seen[key] += 1
            if seen[key] <= 6:
                w("- %s %s" % (fmt_dt(t), s))
        extra = sum(v - 6 for v in seen.values() if v > 6)
        if extra:
            w("- ... %d more similar records" % extra)
    filtered = scan_nav_default(d)["filtered"] if d.nav("nav_default") else {}
    if filtered:
        w("")
        w(
            "Codes the robot kept out of its own reports (nav_default `[ReportErrorMsg] filter`): they never reach the "
            "heartbeat above or VOS, however long they last: "
            + "; ".join(
                "**%s** x%d %s .. %s (%s)"
                % (
                    c,
                    n,
                    fmt_dt(t1),
                    fmt_dt(t2) if t2.date() != t1.date() else fmt_t(t2),
                    why,
                )
                for c, (n, t1, t2, why) in sorted(
                    filtered.items(), key=lambda kv: kv[1][1]
                )
            )
            + "."
        )
    masked = [
        h
        for h in (scan_nav_default(d)["hidden"] if d.nav("nav_default") else [])
        if h[4] == "masked" and (h[2] - h[1]).total_seconds() >= 60
    ]
    if masked:
        w("")
        w(
            "Faults present but masked for a minute or more (nav_default `ignore all errors`: from a boot until the "
            "first ResetError). No code shows meanwhile, so the ResetError after which one appears is not its cause: "
            + "; ".join(
                "**%s** %s .. %s (x%d)" % (c, fmt_dt(t1), fmt_t(t2), n)
                for c, t1, t2, n, _ in masked[-6:]
            )
            + "."
        )
    w("")
    return eps, stalls


def code_streak(
    errsets, code, offs, starts, merge_s=30.0, pre_off_s=120.0, boot_s=180.0
):
    """The code's last unbroken presence in the robot's active-code list. Not a break: an absence of
    up to merge_s (a ResetError the fault survives), or a power cycle after which the code is back
    within boot_s of the restart (the list is empty while the robot boots).
    -> (start, [(when it left the list, seconds absent) each time it left and came back])
    """
    start, gaps, present, absent_since = None, [], False, None
    for t, cs in errsets:
        if code in cs:
            if not present:
                cont = False
                if start is not None and absent_since is not None:
                    off = next((o for o in offs if absent_since <= o <= t), None)
                    if off is not None:
                        boot = max(
                            [s for s in starts if off <= s <= t] or [None],
                            key=lambda x: x or dt.datetime.min,
                        )
                        cont = (
                            (off - absent_since).total_seconds() <= pre_off_s
                            and boot is not None
                            and (t - boot).total_seconds() <= boot_s
                        )
                    elif (t - absent_since).total_seconds() <= merge_s:
                        cont = True
                        gaps.append((absent_since, (t - absent_since).total_seconds()))
                if not cont:
                    start, gaps = t, []
                present = True
        elif present:
            present, absent_since = False, t
    return start, gaps


def dur_text(s):
    s = int(s)
    return (
        "%d h %02d min" % (s // 3600, s % 3600 // 60)
        if s >= 3600
        else "%d min %02d s" % (s // 60, s % 60) if s >= 60 else "%d s" % s
    )


def merge_times(ts, within_s=10.0):
    """Sorted, without duplicates (overlapping rotated files) and repeats within within_s."""
    out = []
    for t in sorted(set(ts)):
        if not out or (t - out[-1]).total_seconds() > within_s:
            out.append(t)
    return out


def signal_inputs(d):
    """signal name -> (input key, Active/InActive) from params /system/nav/signals, for inputs that have both
    an Active and an InActive signal (EdgeTouched / EdgeRelease of touchEdge, C14_6Act / C14_6InAct, ...).
    """
    j, _ = load_params(d)
    binds = collections.defaultdict(set)
    types = {}
    for s in (j or {}).get("/system/nav/signals", []) or []:
        if isinstance(s, dict) and s.get("name") and s.get("bind"):
            binds[s["name"]].add(s["bind"])
            types[s["name"]] = s.get("type")
    by_key = collections.defaultdict(set)
    for n, b in binds.items():
        by_key[frozenset(b)].add(types[n])
    return {
        n: ("/".join(sorted(b)), types[n])
        for n, b in binds.items()
        if by_key[frozenset(b)] >= {"Active", "InActive"}
    }


def last_sign_of_life(d, prev, t):
    """(time, where) of the last thing logged before a restart at `t` that lost nav_default's unsaved
    lines (its last one is `prev`): agv_location is written straight to disk, and a log file being
    rotated when the power went is left empty, with the time in its name."""
    best = (prev, "nav_default")
    end = t - dt.timedelta(seconds=2)
    files = hour_files(d, "nav_client/agv_location/*.log", prev, end)
    for ts, _ in iter_window(files, prev, end):
        if ts > best[0]:
            best = (ts, "agv_location")
    for f in glob.glob(d.p("*", "*_gz", "*.gz")):
        if os.path.getsize(f) == 0:
            ts = name_ts(f)
            if ts and best[0] < ts <= end:
                best = (ts, "empty " + os.path.basename(f))
    return best


def boot_time(d):
    """When the robot's computer booted (uptime.log), or None."""
    f = os.path.join(d.outer, "uptime.log")
    if not os.path.isfile(f) or not d.collected:
        return None
    m = re.match(
        r"\s*(\d\d:\d\d:\d\d) up\s+(?:(\d+) days?,\s*)?(?:(\d+):(\d\d)|(\d+) min)",
        open(f, encoding="utf-8", errors="replace").read(),
    )
    if not m:
        return None
    now = dt.datetime.combine(
        d.collected.date(), dt.datetime.strptime(m.group(1), "%H:%M:%S").time()
    )
    days, h, mi, only = (int(x or 0) for x in m.groups()[1:])
    return now - dt.timedelta(days=days, hours=h, minutes=mi + only)


def self_offline(d, end):
    """[(from, until or None, why)] of the last day: the robot took itself offline for a minute or more,
    with no QS / VOS request (its RESET button or the PLC's, a failed check before registering).
    """
    asked = [t for t, _, m in parse_utils(d, *EVER)[0] if "request: unregister" in m]
    tr, out = online_transitions(d), []
    for i, (t, on, caller) in enumerate(tr):
        if (
            on
            or caller != "unregister_offline"
            or not (i and tr[i - 1][1])
            or (end - t).total_seconds() > 24 * 3600
            or any(0 <= (t - r).total_seconds() <= 60 for r in asked)
        ):
            continue
        back = next((x[0] for x in tr[i + 1 :] if x[1]), None)
        if ((back or end) - t).total_seconds() >= 60:
            out.append((t, back))
    return [(t, back, robot_side_cause(d, t)) for t, back in out[-3:]]


def section_end_state(d, w, eps):
    """What was still wrong when the logs end. The RCS heartbeat (the fault inventory) stops while the
    robot is offline or powered down, so a fault that never cleared can look short there.
    """
    nd = scan_nav_default(d)
    end = nd["last"]
    if not end:
        return set()
    w("## State at the end of the logs")
    w("")
    gap = (d.collected - end).total_seconds() if d.collected else 0
    w(
        "nav_default ends at %s (collected %s)%s. From the robot's own active-code list (nav_default "
        "`errors code changed`), which keeps logging while the robot is offline:"
        % (
            fmt_dt(end),
            fmt_dt(d.collected),
            (
                "; it stops %s before the collection, so this is the state then, not at collection"
                % dur_text(gap)
                if gap > 1800
                else ""
            ),
        )
    )
    w("")
    active = set()
    offs_all = merge_times(nd["power_off"])
    starts = merge_times(nd["starts"])
    last_start = starts[-1] if starts else None
    ref = end - dt.timedelta(
        minutes=10
    )  # signals that went active since then (or since the oldest active fault) are listed
    if nd["errsets"] and last_start and nd["errsets"][-1][0] < last_start:
        # a restart empties the list; on M100 a code still present after a boot is logged again within ~1-2 min
        t_last, codes = nd["errsets"][-1]
        w(
            "- No change of the active-code list logged after the last restart (%s, %s before the end of nav_default)%s. "
            "Before the restart (last change %s) it was: %s."
            % (
                fmt_dt(last_start),
                dur_text((end - last_start).total_seconds()),
                (
                    ": probably no active codes (a code still present after a boot is logged again within ~1-2 min on M100)"
                    if (end - last_start).total_seconds() >= 180
                    else ": too soon after the restart to tell"
                ),
                fmt_dt(t_last),
                ", ".join(sorted(codes)) or "empty",
            )
        )
    elif nd["errsets"]:
        t_last, codes = nd["errsets"][-1]
        active = set(codes)
        if not codes:
            w(
                "- No active error codes (the last change, at %s, cleared them)."
                % fmt_t(t_last)
            )
        for c in sorted(codes):
            start, gaps = code_streak(nd["errsets"], c, offs_all, starts)
            ref = min(ref, start - dt.timedelta(seconds=120))
            lv, desc, _ = code_info(d, c)
            offs = [t for t in offs_all if start <= t <= end]
            resets = merge_times([t for t in nd["resets"] if start <= t <= end], 1.0)
            s = (
                "- **%s still active** (%s, %s): present since %s (%s before the end of the logs)"
                % (c, lv, desc, fmt_dt(start), dur_text((end - start).total_seconds()))
            )
            if offs:
                s += ", through %d power cycle%s" % (
                    len(offs),
                    "" if len(offs) == 1 else "s",
                )
            # a clear counts only right after a ResetError; other blinks of the list (e.g. while nav_default
            # reconnects to error_mapper) are not a reset
            cleared = [
                g
                for g in gaps
                if any(0 <= (g[0] - r).total_seconds() <= 15 for r in nd["resets"])
            ]
            blinks = [g for g in gaps if g not in cleared]
            if cleared:
                s += (
                    "; a ResetError cleared it %d times in that time (%d ResetError requests), back within %.0f s each time -> the cause is still there"
                    % (
                        len(cleared),
                        len(resets),
                        math.ceil(max(g[1] for g in cleared)),
                    )
                )
            elif resets:
                s += "; %d ResetError in that time did not clear it" % len(resets)
            if blinks:
                s += (
                    "; the list also went empty %s for up to %.0f s with no ResetError before (not a reset)"
                    % (
                        "once" if len(blinks) == 1 else "%d times" % len(blinks),
                        math.ceil(max(g[1] for g in blinks)),
                    )
                )
            hb_last = max(
                [e["end"] for e in eps if e["code"] == c] or [None],
                key=lambda x: x or dt.datetime.min,
            )
            if hb_last and (end - hb_last).total_seconds() > 60:
                s += (
                    ". The fault inventory above shows it ending at %s: that is when the RCS heartbeat stopped "
                    "reporting it (robot offline or powered down), not when it cleared"
                    % fmt_t(hb_last)
                )
            w(s + ".")
    # inputs whose last edge is the Active one (EdgeTouched after EdgeRelease, C14_6Act after C14_6InAct ...)
    pairs = signal_inputs(d)
    state, since, released, last_active = {}, {}, {}, {}
    after_boot = collections.defaultdict(
        set
    )  # input -> restarts after which it went Active within 180 s
    for t, name, _ in sorted(set(nd["edges"])):
        if name not in pairs:
            continue
        key, typ = pairs[name]
        if typ == "Active":
            after_boot[key] |= {
                s for s in starts if 0 <= (t - s).total_seconds() <= 180
            }
            last_active[key] = t
            if state.get(key, (None,))[0] != "Active":
                since[key] = (t, name, released.get(key))
        else:
            released[key] = t
        state[key] = (typ, name)
    # an input active before the last restart counts only if the boot re-reported it
    stale = {k for k, t in last_active.items() if last_start and t < last_start}

    def follows_power(key, t, rel):
        """Active again just after a restart, and either released just before the power-off or active after
        every earlier restart too: it follows power and start-up, not a fault."""
        boot = max(
            [s for s in starts if s <= t] or [None], key=lambda x: x or dt.datetime.min
        )
        if boot is None or (t - boot).total_seconds() > 180:
            return False
        off = max(
            [o for o in offs_all if o <= t] or [None],
            key=lambda x: x or dt.datetime.min,
        )
        return (
            rel is not None
            and off is not None
            and 0 <= (off - rel).total_seconds() <= 120
        ) or len(after_boot[key]) >= 2

    # a mode switch (hand-manual / automatic) is a position, not something left pressed
    switch = re.compile(r"auto|manual", re.I)
    still = [
        (since[k][0], since[k][1])
        for k, (typ, _) in state.items()
        if typ == "Active"
        and k in since
        and k not in stale
        and since[k][0] >= ref
        and not follows_power(k, since[k][0], since[k][2])
        and not switch.search(k)
    ]
    if still:
        w(
            "- Inputs still active at the end that went active since %s (nav_default signal edges, no release logged after; "
            "a boot re-reports an active input): %s."
            % (
                fmt_t(ref),
                ", ".join(
                    "%s since %s"
                    % (n, fmt_dt(t) if t.date() != end.date() else fmt_t(t))
                    for t, n in sorted(still)
                ),
            )
        )
    # MCU IO bits at the end
    last_io = None
    for t, data in chip_samples(
        d, end - dt.timedelta(seconds=10), end + dt.timedelta(seconds=5)
    ):
        if data.get("io"):
            last_io = (t, data["io"])
    if last_io:
        t, io = last_io
        vals = ", ".join(
            "%s=%s" % (n, v.get("io_value") if isinstance(v, dict) else v)
            for n, v in sorted(io.items())
        )
        w(
            "- MCU IO bits at %s (motion_control_chip): %s (params.py <dump> signal <name> shows what each one is)."
            % (fmt_t(t), vals)
        )
    # power cycles and restarts
    recent = [t for t in offs_all if (end - t).total_seconds() <= 24 * 3600]
    if recent:
        parts = []
        for t in recent[-8:]:
            nxt = next((s for s in starts if s > t), None)
            parts.append(
                "%s (back %s, off %s)"
                % (fmt_t(t), fmt_t(nxt), dur_text((nxt - t).total_seconds()))
                if nxt
                else "%s (no restart logged)" % fmt_t(t)
            )
        if parts:
            w(
                "- Power-offs in the last 24 h (nav_default `roboot [Restart]`; `last_reboot.log`/wtmp often misses them): %d: %s."
                % (len(recent), "; ".join(parts))
            )
    # starts with no `roboot [Restart]` before them: power cut, or nav_process restarted on its own
    unclean = [
        (t, prev)
        for t, prev in nd["start_gaps"]
        if (end - t).total_seconds() <= 24 * 3600
        and not any(prev - dt.timedelta(seconds=120) <= o <= t for o in nd["power_off"])
    ]
    if unclean:
        parts, boot = [], boot_time(d)
        for t, prev in unclean[-8:]:
            seen, where = last_sign_of_life(d, prev, t)
            show = fmt_t if prev.date() == t.date() else fmt_dt
            s = "%s (last line before it %s" % (show(t), show(prev))
            if seen > prev:
                s += (
                    " in nav_default, whose unsaved lines are lost; the robot still ran at %s, %s"
                    % (show(seen), where)
                )
            s += ", silent %s)" % dur_text((t - seen).total_seconds())
            if boot and abs((boot - t).total_seconds()) <= 300:
                s += ", with the whole computer (uptime.log): its power was cut or switched off"
            parts.append(s)
        w(
            "- Restarts without a logged shutdown (no `roboot [Restart]` before them: the power was cut, or nav_process "
            "restarted on its own): %s." % "; ".join(parts)
        )
    flags = [(n, t) for n, (on, t) in sorted(nd["flags"].items()) if on]
    if flags:
        w(
            "- Safety flags still set at the end: %s (playbook_remote_estop.md)."
            % "; ".join(
                "**%s** since %s (%s)"
                % (n, fmt_dt(t) if t.date() != end.date() else fmt_t(t), FLAGS[n])
                for n, t in flags
            )
        )
    for t, back, why in self_offline(d, end):
        w(
            "- Went offline by itself at %s, %s, with no request from QS or VOS and possibly no fault code: %s."
            % (
                fmt_dt(t),
                (
                    "for %s" % dur_text((back - t).total_seconds())
                    if back
                    else "and stayed so"
                ),
                why,
            )
        )
    # registered with the RCS?
    tr = online_transitions(d)
    if tr:
        t, on, caller = tr[-1]
        if last_start and t < last_start:
            w(
                "- Registered with the RCS at the end: not known (nothing logged after the restart at %s; before it: %s, %s by `%s`)."
                % (
                    fmt_dt(last_start),
                    "yes" if on else "no, offline",
                    fmt_dt(t),
                    caller,
                )
            )
        else:
            w(
                "- Registered with the RCS at the end: %s (last change %s by `%s`; `online.py` has the history)."
                % ("yes" if on else "no, offline", fmt_dt(t), caller)
            )
    w("")
    return active


def wheel_rows(d, a, b):
    """[(t, I_left, I_right, rpm_set_left, rpm_set_right, pos_left, pos_right, vel_left, vel_right)] from
    motion_control_chip status_update (~10-20 Hz; on M100 it keeps only the last ~40 min).
    """
    out = []
    for t, data in chip_samples(d, a, b):
        cm = (data.get("chassis") or {}).get("chassis_model") or {}
        lw, rw = cm.get("left_wheel"), cm.get("right_wheel")
        if not isinstance(lw, dict) or not isinstance(rw, dict):
            continue
        ml, mr = lw.get("motor_driver") or {}, rw.get("motor_driver") or {}
        try:
            out.append(
                (
                    t,
                    abs(float(ml.get("I") or 0)),
                    abs(float(mr.get("I") or 0)),
                    float(ml.get("rpm_set") or 0),
                    float(mr.get("rpm_set") or 0),
                    float(lw.get("position") or 0),
                    float(rw.get("position") or 0),
                    float(lw.get("velocity") or 0),
                    float(rw.get("velocity") or 0),
                )
            )
        except (TypeError, ValueError):
            continue
    return out


def travel(wr, rows, t1, t2):
    """Distance the robot drove between t1 and t2 (m): wheel positions, else nav_info poses. None if unknown."""
    for src in (wr, rows):
        if not src:
            continue
        key = (lambda r: r[0]) if src is wr else (lambda r: r["t"])
        p1 = min(src, key=lambda r: abs((key(r) - t1).total_seconds()))
        p2 = min(src, key=lambda r: abs((key(r) - t2).total_seconds()))
        if (
            abs((key(p1) - t1).total_seconds()) > 0.5
            or abs((key(p2) - t2).total_seconds()) > 0.5
        ):
            continue
        if src is wr:
            return abs(((p2[5] - p1[5]) + (p2[6] - p1[6])) / 2)
        return math.hypot(p2["x"] - p1["x"], p2["y"] - p1["y"])
    return None


def wheel_imbalance(wr, a, b):
    """Longest run (>= 3 samples) of one wheel drawing >= 4x the current of the other and >= 8 A more, while
    both are set to the same speed (driving straight): something drags that side of the robot or its load.
    Calibrated on M100: a loaded robot often draws 10-13 A vs 4-6 A while accelerating (an off-centre
    load); a rack that caught a guardrail drew 12-16 A vs 1-4 A while decelerating.
    -> (side, first t, last t, [(I_left, I_right)]) or None"""
    best, cur = None, []
    for r in wr:
        t, il, ir, sl, sr = r[:5]
        straight = (
            abs(sl) > 100
            and sl * sr > 0
            and abs(sl - sr) <= 0.1 * max(abs(sl), abs(sr))
        )
        hi, lo = max(il, ir), min(il, ir)
        side = (
            ("right" if ir > il else "left")
            if straight and a <= t <= b and hi - lo >= 8 and hi >= 4 * max(lo, 0.5)
            else None
        )
        if side and cur and cur[0][0] == side:
            cur.append((side, t, il, ir))
        else:
            if cur and len(cur) >= 3 and (best is None or len(cur) > len(best)):
                best = cur
            cur = [(side, t, il, ir)] if side else []
    if cur and len(cur) >= 3 and (best is None or len(cur) > len(best)):
        best = cur
    if not best:
        return None
    return best[0][0], best[0][1], best[-1][1], [(x[2], x[3]) for x in best]


RX_TT_INPUT = re.compile(
    r"ttGetInputParam \d+\] Current x:(-?[\d.]+), ?y:(-?[\d.]+)\. Target x:(-?[\d.]+), ?y:(-?[\d.]+)\."
)


def moved_by_hand(rows, t):
    """How far the robot moved or turned in the 10 s after `t` (nav_info), in words; None if it stood."""
    near = [r for r in rows if 0 <= (r["t"] - t).total_seconds() <= 10]
    if len(near) < 2:
        return None
    far = max(
        near, key=lambda r: math.hypot(r["x"] - near[0]["x"], r["y"] - near[0]["y"])
    )
    dist = math.hypot(far["x"] - near[0]["x"], far["y"] - near[0]["y"])
    turn = max(abs((r["h"] - near[0]["h"] + 180) % 360 - 180) for r in near)
    if dist < 0.02 and turn < 2:
        return None
    return "%.0f mm, %.1f°" % (dist * 1000, turn)


# behaviour-tree nodes that only repeat or delay the step inside them
WRAPPERS = {"RetryUntilSuccessful", "Delay", "Timeout"}

LONG_WARN_S = 60  # warn-level episodes at least this long get deep-dives too

COLLISION_CODES = (
    "MOC002520",
    "NAV020002",
    "NAV020003",
    "NAV020009",
    "MOC002521",
    "NAV060064",
    "NAV060065",
)


def is_collision(code):
    """Codes after which to look for something hitting or holding the robot (wheel current imbalance, up
    camera): obstacle stops, bumpers, and the MCU's trajectory and e-stop codes (MOC0025xx).
    """
    return code in COLLISION_CODES or code.startswith("MOC0025")


def actions_at(d, t0):
    """Nav actions running at t0, or failed in the 15 s before it: [name, id, start, end, result], from
    nav_default `update bt action` lines (start None = started more than 10 min before).
    """
    acts = {}
    for t, line in iter_window(
        d.nav("nav_default"),
        t0 - dt.timedelta(minutes=10),
        t0 + dt.timedelta(seconds=2),
    ):
        m = RX_UPD.search(line)
        if not m:
            continue
        aid, name, st = m.groups()
        act = acts.setdefault(aid, [name, aid, None, None, "running"])
        if st == "1":
            act[2] = act[2] or t
        else:
            act[3], act[4] = t, RESULT.get(st, "status " + st)
    # running at t0, or failed shortly before or at it (a successful one that ended before is not it)
    return [
        x
        for x in acts.values()
        if (x[2] is None or x[2] <= t0 + dt.timedelta(seconds=2))
        and (
            x[3] is None
            or x[3] >= t0
            or (x[4] == "FAILED" and x[3] >= t0 - dt.timedelta(seconds=15))
        )
    ]


def failed_step(d, a, b):
    """The last innermost behaviour-tree step (not a control-flow node) that failed in [a, b], as bt.py
    prints it."""
    trans, _ = bt_transitions(d, a, b)
    execs = [x for x in executions(trans) if x.node not in CONTROL | WRAPPERS]
    fails = [x for x in execs if x.result == "FAILURE" and x.end]
    # the innermost: a step whose run holds another failed step is its parent (Correction around
    # CorrectionGetDownVisionData)
    inner = [
        x
        for x in fails
        if not any(
            o is not x and x.start <= o.start and o.end <= x.end and o.node != x.node
            for o in fails
        )
    ]
    if not inner:
        return None
    last = max(inner, key=lambda x: x.end)
    run = next((r for r in runs_of(execs) if last in r), [last])
    return " ".join(run_line(run, 0)[1].split())


def sorted_actions(d, t0):
    """actions_at: failed ones first, then the ones still running, then the latest."""
    return sorted(
        actions_at(d, t0),
        key=lambda x: (x[4] != "FAILED", x[4] != "running", -(x[2] or t0).timestamp()),
    )


def action_finding(d, t0, acts):
    """One line: the nav action(s) running at the fault, and for a failed one its last failing step."""
    if not acts:
        return None
    parts = []
    for name, aid, start, end, res in acts[:3]:
        txt = "%s (id %s) %s -> %s" % (
            name,
            aid,
            fmt_t(start) if start else "before " + fmt_t(t0 - dt.timedelta(minutes=10)),
            (
                "%s at %s (%.1f s)" % (res, fmt_t(end), (end - start).total_seconds())
                if end and start
                else ("%s at %s" % (res, fmt_t(end)) if end else "still running")
            ),
        )
        if res == "FAILED" and end:
            a = max(
                start or end - dt.timedelta(seconds=60), end - dt.timedelta(seconds=60)
            )
            step = failed_step(d, a, end + dt.timedelta(seconds=0.5))
            if step:
                txt += "; last failing step: `%s`" % step
        parts.append(txt)
    return "Nav action at the fault: %s (`bt.py` shows every step)." % "; ".join(parts)


CHARGE_CODES = ("NAV030007", "NAV030038", "NAV030041")
RX_DRIVE = re.compile(r"MOC002(?:1(?!03)|2|4)\d\d$")
RX_ARM = re.compile(r"NAV07|NAV05(?!0067|0083)|NAV020011|MOC002103")
RX_ARM_ACTION = re.compile(r"Workbin|Tray|Sucker|LiftUp")


def family(code, acts=()):
    """What kind of fault a code is, which decides what its deep-dive shows: "charge", "drive" (motor
    drivers), "arm" (arm, fork, lift, load sensors), "stop" (obstacle, bumper, e-stop), "remote" (safety
    PLC), or "position" (localization, vision, path, anything else). nav_client's generic QSH codes go by
    the action that failed."""
    if code in CHARGE_CODES:
        return "charge"
    if RX_DRIVE.match(code):
        return "drive"
    if RX_ARM.match(code):
        return "arm"
    if code in COLLISION_CODES:
        return "stop"
    if code == "NAV060097":
        return "remote"
    if code.startswith("QSH") and acts and RX_ARM_ACTION.search(acts[0][0]):
        return "arm"
    return "position"


# sensors and actuators of an arm, fork or lift; from nav_info only what no other log has
RX_ARM_SIGNAL = re.compile(
    r"load|suck|vacuum|solenoid|beam|gear|collision|binsafe|_zero|_limit|push_?rod",
    re.I,
)
RX_ARM_NAVINFO = re.compile(r"load_info\.status|clamp_beam|_CM_")
RX_COLLISION_NAVINFO = re.compile(r"DS_anti_collision")  # for NAV070011, busy otherwise
RX_REMOTE_SIGNAL = re.compile(
    r"SS1|RemoteEMC|CE_BTN|RESET_FLAG|START_FLAG|PAUSE_FLAG|REMOTE_EMC|EMCStop"
)


def plc_release(d, t0):
    """When the safety PLC let go of the stop that began at t0 (it can hold on, or stop the robot again
    at once, long after the RESET took the robot offline); t0 when it was not logged."""
    freed = t0
    for t, name, _ in sorted(scan_nav_default(d)["edges"]):
        if t < t0:
            continue
        if name == "SafeStopSS1InAct":
            freed = t
        elif (
            name == "SafeStopSS1Act" and freed > t0 and (t - freed).total_seconds() > 10
        ):
            break
    return freed


def print_signals(rows, w, title, limit=45):
    changes, _ = changes_of(rows)
    lines = change_lines(changes, 5)
    if not lines:
        return
    w(title)
    w("")
    w("```")
    for x in lines[:limit]:
        w(x)
    if len(lines) > limit:
        w("   ... %d more lines (signals.py)" % (len(lines) - limit))
    w("```")
    w("")


def load_findings(d, acts, t0, fam):
    """What the load sensor said about the action that failed, and about an M5F pick that brought nothing
    along although it reported ok (the load can still hang in the rack)."""
    out = []
    s = dt.timedelta(seconds=1)
    end = max([x[3] for x in acts if x[3]] + [t0])
    runs = read_actions(d, t0 - 300 * s, end + s)[0]
    if fam == "arm" and acts:
        run = next((x for x in runs if x.id == acts[0][1]), None)
        if run and run.notes:
            out.append("%s: %s." % (run.name, "; ".join(run.notes)))
    picks = [x for x in runs if x.name == "TrayLiftUp" and x.end and x.end <= t0]
    if picks and picks[-1].load_on is False:
        out.append(
            "The last pick before the fault, TrayLiftUp at %s, reported %s with **no load on board** (load sensor off): "
            "the load stayed behind, or still hangs in the rack and holds the robot."
            % (fmt_t(picks[-1].start), picks[-1].result)
        )
    return out


def arm_evidence(d, act, t0, w, code):
    """Sensors, axes and side-camera photos around a failed arm, fork or lift action."""
    s = dt.timedelta(seconds=1)
    start = act[2] if act and act[2] else t0 - 10 * s
    b = max(t0, act[3] if act and act[3] else t0) + s
    a = max(start - 20 * s, b - 120 * s)
    rows = [
        r
        for r in collect_signals(d, a, b, {"nav_info", "nav_default", "qcan", "io"}, 0)
        if (RX_ARM_NAVINFO if r[1] == "nav_info" else RX_ARM_SIGNAL).search(r[2])
        or code == "NAV070011"
        and RX_COLLISION_NAVINFO.search(r[2])
    ]
    if not any(r[1] == "qcan" for r in rows):
        rows += [
            r for r in can_rows(d, a, b, mcu=False)[0] if RX_ARM_SIGNAL.search(r[2])
        ]
        rows.sort(key=lambda r: r[0])
    print_signals(
        rows,
        w,
        "Sensors that changed from 20 s before the action to its end (`signals.py %s +%d`; source can = raw CAN frames):"
        % (fmt_t(a), (b - a).total_seconds()),
    )
    axes = {}
    for t, data in chip_samples(d, start, b):
        for name, r in (data.get("axis") or {}).items():
            pos, md = r.get("position"), r.get("motor_driver") or {}
            if pos is None:
                continue
            x = axes.setdefault(name, [pos, pos, pos, pos, 0.0, t, []])
            x[1], x[2], x[3] = pos, min(x[2], pos), max(x[3], pos)
            if abs(md.get("I") or 0) > x[4]:
                x[4], x[5] = abs(md["I"]), t
            x[6] = [v for v in (r.get("error_list"), md.get("error_list")) if v] or x[6]
    if axes:
        w(
            "Axes during the action (`axis.py` has every sample; compare a good run with `actions.py`):"
        )
        w("")
        for name, (p0, p1, lo, hi, cur, tc, errs) in sorted(axes.items()):
            w(
                "- %s %.3f -> %.3f (%.3f .. %.3f), peak %.1f A at %s%s"
                % (
                    name,
                    p0,
                    p1,
                    lo,
                    hi,
                    cur,
                    fmt_t(tc),
                    ", errors " + errtext(errs) if errs else "",
                )
            )
        w("")
    photos = [x for x in side_images(d) if start - s <= x["t"] <= b]
    if photos:
        w(
            "Side-camera photos during the action. Open them with Read: is there a bin in the slot, and straight?"
        )
        w("")
        w("```")
        for x in side_lines(photos[-8:]):
            w(x)
        w("```")
        w("")


RX_MDCHECK = re.compile(
    r"\[MDCheck \d+\] (\S+) RPMSet:(-?\d+),RPM:(-?\d+),VelErrorThreshold:([\d.]+)"
)
RX_NOPOWER = re.compile(r"\[MDHLSCheck \d+\] (\S+) errorD2Flag,d2:0x898 = 2200")
RX_TIMEOUT = re.compile(r"\[MDHLSCheck \d+\] (\S+) read time out")


def drive_findings(d, t0, wr):
    """What the MCU says about the motor drivers just before a drive fault, and what the wheels drew."""
    out, slow, dead, mute = [], {}, set(), set()
    s = dt.timedelta(seconds=1)
    mcu = d.files("mcu_logger/default.log")
    for t, line in iter_window(mcu, t0 - 10 * s, t0 + 2 * s, carry=True):
        m = RX_MDCHECK.search(line)
        if m:
            slow.setdefault(m.group(1), (t, m.group(2), m.group(3), float(m.group(4))))
            continue
        for rx, names in ((RX_NOPOWER, dead), (RX_TIMEOUT, mute)):
            m = rx.search(line)
            if m:
                names.add(m.group(1))
    for name, (t, want, got, limit) in slow.items():
        out.append(
            "The MCU stopped the robot because %s was too slow at %s: set %s rpm, actual %s (more than %.0f off): dragging, "
            "blocked or without torque." % (name, fmt_t(t), want, got, limit)
        )
    if dead:
        out.append(
            "Drives without motor power (error 2200): %s: main contactor, safety circuit or 48 V supply, not the motors."
            % ", ".join(sorted(dead))
        )
    if mute:
        out.append(
            "Drives that did not answer the MCU: %s (all at once = power or CAN, one = that drive)."
            % ", ".join(sorted(mute))
        )
    still = [
        r
        for r in wr
        if r[3] == r[4] == 0 and abs(r[7]) + abs(r[8]) < 0.01 and r[0] < t0
    ]
    if len(still) >= 5:
        left, right = (statistics.median(r[i] for r in still) for i in (1, 2))
        hi, lo = max(left, right), min(left, right)
        if hi >= 8 and hi >= 4 * max(lo, 0.5):
            out.append(
                "Standing still before the fault, the %s wheel drew %.1f A and the other %.1f A: the %s wheel drags or its "
                "drive is off (playbook_motor_driver_power.md, a wheel that drags)."
                % (
                    ("left" if left > right else "right"),
                    hi,
                    lo,
                    "left" if left > right else "right",
                )
            )
    return out


def charge_finding(d, act, t0):
    """Charger, how far the robot moved back after docking, and how far the contact signal got."""
    a = act[2] if act and act[2] else t0 - dt.timedelta(seconds=60)
    b = t0 + dt.timedelta(seconds=5)
    c, peak, passed = {}, 0, False
    for _, line in iter_window(d.nav("nav_default"), a, b):
        charge_line(c, line)
    need = 30
    for _, line in iter_window(d.nav("nav_qcan"), a, b):
        if "chargeState" not in line:
            continue
        m = re.search(r"chargeState \| old:0 new:1 \| cnt:(\d+)/(\d+)", line)
        if m:
            peak, need = max(peak, int(m.group(1))), int(m.group(2))
        passed = passed or "chargeState | 0 -> 1" in line
    if not c:
        return None
    contact = (
        "the contact signal chargeState came on"
        if passed
        else (
            "the contact signal chargeState reached %d of the %d frames it needs, so the charger had power and the contact was lost"
            % (peak, need)
            if peak
            else "the contact signal chargeState never came on (no proof of a dead charger: some switch on only after the robot closes its relay)"
        )
    )
    return (
        "Charging: %s; %s. Compare the chargers with `actions.py <dump> --name ^Charge`."
        % (
            charge_note(c),
            contact,
        )
    )


# MCU lines that fill an excerpt without saying anything about the fault
RX_MCU_DULL = re.compile(
    r"isChassisStopInStrictWay|Location is initialized now|^setVel:0\.0+,|MotionControl estop\s*$"
)


def analyze_episode(d, e, w, before=20, after=10, same=(), full=False):
    t0 = e["start"]
    a, b = t0 - dt.timedelta(seconds=before), t0 + dt.timedelta(seconds=after)
    lv, desc, sol = code_info(d, e["code"])
    w(
        "### %s %s at %s (%s, %.0f s)"
        % (e["code"], desc, fmt_dt(t0), lv, (e["end"] - t0).total_seconds())
    )
    w("")
    if same:
        w(
            "Same moment: %s."
            % "; ".join(
                "%s %s at %s (%s, %.0f s)"
                % (
                    x["code"],
                    code_info(d, x["code"])[1],
                    fmt_t(x["start"]),
                    x.get("level") or code_info(d, x["code"])[0],
                    (x["end"] - x["start"]).total_seconds(),
                )
                for x in same
            )
        )
        w("")
    if e.get("source") == "nav_default":
        w(
            "_From nav_default's own active-code list: the code was still active at the end of the logs and came back "
            "after the RCS heartbeat had stopped reporting it (robot offline), so the fault inventory has no record of it here._"
        )
        w("")
    findings = []
    acts = sorted_actions(d, t0)
    af = action_finding(d, t0, acts)
    if af:
        findings.append(af)
    code = e["code"]
    hidden = hidden_code(d, t0) if code.startswith("QSH") else None
    if hidden:
        code = hidden[0]
        findings.append(
            "The fault behind it is **%s** %s: nav_default kept it out of its reports (%s), so only %s reached the RCS and "
            "nothing reached VOS." % (code, code_info(d, code)[1], hidden[4], e["code"])
        )
    fam = family(code, acts)
    floor = full or fam in ("position", "stop")  # position fixes and floor camera

    rows = nav_info_rows(d, a, b)
    fus_adds, fus_pubs, fus_stats, fus_events = fusion_window(
        d, a - dt.timedelta(seconds=10), b
    )
    cam_dec, cam_broken, cam_counts, cam_errs = (
        camera_window(d, a - dt.timedelta(seconds=10), b)
        if floor
        else ([], [], collections.Counter(), collections.Counter())
    )
    mcu_ev, mcu_cal = mcu_window(d, a, b)
    wr = (
        wheel_rows(d, t0 - dt.timedelta(seconds=30), t0 + dt.timedelta(seconds=2))
        if is_collision(code) or fam == "drive"
        else []
    )
    if fam == "drive":
        findings += drive_findings(d, t0, wr)
    elif fam == "charge":
        cf = charge_finding(d, next((x for x in acts if x[0] == "Charge"), None), t0)
        if cf:
            findings.append(cf)
    findings += load_findings(d, acts, t0, fam)
    nan = planner_nan(d)
    if (
        nan
        and code.startswith(("MOC0025", "NAV0200"))
        and t0 >= nan[0] - dt.timedelta(seconds=5)
    ):
        findings.append(
            "The planner's steering target has been corrupt (NaN) since %s (see the fault inventory): suspect it before "
            "an obstacle or the wheels." % fmt_dt(nan[0])
        )

    # --- localization specific heuristics
    if fam == "position" and (
        LOCALIZATION_HINT.search(desc or "") or code.startswith("MOC0023")
    ):
        last_ok = [x for x in cam_dec if x[0] <= t0]
        if last_ok:
            lo = last_ok[-1]
            findings.append(
                "Last successful QR decode before fault: id %d at %s (%.3f, %.3f, %.1f°), %.1f s before."
                % (
                    lo[1],
                    fmt_t(lo[0]),
                    lo[2],
                    lo[3],
                    lo[4],
                    (t0 - lo[0]).total_seconds(),
                )
            )
        near = [s for s in fus_stats if abs((s[0] - t0).total_seconds()) < 1.5]
        if near:
            mx = max(float(s[6]) for s in near)
            findings.append(
                "fusion_server dis_barcode (distance since last accepted QR) reached %.2f m around the fault."
                % mx
            )
        bro = [x for x in cam_broken if x[1] != 6]
        if bro:
            findings.append(
                "Camera flagged expected codes as not/poorly read: "
                + ", ".join(
                    "%d (status %d @%s)" % (x[2], x[1], fmt_t(x[0])) for x in bro
                )
                + ". Status 4/5 = expected code not decoded (meaning inferred). Open the frames (see Images) before calling it damaged."
            )
        if fus_adds and fus_pubs:
            la = [x for x in fus_adds if x[0] <= t0]
            if la:
                p0 = la[-1]
                seg = [p for p in fus_pubs if p0[0] <= p[0] <= t0]
                if seg:
                    dh = (seg[-1][3] - p0[4] + 180) % 360 - 180
                    dist = sum(
                        math.hypot(seg[i][1] - seg[i - 1][1], seg[i][2] - seg[i - 1][2])
                        for i in range(1, len(seg))
                    )
                    if abs(dh) > 45 and dist > 0.3:
                        findings.append(
                            "Robot turned %.0f° while driving %.2f m after the last accepted code (moving/arc turn with no QR fix). "
                            "Exit heading %.1f° (nearest axis error %.1f°). Compare with earlier passes that spin on a code."
                            % (dh, dist, seg[-1][3], ((seg[-1][3] + 45) % 90) - 45)
                        )
        nodes, curves = map_info(d)
        for c in curves:
            if t0 - dt.timedelta(seconds=25) <= c["t"] <= t0:
                p, n = node_at(nodes, c["e"][0], c["e"][1])
                if n is not None and not n["code"]:
                    s = suggest_code(nodes, p)
                    findings.append(
                        "The turn curve sent at %s, (%.3f, %.3f, %.0f°) -> (%.3f, %.3f, %.0f°) at %.1f m/s, ENDS on point %s which has NO code value in the map (barCode 0)%s: "
                        "no position fix at the end of the turn, where heading/lateral error is largest."
                        % (
                            fmt_t(c["t"]),
                            c["s"][0],
                            c["s"][1],
                            c["s"][2],
                            c["e"][0],
                            c["e"][1],
                            c["e"][2],
                            c["v"],
                            p,
                            "; neighbours suggest code %d" % s[0] if s else "",
                        )
                    )
        blank_rows = sorted({r["pt"] for r in rows if r["qr"] == 0 and r["t"] <= t0})
        if blank_rows:
            findings.append(
                "nav_info shows bar_code 0 (no code value) at point(s) %s just before the fault."
                % ", ".join(map(str, blank_rows))
            )
        slip = [x for x in mcu_ev if "DevLocationCheck" in x[1]]
        if slip:
            findings.append(
                "MCU DevLocationCheck wheel-vs-gyro mismatch warnings: %d (first %s) - possible wheel slip/skid or odometry fault."
                % (len(slip), fmt_t(slip[0][0]))
            )
        pe = [x for x in mcu_ev if "Pe position" in x[1]]
        if pe:
            findings.append(
                "MCU: '%s' at %s." % (pe[0][1].split("] ", 2)[-1][:90], fmt_t(pe[0][0]))
            )
        ids = sorted({x[2] for x in bro})
        if ids:
            hist = vision_history(d, ids)
            for i in ids:
                h = [
                    x
                    for x in hist.get(i, [])
                    if x[1]
                    and x[1] >= 90
                    and x[0]
                    and x[0] < t0 - dt.timedelta(seconds=60)
                ]
                if h:
                    xs, ys = [x[2] for x in h], [x[3] for x in h]
                    findings.append(
                        "Code %d WAS read before (%d reads in vision_record, last %s, robot at x=%.3f..%.3f y=%.3f..%.3f): code exists and is decodable."
                        % (
                            i,
                            len(h),
                            fmt_dt(h[-1][0]),
                            min(xs),
                            max(xs),
                            min(ys),
                            max(ys),
                        )
                    )
                else:
                    findings.append(
                        "Code %d has no earlier successful read in vision_record (history covers ~days): could be missing/damaged/misplaced, or simply never driven over."
                        % i
                    )
    # partial-code candidates in undecoded frames -> lateral offset of code vs robot (robot frame, left = +)
    imgs_all = (
        [x for x in image_index(d) if a <= x["t"] <= b and x["cam"] == "down"]
        if full or fam == "position"
        else []
    )
    last_dec_t = max([x[0] for x in cam_dec if x[0] <= t0] or [a])
    cand_lead = [
        x
        for x in imgs_all
        if x["status"] != 2
        and (x["camx"] or x["camy"])
        and last_dec_t + dt.timedelta(seconds=0.3)
        < x["t"]
        <= t0 + dt.timedelta(seconds=1)
    ]
    lats = []
    for x in cand_lead:
        h = math.radians(x["ryaw"])
        dx, dy = x["camx"] - x["rx"], x["camy"] - x["ry"]
        lats.append((-math.sin(h) * dx + math.cos(h) * dy) * 1000)
    if len(lats) >= 3:
        med = statistics.median(lats)
        same_side = sum(1 for v in lats if (v > 0) == (med > 0)) / len(lats)
        if abs(med) >= 40 and same_side >= 0.75:
            findings.append(
                "Undecoded frames show a partial code consistently %.0f mm to the robot's %s (median of %d frames, estimate). "
                "An intact code at the image edge means the robot passed off-centre (localization drift) or the code is misplaced; "
                "check vision_record history of those codes to tell which."
                % (abs(med), "left" if med > 0 else "right", len(lats))
            )
    # a measured obstacle right at the fault: 0.00 m is only the lidar data missing after a boot
    ob = [
        r
        for r in rows
        if r["obs"] and r["bd"] > 0 and -5 <= (r["t"] - t0).total_seconds() <= 1
    ]
    if ob:
        findings.append(
            "Obstacle avoidance active in %d snapshots at the fault (first %s, barrier_distance %.2f m)."
            % (len(ob), fmt_t(ob[0]["t"]), ob[0]["bd"])
        )
    if code == "MOC002515":
        for t, line in iter_window(
            d.files("mcu_logger/default.log"),
            t0 - dt.timedelta(seconds=3),
            t0 + dt.timedelta(seconds=0.5),
            carry=True,
        ):
            m = RX_TT_INPUT.search(line)
            if m:
                cx, cy, tx, ty = map(float, m.groups())
                findings.append(
                    "The MCU was %.2f m from its target point at %s (it stops at 0.50 m): robot (%.3f, %.3f), target "
                    "(%.3f, %.3f). A target near the path = the robot was held or pushed off it; one far away = a bad command."
                    % (math.hypot(cx - tx, cy - ty), fmt_t(t), cx, cy, tx, ty)
                )
                break

    # --- M100 obstacle EMC stop (MOC002520) / obstacle avoidance heuristics
    if code in ("MOC002520", "NAV020002", "NAV020003", "NAV020009"):
        num = r"(-?\d+(?:\.\d+)?)"
        rx_oa = re.compile(
            r"cur_speed: %s, cur_x: (-?\d+), cur_y: (-?\d+), agv_2_barrer_dis: %s, agv_2_stop_dis: %s, current_soft_acc_: %s, cur_speed_soft_dis: %s, barrier_y: %s, y_diff_dis: %s"
            % ((num,) * 7)
        )
        rx_bbox = re.compile(
            r"\[Area\] set end: bbox x=\[%s,%s\], y=\[%s,%s\]" % ((num,) * 4)
        )
        rx_ghost = re.compile(r"This Point Ghost Point: x=%s, y=%s" % (num, num))
        rx_fb = re.compile(r"Found Barrier: true, %s, %s" % (num, num))
        rx_rack = re.compile(
            r"load info rack type: (\w+), length: %s, width: %s" % (num, num)
        )
        oa_hit = None
        emc_t = None
        rack = None
        flush_throttled = False
        flush_archived = False
        # the rack size is logged when the move starts, often minutes before the fault
        for t, line in iter_window(
            d.nav("oa_detect_result"),
            t0 - dt.timedelta(minutes=5),
            t0 + dt.timedelta(seconds=3),
        ):
            if "load info rack type" in line and t <= t0:
                m = rx_rack.search(line)
                if m:
                    rack = (m.group(1), float(m.group(2)), float(m.group(3)))
                continue
            if t < t0 - dt.timedelta(seconds=5):
                continue
            m = rx_oa.search(line)
            if m and t <= t0 + dt.timedelta(seconds=1):
                oa_hit = (t, [float(g) for g in m.groups()])
            if "start emc stop" in line and emc_t is None:
                emc_t = t
            if "EMC flush dropped/throttled" in line:
                flush_throttled = True
        bbox = None
        first_ghost = None
        first_fb = None
        fb_stopped = []
        hits = (
            []
        )  # (t, x, y) of every ghost and Found Barrier point around the fault, robot frame
        # the live zone is set when the move starts (minutes before the fault) and stays until the next move
        for t, line in iter_window(d.nav("obstacle"), t0 - dt.timedelta(minutes=10), b):
            if "set end: bbox" in line:
                m = rx_bbox.search(line)
                if m and t <= t0 + dt.timedelta(seconds=0.5):
                    bb = tuple(float(g) for g in m.groups())
                    if any(
                        bb
                    ):  # an all-zero box clears the zone (e.g. after a stop): keep the last real one
                        bbox = bb
                continue
            if t < a - dt.timedelta(seconds=5):
                continue
            if t0 - dt.timedelta(seconds=2) <= t <= t0 + dt.timedelta(seconds=1):
                m = rx_ghost.search(line)
                if m:
                    pt = (t, float(m.group(1)), float(m.group(2)))
                    hits.append(pt)
                    if first_ghost is None:
                        first_ghost = pt
            m = rx_fb.search(line)
            if m and t0 - dt.timedelta(seconds=2) <= t <= b:
                pt = (t, float(m.group(1)), float(m.group(2)))
                hits.append(pt)
                if first_fb is None:
                    first_fb = pt
                if t >= t0 + dt.timedelta(seconds=0.5):
                    fb_stopped.append(pt)
            if "flush throttled, reason: EMC_STOP" in line:
                flush_throttled = True
            if "event archived:" in line and "EMC_STOP" in line:
                flush_archived = True
        # Follow the object that triggered the stop back to its first point: the last hit before the EMC
        # (at the strategy's barrier_y when logged; it is unsigned: 0.55 for a sensor point at y=-0.55), then
        # earlier hits that continue it (< 0.5 s gap; within 0.15 m sideways and 0.15 m + 1.5 m/s x gap ahead).
        first_hit = first_ghost or first_fb
        attached = None
        stop_t = (emc_t or t0) + dt.timedelta(seconds=0.1)
        pre = sorted(p for p in hits if p[0] <= stop_t)
        if oa_hit:
            pre = [p for p in pre if abs(abs(p[2]) - abs(oa_hit[1][7])) <= 0.10] or pre
        if pre:
            track = [pre[-1]]
            for p in reversed(pre[:-1]):
                q = track[0]
                gap = (q[0] - p[0]).total_seconds()
                if gap > 0.5:
                    break
                if abs(p[1] - q[1]) <= 0.15 + 1.5 * gap and abs(p[2] - q[2]) <= 0.15:
                    track.insert(0, p)
            first_hit = track[0]
            drove = (
                travel(wr, rows, track[0][0], track[-1][0]) if len(track) >= 3 else None
            )
            # a fixed object gets closer by the distance driven; one carried by the robot stays where it is
            if (
                drove is not None
                and drove >= 0.10
                and abs(track[-1][1] - track[0][1]) <= 0.05
            ):
                attached = (
                    track[0][0],
                    track[-1][0],
                    statistics.median(p[1] for p in track),
                    statistics.median(p[2] for p in track),
                    drove,
                    len(track),
                )
        if emc_t or oa_hit:
            if oa_hit:
                ot, vals = oa_hit
                v, cx, cy, bdis, sdis, sacc, softd, by, ydiff = vals
                findings.append(
                    "Obstacle avoidance strategy%s at %s: cur_speed=%.2f m/s, agv_2_barrer_dis=%.2f m, soft_dis=%.2f m (soft_acc=%.2f), agv_2_stop_dis=%.2f m%s, barrier_y=%.2f m (y_diff_dis=%.2f m)."
                    % (
                        " -> start emc stop" if emc_t else "",
                        fmt_t(emc_t or ot),
                        v,
                        bdis,
                        softd,
                        sacc,
                        sdis,
                        " (< 0 triggers EMC)" if sdis < 0 else "",
                        by,
                        ydiff,
                    )
                )
            elif emc_t:
                findings.append(
                    "Obstacle avoidance triggered start emc stop at %s (obstacle EMC, not e-stop button)."
                    % fmt_t(emc_t)
                )
        if bbox:
            findings.append(
                "Live obstacle bbox before fault: x=[%.2f, %.2f] m, y=[%.2f, %.2f] m%s."
                % (
                    bbox
                    + (
                        (
                            "; load: rack %s %.2f x %.2f m (half width %.3f m vs bbox half width %.3f m)"
                            % (
                                rack[0],
                                rack[1],
                                rack[2],
                                rack[2] / 2,
                                (bbox[3] - bbox[2]) / 2,
                            )
                            if rack
                            else ""
                        ),
                    )
                )
            )
        if attached:
            t1, t2, ax, ay, drove, n = attached
            findings.append(
                "The obstacle at x=%.2f m, y=%+.2f m kept its place in the robot frame (%d points, %s-%s) while the robot drove %.2f m "
                "-> it moves WITH the robot: its own load (a rack leg or overhang that shifted or twisted on the tray) or something "
                "hooked onto it, not an object on the floor. Look for a collision just before (wheel current imbalance below), and "
                "compare the up-camera frames before and after (playbook_obstacle.md, rack shifted by a collision)."
                % (ax, ay, n, fmt_t(t1), fmt_t(t2)[6:], drove)
            )
        elif (
            bbox
            and first_hit
            and oa_hit
            and oa_hit[1][0] > 0.3
            and first_hit[1] < bbox[1] - 1.5
        ):
            delay = (
                " (%.2f s before EMC)" % (emc_t - first_hit[0]).total_seconds()
                if emc_t and first_hit[0] <= emc_t
                else ""
            )
            findings.append(
                "First obstacle hit at x=%.2f m, y=%.2f m%s appeared well inside the %.2f m zone while moving -> entered from the side (dynamic object) rather than a static obstacle ahead."
                % (first_hit[1], first_hit[2], delay, bbox[1])
            )
        if len(fb_stopped) >= 4:
            xs, ys = [p[1] for p in fb_stopped], [p[2] for p in fb_stopped]
            if (max(xs) - min(xs)) > 0.25 or (max(ys) - min(ys)) > 0.25:
                findings.append(
                    "While stopped, Found Barrier moved across x=[%.2f, %.2f] m, y=[%.2f, %.2f] m (%d frames) -> moving object."
                    % (min(xs), max(xs), min(ys), max(ys), len(fb_stopped))
                )
        if flush_throttled:
            findings.append(
                "Obstacle point-cloud recording: EMC flush throttled%s (obstacle evidence may be missing or incomplete)."
                % (" (earlier frame batch archived)" if flush_archived else "")
            )
        for t, line in iter_window(
            d.nav("nav_default"),
            t0 - dt.timedelta(seconds=2),
            t0 + dt.timedelta(seconds=3),
        ):
            if "OBSEMC_NEED_RESET_LOCATION" in line:
                findings.append(
                    "nav_default raised OBSEMC_NEED_RESET_LOCATION at %s: localization invalidated after obstacle EMC stop; manual ResetError required."
                    % fmt_t(t)
                )
                break

    up_frames = []
    if is_collision(code) or fam == "drive":
        # one wheel pulling much harder than the other while both are set to the same speed
        imb = wheel_imbalance(
            wr, t0 - dt.timedelta(seconds=3), t0 + dt.timedelta(seconds=0.5)
        )
        if imb:
            side, t1, t2, cur = imb
            hi = [max(x) for x in cur]
            lo = [min(x) for x in cur]
            findings.append(
                "Wheel current imbalance while driving straight (both wheels set to the same speed): %s wheel %.1f-%.1f A vs "
                "%s %.1f-%.1f A for %.2f s (%s-%s, %d samples) -> a force dragging the robot's %s side: a scrape or collision "
                "(often above the lidar plane: rack, load or a guardrail), or the load catching on something. An off-centre "
                "heavy load also shifts current to one wheel while accelerating: compare earlier runs on the same segment "
                "(`actions.py <dump> --path <line_code>`). `axis.py <dump> %s +3 --axis wheel` shows it."
                % (
                    side,
                    min(hi),
                    max(hi),
                    "left" if side == "right" else "right",
                    min(lo),
                    max(lo),
                    (t2 - t1).total_seconds(),
                    fmt_t(t1),
                    fmt_t(t2)[6:],
                    len(cur),
                    side,
                    fmt_t(t1 - dt.timedelta(seconds=1)),
                )
            )
        # bumper / safety edge
        if code in ("MOC002521", "NAV060064", "NAV060065"):
            nd = scan_nav_default(d)
            edges = [
                (t, n, s)
                for t, n, s in nd["edges"]
                if t0 - dt.timedelta(seconds=5) <= t <= t0 + dt.timedelta(seconds=5)
                and re.match(r"EdgeTouched|EdgeRelease|C14_[56]", n)
            ]
            if edges:
                findings.append(
                    "Safety-edge signals around the fault: "
                    + ", ".join("%s %s %s" % (fmt_t(t), n, s) for t, n, s in edges[:8])
                    + ("" if len(edges) <= 8 else " ... (%d more)" % (len(edges) - 8))
                    + ". C14_6 = edge pressed (NAV060064), C14_5 = edge circuit open / connection fault (NAV060065)."
                )
            # speed when the edge was first pressed (the heartbeat episode starts later, after the stop)
            trig = next(
                (
                    t
                    for t, n, s in edges
                    if s == "Active" and n in ("EdgeTouched", "C14_6Act")
                ),
                t0,
            )
            near = [r for r in wr if trig - dt.timedelta(seconds=0.5) <= r[0] <= trig]
            if near:
                v = abs(near[-1][7] + near[-1][8]) / 2
                freed = next(
                    (
                        t
                        for t, n, _ in sorted(nd["edges"])
                        if n in ("EdgeRelease", "C14_6InAct")
                        and 0 < (t - trig).total_seconds() <= 10
                    ),
                    None,
                )
                pushed = moved_by_hand(rows, trig)
                if v < 0.02 and freed and pushed:
                    findings.append(
                        "The edge was pressed at %s while the robot stood still, let go %.1f s later, and the robot was moved "
                        "meanwhile (%s): something pushed into the robot (a person, a truck, another robot), not a strip that "
                        "stays pressed."
                        % (fmt_t(trig), (freed - trig).total_seconds(), pushed)
                    )
                elif v < 0.02 and freed:
                    findings.append(
                        "The edge was pressed at %s while the robot stood still, and let go %.1f s later: somebody touched it, or "
                        "the strip or its circuit is failing. See whether it comes back ('State at the end of the logs', "
                        "playbook_safety_edge.md)."
                        % (fmt_t(trig), (freed - trig).total_seconds())
                    )
                elif v < 0.02:
                    findings.append(
                        "The edge was pressed at %s while the robot stood still (wheel speed %.2f m/s): nothing drove into "
                        "anything then. Suspect a strip that stays pressed (deformed, pinched, internally shorted) or the edge "
                        "circuit; see playbook_safety_edge.md." % (fmt_t(trig), v)
                    )
                else:
                    findings.append(
                        "The edge was pressed at %s while driving at %.2f m/s (wheel speed): contact with something, often low "
                        "(below the lidar plane); whether it stays pressed afterwards is in 'State at the end of the logs' "
                        "(playbook_safety_edge.md)." % (fmt_t(trig), v)
                    )
        # up camera (rack QR on lift robots): last frame before and first after the fault, to compare the rack's pose
        ups = [x for x in image_index(d) if x["cam"] == "up" and fam != "drive"]
        bef = [x for x in ups if t0 - dt.timedelta(minutes=30) <= x["t"] <= t0][-1:]
        aft = [x for x in ups if t0 < x["t"] <= t0 + dt.timedelta(minutes=30)][:2]
        up_frames = [("before", x) for x in bef] + [("after", x) for x in aft]

    if code == "MOC002520":
        # MOC002520 is the MCU's e-stop, whatever pressed it: its first EMCIoCheck line says which
        for t, line in iter_window(
            d.files("mcu_logger/default.log"),
            t0 - dt.timedelta(seconds=3),
            t0 + dt.timedelta(seconds=1),
            carry=True,
        ):
            m = re.search(
                r"MotionControl estop (signal from \S+|from \S+) triggered", line
            )
            if m:
                src = m.group(1)
                findings.append(
                    "MCU e-stop source at %s: `MotionControl estop %s triggered` -> %s."
                    % (
                        fmt_t(t),
                        src,
                        (
                            "obstacle EMC sent by the planner"
                            if "planner" in src
                            else "an e-stop input (button, panel or safety circuit), not the obstacle detection"
                        ),
                    )
                )
                break

    if code == "MOC002224":
        for t, line in iter_window(
            d.nav("nav_default"),
            t0 - dt.timedelta(seconds=5),
            t0 + dt.timedelta(seconds=5),
        ):
            if "PowerSwitch InActive" in line:
                findings.append(
                    "nav_default logged PowerSwitch InActive at %s: MOC002224 here is a consequence of manual power-off, not a drive/supply fault."
                    % fmt_t(t)
                )
                break

    # where to start printing detail: a few seconds before the last good decode
    last_ok_t = max(
        [x[0] for x in cam_dec if x[0] <= t0] or [t0 - dt.timedelta(seconds=8)]
    )
    show_from = max(
        a, min(last_ok_t, t0 - dt.timedelta(seconds=4)) - dt.timedelta(seconds=3)
    )

    if findings:
        w("**Automated findings** (verify before concluding):")
        w("")
        for f in findings:
            w("- " + f)
        w("")
    if fam == "arm":
        arm_evidence(d, next(iter(acts), None), t0, w, code)
    elif fam == "remote":
        s = dt.timedelta(seconds=1)
        till = min(max(e["end"], plc_release(d, t0)) + 60 * s, t0 + 1200 * s)
        got = collect_signals(d, t0 - 5 * s, till, {"nav_default"}, False)
        print_signals(
            [r for r in got if RX_REMOTE_SIGNAL.search(r[2])],
            w,
            "Safety PLC, RESET (CE_BTN_4) and START (CE_BTN_5) from 5 s before to a minute after (a normal recovery is "
            "SafeStopSS1InAct, RESET, START):",
        )

    rows = [r for r in rows if r["t"] >= show_from]
    if rows:
        w(
            "nav_info timeline from %s (changes + 1 s heartbeat; `bar_code`/qr is the code the nav stack associates with the position, NOT proof it was decoded):"
            % fmt_t(show_from)
        )
        w("")
        w("```")
        for l in print_nav_rows(rows, 1.0, 70, collapse_still=True):
            w(l)
        w("```")
        w("")
    else:
        w(
            "_nav_info has no data for this window (only the current hour is usually collected)._"
        )
        w("")

    if not floor and fus_pubs:
        at = [p for p in fus_pubs if p[0] <= t0][-1:] or fus_pubs[:1]
        read = [x for x in fus_adds if x[0] <= t0][-1:]
        w(
            "Position: fusion (%.3f, %.3f, %.1f°) conf %d%s. Floor camera and position fixes left out for this kind of "
            "fault (`--full` prints them)."
            % (
                at[0][1:5]
                + (
                    (
                        ", last code %d read at %s" % (read[0][1], fmt_t(read[0][0]))
                        if read
                        else ""
                    ),
                )
            )
        )
        w("")
    elif fus_adds or fus_pubs:
        w("fusion_server (EKF):")
        w("")
        w("```")
        for f0, f1, n in runs([x for x in fus_adds if show_from <= x[0] <= b]):
            w(
                "%s-%s add barcode id %-6d x%-3d (%.3f, %.3f, %.1f°)"
                % (fmt_t(f0[0]), fmt_t(f1[0])[6:], f0[1], n, f0[2], f0[3], f0[4])
            )
        lastp, prevp, same = None, None, []
        for p in fus_pubs:
            if show_from <= p[0] <= b and (
                lastp is None or (p[0] - lastp).total_seconds() >= 0.5
            ):
                lastp = p[0]
                if (
                    prevp
                    and abs(p[1] - prevp[1]) < 0.005
                    and abs(p[2] - prevp[2]) < 0.005
                    and abs(p[3] - prevp[3]) < 0.3
                    and p[4] == prevp[4]
                ):
                    same.append(p[0])
                    continue
                if same:
                    w("   ... same pose x%d until %s" % (len(same), fmt_t(same[-1])))
                    same = []
                w(
                    "%s pub pose (%.3f, %.3f, %.1f°) conf %d"
                    % (fmt_t(p[0]), p[1], p[2], p[3], p[4])
                )
                prevp = p
        if same:
            w("   ... same pose x%d until %s" % (len(same), fmt_t(same[-1])))
        prevk = None
        for s in fus_stats:
            k = (s[1], s[4], s[5], s[8])
            if k != prevk:
                w(
                    "%s flags Manual=%s Scram=%s MissBarcode=%s CheckBarcodeMode=%s"
                    % (fmt_t(s[0]), s[1], s[4], s[5], s[8] or "-")
                )
                prevk = k
        for t, m in fus_events[:10]:
            w("%s %s" % (fmt_t(t), m))
        w("```")
        w("")

    if cam_dec or cam_broken or cam_counts:
        w(
            "camera_server_ipu (QR camera): decode_success=%d decode_failed=%d no_code=%d"
            % (
                cam_counts["decode_success"],
                cam_counts["decode_failed"],
                cam_counts["no_code"],
            )
        )
        w("")
        w("```")
        for f0, f1, n in runs([x for x in cam_dec if show_from <= x[0] <= b]):
            w(
                "%s-%s decoded id %-6d x%-3d robot (%.3f, %.3f, %.1f°)"
                % (fmt_t(f0[0]), fmt_t(f1[0])[6:], f0[1], n, f0[2], f0[3], f0[4])
            )
        for t, st, i in cam_broken:
            if show_from <= t <= b:
                w(
                    "%s barcode broken status %d id %d%s"
                    % (fmt_t(t), st, i, "" if st != 6 else " (6 = normal pass)")
                )
        for k, v in cam_errs.most_common(3):
            w("E x%d %s" % (v, k[:150]))
        w("```")
        w("")

    imgs = imgs_all
    if imgs:
        dec = [x for x in imgs if x["status"] == 2]
        cand = [x for x in imgs if x["status"] != 2 and (x["camx"] or x["camy"])]
        w(
            "Images: %d down-camera frames in window (%d decoded, %d undecoded with a partial candidate). Open these with the Read tool "
            "(intact code centred = read problem; intact code at the edge = robot off-centre; damaged/dirty = replace code), in `%s`:"
            % (len(imgs), len(dec), len(cand), os.path.dirname(imgs[0]["path"]))
        )
        w("")
        sel = []
        for t, st, i in cam_broken:
            if st != 6 and show_from <= t <= b and cand:
                best = min(cand, key=lambda x: abs((x["t"] - t).total_seconds()))
                if abs((best["t"] - t).total_seconds()) < 0.8 and best not in sel:
                    sel.append(best)
        if not sel:
            sel = [x for x in cand if x["t"] <= t0 + dt.timedelta(seconds=2)][-6:]
        for x in sel:
            w(
                "- %s robot (%.3f, %.3f, %.1f°) candidate (%.3f, %.3f) `%s`"
                % (
                    fmt_t(x["t"]),
                    x["rx"],
                    x["ry"],
                    x["ryaw"],
                    x["camx"],
                    x["camy"],
                    os.path.basename(x["path"]),
                )
            )
        okb = [x for x in dec if x["t"] <= t0][-1:]
        for x in okb:
            w(
                "- last decoded frame for comparison: id %d `%s`"
                % (x["id"], os.path.basename(x["path"]))
            )
        w("")

    if up_frames:
        w(
            "Up-camera (rack QR) frames before and after the fault. Open both: a rack that moved or turned on the tray "
            "(code off-centre or at an angle, or not decoded after) means the load was hit or caught:"
        )
        w("")
        for when, x in up_frames:
            w(
                "- %s: %s st=%d id=%s `%s`"
                % (when, fmt_dt(x["t"]), x["status"], x["id"] or "-", x["path"])
            )
        w("")

    mcu_ev = [
        x
        for x in mcu_ev
        if not noise_tag(norm_msg(x[1])) and not RX_MCU_DULL.search(x[1])
    ]
    if mcu_ev:
        w("mcu_logger (motion controller):")
        w("")
        w("```")
        cnt = collections.Counter()
        for t, m in mcu_ev:
            k = norm_msg(m)
            cnt[k] += 1
            if cnt[k] <= 3:
                w("%s %s" % (fmt_t(t), m[:200]))
        for k, v in cnt.items():
            if v > 3:
                w("   (x%d) %s" % (v, k[:150]))
        w("```")
        w("")

    # other modules in a narrower window
    ctx = []
    for label, globs in (
        (
            "nav_default",
            ["nav_process/nav_default_gz/*.gz", "nav_process/nav_default.log"],
        ),
        (
            "planner_control",
            ["nav_process/planner_control_gz/*.gz", "nav_process/planner_control.log"],
        ),
        ("nav_client/debug", ["nav_client/debug/*.log"]),
        (
            "remote_control",
            ["nav_process/remote_control_gz/*.gz", "nav_process/remote_control.log"],
        ),
        (
            "nav_client",
            [
                "nav_client/ctx/*.log",
                "nav_client/nav_com/*.log",
                "nav_client/system_tcp/*.log",
            ],
        ),
    ):
        cnt = collections.Counter()
        first = {}
        a2 = e["end"] + dt.timedelta(seconds=15)
        files = (
            [f for g in globs for f in hour_files(d, g, a, a2)]
            if label == "nav_client"
            else d.files(*globs)
        )
        for t, line in iter_window(files, a, a2):
            if label == "nav_default" and not re.search(r"\[(error|warning)\]", line):
                continue
            if label == "planner_control" and not re.search(
                r"\[(error|warning)\]|manual control", line
            ):
                continue
            if label == "nav_client":
                # warnings and errors, and the check before going online (the reason for a QSH000001)
                if not (
                    re.match(r"[EW]\d{8} ", line) or "registration_check.py" in line
                ):
                    continue
                k = (
                    line[0] + " " + norm_msg(line)
                    if line[0] in "EW"
                    else norm_msg(line)
                )
                if noise_tag(k):
                    continue
                cnt[k] += 1
                first.setdefault(k, t)
                continue
            k = norm_msg(line)
            if noise_tag(k):
                continue
            cnt[k] += 1
            first.setdefault(k, t)
        for k, v in sorted(cnt.items(), key=lambda kv: first[kv[0]])[:8]:
            ctx.append("%s %-16s x%-4d %s" % (fmt_t(first[k]), label, v, k[:160]))
    if ctx:
        w("Other modules (fault start -> recovery):")
        w("")
        w("```")
        for l in ctx:
            w(l)
        w("```")
        w("")


# --------------------------------------------------------------------------- main


def pick_episodes(d, deep, active, args, eps=None):
    """The episodes to deep-dive and the ones left out. --at: those around the given times, of any level
    (eps). Otherwise the latest ones (the incident that made someone pull the logs is usually the last
    one before collection; the heartbeat can hold days of older faults), plus the latest episode of
    each code still active at the end of the logs. Returned in time order."""
    if args.at:
        ats = [d.parse_when(x) for x in args.at]
        pick = [
            e
            for e in (eps or deep)
            if any(
                e["start"] - dt.timedelta(seconds=60)
                <= x
                <= e["end"] + dt.timedelta(seconds=60)
                for x in ats
            )
        ]
    else:
        latest = sorted(deep, key=lambda e: e["start"], reverse=True)
        pick = latest[: args.max_episodes]
        for c in active:
            last = next((e for e in latest if e["code"] == c), None)
            if last and last not in pick:
                pick.append(last)
    pick.sort(key=lambda e: e["start"])
    return pick, [e for e in deep if e not in pick]


def last_added(errsets, code):
    """When `code` last entered the robot's active-code list (nav_default)."""
    t_add, prev = None, set()
    for t, cs in errsets:
        if code in cs and code not in prev:
            t_add = t
        prev = cs
    return t_add


def nav_default_episodes(d, eps, active):
    """Codes still active at the end whose latest appearance in nav_default's own list came after the
    heartbeat stopped reporting them (robot offline): an episode from that appearance, so the end of
    the logs gets a deep-dive too."""
    nd = scan_nav_default(d)
    out = []
    for c in sorted(active):
        t_add = last_added(nd["errsets"], c)
        hb_end = max(
            [e["end"] for e in eps if e["code"] == c] or [None],
            key=lambda x: x or dt.datetime.min,
        )
        if t_add and (hb_end is None or t_add > hb_end + dt.timedelta(seconds=60)):
            out.append(
                {
                    "code": c,
                    "start": t_add,
                    "end": nd["last"],
                    "n": 0,
                    "level": code_info(d, c)[0],
                    "source": "nav_default",
                }
            )
    return out


def same_moment(pick, within_s=2.0):
    """Episodes that start within `within_s` of each other share one deep-dive (NAV070021 + QSH000008):
    lists of episodes, the first one the main code (a QSH code, nav_client's generic report, last).
    """
    groups = []
    for e in sorted(pick, key=lambda e: e["start"]):
        if groups and (e["start"] - groups[-1][0]["start"]).total_seconds() <= within_s:
            groups[-1].append(e)
        else:
            groups.append([e])
    return [
        sorted(g, key=lambda e: (e["code"].startswith("QSH"), e["start"]))
        for g in groups
    ]


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("dump")
    ap.add_argument(
        "--out",
        help="write the markdown here instead of printing it (folders are created)",
    )
    ap.add_argument(
        "--before", type=int, default=20, help="seconds before each fault to analyse"
    )
    ap.add_argument("--after", type=int, default=10)
    ap.add_argument(
        "--max-episodes",
        type=int,
        default=6,
        help="deep-dive the N latest episodes (err-level, or warn lasting >= 60 s; default 6)",
    )
    ap.add_argument(
        "--at",
        action="append",
        metavar="TIME",
        help='deep-dive the episodes around this time instead ("HH:MM:SS" or "YYYY-MM-DD HH:MM:SS"; repeatable)',
    )
    ap.add_argument(
        "--top", type=int, default=8, help="patterns per module in the error section"
    )
    ap.add_argument(
        "--no-errors", action="store_true", help="skip the slow per-module pattern scan"
    )
    ap.add_argument(
        "--full",
        action="store_true",
        help="floor camera and position fixes in every deep-dive, not only where they matter",
    )
    args = ap.parse_args()
    out_fh = None
    if args.out:  # fail now, not after a minute of reading logs
        try:
            os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
            out_fh = open(args.out, "w", encoding="utf-8")
        except OSError as ex:
            sys.stderr.write(
                "[warn] cannot write --out %s (%s); printing the report instead\n"
                % (args.out, ex)
            )
    d = Dump(args.dump)
    if d.collected:
        DEFAULT_YEAR[0] = d.collected.year
    lines = []
    w = lines.append
    section_header(d, w)
    section_coverage(d, w)
    coverage_end = len(lines)
    eps, stalls = section_faults(d, w)
    active = section_end_state(d, w, eps)
    # err-level episodes, and warn-level ones that lasted a minute or more (a robot left standing)
    deep = [
        e
        for e in eps
        if e.get("level") == "err"
        or (e["end"] - e["start"]).total_seconds() >= LONG_WARN_S
    ] or eps
    extra = nav_default_episodes(d, eps, active) if d.nav("nav_default") else []
    deep = sorted(deep + extra, key=lambda e: e["start"])
    if deep or stalls:
        w("## Fault deep-dives")
        w("")
        if stalls:
            w("### Silent stalls (no error code)")
            w("")
            print_stalls(stalls, w)
        if deep:
            pick, rest = pick_episodes(d, deep, active, args, eps + extra)
            if rest:
                groups = collections.defaultdict(list)
                for e in rest:
                    groups[e["code"]].append(e["start"])
                w(
                    "_Deep-dives for %d of %d episodes (err-level, or warn lasting >= %d s; %s). Not shown: %s. If the incident you are after is one of "
                    "these (e.g. the dump was pulled days later), rerun with `--at HH:MM:SS`, or use timeline.py / mcu.py / images.py._"
                    % (
                        len(pick),
                        len(deep),
                        LONG_WARN_S,
                        (
                            "around --at"
                            if args.at
                            else "the latest, nearest the collection"
                        ),
                        "; ".join(
                            "%s x%d %s"
                            % (
                                c,
                                len(ts),
                                (
                                    fmt_dt(ts[0])
                                    if len(ts) == 1
                                    else "%s .. %s" % (fmt_dt(ts[0]), fmt_dt(ts[-1]))
                                ),
                            )
                            for c, ts in sorted(groups.items(), key=lambda kv: kv[1][0])
                        ),
                    )
                )
                w("")
            for group in same_moment(pick):
                analyze_episode(
                    d, group[0], w, args.before, args.after, group[1:], args.full
                )
    section_qr_health(d, w)
    section_map(d, w)
    if not args.no_errors:
        section_errors(d, w, args.top)
    lines[coverage_end:coverage_end] = damaged_note(
        d
    )  # damage is found while reading, so add it last
    text = "\n".join(lines) + "\n"
    if out_fh:
        with out_fh:
            out_fh.write(text)
        print("Report written to", os.path.abspath(args.out), "(%d lines)" % len(lines))
    else:
        print(text)


if __name__ == "__main__":
    main()
