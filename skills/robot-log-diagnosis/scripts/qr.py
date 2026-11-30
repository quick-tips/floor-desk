#!/usr/bin/env python3
"""History of specific floor QR codes: past reads in vision_record (days), camera decode and
"barcode broken" events, and decoded camera frames.

    python -I qr.py <dump> <barcode_id> [<barcode_id> ...]

Use it before blaming a code or the floor: if a code was read before at conf 100, it exists and
is decodable. A large spread of robot x/y across good reads = the robot passed off-centre.

Also holds the QR/camera/map readers that report.py uses (camera_window, vision_history,
map_info, section_qr_health, section_map).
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
import json
import math
import re

from agvcommon import (
    Dump,
    fmt_dt,
    fmt_t,
    iter_window,
    noise_tag,
    norm_msg,
    open_text,
    parse_ts,
    runs,
)
from images import image_index

RX_CAM_DEC = re.compile(r"event=(decode_success|decode_failed|no_code)")
RX_CAM_ID = re.compile(
    r"barcode_id=(\d+) .*? x=([\d.e+-]+) y=([\d.e+-]+) yaw=([\d.e+-]+)"
)
RX_CAM_BROKEN = re.compile(r"barcode broken: status: (\d+), barcode id: (\d+)")
# M100 camera_server_ipu (356_01_12_01) logs decodes via zmq_server / observer instead of decode_state event=
RX_CAM_ZMQ = re.compile(
    r'zmq send map Message:\{"barcode_id":(\d+),.*?"x":([\d.e+-]+),"y":([\d.e+-]+),"yaw":([\d.e+-]+)'
)
RX_CAM_OBS_FAIL = re.compile(r"barcode_camera_observer\.cpp:\d+\]\s*decode failed")
RX_CAM_NOCODE_M100 = re.compile(
    r"CircleRegionDetection\.cc:\d+\]\s*obj_barcode_\.size\(\):\s*0\b"
)
RX_CAM_CONTRAST = re.compile(r"\[Decode Failed\] Insufficient contrast")


def camera_window(d, start, end):
    dec, broken, counts, errs = [], [], collections.Counter(), collections.Counter()
    for t, line in iter_window(
        d.files("camera_server_ipu/info_gz/*.gz", "camera_server_ipu/info.log"),
        start,
        end,
    ):
        m = RX_CAM_BROKEN.search(line)
        if m:
            broken.append((t, int(m.group(1)), int(m.group(2))))
            continue
        m = RX_CAM_DEC.search(line)
        if m:
            ev = m.group(1)
            counts[ev] += 1
            if ev == "decode_success":
                mi = RX_CAM_ID.search(line)
                if mi:
                    dec.append(
                        (
                            t,
                            int(mi.group(1)),
                            float(mi.group(2)) / 1000,
                            float(mi.group(3)) / 1000,
                            math.degrees(float(mi.group(4))),
                        )
                    )
            continue
        if "zmq send map Message:" in line:
            mz = RX_CAM_ZMQ.search(line)
            if mz:
                bid = int(mz.group(1))
                if bid != 0:
                    counts["decode_success"] += 1
                    dec.append(
                        (
                            t,
                            bid,
                            float(mz.group(2)) / 1000,
                            float(mz.group(3)) / 1000,
                            math.degrees(float(mz.group(4))),
                        )
                    )
                continue
        if RX_CAM_OBS_FAIL.search(line):
            counts["decode_failed"] += 1
            continue
        if RX_CAM_NOCODE_M100.search(line):
            counts["no_code"] += 1
            continue
        if line.startswith("E"):
            k = norm_msg(line)
            if not noise_tag(k):
                errs[k] += 1
    return dec, broken, counts, errs


def vision_history(d, ids):
    ids = set(ids)
    out = collections.defaultdict(list)
    rx = re.compile(r'"barcode_id":(\d+)')
    for f in d.files(
        "nav_process/vision_record_gz/*.gz", "nav_process/vision_record.log"
    ):
        with open_text(f) as fh:
            for line in fh:
                m = rx.search(line)
                if not m or int(m.group(1)) not in ids:
                    continue
                try:
                    j = json.loads(line[line.index("{") :])
                except Exception:
                    continue
                p = j.get("position") or {}
                out[int(m.group(1))].append(
                    (
                        parse_ts(line),
                        j.get("confidence"),
                        (p.get("x") or 0) / 1000,
                        (p.get("y") or 0) / 1000,
                        math.degrees(p.get("yaw") or 0),
                    )
                )
    return out


RX_NODE = re.compile(r"barCode:(-?\d*), pointCode:(\w+):(-?\d+),(-?\d+)")
RX_CURVE = re.compile(
    r"s_p: \((-?\d+), (-?\d+), (-?\d+)\), m_p: \((-?\d+), (-?\d+), (-?\d+)\), e_p: \((-?\d+), (-?\d+), (-?\d+)\), speed: ([\d.]+)"
)
_MAPCACHE = {}


def map_info(d):
    """Map points as logged by nav_default when the robot passes them
    ('更新最后一个节点为[barCode:X, pointCode:P:x,y]') + curve commands (s_p, m_p, e_p).
    Only points the robot drove over during the nav_default log span are known."""
    if "nodes" in _MAPCACHE:
        return _MAPCACHE["nodes"], _MAPCACHE["curves"]
    nodes, curves = {}, []
    for f in d.files("nav_process/nav_default_gz/*.gz", "nav_process/nav_default.log"):
        with open_text(f) as fh:
            for line in fh:
                if "pointCode:" in line and "barCode:" in line:
                    t = parse_ts(line)
                    for m in RX_NODE.finditer(line):
                        bc = int(m.group(1)) if m.group(1) not in ("", "-") else 0
                        e = nodes.setdefault(
                            m.group(2),
                            {
                                "code": bc,
                                "x": int(m.group(3)) / 1000,
                                "y": int(m.group(4)) / 1000,
                                "seen": [],
                            },
                        )
                        e["code"] = bc
                        e["seen"].append(t)
                elif "m_p:" in line and "e_p:" in line:
                    m = RX_CURVE.search(line)
                    if m:
                        g = [int(v) for v in m.groups()[:9]]
                        curves.append(
                            {
                                "t": parse_ts(line),
                                "s": (g[0] / 1000, g[1] / 1000, g[2] / 100.0),
                                "m": (g[3] / 1000, g[4] / 1000),
                                "e": (g[6] / 1000, g[7] / 1000, g[8] / 100.0),
                                "v": float(m.group(10)),
                            }
                        )
    _MAPCACHE["nodes"], _MAPCACHE["curves"] = nodes, curves
    return nodes, curves


def node_at(nodes, x, y, tol=0.005):
    for p, n in nodes.items():
        if abs(n["x"] - x) < tol and abs(n["y"] - y) < tol:
            return p, n
    return None, None


def suggest_code(nodes, p):
    """Guess the missing code of a point from its neighbours on the same row/column
    (codes usually run sequentially: neighbours 6320/6318 -> 6319)."""
    e = nodes[p]
    for axis, other in (("x", "y"), ("y", "x")):
        line = [
            n
            for q, n in nodes.items()
            if q != p and n["code"] and abs(n[axis] - e[axis]) < 0.005
        ]
        before = [n for n in line if 0 < e[other] - n[other] < 0.9]
        after = [n for n in line if 0 < n[other] - e[other] < 0.9]
        if before and after:
            a = min(before, key=lambda n: e[other] - n[other])
            b = min(after, key=lambda n: n[other] - e[other])
            if abs(a["code"] - b["code"]) == 2:
                return (a["code"] + b["code"]) // 2, a["code"], b["code"]
    return None


def vision_unmapped(d):
    """Codes decoded by the down camera but logged with confidence 0 = not in the map."""
    out = {}
    rx = re.compile(r'"barcode_id":(\d+),"confidence":0[,}]')
    for f in d.files(
        "nav_process/vision_record_gz/*.gz", "nav_process/vision_record.log"
    ):
        with open_text(f) as fh:
            for line in fh:
                m = rx.search(line)
                if m and m.group(1) != "0":
                    t = parse_ts(line)
                    e = out.setdefault(int(m.group(1)), [0, t, t])
                    e[0] += 1
                    e[2] = t
    return out


def section_map(d, w):
    w("## Map integrity (points without a code value, curves, codes not in the map)")
    w("")
    nodes, curves = map_info(d)
    if not nodes:
        w("_No node records in nav_default (`barCode:..., pointCode:...`)._")
        w("")
        return
    blank = {p: n for p, n in nodes.items() if not n["code"]}
    w(
        "- %d map points seen in nav_default (only points the robot passed); **%d without a code value (barCode 0)**%s"
        % (len(nodes), len(blank), "" if blank else ".")
    )
    for p, n in sorted(blank.items()):
        s = suggest_code(nodes, p)
        ends = [
            c
            for c in curves
            if abs(c["e"][0] - n["x"]) < 0.005 and abs(c["e"][1] - n["y"]) < 0.005
        ]
        starts = [
            c
            for c in curves
            if abs(c["s"][0] - n["x"]) < 0.005 and abs(c["s"][1] - n["y"]) < 0.005
        ]
        w(
            "  - point **%s** at (%.3f, %.3f): passed %d x (last %s)%s%s"
            % (
                p,
                n["x"],
                n["y"],
                len(n["seen"]),
                fmt_dt(n["seen"][-1]),
                (
                    "; neighbours %d / %d -> expected code **%d**" % (s[1], s[2], s[0])
                    if s
                    else ""
                ),
                (
                    "; **end point of %d curve(s)**%s"
                    % (len(ends), ", start of %d" % len(starts) if starts else "")
                    if ends
                    else (
                        "; start point of %d curve(s)" % len(starts) if starts else ""
                    )
                ),
            )
        )
    if blank:
        w(
            "  - A point without a code value gives no position fix when the robot crosses it. On a straight this is a 1-point gap; "
            "at the end of a curve the robot carries the full turn error into the next straight."
        )
    um = vision_unmapped(d)
    if um:
        multi = sorted(
            ((i, v) for i, v in um.items() if v[0] >= 2), key=lambda kv: -kv[1][0]
        )
        single = sorted(i for i, v in um.items() if v[0] < 2)
        sugg = {s[0] for s in (suggest_code(nodes, p) for p in blank) if s}
        w(
            "- Codes decoded on the floor but NOT in the map (vision_record confidence 0; reference codes on site fixtures/attachments are normally unmapped — only flag a spot whose map code is never read): "
            + ", ".join(
                "%d (x%d, last %s)%s"
                % (
                    i,
                    v[0],
                    fmt_dt(v[2]),
                    " <- matches a blank point" if i in sugg else "",
                )
                for i, v in multi
            )
        )
        if single:
            w(
                "  - seen once (could be misreads): "
                + ", ".join(
                    ("%d%s" % (i, " <- matches a blank point" if i in sugg else ""))
                    for i in single
                )
            )
    w("")


def section_qr_health(d, w):
    w("## QR / camera health (whole camera log)")
    w("")
    files = d.files("camera_server_ipu/info_gz/*.gz", "camera_server_ipu/info.log")
    if not files:
        w("_No camera log._")
        w("")
        return
    ev = collections.Counter()
    broken = []
    ok_ids = collections.Counter()
    notinmap = collections.defaultdict(list)
    slow = contrast_fail = 0
    has_info = False
    for f in files:
        with open_text(f) as fh:
            for line in fh:
                if not has_info and line[:1] in "IW":
                    has_info = True
                m = RX_CAM_DEC.search(line)
                if m:
                    ev[m.group(1)] += 1
                    if m.group(1) == "decode_success":
                        mi = re.search(r"barcode_id=(\d+)", line)
                        if mi:
                            ok_ids[int(mi.group(1))] += 1
                    continue
                if "zmq send map Message:" in line:
                    mz = RX_CAM_ZMQ.search(line)
                    if mz:
                        bid = int(mz.group(1))
                        if bid != 0:
                            ev["decode_success"] += 1
                            ok_ids[bid] += 1
                    continue
                if RX_CAM_OBS_FAIL.search(line):
                    ev["decode_failed"] += 1
                    continue
                if RX_CAM_NOCODE_M100.search(line):
                    ev["no_code"] += 1
                    continue
                if RX_CAM_CONTRAST.search(line):
                    contrast_fail += 1
                    continue
                m = RX_CAM_BROKEN.search(line)
                if m:
                    broken.append((parse_ts(line), int(m.group(1)), int(m.group(2))))
                    continue
                if "decode time >" in line:
                    slow += 1
                elif "not found in map" in line:
                    mi = re.search(r"id: (\d+)", line)
                    if mi:
                        notinmap[int(mi.group(1))].append(parse_ts(line))
    extra = []
    if contrast_fail:
        extra.append("insufficient contrast %d" % contrast_fail)
    if ev["decode_success"] == 0 and not has_info:
        extra.append("E-level log only: decode_success lines not recorded here")
    w(
        "- decode events: success %d, failed %d, no_code %d; slow decodes (>25 ms) %d%s"
        % (
            ev["decode_success"],
            ev["decode_failed"],
            ev["no_code"],
            slow,
            " (" + "; ".join(extra) + ")" if extra else "",
        )
    )
    st = collections.Counter(b[1] for b in broken)
    w(
        "- 'barcode broken' by status: "
        + ", ".join("%d: %d" % kv for kv in sorted(st.items()))
        + "  (6 = normal pass; 2 = circle loss, 3 = decode failed [from M100 fusion error.log]; 4/5 = expected code not read [inferred])"
    )
    bad = [b for b in broken if b[1] != 6]
    if bad:
        w("- abnormal passes:")
        for t, s, i in bad[:40]:
            w(
                "  - %s status %d id %d (successful decodes of this id in camera log: %d)"
                % (fmt_dt(t), s, i, ok_ids.get(i, 0))
            )
    rep = collections.Counter(b[2] for b in bad)
    rep = [(i, n) for i, n in rep.items() if n >= 2]
    if rep:
        w(
            "- codes flagged more than once (inspect on site): "
            + ", ".join("%d (x%d)" % x for x in sorted(rep, key=lambda x: -x[1]))
        )
    if notinmap:
        w(
            "- decoded codes NOT in the map (physical code with no map entry - may be an attachment reference code; audit if a map code at the same spot is missing): "
            + ", ".join(
                "%d (%s)" % (i, fmt_t(ts[0]))
                for i, ts in sorted(
                    notinmap.items(), key=lambda kv: kv[1][0] or dt.datetime.min
                )
            )
        )
    w("")


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("dump")
    ap.add_argument("ids", nargs="+")
    args = ap.parse_args()
    d = Dump(args.dump)
    ids = [int(x) for x in args.ids]
    idset = set(ids)
    hist = vision_history(d, ids)
    imgs = image_index(d)
    camf = d.files("camera_server_ipu/info_gz/*.gz", "camera_server_ipu/info.log")
    camstat = collections.defaultdict(list)
    rxid = re.compile(r"barcode_id=(%s) " % "|".join(map(str, ids)))
    rxb = re.compile(
        r"barcode broken: status: (\d+), barcode id: (%s)," % "|".join(map(str, ids))
    )
    for f in camf:
        with open_text(f) as fh:
            for line in fh:
                m = rxb.search(line)
                if m:
                    camstat[int(m.group(2))].append(
                        (parse_ts(line), "broken status " + m.group(1))
                    )
                    continue
                if "decode_success" in line:
                    m = rxid.search(line)
                    if m:
                        mi = RX_CAM_ID.search(line)
                        camstat[int(m.group(1))].append(
                            (
                                parse_ts(line),
                                (
                                    "decoded robot (%.3f, %.3f, %.1f°)"
                                    % (
                                        float(mi.group(2)) / 1000,
                                        float(mi.group(3)) / 1000,
                                        math.degrees(float(mi.group(4))),
                                    )
                                    if mi
                                    else "decoded"
                                ),
                            )
                        )
                    continue
                if "zmq send map Message:" in line:
                    mz = RX_CAM_ZMQ.search(line)
                    if mz and int(mz.group(1)) in idset:
                        camstat[int(mz.group(1))].append(
                            (
                                parse_ts(line),
                                "decoded robot (%.3f, %.3f, %.1f°)"
                                % (
                                    float(mz.group(2)) / 1000,
                                    float(mz.group(3)) / 1000,
                                    math.degrees(float(mz.group(4))),
                                ),
                            )
                        )
    for i in ids:
        print("=== barcode %d" % i)
        h = hist.get(i, [])
        print("vision_record reads: %d" % len(h))
        for t, c, x, y, yaw in h[:25]:
            if c == 0:
                print(
                    "  %s conf 0 offset (%.1f, %.1f mm, %.1f°) [unmapped code: position is camera offset, not map pose]"
                    % (fmt_dt(t), x * 1000, y * 1000, yaw)
                )
            else:
                print(
                    "  %s conf %s robot (%.3f, %.3f, %.1f°)" % (fmt_dt(t), c, x, y, yaw)
                )
        if len(h) > 25:
            print("  ... %d more" % (len(h) - 25))
        good = [x for x in h if x[1] and x[1] >= 90]
        if len(good) >= 2:
            print(
                "  spread of robot x: %.1f mm, y: %.1f mm (large spread with conf 100 = robot passed off-centre, not a misplaced code)"
                % (
                    (max(g[2] for g in good) - min(g[2] for g in good)) * 1000,
                    (max(g[3] for g in good) - min(g[3] for g in good)) * 1000,
                )
            )
        cs = camstat.get(i, [])
        print("camera log events: %d" % len(cs))
        for r in runs(cs, key=lambda x: x[1][:7])[:30]:
            print(
                "  %s .. %s x%d %s" % (fmt_dt(r[0][0]), fmt_t(r[1][0]), r[2], r[0][1])
            )
        im = [x for x in imgs if x["id"] == i]
        print("decoded camera frames: %d" % len(im))
        for x in im[:5]:
            print("  %s `%s`" % (fmt_t(x["t"]), x["path"]))


if __name__ == "__main__":
    main()
