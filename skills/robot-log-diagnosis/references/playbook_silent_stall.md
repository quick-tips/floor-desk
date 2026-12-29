# Playbook: silent stalls (standing still while running, no error code)

Seen on two M100s (nav_process `356_00_429_01`; details under *Seen in the fleet*):
- **A**: four `MoveL` commands accepted during a double `PauseAsync`, never started; stood 21 min
  until manual power-off.
- **B**: `PauseAsync` buffer-empty fallback 17 mm before a point, MCU stopped at
  `cmd_cmpl_pct = 0.9807`, `has not complete yet` for 8 min until QS offline + CancelAction; the
  site's "unstable connection" was the operators' own offline/online.

Two things that look like it and are not:
- **An operator's action that cannot run**, e.g. a `TrayHome` or `SetControlModel` while a driver
  fault is active or masked: `stall.py` lists those waits apart ("Not silent"), and report.py leaves
  them out.
- **A robot that keeps moving and gets nothing done**, no code either: see *Robots circling* below.

## Mechanism

A robot appears healthy to RCS and VOS (`robotState=1`, `workState=1`, localization confidence 100,
`errorCodes=[]`, speed 0) and sits still indefinitely until an operator takes it offline or switches
it off. VOS Error History is empty because no fault code is raised.

In both M100 cases (nav_process `356_00_429_01`), the trigger was a brief obstacle soft-stop pause
(`NAV020003`, 1-3 s) arriving in the last centimetres of a move, after the planner had already sent
the tail of the trajectory to the MCU:
1. `planner_control` enters a `PauseAsync` fallback branch (`buffer empty ... fallback soft-stop
   from current plan state` and/or `no mcu feedback cur_cmd_t: 0 ... fallback soft-stop from buffer
   front`).
2. When the obstacle clears (`LeaveObstacle`), the planner logs `SetOnlineSpeedRatio(1, 0)` and
   `[ChassisController] Start`, **but never sends another `send trajectory data`**.
3. Two failure variants follow:
   - **Queued moves never started** (A): RCS pushed new segments right during the pause; the
     planner accepted `MoveL`/`MoveR ... id: N`, yet `mcs.id` stays on the previous path id forever.
   - **Current move frozen just below 100%** (B): the MCU stopped at `cmd_cmpl_pct ~ 0.98`,
     the planner never re-sent the remaining ~2 cm, and `nav_default` repeats
     `path id: N, motion:move has not complete yet...` until cancelled.
4. Neither `nav_process` nor RCS has a motion-completion timeout, so the action stays at
   `action_status:1` and blocks queued actions (`exist running action: ..., next action: ..., not
   continue`).

## Steps

1. **Detect the stall automatically** with `stall.py <dump>` (also included in `report.py`'s Fault
   inventory as `STALL` and under Fault deep-dives):
   - Finds stretches where a `nav_default` action keeps reporting `action_status:1` while the
     planner pose moves < 30 mm for >= 60 s (`--min` adjusts threshold).
   - Reports obstacle-avoidance status while standing (all `0` = not waiting for an obstacle),
     `has not complete yet` counts, `planner_control` moves accepted but never started,
     `PauseAsync` / `Start` lines around the stop, last controller state, and how it ended
     (`CancelAction`, `PowerSwitch InActive`, or log end).
   - **Pitfall:** do **not** treat `planner_control` `cs: 1 ... ms: 0` with `mcs.cmd_cmpl_pct < 1`
     on its own as a stall. Every normal stop finishes at ~98-99% and rests in `cs=1, ms=0` between
     tasks. The proof is an active `action_status:1` plus either unstarted `MoveL`/`MoveR` ids or
     repeating `has not complete yet` with no `send trajectory data` after `Start`.
2. **Inspect the pause/resume transition** with
   `window.py <dump> "<stall_start - 5 s>" +10 --module planner_control,nav_default,oa_detect_result,obstacle`:
   - Confirm whether an obstacle soft-stop (`NAV020003`, `EnterObstacle`, `agv_2_barrer_dis` /
     `jump limit, start soft stop`) triggered `PauseAsync` right as the controller was in state 3
     (end-of-path deceleration) or had an empty buffer.
   - Confirm there is no `send trajectory data` after `[ChassisController] Start`.
   - Check what the lidar saw in `obstacle` (`Found Barrier`, `R2000Detect`, fixed object vs
     transient/ghost).
3. **Compare with a pause that recovered normally** in the same dump:
   `window.py <dump> "<start>" "<end>" --module planner_control --grep "PauseAsync|WaitMotionFinish|traj empty"`
   A healthy pause at the same state typically plans a creep soft-stop and logs
   `WaitMotionFinish and TrajMotionStop, change_to_puase: true` followed by `traj empty changed` on
   recovery.
4. **Separate operator recovery from "connection drops"** with `online.py <dump>`:
   - Silent stalls are often reported by site staff as "robot stopped / unstable connection" because
     operators click offline/online to recover it.
   - `online.py` separates QS/VOS operator offline requests (`utils/vos_interface.py` +
     `unregister_offline`) from actual RCS socket drops (`_close_socket_clean`, `recv null`), and
     reports `ifconfig.log` error counts (plus `--gaps` for heartbeat gaps if needed).
   - Remember that `MOC002224` + `QSH000008` right at `PowerSwitch InActive` is a **consequence**
     of manual power-cycling to clear the stall, not the cause of the stop.
5. **Rule out other causes**:
   - Localization: `fusion_server` `add barcode` and `conf=100` continue normally while standing
     (note: on M100, `nav_info` `bar_code` can appear frozen even during normal driving — trust
     `fusion_server`).
   - Obstacle still present: `HAS_BARRIER` returns false, `obstacle avoid status:0`, no `NAV020009`.
   - E-stop / safety loop / drive fault: `emc_button_pressed`, `obstacle_emc_triggered`,
     `field_violation` are false; no `MOC` codes during the standstill (`ce_button_status=WAIT_RESET`
     is constant on M100 and means nothing).

## Robots circling: a traffic loop, no fault (verified, two M5F dumps)

The RCS sends the robot aside for another one (`jobSn DEADLOCK_*`), then back to its parking point
(`CM_IDLE_PARKING_*`), and so on. If the other robot is moved in the same rhythm, neither gets out
of the way. No code and no stall, as the robot moves all the time. report.py reports it when 12 or
more such jobs follow each other with no work between (seen: 54 in 15 min, and 221 in 84 min between
two spots a few metres apart; at most 10 in a row on the healthy robots). The robot is not at fault:
find the other robot, move one of them by hand, and take the points and times to the RCS side. The
robot system's record of all robots names it (`robot_states` in the FloorDesk app, job `DEADLOCK`):
the two have far more of these jobs than any other robot (109 each in one hour, the next one 6).
Without it, look in the VOS Event Trace of all robots at that time, by the point it is sent to.

## Recovery SOP & vendor escalation

- **On-site recovery (prefer over power-cycling):** Take the robot offline in VOS/QS (waits up to
  60 s, then sends `CancelAction`), issue `ResetError`, and bring it back online. Avoid turning off
  the power switch while loaded (produces `MOC002224`/`QSH000008` and can trigger an upward-camera
  alignment error `NAV0300C4`/`NAV030004` on reboot, `playbook_camera_vision.md`).
- **On-site trigger check:** Inspect the lidar obstacle location ahead of the stopping point (often
  a fixed structure or rack leg at ~0.2 m height protruding into the loaded obstacle box at the end
  of a move).
- **Vendor escalation:** Send Quicktron the exact `PauseAsync` / `Start` lines and the
  `planner_control`, `nav_default`, and `obstacle` files covering the stop; ask for a planner fix
  and a motion-completion timeout (and recommend an RCS alarm for "working, no error, v=0 > 2-3 min").

## Seen in the fleet

- **A (M100, 21 min).** The front lidar briefly saw something ~1.0 m ahead (ghost points) as the
  controller entered end-of-path creep. 1st pause (`NAV020003`) in state 3: `buffer empty ...
  fallback soft-stop from current plan state` -> `mcu still moving (state=1), keep Running`, no
  soft-stop planned. `LeaveObstacle`, then the RCS pushed a path extension and the planner accepted
  four `MoveL` ids; a 2nd pause, while they were being accepted, hit `no mcu feedback cur_cmd_t: 0, fallback soft-stop
  from buffer front`; after `LeaveObstacle` -> `[ChassisController] Start` no `send trajectory data`
  ever followed. Of ~2,270 `MoveL`/`MoveR` in the dump these four were the only ones accepted and
  never started; a state-3 pause two hours later recovered normally (`WaitMotionFinish and
  TrajMotionStop, change_to_puase: true` -> `traj empty changed`). Ended by manual power-off
  (MOC002224 + QSH000008, consequences), then an up-camera check failure after the reboot.
- **B (M100, 8 min).** 17 mm before the end point the lidar saw a fixed object ~0.8 m beyond it;
  soft stop (`NAV020003`, 2.4 s) -> `PauseAsync` buffer-empty fallback; MCU feedback dropped to
  `ct:0, rt:0` and `cmd_cmpl_pct` froze at 0.980739; after `LeaveObstacle` no trajectory was sent
  for the remaining ~24 mm; `has not complete yet` ~23,900 times and the next action blocked. The
  operator's QS offline waited 60 s, sent `CancelAction`, then ResetError + online resumed at once.
  "Unstable connection" ruled out by `online.py --gaps`: 0 socket drops in 25.5 h, all 5
  offline/online cycles requested from QS, 0 errors in `ifconfig.log`, largest heartbeat gap
  2.38 s, RCS resends every 10 s throughout. The robot's clock was 2 h behind VOS (UTC-7 vs UTC-5).
