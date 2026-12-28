#!/usr/bin/env python3
"""Look things up in the robot's configuration (params-v9.json, or param/default.json).

    python -I params.py <dump> code MOC002102 NAV050084 'MOC0022*'   # error codes: level, text, solution, rules, scripts
                                                                     # ('MOC002520|MOC002521' also works)
    python -I params.py <dump> signal CE_BTN_5                       # input -> CAN/IO bit -> signals -> scripts -> axes
    python -I params.py <dump> axis [tray_lift]                      # axes and wheels: driver, CAN ids, current limit, sensors, speeds
    python -I params.py <dump> script onCE_BTN_5_INACT [--list]      # Lua scripts run on signals/events (regexes on the name)
    python -I params.py <dump> find tray_lift current_threshold      # every key or value matching a regex, with its path
    python -I params.py <dump> show '/system/nav/basic.axis.tray_lift' [more paths] [--max 6000]
    python -I params.py <dump> keys [regex]                          # top-level sections with sizes

Paths: a top-level key ("/hardware/mcu/basic", "nav@failed_action_cache", ...) followed by
.key and [index] parts, as `find` prints them. The leading "/" may be left out
("system/nav/basic.axis"); Git Bash turns arguments that start with "/" into Windows paths, and
`show` undoes that. Text in languages other than English and Chinese
is left out of `code` and `find`. Names match case-insensitively.
"""

import os
import sys

sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
sys.path.insert(
    0, os.path.dirname(os.path.abspath(__file__))
)  # python -I leaves this folder off sys.path

import argparse
import fnmatch
import json
import re

from agvcommon import Dump, error_dict

LANGS_KEPT = ("en-us", "zh-cn")


def load_params(d):
    for f in (os.path.join(d.outer, "params-v9.json"), d.p("param", "default.json")):
        if os.path.isfile(f):
            try:
                return json.load(open(f, encoding="utf-8")), f
            except Exception as e:
                sys.stderr.write("[warn] cannot read %s: %s\n" % (f, e))
    return None, None


def need(j):
    if j is None:
        sys.exit("No params-v9.json or param/default.json in this dump.")
    return j


def hx(v):
    return "%d (0x%X)" % (v, v) if isinstance(v, int) else str(v)


def walk(v, path):
    """Yield (path, scalar) for every leaf, skipping translations other than LANGS_KEPT."""
    if isinstance(v, dict):
        for k, x in v.items():
            if re.match(r"^[a-z]{2}-[a-z]{2}$", k) and k not in LANGS_KEPT:
                continue
            yield from walk(x, "%s.%s" % (path, k))
    elif isinstance(v, list):
        for i, x in enumerate(v):
            yield from walk(x, "%s[%d]" % (path, i))
    else:
        yield path, v


def unmangle(j, path):
    """Git Bash on Windows rewrites arguments starting with '/' into Windows paths
    ('/system/nav/basic' -> 'C:/Program Files/Git/system/nav/basic'); undo that, and accept the
    path without its leading slash ('system/nav/basic')."""
    for k in sorted((k for k in j if k.startswith("/")), key=len, reverse=True):
        for cand in (k, k[1:]):
            i = path.replace("\\", "/").find(cand)
            if (
                i >= 0
                and (i == 0 or cand == k)
                and path[i + len(cand) : i + len(cand) + 1] in ("", ".", "[")
            ):
                return k + path.replace("\\", "/")[i + len(cand) :]
    return path


def resolve(j, path):
    path = unmangle(j, path)
    top = max(
        (
            k
            for k in j
            if path == k or path.startswith(k + ".") or path.startswith(k + "[")
        ),
        key=len,
        default=None,
    )
    if top is None:
        sys.exit("No top-level key matches %r (see `keys`)." % path)
    v, rest = j[top], path[len(top) :]
    for name, idx in re.findall(r"\.([^.\[\]]+)|\[(\d+)\]", rest):
        try:
            if idx or (isinstance(v, list) and name.isdigit()):
                v = v[int(idx or name)]
            else:
                v = v[name]
        except (KeyError, IndexError, TypeError):
            sys.exit(
                "Path %r: no %r here. Keys: %s"
                % (
                    path,
                    name or idx,
                    (
                        ", ".join(map(str, v.keys()))
                        if isinstance(v, dict)
                        else type(v).__name__
                    ),
                )
            )
    return v


def clip(s, n):
    s = str(s).replace("\n", "\\n")
    return s if len(s) <= n else s[: n - 1] + "…"


# --------------------------------------------------------------------------- code


def cmd_code(d, j, args):
    codes = error_dict(d)  # params-v9.json, else param/default.json
    rules = (
        (j or {})
        .get("/system/error_mapper/final_error", {})
        .get("final_error_configs", {})
        if j
        else {}
    )
    scripts = (j or {}).get("/system/nav/scripts", []) if j else []
    # 'MOC002520|MOC002521' and 'MOC002520,MOC002521' work like two arguments
    for pat in [
        p.strip() for arg in args.codes for p in re.split(r"[|,]", arg) if p.strip()
    ]:
        hits = sorted(c for c in codes if fnmatch.fnmatch(c.upper(), pat.upper()))
        if not hits:
            print("== %s: not in the error dictionary" % pat)
            continue
        for c in hits:
            e = codes[c]
            print("== %s [%s] device %s" % (c, e.get("level"), e.get("device")))
            print("   en: %s" % e.get("en"))
            if e.get("zh"):
                print("   zh: %s" % e.get("zh"))
            if e.get("solution_en"):
                print("   solution: %s" % e.get("solution_en"))
            for rc, r in rules.items():
                rel = json.dumps(r.get("relevant_devices", {}))
                if c in rel or c in r.get("script_content", ""):
                    print(
                        "   final_error rule %s uses it (relevant devices: %s)"
                        % (rc, clip(rel, 160))
                    )
            used = [s["name"] for s in scripts if c in s.get("content", "")]
            if used:
                print("   mentioned in scripts: " + ", ".join(used))


# --------------------------------------------------------------------------- signal


def axes(j):
    """(name, path, entry) for every axis/wheel entry with motor_driver_params."""
    out = []

    def rec(v, path):
        if isinstance(v, dict):
            if "motor_driver_params" in v:
                out.append((v.get("name") or path, path, v))
            for k, x in v.items():
                if k != "motor_driver_params":
                    rec(x, "%s.%s" % (path, k))
        elif isinstance(v, list):
            for i, x in enumerate(v):
                rec(x, "%s[%d]" % (path, i))

    rec(j.get("/hardware/mcu/basic", {}), "/hardware/mcu/basic")
    return out


def cmd_signal(d, j, args):
    args.name = "|".join(args.name)
    rx = re.compile(args.name, re.I)
    can = [c for blk in j.get("/system/nav/can", []) for c in blk.get("can_data", [])]
    io = j.get("/hardware/mcu/basic", {}).get("io", [])
    sigs = j.get("/system/nav/signals", [])
    scripts = {s["name"].lower(): s for s in j.get("/system/nav/scripts", [])}
    inputs = sorted(
        {c["name"] for c in can if rx.search(c["name"])}
        | {x["name"] for x in io if rx.search(x["name"])}
        | {s["bind"] for s in sigs if rx.search(s["bind"]) or rx.search(s["name"])}
    )
    if not inputs:
        print("No CAN register, MCU IO or signal matches %r." % args.name)
        return
    ax = axes(j)
    for name in inputs:
        print("== %s" % name)
        for c in can:
            if c["name"] == name:
                print(
                    "   CAN register (nav_qcan): can id %s, reg %s, mask %s, type %s%s, inactive=%s, frame_threshold=%s"
                    % (
                        hx(c.get("canid")),
                        c.get("reg_no"),
                        hx(c.get("mask")),
                        c.get("type"),
                        " (write value %s)" % c["value"] if "value" in c else "",
                        c.get("inactive"),
                        c.get("frame_threshold"),
                    )
                )
        for x in io:
            if x["name"] == name:
                print(
                    "   MCU IO bit: can id %s, frame %s, byte %s, mask %s, shift %s, valid=%s"
                    % (
                        hx(x.get("can_id")),
                        x.get("frame"),
                        x.get("offset"),
                        hx(x.get("mask")),
                        x.get("shift"),
                        x.get("valid"),
                    )
                )
        for an, path, a in ax:
            for role in ("homeSensor", "limitSensor"):
                if a.get(role) == name:
                    print("   %s of axis %s (%s)" % (role, an, path))
        bound = [s for s in sigs if s["bind"] == name]
        for s in bound:
            sc = scripts.get("on" + s["name"].lower())
            print(
                "   signal %s (%s)%s"
                % (
                    s["name"],
                    s["type"],
                    (
                        "  -> script %s (%d lines)"
                        % (sc["name"], sc["content"].count("\n") + 1)
                        if sc
                        else ""
                    ),
                )
            )
        own = {("on" + s["name"]).lower() for s in bound}
        other = [
            s["name"]
            for k, s in scripts.items()
            if k not in own
            and re.search(r"\b%s\b" % re.escape(name), s.get("content", ""))
        ]
        if other:
            print("   mentioned in scripts: " + ", ".join(other))
    print("(print a script with: params.py <dump> script <name>)")


# --------------------------------------------------------------------------- axis


def cmd_axis(d, j, args):
    rx = re.compile(args.name or ".", re.I)
    nav_axis = j.get("/system/nav/basic", {}).get("axis", {}) or {}
    io = {x["name"]: x for x in j.get("/hardware/mcu/basic", {}).get("io", [])}
    found = False
    for name, path, a in axes(j):
        md = a.get("motor_driver_params", {})
        if not (rx.search(name) or rx.search(str(md.get("name")))):
            continue
        found = True
        ap = a.get("axis_params", {})
        print(
            "== %s  (MCU AxisId %s, driver %s, %s)"
            % (name, ap.get("AxisId", "-"), md.get("name"), path)
        )
        print(
            "   driver: can_port %s @ %s kbps, send id %s, recv id %s, current_threshold %s A, rpm_limit %s, encoder %s/rev, direction in/out %s/%s"
            % (
                md.get("can_port"),
                md.get("can_bit_rate"),
                hx((md.get("send_can_param") or {}).get("STDMSGID")),
                hx((md.get("recv_can_param") or {}).get("STDMSGID")),
                md.get("current_threshold"),
                md.get("rpm_limit"),
                md.get("encoder_per_round"),
                md.get("direction_in"),
                md.get("direction_out"),
            )
        )
        for role in ("homeSensor", "limitSensor"):
            s = a.get(role)
            if s:
                x = io.get(s)
                print(
                    "   %s: %s%s%s"
                    % (
                        role,
                        s,
                        (
                            " (homeTriggerMode %s)" % a.get("homeTriggerMode")
                            if role == "homeSensor"
                            else ""
                        ),
                        (
                            " -> MCU IO can id %s frame %s byte %s mask %s"
                            % (
                                hx(x.get("can_id")),
                                x.get("frame"),
                                x.get("offset"),
                                hx(x.get("mask")),
                            )
                            if x
                            else ""
                        ),
                    )
                )
        if ap:
            pid = ap.get("pidCtrlParams", {})
            print(
                "   control: TargetPosTolerance %s, ctrlErrOverLargeValue %s, moveDoneWaitCnt %s, PID Kp %s Ki %s Kd %s"
                % (
                    ap.get("TargetPosTolerance"),
                    ap.get("ctrlErrOverLargeValue"),
                    ap.get("moveDoneWaitCnt"),
                    pid.get("Kp"),
                    pid.get("Ki"),
                    pid.get("Kd"),
                )
            )
        extra = {
            k: a[k]
            for k in (
                "reduction_ratio",
                "wheel_radius",
                "pitch",
                "zeroCompensation",
                "controlMode",
                "controlType",
            )
            if k in a
        }
        if extra:
            print("   other: " + ", ".join("%s %s" % kv for kv in extra.items()))
        nv = nav_axis.get(name)
        if nv:
            print(
                "   nav motion (/system/nav/basic.axis.%s): %s"
                % (name, ", ".join("%s %s" % kv for kv in nv.items()))
            )
    for name, nv in nav_axis.items():  # nav axes without an MCU entry
        if rx.search(name) and not any(n == name for n, _, _ in axes(j)):
            found = True
            print(
                "== %s  (nav only)\n   nav motion: %s"
                % (name, ", ".join("%s %s" % kv for kv in nv.items()))
            )
    if not found:
        print(
            "No axis matches %r. Axes: %s"
            % (args.name, ", ".join(n for n, _, _ in axes(j)))
        )


# --------------------------------------------------------------------------- script / find / show / keys


def cmd_script(d, j, args):
    args.name = "|".join(args.name)
    rx = re.compile(args.name, re.I)
    hits = [s for s in j.get("/system/nav/scripts", []) if rx.search(s["name"])]
    if not hits:
        print(
            "No script name matches %r (%d scripts; --list with '.' lists them)."
            % (args.name, len(j.get("/system/nav/scripts", [])))
        )
    for s in hits:
        if args.list:
            print("%s (%d lines)" % (s["name"], s["content"].count("\n") + 1))
        else:
            print("== %s\n%s\n" % (s["name"], s["content"].rstrip()))


def cmd_find(d, j, args):
    args.regex = "|".join(args.regex)
    rx = re.compile(args.regex, re.I)
    n = 0
    for k, v in j.items():
        for path, val in walk(v, k):
            if rx.search(path.rsplit(".", 1)[-1]) or rx.search(str(val)):
                n += 1
                if n <= args.max:
                    print(
                        "%s = %s"
                        % (path, clip(json.dumps(val, ensure_ascii=False), 200))
                    )
    if n > args.max:
        print(
            "... %d more matches (--max to see more, or a narrower regex)"
            % (n - args.max)
        )
    if not n:
        print("No key or value matches %r." % args.regex)


def cmd_show(d, j, args):
    failed = 0
    for path in args.path:
        if len(args.path) > 1:
            print("== %s" % unmangle(j, path))
        try:
            v = resolve(j, path)
        except SystemExit as ex:  # a wrong path: say so and go on with the others
            print(ex)
            failed += 1
            continue
        s = json.dumps(v, ensure_ascii=False, indent=1)
        print(
            s
            if len(s) <= args.max
            else s[: args.max]
            + "\n... (%d more characters; --max to see more, or a deeper path)"
            % (len(s) - args.max)
        )
    if failed:
        sys.exit(1)


def cmd_keys(d, j, args):
    rx = re.compile(args.regex or ".", re.I)
    for k, v in j.items():
        if rx.search(k):
            size = len(json.dumps(v, ensure_ascii=False))
            kind = type(v).__name__ + (
                "[%d]" % len(v) if isinstance(v, (list, dict)) else ""
            )
            sub = ", ".join(list(v.keys())[:6]) if isinstance(v, dict) else ""
            print("%-50s %-10s %8d  %s" % (k, kind, size, clip(sub, 90)))


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("dump")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser(
        "code", help="error codes (glob patterns allowed; A|B or A,B = both)"
    )
    p.add_argument("codes", nargs="+")
    p.set_defaults(fn=cmd_code)
    p = sub.add_parser("signal", help="input/signal chain (regex; several names = any)")
    p.add_argument("name", nargs="+")
    p.set_defaults(fn=cmd_signal)
    p = sub.add_parser("axis", help="axes and wheels (regex)")
    p.add_argument("name", nargs="?")
    p.set_defaults(fn=cmd_axis)
    p = sub.add_parser("script", help="Lua scripts (regex on the name; several = any)")
    p.add_argument("name", nargs="+")
    p.add_argument("--list", action="store_true")
    p.set_defaults(fn=cmd_script)
    p = sub.add_parser("find", help="keys/values matching a regex (several = any)")
    p.add_argument("regex", nargs="+")
    p.add_argument("--max", type=int, default=60)
    p.set_defaults(fn=cmd_find)
    p = sub.add_parser("show", help="print sections (one or more paths)")
    p.add_argument("path", nargs="+")
    p.add_argument("--max", type=int, default=6000)
    p.set_defaults(fn=cmd_show)
    p = sub.add_parser("keys", help="top-level sections")
    p.add_argument("regex", nargs="?")
    p.set_defaults(fn=cmd_keys)
    args = ap.parse_args()
    d = Dump(args.dump)
    j, _ = load_params(d)
    if args.fn is not cmd_code:
        need(j)
    args.fn(d, j, args)


if __name__ == "__main__":
    main()
