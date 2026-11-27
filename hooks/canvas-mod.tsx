/**
 * The Design Canvas mod: one quiet row above the prompt for the project's canvas, and the canvas's presses reaching this chat
 * by themselves.
 *
 * - The session listens on every canvas with pictures: it keeps the listening record the canvas reads
 *   (`rounds/<slug>/listening-<pid>.json`, the session's own pid, refreshed every second), so the canvas offers Send and the
 *   request buttons while this session is open.
 * - A press (a Hand Off's `handoff.json`, a request's `request-*.json`, an answer's `reply-*.json`) is taken only by the skill's
 *   own waiter, `tool/wait-handoff.mjs`, run here with its own flags: it claims the marker by renaming it (so two sessions never
 *   both take one), builds the prompt from the signed review file, and prints it. The printed prompt is queued as a turn of
 *   this chat; nothing a page wrote becomes text here.
 * - Presses are taken only while the chat is idle, and the end of each turn runs the waiter for any canvas this session is
 *   working on, which is what ends that work on the canvas (the same step the skill's hand-over took by starting the waiter).
 * - The row shows, most pressing first: Claude working on what was handed over, a run in progress with its counts, a finished
 *   round, open notes (waiting to be sent, or sent and not done yet). No open note: no row.
 * - A snap run is one run however many canvases it makes (`rounds/_passed/snap-run.json`, tool/passed-state.mjs): one progress
 *   across all of them, done only when the run ends, and one finished round when it ends ready. Open goes to the canvas list
 *   when the run made several canvases, and never to a canvas the reviewer's page does not hold.
 */
import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import {
  agentState,
  bar,
  ASKED_STEP,
  DESIGN_SYSTEM,
  hasMarkers,
  handedWords,
  isWorking,
  LISTENING_RECORD,
  nameFromSlug,
  pickRow,
  requestLabel,
  rowText,
  screensIn,
  SLUG,
  commentCounts,
  type AgentState,
  type CanvasView,
} from './model'
import type { CanvasRow } from './state'

type Engine = EngineInterface

const PLUGIN = 'design-canvas'
const row = atom({ plugin: 'design-canvas', key: 'row' } as const, null, { shape: 'row-1' })

/** How often the canvas files are looked at, and the listening record refreshed (the route counts it for five seconds). */
const TICK_MS = 1000
/** A waiter that printed nothing this long after saying it waits has taken nothing: another session took the press. */
const IDLE_WAITER_MS = 1500
/** The longest a waiter is given to build its prompt. */
const WAITER_CAP_MS = 180_000
/** How long a project without a canvas waits before it is looked at again. */
const NO_CANVAS_RETRY_MS = 10_000

/** What one run of the waiter was handed, read from the markers before it ran and its records after. */
type Handed = { comments: number; requests: string[]; replies: number }

/** The section the model reads: the waiter is this mod's to run while it is loaded. */
const LISTENING_SECTION = {
  id: `${PLUGIN}:listening`,
  scope: 'session' as const,
  text:
    'Design Canvas: this session runs the Design Canvas mod, which listens on the project\'s canvases and starts a turn by ' +
    'itself when the reviewer presses Hand Off, a request button or an answer\'s send on a canvas. Do not start ' +
    'tool/wait-handoff.mjs in the background in this session, even where a hand-off prompt or a tool\'s next: line says to: ' +
    'the end of your turn does what starting it did. `wait-handoff.mjs --now` still prints the current prompt at once.',
}

/* Kept in the module: a reload starts them over, and the next tick reads the files again. */
let root: string | null = null
let lookedForRootAt = -Infinity
let rootIsSessionFolder = false
let pid: string | null = null
let pluginData: string | null = null
let startedAt = ''
let turnRunning = false
let submitting = false
let ticking = false
let working: { slug: string; what: string } | null = null
let done: { slug: string } | null = null
let windowFocused: boolean | null = null
let timer: { cancel: () => void } | null = null
const madeFolders = new Set<string>()
const wasWorking = new Map<string, boolean>()
const agentCache = new Map<string, { at: number; state: AgentState | null }>()
const commentCache = new Map<string, { at: number; waiting: number; sent: number }>()
const screenCache = new Map<string, { at: number; screens: number }>()
const aliveCache = new Map<number, { at: number; alive: boolean }>()
let titles: Record<string, string> = {}
let titlesAt = -Infinity
let lastRow = 'null'
let lastViews: CanvasView[] = []

/** A snap run's progress as tool/passed-state.mjs writes it, read defensively. */
type SnapRun = {
  pid: number
  startedAt: string | null
  endedAt: string | null
  ready: boolean | null
  label: string
  done?: number
  total?: number
  canvases: { slug: string; title: string }[]
}
const STOPPED_STEP = 'The last run stopped: fix in progress'
let snapRun: SnapRun | null = null
let snapRunAt = -1
let snapRunAlive = false
/** The snap run whose end was already shown, by its start. */
let shownRunEnd: string | null = null
/** A finished snap run that made several canvases: one row for all of them. */
let doneRun: { count: number; screens: number } | null = null

function snapRunOf(record: unknown): SnapRun | null {
  if (!record || typeof record !== 'object') return null
  const raw = record as Record<string, unknown>
  if (!Number.isSafeInteger(raw.pid) || (raw.pid as number) <= 1) return null
  const time = (value: unknown) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : null)
  const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) >= 0 ? (value as number) : null)
  const canvases = Array.isArray(raw.canvases)
    ? (raw.canvases as { slug?: unknown; title?: unknown }[])
        .filter(one => typeof one?.slug === 'string' && SLUG.test(one.slug))
        .map(one => ({ slug: one.slug as string, title: typeof one.title === 'string' && one.title.trim() ? one.title.trim() : nameFromSlug(one.slug as string) }))
    : []
  const done = count(raw.done)
  const total = count(raw.total)
  return {
    pid: raw.pid as number,
    startedAt: time(raw.startedAt),
    endedAt: time(raw.endedAt),
    ready: typeof raw.ready === 'boolean' ? raw.ready : null,
    label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 120) : 'Exploring the app',
    ...(done !== null && total !== null && total > 0 ? { done: Math.min(done, total - (time(raw.endedAt) ? 0 : 1)), total } : {}),
    canvases,
  }
}

/** Where a run's row opens: its one canvas, or the canvas list (an empty slug) when it made several or none yet. */
const runSlug = (run: SnapRun) => (run.canvases.length === 1 ? run.canvases[0]!.slug : '')

/** The row a snap run stands for, or null: its progress while it runs, its stop while Claude fixes it. */
function snapRow(views: readonly CanvasView[]): CanvasRow | null {
  const run = snapRun
  if (!run) return null
  const title = run.canvases.length === 1 ? run.canvases[0]!.title : 'Canvases'
  if (!run.endedAt && snapRunAlive)
    return { kind: 'run', slug: runSlug(run), title, label: run.label, ...(run.total ? { done: run.done ?? 0, total: run.total } : {}), startedAt: run.startedAt }
  if (run.endedAt && run.ready === false) {
    const mine = new Set(run.canvases.map(one => one.slug))
    const fixing = views.some(view => mine.has(view.slug) && isWorking(view.agent) && view.sessionAlive && view.agent?.step?.text === STOPPED_STEP)
    if (fixing) return { kind: 'run', slug: runSlug(run), title, label: STOPPED_STEP, startedAt: run.startedAt }
  }
  return null
}

/** The row's words: a finished run of several canvases reads as one. */
function wordsOf(current: CanvasRow): { text: string; figure?: string } {
  if (current.kind === 'done' && current.slug === '') return { text: `${current.title} ready · ${current.screens} ${current.screens === 1 ? 'screen' : 'screens'}` }
  return rowText(current)
}

const canvasDir = () => `${root}/design-canvas`
const roundsOf = (slug: string) => `${canvasDir()}/rounds/${slug}`

async function readJson($: Engine, path: string): Promise<unknown> {
  try {
    return JSON.parse(String(await $.fs.read(path)))
  } catch {
    return null
  }
}
async function list($: Engine, path: string) {
  try {
    return await $.fs.list(path)
  } catch {
    return []
  }
}
function debug($: Engine, line: string) {
  $.ui.log(`${PLUGIN}: ${line}`, { to: 'debug' })
}

/** Whether `dir/design-canvas` is a project's canvas data folder; a copy of the skill itself (its repository) never is. */
async function holdsCanvas($: Engine, dir: string): Promise<boolean> {
  const folder = `${dir}/design-canvas`
  try {
    if ((await $.fs.stat(folder)).kind !== 'dir') return false
  } catch {
    return false
  }
  if ((await $.fs.exists(`${folder}/SKILL.md`)) || (await $.fs.exists(`${folder}/.claude-plugin`))) return false
  for (const marker of ['settings.json', 'shots', 'project']) if (await $.fs.exists(`${folder}/${marker}`)) return true
  return false
}

/** Stops listening on the current root's canvases, as the end of the session does. */
async function stopListening($: Engine) {
  if (!root || !pid) return
  const files = lastViews.map(view => `${roundsOf(view.slug)}/listening-${pid}.json`)
  if (files.length > 0) await $.process.run(['rm', '-f', ...files]).catch(() => undefined)
}

/**
 * The project's root: the nearest folder up from the session's that holds a canvas data folder. Until that is the session's
 * own folder, it is looked for again now and then, so a canvas made after the session started, nearer than the one found,
 * replaces it.
 */
async function findRoot($: Engine, now: number): Promise<string | null> {
  if (rootIsSessionFolder || now - lookedForRootAt < NO_CANVAS_RETRY_MS) return root
  lookedForRootAt = now
  const start = await $.session.cwd()
  let found: string | null = null
  let dir = start
  for (let hops = 0; hops < 12 && dir; hops += 1) {
    if (await holdsCanvas($, dir)) {
      found = dir
      break
    }
    const up = dir.replace(/\/[^/]+\/?$/, '')
    if (up === dir || !up) break
    dir = up
  }
  if (found !== root) {
    await stopListening($)
    if (root) debug($, `left the canvas at ${root} for ${found ?? 'none'}`)
    root = found
    lastViews = []
    agentCache.clear()
    commentCache.clear()
    screenCache.clear()
    wasWorking.clear()
    titles = {}
    titlesAt = -Infinity
    /* Waiters on the old root end once they say they wait. */
    for (const one of waiters.values()) one.keep = false
    if (!root) await publish($, [])
  }
  rootIsSessionFolder = root !== null && root === start
  return root
}

/** The canvases with pictures, as the waiter and the comments route count them: a manifest, or the Design System's parts. */
async function canvasSlugs($: Engine): Promise<string[]> {
  const shots = await list($, `${canvasDir()}/shots`)
  const slugs: string[] = []
  for (const entry of shots) {
    if (entry.kind !== 'dir') continue
    if (entry.name === '_system') {
      if (await $.fs.exists(`${canvasDir()}/shots/_system/manifest.json`)) slugs.push(DESIGN_SYSTEM)
      continue
    }
    if (SLUG.test(entry.name) && entry.name.length <= 64 && (await $.fs.exists(`${canvasDir()}/shots/${entry.name}/manifest.json`))) slugs.push(entry.name)
  }
  return slugs.sort()
}

/** Keeps this session's listening record on a canvas fresh, the same record a waiter keeps (`listen` in wait-handoff.mjs). */
async function listen($: Engine, slug: string) {
  const dir = roundsOf(slug)
  if (!madeFolders.has(dir)) {
    await $.process.run(['mkdir', '-p', dir]).catch(() => undefined)
    madeFolders.add(dir)
  }
  await $.fs.write(`${dir}/listening-${pid}.json`, `${JSON.stringify({ pid: Number(pid), startedAt })}\n`).catch(() => undefined)
}

/** Whether a recorded session still runs; this session counts as running, others are asked of the system now and then. */
async function sessionAlive($: Engine, sessionPid: number | null, now: number): Promise<boolean> {
  if (sessionPid === null || String(sessionPid) === pid) return true
  const cached = aliveCache.get(sessionPid)
  if (cached && now - cached.at < 5000) return cached.alive
  let alive = true
  try {
    alive = (await $.process.run(['kill', '-0', String(sessionPid)], { timeoutMs: 3000 })).exitCode === 0
  } catch {
    /* Unknown is never taken as gone. */
  }
  aliveCache.set(sessionPid, { at: now, alive })
  return alive
}

/** The canvases' titles from the running canvas server, which already read the declaration; the slug in words otherwise. */
async function refreshTitles($: Engine, now: number) {
  if (now - titlesAt < 30_000) return
  titlesAt = now
  const records = [await readJson($, `${canvasDir()}/rounds/server.json`)]
  for (const entry of await list($, `${canvasDir()}/rounds/servers`)) {
    if (entry.name.endsWith('.json')) records.push(await readJson($, `${canvasDir()}/rounds/servers/${entry.name}`))
  }
  for (const record of records) {
    const { url, project } = (record ?? {}) as { url?: unknown; project?: unknown }
    if (project !== root || typeof url !== 'string' || !/^http:\/\/(localhost|127\.0\.0\.1):\d+\/design-canvas$/.test(url)) continue
    try {
      const answer = await $.http.fetch(`${url.slice(0, -'/design-canvas'.length)}/api/design-canvas/declaration`)
      if (!answer.ok) continue
      const canvases = (JSON.parse(answer.text) as { canvases?: Record<string, { title?: unknown }> }).canvases ?? {}
      const found: Record<string, string> = {}
      for (const [slug, one] of Object.entries(canvases)) if (typeof one?.title === 'string' && one.title.trim()) found[slug] = one.title.trim()
      titles = found
      return
    } catch {
      /* That server is gone: the next record. */
    }
  }
}

const titleOf = (slug: string) => titles[slug] ?? nameFromSlug(slug)

/** One canvas as the row reads it, each file read again only when it changed. */
async function viewOf($: Engine, slug: string, names: readonly { name: string; mtimeMs: number }[], now: number): Promise<CanvasView> {
  const agentEntry = names.find(one => one.name === 'agent.json')
  let agent: AgentState | null = null
  if (agentEntry) {
    const cached = agentCache.get(slug)
    if (cached && cached.at === agentEntry.mtimeMs) agent = cached.state
    else {
      agent = agentState(await readJson($, `${roundsOf(slug)}/agent.json`))
      agentCache.set(slug, { at: agentEntry.mtimeMs, state: agent })
    }
  }
  let commentsAt = 0
  let comments = 0
  let sent = 0
  const commentsFile = `${canvasDir()}/comments/${slug}.json`
  try {
    commentsAt = (await $.fs.stat(commentsFile)).mtimeMs
    const cached = commentCache.get(slug)
    if (cached && cached.at === commentsAt) ({ waiting: comments, sent } = cached)
    else {
      ;({ waiting: comments, sent } = commentCounts(await readJson($, commentsFile)))
      commentCache.set(slug, { at: commentsAt, waiting: comments, sent })
    }
  } catch {
    /* No comments yet. */
  }
  let screens = 0
  let activeAt = agentEntry?.mtimeMs ?? 0
  const manifest = slug === DESIGN_SYSTEM ? `${canvasDir()}/shots/_system/manifest.json` : `${canvasDir()}/shots/${slug}/manifest.json`
  try {
    const at = (await $.fs.stat(manifest)).mtimeMs
    activeAt = Math.max(activeAt, at)
    const cached = screenCache.get(slug)
    if (cached && cached.at === at) screens = cached.screens
    else {
      screens = screensIn(await readJson($, manifest))
      screenCache.set(slug, { at, screens })
    }
  } catch {
    /* Read again on the next tick. */
  }
  const sessionPid = agent?.sessionPid ?? null
  const alive = isWorking(agent) ? await sessionAlive($, sessionPid, now) : true
  return { slug, title: titleOf(slug), comments, sent, commentsAt, agent, sessionAlive: alive, screens, activeAt }
}

/** The waiters this session runs, by canvas: `keep` while the chat is idle, so the next press is taken at once. */
const waiters = new Map<string, { keep: boolean }>()

/**
 * Runs the skill's waiter on one canvas. A kept waiter waits for the next press, as the waiter the skill's hand-over started
 * did; one not kept (or no longer kept, once a turn starts) is ended as soon as it says it waits with nothing taken, which is
 * also what happens when another session took the press first. A waiter that prints a prompt starts a turn with it. Its
 * stdout goes to a file of this plugin's data folder, so a long prompt is read whole after the waiter exits.
 */
async function runWaiter($: Engine, slug: string, keep: boolean) {
  if (!root || !pluginData || waiters.has(slug)) return
  const state = { keep }
  waiters.set(slug, state)
  const ownRounds = roundsOf(slug)
  const began = await $.clock.now()
  const out = `${pluginData}/prompt-${slug}-${Math.floor(began)}.txt`
  const argv = [
    '/bin/sh',
    '-c',
    'echo "$$"; exec node "$0" --project "$1" --canvas "$2" > "$3"',
    `${$.plugin.root}/tool/wait-handoff.mjs`,
    root,
    slug,
    out,
  ]
  let childPid: string | null = null
  let said = ''
  let waitingSince: number | null = null
  let ended: { code: number | null; signal: string | null } | null = null
  try {
    const stream = $.process.spawn({ argv, cwd: root })
    const pulls = stream[Symbol.asyncIterator]()
    let pending = pulls.next()
    for (;;) {
      const tick = new Promise<'tick'>(resolve => $.clock.after(500, () => resolve('tick')))
      const got = await Promise.race([pending, tick])
      if (got !== 'tick') {
        if (got.done) {
          ended = got.value
          break
        }
        const chunk = got.value
        if (chunk.stream === 'stdout') {
          said += chunk.text
          if (childPid === null && said.includes('\n')) childPid = said.split('\n')[0]!.trim()
        } else {
          for (const line of chunk.text.split('\n').filter(Boolean)) {
            debug($, line)
            if (line.startsWith('wait-handoff: waiting for the next Hand Off') && waitingSince === null) waitingSince = await $.clock.now()
          }
        }
        pending = pulls.next()
        continue
      }
      if (state.keep) continue
      const now = await $.clock.now()
      /* Its first check runs right after that line, in the same tick: a take removes its listening record at once. */
      const idle =
        waitingSince !== null &&
        childPid !== null &&
        now - waitingSince >= IDLE_WAITER_MS &&
        (await $.fs.exists(`${ownRounds}/listening-${childPid}.json`))
      if ((idle || now - began > WAITER_CAP_MS) && childPid && /^\d+$/.test(childPid)) {
        await $.process.run(['kill', childPid]).catch(() => undefined)
      }
    }
  } catch (error) {
    debug($, `the waiter on ${slug} could not run: ${String((error as Error)?.message ?? error)}`)
  }
  let prompt = ''
  if (ended?.code === 0) {
    try {
      prompt = String(await $.fs.read(out)).trim()
    } catch {
      prompt = ''
    }
  }
  await $.process.run(['rm', '-f', out]).catch(() => undefined)
  waiters.delete(slug)
  if (!prompt) return
  const what = handedWords(await handedSince($, slug, began))
  const taken = (await readJson($, `${roundsOf(slug)}/handoff-taken.json`)) as { at?: unknown } | null
  working = { slug, what }
  done = null
  await publish($)
  submitting = true
  try {
    await $.prompt.submit({ text: prompt })
    const started = await $.clock.now()
    const pressed = typeof taken?.at === 'string' ? Date.parse(taken.at) : NaN
    debug($, `took a press on ${slug} and started a turn; ${Number.isNaN(pressed) ? 'press time unknown' : `${Math.round(started - pressed)} ms after the press`}`)
  } finally {
    submitting = false
  }
}

/**
 * What a waiter took, read from the records it wrote since it began: the comments its Send delivered, the requests and the
 * answers it marked taken (on its canvas, and the Design System's requests, which any waiter takes).
 */
async function handedSince($: Engine, slug: string, began: number): Promise<Handed> {
  const handed: Handed = { comments: 0, requests: [], replies: 0 }
  for (const dir of slug === DESIGN_SYSTEM ? [slug] : [slug, DESIGN_SYSTEM]) {
    for (const entry of await list($, roundsOf(dir))) {
      if (entry.mtimeMs < began - 1000) continue
      const record = (await readJson($, `${roundsOf(dir)}/${entry.name}`)) as Record<string, unknown> | null
      if (!record) continue
      if (dir === slug && entry.name === 'handoff-taken.json' && record.delivered && typeof record.delivered === 'object')
        handed.comments += Object.keys(record.delivered).length
      else if (/^taken-reply-c\d+\.json$/.test(entry.name)) handed.replies += 1
      else if (/^taken-[a-z-]+\.(desktop|tablet|phone)/.test(entry.name)) {
        const label = requestLabel(record)
        if (label && !handed.requests.includes(label)) handed.requests.push(label)
      }
    }
  }
  return handed
}

/** At most this many canvases keep a waiter ready while the chat is idle; a press on another starts one then. */
const KEPT_WAITERS = 3

/** Whether starting a waiter on this canvas now is safe: it ends the work it finds, so never another live session's. */
async function mayStart($: Engine, view: CanvasView | undefined, now: number): Promise<boolean> {
  if (!view || !isWorking(view.agent)) return true
  if (view.agent?.step?.text === ASKED_STEP) return false
  const ours = view.agent?.sessionPid === null || String(view.agent?.sessionPid) === pid
  if (!ours) return !view.sessionAlive
  /* This session's work: a round still running in the background ends it itself. */
  return !(await roundRunning($, now))
}

/** Writes the row when it changed; a drawing reads it. */
async function publish($: Engine, canvases?: readonly CanvasView[]) {
  const views = canvases ?? lastViews
  /* A snap run is one row for all its canvases; a finished one of several canvases opens the canvas list. */
  const picked =
    snapRow(views) ??
    (doneRun && !working ? ({ kind: 'done', slug: '', title: `${doneRun.count} canvases`, screens: doneRun.screens } as CanvasRow) : pickRow(views, { working, done }))
  /* A run carries the time it was drawn at, so its clock moves once a second. */
  const next: CanvasRow | null = picked?.kind === 'run' ? { ...picked, now: Math.floor((await $.clock.now()) / 1000) * 1000 } : picked
  const text = JSON.stringify(next)
  if (text === lastRow) return
  lastRow = text
  await update($, row, () => next).catch(() => undefined)
}

/** One look at the project: listen, take a press while idle, notice a finished round, and draw the row. */
async function tick($: Engine) {
  if (ticking) return
  ticking = true
  try {
    const now = await $.clock.now()
    if (!(await findRoot($, now))) return
    const slugs = await canvasSlugs($)
    await refreshTitles($, now)
    const listings = new Map<string, { name: string; mtimeMs: number }[]>()
    for (const slug of slugs) {
      await listen($, slug)
      listings.set(slug, await list($, roundsOf(slug)))
    }
    const systemNames = slugs.includes(DESIGN_SYSTEM)
      ? (listings.get(DESIGN_SYSTEM) ?? []).map(one => one.name)
      : (await list($, roundsOf(DESIGN_SYSTEM))).map(one => one.name)
    const views: CanvasView[] = []
    for (const slug of slugs) views.push(await viewOf($, slug, listings.get(slug) ?? [], now))
    lastViews = views
    await readSnapRun($, now)
    const run = snapRun
    const inRun = new Set(run && (!run.endedAt || run.endedAt >= startedAt) ? run.canvases.map(one => one.slug) : [])

    for (const view of views) {
      const nowWorking = isWorking(view.agent) && view.sessionAlive
      /* A canvas of a snap run finishes with the run, shown once for all of its canvases below. */
      if (wasWorking.get(view.slug) && !nowWorking && view.agent?.finishedAt && !inRun.has(view.slug)) {
        done = { slug: view.slug }
        doneRun = null
        void finished($, view)
      }
      wasWorking.set(view.slug, nowWorking)
    }
    if (run?.endedAt && run.ready === true && run.startedAt && run.startedAt !== shownRunEnd && run.endedAt >= startedAt) {
      shownRunEnd = run.startedAt
      const made = views.filter(view => inRun.has(view.slug))
      if (run.canvases.length === 1 && made[0]) {
        done = { slug: made[0].slug }
        doneRun = null
        void finished($, made[0])
      } else if (run.canvases.length > 1) {
        done = null
        doneRun = { count: run.canvases.length, screens: made.reduce((sum, view) => sum + view.screens, 0) }
        void notify($, wordsOf({ kind: 'done', slug: '', title: `${doneRun.count} canvases`, screens: doneRun.screens }).text)
      }
    }

    if (!turnRunning && !submitting) {
      /* A press on a canvas no waiter is ready on: one is started for it now. The Design System's requests are the
         project's: before its own canvas has pictures, a waiter on another canvas takes them. */
      const systemWaiting = !slugs.includes(DESIGN_SYSTEM) && hasMarkers(systemNames.filter(name => /^request-/.test(name)))
      for (const slug of slugs) {
        const names = (listings.get(slug) ?? []).map(one => one.name)
        if (waiters.has(slug) || !(hasMarkers(names) || (systemWaiting && slug === slugs[0]))) continue
        if (await mayStart($, views.find(one => one.slug === slug), now)) void runWaiter($, slug, false)
      }
      /* Waiters kept ready: this session's own canvases at work first, then the most recently active. */
      const ranked = [...views].sort((a, b) => {
        const ours = (view: CanvasView) => (isWorking(view.agent) && String(view.agent?.sessionPid) === pid ? 1 : 0)
        return ours(b) - ours(a) || activity(b) - activity(a)
      })
      for (const view of ranked.slice(0, KEPT_WAITERS)) {
        if (!waiters.has(view.slug) && (await mayStart($, view, now))) void runWaiter($, view.slug, true)
      }
    }
    await publish($, views)
  } catch (error) {
    debug($, `a look at the canvas failed: ${String((error as Error)?.message ?? error)}`)
  } finally {
    ticking = false
  }
}

/** The project's snap run, read again only when its file changed; whether its process still runs, asked now and then. */
async function readSnapRun($: Engine, now: number) {
  const file = `${canvasDir()}/rounds/_passed/snap-run.json`
  let at = -1
  try {
    at = (await $.fs.stat(file)).mtimeMs
  } catch {
    snapRun = null
    snapRunAt = -1
    return
  }
  if (at !== snapRunAt) {
    snapRun = snapRunOf(await readJson($, file))
    snapRunAt = at
  }
  snapRunAlive = snapRun !== null && !snapRun.endedAt && (await sessionAlive($, snapRun.pid, now))
}

/** A round finished: the row says so, and a person away from the terminal hears it. */
async function finished($: Engine, view: CanvasView) {
  await notify($, rowText({ kind: 'done', slug: view.slug, title: view.title, screens: view.screens }).text)
}

async function notify($: Engine, text: string) {
  if (windowFocused === true) return
  await $.ui.notify(text, { title: 'Design Canvas' }).catch(() => undefined)
}

/** Whether one of the skill's round tools is running now, from any copy of the skill. */
let roundSeen = { at: -Infinity, running: false }
async function roundRunning($: Engine, now: number): Promise<boolean> {
  if (now - roundSeen.at < 5000) return roundSeen.running
  let running = false
  try {
    const table = await $.process.run(['ps', '-A', '-o', 'command='], { timeoutMs: 3000 })
    running = /\/tool\/(snap|round|capture|explore-round|explore|system-capture|system-generate)\.mjs\b/.test(table.stdout)
  } catch {
    /* Unknown: taken as not running. */
  }
  roundSeen = { at: now, running }
  return running
}

/** When a canvas was last active: its comments, its run and its pictures. */
const activity = (view: CanvasView) => Math.max(view.commentsAt, view.activeAt)

/**
 * Whether the reviewer's page holds a canvas: the Design System once it has pictures, any other canvas once a round of it passed
 * (`rounds/_passed/<slug>/index.json`) and while the screen list still names it (when the server's list could be read).
 */
async function canvasShown($: Engine, slug: string): Promise<boolean> {
  if (!slug || !SLUG.test(slug)) return false
  if (slug === DESIGN_SYSTEM) return $.fs.exists(`${canvasDir()}/shots/_system/manifest.json`)
  if (!(await $.fs.exists(`${canvasDir()}/rounds/_passed/${slug}/index.json`))) return false
  titlesAt = -Infinity
  await refreshTitles($, await $.clock.now())
  return Object.keys(titles).length === 0 || Object.hasOwn(titles, slug)
}

async function openCanvas($: Engine, slug: string) {
  done = null
  doneRun = null
  await publish($)
  if (!root) return
  try {
    const served = await $.process.run(['node', `${$.plugin.root}/tool/serve.mjs`, '--project', root], { cwd: root, timeoutMs: 60_000 })
    const link = served.stdout.trim().split('\n').filter(Boolean).pop() ?? ''
    if (served.exitCode !== 0 || !/^https?:\/\/\S+\/design-canvas$/.test(link)) {
      $.ui.toast('The canvas did not open: its server did not start')
      return
    }
    /* The canvas list stands in for a canvas the page does not hold (never passed, or no longer declared). */
    const url = (await canvasShown($, slug)) ? `${link}/${slug}` : link
    const system = (await $.session.machine()).sysname
    await $.process.run([system === 'Darwin' ? 'open' : 'xdg-open', url], { timeoutMs: 10_000 })
  } catch {
    $.ui.toast('The canvas did not open')
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    const env = await $.process.hookEnv().catch(() => ({}) as Record<string, string>)
    pid = env.CLAUDE_PID ?? null
    pluginData = env.CLAUDE_PLUGIN_DATA ?? null
    startedAt = new Date(await $.clock.now()).toISOString()
    if (pid && /^\d+$/.test(pid) && pluginData) {
      timer?.cancel()
      timer = $.clock.every(TICK_MS, () => void tick($))
      void tick($)
    } else debug($, 'the session pid or the plugin data folder is unknown, so the canvas mod stays off')
    return started
  })

  on('session.end', async ($, e, next) => {
    timer?.cancel()
    await stopListening($)
    return next(e)
  })

  on('turn.start', ($, e, next) => {
    if (!e.agentId) {
      turnRunning = true
      /* While a turn runs a press is kept for its end, as before: the waiters kept ready end once they say they wait. */
      for (const one of waiters.values()) one.keep = false
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (!e.agentId) {
      turnRunning = false
      working = null
      await publish($)
      /* The next look starts the waiters again, which is what ends this turn's work on the canvas. */
      void tick($)
    }
    return result
  })

  on('prompt.submit', ($, e, next) => {
    /* The person's own prompt: a finished round has been seen. */
    if (e.origin?.kind !== 'plugin' && (done || doneRun)) {
      done = null
      doneRun = null
      void publish($).catch(() => undefined)
    }
    return next(e)
  })

  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    return { ...composed, sections: [...composed.sections, LISTENING_SECTION] }
  })

  on('ui.message', ($, e, next) => {
    const data = e.data as { focused?: unknown } | null
    if (e.module.endsWith('focus.tsx') && typeof data?.focused === 'boolean') windowFocused = data.focused
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const current = await read($, row)
    if (e.props.hasSurvey || current === null) return next(e)
    const { Box, Text, Button, Progress } = $.ui.resolve(e)
    const words = wordsOf(current)
    const open = <Button key="open" label="Open" onPress={() => void openCanvas($, current.slug)} />
    /* The window's focus, told by a surface module that draws nothing; mobile and vscode have no Client. */
    let focus = null
    if (e.surface === 'terminal' || e.surface === 'desktop') {
      const { Client } = $.ui.resolve(e)
      focus = <Client key="focus" module="./focus.tsx" />
    }
    if (current.kind === 'run' && e.surface === 'terminal') {
      /* One line on the terminal: the label, an inline bar, the counts and the clock. */
      const cells = current.total ? bar(current.done ?? 0, current.total) : null
      return (
        <Box flexDirection="row" gap={1}>
          <Text dimColor>
            {words.text}
            {cells ? ' ' : ''}
            {cells ? <Text color="suggestion">{cells.filled}</Text> : ''}
            {cells ? cells.empty : ''}
            {words.figure ? ` ${words.figure}` : ''}
          </Text>
          {open}
          {focus}
        </Box>
      )
    }
    if (current.kind === 'run') {
      return (
        <Box flexDirection="row" gap={1}>
          <Progress
            label={words.text}
            {...(current.total ? { value: current.done ?? 0, max: current.total } : {})}
            {...(words.figure ? { valueText: words.figure } : {})}
          />
          {open}
          {focus}
        </Box>
      )
    }
    return (
      <Box flexDirection="row" gap={1}>
        <Text dimColor>{words.text}</Text>
        {open}
        {focus}
      </Box>
    )
  }).catch(async ($, e, next) => {
    /* A surface that refuses part of the row (an older build) draws the words alone. */
    const current = await read($, row)
    if (current === null) return next(e)
    const { Text } = $.ui.resolve(e)
    const words = wordsOf(current)
    return <Text dimColor>{words.figure ? `${words.text} · ${words.figure}` : words.text}</Text>
  })

}
