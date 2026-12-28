# Playbook: safety edge / bumper (MOC002521, NAV060064, NAV060065)

The bumper strips (safety edges, "触边") stop the robot when pressed. Learned from an M100 CE
carrier (`M100C-HBDQR0N-54`, FlashHoldMC `356_00_110_00`): the edge tripped while driving,
recovered for 34 s, then stayed pressed for 3 h 14 min through 4 power cycles and 23 ResetError
requests (*Seen in the fleet*). Wiring below is from that robot's `params-v9.json`; check your
robot with `params.py <dump> signal 'fbc|bbc|touchEdge|C14_'`.

## Codes and signals

| what | where it comes from | code |
|---|---|---|
| `fbc` (front contact), MCU IO bit | CAN 0x231 (front panel) frame 0 byte 1 mask 0x10, `valid=0` | MCU `0x2521` -> **MOC002521** "Touching the boundary" |
| `bbc` (back contact), MCU IO bit | CAN 0x261 (DBox) frame 1 byte 3, `valid=0` | MCU `0x2521` -> **MOC002521** |
| `touchEdge` / `backTouchEdge` (nav_qcan) | 0x261 reg 14 mask 0x40 / reg 9 | signals `EdgeTouched` (Active) / `EdgeRelease` (InActive): light + sound only |
| `C14_6` (safety PLC) | 0x261 reg 14 mask 0x40 | `C14_6Act` -> script `onC14_6Act` -> **NAV060064** "(C14_6) Touch edge abnormality" |
| `C14_5` (safety PLC) | 0x261 reg 14 mask 0x20 | `C14_5Act` -> **NAV060065** "(C14_5) Abnormal touch edge connection" (circuit open, unplugged, broken wire) |
| `C14_7`, `C14_4`, `C14_3` | same register | NAV060063 local e-stop, NAV060066 contactor contact open, NAV060067 contactor feedback |

Active and released edges are logged under **different names** (`EdgeTouched` / `EdgeRelease`,
`C14_6Act` / `C14_6InAct`, `EMCStopDown` / `EMCStopUp`); `params.py signal <input>` lists both.

How they behave (on that M100):

- **MOC002521 is level-triggered.** The MCU checks the contact inputs at ~100 Hz (mcu_logger
  `cmg_handle_contact_detector ... Front contact detected` / `Back contact detected`) and pushes
  `0x2521` again in the same millisecond as `ChassisReset: motion_control reset` while the input is
  still pressed. A `ResetError` that reports success hides it for ~2-3 s (`IGNORE_ALL_ERRORS`) and
  it is back ~60 ms after. Successful ResetErrors therefore prove nothing.
- **NAV060064 is edge-triggered** (raised once by `onC14_6Act`), and `onStartup` queues a
  `ResetError` at every boot that clears it. After a reboot only MOC002521 is visible although
  C14_6 is still set.
- `fbc`, `bbc` and `C14_6` changed together, within 50-100 ms, every time on that robot. That the
  front and rear strips share one safety circuit is inferred from this; check the wiring diagram.
- While any e-stop is active the MCU repeats `odomAvailability emc stop flag set to 1` and
  `traj-track error happend, errType:0` at ~100 Hz: consequences, not a trajectory fault
  (`KNOWN_NOISE`).
- After a reboot or an e-stop on a CE robot the safety PLC keeps the main contactor open (C14_4,
  NAV060066/67) until the physical CE reset/start button is pressed; until then the drives report
  low power (MCU `0x2224` MOC002224, `ErrorMotorDriverLowPower`). Consequence of the recovery, not
  a second fault.
- While the robot is offline, the RCS heartbeat (the `report.py` fault inventory) and the VOS Error
  History get no new records: a stuck edge can look like a 2-minute fault there.

## Steps

1. **Is it still pressed?** `report.py` section *State at the end of the logs*: codes still active
   with how long and through how many power cycles and ResetErrors, inputs still active
   (`EdgeTouched`, `C14_6Act`), and the MCU IO bits at the end (`fbc=1`, `bbc=1` = still pressed).
2. **Moving or standing when it first triggered?** The deep-dive says at what speed the edge was
   pressed (from the first `EdgeTouched` / `C14_6Act` edge, not the heartbeat time, which comes
   after the stop). Moving = it touched something (often low, below the lidar plane: check
   `window.py <dump> <t-2s> +4 --module obstacle,oa_detect_result` for nothing in the lidar zone);
   standing still = it hit nothing then. **Pressed for a second and the robot turned or shifted
   meanwhile = something hit the robot** (a person, a truck, another robot); report.py says so with
   how far it moved.
3. **Every press and release:** `signals.py <dump> <start> <end> --name 'Edge|C14_[56]|fbc|bbc'
   --max-changes 30`. Over the hours before the fault (`--name` with a long window) the edge should
   not change at all; flicker before the fault points to a loose connector or a worn strip.
4. **Raw evidence when mcu_logger covers it** (last ~30 min): `window.py <dump> <t> +5 --module
   mcu_logger --grep 'DevIOUpdate|contact|PushError|ChassisReset'`: `fbc:filted:0,new:1;id:231,data:
   0-108-...` (byte 1 = 0x6C, bit 4 = 0 -> pressed, as `valid=0`), and the `0x2521` push right after
   `motion_control reset`.
5. **Pressed or disconnected:** C14_6 set and C14_5 clear = the circuit reads *pressed* (contacts
   closed); C14_5 set = connection fault (open circuit). The raw safety PLC frame in mcu_logger
   (`StdId 0x261 0x02 data: 0002 0040 ...`, byte 1 = 0x40 = bit 6) shows which.
6. **Recovery timeline:** `online.py` (offline/online, which socket closes are not drops),
   `actions.py --name ResetError`, power cycles in *State at the end of the logs*, e-stop presses
   (`EMCStopDown`/`EMCStopUp`, C14_7), CE reset (C14_4InAct). Note where the robot stopped: off a
   floor code it needs pushing back onto one after the repair (NAV030021 at boot).

## Conclusions and on-site checks

- **Stays pressed at standstill and across power cycles** (C14_6=1, C14_5=0, fbc/bbc=1 from the
  first CAN frame after boot): the strip or its circuit is stuck closed: strip deformed or pinched
  in its rail, held by something under the robot, internally shorted (water, crushed), or the
  transfer board / safety input. Not software.
- **Triggered while driving, released after:** a real contact; find what it touched (map position,
  lidar, images) and whether it repeats there (`actions.py --path <line_code>`).
- On site: look for a deformed or pinched strip and anything pressing it, then isolate front vs
  rear. **Do not just unplug a strip**: the open circuit raises C14_5 / NAV060065 instead. Replace
  the strip under test with a known-good strip or the matching termination plug; if ResetError then
  clears MOC002521, that strip was the fault. If both test good, check the transfer board, the
  0x231 front panel and the 0x261 DBox / safety controller inputs.
- After repair: CE reset + start (contactor closes, no NAV060066), push the robot onto a floor code,
  ResetError, then register online (off a code it fails with NAV060060, `playbook_localization.md`).

## Seen in the fleet

- **M100, hit while standing.** The edge was pressed for 0.9 s and again seconds later, and the
  robot was pushed 42 mm and turned by 9°. Not a stuck strip: ask who or what was there.
- **M100, edge stuck pressed for 3 h.** Driving loaded at 0.72 m/s with nothing in the lidar zone,
  `EdgeTouched` + MCU `0x2521` (MOC002521), then `C14_6Act` (NAV060064) and QSH000008. The edge
  flickered while the robot was pushed; a ResetError then cleared everything and the robot stood
  healthy for 34 s, until the edge read pressed again **at standstill**. From then on `fbc`, `bbc`
  and C14_6 stayed set through 4 power cycles and 23 ResetErrors; the first CAN frames after the
  last boot already read pressed, and the raw safety frame showed C14_6 = 1, C14_5 = 0 (pressed,
  not open). Conclusion: a strip stuck pressed after the first contact (deformed, pinched or
  internally shorted) or the edge input circuit; which strip had to be found on site.
  - Ruled out: software state (survives power cycles), an unplugged strip (C14_5 = 0), the e-stop
    button (`estop` IO 0; `EMCStopDown` only during the operator's own presses), a lidar stop
    (`oa_status=0`), the network (`online.py`: 0 drops; the socket closes came while offline).
  - Side findings, not causal: NAV060066/67 and MOC002224 after each boot until the CE reset;
    NAV060063 from the operator's e-stop presses; position lost after the reboots (NAV030021,
    stopped ~1 m past a code); VOS Error History empty for the last 2 h (offline); `sick_nano`
    only logged connection errors while the R2000 did the obstacle detection.
  - Lessons: read *State at the end of the logs* before the inventory (the heartbeat inventory
    showed MOC002521 "lasting" 117 s); trigger speed decides the story (driving = contact,
    standing = stuck strip or circuit).
