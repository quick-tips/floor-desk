# Playbook: an upper-structure action failed (take, put, lift, homing, adhesion)

Covers the actions of the lift / arm / tray rather than the chassis: C56 workbin arm
(`WorkbinArmTake`, `WorkbinArmPut`, `WorkbinArmStretchHome` ...), M5 tray lift (`TrayLiftUp`,
`TrayPutDown`, `SetTrayHeight`) and the online/adhesion sequence (`Newadsorption`: tray homing).
These failures often reach the RCS only as a generic code:

- **QSH000007** "NAV command execution failed": nav_client reports that a nav action returned
  fail (`ctx` `nav action <id> fail`, `nav_com` `report_error_code:QSH000007`);
- **QSH000008** "Robot status error or emergency stop": reported when an online/adhesion check
  fails;
- sometimes with **NAV05xxxx** (NAV050084 "Adhesion failed") or MOC codes from the stall.

The code does not say which step failed; the behaviour tree and the axis data do. report.py's
deep-dive of such a fault shows them: the failing step, the sensors that changed, the axes with
their peak currents. A QSH000007 / QSH000008 can also hide a motion fault that nav_default filtered
(an obstacle stop in remote-stop mode): report.py then names that code and analyses it. On a C56 the
specific sensor and gear codes (NAV0700xx, NAV020011, MOC002103) have their own table:
`playbook_workbin_sensors.md`. Examples: *Seen in the fleet*.

## Steps

1. **Which action failed, with what parameters.** `actions.py <dump>` lists the failed runs with
   their error code, parameters (bin code, height, slot) and duration. nav_client `action_handle`
   (`arm take ret:False`) and `ctx` (`nav action <id> fail`) confirm it. Note what came next:
   operator recovery and retries of the same action (same parameters) that succeeded.
2. **Which step failed.** `bt.py <dump> <action start> <failure + 2 s>` shows each node's result
   and duration, with retry loops collapsed (`CheckCanSignal FAILURE x855 until ... (12.9 s)`).
   The step is the last non-control node that failed before `ReportErrorCode` /
   `ExecSubTree subtree [...] status: [FAILURE]`. Condition nodes returning FAILURE are often
   normal branches: run `bt.py` on a successful run of the same action and compare.
3. **What the axis did.** `axis.py` over the same window shows position against the target
   (target from `actions.py` or nav_default `get <axis>_position`), RPM set vs actual, motor
   current against the driver's `current_threshold` (`params.py <dump> axis <name>`), driver
   state (3 = enabled, -1 = fault), error lists (`0x2102 (MOC002102)`) and the MCU IO bits that
   changed. `--source mcu` gives ~100 Hz samples when mcu_logger covers the window.
4. **Which sensors changed, late or never.** `signals.py` over the window. The step usually waits
   for one condition (C56 take: `clamp_beam_sensor_state`; M5 homing: `tray_lift_limit`).
   `params.py <dump> signal <name>` shows what the input is (CAN register or MCU IO bit), which
   axis uses it as home/limit sensor, and which Lua script runs when it changes.
5. **Compare with the runs that worked.** `actions.py <dump> --name <action>`: margin (target
   minus how far the axis went, for axes a sensor normally stops), whether the usual `axis_stop`
   came, camera deltas, same slot or bin before/after.
6. **Classify** (and say which part is inferred):
   - the sensor never changed although the axis went to, or past, where it normally changes, and
     the sensor works on retraction or on the retry -> a problem at the object (bin skewed,
     debris, deformed, pushed against something), not the sensor (C56 case);
   - the sensor changed late or intermittently while the mechanism was already at its end stop
     -> sensor or its flag misadjusted, or wiring (M5 case: home switch 3.7 s after the stall);
   - current above `current_threshold` with the position stuck -> mechanical stall / hard stop
     (followed by MOC002205 static current limit and a driver fault);
   - target or camera deltas unlike the good runs -> measurement / camera / calculation;
   - no motion at all, driver state -1, `read time out` -> the drive or its power: see
     `playbook_motor_driver_power.md`.
7. **Recovery for the timeline**: `CancelAction`, `RequireControl` (VOS takes control),
   `ResetError`, homing actions (`WorkbinArmStretchHome`), `WorkbinResetError` (all in
   `actions.py`); `signals.py` shows `robot_controller.controller_name RCS -> VOS`.

## Facts seen so far (one robot each; verify on others)

- The C56 comes in a clamp variant (`workbin_clamp_ce`; the facts below) and a vacuum variant
  (`WORKBIN_VACUUM`: suction cup, no clamp beam or gears; `playbook_workbin_sensors.md`). Check
  `params.py <dump> show /hardware/basic.robot_type` before applying the clamp facts.

- C56 take (nav_process 356_00_533_02): camera adjust (`Take2DCameraAdjust`,
  `TakeAdjustBinCode`), then `WorkbinArmStretch_dynamic` to a target of about camera depth + bin
  length + offsets. nav_info `clamp_beam_sensor_state` goes 0 -> 1 when the arm tips reach the bin
  and 1 -> 0 about 1.4 s later as they pass its back face; that triggers `axis_stop` on
  arm_stretch about 19-27 mm (median 23) before the target, then the gears go down. 77 of 77
  successful takes were stopped this way. The beam's meaning is inferred from this timing.
- C56: `LoadSig Active` / `LeftRearNoLoad InActive` flicker while the arm enters a bin, in good
  takes too: not a fault sign.
- C56: after `ArmTakeFailed` the arm stays extended in the rack until an operator homes it.
- M5 `Newadsorption` (going online): `IsTrayHome` -> `AxisPower` -> `AxisHome`, which drives
  tray_lift down at `home_velocity` 0.02 m/s until `tray_lift_limit` (CAN 0x261, frame 2, byte 5,
  mask 0x40) triggers; the MCU aborts when the current exceeds 0.8 x `current_threshold`
  (`WaitIoLimitTrigger ... current:15.414>limit*0.8:9.6`).
- bt_status and motion_control_chip rotate within about 30 min, mcu_logger keeps about 30 min:
  ask for the dump soon after the incident.
- C56 `mcu_logger` is the one MCU for chassis and arm: odometry (`mcu.py`) and arm axes
  (`axis.py --source mcu`) are both there.

- **A pick that reports ok can still have failed.** An M5F does not check its load: `actions.py`
  shows the load sensor at the end of every `TrayLiftUp` and flags the ones with no load (1 of 105
  on six dumps, and it was the cause of the fault). The missing tote shows up later and elsewhere: a
  rack snag, or a C56 that finds an empty slot (`playbook_workbin_sensors.md`, NAV070102).

## Seen in the fleet

- **C56 bin take, QSH000007 only.** `actions.py`: 78 takes, 1 failed, flagged `arm_stretch margin
  3 mm (typical 23 mm); no arm_stretch axis_stop`; camera depth was the same as in good takes, so
  the target was normal. `bt.py`: `CheckCanSignal FAILURE x855` (12.9 s) in the stretch loop, then
  `ArmTakeFailed`. `signals.py`: `clamp_beam_sensor_state` went 0 -> 1 at contact and never back
  to 0 (in good takes it clears ~1.4 s after contact). The sensor worked: it cleared on retraction
  and on the retry 9.5 min later, which succeeded with the bin measured 5 mm deeper and 6 mm
  further sideways. Conclusion (medium confidence): something at the back of the bin or slot kept
  the beam blocked (skewed bin, debris, a label or strap, a deformed wall). The arm stayed extended
  in the rack, holding 1.2-1.5 A, until the operator homed it. Ruled out: localization, obstacle,
  arm drive, beam sensor, network.
- **M5 adhesion homing (going online), NAV050084 + QSH000008, then MOC002102.** `AxisHome` drove
  tray_lift down at 0.02 m/s; at -11.2 mm the current reached 16 A (> 0.8 x 12 A) and the MCU
  aborted (`WaitIoLimitTrigger ... current:15.414>limit*0.8:9.6`); the drive kept holding
  11.7-14.1 A against the stop until 0x2102. `tray_lift_limit` flipped 0 -> 1 only 3.7 s after the
  stall, with the lift standing still: the home switch or its flag is misadjusted or intermittent
  (the late flip rules out a dead CAN IO board). Rule: switch late while stalled = switch problem;
  switch never = switch or wiring; current high before the switch's expected position = mechanics.

Open questions for the vendor: can "take end condition (clamp beam) timeout" get its own code
instead of QSH000007; should the arm retract by itself after `ArmTakeFailed`; is the side camera's
`scanned_code` `9000000001` on every take expected; which params input is the clamp beam (closest:
`gearBeamSensorState`, CAN 0x251 reg 1 mask 0x1, not confirmed); why does a drive keep holding
against the stop after a homing abort.
