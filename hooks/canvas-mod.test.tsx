import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { pickRow, rowText, type CanvasView } from './model'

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
}

function world(on: On, clock: { now: () => number }): World {
  const w: World = { files: new Map(), spawned: [], killed: [], submitted: [], notified: [], stolen: false, press: () => undefined }
  const presses: Array<() => void> = []
  const children = new Map<string, () => void>()
  let nextPid = 7000
  const put = (path: string, value: unknown) =>
    w.files.set(path, { text: typeof value === 'string' ? value : JSON.stringify(value), mtimeMs: clock.now() })
  const isDir = (path: string) => [...w.files.keys()].some(one => one.startsWith(`${path}/`))

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: ROOT }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PID: PID, CLAUDE_PLUGIN_DATA: DATA } }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.notify', (_, e) => {
    w.notified.push(e.text)
    return { value: { isSent: true as const, channel: 'terminal_bell' as const } }
  })
  on('http.fetch', () => ({ deny: 'no server in a test' }))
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

async function rowOn($: Engine, surface: 'terminal' | 'desktop') {
  const ui = await $.ui.mount({ ...BAND, surface })
  const words = (await ui.find({ type: 'Text', text: /canvas|Claude|ready/ }))?.text ?? null
  const progress = await ui.find({ type: 'Progress' })
  const open = await ui.find({ type: 'Button', key: 'open' })
  await ui.unmount()
  return { words, progress: progress?.props ?? null, open: open !== undefined && open !== null }
}

const start = ($: Engine) => $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true } as never)

test('open notes: the row counts them as the canvas does, waiting to be sent apart from sent, with Open', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  world(on, clock)
  await start($)
  await clock.advance(1000)
  for (const surface of ['terminal', 'desktop'] as const) {
    const row = await rowOn($, surface)
    expect(row.words).toBe('Checkout canvas · 1 comment waiting · 2 sent, not done yet')
    expect(row.open).toBe(true)
  }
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
  const row = await rowOn($, 'terminal')
  expect(row.words).toBe('Claude is working on 3 comments from Checkout')
  expect(row.open).toBe(true)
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

test('a run in progress shows its counts and clock; its end shows the round ready and notifies', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  await start($)
  const agent = (record: unknown) =>
    w.files.set(`${ROOT}/design-canvas/rounds/checkout/agent.json`, { text: JSON.stringify(record), mtimeMs: clock.now() })
  /* The run began 1 min 11 s before the session looked. */
  agent({ startedAt: new Date(T0 - 71_000).toISOString(), finishedAt: null, step: { text: 'Capturing screens', done: 18, total: 42 }, session: { pid: Number(PID), start: 'x' } })
  await clock.advance(1000)
  {
    const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
    const line = await ui.find({ type: 'Text', text: /Capturing/ })
    expect(line?.text).toBe('Capturing Checkout ██████░░░░░░░░ 18 of 42 · 1:12')
    expect(await ui.find({ type: 'Button', key: 'open' })).toBeTruthy()
    await ui.unmount()
  }
  {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    /* Desktop draws the engine's own progress bar: its label and figure are what it shows. */
    const whole = await ui.find({ type: 'Box' })
    expect(whole?.text).toContain('Capturing Checkout')
    expect(whole?.text).toContain('18 of 42 · 1:12')
    expect(await ui.find({ type: 'Button', key: 'open' })).toBeTruthy()
    await ui.unmount()
  }
  /* The person looks away from the terminal before the round ends. */
  const away = await $.ui.mount({ ...BAND, surface: 'terminal' })
  await away.setWindowFocused(false)
  agent({ startedAt: new Date(T0 - 71_000).toISOString(), finishedAt: new Date(T0 + 2000).toISOString(), step: null, session: { pid: Number(PID), start: 'x' } })
  await clock.advance(2000)
  await away.unmount()
  const row = await rowOn($, 'terminal')
  expect(row.words).toBe('Checkout round ready · 42 screens')
  expect(w.notified).toEqual(['Checkout round ready · 42 screens'])
})

test('a round that ends while the person looks at the terminal raises no notification', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  await start($)
  const agent = (record: unknown) =>
    w.files.set(`${ROOT}/design-canvas/rounds/checkout/agent.json`, { text: JSON.stringify(record), mtimeMs: clock.now() })
  agent({ startedAt: new Date(T0).toISOString(), finishedAt: null, step: { text: 'Capturing screens', done: 1, total: 42 }, session: { pid: Number(PID), start: 'x' } })
  await clock.advance(2000)
  const here = await $.ui.mount({ ...BAND, surface: 'terminal' })
  agent({ startedAt: new Date(T0).toISOString(), finishedAt: new Date(T0 + 3000).toISOString(), step: null, session: { pid: Number(PID), start: 'x' } })
  await clock.advance(3000)
  await here.unmount()
  expect((await rowOn($, 'terminal')).words).toBe('Checkout round ready · 42 screens')
  expect(w.notified).toEqual([])
})

test('notes a Hand Off carried and no chat worked yet read as sent, never as waiting', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  w.files.set(`${ROOT}/design-canvas/comments/checkout.json`, {
    text: JSON.stringify({
      comments: ['c1', 'c2', 'c3'].map(id => ({ id, kind: 'note', handedOffAt: '2026-11-26T11:59:00.000Z' })),
    }),
    mtimeMs: T0,
  })
  await start($)
  await clock.advance(1000)
  for (const surface of ['terminal', 'desktop'] as const) {
    expect((await rowOn($, surface)).words).toBe('Checkout canvas · 3 comments sent, not done yet')
  }
})

test('nothing waiting: no row', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const w = world(on, clock)
  w.files.set(`${ROOT}/design-canvas/comments/checkout.json`, { text: JSON.stringify({ comments: [] }), mtimeMs: T0 })
  await start($)
  await clock.advance(1000)
  const row = await rowOn($, 'terminal')
  expect(row.words).toBe(null)
  expect(row.open).toBe(false)
})

test('the row model picks the most pressing canvas and words each state', () => {
  const base: CanvasView = { slug: 'checkout', title: 'Checkout', comments: 0, sent: 0, commentsAt: 0, agent: null, sessionAlive: true, screens: 42, activeAt: 0 }
  expect(pickRow([base], { working: null, done: null })).toBe(null)
  expect(rowText(pickRow([{ ...base, comments: 1 }], { working: null, done: null })!).text).toBe('Checkout canvas · 1 comment waiting')
  expect(rowText(pickRow([{ ...base, sent: 1 }], { working: null, done: null })!).text).toBe('Checkout canvas · 1 comment sent, not done yet')
  expect(rowText(pickRow([{ ...base, comments: 2, sent: 3 }], { working: null, done: null })!).text).toBe('Checkout canvas · 2 comments waiting · 3 sent, not done yet')
  expect(rowText(pickRow([base], { working: { slug: 'checkout', what: 'Build Design System' }, done: null })!).text).toBe('Claude is working on Build Design System from Checkout')
  expect(rowText(pickRow([base], { working: null, done: { slug: 'checkout' } })!).text).toBe('Checkout round ready · 42 screens')
  const gone = { ...base, agent: { startedAt: '2026-11-26T12:00:00.000Z', finishedAt: null, step: { text: 'Capturing screens', done: 1, total: 2 }, sessionPid: 9 }, sessionAlive: false }
  expect(pickRow([gone], { working: null, done: null })).toBe(null)
  for (const text of [...rowText(pickRow([{ ...base, comments: 2 }], { working: null, done: null })!).text]) expect(text).not.toMatch(/[–—]/)
})
