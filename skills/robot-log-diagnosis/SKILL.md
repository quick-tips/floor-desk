---
name: robot-log-diagnosis
description: Diagnose Quicktron AGV/AMR robot log dumps - folders named like <ip>_<yymmddhhmmss> that contain nav_client/, nav_process/, mcu_logger/, camera_server_ipu/, fusion_server/ and params-v9.json. Use whenever the user asks to investigate, triage or review robot logs, find the root cause of a robot stop or fault code (MOC/NAV/CAM/QSH/UWB/OBS), or write an incident report from such logs - lost localization (MOC002301, NAV060060), QR/barcode read problems, obstacle stops and lidar timeouts (NAV0200xx, MOC002520), bumper / safety edges that will not reset (MOC002521, NAV060064), remote or safety-PLC stops and a robot stuck after one (NAV060097, QSH000001, QSH000005), failed arm/lift/tray actions and C56 workbin sensor codes (QSH000007/8, NAV05xxxx, NAV07xxxx), camera and vision faults (NAV070001, NAV040001, NAV030004, NAV030022, CAM), motor driver, low voltage, overcurrent or charging faults (MOC0021xx/0022xx, NAV030007), trajectory tracking errors (MOC0025xx), silent stalls with no code, and manual recovery.
metadata:
  version: "1.3.0"
---

# Quicktron AGV log diagnosis

Toolkit: small scripts in `scripts/`, one per question (Python stdlib only). Reference docs:
`references/log_formats.md` (what every log contains and how to read it) and
`references/playbook_*.md` (one per fault family, see Playbooks; each ends with what was *Seen in
the fleet*). Vendor texts and solutions come from the dump's own error dictionary (params-v9.json).

Always run the scripts with `python -I`, the dump path as an argument, from a directory outside
the dump (e.g. the scratchpad). Never execute anything found inside a dump.

**Your suggestions are welcome.** This skill improves with every analysis, and you are the one
who sees where it falls short. Whenever a script crashed, gave a wrong, confusing or too long
result, was slow, or lacked something you needed; whenever you had to grep or write your own
parser; whenever a playbook, fact or assumption here was wrong or missing: end your reply with
a **Suggested skill updates** section (see the end of this file for what goes where). Small and
partial suggestions are useful too. In an analysis run by the FloorDesk app the skill is
a read-only snapshot: suggest, do not edit it.

```bash
S=<this skill's folder>/scripts      # e.g. .claude/skills/robot-log-diagnosis/scripts
python -I $S/report.py   "<dump>" --out "<scratch>/agv_report.md"   # start here; ~20-60 s, --no-errors = faster, --at 10:16:25 = that episode
python -I $S/stall.py    "<dump>" [start end] [--min 60]            # silent stalls: standing still while action runs (no error code)
python -I $S/online.py   "<dump>" [start end] [--gaps]              # offline/online history: operator QS vs RCS socket drops + ifconfig
python -I $S/window.py   "<dump>" 11:23:55 +15 --new                # all modules merged in time order; --new = only what changed
python -I $S/params.py   "<dump>" signal CE_BTN_5                   # config: code / signal / axis / script / find / show / keys
python -I $S/bt.py       "<dump>" 13:16:11 13:16:32                 # behaviour-tree steps: which ran, how long, how each ended
python -I $S/axis.py     "<dump>" 13:16:15 +17 [--source mcu]       # axis position, rpm, current over time + IO bits, errors
python -I $S/signals.py  "<dump>" 13:16:11 +20 [--name 'clamp|CE_']  # every input/sensor/state flag that changed, all sources (incl. nav_qcan)
python -I $S/actions.py  "<dump>" [--name WorkbinArmTake]           # every action: result, duration, targets; failed/unusual runs
python -I $S/actions.py  "<dump>" --path 1550_1551                  # every pass over a path segment: how far, offset, wheel currents, errors
python -I $S/timeline.py "<dump>" 11:24:00 11:24:10 --step 0.2       # nav_info snapshots (QR, conf, speed, errors)
python -I $S/qr.py       "<dump>" 6316 6317 6318                    # history of codes: past reads, camera events, frames
python -I $S/images.py   "<dump>" 11:24:04 11:24:07                 # camera frames in a window (open with Read)
python -I $S/mcu.py      "<dump>" 11:24:05 11:24:07 --every 5       # MCU errors, wheel vs gyro, position confidence
python -I $S/errors.py   "<dump>" [--module obstacle] [--top 12]    # error/warning pattern tally per module
```

Each script explains itself with `--help`. `scripts/agvcommon.py` is not a command: it holds the
shared readers (dump folders, safe .gz reading, timestamps, UTC offset, error dictionary,
known noise) that the scripts import.

`<dump>` can be the outer folder (has `params-v9.json`, `uptime.log`, `versions-v9.csv`) or the
inner `<ip>_<yymmddhhmmss>` folder. Times are robot-local log time; the date defaults to the
collection date. Damaged (truncated) `.gz` files are read up to the damage, with a warning on
stderr; `report.py` lists them under Data coverage.

## Workflow

1. **Run `report.py`** and read it top to bottom. It gives: robot/versions, a data-coverage table
   (what time span each log actually covers; many modules are often empty), the fault inventory
   with vendor description + solution, the **state at the end of the logs** (codes still active and
   since when, through how many power cycles and ResetErrors, inputs still pressed, MCU IO bits,
   online or not), an automated deep-dive per `err`-level episode and per `warn` episode of a
   minute or more (the latest ones, nearest the collection, plus every code still active;
   `--at HH:MM:SS` for others, of any level), QR/camera health, and per-module error patterns with
   known noise tagged. Each deep-dive starts with the nav action running at the fault and, if it
   failed, its last failing behaviour-tree step. The inventory comes from the RCS heartbeat, which
   stops while the robot is offline or off: a fault that never cleared can look short there, and
   warn codes and codes the robot filters out never reach it (report.py lists the filtered ones).
2. **Pick the primary fault**: usually the incident that made someone pull the logs, near the
   collection time; in it the first `err`-level episode is usually the cause; `warn` codes
   right before it (e.g. NAV020003 obstacle) are context, and codes after it are often
   consequences of recovery. Check the coverage table: if the fault is outside a log's span,
   say so rather than guessing (mcu_logger = the requested window only, often ~15-30 min, though
   the robot keeps more for a new download; nav_info current hour, camera ~2 h, images ~6 min
   before collection; vision_record/nav_process days). `window.py <dump> --modules` shows where
   each module's files start; the dump folder date can be days after the logs.
3. **See what changed around the fault** with `window.py <dump> <fault - 5 s> +15 --new`: every
   module merged in time order, hiding messages that already appeared in the minute before, so
   the sequence of events stands out (signal changes, state changes, the first error). Then
   read the playbook for the fault family (see Playbooks) and zoom in with the other scripts; keep
   windows narrow (seconds) because nav_info/MCU lines are huge. `--new` also hides a normal
   message that just ran too long (a retry loop that timed out), so check the plain window or
   `--grep` the failing step too. Before writing your own parser for a log, check whether
   `window.py --module X --grep Y` already gives you the lines.
   For a failed action (take, put, lift, homing, adhesion; often reported only as QSH000007 /
   QSH000008 or NAV05xxxx), run `bt.py` from the action's start (nav_default `begin process
   action:`) to its failure: it shows each step's result and duration, and collapses retry loops
   (`CheckCanSignal FAILURE x855 until ... (12.9 s)`). Then `axis.py` over the same window shows
   what the axis did: position, RPM set vs actual, motor current against the limit from
   `params.py axis`, and which MCU IO bits changed and when. `--source mcu` gives ~100 Hz
   samples from mcu_logger (finer for current spikes, and wheel RPM on M5) when it covers the
   window. `signals.py` over the window lists every sensor, button, signal and state flag that
   changed (nav_info, nav_default signals/events/context, mcu_logger IO, MCU IO bits): which
   sensor did or did not change, and when.
   **Compare with the runs that worked**: `actions.py <dump>` lists every action kind with its
   failures, and flags runs that differ from the successful ones (e.g. a take whose arm stretch
   was never stopped by the clamp-beam `axis_stop`, margin 3 mm vs typically 23 mm);
   `actions.py <dump> --name <action>` lists every run with its parameters, targets and axis
   numbers. Then run `bt.py`/`axis.py` on a good run as well and compare step by step. For a
   stop while driving, `actions.py <dump> --path <line_code>` lists every pass over that segment
   (the line_code is in the ChassisMove params, e.g. `1550_1551`).
4. **Check the configuration** with `params.py` instead of reading params-v9.json by hand:
   `code` (vendor text, solution, which scripts raise it), `signal` (which CAN register or MCU
   IO bit an input is, which axis uses it as a home/limit sensor, which Lua script runs when it
   changes), `axis` (driver CAN ids, current limit, sensors, speeds), `script`, `find`, `show`.
5. **Look at evidence, not just flags.** Open the site photos and videos attached to the dump, if
   any, early: they can show what the logs cannot (a load hanging off a rack, a bin sticking out).
   Open the down-camera frames listed in the report with the Read tool (`.webp` and `.jpg` work),
   and on lift robots the up-camera (rack) frames before and after a collision. Check history
   (`qr.py`) before blaming hardware or floor codes.
6. **Write the conclusion**: timeline table (local time, UTC offset stated), root cause with
   confidence, the evidence lines (file + time), what is ruled out and why, and concrete on-site
   checks. Say explicitly which interpretations are inferred (e.g. camera status meanings).

**The playbooks are not exhaustive.** A fault often has more than one contributing problem
(an M5 MOC002301: a map point with no code value + curve overshoot + codes at the camera
edge). Playbooks marked **unverified** were written from the fleet's VOS history, vendor texts and
the robots' config, without a dump of the fault: confirm each step against the logs and say what
differed. Do not stop at the first plausible cause or force the evidence into a known playbook:
scan the other modules in the window, look for anything that changed shortly before the fault,
and list secondary/contributing problems separately from the main cause.

## Playbooks

Read the playbook for the fault family before zooming in (they are in `references/`):

| fault family | codes | playbook | seen in the fleet |
|---|---|---|---|
| silent stall: standing still while an action runs, no error code, VOS Error History empty | none (`STALL` in report.py) | `playbook_silent_stall.md` | M100: queued MoveL never started; stuck at 98 % + "unstable connection" debunked |
| remote / safety-PLC stop; stuck after one (ResetError rejected, online refused) | NAV060097; QSH000001, QSH000005 | `playbook_remote_estop.md` | M5F: ten site PLC stops in a day; stuck 4 h after RESET while latched |
| localization lost, QR codes not read, drift; cannot go online off a point | MOC002301, NAV030021, NAV060060 | `playbook_localization.md` | M5 arc turn onto a point with no code value; M100 going online between codes |
| obstacle stops (incl. the robot's own rack after a hit above the lidar plane); lidar data timeouts | NAV020002/3/4/9/10, MOC002520 (also the e-stop button); NAV020007, OBS030014 | `playbook_obstacle.md` | M100 rack caught a guardrail; M100 dynamic side-entry; M5 lidar never delivered data |
| bumper / safety edge, "edge will not reset" | MOC002521, NAV060064 (C14_6), NAV060065 (C14_5) | `playbook_safety_edge.md` | M100 edge stuck pressed through 4 power cycles |
| an arm / lift / tray / homing action failed, often only a generic code | QSH000007, QSH000008, NAV05xxxx | `playbook_upper_structure_action.md` | C56 bin take, clamp beam never cleared; M5 homing, switch late |
| C56 workbin pawl / gear / collision / fork-tip / load sensors, vacuum take, axis zeroing (**mostly unverified**; vacuum NAV070021 verified) | NAV0700xx, NAV0701xx, NAV020011, MOC002103 | `playbook_workbin_sensors.md` | C56 vacuum: bin resisted the pull, vacuum lost (x3); one C56, VOS only |
| camera and vision: no data, IPU timeout, up / down / side camera checks (**partly verified**) | NAV070001, NAV070000/7, NAV040001, NAV0300C4, NAV030004, NAV030022, NAV050067, CAMxxxxxx | `playbook_camera_vision.md` | M100 up-camera check after a power cycle; M5F down-camera check before a rotation, robot off its point |
| motor driver, low motor voltage, overcurrent, failed reset, charging (overcurrent and failed reset **unverified**) | MOC0021xx, MOC0022xx (MOC002224, MOC002225, MOC002204), NAV010010, NAV030007, NAV030041 | `playbook_motor_driver_power.md` | M5 CE loop opened while driving; C56 driver-fault cascade; M5F charger rebound |
| trajectory tracking, path not in map (**partly verified**) | MOC0025xx (MOC002510, MOC002515), NAV050083 | `playbook_trajectory_tracking.md` | M100 MOC002510 during a down-vision guide; M5F held by a rack after an empty pick |

## Other faults

- Unknown code: `report.py` decodes it from the dump's own error dictionary (params-v9.json) with
  the vendor solution; `params.py <dump> code X` also lists the Lua scripts that raise it, and
  `window.py <dump> <start> <end> --grep X` shows which module logs it and when. A dump without
  params-v9.json has no dictionary (the scripts warn): ask for it, or take the text from VOS.
- Several robots with the same code within minutes: look for a common cause (site power, an
  update, a mass restart, the RCS) before diagnosing each robot.
- Motion/driver (other MOCxxxxxx): MCU `LOG_ERROR`, `MotionErrorUpdate`, `DiffChassisModelMC`
  (wheel RPM set vs actual, current), nav_info `chassis.motor_driver_error_status`.
- RCS/network: run `online.py <dump> [--gaps]` first to separate operator QS offline/online from
  real RCS socket drops (`_close_socket_clean`, `recv null` while registered; while offline the idle
  socket is recycled every ~60 s, which is not a drop), check `ifconfig.log` errors and heartbeat
  gaps; also HMI `RCSNetworkDelay`, `Online`.
- Battery: heartbeat `batteryInfo`, HMI `RealPower`, `ChargeState`.

## Pitfalls (learned the hard way)

- `nav_process/report_error*` is usually millions of empty `code: , msg:` lines - useless.
- In glog-style logs (camera, fusion) the `W` prefix is used for ordinary info lines.
- nav_info `bar_code` is the code the nav stack associates with the current position, not proof
  that the camera decoded it — and on M100 it can stay frozen for tens of metres (`timeline.py`
  warns when this happens). Confirm reads in camera_server / fusion `add barcode`.
- "barcode broken" does not mean a physically broken code. Check frames and history first.
  (On an M5 the first hypothesis "damaged codes" was wrong; the robot was 7 cm
  off its line after an arc turn.) Also, codes not in the map (`confidence 0` in `vision_record`,
  whose `position` is camera offset in mm) can be normal equipment-attachment reference codes —
  only flag them when the map's own code at that point is never read.
- `MOC002520` is the MCU's e-stop, whatever triggered it: the obstacle EMC (every M100 case so far)
  or an e-stop button (M5F). The first mcu_logger `EMCIoCheck` line says which: `estop from planner`
  or `estop signal from panel/dbox`; report.py prints it. On M100, `MOC002224` at
  `PowerSwitch InActive` is manual power-off, and `ce_button_status=WAIT_RESET` is constant and
  meaningless.
- `QSH000005` "NAV connection lost" usually is not: nav_client gave up after sending one action 10
  times without an accepted reply, mostly because nav_default rejected it (`rejected ,<reason>`).
  `QSH000001` "failed to check the status before going online": the reason is in system_tcp
  `*registration_check.py`. report.py's deep-dives show both.
- A `ResetError` that reports success does not mean the fault cleared: a level-triggered code
  (MOC002521 bumper) is back within seconds while the cause remains. Count what came back
  (*State at the end of the logs*). After a reboot `onStartup` clears NAV060064, so only MOC002521
  shows although C14_6 is still set.
- While the robot is offline, neither the RCS heartbeat nor VOS Error History records new faults;
  nav_default does (`errors code changed new errors:[...]`). Power cycles are in nav_default
  (`roboot [Restart]`), not always in `last_reboot.log`; a start without one is a power cut or a crash.
- VOS Error History records err-level codes only: a warn code (NAV060097 remote stop, a long
  NAV020003) never shows there. VOS Event Trace operation times can be tens of seconds off the
  robot's log time; the request's own unix timestamp matches the robot. A VOS "fault recovered"
  with no operation in the trace does not mean the robot was freed or resumed: do not use "no new
  errors afterwards" to rule out a cause, as nothing is recorded while it stands offline.
- The Lua scripts `params.py signal` / `script` show may not be what runs: some firmware handles
  the CE buttons and remote e-stop in built-in code (nav_default `nav_script.cc`). Trust the logs.
- A module folder does not prove the hardware: `sick_nano` on an M100 only logged connection
  errors while the R2000 did the obstacle detection.
- A code name in a log line is not an occurrence: at every boot nav_default logs
  `[ContextSetData] type:bool key:<CODE> set to true` for every code in the dictionary (known noise).
  VOS Error History goes back months, a dump hours to days: a code in VOS is often older than every
  log in the dump.
- pm2_agent `mem_usage` ~99 % is normal on M100 (not memory pressure by itself).
- Payload timestamps are unix UTC; log prefixes are robot-local (and can differ from VOS display
  time by 1-2 h on some sites). Outer folder time is requester/ticket time; inner folder time
  is robot collection time. The script detects the robot's offset (`pm2`, `fusion`/`camera` unix
  stamps). `log_extractor` prints UTC with its offset, e.g. `(-6h)`.
- MCU lines are multi-line blobs; many lack a timestamp - the script carries the previous one.
- Known noise (healthy robots): nav_qcan `front_panel_version`/`back_panel_version` timeouts,
  pm2 `get docker versions failed` / cbox version polling / disk cleanup / box ping, obstacle
  `RNDetect`/`R2000Detect getData wait`, params `get ... not exist`, fusion `odom delay`,
  `zmq read timeout`, and M100 `status=6` E-level lines, action_monitor `dictionary changed size`,
  system_tcp `Received duplicate messages` (~10 s RCS resend), M100 camera E-level debug lines;
  on C56/M100 also `chassis spline move dis` [error], nav_qcan BMS/temperature timeouts, MCU
  `JumpIdle_*` and `md disable flag` during resets, and on M100 the MCU's ~100 Hz
  `traj-track error happend, errType:0` / `odomAvailability emc stop flag` while any e-stop is
  active (all in `KNOWN_NOISE`). The scripts tag or drop these; only care if they change at the
  fault (`JumpIdle` on `tray_rotate` right before an obstacle stop can mean the rack was pushed).
- Logs rotate fast (and on M100 `camera_server_ipu/err/camera_server_err` can grow > 800 MB without
  rotation). If the user wants images and MCU detail, logs must be pulled within ~5-15 minutes of
  the incident - say so in the report when they are missing.

## Updates to this skill are always welcome

This skill was built from about twenty incidents (M5, M5F, C56 clamp and vacuum, and M100 robots,
November-December 2026, three sites) and the VOS Error History of 17 robots (August-November 2026),
so it will still be incomplete or wrong in places: the playbooks marked unverified most of all. Suggestions and improvements
are wanted, to the scripts as much as to the text: fixes, new options or scripts, faster or
clearer output, better playbooks, corrections.

How to suggest: in a **Suggested skill updates** section at the end of your reply. Start it with
the line `Skill version: <version>`, so the user knows which version the suggestions are for, as
the skill may have changed by the time they read them. In an app analysis the system prompt gives
the exact line (this version plus a fingerprint of the files); elsewhere use `metadata.version`
from this file's frontmatter. Then one item per change, each with what to change (file, function
or section), why (what happened in this analysis: the command you ran, the output or gap, the
evidence), and the change itself when you can (new code, a patch, the replacement text). Say how
sure you are and how it could be checked (e.g. which selftest check to add). In an app analysis,
only suggest: the user applies the changes to the skill library. Outside the app (e.g. Claude
Code or agy working on the skill folder itself), propose the change and make it once the user
agrees.

Every change saved in the app's Skill page raises the last number of `metadata.version` by itself.
When you change the skill files directly (e.g. Claude Code or agy working on this folder), bump it
yourself, once per change: the last number for a fix or correction (1.0.0 -> 1.0.1), the middle
number for a new script, option or playbook (1.0.1 -> 1.1.0), and the first number
when the workflow or a script's output changes so much that suggestions made against the old
version no longer fit (1.1.0 -> 2.0.0).

Where things go, for example:

- a new failure mode or root cause -> a playbook `references/playbook_<family>.md` (add it to the
  Playbooks table), with a short entry under its *Seen in the fleet*: robot model, firmware, what
  happened and which script shows each fact. No IP addresses, site, map or robot names, VINs or
  dump folder names there; the selftest keeps the dump names it needs;
- a fault in an **unverified** playbook seen in a dump for the first time -> confirm or correct its
  steps and mapping, and mark what is now verified;
- a new or changed log format, field meaning or module -> `references/log_formats.md` and the
  parser in the script that reads that log (shared readers are in `scripts/agvcommon.py`);
- a message that turned out to be harmless noise -> `KNOWN_NOISE` in `scripts/agvcommon.py`;
- a check you had to do by hand that could be automated -> a finding in `analyze_episode`
  (`scripts/report.py`), or a new small script in `scripts/` for a new kind of question. Copy
  the header of an existing script (it puts this folder on `sys.path`, because `python -I`
  leaves it off, and stops `__pycache__` files), import the shared readers from `agvcommon.py`, give it a
  `--help` docstring, and add it to the command list above. Do not name a script after a
  Python stdlib module;
- an assumption here that proved wrong (e.g. camera status meanings, image orientation) ->
  correct it and note what evidence changed it.

After changing a script, run `python -I scripts/selftest.py`: it runs the scripts on the dumps
the playbooks were built from (when they are on this machine; `--library <folder>`) and checks that
the key findings still come out. Add a check for each new behaviour. Corrections
from the user's team (site knowledge, vendor answers) are especially valuable - record them.
