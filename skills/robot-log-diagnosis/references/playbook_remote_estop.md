# Playbook: remote / safety-PLC stop (NAV060097) and a robot stuck after one

**Status: verified on M5F** (two dumps, one site, December 2026). Other models with a remote
e-stop input should behave alike; check the signal names with `params.py`.

NAV060097 "Remote emergency stop triggered" means a stop from outside the robot: the site's safety
PLC (a zone e-stop, a gate, a person entering a fenced area) opened the robot's remote e-stop / safe
stop input. It is **warn** level, so VOS Error History does not record it, and the RCS heartbeat
may show nothing: a robot that stopped ten times in a day can show 0 faults there.

## Steps

1. **When the PLC held the stop.** `signals.py <dump> <t-10s> <t+5min> --name 'SS1|RemoteEMC|CE_BTN|RESET|START|PAUSE'`:
   `SafeStopSS1Act` -> `SafeStopSS1InAct` is the PLC's stop and release; `RemoteEMCStop`, context
   `REMOTE_EMC_STOP_ACTIVE`, `NeedRecoverRemoteEMC`, `PAUSE_FLAG` follow it. `params.py <dump> signal
   'safeStopSS1|remoteEMCStop'` shows the CAN inputs behind them.
2. **The sequence.** The RCS usually pauses the robot first: system_tcp / action_handle `intervene`
   `PAUSE` 0.3-0.7 s before the stop. Then `SoftStop`, NAV060097. Recovery on the robot: RESET
   (`CE_BTN_4`, the robot goes offline) then START (`CE_BTN_5`, it registers again ~20 s later), then
   the RCS sends RECOVER. `online.py` shows the RESET's offline as robot-side, not an operator's.
3. **The cause is outside the robot.** Stops at many positions, and while idle, point to a site
   zone event: ask the site which zone or gate tripped. Several robots stopped in the same minute =
   one PLC zone. The robot system's record of all robots (`robot_states` in the FloorDesk app) shows
   it at a glance: `PAUSE` on many robots within a second (31 within 0.5 s at one site), then
   NAV060097 and `UNREGISTERED`, from RESET to START, on the few that report the stop (3 of those
   31). Without it, the VOS Event Trace of all robots shows who was handled at the time.
4. **Pressed too early.** A RESET or START before `SafeStopSS1InAct` was pressed while the PLC still
   held the stop. nav_default can then log no new `RemoteEMCStop` edge (the PLC dropped the input for
   less than 0.5 s), and START clears NAV060097 although the stop is still there: trust
   `SafeStopSS1InAct`, not the error list.

   report.py's deep-dive of a NAV060097 prints this sequence, up to a minute after the PLC let go.
   When nav_default has no edge, `signals.py --source can --name 'remote|safeStop|CE_BTN'` reads the
   raw safety frames.

## Offline by itself, no fault in VOS (verified, one M5F)

A RESET with no START after it takes the robot offline (`[BTN_4_Active] ... add action Offline`) and
leaves it there, with the warning NAV060097 cleared and nothing in VOS. *State at the end of the
logs* lists such times offline with their cause. Seen after a zone stop: several robots went offline
at the same moment and stood for 18 min until someone put them back online from VOS.

- **Several robots at once = the site's PLC sent the RESET** (inferred): VOS Event Trace of all
  robots, hardware events `RESET position N` / `START position N`. Those times are each robot's own
  clock, tens of seconds apart. Ask the site why START did not follow.
- `Determined as standalone CE` in the VOS Event Trace is logged at every boot and is not a fault:
  robots linked to the safety PLC add `Determined as system CE` about 10 s later, many never do.
- **Flags left behind.** Brought back from VOS (ResetError + online) instead of with START, the
  robot keeps `RESET_FLAG` and `REMOTE_EMC_STOP_ACTIVE` set. report.py lists the flags still set at
  the end. With `RESET_FLAG` the next RESET is refused; with `REMOTE_EMC_STOP_ACTIVE` motion faults
  stay out of every report (a later obstacle stop reached the RCS only as QSH000007). The second one
  often stays on after normal recoveries too, so it is no sign that the PLC still holds the robot.

## Stuck after a remote stop: ResetError rejected, QSH000001, QSH000005

A RESET pressed while the PLC still held the stop can leave the robot's own state stale
(`[RemoteEMC] keep REMOTE_EMC_STOP_ACTIVE unchanged after reset`, `RESET_FLAG` true with no START
after it). Later stops then lock it:

- online fails with QSH000001; report.py's deep-dive shows the reason from system_tcp
  (`*registration_check.py: planner state not idle, forbid register`);
- every ResetError is rejected (nav_default `action ResetError rejected ,robot is in pause status`;
  a later RESET: `reset flag is true, reject`), and ~40 s after each, QSH000005: nav_client gave up
  after 10 tries (`Failed to send nav action after 10 count`), not a lost connection;
- planner_control `controller state changed, cur:-2` (MCU exception) never changes: only a
  ResetError that runs (`SendResetCmd`) leaves -2;
- a real fault can be hidden for hours: report.py's inventory lists codes nav_default filtered
  (`[ReportErrorMsg] filter motion-control error in remote emc mode, code=MOC002520`).

Check `window.py <dump> <start> <end> --module nav_default --grep 'RESET_FLAG|START_FLAG|PAUSE_FLAG|REMOTE_EMC|BTN_[45]_Active|RemoteEMC|rejected'`
and `--module planner_control --grep 'controller state changed'`. Recovery: reboot, home the tray,
AssignLocation on a code, ResetError, online. Report it to the vendor as a state-machine defect.
The Lua scripts in params-v9.json for these buttons may not be what runs on this firmware
(nav_default logs `nav_script.cc ... [BTN_4_Active]`): follow the log lines.

## Seen in the fleet

- **M5F, ten NAV060097 in one day** at many positions, VOS Error History empty. After one, the
  operator pressed RESET and START while the PLC still held the stop; `SafeStopSS1InAct` came 1 min
  50 s later. Cause: the site's zone stops, not the robot.
- **M5F stuck 4 h after two remote stops.** RESET while latched, no START; a body e-stop press less
  than a minute later (held 9 s) put the planner in -2; the next remote stop set PAUSE_FLAG for
  good. ResetError rejected 36 times, QSH000001 / QSH000005 over and over, MOC002520 filtered out of
  every report for 3.8 h. Only a power cycle cleared it. A later firmware (`356m5_00_19_01`) clears
  `RESET_FLAG` at the next remote stop, so this lock should not last there.
- **M5F (`356m5_00_19_01`), offline by itself for 18 min.** Two zone stops 15 min apart: after the
  first the RESET was followed by START and the robot went on, after the second there was no START.
