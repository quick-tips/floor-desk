#!/usr/bin/env python3
"""Online / offline history and RCS link health: separate operator offline/online commands
(VOS / QS) from dropped RCS connections.

    python -I online.py <dump> [start end] [--gaps] [--gap 2.0] [--all]

Sources:
- nav_client/utils/*.log (vos_interface.py): QS/VOS register/unregister requests, wait/cancel
  outcomes, and operator commands (ResetError, OneKeyStart, TrayPutDown, ...);
- nav_client/debug/*.log: `set rcs register online:True/False` with caller function
  (`unregister_offline` = offline requested: by QS/VOS when their request is logged just before,
   otherwise by the robot itself (its RESET button, a failed check before registering), whose
   reason the timeline shows from nav_com / system_tcp / nav_default;
   `_close_socket_clean` = RCS TCP socket closed/dropped or process restart;
   `_msg_register_result_handle` = RCS registration confirmed online).
  A `_close_socket_clean` while the robot is already offline is not a drop: while it is not
  registered (after `unregister_offline`, or after a reboot until it registers) its idle RCS socket
  returns nothing, is closed and reopened about every 60 s (seen on M100, endpoint 127.0.0.1:10070).
  Those, and `recv null` reconnects while offline, are listed but left out of the verdict;
- nav_client/pm2_agent*: the VOS server's clock against the robot's (its requests carry a time stamp).
  VOS Event Trace shows operations (offline, clear errors, online) on the server's clock;
- nav_client/system_tcp/*.log: socket reconnects (`recv null`, `connecting to`, `reconnected`),
  register/unregister replies, and benign duplicate-message count/rate;
- ifconfig.log (outer dump): network/CAN interface RX/TX error and drop counters;
- optional --gaps: scan nav_client/system_pd_heartbeat/*.log for heartbeat send gaps > --gap s
  (off by default because heartbeat logs can exceed 500 MB).

Times are robot-local log time; [start end] limits the timeline ("HH:MM[:SS]" on the collection
date, or "YYYY-MM-DD HH:MM:SS"; end may be "+SECONDS").
"""

import os
import sys

sys.dont_write_bytecode = True  # keep the skill folder free of __pycache__
sys.path.insert(
    0, os.path.dirname(os.path.abspath(__file__))
)  # python -I leaves this folder off sys.path

import argparse
import bisect
import collections
import datetime as dt
import re
import statistics

from agvcommon import (
    DEFAULT_YEAR,
    PM2_LOGS,
    Dump,
    fmt_dt,
    fmt_t,
    iter_window,
    open_text,
    parse_ts,
)

EVER = (dt.datetime(2000, 1, 1), dt.datetime(2100, 1, 1))

RX_QS_REQ = re.compile(r"Received qs data:\{.*?'request_name': '([^']+)'")
RX_QS_SRC = re.compile(r"'request_source': '([^']+)'")
RX_QS_TYPE = re.compile(r"'type': '([^']+)'")
RX_VOS_CMD = re.compile(r"handle vos command:\{.*?'command_name': '([^']+)'")
RX_DBG_ON = re.compile(
    r"set rcs register online:(True|False),traceback:\[<FrameSummary file [^,]+, line \d+ in (\w+)>"
)
RX_TCP_CONN = re.compile(r"\[_connect\] connecting to (\([^)]+\))")
RX_HOUR_FILE = re.compile(r"(20\d\d)-(\d\d)-(\d\d)-(\d\d)\.log$")
# the robot taking itself offline: nav asks nav_client to (e.g. its RESET button), or the check
# before registering failed (workbin_registration_check.py, qingluan_registration_check.py, ...)
RX_SELF_OFF = re.compile(r"'name': 'NotifyOffline'|\w*registration_check\.py:\d+\]")


RX_OPS = re.compile(r'"clientId":"opsServer".*?"tmstamp":(\d{13})')


def vos_clock(d):
    """(seconds the VOS server's clock is ahead of the robot's, requests it is the median of), or None.
    pm2_agent writes whole seconds, hence the half second."""
    diffs = []
    for f in d.files(*PM2_LOGS):
        with open_text(f) as fh:
            for line in fh:
                if "startlog recv" not in line:
                    continue
                m, t = RX_OPS.search(line), parse_ts(line)
                if m and t:
                    ahead = d.unix_to_local(int(m.group(1))) - t
                    diffs.append(ahead.total_seconds() - 0.5)
    return (statistics.median(diffs), len(diffs)) if len(diffs) >= 5 else None


def vos_clock_line(d):
    c = vos_clock(d)
    if not c:
        return None
    if abs(c[0]) < 5:
        return "VOS server clock: the same as the robot's (within 5 s)"
    return (
        "VOS server clock: %.0f s %s the robot's (%d requests): operations in the VOS Event Trace (offline, "
        "clear errors, online) read that much too %s; fault times there are the robot's"
        % (
            abs(c[0]),
            "ahead of" if c[0] > 0 else "behind",
            c[1],
            "late" if c[0] > 0 else "early",
        )
    )


def _in_win(t, a, b):
    return t is not None and a <= t <= b


def parse_utils(d, a, b):
    events = []
    counts = collections.Counter()
    restarts = []
    for f in d.files("nav_client/utils/*.log"):
        with open_text(f) as fh:
            for line in fh:
                if "vos_interface.py" not in line or "Response qs data:" in line:
                    continue
                t = parse_ts(line)
                if not _in_win(t, a, b):
                    continue
                if "init rep server finish" in line:
                    restarts.append(t)
                    events.append(
                        (
                            t,
                            "utils",
                            "nav_client VOS interface started (process start/reboot)",
                        )
                    )
                    continue
                m = RX_QS_REQ.search(line)
                if m:
                    rname = m.group(1)
                    if rname == "register_or_unregister":
                        ms = RX_QS_SRC.search(line)
                        src = ms.group(1) if ms else "?"
                        typ = RX_QS_TYPE.search(line)
                        tval = typ.group(1) if typ else "unknown"
                        counts["qs_" + tval] += 1
                        events.append((t, "utils", "%s request: %s" % (src, tval)))
                    continue
                if "qs request client register" in line:
                    # fallback if dict line lacked 'type' (older/truncated lines)
                    if not (
                        events
                        and events[-1][1] == "utils"
                        and (t - events[-1][0]).total_seconds() < 0.2
                        and "request: register" in events[-1][2]
                    ):
                        counts["qs_register_line"] += 1
                        events.append((t, "utils", "QS request: register (online)"))
                    continue
                if "qs request client unregister" in line:
                    if "忽略重复请求" in line:
                        events.append(
                            (t, "utils", "QS unregister ignored (already in progress)")
                        )
                    elif not (
                        events
                        and events[-1][1] == "utils"
                        and (t - events[-1][0]).total_seconds() < 0.2
                        and "request: unregister" in events[-1][2]
                    ):
                        counts["qs_unregister_line"] += 1
                        events.append((t, "utils", "QS request: unregister (offline)"))
                    continue
                if "forbid unregister" in line:
                    events.append(
                        (t, "utils", "unregister refused: already under VOS control")
                    )
                    continue
                if (
                    "等待结束(" in line
                    or "立即执行cancel下线" in line
                    or "可以安全执行cancel下线" in line
                    or "等待期间机器人进入异常状态" in line
                ):
                    msg = line.split("] ", 1)[-1].strip()
                    events.append((t, "utils", msg[:140]))
                    continue
                if "下发CancelAction清理残留任务" in line:
                    events.append(
                        (t, "utils", "sent CancelAction to clear running task")
                    )
                    continue
                m = RX_VOS_CMD.search(line)
                if m:
                    cmd = m.group(1)
                    counts["cmd_" + cmd] += 1
                    events.append((t, "utils", "VOS command: %s" % cmd))
    return events, counts, restarts


def hour_files(d, pattern, a, b):
    """nav_client files named by the hour they start in (<name>-YYYY-MM-DD-HH.log; one per hour or per
    few hours) that can hold [a, b]: those starting in (a, b], and the two last starting before, as a
    file can run on past the next one's start."""
    timed, out = [], []
    for f in d.files(pattern):
        m = RX_HOUR_FILE.search(f)
        if m:
            timed.append((dt.datetime(*map(int, m.groups())), f))
        else:
            out.append(f)
    timed.sort()
    out += [f for h, f in timed if h <= a][-2:] + [f for h, f in timed if a < h <= b]
    return out


def robot_side_cause(d, t):
    """Why the robot took itself offline at `t`: the last nav_com / system_tcp line in the 15 s before
    that says so, with the nav_default line that added the Offline action (e.g. the RESET button).
    """
    a = t - dt.timedelta(seconds=15)
    hit = None
    for pat in ("nav_client/nav_com/*.log", "nav_client/system_tcp/*.log"):
        for ts, line in iter_window(hour_files(d, pat, a, t), a, t):
            if RX_SELF_OFF.search(line) and (hit is None or ts >= hit[0]):
                hit = (ts, line)
    if not hit:
        return "reason not found in nav_com / system_tcp"
    ts, line = hit
    if "NotifyOffline" in line:
        why = "nav asked to go offline (NotifyOffline %s)" % fmt_t(ts)
        for _, l2 in iter_window(
            d.nav("nav_default"), ts - dt.timedelta(seconds=3), ts
        ):
            if "add action Offline" in l2:
                why += ": " + l2.split("] ", 3)[-1].strip()[:120]
        return why
    m = re.search(r"\w*registration_check\.py:\d+\].*", line)
    return "%s %s" % (fmt_t(ts), m.group(0)[:140])


def online_transitions(d):
    """[(t, online True/False, caller)] for every `set rcs register online:` line in the dump, in time order."""
    out = []
    for f in d.files("nav_client/debug/*.log"):
        with open_text(f) as fh:
            for line in fh:
                if "set rcs register online:" not in line:
                    continue
                t = parse_ts(line)
                m = RX_DBG_ON.search(line)
                if t and m:
                    out.append((t, m.group(1) == "True", m.group(2)))
    out.sort(key=lambda x: x[0])
    return out


def parse_debug(d, a, b, restarts, transitions, unreg_requests=()):
    """A `_close_socket_clean` counts as an RCS socket drop only while the robot was registered (or
    the state is unknown). While it is offline (after `unregister_offline`, or after a reboot until it
    registers) the idle socket is closed and reopened about every 60 s: that is not a network problem.
    """
    events = []
    callers = collections.Counter()
    drop_after_restart = drop_while_offline = 0
    lookups = 0
    state = None  # registered with the RCS before this line: True / False / None = not seen yet
    for t, on, caller in transitions:
        prev, state = state, on
        if not _in_win(t, a, b):
            continue
        callers[("True" if on else "False", caller)] += 1
        if not on:
            if caller == "unregister_offline":
                if any(0 <= (t - r).total_seconds() <= 60 for r in unreg_requests):
                    note = (
                        "RCS online -> False (unregister_offline: requested by QS/VOS)"
                    )
                else:
                    callers["robot_side"] += 1
                    lookups += 1
                    note = (
                        "RCS online -> False (unregister_offline with no QS/VOS request before it: robot-side; %s)"
                        % (
                            robot_side_cause(d, t)
                            if lookups <= 30
                            else "see nav_com / system_tcp"
                        )
                    )
            elif caller == "_close_socket_clean":
                if any(0 <= (t - rt).total_seconds() <= 15.0 for rt in restarts):
                    drop_after_restart += 1
                    note = "RCS online -> False (_close_socket_clean, right after process start/reboot)"
                elif prev is False:
                    drop_while_offline += 1
                    note = "RCS socket closed while already offline (_close_socket_clean: idle-socket recycle, not a drop)"
                else:
                    note = "RCS online -> False (_close_socket_clean: RCS SOCKET DROP)"
            else:
                note = "RCS online -> False (%s)" % caller
        else:
            note = "RCS online -> True (%s)" % caller
        events.append((t, "debug", note))
    return events, callers, drop_after_restart, drop_while_offline


def parse_tcp(d, a, b, transitions):
    events = []
    stats = {
        "recv_null": 0,
        "recv_null_offline": 0,
        "connecting": 0,
        "reconnected": 0,
        "unregister_ok": 0,
        "register_ok": 0,
        "dup_msgs": 0,
        "first": None,
        "last": None,
    }
    times = [x[0] for x in transitions]
    for f in d.files("nav_client/system_tcp/*.log"):
        with open_text(f) as fh:
            for line in fh:
                t = parse_ts(line)
                if not _in_win(t, a, b):
                    continue
                if stats["first"] is None or t < stats["first"]:
                    stats["first"] = t
                if stats["last"] is None or t > stats["last"]:
                    stats["last"] = t
                if "Received duplicate messages" in line:
                    stats["dup_msgs"] += 1
                elif "recv null" in line and "reconnect" in line:
                    i = bisect.bisect_left(times, t)
                    if i and transitions[i - 1][1] is False:
                        stats["recv_null_offline"] += 1
                        events.append(
                            (
                                t,
                                "tcp",
                                "recv null > 20 times => reconnect (while offline: idle socket)",
                            )
                        )
                    else:
                        stats["recv_null"] += 1
                        events.append((t, "tcp", "recv null > 20 times => reconnect"))
                elif "[_connect] connecting to" in line:
                    stats["connecting"] += 1
                    m = RX_TCP_CONN.search(line)
                    events.append(
                        (t, "tcp", "connecting to %s" % (m.group(1) if m else "RCS"))
                    )
                elif "reconnected successfully" in line:
                    stats["reconnected"] += 1
                    events.append((t, "tcp", "reconnected successfully"))
                elif "unregister success" in line:
                    stats["unregister_ok"] += 1
                elif "register result:" in line:
                    stats["register_ok"] += 1
    return events, stats


def parse_ifconfig(d):
    path = os.path.join(d.outer, "ifconfig.log")
    if not os.path.isfile(path):
        return []
    ifaces = []
    cur = None
    with open_text(path) as fh:
        for raw in fh:
            line = raw.rstrip("\n")
            if line and not line[0].isspace():
                m = re.match(r"^(\S+?):\s", line)
                if m:
                    cur = {
                        "name": m.group(1),
                        "ip": "",
                        "rx_p": 0,
                        "rx_e": 0,
                        "rx_d": 0,
                        "tx_p": 0,
                        "tx_e": 0,
                        "tx_d": 0,
                    }
                    ifaces.append(cur)
            elif cur:
                m = re.search(r"\binet (\d+\.\d+\.\d+\.\d+)", line)
                if m:
                    cur["ip"] = m.group(1)
                m = re.search(r"RX packets (\d+)", line)
                if m:
                    cur["rx_p"] = int(m.group(1))
                m = re.search(r"RX errors (\d+)\s+dropped (\d+)", line)
                if m:
                    cur["rx_e"], cur["rx_d"] = int(m.group(1)), int(m.group(2))
                m = re.search(r"TX packets (\d+)", line)
                if m:
                    cur["tx_p"] = int(m.group(1))
                m = re.search(r"TX errors (\d+)\s+dropped (\d+)", line)
                if m:
                    cur["tx_e"], cur["tx_d"] = int(m.group(1)), int(m.group(2))
    return [
        x
        for x in ifaces
        if x["name"] != "lo"
        and (x["ip"] or x["rx_p"] or x["tx_p"] or x["rx_e"] or x["tx_e"])
    ]


def scan_heartbeat_gaps(d, a, b, min_gap):
    gaps = []
    total = 0
    max_gap = 0.0
    prev = None
    first = last = None
    for f in d.files("nav_client/system_pd_heartbeat/*.log"):
        with open_text(f) as fh:
            for line in fh:
                if "【send】" not in line and "'robotCode'" not in line:
                    continue
                t = parse_ts(line)
                if not _in_win(t, a, b):
                    continue
                total += 1
                if first is None:
                    first = t
                last = t
                if prev is not None:
                    dt_s = (t - prev).total_seconds()
                    if dt_s > max_gap:
                        max_gap = dt_s
                    if dt_s >= min_gap:
                        gaps.append((prev, t, dt_s))
                prev = t
    return total, first, last, max_gap, gaps


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("dump")
    ap.add_argument("start", nargs="?")
    ap.add_argument("end", nargs="?")
    ap.add_argument(
        "--gaps",
        action="store_true",
        help="also scan system_pd_heartbeat for send gaps (slower on >500 MB logs)",
    )
    ap.add_argument(
        "--gap",
        type=float,
        default=2.0,
        help="heartbeat gap threshold in seconds with --gaps (default 2.0)",
    )
    ap.add_argument(
        "--all",
        action="store_true",
        help="print all timeline lines without collapsing reconnect bursts",
    )
    args = ap.parse_args()
    d = Dump(args.dump)
    if d.collected:
        DEFAULT_YEAR[0] = d.collected.year
    a = d.parse_when(args.start) if args.start else EVER[0]
    b = d.parse_end(a, args.end) if args.start and args.end else EVER[1]

    transitions = online_transitions(d)
    u_ev, u_cnt, restarts = parse_utils(d, a, b)
    d_ev, d_callers, drop_after_restart, drop_offline = parse_debug(
        d,
        a,
        b,
        restarts,
        transitions,
        [t for t, _, m in u_ev if "request: unregister" in m],
    )
    t_ev, t_stats = parse_tcp(d, a, b, transitions)
    ifaces = parse_ifconfig(d)

    all_ev = sorted(u_ev + d_ev + t_ev, key=lambda x: x[0])
    real_drops = (
        d_callers[("False", "_close_socket_clean")] - drop_after_restart - drop_offline
    )
    op_off = d_callers[("False", "unregister_offline")]
    rcs_on = d_callers[("True", "_msg_register_result_handle")]
    qs_unreg = u_cnt["qs_unregister"] + u_cnt["qs_unregister_line"]
    qs_reg = u_cnt["qs_register"] + u_cnt["qs_register_line"]

    span_a = t_stats["first"] or (all_ev[0][0] if all_ev else None)
    span_b = t_stats["last"] or (all_ev[-1][0] if all_ev else None)
    print(
        "Online / offline & RCS link summary for %s (span: %s -> %s)"
        % (d.ip, fmt_dt(span_a), fmt_dt(span_b))
    )
    print(
        "  Operator / QS requests (utils): unregister=%d, register=%d"
        % (qs_unreg, qs_reg)
    )
    print(
        "  RCS register online transitions (debug): online->False unregister_offline=%d (%d robot-side, without a "
        "QS/VOS request), _close_socket_clean=%d (%d socket drop, %d post-restart, %d while already offline); online->True=%d"
        % (
            op_off,
            d_callers["robot_side"],
            d_callers[("False", "_close_socket_clean")],
            real_drops,
            drop_after_restart,
            drop_offline,
            rcs_on,
        )
    )
    offline_note = ""
    if drop_offline or t_stats["recv_null_offline"]:
        offline_note = (
            " Not counted: %d socket close(s) and %d recv-null reconnect(s) while the robot was already offline "
            "(an unregistered robot's idle socket is closed and reopened about every 60 s)."
            % (drop_offline, t_stats["recv_null_offline"])
        )
    if real_drops == 0 and t_stats["recv_null"] == 0:
        print(
            "  Verdict: 0 RCS socket drops in logs (offline transitions were requested, by QS/VOS or the robot itself, or restarts, not dropped connections)."
            + offline_note
        )
    else:
        print(
            "  Verdict: %d RCS socket drop(s) (_close_socket_clean) and %d recv-null reconnect(s) detected while online."
            % (real_drops, t_stats["recv_null"])
            + offline_note
        )
    before = [x for x in transitions if x[0] <= b]
    if before:
        t_last, on, caller = before[-1]
        print(
            "  Registered with the RCS at the end of %s: %s (last change %s by %s)."
            % (
                "the window" if b < EVER[1] else "the logs",
                "yes" if on else "no (offline)",
                fmt_dt(t_last),
                caller,
            )
        )
    clock = vos_clock_line(d)
    if clock:
        print("  %s." % clock)
    dup = t_stats["dup_msgs"]
    if dup and t_stats["first"] and t_stats["last"]:
        secs = max(1.0, (t_stats["last"] - t_stats["first"]).total_seconds())
        print(
            "  TCP stats: recv_null=%d, connecting=%d, reconnected=%d; duplicate_messages=%d (avg 1 every %.1f s; ~10 s is benign RCS resend)"
            % (
                t_stats["recv_null"],
                t_stats["connecting"],
                t_stats["reconnected"],
                dup,
                secs / dup,
            )
        )
    else:
        print(
            "  TCP stats: recv_null=%d, connecting=%d, reconnected=%d; duplicate_messages=%d"
            % (t_stats["recv_null"], t_stats["connecting"], t_stats["reconnected"], dup)
        )

    if ifaces:
        print("  Interfaces (ifconfig.log):")
        for x in ifaces:
            ip = " (%s)" % x["ip"] if x["ip"] else ""
            print(
                "    %-10s%-18s RX pkt=%-10d err=%-7d drop=%-5d | TX pkt=%-10d err=%-5d drop=%d"
                % (
                    x["name"],
                    ip,
                    x["rx_p"],
                    x["rx_e"],
                    x["rx_d"],
                    x["tx_p"],
                    x["tx_e"],
                    x["tx_d"],
                )
            )

    if args.gaps:
        tot, hf, hl, mx, gaps = scan_heartbeat_gaps(d, a, b, args.gap)
        print(
            "  Heartbeat send gaps >= %.1f s: %d (max %.2f s across %d heartbeats, %s -> %s)"
            % (args.gap, len(gaps), mx, tot, fmt_dt(hf), fmt_dt(hl))
        )
        for g0, g1, ds in gaps[:20]:
            print("    gap %.2f s: %s -> %s" % (ds, fmt_dt(g0), fmt_t(g1)))
        if len(gaps) > 20:
            print("    ... %d more gaps" % (len(gaps) - 20))

    print("")
    if not all_ev:
        print("No online/offline or socket events in window.")
        return

    print("Timeline (%d events):" % len(all_ev))
    # Collapse rapid repeated TCP drop/reconnect storms unless --all is passed
    shown = 0
    burst = []

    def flush_burst():
        nonlocal shown
        if not burst:
            return
        if len(burst) <= 6 or args.all:
            for t, src, msg in burst:
                print("  %s  %-5s  %s" % (fmt_dt(t), src, msg))
                shown += 1
        else:
            for t, src, msg in burst[:3]:
                print("  %s  %-5s  %s" % (fmt_dt(t), src, msg))
            print(
                "  ... (%d more reconnect/drop lines between %s and %s; pass --all to expand)"
                % (len(burst) - 4, fmt_t(burst[2][0]), fmt_t(burst[-1][0]))
            )
            t, src, msg = burst[-1]
            print("  %s  %-5s  %s" % (fmt_dt(t), src, msg))
            shown += 4
        burst.clear()

    for ev in all_ev:
        t, src, msg = ev
        is_drop = src == "tcp" or "_close_socket_clean" in msg
        if is_drop and not args.all:
            if burst and (t - burst[-1][0]).total_seconds() > 120:
                flush_burst()
            burst.append(ev)
        else:
            flush_burst()
            print("  %s  %-5s  %s" % (fmt_dt(t), src, msg))
            shown += 1
    flush_burst()


if __name__ == "__main__":
    main()
