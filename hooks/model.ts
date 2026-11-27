/**
 * The canvas row's model: what the project's canvas files say, reduced to the one row drawn above the prompt.
 *
 * Pure: the hooks module reads the files and hands their parsed content here, so the tests hold every rule without a disk.
 * The file shapes are the skill's own (tool/agent-status.mjs, tool/wait-handoff.mjs, core/note-state.mjs, core/handoff.ts).
 */
import type { CanvasRow } from './state'

/** A canvas slug, as the tools and the comments route accept it. */
export const SLUG = /^[a-z0-9][a-z0-9-]*$/

/** The Design System canvas: the server adds it once its parts are photographed, and no declaration names it. */
export const DESIGN_SYSTEM = 'design-system'

/** The markers a press on the canvas writes into `rounds/<slug>/`, as tool/wait-handoff.mjs reads them. */
export const HANDOFF_MARKER = 'handoff.json'
export const REQUEST_MARKER = /^request-([a-z-]+\.(?:desktop|tablet|phone)(?:\.[0-9a-f]{12})?)\.json$/
export const REPLY_MARKER = /^reply-(c\d+)\.json$/

/** The requests the Design System canvas owns: any waiter of the project takes them (core/handoff.ts SYSTEM_REQUESTS). */
export const SYSTEM_REQUESTS = ['build-design-system', 'run-cleanup']

/** The step a round leaves when it waits for the reviewer's go-ahead in the chat (tool/agent-status.mjs ASKED_STEP). */
export const ASKED_STEP = 'Waiting for your go-ahead in the chat'

/** A waiter's listening record, as the comments route and tool/wait-handoff.mjs read it. */
export const LISTENING_RECORD = /^listening-(\d+)\.json$/

/** The markers waiting in one canvas folder's listing. */
export function markersIn(names: readonly string[]): { handoff: boolean; requests: string[]; replies: string[] } {
  return {
    handoff: names.includes(HANDOFF_MARKER),
    requests: names.filter(name => REQUEST_MARKER.test(name)).sort(),
    replies: names.filter(name => REPLY_MARKER.test(name)).sort(),
  }
}

/** Whether a listing holds anything a waiter would take. */
export const hasMarkers = (names: readonly string[]): boolean => {
  const found = markersIn(names)
  return found.handoff || found.requests.length > 0 || found.replies.length > 0
}

/** One comment record as the signed review file keeps it; only the fields the row reads. */
type CommentRecord = {
  kind?: unknown
  consumedAt?: unknown
  removedAt?: unknown
  handedOffAt?: unknown
  question?: { text?: unknown; reply?: unknown } | null
}

const isNote = (one: CommentRecord) => !one.kind || one.kind === 'note'
const asking = (one: CommentRecord) => Boolean(one.question && one.question.text && !one.consumedAt && !one.question.reply)

/**
 * The open notes on a canvas, counted as the canvas counts them (core/note-state.mjs `noteState`): `waiting`, written and not
 * handed off yet (`handedOffAt` null); `sent`, carried by a Hand Off (`handedOffAt` set, or absent on a record from before it
 * was recorded) and not worked yet (`consumedAt` unset), leaving out a note whose box waits on the reviewer's answer.
 */
export function commentCounts(file: unknown): { waiting: number; sent: number } {
  const comments = (file as { comments?: unknown } | null)?.comments
  const counts = { waiting: 0, sent: 0 }
  if (!Array.isArray(comments)) return counts
  for (const one of comments as CommentRecord[]) {
    if (!one || !isNote(one) || one.consumedAt || one.removedAt) continue
    if (one.handedOffAt === null) counts.waiting += 1
    else if (!asking(one)) counts.sent += 1
  }
  return counts
}

/** A request button's own words, fixed per request (core/handoff.ts `requestLabel`). */
export function requestLabel(request: { id?: unknown; device?: unknown }): string | null {
  const device = ({ desktop: 'Desktop', tablet: 'Tablet', phone: 'Phone' } as Record<string, string>)[String(request.device)] ?? 'Desktop'
  switch (request.id) {
    case 'build-design-system':
      return 'Build Design System'
    case 'run-cleanup':
      return 'Run Cleanup'
    case 'capture-device':
      return `Capture ${device} Screens`
    case 'capture-screens':
      return 'Capture Screens'
    case 'build-user-flows':
      return 'Build User Flows'
    case 'explore-options':
      return 'Explore Options'
    case 'build-device-options':
      return `Build ${device} Options`
    case 'add-original':
      return 'Add Original'
    default:
      return null
  }
}

/** A canvas's name when its declaration's title is not known: the slug in words. */
export function nameFromSlug(slug: string): string {
  if (slug === DESIGN_SYSTEM) return 'Design System'
  const words = slug.split('-').filter(Boolean).join(' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The agent state of a canvas as `rounds/<slug>/agent.json` holds it (tool/agent-status.mjs), read defensively. */
export type AgentState = {
  startedAt: string | null
  finishedAt: string | null
  step: { text: string; done?: number; total?: number } | null
  sessionPid: number | null
}

const isTime = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value))
const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null)

export function agentState(record: unknown): AgentState | null {
  if (!record || typeof record !== 'object') return null
  const raw = record as Record<string, unknown>
  const rawStep = raw.step as Record<string, unknown> | null | undefined
  let step: AgentState['step'] = null
  if (rawStep && typeof rawStep.text === 'string' && rawStep.text.trim()) {
    const done = count(rawStep.done)
    const total = count(rawStep.total)
    step = { text: rawStep.text.trim().slice(0, 120), ...(done !== null && total !== null && total > 0 ? { done: Math.min(done, total), total } : {}) }
  }
  const session = raw.session as Record<string, unknown> | undefined
  const pid = session && Number.isSafeInteger(session.pid) && (session.pid as number) > 1 ? (session.pid as number) : null
  return {
    startedAt: isTime(raw.startedAt) ? raw.startedAt : null,
    finishedAt: isTime(raw.finishedAt) ? raw.finishedAt : null,
    step,
    sessionPid: pid,
  }
}

/** Work in progress: begun, and not ended since (tool/agent-status.mjs `isWorking`). */
export function isWorking(state: AgentState | null): boolean {
  if (!state?.startedAt) return false
  return !state.finishedAt || Date.parse(state.finishedAt) < Date.parse(state.startedAt)
}

/** How many screens a canvas's manifest holds (`shots/<slug>/manifest.json`), or the Design System's sets. */
export function screensIn(manifest: unknown): number {
  const shots = (manifest as { shots?: unknown } | null)?.shots
  if (Array.isArray(shots)) return shots.length
  const sets = (manifest as { sets?: unknown } | null)?.sets
  return Array.isArray(sets) ? sets.length : 0
}

/** Minutes and seconds, as a clock reads: 1:12, 12:05, 1:02:09. */
export function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, '0')
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`
}

/**
 * The words a run's step is shown with beside the canvas's name: the tools' known round steps read as one verb on the canvas
 * ("Capturing Checkout"); any other step keeps its own words after the name.
 */
export function stepLabel(text: string, title: string): string {
  const verbs: Record<string, string> = {
    'Capturing screens': 'Capturing',
    'Exploring the app': 'Exploring',
    'Preparing the options': 'Preparing options for',
    'Updating your comments': 'Updating comments on',
    'Checking the canvas': 'Checking',
  }
  const verb = verbs[text]
  return verb ? `${verb} ${title}` : `${title} · ${text.charAt(0).toLowerCase()}${text.slice(1)}`
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What Claude was handed, in words: "3 comments", "Build Design System", "your answer", joined with "and". */
export function handedWords(handed: { comments: number; requests: readonly string[]; replies: number }): string {
  const parts = [
    ...(handed.comments > 0 ? [plural(handed.comments, 'comment', 'comments')] : []),
    ...handed.requests,
    ...(handed.replies > 0 ? [handed.replies === 1 ? 'your answer' : `${handed.replies} answers`] : []),
  ]
  if (parts.length === 0) return 'the canvas'
  if (parts.length === 1) return parts[0]!
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

/** The row's one line of text, or for a run its label and figure; a run's clock reads the time the row was drawn for. */
export function rowText(row: CanvasRow): { text: string; figure?: string } {
  switch (row.kind) {
    case 'waiting': {
      const sent = row.sent ?? 0
      const parts = [
        ...(row.comments > 0 ? [`${plural(row.comments, 'comment', 'comments')} waiting`] : []),
        ...(sent > 0 ? [`${row.comments > 0 ? sent : plural(sent, 'comment', 'comments')} sent, not done yet`] : []),
      ]
      return { text: `${row.title} canvas · ${parts.join(' · ')}` }
    }
    case 'working':
      return { text: `Claude is working on ${row.what} from ${row.title}` }
    case 'run': {
      const elapsed = row.startedAt && row.now ? clock(row.now - Date.parse(row.startedAt)) : null
      const counted = row.total ? `${row.done ?? 0} of ${row.total}` : null
      const figure = [counted, elapsed].filter(Boolean).join(' · ')
      return { text: row.label, ...(figure ? { figure } : {}) }
    }
    case 'done':
      return { text: `${row.title} round ready · ${plural(row.screens, 'screen', 'screens')}` }
  }
}

/** A bar of `width` cells, filled for `done` of `total`, as the terminal draws the row's run inline. */
export function bar(done: number, total: number, width = 14): { filled: string; empty: string } {
  const cells = total > 0 ? Math.max(0, Math.min(width, Math.round((done / total) * width))) : 0
  return { filled: '█'.repeat(cells), empty: '░'.repeat(width - cells) }
}

/** One canvas as the tick sees it. */
export type CanvasView = {
  slug: string
  title: string
  /** Notes written and not handed off yet. */
  comments: number
  /** Notes a Hand Off carried that are not worked yet. */
  sent: number
  commentsAt: number
  agent: AgentState | null
  /** Whether the agent's recorded session still runs: false only when it is known to be gone. */
  sessionAlive: boolean
  screens: number
  /** When its run or its pictures last changed, in milliseconds. */
  activeAt: number
}

/**
 * The one row for the project, most pressing first: Claude working on what this session handed it, then a run in progress,
 * then a finished round not yet looked at, then open notes (waiting to be sent, or sent and not done yet). Null when nothing is worth a line.
 */
export function pickRow(
  canvases: readonly CanvasView[],
  context: { working: { slug: string; what: string } | null; done: { slug: string } | null },
): CanvasRow | null {
  const bySlug = new Map(canvases.map(one => [one.slug, one]))
  const running = canvases
    .filter(one => isWorking(one.agent) && one.sessionAlive && one.agent?.step && one.agent.step.text !== ASKED_STEP)
    .sort((a, b) => Date.parse(b.agent!.startedAt!) - Date.parse(a.agent!.startedAt!))
  const counted = running.find(one => one.agent!.step!.total)
  if (context.working) {
    const slug = context.working.slug
    const canvas = bySlug.get(slug)
    const title = canvas?.title ?? nameFromSlug(slug)
    /* A run with counts says more than the working line; the working line stands for everything else. */
    if (counted) return runRow(counted)
    return { kind: 'working', slug, title, what: context.working.what }
  }
  if (counted) return runRow(counted)
  if (context.done) {
    const canvas = bySlug.get(context.done.slug)
    if (canvas) return { kind: 'done', slug: canvas.slug, title: canvas.title, screens: canvas.screens }
  }
  if (running[0]) return runRow(running[0])
  const waiting = canvases.filter(one => one.comments > 0 || one.sent > 0).sort((a, b) => b.commentsAt - a.commentsAt)[0]
  if (waiting) return { kind: 'waiting', slug: waiting.slug, title: waiting.title, comments: waiting.comments, sent: waiting.sent }
  return null
}

function runRow(canvas: CanvasView): CanvasRow {
  const step = canvas.agent!.step!
  return {
    kind: 'run',
    slug: canvas.slug,
    title: canvas.title,
    label: stepLabel(step.text, canvas.title),
    ...(step.total ? { done: step.done ?? 0, total: step.total } : {}),
    startedAt: canvas.agent!.startedAt,
  }
}
