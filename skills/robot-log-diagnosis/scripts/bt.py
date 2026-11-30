#!/usr/bin/env python3
"""Which behaviour-tree step ran, how long it took and how it ended (nav_process/bt_status),
for a time window. Use it to find the step that failed in an action (take, put, lift, homing...).

    python -I bt.py <dump> <start> <end | +seconds> [--node RX] [--all-nodes] [--raw] [--max-runs 8]

Each line is one execution of a node (IDLE -> RUNNING -> SUCCESS/FAILURE), or a run of repeated
executions with the same result, e.g.
    13:16:17.895  CheckCanSignal        FAILURE  x855 until 13:16:30.825 (12.9 s)
    06:50:28.884  AxisHome              FAILURE  took 0.95 s
HALTED = stopped by its parent while RUNNING; "still RUNNING" = no result before the window end.
Control-flow nodes (Sequence, Fallback, IfThenElse, AlwaysSuccess, Parallel, ...) are hidden
unless --all-nodes or named in --node. Also shown: the bt_status messages around the nodes
(subtree results such as "ExecSubTree subtree [WorkbinArmTake] status: [FAILURE]") and the
nav_default lines that start actions, emit events and report errors.
A condition node returning FAILURE is often just a branch decision: compare with a run of the
same action that worked (run bt.py on that window too) before calling it the cause.
--raw prints the transitions themselves (no grouping), consecutive repeats collapsed.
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
import datetime as dt
import re
import statistics

from agvcommon import DEFAULT_YEAR, Dump, fmt_t, iter_window
from window import msg_key, parse_end, render

CONTROL = {
    "Sequence",
    "SequenceStar",
    "ReactiveSequence",
    "Fallback",
    "ReactiveFallback",
    "IfThenElse",
    "WhileDoElse",
    "AlwaysSuccess",
    "AlwaysFailure",
    "ForceSuccess",
    "ForceFailure",
    "Inverter",
    "Parallel",
    "ParallelAll",
    "Switch2",
    "Switch3",
    "Switch4",
    "Switch5",
    "Switch6",
    "KeepRunningUntilFailure",
    "Repeat",
    "ManualSelector",
}
RX_BT = re.compile(
    r"node name:\s*(.+?)\s*, previous state:\[(\w+)\], current state:\[(\w+)\]"
)
RX_NAV_CTX = re.compile(
    r"begin process action:|event name:|execute sub tree:|action error|errors code changed|add error:"
)


def transitions(d, a, b):
    trans, ctx = [], []
    for t, line in iter_window(d.nav("bt_status"), a, b):
        m = RX_BT.search(line)
        if m:
            trans.append((t,) + m.groups())
        else:
            ctx.append((t, "bt_status", render("bt_status", line)[1]))
    for t, line in iter_window(d.nav("nav_default"), a, b):
        if RX_NAV_CTX.search(line):
            ctx.append((t, "nav_default", render("nav_default", line)[1]))
    return trans, ctx


Exec = collections.namedtuple("Exec", "node start end result start_known")


def executions(trans):
    open_, out = {}, []
    for t, node, prev, cur in trans:
        if cur == "RUNNING":
            open_.setdefault(node, (t, prev == "IDLE"))
        elif cur in ("SUCCESS", "FAILURE"):
            st = open_.pop(node, None)
            out.append(
                Exec(
                    node,
                    st[0] if st else t,
                    t,
                    cur,
                    bool(st and st[1]) or (st is None and prev == "IDLE"),
                )
            )
        elif cur == "IDLE" and prev == "RUNNING":
            st = open_.pop(node, None)
            out.append(Exec(node, st[0] if st else t, t, "HALTED", bool(st and st[1])))
    for node, (start, known) in open_.items():
        out.append(Exec(node, start, None, "RUNNING", known))
    return out


def runs_of(execs):
    """Per node, consecutive executions with the same result -> one run."""
    by = collections.defaultdict(list)
    for e in execs:
        by[e.node].append(e)
    runs = []
    for node, es in by.items():
        es.sort(key=lambda e: (e.end or dt.datetime.max, e.start))
        cur = []
        for e in es:
            if cur and cur[-1].result != e.result:
                runs.append(cur)
                cur = []
            cur.append(e)
        if cur:
            runs.append(cur)
    return runs


def run_line(r, nodew):
    e0, e1, n = r[0], r[-1], len(r)
    if n == 1:
        if e0.result == "RUNNING":
            note = "still RUNNING at window end"
        elif not e0.start_known:
            note = "started before the window"
        else:
            dur = (e0.end - e0.start).total_seconds()
            note = "took %.2f s" % dur if dur >= 0.005 else ""
        if e0.result == "HALTED" and e0.start_known:
            note = "halted after %.2f s" % (e0.end - e0.start).total_seconds()
    else:
        span = ((e1.end or e1.start) - e0.start).total_seconds()
        durs = [(e.end - e.start).total_seconds() for e in r if e.end and e.start_known]
        each = statistics.median(durs) if durs else 0
        note = "x%d until %s (%.1f s)%s" % (
            n,
            fmt_t(e1.end or e1.start),
            span,
            ", each ~%.2f s" % each if each >= 0.005 else "",
        )
    return (
        e0.start,
        "%s  %-*s %-8s %s" % (fmt_t(e0.start), nodew, e0.node, e0.result, note),
    )


def main():
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("dump")
    ap.add_argument("start")
    ap.add_argument("end", help="end time, or +SECONDS after start")
    ap.add_argument(
        "--node", help="only nodes matching this regex (control-flow nodes included)"
    )
    ap.add_argument(
        "--all-nodes", action="store_true", help="also show control-flow nodes"
    )
    ap.add_argument(
        "--raw", action="store_true", help="print transitions instead of executions"
    )
    ap.add_argument(
        "--max-runs",
        type=int,
        default=8,
        help="most runs shown per node (first and last half)",
    )
    ap.add_argument(
        "--no-context",
        action="store_true",
        help="leave out bt_status/nav_default messages",
    )
    args = ap.parse_args()
    d = Dump(args.dump)
    if d.collected:
        DEFAULT_YEAR[0] = d.collected.year
    a = d.parse_when(args.start)
    b = parse_end(d, a, args.end)
    trans, ctx = transitions(d, a, b)
    if not trans:
        fs = d.nav("bt_status")
        print(
            "No behaviour-tree transitions in this window. bt_status files: %d%s."
            % (
                len(fs),
                (
                    ""
                    if not fs
                    else "; times without a date use the collection date %s"
                    % (d.collected.date() if d.collected else "?")
                ),
            )
        )
        return
    rx = re.compile(args.node) if args.node else None

    def keep(node):
        if rx:
            return bool(rx.search(node))
        return args.all_nodes or node not in CONTROL

    out = []
    if args.raw:
        prev, cnt = None, 0
        for t, node, p, c in trans:
            if c == "IDLE" or not keep(node):
                continue
            if (node, p, c) == prev:
                cnt += 1
                continue
            if cnt:
                out[-1] = (out[-1][0], out[-1][1] + "  (x%d)" % (cnt + 1))
            out.append((t, "%s  %s %s -> %s" % (fmt_t(t), node, p, c)))
            prev, cnt = (node, p, c), 0
        if cnt:
            out[-1] = (out[-1][0], out[-1][1] + "  (x%d)" % (cnt + 1))
    else:
        execs = [e for e in executions(trans) if keep(e.node)]
        runs = runs_of(execs)
        nodew = max([len(e.node) for e in execs] + [12])
        by_node = collections.defaultdict(list)
        for r in runs:
            by_node[r[0].node].append(r)
        for node, rs in by_node.items():
            rs.sort(key=lambda r: r[0].start)
            if len(rs) > args.max_runs:
                half = max(1, args.max_runs // 2)
                mid = rs[half:-half]
                cnt = collections.Counter(r[0].result for r in mid for _ in r)
                out.append(
                    (
                        mid[0][0].start,
                        "%s  %-*s ... %d more runs here until %s (%s)"
                        % (
                            fmt_t(mid[0][0].start),
                            nodew,
                            node,
                            len(mid),
                            fmt_t(mid[-1][-1].end or mid[-1][-1].start),
                            ", ".join("%s %d" % kv for kv in cnt.most_common()),
                        ),
                    )
                )
                rs = rs[:half] + rs[-half:]
            out += [run_line(r, nodew) for r in rs]
    if not args.no_context:
        seen, cnt = {}, collections.Counter()
        for t, mod, text in ctx:
            k = (mod, msg_key(text))
            cnt[k] += 1
            if k not in seen:
                seen[k] = (t, mod, text)
        for k, (t, mod, text) in seen.items():
            if rx and not rx.search(text):
                continue
            out.append(
                (
                    t,
                    "%s  [%s] %s%s"
                    % (
                        fmt_t(t),
                        mod,
                        text[:200],
                        "  [x%d]" % cnt[k] if cnt[k] > 1 else "",
                    ),
                )
            )
    out.sort(key=lambda x: x[0])
    print(
        "# behaviour tree %s .. %s robot-local (UTC%+g h): %d transitions%s"
        % (
            fmt_t(a),
            fmt_t(b),
            d.offset_h,
            len(trans),
            "" if args.all_nodes or rx else "; control-flow nodes hidden (--all-nodes)",
        )
    )
    for _, line in out:
        print(line)
    if not args.raw:
        execs = executions(trans)
        fails = collections.Counter(
            e.node for e in execs if e.result == "FAILURE" and keep(e.node)
        )
        halted = collections.Counter(
            e.node for e in execs if e.result == "HALTED" and keep(e.node)
        )
        running = [e.node for e in execs if e.result == "RUNNING" and keep(e.node)]
        if fails:
            print(
                "# FAILURE results: "
                + ", ".join("%s %d" % kv for kv in fails.most_common())
            )
        if halted:
            print("# HALTED: " + ", ".join("%s %d" % kv for kv in halted.most_common()))
        if running:
            print("# still RUNNING at window end: " + ", ".join(running))


if __name__ == "__main__":
    main()
