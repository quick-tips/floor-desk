# Worked example: rack caught a guardrail, then its own leg stopped the robot (2026-11-28, M100 / 10.0.2.119)

Dump `10.0.2.119_261128101833` (outer folder = requester clock); inner folder
`10.0.2.119_261128101924` (robot collection 2026-11-28 10:19:24). Robot `CARRIER_10000002119`
(`M100C-HBDQR0N-54`, CE lift-and-rotate carrier, R2000 lidars), site `landi`, robot-local time
**UTC-5**; VOS shows UTC-6 (one hour earlier). Versions as in `case_2026-11-30_MOC002521.md`.
Analysed with agy on the older skill; facts re-checked with skill 1.1.0.

## What happened

| time (UTC-5) | event | how to see it |
|---|---|---|
| 10:11:52 | Rack 570 (type PA, 1.34 x 1.09 m) lifted, centred on the tray (up camera decodes it) | report.py *Up-camera frames* (before), `images.py <dump> 10:11:40 10:12:00` |
| 10:14:02-10:16:19 | At workstation 1550 for 137 s; tray encoder jumps and wheel ticks while people load the rack | `window.py <dump> 10:14:00 10:16:20 --module mcu_logger --grep JumpIdle --noise` |
| 10:16:22.9 | Leaves 1550 north on `1550_1551`, centred within 2 mm of the line (down-camera code 650) | `actions.py <dump> --path 1550_1551` (lat max -3 mm) |
| 10:16:24.6-25.35 | Right wheel draws 12-16 A while the left drops to 1-3 A (both set to the same speed); gyro turns clockwise against the controller: the rack's right side is caught (guardrail / load above the lidar plane) | report.py finding "Wheel current imbalance", `axis.py <dump> 10:16:23.5 10:16:25.6 --axis wheel` |
| 10:16:25.042 | A point appears at x=0.72 m, y=+0.28 m (the inner edge of the zone) and stays there while the robot drives another 0.23 m: the twisted rack's own leg; ghost filter delays it 4 frames | report.py finding "kept its place in the robot frame" |
| 10:16:25.352 | `start emc stop` (agv_2_stop_dis -0.45 m) -> MCU 0x2520 **MOC002520**, NAV020003, QSH000008; stops 0.40 m short of 1551 | report.py deep-dive, `actions.py --path` ("stopped 0.40 m short") |
| 10:16:49-10:16:53 | Operator takes it offline, ResetError | `online.py` |
| 10:19:10-10:19:11 | Tray down; up camera cannot decode the rack (code off-centre): rack turned ~18-20° on the tray | report.py *Up-camera frames* (after): open the frames |

## Why the conclusion holds

1. **The obstacle moved with the robot**: a fixed object gets closer by the distance driven; this one
   kept x = 0.72 m for 0.23 m of travel and 25 s at standstill. Only something carried by the robot
   does that. The old heuristic called it "entered from the side (dynamic object)".
2. **The collision came first**: the wheel imbalance starts ~0.5 s before the point appears, and
   no such imbalance occurs in ~3 h of normal driving on four other M100s (10-13 A vs 4-6 A while
   accelerating with an off-centre load is normal; 12-16 A vs 1-3 A is not).
3. **The same rack type on the same segment passed cleanly** at 07:02 and 09:35 (`actions.py
   --path 1550_1551`: 100 %, +5/+6 mm).
4. **The up-camera frames** show the rack centred before and turned after.

Conclusion (agent: 98 % that the MOC002520 was the robot's own rack leg, 90 % on the cause): the
right side of the rack or its load hit the workstation guardrail above the lidar plane (z = 0.197 m),
twisting the rack. Candidates on site: load or rack parts sticking out on the right after loading at
1550, or a guardrail leaning into the 30 mm margin between the rack (half width 0.545 m) and the
obstacle zone (0.575 m). Check scrape marks on rack 570 and the guardrail height at y 20.0-20.7.

## Other faults in this dump (independent)

Three MOC002301 localization stops (07:04, 07:21, 08:51) on `(21.0-23.6, 27.0)`: code 309 at point
0403 had no read in 3 days (`qr.py <dump> 307 308 309`). Before 1.1.0, `report.py` deep-dived only
these (the 6 earliest of 13 episodes) and skipped the 10:16 incident; it now starts from the latest.

## Reusable lessons

- `report.py` deep-dives the episodes nearest the collection; use `--at HH:MM:SS` for others.
- On a lift robot, an obstacle stop at the inner edge of the zone that does not get closer is the
  load; look for the collision before it (wheel currents, `JumpIdle` on `tray_rotate`) and compare
  up-camera frames. Lidar at 0.197 m cannot see a rack edge or load above it.
- `actions.py --path <line_code>` compares the bad pass with the good ones in one table.
