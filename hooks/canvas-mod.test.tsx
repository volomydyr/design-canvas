import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { readyWords } from './model'

/*
 * A project on a disk held in memory, and a stand-in for the skill's waiter that keeps its rules: a press is taken by
 * renaming its marker, so of two waiters only one ever finds it; a waiter that finds nothing says it waits and keeps a
 * listening record until it is killed.
 */
const ROOT = '/work/shop'
const PID = '4100'
const DATA = '/data/design-canvas'
const T0 = Date.parse('2026-11-26T12:00:00.000Z')

type World = {
  files: Map<string, { text: string; mtimeMs: number }>
  spawned: string[][]
  killed: string[]
  submitted: string[]
  notified: string[]
  /** What a press another session's waiter takes before this one's does. */
  stolen: boolean
  /** The reviewer presses Send to Claude on a canvas. */
  press: (slug: string) => void
  /** The session's own folder. */
  cwd: string
  /** Whether the terminal window has the focus, as the engine says it (`focus` under `engine`). */
  focus: 'focused' | 'blurred' | 'unknown'
}

function world(on: On, clock: { now: () => number }): World {
  const w: World = { files: new Map(), spawned: [], killed: [], submitted: [], notified: [], stolen: false, press: () => undefined, cwd: ROOT, focus: 'unknown' }
  const presses: Array<() => void> = []
  const children = new Map<string, () => void>()
  let nextPid = 7000
  const put = (path: string, value: unknown) =>
    w.files.set(path, { text: typeof value === 'string' ? value : JSON.stringify(value), mtimeMs: clock.now() })
  const isDir = (path: string) => [...w.files.keys()].some(one => one.startsWith(`${path}/`))

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: w.cwd }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PID: PID, CLAUDE_PLUGIN_DATA: DATA } }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.machine', () => ({ value: { sysname: 'Darwin' } }) as never)
  on('ui.notify', (_, e) => {
    w.notified.push(e.text)
    return { value: { isSent: true as const, channel: 'terminal_bell' as const } }
  })
  on('http.fetch', () => ({ deny: 'no server in a test' }))
  on('state.get', ($, e, next) =>
    (e as { plugin: string; key: string }).plugin === 'engine' && (e as { plugin: string; key: string }).key === 'focus'
      ? ({ value: { value: w.focus, version: 1 } } as never)
      : next(e),
  )
  on('prompt.submit', (_, e) => {
    w.submitted.push(e.text)
    return { text: e.text }
  })
  on('fs.read', (_, e) => {
    const file = w.files.get(e.path)
    return file ? { value: file.text } : { deny: 'ENOENT' }
  })
  on('fs.write', (_, e) => {
    put(e.path, e.text)
    return { value: undefined }
  })
  on('fs.exists', (_, e) => ({ value: w.files.has(e.path) || isDir(e.path) }))
  on('fs.stat', (_, e) => {
    const file = w.files.get(e.path)
    if (file) return { value: { kind: 'file', size: file.text.length, mtimeMs: file.mtimeMs, isLink: false } }
    if (isDir(e.path)) return { value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: false } }
    return { deny: 'ENOENT' }
  })
  on('fs.list', (_, e) => {
    const names = new Map<string, { name: string; kind: 'file' | 'dir'; size: number; mtimeMs: number; isLink: boolean }>()
    for (const [path, file] of w.files) {
      if (!path.startsWith(`${e.path}/`)) continue
      const rest = path.slice(e.path.length + 1)
      const name = rest.split('/')[0]!
      names.set(name, rest.includes('/') ? { name, kind: 'dir', size: 0, mtimeMs: 0, isLink: false } : { name, kind: 'file', size: file.text.length, mtimeMs: file.mtimeMs, isLink: false })
    }
    return { value: [...names.values()] }
  })
  on('process.run', (_, e) => {
    const [command, ...args] = e.argv
    if (command === 'kill' && args[0] !== '-0') {
      w.killed.push(args[0]!)
      children.get(args[0]!)?.()
    }
    if (command === 'rm') for (const path of args.filter(one => !one.startsWith('-'))) w.files.delete(path)
    return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('process.spawn', async function* (_, e) {
    w.spawned.push([...e.argv])
    const [, , , , project, slug, out] = e.argv as string[]
    const pid = String(nextPid++)
    yield { stream: 'stdout' as const, text: `${pid}\n` }
    const dir = `${project}/design-canvas/rounds/${slug}`
    /* Takes the marker if it is there, as the real waiter's rename does: true when this waiter got it. */
    const take = () => {
      const marker = w.files.get(`${dir}/handoff.json`)
      if (!marker) return false
      w.files.delete(`${dir}/handoff.json`)
      if (w.stolen) return false
      const comments = JSON.parse(w.files.get(`${project}/design-canvas/comments/${slug}.json`)?.text ?? '{"comments":[]}').comments
      put(`${dir}/handoff-taken.json`, { ...JSON.parse(marker.text), session: Number(PID), delivered: Object.fromEntries(comments.filter((one: { consumedAt?: string }) => !one.consumedAt).map((one: { id: string }) => [one.id, null])) })
      put(out!, `Work the ${slug} canvas's comments.`)
      return true
    }
    if (take()) return { value: { code: 0, signal: null } }
    put(`${dir}/listening-${pid}.json`, { pid: Number(pid) })
    yield { stream: 'stderr' as const, text: `wait-handoff: waiting for the next Hand Off on the ${slug} canvas\n` }
    for (;;) {
      const woke = await new Promise<'killed' | 'pressed'>(resolve => {
        children.set(pid, () => resolve('killed'))
        presses.push(() => resolve('pressed'))
      })
      if (woke === 'killed') {
        w.files.delete(`${dir}/listening-${pid}.json`)
        return { value: { code: null, signal: 'SIGTERM' } }
      }
      if (take()) {
        w.files.delete(`${dir}/listening-${pid}.json`)
        return { value: { code: 0, signal: null } }
      }
    }
  })
  w.press = (slug: string) => {
    put(`${ROOT}/design-canvas/rounds/${slug}/handoff.json`, { at: new Date(clock.now()).toISOString() })
    for (const wake of presses.splice(0)) wake()
  }

  put(`${ROOT}/design-canvas/shots/checkout/manifest.json`, { shots: Array.from({ length: 42 }, (_, i) => ({ screenId: `s${i}` })) })
  put(`${ROOT}/design-canvas/comments/checkout.json`, {
    comments: [
      { id: 'c1', kind: 'note', handedOffAt: '2026-11-26T11:59:00.000Z' },
      { id: 'c2', kind: 'note', handedOffAt: '2026-11-26T11:59:00.000Z' },
      { id: 'c3', kind: 'note', handedOffAt: null },
      { id: 'c4', kind: 'note', consumedAt: '2026-11-26T11:00:00.000Z' },
    ],
  })
  return w
}

const BAND = {
  plugin: 'design-canvas',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

/** Whether the mod draws anything above the prompt on a surface: words, a progress bar or a button. */
async function drawn($: Engine, surface: 'terminal' | 'desktop') {
  const ui = await $.ui.mount({ ...BAND, surface })
  const found = [await ui.find({ type: 'Text' }), await ui.find({ type: 'Progress' }), await ui.find({ type: 'Button' })].some(Boolean)
  await ui.unmount()
  return found
}

const start = ($: Engine) => $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)
const agentAt = (w: World, slug: string, record: unknown, at: number) =>
  w.files.set(`${ROOT}/design-canvas/rounds/${slug}/agent.json`, { text: JSON.stringify(record), mtimeMs: at })

test('nothing is drawn above the prompt: open notes, a round in progress and a finished round draw no row on any surface', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  w.files.set(`${ROOT}/design-canvas/rounds/_passed/checkout/index.json`, { text: '{"files":{}}', mtimeMs: T0 })
  await start($)
  await clock.advance(1000)
  /* Open notes, waiting and sent. */
  for (const surface of ['terminal', 'desktop'] as const) expect(await drawn($, surface)).toBe(false)
  /* A round in progress, with its counts. */
  agentAt(w, 'checkout', { startedAt: new Date(T0 - 71_000).toISOString(), finishedAt: null, step: { text: 'Updating your comments', done: 1, total: 3 }, session: { pid: Number(PID), start: 'x' } }, clock.now())
  await clock.advance(1000)
  for (const surface of ['terminal', 'desktop'] as const) expect(await drawn($, surface)).toBe(false)
  /* The round ends ready. */
  agentAt(w, 'checkout', { startedAt: new Date(T0 - 71_000).toISOString(), finishedAt: new Date(T0 + 2000).toISOString(), step: null, session: { pid: Number(PID), start: 'x' } }, clock.now())
  await clock.advance(2000)
  for (const surface of ['terminal', 'desktop'] as const) expect(await drawn($, surface)).toBe(false)
})

test('the session keeps the listening record the canvas reads, under its own pid', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  await start($)
  await clock.advance(1000)
  const record = w.files.get(`${ROOT}/design-canvas/rounds/checkout/listening-${PID}.json`)
  expect(JSON.parse(record!.text).pid).toBe(Number(PID))
  const first = record!.mtimeMs
  await clock.advance(2000)
  expect(w.files.get(`${ROOT}/design-canvas/rounds/checkout/listening-${PID}.json`)!.mtimeMs).toBeGreaterThan(first)
})

test('a waiter is kept ready while the chat is idle; a Hand Off is taken once and its prompt starts a turn', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  await start($)
  await clock.advance(1000)
  expect(w.spawned.length).toBe(1)
  expect(w.spawned[0]![3]!.endsWith('/tool/wait-handoff.mjs')).toBe(true)
  expect(w.spawned[0]!.slice(4, 6)).toEqual([ROOT, 'checkout'])
  expect(w.spawned[0]![2]).not.toContain('--now')
  w.press('checkout')
  await clock.advance(1000)
  expect(w.submitted).toEqual(["Work the checkout canvas's comments."])
  /* The press starts the turn by itself, with nothing drawn above the prompt before or after it. */
  for (const surface of ['terminal', 'desktop'] as const) expect(await drawn($, surface)).toBe(false)
  for (let i = 0; i < 5; i += 1) await clock.advance(1000)
  expect(w.submitted.length).toBe(1)
})

test('a press another session took first starts nothing here; a turn ends the waiter kept ready', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  w.stolen = true
  await start($)
  await clock.advance(1000)
  w.press('checkout')
  for (let i = 0; i < 4; i += 1) await clock.advance(1000)
  expect(w.submitted).toEqual([])
  expect(w.killed).toEqual([])
  await $.turn.start({ text: 'something else', turnId: 't1' })
  for (let i = 0; i < 4; i += 1) await clock.advance(1000)
  expect(w.killed.length).toBe(1)
  expect([...w.files.keys()].some(one => /listening-7\d+\.json$/.test(one))).toBe(false)
})

test('a press while a turn runs waits for the turn to end, then is taken', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  await start($)
  await $.turn.start({ text: 'something else', turnId: 't1' })
  for (let i = 0; i < 3; i += 1) await clock.advance(1000)
  const before = w.spawned.length
  w.press('checkout')
  for (let i = 0; i < 4; i += 1) await clock.advance(1000)
  expect(w.spawned.length).toBe(before)
  expect(w.submitted).toEqual([])
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: '', durationMs: 1, isAborted: false } as never)
  for (let i = 0; i < 4; i += 1) await clock.advance(1000)
  expect(w.submitted.length).toBe(1)
})

test('a round that ends while the person is away from the terminal raises a notification, once', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  w.focus = 'blurred'
  await start($)
  agentAt(w, 'checkout', { startedAt: new Date(T0 - 71_000).toISOString(), finishedAt: null, step: { text: 'Capturing screens', done: 18, total: 42 }, session: { pid: Number(PID), start: 'x' } }, clock.now())
  await clock.advance(1000)
  expect(w.notified).toEqual([])
  agentAt(w, 'checkout', { startedAt: new Date(T0 - 71_000).toISOString(), finishedAt: new Date(T0 + 2000).toISOString(), step: null, session: { pid: Number(PID), start: 'x' } }, clock.now())
  await clock.advance(2000)
  await clock.advance(2000)
  expect(w.notified).toEqual(['Checkout round ready · 42 screens'])
})

test('a round that ends while the person looks at the terminal raises no notification', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  w.focus = 'focused'
  await start($)
  agentAt(w, 'checkout', { startedAt: new Date(T0).toISOString(), finishedAt: null, step: { text: 'Capturing screens', done: 1, total: 42 }, session: { pid: Number(PID), start: 'x' } }, clock.now())
  await clock.advance(2000)
  agentAt(w, 'checkout', { startedAt: new Date(T0).toISOString(), finishedAt: new Date(T0 + 3000).toISOString(), step: null, session: { pid: Number(PID), start: 'x' } }, clock.now())
  await clock.advance(3000)
  expect(w.notified).toEqual([])
})

test('a round that ends where the host does not say whether the terminal has the focus raises no notification', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  w.focus = 'unknown'
  await start($)
  agentAt(w, 'checkout', { startedAt: new Date(T0).toISOString(), finishedAt: null, step: { text: 'Capturing screens', done: 1, total: 42 }, session: { pid: Number(PID), start: 'x' } }, clock.now())
  await clock.advance(2000)
  agentAt(w, 'checkout', { startedAt: new Date(T0).toISOString(), finishedAt: new Date(T0 + 3000).toISOString(), step: null, session: { pid: Number(PID), start: 'x' } }, clock.now())
  await clock.advance(3000)
  expect(w.notified).toEqual([])
})

test('the notification words a finished round, or a run of several canvases as one', () => {
  expect(readyWords({ title: 'Checkout', screens: 42 })).toBe('Checkout round ready · 42 screens')
  expect(readyWords({ title: 'Home', screens: 1 })).toBe('Home round ready · 1 screen')
  expect(readyWords({ title: '', canvases: 6, screens: 12 })).toBe('6 canvases ready · 12 screens')
  for (const one of [readyWords({ title: 'Checkout', screens: 2 }), readyWords({ title: '', canvases: 2, screens: 2 })]) expect(one).not.toMatch(/[–—]/)
})

test('a snap run is told once for all its canvases, only when it ends ready; one canvas finishing inside it tells nothing', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  w.focus = 'blurred'
  const put = (path: string, record: unknown) => w.files.set(`${ROOT}/design-canvas/${path}`, { text: JSON.stringify(record), mtimeMs: clock.now() })
  const slugs = ['first-run', 'home', 'history', 'trends', 'settings', 'error-page']
  for (const slug of slugs) put(`shots/${slug}/manifest.json`, { shots: [{ screenId: `${slug}-1` }, { screenId: `${slug}-2` }] })
  const canvases = slugs.map(slug => ({ slug, title: slug }))
  const started = new Date(T0 + 500).toISOString()
  const working = { startedAt: started, finishedAt: null, step: { text: 'Capturing screens', done: 1, total: 1 }, session: { pid: Number(PID), start: 'x' } }
  for (const slug of slugs) put(`rounds/${slug}/agent.json`, working)
  put('rounds/_passed/snap-run.json', { pid: 9100, startedAt: started, endedAt: null, ready: null, label: 'Capturing Home and 3 more', done: 2, total: 8, canvases })
  await start($)
  await clock.advance(1000)
  /* One canvas's own capture ends while the run goes on. */
  put('rounds/error-page/agent.json', { ...working, finishedAt: new Date(T0 + 1500).toISOString(), step: null })
  await clock.advance(1000)
  expect(w.notified).toEqual([])
  const ended = new Date(T0 + 3000).toISOString()
  for (const slug of slugs) put(`rounds/${slug}/agent.json`, { ...working, finishedAt: ended, step: null })
  put('rounds/_passed/snap-run.json', { pid: 9100, startedAt: started, endedAt: ended, ready: true, label: 'Canvases ready', done: 8, total: 8, canvases })
  await clock.advance(2000)
  await clock.advance(2000)
  expect(w.notified).toEqual(['6 canvases ready · 12 screens'])
  for (const surface of ['terminal', 'desktop'] as const) expect(await drawn($, surface)).toBe(false)
})

test('a snap run that stops tells nothing', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  w.focus = 'blurred'
  const put = (path: string, record: unknown) => w.files.set(`${ROOT}/design-canvas/${path}`, { text: JSON.stringify(record), mtimeMs: clock.now() })
  put('shots/shortcut/manifest.json', { shots: [{ screenId: 'a' }] })
  const started = new Date(T0 + 500).toISOString()
  const canvases = [{ slug: 'shortcut', title: 'Shortcut' }, { slug: 'checkout', title: 'Checkout' }]
  put('rounds/shortcut/agent.json', { startedAt: started, finishedAt: null, step: { text: 'The last run stopped: fix in progress' }, session: { pid: Number(PID), start: 'x' } })
  put('rounds/_passed/snap-run.json', { pid: 9100, startedAt: started, endedAt: new Date(T0 + 900).toISOString(), ready: false, label: 'The last run stopped', canvases })
  await start($)
  await clock.advance(2000)
  expect(w.notified).toEqual([])
})
test('a canvas the session makes after it started is found, and a copy of the skill above it is never taken', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  const project = '/home/me/scratch/repro'
  w.cwd = project
  /* The skill's own repository, in the home folder: it has the same folder name and must never count as a canvas. */
  w.files.set('/home/me/design-canvas/SKILL.md', { text: '# skill', mtimeMs: T0 })
  w.files.set('/home/me/design-canvas/shots/home/manifest.json', { text: '{"shots":[]}', mtimeMs: T0 })
  await start($)
  await clock.advance(1000)
  expect([...w.files.keys()].some(one => one.startsWith('/home/me/design-canvas/rounds/'))).toBe(false)
  w.files.set(`${project}/design-canvas/settings.json`, { text: '{}', mtimeMs: clock.now() })
  w.files.set(`${project}/design-canvas/shots/home/manifest.json`, { text: '{"shots":[]}', mtimeMs: clock.now() })
  for (let i = 0; i < 11; i += 1) await clock.advance(1000)
  expect(w.files.has(`${project}/design-canvas/rounds/home/listening-${PID}.json`)).toBe(true)
  expect([...w.files.keys()].some(one => one.startsWith('/home/me/design-canvas/rounds/'))).toBe(false)
})

test('a nearer canvas replaces a farther one, and the farther one stops being listened on', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  const near = `${ROOT}/apps/web`
  w.cwd = near
  await start($)
  await clock.advance(1000)
  const far = `${ROOT}/design-canvas/rounds/checkout/listening-${PID}.json`
  expect(w.files.has(far)).toBe(true)
  w.files.set(`${near}/design-canvas/settings.json`, { text: '{}', mtimeMs: clock.now() })
  w.files.set(`${near}/design-canvas/shots/home/manifest.json`, { text: '{"shots":[]}', mtimeMs: clock.now() })
  for (let i = 0; i < 11; i += 1) await clock.advance(1000)
  expect(w.files.has(`${near}/design-canvas/rounds/home/listening-${PID}.json`)).toBe(true)
  expect(w.files.has(far)).toBe(false)
})
