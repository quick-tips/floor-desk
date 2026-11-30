# Playbook: motor driver or power loss (MOC0021xx / MOC0022xx)

MCU error numbers map to MOC codes: 0x2102 -> MOC002102 "Axis motor driver error", 0x2201
"Motor driver connection timed out", 0x2202 "speed control abnormality", 0x2205 "static current
limit exceeded", 0x2207 "Motor driver reset failed". `params.py <dump> code 'MOC002*'` prints the
texts and solutions of this dump's own dictionary.

Worked example: `case_2026-11-17_MOC002102.md` (M5: safety loop opened while driving; later a
homing stall).

## Steps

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
   On CE M100, low drive power (MCU 0x2224, MOC002224) after a boot or an e-stop until the CE reset
   button closes the main contactor (C14_4, NAV060066) is part of the recovery, not a power fault.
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

## On-site checks

CE stop / pause buttons and their contacts, the safety relay and main motor contactor, the 48 V
supply and the CAN harness to the drivers (wiggle test while watching CE_BTN_4/5 and the driver
states), then the drivers themselves.
