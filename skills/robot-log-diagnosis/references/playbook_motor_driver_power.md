# Playbook: motor driver, power and charging (MOC0021xx / MOC0022xx, NAV030007, NAV030041)

MCU error numbers map to MOC codes: 0x2102 -> MOC002102 "Axis motor driver error", 0x2103 "Axis
safety check error", 0x2201 "Motor driver connection timed out", 0x2202 "speed control
abnormality", 0x2204 "Internal error of the motor driver", 0x2205 "static current limit exceeded",
0x2207 "Motor driver reset failed", 0x2221-0x222C driver alarms (0x2224 motor supply voltage too
low, 0x2225 overcurrent, 0x2226 overload, 0x222A stall or loss of speed, 0x222B STO, 0x222C brake).
`params.py <dump> code 'MOC002*'` prints the texts and solutions of this dump's own dictionary.

Sections: driver loss (steps below), low motor voltage MOC002224, overcurrent and internal driver
errors, failed resets, charging. Examples: *Seen in the fleet*.

## Steps (driver loss)

1. **Onset.** First MOC episode in the `report.py` fault inventory, then
   `window.py <dump> <onset - 5 s> +10 --new`: nav_default `add error:MOC...`, mcu_logger
   `PushError new err:0x2102`, `MDHLSCheck: <driver> read time out`. mcu_logger keeps only about
   30 min and often misses the onset; nav_default and motion_control_chip reach further back.
2. **Which drivers.** mcu_logger `MDHLSCheck ... read time out` per driver; `axis.py` events
   (errors per axis and wheel, driver state -1); `params.py <dump> axis` maps driver names to
   axes and gives their CAN port and ids.
   - All drivers on the same CAN port failing within milliseconds -> their power or the shared
     CAN / safety circuit, not one motor.
   - One driver, with current near or above `current_threshold` and the position stuck -> that
     axis stalled: see `playbook_upper_structure_action.md`.
3. **Safety circuit.** `signals.py` around the onset: `CE_BTN_4/5` (CE stop / reset loop),
   `EMCStopDown` (e-stop button), `EdgeTouched` (bumper), io `estop`, `Sta_48V`, nav_info
   `ce_button_status`, context `CE_BUTTON_STATUS`, `chassis_enable_status`.
   `params.py <dump> signal CE_BTN_5` shows the CAN register, and
   `params.py <dump> script onCE_BTN_5_INACT` what the robot does then (it sends
   ChassisEnable(0)). A CE_BTN *_INACT with no EMCStopDown or EdgeTouched means the CE loop
   opened without a logged button press: a loose contact, a relay, vibration, or a button press
   the robot does not log as an e-stop. That is inferred: check on site.
   An `EdgeTouched` (bumper, MOC002521 / NAV060064) is its own family: `playbook_safety_edge.md`.
4. **Consequences, not causes:**
   - wheel RPM frozen at its last value after a driver timeout (`axis.py --axis wheel`: rpm not 0
     with set 0 and driver -1; mcu_logger `DiffChassisModelMC_s`). Odometry keeps integrating it,
     the position estimate drifts, confidence collapses, and the camera logs
     `barcode broken: status: 5` while the robot stands still. Do not blame the floor codes.
     Seen on M5 FlashHoldMC 356_00_113_00: report it to the vendor as a firmware question.
   - MOC002205 / driver overcurrent after a stall: the drive kept holding against the stop.
   - `ResetError` failing with 0x2207 until the drivers have power again (often a reboot).
5. **Timeline of the recovery**: `ResetError` attempts and other actions (`actions.py`),
   reboots (`last_reboot.log`, `uptime.log`), e-stop / CE reset presses (`signals.py`),
   freewheel and manual pushing (mcu_logger).

## Low motor voltage: MOC002224 (MCU 0x2224)

The fleet's most time-consuming code: 113 VOS records on 9 robots from August to November 2026,
from 5 s to 14 h. It only says that the drives' supply is low or off, so first find which story it
is (`signals.py` and `window.py --new` around the onset, *State at the end of the logs*):

| story | how to tell | meaning |
|---|---|---|
| manual power-off | nav_default `name : PowerSwitch InActive` within ~0.1 s, then `roboot [Restart]` | an operator switched it off; a consequence of whatever they were recovering from (often QSH000008 at the same moment) |
| CE contactor still open after a boot or an e-stop (CE robots) | NAV060066 / NAV060067, `C14_4` until the CE reset/start button; MCU IO `Sta_48V=0`. Not on every model: on M5F `Sta_48V` stayed 1 and the C14 inputs are not configured, so NAV060066/67 never fire; there the wheel drivers report `d2:0x898 = 2200` (mcu_logger `MDHLSCheck`) and nav_qcan logs `WaitResetBtnPress` | part of the recovery; clears when someone presses CE reset/start |
| safety loop opened | `EMCStopDown`, `CE_BTN_4/5 *_INACT` or `EdgeTouched` just before | the safety circuit cut motor power; find why it opened (step 3, `playbook_safety_edge.md`) |
| real supply problem | none of the above; battery low (heartbeat `batteryInfo`, HMI `RealPower`), several drivers time out together, or only under load (accelerating, lifting) | battery, power connector, fuse, DC-DC or contactor: on site |

A VOS record that pairs MOC002224 with MOC002520, MOC002521 or MOC002102 is usually the e-stop or
recovery story; a long record with nothing else is usually a robot left switched off or waiting
for a CE reset. Check `Sta_48V` and C14_4 before blaming the battery.

## Overcurrent and internal driver errors: MOC002225, MOC002204, MOC002202 (mostly unverified)

Only one MOC002202 has been followed in the logs (M5F, *Seen in the fleet*: the safety contactor
opened while driving); for the others the onset was outside nav_default and mcu_logger. Approach:

1. **Which driver and when:** `axis.py --source mcu` (or `--axis wheel`) over the onset: current
   against `current_threshold` (`params.py <dump> axis`), driver state, `error_list`.
2. **Blocked or stopped hard?** Position stuck while the current rises = a stall
   (`playbook_upper_structure_action.md`); a stiff stop draws ~33 A on an M100 (e-stop, obstacle
   EMC, bumper), so MOC002225 next to MOC002520 / MOC002521 is likely that stop.
3. **Several robots in the same minute = a common cause.** MOC002204 fired on 4 M100s within
   40 s of each other: look for a site power event, an update or a mass restart before blaming
   each robot.
4. Vendor text for MOC002225 and 0x2222/0x2223/0x222A: check the encoder wiring. Ask for the logs
   within ~15 min of the next occurrence: mcu_logger keeps ~30 min.

## A reset that fails: 0x2207, NAV010010

`ResetError` cannot clear the MCU errors while the drivers have no power (0x2207 "Motor driver
reset failed", until a reboot or CE reset) or when the MCU refuses (NAV010010 "Failed to clear
errors in the lower level control unit"; vendor: check the MCU version, FlashHoldMC in
`versions-v9.csv`). NAV010010 seen twice on a C56 (unverified).

## Charging: NAV030007, NAV030041, NAV030038 (verified on M5F)

The `Charge` action (`bt.py` over the failed run; report.py's deep-dive names the failing step):
dock, `ChassisPowerOn(0)` then `(1)`, `ChargeOnOff(1)`, then wait up to 15 s for the charge contact
(nav_qcan `[FrameFilter] ... chargeState`, `VALUE_UPDATED: chargeState | 0 -> 1` after ~3 s of
steady contact; `signals.py --name chargeState`).

- **Why it rebounds:** `ChassisPowerOn(0)` frees the wheels for about a second while the robot is
  pressed against the charger's spring contacts; the springs push it back (mcu_logger `Robot may be
  pushed`), and the wheels lock again there.
- No contact within 15 s: NAV030038 (warn, "retrying") and a second try. After that,
  `CheckChargeDockPoseOffset` measures the rebound (nav_default `charge dock pose offset: start=...,
  current=..., distance=Dmm, threshold=20mm`): up to 20 mm the robot backs out and docks again;
  more raises NAV030041 "Abnormal charging station installation position", then NAV030007
  "Charging failure" and QSH000008.
- `chargeState` counting up (e.g. 23/30 frames) and then dropping means the charger had power and
  was not e-stopped: the contact was lost when the robot moved back. Compare the rebound at each
  charger over the dump (nav_default offset lines, `agv_location` after docking): one charger with
  a larger rebound every visit is that charger's position or springs.
- VOS Event Trace can list only NAV030007: look for NAV030041 in VOS Error History.

Also check heartbeat `batteryInfo` and HMI `ChargeState` / `RealPower` over time (did current
flow?), and on site the charger's power, its e-stop, its position against the map and the contacts.

## On-site checks

CE stop / pause buttons and their contacts, the safety relay and main motor contactor, the 48 V
supply and the CAN harness to the drivers (wiggle test while watching CE_BTN_4/5 and the driver
states), then the drivers themselves.

## Seen in the fleet

- **M5, MOC002102 while driving at 1.6 m/s.** `CE_BTN_4_INACT` and `CE_BTN_5_INACT` 11 ms apart,
  no EMCStopDown or EdgeTouched, no obstacle; all three drivers `read time out`; ResetError failed
  with 0x2207 until reboots. The CE loop opened by itself (loose contact, relay, vibration at
  speed); the part had to be found on site with a wiggle test. Pushing the robot by hand later
  repeated the 3-driver timeout. The frozen wheel RPM then drove the estimate ~2.9 km off (wheel
  yaw rate 0.208 vs gyro 0.001 rad/s, `mcu.py`). The dump folder was named a week after the logs:
  pass full dates.
- **C56, driver-fault cascade.** A failed take (QSH000007) was followed within 3.5 min by
  MOC002202 -> MOC002225 -> MOC002204 -> MOC002102 -> MOC002225, probably during manual recovery;
  nav_default only started 7 min later, so the cause stayed open.
- **M100, MOC002224 at `PowerSwitch InActive`** after a 21-min silent stall: manual power-off, not
  a power fault (`playbook_silent_stall.md`).
- **M5, NAV030007 for 4.7 h** with NAV030041 and MOC002224 in the same VOS record: the battery ran
  down after charging failed.
- **M5F, NAV030041 + NAV030007 at one charger.** Rebound 22 mm against the 20 mm limit after
  `chargeState` reached 23/30 frames. Every visit to that charger that day rebounded 18-22 mm and
  needed a second try; two other chargers rebounded 13-16 mm and charged at once.
- **M5F, MOC002202 while driving at 2.2 m/s, then MOC002224.** No e-stop or obstacle; the drives
  lost torque and the robot coasted to a stop (MOC002202), and the first ResetError turned it into
  MOC002224 (drivers `d2:0x898 = 2200`). `Sta_48V` stayed 1 and no NAV060066/67 fired (C14 not
  configured on M5F); mcu_logger `DevIOUpdate ... id:261` showed the contactor bits. The safety
  contactor opened by itself: on site, the CE circuit and contactor.
