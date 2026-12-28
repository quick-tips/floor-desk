# Playbook: trajectory tracking and path errors (MOC0025xx, NAV050083)

**Status: partly verified.** From the fleet's VOS Error History: MOC002510 on two M100s (Nov 2026),
MOC002515 once on an M5 (with MOC002224 and MOC002301 in the same record), NAV050083 once on an
M100. MOC002515 has been followed through nav_default, planner_control and mcu_logger twice, with two
different causes (M5F held by a rack, M100 planner bug); the rest is unverified: confirm or correct it
(Suggested skill updates).

MCU numbers (`params.py <dump> code 'MOC0025*'` prints this robot's texts):

| MCU | code | vendor text |
|---|---|---|
| 0x2501 / 0x2502 | MOC002501 / 2502 | moving / rotation speed over limit |
| 0x2510 | MOC002510 | trajectory tracking error |
| 0x2511-0x2513 | MOC002511-2513 | control deviation too large in X / Y / heading |
| 0x2514 | MOC002514 | trajectory command count not continuous |
| 0x2515 / 0x2516 | MOC002515 / 2516 | trajectory command position / angle abnormal |
| 0x2517 / 0x2518 | MOC002517 / 2518 | straight line or arc / rotation in-place timeout |
| 0x2520 | MOC002520 | emergency stop: obstacle EMC or an e-stop input, `playbook_obstacle.md` |
| 0x2521 | MOC002521 | bumper: `playbook_safety_edge.md` |
| 0x2522 | MOC002522 | lock trigger |

Two groups:

- **The robot could not follow** (0x2511-0x2513, 0x2517, 0x2518, often 0x2510): the deviation from
  the commanded path grew too large, or it did not arrive in time. Candidates: wheel slip (floor,
  load, a hard stop), a drive not delivering (current limit, driver fault:
  `playbook_motor_driver_power.md`), something holding the robot or its load (wheel current
  imbalance, `playbook_obstacle.md` section 8), a localization jump right before.
- **The command was bad** (0x2514-0x2516): the MCU rejected what the planner sent: a gap in the
  command counter, or a position or angle far from where the robot is. Candidates: the planner
  skipped or re-sent a batch around a pause and resume (`PauseAsync` branches in
  `playbook_silent_stall.md`), a localization jump between planning and execution, the robot pushed
  or jogged between commands. **But 0x2515 also comes from a good command the robot could not
  follow:** the MCU compares its own position with the current target point (mcu_logger
  `ttGetInputParam ... Current x:..,y:.. Target x:.., y:..`, then `TrajTrackSetError`) and stops at
  0.50 m (M5F). If planner_control's MoveL start, target and lookahead are sane, treat it as "could
  not follow". report.py prints the distance and both points: a target near the path = held or
  pushed off, one far away = a bad command.

## The planner's steering target is NaN (verified, M100, nav_process `356_00_429_01`)

A planner bug that makes a healthy robot veer after it goes online, until nav_process is restarted.

- **Start:** obstacle pauses (`PauseAsync`) in the last centimetres of a move; planner_control logs
  `[trajectory.cpp] NAN happend` and MOC002515 follows within a second.
- **After that every straight move is wrong.** The NaN stays in the planner's memory (`offset_data:
  ... lx:nan,ly:nan`), and the MCU gets the point to steer at as (0, 0), the map's origin
  (mcu_logger `ttGetLinearMoveTarget ... la_x:0,la_y:0`: all 3,862 lines before the restart, none of
  5,583 after it). The robot pulls to one side, towards racks: obstacle stops, MOC002520, or
  MOC002515 again at 0.50 m.
- **ResetError, CancelAction and offline / online do not help**, and each time the robot is put
  online it veers again. Restart nav_process or the robot, then tell the vendor.
- report.py says it in the fault inventory and in the deep-dives. By hand: `window.py <dump> <start>
  <end> --module planner_control --grep 'NAN happend|lx:nan'`. They are [info] lines: no error tally
  shows them.

## Steps

1. **Onset and number.** mcu_logger `PushError new err:0x25xx`, `MotionErrorUpdate`,
   `trigger stiff stop`, and for 0x2515 the `ttGetInputParam` Current / Target pair just before
   (`window.py <dump> <t-2s> +2 --module mcu_logger --grep 'ttGetInputParam|TrajTrackSetError|PushError'`);
   nav_default `add error:MOC0025xx`; `report.py` inventory. Ignore
   `traj-track error happend, errType:0` repeating while an e-stop, bumper or obstacle EMC is
   active: a consequence (`KNOWN_NOISE`).
2. **What the planner sent.** `window.py <dump> <t-5s> +7 --module planner_control`: last
   `send trajectory data`, `MoveL/MoveR ... id: N`, the controller state line (`cs`, `ms`,
   `mcs.id`, `cmd_cmpl_pct`), `PauseAsync` / `[ChassisController] Start`.
3. **Where the robot thought it was.** `timeline.py <dump> <t-5s> <t+1s> --step 0.2` (confidence,
   jumps) and fusion `add barcode` just before: a correction of several cm right before the error
   points to the fix, not the drive.
4. **What the wheels did.** `axis.py <dump> <t-3s> +4 --axis wheel` (`--source mcu` when
   mcu_logger covers it): set vs actual rpm, currents, one side lagging; `mcu.py` wheel vs gyro.
   One wheel at high current while its rpm follows the set value, and the gyro turning against
   the wheels, means the robot is **held on that side** (a rack, a load caught on something), not
   slipping on the floor (a slipping wheel draws little current). report.py flags the imbalance;
   `actions.py <dump> --path <line_code>` compares the passes.
5. **What the robot was doing.** `actions.py`: driving, rotating, a vision guide's small correction
   move, a lift. On a lift or fork robot also check the pick just before: did the load sensor
   change as in the good picks (`signals.py <dump> <pick start> +10 --name 'load|Load'`)? A load that
   did not come onto the fork can stay caught in the rack.
6. **Recovery** (vendor): QR robots: move it onto a code, offline -> clear the error -> online.

## NAV050083 "The path to be moved does not exist"

The RCS sent a path segment that is not in the robot's map: a map changed on one side only, or a
stale task. Compare the `line_code` in the ChassisMove params with the map, and the robot's map
version (nav_default `QueryVersion` -> `current versions: ... map:`, `MapChange` actions) with the
RCS. Vendor: check the path exists in the map; offline -> clear the error -> online.

## Seen in the fleet

- **M5F MOC002515, held by the rack after an empty pick** (dump with site photos). The pick before
  had no load-sensor signal (the tote stayed in the slot). A few cm into the next straight the
  rack-side wheel drew 21 A against 0.3 A, the gyro turned against the wheels, and the MCU's
  Current / Target distance reached 0.51 m: stiff stop. The planner's command was sane. Photos
  showed the fork empty and the tote hanging on a displaced rack arm; a VOS "fault recovered" later
  did not mean the robot had been freed.

- **M100 MOC002515 three times in an hour, NaN in the planner** (dump). One NaN after two pauses at
  the end of a move; for 65 min every attempt to put the robot online ended in veering, obstacle
  stops or MOC002515, through several resets. A restart ended it.
- **M100 MOC002510** (logs only from nav_client and pm2_agent; nav_process had rotated): recorded
  4 s into a `DownVisionGuide` before `TrayPutDown`; 0.8 s earlier nav_client logged `robot state
  error or emc return false`, QSH000008 and `check failed before put`. Cleared after ~80 s. The
  guide's small correction move is a candidate (inferred); the next dump that covers one should
  show it in planner_control and mcu_logger.
- `ErrorMsg queue full, error msg:{...}` in report_error (nav_core `report_errors`) appeared during
  this episode and during an M5 lidar-timeout episode. It suggests fault reports were dropped
  (inferred), so VOS may miss codes from such a burst: trust nav_default's own error list.
