#!/usr/bin/env python3
"""Triage report for a Quicktron log dump (markdown): robot and versions, data coverage,
fault inventory with vendor descriptions and solutions, an automated deep-dive per err-level
episode, QR/camera health, map integrity and per-module error patterns.

    python -I report.py <dump> [--out report.md] [--no-errors] [--max-episodes 6]

<dump> may be the outer folder (<ip>_<yymmddhhmmss>, holds params-v9.json) or the inner one
(holds nav_client/, nav_process/ ...). Takes ~20-60 s; --no-errors skips the slowest part.
"""
import os
import sys

sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # python -I leaves this folder off sys.path

import argparse
import collections
import datetime as dt
import math
import re
import statistics

from agvcommon import (DAMAGED, DEFAULT_YEAR, Dump, code_info, first_last_ts, fmt_dt, fmt_t, iter_window,
                       noise_tag, norm_msg, open_text, parse_ts, runs, tail_lines)
from errors import section_errors
from images import image_index
from mcu import mcu_window
from qr import camera_window, map_info, node_at, section_map, section_qr_health, suggest_code, vision_history
from stall import find_stalls, print_stalls
from timeline import fusion_window, nav_info_rows, print_nav_rows

# --------------------------------------------------------------------------- fault sources


def heartbeat_codes(d):
    """(ts, code) for every heartbeat line that carries a non-empty error code."""
    rx = re.compile(r"'code': '([A-Z]{2,5}\d{3,8})'")
    out = []
    for f in d.files("nav_client/system_pd_heartbeat/*.log"):
        with open_text(f) as fh:
            for line in fh:
                if "'errorCodes'" not in line or "'code': ''" in line and line.count("'code'") == 1:
                    continue
                codes = rx.findall(line)
                if codes:
                    t = parse_ts(line)
                    for c in sorted(set(codes)):  # sorted: set order changes between runs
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


def other_faults(d):
    """MCU PushError, nav_default 'add error', pm2 report_fault records."""
    res = []
    for f in d.files("mcu_logger/default.log"):
        last = None
        with open_text(f) as fh:
            for line in fh:
                t = parse_ts(line)
                if t:
                    last = t
                if "PushError" in line:
                    m = re.search(r"new err:0x([0-9a-fA-F]+)", line)
                    if m:
                        h = m.group(1).upper()
                        res.append((last, "MCU PushError 0x%s (-> MOC%s?)" % (h, h.zfill(6))))
    for t, line in iter_window(d.files("nav_process/nav_default_gz/*.gz", "nav_process/nav_default.log"),
                               dt.datetime(2000, 1, 1), dt.datetime(2100, 1, 1)):
        m = re.search(r"add error:([A-Z]+\d+) to cache", line)
        if m:
            res.append((t, "nav_default add error " + m.group(1)))
    for f in d.files("nav_client/pm2_agent*/*.log"):
        with open_text(f) as fh:
            for line in fh:
                if "report_fault" not in line or '"report_fault_details"' not in line:
                    continue
                t = parse_ts(line)
                codes = sorted(set(re.findall(r'"code":"([A-Z]+\d+)"', line)))
                m1 = re.search(r'"start_time":(\d+)', line)
                m2 = re.search(r'"duration":([\d.]+)', line)
                mx = re.search(r'"agv_x":(-?\d+),"agv_y":(-?\d+)', line)
                st = fmt_t(d.unix_to_local(int(m1.group(1)))) if m1 else "?"
                res.append((t, "pm2 report_fault %s start=%s dur=%ss at=(%s)" % (",".join(codes), st,
                            m2.group(1) if m2 else "?", "%.3f,%.3f" % (int(mx.group(1)) / 1000, int(mx.group(2)) / 1000) if mx else "?")))
    res.sort(key=lambda r: r[0] or dt.datetime.min)
    return res


# --------------------------------------------------------------------------- sections

LOCALIZATION_HINT = re.compile(r"position|location|locat|confidence|barcode|QR|lost", re.I)


def section_header(d, w):
    w("# AGV log diagnosis: %s" % d.ip)
    w("")
    w("- Dump: `%s`" % d.inner)
    w("- Collected (folder name): %s   |   log time offset: UTC%+g h" % (fmt_dt(d.collected), d.offset_h))
    if d.requested and d.requested != d.collected:
        w("- Asked for (outer folder): %s (requester clock, not robot clock)" % fmt_dt(d.requested))
    for name in ("uptime.log", "uname.log"):
        f = os.path.join(d.outer, name)
        if os.path.isfile(f):
            w("- %s: `%s`" % (name, open(f, encoding="utf-8", errors="replace").read().strip()[:160]))
    f = os.path.join(d.outer, "last_reboot.log")
    if os.path.isfile(f):
        lines = [l.strip() for l in open(f, encoding="utf-8", errors="replace") if l.startswith("reboot")]
        w("- Reboots in wtmp: %d (latest: %s)" % (len(lines), lines[0][40:].strip() if lines else "-"))
    for line in reversed(tail_lines(d.p("nav_process", "nav_hmi.log"), 3)) if os.path.isfile(d.p("nav_process", "nav_hmi.log")) else []:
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
        rows = [l.strip().split(",") for l in open(f, encoding="utf-8", errors="replace")][1:]
        keep = [r for r in rows if r and r[0] in ("nav_client", "nav_process", "camera_server_ipu", "fusion_server", "lower_computer", "FlashHoldMC")]
        if keep:
            w("- Versions: " + "; ".join("%s=%s" % (r[0], r[1]) for r in keep))
    w("")


COVERAGE = [
    ("nav_client/system_pd_heartbeat", ["nav_client/system_pd_heartbeat/*.log"], "RCS heartbeat: pose, errorCodes, battery (0.1-0.2 s)"),
    ("nav_client/nav_info", ["nav_client/nav_info/*.log"], "full robot context snapshots: QR, confidence, speed, errors (~0.1 s)"),
    ("nav_client/agv_location", ["nav_client/agv_location/*.log"], "pose only (0.1 s)"),
    ("nav_client/pm2_agent", ["nav_client/pm2_agent*/*.log"], "ops agent: report_fault records, remote control"),
    ("nav_process/nav_hmi", ["nav_process/nav_hmi_gz/*.gz", "nav_process/nav_hmi.log"], "HMI JSON incl. FaultCode, obstacle flags"),
    ("nav_process/nav_default", ["nav_process/nav_default_gz/*.gz", "nav_process/nav_default.log"], "navigation core"),
    ("nav_process/planner_control", ["nav_process/planner_control_gz/*.gz", "nav_process/planner_control.log"], "trajectory / manual control"),
    ("nav_process/obstacle", ["nav_process/obstacle_gz/*.gz", "nav_process/obstacle.log"], "obstacle sensors pipeline"),
    ("nav_process/oa_detect_result", ["nav_process/oa_detect_result_gz/*.gz", "nav_process/oa_detect_result.log"], "obstacle-avoidance status"),
    ("nav_process/vision_record", ["nav_process/vision_record_gz/*.gz", "nav_process/vision_record.log"], "QR reads history (~1 Hz, days)"),
    ("nav_process/nav_qcan", ["nav_process/nav_qcan_gz/*.gz", "nav_process/nav_qcan.log"], "CAN panel I/O"),
    ("fusion_server", ["fusion_server/fusion_server_gz/*.gz", "fusion_server/previous.log", "fusion_server/latest.log", "fusion_server/default.log", "fusion_server/error.log"], "EKF localization: barcode adds, conf, dis_barcode"),
    ("camera_server_ipu", ["camera_server_ipu/info_gz/*.gz", "camera_server_ipu/info.log"], "QR camera decode events, 'barcode broken'"),
    ("mcu_logger", ["mcu_logger/default.log"], "motion controller: errors, odometry vs gyro, QR fusion"),
    ("lidar_driver/h100", ["lidar_driver/h100.log"], "lidar fps stats"),
]


def section_coverage(d, w):
    w("## Data coverage")
    w("")
    w("| log | first | last | files | MB | content |")
    w("|---|---|---|---|---|---|")
    for name, globs, what in COVERAGE:
        fs = d.files(*globs)
        if not fs:
            w("| %s | - | - | 0 | 0 | **missing/empty** (%s) |" % (name, what))
            continue
        a, b = first_last_ts(fs)
        mb = sum(os.path.getsize(f) for f in fs) / 1e6
        w("| %s | %s | %s | %d | %.1f | %s |" % (name, fmt_dt(a), fmt_dt(b), len(fs), mb, what))
    imgs = image_index(d)
    if imgs:
        w("| camera images | %s | %s | %d | - | down/up camera frames (file name = pose + barcode) |" % (fmt_dt(imgs[0]["t"]), fmt_dt(imgs[-1]["t"]), len(imgs)))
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
                        large.append((os.path.relpath(fp, d.inner).replace("\\", "/"), sz / 1e6))
            if total == 0:
                empty.append(sub)
    if empty:
        w("")
        w("Empty modules in this dump: " + ", ".join(empty))
    if large:
        w("")
        w("Large unrotated log files (> 200 MB): " + ", ".join("`%s` (%.0f MB)" % x for x in sorted(large, key=lambda x: -x[1])))
    w("")


def damaged_note(d):
    """Lines for the .gz files found damaged while the report read them (see agvcommon.DAMAGED)."""
    if not DAMAGED:
        return []
    out = ["Damaged .gz files (truncated or corrupt; read up to the damage, the rest of the file is lost):", ""]
    out += ["- `%s` (%s)" % (os.path.relpath(p, d.inner), e) for p, e in sorted(DAMAGED.items())]
    out.append("")
    return out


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
    if not eps and not stalls:
        w("No error codes found in %s." % src)
    else:
        w("Source: %s (episodes = same code with < 10 s gaps)%s" % (
            src, "; plus silent stalls from nav_default" if stalls else ""))
        w("")
        w("| start | end | dur s | code | level | description |")
        w("|---|---|---|---|---|---|")
        rows_tbl = []
        for e in eps:
            lv, desc, _ = code_info(d, e["code"])
            e["level"] = lv
            rows_tbl.append((e["start"], e["end"], (e["end"] - e["start"]).total_seconds(), e["code"], lv, desc))
        for s in stalls:
            rows_tbl.append((s["from"], s["to"], s["seconds"], "STALL", "err",
                             "Silent stall: standing %.0f s while action %s ran (no error code)" % (s["seconds"], s["action"])))
        rows_tbl.sort(key=lambda r: r[0])
        for st, en, dur, code, lv, desc in rows_tbl:
            w("| %s | %s | %.1f | %s | %s | %s |" % (fmt_dt(st), fmt_t(en), dur, code, lv, desc))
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
    w("")
    return eps, stalls


def analyze_episode(d, e, w, before=20, after=10):
    t0 = e["start"]
    a, b = t0 - dt.timedelta(seconds=before), t0 + dt.timedelta(seconds=after)
    lv, desc, sol = code_info(d, e["code"])
    w("### %s %s at %s (%s, %.0f s)" % (e["code"], desc, fmt_dt(t0), lv, (e["end"] - t0).total_seconds()))
    w("")
    findings = []

    rows = nav_info_rows(d, a, b)
    fus_adds, fus_pubs, fus_stats, fus_events = fusion_window(d, a - dt.timedelta(seconds=10), b)
    cam_dec, cam_broken, cam_counts, cam_errs = camera_window(d, a - dt.timedelta(seconds=10), b)
    mcu_ev, mcu_cal = mcu_window(d, a, b)

    # --- localization specific heuristics
    if LOCALIZATION_HINT.search(desc or "") or e["code"].startswith("MOC0023"):
        last_ok = [x for x in cam_dec if x[0] <= t0]
        if last_ok:
            lo = last_ok[-1]
            findings.append("Last successful QR decode before fault: id %d at %s (%.3f, %.3f, %.1f°), %.1f s before." % (
                lo[1], fmt_t(lo[0]), lo[2], lo[3], lo[4], (t0 - lo[0]).total_seconds()))
        near = [s for s in fus_stats if abs((s[0] - t0).total_seconds()) < 1.5]
        if near:
            mx = max(float(s[6]) for s in near)
            findings.append("fusion_server dis_barcode (distance since last accepted QR) reached %.2f m around the fault." % mx)
        bro = [x for x in cam_broken if x[1] != 6]
        if bro:
            findings.append("Camera flagged expected codes as not/poorly read: " + ", ".join(
                "%d (status %d @%s)" % (x[2], x[1], fmt_t(x[0])) for x in bro) +
                ". Status 4/5 = expected code not decoded (meaning inferred). Open the frames (see Images) before calling it damaged.")
        if fus_adds and fus_pubs:
            la = [x for x in fus_adds if x[0] <= t0]
            if la:
                p0 = la[-1]
                seg = [p for p in fus_pubs if p0[0] <= p[0] <= t0]
                if seg:
                    dh = (seg[-1][3] - p0[4] + 180) % 360 - 180
                    dist = sum(math.hypot(seg[i][1] - seg[i - 1][1], seg[i][2] - seg[i - 1][2]) for i in range(1, len(seg)))
                    if abs(dh) > 45 and dist > 0.3:
                        findings.append("Robot turned %.0f° while driving %.2f m after the last accepted code (moving/arc turn with no QR fix). "
                                        "Exit heading %.1f° (nearest axis error %.1f°). Compare with earlier passes that spin on a code." % (
                                            dh, dist, seg[-1][3], ((seg[-1][3] + 45) % 90) - 45))
        nodes, curves = map_info(d)
        for c in curves:
            if t0 - dt.timedelta(seconds=25) <= c["t"] <= t0:
                p, n = node_at(nodes, c["e"][0], c["e"][1])
                if n is not None and not n["code"]:
                    s = suggest_code(nodes, p)
                    findings.append("The turn curve sent at %s, (%.3f, %.3f, %.0f°) -> (%.3f, %.3f, %.0f°) at %.1f m/s, ENDS on point %s which has NO code value in the map (barCode 0)%s: "
                                    "no position fix at the end of the turn, where heading/lateral error is largest." % (
                                        fmt_t(c["t"]), c["s"][0], c["s"][1], c["s"][2], c["e"][0], c["e"][1], c["e"][2], c["v"], p,
                                        "; neighbours suggest code %d" % s[0] if s else ""))
        blank_rows = sorted({r["pt"] for r in rows if r["qr"] == 0 and r["t"] <= t0})
        if blank_rows:
            findings.append("nav_info shows bar_code 0 (no code value) at point(s) %s just before the fault." % ", ".join(map(str, blank_rows)))
        slip = [x for x in mcu_ev if "DevLocationCheck" in x[1]]
        if slip:
            findings.append("MCU DevLocationCheck wheel-vs-gyro mismatch warnings: %d (first %s) - possible wheel slip/skid or odometry fault." % (
                len(slip), fmt_t(slip[0][0])))
        pe = [x for x in mcu_ev if "Pe position" in x[1]]
        if pe:
            findings.append("MCU: '%s' at %s." % (pe[0][1].split("] ", 2)[-1][:90], fmt_t(pe[0][0])))
        ids = sorted({x[2] for x in bro})
        if ids:
            hist = vision_history(d, ids)
            for i in ids:
                h = [x for x in hist.get(i, []) if x[1] and x[1] >= 90 and x[0] and x[0] < t0 - dt.timedelta(seconds=60)]
                if h:
                    xs, ys = [x[2] for x in h], [x[3] for x in h]
                    findings.append("Code %d WAS read before (%d reads in vision_record, last %s, robot at x=%.3f..%.3f y=%.3f..%.3f): code exists and is decodable." % (
                        i, len(h), fmt_dt(h[-1][0]), min(xs), max(xs), min(ys), max(ys)))
                else:
                    findings.append("Code %d has no earlier successful read in vision_record (history covers ~days): could be missing/damaged/misplaced, or simply never driven over." % i)
    # partial-code candidates in undecoded frames -> lateral offset of code vs robot (robot frame, left = +)
    imgs_all = [x for x in image_index(d) if a <= x["t"] <= b and x["cam"] == "down"]
    last_dec_t = max([x[0] for x in cam_dec if x[0] <= t0] or [a])
    cand_lead = [x for x in imgs_all if x["status"] != 2 and (x["camx"] or x["camy"])
                 and last_dec_t + dt.timedelta(seconds=0.3) < x["t"] <= t0 + dt.timedelta(seconds=1)]
    lats = []
    for x in cand_lead:
        h = math.radians(x["ryaw"])
        dx, dy = x["camx"] - x["rx"], x["camy"] - x["ry"]
        lats.append((-math.sin(h) * dx + math.cos(h) * dy) * 1000)
    if len(lats) >= 3:
        med = statistics.median(lats)
        same_side = sum(1 for v in lats if (v > 0) == (med > 0)) / len(lats)
        if abs(med) >= 40 and same_side >= 0.75:
            findings.append("Undecoded frames show a partial code consistently %.0f mm to the robot's %s (median of %d frames, estimate). "
                            "An intact code at the image edge means the robot passed off-centre (localization drift) or the code is misplaced; "
                            "check vision_record history of those codes to tell which." % (abs(med), "left" if med > 0 else "right", len(lats)))
    if any(r["obs"] for r in rows):
        ob = [r for r in rows if r["obs"]]
        findings.append("Obstacle avoidance active in %d snapshots (first %s, barrier_distance %.2f m)." % (len(ob), fmt_t(ob[0]["t"]), ob[0]["bd"]))

    # --- M100 obstacle EMC stop (MOC002520) / obstacle avoidance heuristics
    if e["code"] in ("MOC002520", "NAV020002", "NAV020003", "NAV020009"):
        num = r"(-?\d+(?:\.\d+)?)"
        rx_oa = re.compile(r"cur_speed: %s, cur_x: (-?\d+), cur_y: (-?\d+), agv_2_barrer_dis: %s, agv_2_stop_dis: %s, current_soft_acc_: %s, cur_speed_soft_dis: %s, barrier_y: %s, y_diff_dis: %s" % ((num,) * 7))
        rx_bbox = re.compile(r"\[Area\] set end: bbox x=\[%s,%s\], y=\[%s,%s\]" % ((num,) * 4))
        rx_ghost = re.compile(r"This Point Ghost Point: x=%s, y=%s" % (num, num))
        rx_fb = re.compile(r"Found Barrier: true, %s, %s" % (num, num))
        oa_hit = None
        emc_t = None
        flush_throttled = False
        flush_archived = False
        for t, line in iter_window(d.nav("oa_detect_result"), t0 - dt.timedelta(seconds=5), t0 + dt.timedelta(seconds=3)):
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
        for t, line in iter_window(d.nav("obstacle"), a - dt.timedelta(seconds=5), b):
            m = rx_bbox.search(line)
            if m and t <= t0 + dt.timedelta(seconds=0.5):
                bbox = tuple(float(g) for g in m.groups())
            if first_ghost is None and t0 - dt.timedelta(seconds=2) <= t <= t0 + dt.timedelta(seconds=1):
                m = rx_ghost.search(line)
                if m:
                    first_ghost = (t, float(m.group(1)), float(m.group(2)))
            m = rx_fb.search(line)
            if m and t0 - dt.timedelta(seconds=2) <= t <= b:
                pt = (t, float(m.group(1)), float(m.group(2)))
                if first_fb is None:
                    first_fb = pt
                if t >= t0 + dt.timedelta(seconds=0.5):
                    fb_stopped.append(pt)
            if "flush throttled, reason: EMC_STOP" in line:
                flush_throttled = True
            if "event archived:" in line and "EMC_STOP" in line:
                flush_archived = True
        if emc_t or oa_hit:
            if oa_hit:
                ot, vals = oa_hit
                v, cx, cy, bdis, sdis, sacc, softd, by, ydiff = vals
                findings.append("Obstacle avoidance strategy%s at %s: cur_speed=%.2f m/s, agv_2_barrer_dis=%.2f m, soft_dis=%.2f m (soft_acc=%.2f), agv_2_stop_dis=%.2f m%s, barrier_y=%.2f m (y_diff_dis=%.2f m)." % (
                    " -> start emc stop" if emc_t else "", fmt_t(emc_t or ot), v, bdis, softd, sacc, sdis,
                    " (< 0 triggers EMC)" if sdis < 0 else "", by, ydiff))
            elif emc_t:
                findings.append("Obstacle avoidance triggered start emc stop at %s (obstacle EMC, not e-stop button)." % fmt_t(emc_t))
        if bbox:
            findings.append("Live obstacle bbox before fault: x=[%.2f, %.2f] m, y=[%.2f, %.2f] m." % bbox)
            first_hit = first_ghost or first_fb
            if first_hit and oa_hit and oa_hit[1][0] > 0.3 and first_hit[1] < bbox[1] - 1.5:
                delay = " (%.2f s before EMC)" % (emc_t - first_hit[0]).total_seconds() if emc_t and first_hit[0] <= emc_t else ""
                findings.append("First obstacle hit at x=%.2f m, y=%.2f m%s appeared well inside the %.2f m zone while moving -> entered from the side (dynamic object) rather than a static obstacle ahead." % (
                    first_hit[1], first_hit[2], delay, bbox[1]))
        if len(fb_stopped) >= 4:
            xs, ys = [p[1] for p in fb_stopped], [p[2] for p in fb_stopped]
            if (max(xs) - min(xs)) > 0.25 or (max(ys) - min(ys)) > 0.25:
                findings.append("While stopped, Found Barrier moved across x=[%.2f, %.2f] m, y=[%.2f, %.2f] m (%d frames) -> moving object." % (
                    min(xs), max(xs), min(ys), max(ys), len(fb_stopped)))
        if flush_throttled:
            findings.append("Obstacle point-cloud recording: EMC flush throttled%s (obstacle evidence may be missing or incomplete)." % (
                " (earlier frame batch archived)" if flush_archived else ""))
        for t, line in iter_window(d.nav("nav_default"), t0 - dt.timedelta(seconds=2), t0 + dt.timedelta(seconds=3)):
            if "OBSEMC_NEED_RESET_LOCATION" in line:
                findings.append("nav_default raised OBSEMC_NEED_RESET_LOCATION at %s: localization invalidated after obstacle EMC stop; manual ResetError required." % fmt_t(t))
                break

    if e["code"] == "MOC002224":
        for t, line in iter_window(d.nav("nav_default"), t0 - dt.timedelta(seconds=5), t0 + dt.timedelta(seconds=5)):
            if "PowerSwitch InActive" in line:
                findings.append("nav_default logged PowerSwitch InActive at %s: MOC002224 here is a consequence of manual power-off, not a drive/supply fault." % fmt_t(t))
                break

    # where to start printing detail: a few seconds before the last good decode
    last_ok_t = max([x[0] for x in cam_dec if x[0] <= t0] or [t0 - dt.timedelta(seconds=8)])
    show_from = max(a, min(last_ok_t, t0 - dt.timedelta(seconds=4)) - dt.timedelta(seconds=3))

    if findings:
        w("**Automated findings** (verify before concluding):")
        w("")
        for f in findings:
            w("- " + f)
        w("")

    rows = [r for r in rows if r["t"] >= show_from]
    if rows:
        w("nav_info timeline from %s (changes + 1 s heartbeat; `bar_code`/qr is the code the nav stack associates with the position, NOT proof it was decoded):" % fmt_t(show_from))
        w("")
        w("```")
        for l in print_nav_rows(rows, 1.0, 70):
            w(l)
        w("```")
        w("")
    else:
        w("_nav_info has no data for this window (only the current hour is usually collected)._")
        w("")

    if fus_adds or fus_pubs:
        w("fusion_server (EKF):")
        w("")
        w("```")
        for f0, f1, n in runs([x for x in fus_adds if show_from <= x[0] <= b]):
            w("%s-%s add barcode id %-6d x%-3d (%.3f, %.3f, %.1f°)" % (fmt_t(f0[0]), fmt_t(f1[0])[6:], f0[1], n, f0[2], f0[3], f0[4]))
        lastp = None
        for p in fus_pubs:
            if show_from <= p[0] <= b and (lastp is None or (p[0] - lastp).total_seconds() >= 0.5):
                w("%s pub pose (%.3f, %.3f, %.1f°) conf %d" % (fmt_t(p[0]), p[1], p[2], p[3], p[4]))
                lastp = p[0]
        prevk = None
        for s in fus_stats:
            k = (s[1], s[4], s[5], s[8])
            if k != prevk:
                w("%s flags Manual=%s Scram=%s MissBarcode=%s CheckBarcodeMode=%s" % (fmt_t(s[0]), s[1], s[4], s[5], s[8] or "-"))
                prevk = k
        for t, m in fus_events[:10]:
            w("%s %s" % (fmt_t(t), m))
        w("```")
        w("")

    if cam_dec or cam_broken or cam_counts:
        w("camera_server_ipu (QR camera): decode_success=%d decode_failed=%d no_code=%d" % (
            cam_counts["decode_success"], cam_counts["decode_failed"], cam_counts["no_code"]))
        w("")
        w("```")
        for f0, f1, n in runs([x for x in cam_dec if show_from <= x[0] <= b]):
            w("%s-%s decoded id %-6d x%-3d robot (%.3f, %.3f, %.1f°)" % (fmt_t(f0[0]), fmt_t(f1[0])[6:], f0[1], n, f0[2], f0[3], f0[4]))
        for t, st, i in cam_broken:
            if show_from <= t <= b:
                w("%s barcode broken status %d id %d%s" % (fmt_t(t), st, i, "" if st != 6 else " (6 = normal pass)"))
        for k, v in cam_errs.most_common(3):
            w("E x%d %s" % (v, k[:150]))
        w("```")
        w("")

    imgs = imgs_all
    if imgs:
        dec = [x for x in imgs if x["status"] == 2]
        cand = [x for x in imgs if x["status"] != 2 and (x["camx"] or x["camy"])]
        w("Images: %d down-camera frames in window (%d decoded, %d undecoded with a partial candidate). Open these with the Read tool "
          "(intact code centred = read problem; intact code at the edge = robot off-centre; damaged/dirty = replace code):" % (len(imgs), len(dec), len(cand)))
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
            w("- %s robot (%.3f, %.3f, %.1f°) candidate (%.3f, %.3f) `%s`" % (fmt_t(x["t"]), x["rx"], x["ry"], x["ryaw"], x["camx"], x["camy"], x["path"]))
        okb = [x for x in dec if x["t"] <= t0][-1:]
        for x in okb:
            w("- last decoded frame for comparison: id %d `%s`" % (x["id"], x["path"]))
        w("")

    if mcu_ev or mcu_cal:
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
    for label, globs in (("nav_default", ["nav_process/nav_default_gz/*.gz", "nav_process/nav_default.log"]),
                         ("planner_control", ["nav_process/planner_control_gz/*.gz", "nav_process/planner_control.log"]),
                         ("nav_client/debug", ["nav_client/debug/*.log"]),
                         ("remote_control", ["nav_process/remote_control_gz/*.gz", "nav_process/remote_control.log"])):
        cnt = collections.Counter()
        first = {}
        for t, line in iter_window(d.files(*globs), a, e["end"] + dt.timedelta(seconds=15)):
            if label == "nav_default" and not re.search(r"\[(error|warning)\]", line):
                continue
            if label == "planner_control" and not re.search(r"\[(error|warning)\]|manual control", line):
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


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("dump")
    ap.add_argument("--out", help="write the markdown here instead of printing it")
    ap.add_argument("--before", type=int, default=20, help="seconds before each fault to analyse")
    ap.add_argument("--after", type=int, default=10)
    ap.add_argument("--max-episodes", type=int, default=6)
    ap.add_argument("--top", type=int, default=8, help="patterns per module in the error section")
    ap.add_argument("--no-errors", action="store_true", help="skip the slow per-module pattern scan")
    args = ap.parse_args()
    d = Dump(args.dump)
    if d.collected:
        DEFAULT_YEAR[0] = d.collected.year
    lines = []
    w = lines.append
    section_header(d, w)
    section_coverage(d, w)
    coverage_end = len(lines)
    eps, stalls = section_faults(d, w)
    deep = [e for e in eps if e.get("level") == "err"] or eps
    if deep or stalls:
        w("## Fault deep-dives")
        w("")
        if stalls:
            w("### Silent stalls (no error code)")
            w("")
            print_stalls(stalls, w)
        if deep:
            if len(deep) > args.max_episodes:
                w("_Showing first %d of %d episodes; use --max-episodes or timeline.py / mcu.py / images.py for the rest._" % (args.max_episodes, len(deep)))
                w("")
            for e in deep[:args.max_episodes]:
                analyze_episode(d, e, w, args.before, args.after)
    section_qr_health(d, w)
    section_map(d, w)
    if not args.no_errors:
        section_errors(d, w, args.top)
    lines[coverage_end:coverage_end] = damaged_note(d)  # damage is found while reading, so add it last
    text = "\n".join(lines) + "\n"
    if args.out:
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(text)
        print("Report written to", os.path.abspath(args.out), "(%d lines)" % len(lines))
    else:
        print(text)


if __name__ == "__main__":
    main()
