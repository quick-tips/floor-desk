// The robot_states tool: what the robot system (RCS) recorded of its robots, asked of the site's
// FloorPicks server (../floorPicks.ts). It has what VOS's Error History leaves out (warnings, pauses,
// the robot system's own RTS… and RMS… codes), and every robot at once.
//
// Its times are by the robot system's clock. The robots' own run behind it: by 0 to 56 s in 23 dumps
// of one site, about 2 s more each day until a robot's clock is set again, so by the same amount all
// through a dump. A window is therefore read longer at both ends, and the agent is told how to find
// the difference.

import { wallAtOffset } from "../../shared/vos";
import { getRobotStates, type RobotState } from "../floorPicks";
import { getDumpErrors } from "../vos";
import { type Ctx, robotOf } from "./context";
import { findInVos } from "./otherDumps";

/** Read before and after the window, as the clocks differ. */
const CLOCK_SLACK_MS = 120_000
/** The most states FloorPicks gives at once. */
export const MAX_STATES = 2000
/** The same state beginning this close together on this many robots is listed as one. */
const TOGETHER_MS = 5000
const TOGETHER_ROBOTS = 3
/** Robots listed in the count per robot. */
const TOP_ROBOTS = 20

export interface RobotStatesArgs {
  robot?: string
  all_robots?: boolean
  codes?: string[]
  job?: string
  trouble_only?: boolean
  limit: number
}

export async function robotStates(
  ctx: Ctx,
  w: { from: number; to: number },
  args: RobotStatesArgs
): Promise<string> {
  const loc = ctx.settings.locations.find((l) => l.id === ctx.dump.locationId)
  if (!loc?.floorPicksServer) {
    throw new Error(
      "This dump's location has no FloorPicks server, which the robot system's history is read through (the user can set one on the Locations page). Carry on with the logs and VOS."
    )
  }
  const all = !!args.all_robots
  const robot = all ? undefined : await codeOf(ctx, args.robot)
  const own = (await getDumpErrors(ctx.dump.id))?.robot?.code
  const codes = (args.codes ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean)
  const job = args.job?.trim() || undefined
  // every robot's normal work would bury the rest
  const trouble = args.trouble_only ?? (all && !job && !codes.length)
  const r = await getRobotStates(loc, {
    from: w.from - CLOCK_SLACK_MS,
    to: w.to + CLOCK_SLACK_MS,
    robot,
    codes,
    job,
    trouble,
    limit: all ? MAX_STATES : args.limit
  })

  const time = (epoch: number): string =>
    ctx.dump.utcOffsetMin === undefined
      ? ctx.clock.format(epoch)
      : wallAtOffset(epoch, ctx.dump.utcOffsetMin)
  const events = all ? together(r.states) : r.states.map((s) => [s])
  const shown = events.slice(-args.limit)
  const asked = [
    all ? 'every robot' : `robot ${robot}${robot === own ? ' (this robot)' : ''}`,
    `${ctx.clock.format(w.from)} to ${ctx.clock.format(w.to)}`,
    codes.length && `codes ${codes.join(', ')}`,
    job && `job ${job}`,
    trouble && 'only errors, codes, pauses, shutdowns and robots not online'
  ]
  const head = `The robot system's record of ${asked.filter(Boolean).join(', ')}: ${r.states.length} state(s)`
  if (!r.states.length) {
    const known = r.robots?.join(', ')
    return [
      `${head}.`,
      robot && r.robots && !r.robots.includes(robot)
        ? `It knows no robot "${robot}" around then. It has: ${known || 'none'}.`
        : 'Nothing matched.',
      ...keptNote(r.keptFrom, w.from, time)
    ].join('\n')
  }
  const lines = [
    `${head}${shown.length < events.length ? `, the newest ${shown.length} of ${events.length} lines listed` : ''}.`,
    ...(r.more
      ? ['There were more: only the newest were read. Ask for a shorter window for the rest.']
      : []),
    ...keptNote(r.keptFrom, w.from, time),
    `Times are by the robot system's clock, shown in ${ctx.clock.label}. The robots' own clocks run behind it, by up to a minute or so and by the same amount all through a dump, so 2 minutes more are listed at both ends. For the exact difference, take a job number (jobSn) from this list that is in the robot's nav_client action_handle log (not the first one there, which may have begun before the log): its first line there and the start of its BUSY state here are the same moment.`,
    'READY = given a job, LOCKED = held for a job (mostly at a station), PAUSE = paused by the robot system, SHUTDOWN = offline with it, PREPARE = coming online. States under a second with no code are left out.',
    ...(r.states.some((s) => s.codes.some((c) => /^R[TM]S/.test(c)))
      ? [
          "RTS… and RMS… codes are the robot system's own. No robot's error dictionary has them, so report them as they are and don't guess what they mean."
        ]
      : []),
    ...(all ? [countLine(r.states, own)] : []),
    `Columns: start | ${all ? 'robot | ' : ''}state | lasted | codes | job${all ? ' (or, for several robots at once, which)' : ''}.`
  ]
  return [...lines, ...shown.map((e) => eventLine(e, all, own, time))].join('\n')
}

/** The robot system's code for a robot, the same as VOS's: this robot's, or that of the one given. */
async function codeOf(ctx: Ctx, wanted: string | undefined): Promise<string> {
  const given = wanted?.trim()
  // a code is taken as it is, so that VOS isn't needed for it
  if (given && !/^\d+(\.\d+){3}$/.test(given)) return given
  const { code } = given ? await findInVos(ctx, given) : await robotOf(ctx)
  if (!code) {
    throw new Error(
      `VOS has no robot code for ${given ?? 'this robot'}. Give robot its code, or use all_robots to see the codes there are.`
    )
  }
  return code
}

/** States of one kind that began together on several robots, as one event; the rest on their own. */
function together(states: RobotState[]): RobotState[][] {
  const start = (s: RobotState): number => Date.parse(s.at)
  const latest = new Map<string, RobotState[]>()
  const events: RobotState[][] = []
  for (const s of states) {
    const kind = [stateText(s), s.codes.join(), s.error].join('|')
    const event = latest.get(kind)
    if (event && start(s) - start(event[0]) <= TOGETHER_MS) event.push(s)
    else {
      const next = [s]
      latest.set(kind, next)
      events.push(next)
    }
  }
  return events
    .flatMap((e) => (robotsOf(e).length < TOGETHER_ROBOTS ? e.map((s) => [s]) : [e]))
    .sort((a, b) => start(a[0]) - start(b[0]))
}

const robotsOf = (states: RobotState[]): string[] => [...new Set(states.map((s) => s.robot))]

function eventLine(
  event: RobotState[],
  withRobot: boolean,
  own: string | undefined,
  time: (epoch: number) => string
): string {
  const [first] = event
  const at = Date.parse(first.at)
  const many = event.length > 1
  const robots = robotsOf(event)
  const spans = event.map((s) => s.ms ?? Infinity).sort((a, b) => a - b)
  const [least, most] = [spans[0], spans[spans.length - 1]].map(lasted)
  const apart = (Date.parse(event[event.length - 1].at) - at) / 1000
  const parts = [
    time(at),
    many
      ? `${robots.length} robots ${apart < 0.05 ? 'at once' : `within ${apart.toFixed(1)} s`}${own && robots.includes(own) ? ', this one too' : ''}`
      : withRobot && `${first.robot}${first.robot === own ? ' (this robot)' : ''}`,
    // not part of what makes an event one: a stop finds some robots loaded and others not
    `${stateText(first)}${!many && first.loaded ? ', loaded' : ''}`,
    least === most ? least : `${least} to ${most}`,
    first.codes.length && `${first.codes.join(',')}${first.error ? '' : ' (warning)'}`,
    many ? robots.join(', ') : first.job || first.jobType
  ]
  return `- ${parts.filter(Boolean).join(' | ')}`
}

/** A state with what is out of the ordinary about it: in error, not online or connected, why. */
function stateText(s: RobotState): string {
  const said = [s.state, s.online, s.network, 'ACTION_SENT', 'LOCK']
  return [
    s.state || '?',
    s.error && s.state !== 'ERROR' && 'in error',
    s.online !== 'REGISTERED' && s.online,
    s.network !== 'CONNECTED' && s.network,
    s.cause && !said.includes(s.cause) && `cause ${s.cause}`
  ]
    .filter(Boolean)
    .join(', ')
}

/** "17.7 s", "1 min 34 s", "31 h 55 min"; Infinity is a state the robot is still in. */
function lasted(ms: number): string {
  if (ms === Infinity) return 'still on'
  if (ms < 60e3) return `${(ms / 1000).toFixed(1)} s`
  const s = Math.round(ms / 1000)
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`
  const min = Math.round(s / 60)
  return `${Math.floor(min / 60)} h ${min % 60} min`
}

function countLine(states: RobotState[], own: string | undefined): string {
  const n = new Map<string, number>()
  for (const s of states) n.set(s.robot, (n.get(s.robot) ?? 0) + 1)
  const list = [...n].sort((a, b) => b[1] - a[1])
  const top = list
    .slice(0, TOP_ROBOTS)
    .map(([robot, count]) => `${robot}${robot === own ? ' (this robot)' : ''} ${count}`)
  const rest = list.length - top.length
  return `States per robot (${list.length}): ${top.join(', ')}${rest ? `, and ${rest} more` : ''}.`
}

function keptNote(
  keptFrom: string | null,
  from: number,
  time: (epoch: number) => string
): string[] {
  const kept = keptFrom ? Date.parse(keptFrom) : NaN
  return kept > from ? [`The robot system keeps nothing from before ${time(kept)}.`] : []
}
