/**
 * The canvas mod's model: what the project's canvas files say, reduced to what the mod acts on (a press to take, work to leave
 * alone, a finished round to tell of).
 *
 * Pure: the hooks module reads the files and hands their parsed content here, so the tests hold every rule without a disk.
 * The file shapes are the skill's own (tool/agent-status.mjs, tool/wait-handoff.mjs, core/note-state.mjs, core/handoff.ts).
 */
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

/** One canvas as the tick sees it. */
export type CanvasView = {
  slug: string
  title: string
  /** When its comments file last changed, in milliseconds. */
  commentsAt: number
  agent: AgentState | null
  /** Whether the agent's recorded session still runs: false only when it is known to be gone. */
  sessionAlive: boolean
  screens: number
  /** When its run or its pictures last changed, in milliseconds. */
  activeAt: number
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What the notification of a finished round says: one canvas's round, or a run that made several canvases. */
export function readyWords(ready: { title: string; screens: number; canvases?: number }): string {
  const screens = plural(ready.screens, 'screen', 'screens')
  return ready.canvases && ready.canvases > 1 ? `${ready.canvases} canvases ready · ${screens}` : `${ready.title} round ready · ${screens}`
}
