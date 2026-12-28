# Playbook: C56 workbin sensor and gear codes (NAV0700xx, NAV0701xx, NAV020011, MOC002103)

**Status: verified in dumps for the vacuum variant's NAV070021, NAV070102 and NAV070107** (sections
below). The rest is unverified: written from the fleet's VOS Error History (one C56 raised NAV070091
x9, NAV070013 x9, NAV070011 x7, NAV070107 x4, NAV070106 x2, NAV020011 x4 and MOC002103 x7 between
September and November 2026), that robot's params-v9.json and the behaviour-tree nodes in its logs. The
first dump that covers one should confirm or correct the sensor mapping (Suggested skill updates).

The C56 comes in two upper-structure variants: `params.py <dump> show /hardware/basic.robot_type`
(and `model_tags`). The clamp variant (`workbin_clamp_ce`) has the clamp beam, gears and pawls in the
table below; the vacuum variant (`WORKBIN_VACUUM`, `workbin_vacuum`) takes a bin with a suction cup
and has no clamp beam or gears. More differences: `models.md`.

report.py's deep-dive of an arm fault shows most of the evidence: the failing step, every sensor that
changed, the axes with their peak currents, and the side-camera photos.

These codes name the condition that failed, where QSH000007 only says that an action failed. The
method is the one in `playbook_upper_structure_action.md` (`actions.py` -> `bt.py` -> `axis.py` ->
`signals.py` -> compare with the good runs); this playbook says which sensor and step to look at.

## Codes, sensors and steps

The sensor column is from the C56's `params.py <dump> signal 'Gear|Collision|Load|Beam'`; which
input each code checks is inferred from the names. Check it on your robot.

| code | vendor text | sensor / signal | BT step that checks it |
|---|---|---|---|
| NAV070091 | Clamping pawl not retracted/put down | `left/rightGearZeroState` (folded up), `left/rightGearNinetyState` (put down), `left/rightGearState`, `left/rightGearMotionState`: CAN 0x251 reg 3; commands `allGearFoldUp` / `allGearPutDown` on 0x250 reg 2 | `OperateGears` / `GearDown`, then `CheckGearState` |
| NAV070092 / NAV070094 | Left / right gear jammed | `left/rightGearMotorBlocking` (0x251 reg 4) | `OperateGears` |
| NAV070093 / NAV070095 | Left / right ratchet timeout | `left/rightGearMotorTimeOut` (0x251 reg 4) | `OperateGears` |
| NAV070011 | Collision avoidance sensor triggered | `leftArmCollision` / `rightArmCollision` (0x251 reg 0, mask 0x40 / 0x80); nav_info `up_equipment_info.*_DS_anti_collision_sensor_state` | `CollisionCheckBeforeFork`, before the arm stretches |
| NAV070013 | Fork tip through-beam sensor triggered | probably `gearBeamSensorState` (0x251 reg 1 mask 0x1) = nav_info `clamp_beam_sensor_state` | the arm stretch (`CheckCanSignal` in its retry loop) |
| NAV070106, NAV070087, NAV070098 | Load status error / abnormal | `leftRearLoadState`, `rightNearLoadState` (0x251 reg 0) -> signals `LoadSig`, `LeftRearNoLoad`, `RightNearNoLoad` (scripts `onLoadSig`, `onLeftRearNoLoad`, `onRightNearNoLoad`) | load checks before and after a take or put |
| NAV070107 | Pre-action check for pickup and delivery failed | vacuum variant: `LoadSig` before a put (see below) | `CheckCanSignal` x~200, before any axis moves |
| NAV070102 | Suction cup fails to adhere to the material box | `suckContactSwitch1` (= MCU IO `Binsafe`), `suckPressureSwitchDigitalState` (0x251 reg 6) | `CheckCanSignal` and `WorkbinArmAxisMoveAdditive` at full stretch, before the pull-back |
| NAV070021-24 | Load status / box not fully in or out / box sticks out of the beam | load sensors + clamp beam; vacuum variant: the suction switches (see *Vacuum variant*) | end of a take or put (`CheckCanSignal`) |
| NAV020011 | Axis zeroing failed | the axis's home sensor (`params.py <dump> axis <name>`) | `WorkbinArmStretchHome`, `WorkbinGearHome` |
| MOC002103 | Axis safety check error | MCU axis check (`axis.py` error lists) | any arm move |

Healthy timings on a C56 (nav_process 356_00_533_02): `OperateGears` / `GearDown` ~0.34 s,
`CheckGearState` succeeds within ~2 ms after it, `CollisionCheckBeforeFork` succeeds at once.
`LoadSig` / `LeftRearNoLoad` flicker while the arm enters a bin, in good takes too.

## Vacuum variant: NAV070102, no suction (verified, one dump)

At full stretch the arm waits ~2.5 s for suction, pushes 13 mm further and tries again, three times,
then raises NAV070102 (+ QSH000008). The arm stays stretched into the slot until an operator homes
it.

1. **Look at the side-camera photos first** (in the deep-dive, or `images.py <dump> <take start>
   +8`): is there a bin in the slot? The camera only reads the code on the shelf beam, so the take
   goes on without one.
2. Then the switches (`signals.py --name 'suck|Binsafe'`):
   - both stayed 0, and arm_stretch crept forward at 0.5-0.7 A: the cup touched nothing. The slot is
     empty or the bin sits too deep;
   - contact 1, pressure 0, current 1.1-1.4 A: it touched the bin but could not seal (the bin's face, a
     label, the cup, a leak, the pump). In good takes the pressure follows the contact after ~0.6 s.
3. **Do not take `LoadSig`, `bin_in_place` or an anti-collision sensor going to 1 as a bin in the
   slot**: the stretching arm itself sets them.
4. **Empty slot but the RCS thinks it is full:** the robot that filled it brought nothing. An M5F
   reports ok for a pick and a put with no tote on its fork, with no fault anywhere (`models.md`).
   `jobSn CM_QP_<13 digits>` in the C56's action_handle is the time (unix ms) at which the RCS was
   told that the slot was filled: look for the robot that put something there just before, and at
   its last picks (`actions.py`).

## Vacuum variant: NAV070107 at the start of a put (verified, four dumps)

A put starts with a load check: ~200 tries in 10 s, before any axis moves. The robot reads no bin.
Two opposite causes; the deep-dive shows the load sensor at the start, how often it changed since
the pick, and whether the same order had failed before:

- **There is no bin.** An earlier put of it was cut short after the bin had left the robot (by
  MOC002225, for example), or it was never taken, and the RCS keeps sending the put. Every retry
  fails: correct the order or the stock in the RCS.
- **The bin is there, the sensor lost it.** A good take just before; the signal changed many times
  while carrying (2-65 times seen); after a reset the same put order often succeeds with no take
  between. Only one sensor reports the load on this variant: check its aim, its distance to the bin
  and the bin's position on the tray, more so if one robot repeats it.

A signal that is 0 when a put starts is not a fault by itself: 40 good puts on eight dumps started that
way, and it came back within the 10 s.

## Vacuum variant: a take and NAV070021 (verified, three dumps)

A take: the arm stretches to the camera-computed depth (no sensor stops it, so actions.py has no
margin for it), the pump starts, `suckContactSwitch1` then `suckPressureSwitchDigitalState` go
0 -> 1 (~0.6 s apart), the arm pulls back, and only at home does the break valve open
(`breakSolenoidValveState` 0 -> 1) and the pressure switch drop. Then `CheckCanSignal` checks the
load sensors; on failure it retries ~200 times for ~10 s, then NAV070021 (+ QSH000008). The suction
signals are in nav_qcan: `signals.py <dump> <take start> +25 --name 'suck|break|vacuum|Load'`.
Event names are swapped: `AxisStretchBack` stretches out, `AxisStretchOut` pulls back.

Classify a NAV070021 on a take:

- the pressure switch never went to 1: no grip (cup, leak, pump, the bin's face);
- **the pressure switch dropped during the pull-back, before the break valve opened**, with the
  arm_stretch current well above good takes (`axis.py <dump> <pull-back> +3 --axis arm_stretch,arm_rotate`;
  good pull-backs ~2-4 A, failed ones 6-8 A): the bin resisted more than the cup could hold
  (stuck, snagged, heavy) and stayed in or half out of the slot. arm_rotate holding current or
  twisting while it should stand still suggests the resistance was on one side (inferred, two takes);
- the pressure held until home but the load check failed: the load sensors.

## Steps

1. **Code, action, time.** `report.py` inventory; `actions.py <dump>` for the failed run and its
   parameters (bin, slot, height); nav_default `report nav error,add error:NAV0700xx`.
2. **Which step.** `bt.py <dump> <action start> <failure + 2 s>`: which of the nodes above failed,
   after how long, and how many retries.
3. **Which sensor, and when.** `signals.py <dump> <t-5s> +10 --name 'Gear|Collision|Load|beam'`:
   did it change late, never, or flicker? Then the same on a good run of the same action
   (`actions.py --name WorkbinArmTake` lists them).
4. **Classify** (say which part is inferred):
   - the sensor saw something real (a bin or object in the slot for the collision sensor, a box not
     fully on or off the fork for the through-beam): the object or its position, not the robot.
     The same slot or bin on the retry tells which;
   - a gear (pawl) did not reach its state: blocking bit = jammed (debris, a bin edge on the
     pawl); timeout bit = the motor did not finish; neither = its zero / ninety sensor switched late
     or never (compare the timing with good runs, as for a home switch in
     `playbook_upper_structure_action.md`);
   - load sensors disagree with what the RCS expects (NAV070106; NAV070107 has its own section): a bin
     left on the robot or missing. Follow `LoadSig` / `*NoLoad` across the previous take and put;
   - NAV020011: a homing that did not find its sensor; with NAV030009 "Task Timed Out" in the
     same record the homing ran until the task timeout.
5. **Recovery for the timeline.** `WorkbinGearClearError` then `WorkbinGearHome` (operator, seen in
   bt_status), `WorkbinArmStretchHome`, `ResetError` (`actions.py`).

## Seen in the fleet

- **C56 vacuum, NAV070021 + QSH000008, three times on two robots** (dumps). Each time the grip was
  normal, the arm_stretch current rose to 6-8 A in the pull-back (good takes up to ~4 A), both
  suction switches dropped mid-pull before the break valve opened, the arm came home empty, and
  `CheckCanSignal` failed for ~10 s. Each was the only such take among the 19-179 in its dump. The
  bins resisted the pull: check the slots for a protruding or stuck bin.

- **C56 vacuum (nav_process `356_00_521_01`), NAV070102 + QSH000008, empty slot.** Contact and
  pressure stayed 0 in all raw CAN frames, the arm crept at 0.5-0.7 A, and the side-camera photo
  showed the slot empty. An M5F had left the bin at a workstation, driven to the slot and "put down"
  an empty fork 38 s earlier, with no fault.
- **C56 vacuum (nav_process `356c56_00_21_01`), NAV070107 + QSH000008, 12 times in four dumps.** On
  two robots the bin was on board and the load signal had been lost on the way (5 times; two of the
  orders succeeded later with no new take). On a third there was no bin: one put order failed 7
  times in 3 h at a high slot, after a MOC002225.
- **C56 vacuum, MOC002225 in high slots** (VOS, two robots, three times; the logs had rotated away):
  each was followed by NAV070107 on every retry. Probably the put was cut short after the bin had
  entered the slot (inferred): look for a jammed bin there.

VOS only, one C56:

- NAV070091 9 times over 10 days in October, NAV070013 9 times in two weeks, NAV070011 7 times:
  repeated on one robot, so check that robot's pawls, gear sensors and fork-tip beam alignment
  first.
- NAV020011 4 times, always with NAV030009 in the same record; three cleared in seconds, one
  lasted 2.4 h (robot left waiting).
- MOC002103 7 times in two days in September, mixed with NAV070001 / NAV070000 and MOC002102: a
  burst like that on one robot suggests a hardware change or fault at that time (ask the site).
- On another C56 a failed take (QSH000007) was followed within 3.5 min by MOC002202 -> MOC002225 ->
  MOC002204 -> MOC002102 -> MOC002225, before nav_default started: see
  `playbook_motor_driver_power.md`.
