#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const CARD = '#2e2f3c'
const CARD_LINE = '#72758b'
const PILL = '#16161e'
const INK = '#f5f7f7'
const MUTED = '#b7b9c6'
const DONE = '#3ddc97'
const CAPTION_H = 18

// Room around cards and pills. The chart scales to the viewport, so these
// ratios are what read as air — a pill needs a channel, and a nested card
// needs a margin before it meets the region border.
const PILL_H = 34
const GUARD_CHARS = 24
const GUARD_LEAD = 15
const CLEAR = 36
const H_AIR = 56
const GAP_Y = PILL_H + CLEAR * 2
const GAP_X = 128
const GAP_REGION = 64
const SIBLING = 48
const PAD_ROOT = 28
const PAD_NEST = 32
const MARKER = 40

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  if (args.includes('--self-test')) selfTest()
  else {
    const outFlag = args.indexOf('-o')
    const outPath = outFlag === -1 ? null : args[outFlag + 1]
    const inputPath = args.find((arg) => arg !== '-o' && arg !== outPath)
    const raw = readFileSync(inputPath ?? 0, 'utf8')
    const html = renderHtml(JSON.parse(raw))
    if (outPath) writeFileSync(outPath, html)
    else process.stdout.write(html)
  }
}

function selfTest() {
  const root = dirname(fileURLToPath(import.meta.url))
  const template = (name) => JSON.parse(readFileSync(join(root, '../templates', `${name}.json`), 'utf8'))
  const required = [
    'id="restart"', 'id="trace"', 'cursor: pointer', 'data-edge', '>Restart<',
    'id="share"', 'id="back"', 'prefers-reduced-motion', 'scale(0.96)',
  ]
  const configs = ['coffee', 'latte', 'order', 'after', 'always', 'recall', 'door'].map((name) => [name, template(name)])
  configs.push(['branch', {
    id: 'branch',
    initial: 'Start',
    states: {
      Start: { on: { LEFT: 'West', RIGHT: 'East' } },
      West: { on: { BACK: 'Start', NEXT: 'East' } },
      East: { on: { BACK: 'Start' } },
    },
  }])
  configs.push(['twins', {
    id: 'twins',
    initial: 'Lane',
    states: {
      Lane: {
        type: 'parallel',
        states: {
          A: {
            initial: 'One',
            states: {
              One: { on: { GO: 'Two', RUSH: 'Two' } },
              Two: { on: { BACK: 'One' } },
            },
          },
        },
      },
    },
  }])
  const crowded = {
    id: 'crowded',
    initial: 'Ready',
    states: {
      Ready: { on: { ORDER: 'Brewing', RUSH: 'Brewing' } },
      Brewing: {
        initial: 'Hot',
        on: { CANCEL: 'Ready' },
        states: {
          Hot: { on: { POUR: 'Cool' } },
          Cool: { on: { DONE: '#crowded.Served', BACK: 'Hot' }, always: { target: 'Hot', guard: 'still warm' } },
        },
      },
      Served: { type: 'final' },
    },
  }
  configs.push(['crowded', crowded])
  configs.push(['stack', {
    id: 'stack',
    initial: 'Pending',
    states: {
      Pending: {
        on: {
          POLL_EMPTY: 'Pending',
          POLL_RESULTS: 'Succeeded',
          POLL_FAILED: 'Failed',
          WAITED_24H: 'Disabled',
        },
      },
      Succeeded: { on: { RERUN: { target: 'Pending', guard: 'current' } } },
      Disabled: { on: { RERUN: { target: 'Pending', guard: 'current' } } },
      Failed: {
        on: {
          RUN: { target: 'Pending', guard: 'background FR and the search data is unchanged' },
        },
      },
    },
  }])
  configs.push(['caption', {
    id: 'caption',
    initial: 'No row',
    states: {
      'No row': { on: { RUN: { target: 'Calling', guard: 'no reusable SUCCESS or DISABLED row' } } },
      Calling: {},
    },
  }])
  for (const [name, config] of configs) {
    const html = renderHtml(config)
    for (const bit of required) {
      if (!html.includes(bit)) {
        console.error(`${name} missing ${bit}`)
        process.exitCode = 1
      }
    }
    const graph = build(config)
    const tight = tightSpots(graph)
    for (const spot of tight) {
      console.error(`${name} ${spot}`)
      process.exitCode = 1
    }
  }
  const hostile = renderHtml({
    id: 'hostile',
    initial: 'Ready',
    states: { Ready: { description: 'a</script>b' } },
  })
  const closes = hostile.match(/<\/script>/g) || []
  if (closes.length !== 1 || !hostile.includes('\\u003c/script>')) {
    console.error('hostile description broke the page script')
    process.exitCode = 1
  }
  const checks = checkPlayer(template, crowded)
  if (process.exitCode) process.exit(process.exitCode)
  console.log(`self-test ok, ${checks} player checks`)
}

function checkPlayer(template, crowded) {
  let count = 0
  const fail = (message) => {
    console.error(`player ${message}`)
    process.exitCode = 1
  }
  const expect = (name, actual, wanted) => {
    count++
    if (JSON.stringify(actual) !== JSON.stringify(wanted)) fail(`${name}: got ${JSON.stringify(actual)}, want ${JSON.stringify(wanted)}`)
  }
  const play = (config) => {
    const model = modelOf(compile(config))
    const clock = { now: 0, queue: [] }
    let changes = 0
    const schedule = (fn, ms) => {
      const task = { at: clock.now + ms, fn, dead: false }
      clock.queue.push(task)
      return () => { task.dead = true }
    }
    const player = createPlayer(model, schedule, () => clock.now, () => changes++)
    const labels = (indexes) => indexes.map((index) => model.edges[index].label)
    const look = () => player.snapshot()
    return {
      player,
      changes: () => changes,
      index: (label) => model.edges.findIndex((edge) => edge.label === label),
      leaves: () => look().leaves,
      context: () => look().context,
      ready: () => labels(look().ready),
      blocked: () => labels(look().blocked),
      steps: () => labels(look().steps.map((step) => step.index)),
      press(label) {
        const index = look().ready.find((ready) => model.edges[ready].label === label)
        if (index === undefined) fail(`${label} is not ready in ${look().leaves}`)
        else player.send(index)
      },
      advance(ms) {
        const end = clock.now + ms
        const due = () => clock.queue.filter((task) => !task.dead && task.at <= end).sort((a, b) => a.at - b.at)[0]
        for (let task = due(); task; task = due()) {
          task.dead = true
          clock.now = task.at
          task.fn()
        }
        clock.now = end
      },
    }
  }

  const expressions = [
    ['key', { key: true }, true],
    ['cups > 0', { cups: 0 }, false],
    ['status == "waiting"', { status: 'waiting' }, true],
    ["status != 'waiting'", { status: 'waiting' }, false],
    ['!paid', {}, true],
    ['order.status', { order: { status: 'open' } }, 'open'],
    ['order.missing.deep', { order: {} }, undefined],
    ['cups + 1 >= 2 && -cups < 0 || false', { cups: 1 }, true],
    ['(1 + 2) - 4', {}, -1],
    ['"a\\"b"', {}, 'a"b'],
    ['1 == "1"', {}, false],
  ]
  for (const [source, context, wanted] of expressions) expect(`evalExpr ${source}`, evalExpr(source, context), wanted)
  for (const phrase of ['still warm', 'cups = 1', 'a < b < c', 'f(x)', '"open', '']) {
    expect(`guardSource rejects ${phrase}`, guardSource(phrase), null)
  }
  expect('guardSource reads a guard object', guardSource({ type: 'cups > 0' }), 'cups > 0')

  const door = play(template('door'))
  expect('door ready at start', door.ready(), ['UNLOCK'])
  expect('door blocks OPEN', door.blocked(), ['OPEN'])
  door.press('UNLOCK')
  expect('door ready after UNLOCK', door.ready(), ['UNLOCK', 'OPEN'])
  expect('door blocks nothing after UNLOCK', door.blocked(), [])
  door.press('OPEN')
  expect('door opens', door.leaves(), ['Open'])
  expect('door describes Open', door.player.snapshot().descriptions, ['Open.'])

  const warm = play(crowded)
  warm.press('ORDER')
  warm.press('POUR')
  expect('phrase guard does not gate always', warm.leaves(), ['Brewing.Hot'])
  expect('always records its step', warm.steps(), ['ORDER', 'POUR', 'always'])

  const coffee = play(template('coffee'))
  expect('coffee starts with no cups', coffee.context(), { cups: 0, status: 'waiting' })
  coffee.press('ORDER')
  expect('ORDER counts a cup', coffee.context(), { cups: 1, status: 'brewing' })
  coffee.press('CANCEL')
  coffee.press('ORDER')
  expect('second ORDER counts again', coffee.context().cups, 2)
  coffee.player.restart()
  expect('restart puts the cups back', coffee.context(), { cups: 0, status: 'waiting' })

  const lanes = (left, right) => play({
    id: 'lanes',
    initial: 'S',
    context: { left, right },
    states: { S: { on: { GO: [{ target: 'L', guard: 'left' }, { target: 'R', guard: 'right' }] } }, L: {}, R: {} },
  })
  const rightOnly = lanes(false, true)
  rightOnly.press('GO')
  expect('GO skips a false guard', rightOnly.leaves(), ['R'])
  const both = lanes(true, true)
  both.press('GO')
  expect('GO takes the first true guard', both.leaves(), ['L'])

  const nest = play({
    id: 'nest',
    initial: 'P',
    states: { P: { initial: 'C', on: { GO: 'Out' }, states: { C: { on: { GO: 'D' } }, D: {} } }, Out: {} },
  })
  nest.press('GO')
  expect('child GO beats parent GO', nest.leaves(), ['P.D'])
  nest.press('GO')
  expect('parent GO runs when no child has one', nest.leaves(), ['Out'])

  const after = play(template('after'))
  after.advance(29)
  expect('after waits its delay', after.leaves(), ['Armed'])
  after.advance(1)
  expect('after fires on time', after.leaves(), ['Landed'])

  const fuseConfig = {
    id: 'fuse',
    initial: 'Idle',
    states: { Idle: { on: { ARM: 'Armed' } }, Armed: { after: { 30: 'Landed' } }, Landed: {} },
  }
  const fuse = play(fuseConfig)
  fuse.press('ARM')
  fuse.advance(10)
  fuse.player.scrub(0)
  expect('scrub shows the start', fuse.leaves(), ['Idle'])
  fuse.advance(100)
  expect('looking back does not fire the wait', fuse.steps(), ['ARM'])
  fuse.player.scrub(fuse.player.snapshot().steps.length)
  fuse.advance(19)
  expect('the wait resumes at the end', fuse.leaves(), ['Armed'])
  fuse.advance(1)
  expect('the rest of the wait fires', fuse.leaves(), ['Landed'])

  const fork = play(template('coffee'))
  fork.press('ORDER')
  fork.press('CANCEL')
  fork.player.scrub(1)
  fork.press('BREWED')
  expect('fork keeps two steps', fork.player.snapshot().steps.length, 2)
  expect('fork drops the abandoned step', fork.steps(), ['ORDER', 'BREWED'])
  expect('fork stands at the live end', [fork.player.snapshot().view, fork.player.snapshot().atLive], [2, true])
  fork.player.scrub(1)
  const seen = fork.changes()
  fork.player.send(fork.index('ORDER'))
  expect('a send that cannot run still drops the future', [fork.steps(), fork.changes() - seen], [['ORDER'], 1])

  const runs = [
    ['coffee', template('coffee'), (run) => ['ORDER', 'CANCEL', 'ORDER', 'BREWED'].forEach((label) => run.press(label))],
    ['crowded', crowded, (run) => ['ORDER', 'POUR'].forEach((label) => run.press(label))],
    ['fuse', fuseConfig, (run) => { run.press('ARM'); run.advance(30) }],
  ]
  for (const [name, config, drive] of runs) {
    const sent = play(config)
    drive(sent)
    const copy = play(config)
    copy.player.replay(sent.player.snapshot().steps.map((step) => step.index))
    sent.advance(1000)
    copy.advance(1000)
    const state = (run) => ({ leaves: run.leaves(), context: run.context(), steps: run.steps() })
    expect(`replay ${name} matches sending`, state(copy), state(sent))
  }
  const middle = play(crowded)
  middle.press('ORDER')
  middle.press('POUR')
  middle.player.scrub(2)
  const link = play(crowded)
  link.player.replay(middle.player.snapshot().steps.slice(0, 2).map((step) => step.index))
  expect('replay of a viewed prefix lands on that step', [link.leaves(), link.steps()], [['Brewing.Cool'], ['ORDER', 'POUR']])
  const resumed = play(fuseConfig)
  resumed.player.replay([resumed.index('ARM')])
  resumed.advance(30)
  expect('replay arms the wait at the end', resumed.steps(), ['ARM', 'after 30ms'])
  const stale = play(template('coffee'))
  stale.player.replay([stale.index('BREWED'), 99])
  expect('replay stops at an edge it cannot take', stale.steps(), [])

  return count
}

function build(config) {
  const graph = compile(config)
  layout(graph)
  return graph
}

export function renderHtml(config) {
  const graph = build(config)
  const unreachable = findUnreachable(graph)
  if (unreachable.length) {
    console.error(`unreachable: ${unreachable.join(', ')}`)
    process.exitCode = 1
  }
  return page(graph, config.id || 'statechart')
}

function compile(config) {
  const nodes = []
  const edges = []
  const machineId = config.id || 'machine'

  function addEdge(source, raw, label, kind, delayMs = null) {
    const spec = raw == null ? {} : typeof raw === 'string' ? { target: raw } : raw
    const assign = plainObject(spec.assign)
    for (const [key, value] of Object.entries(assign || {})) {
      if (typeof value !== 'string' || !value.startsWith('=')) continue
      try {
        evalExpr(value.slice(1), {})
      } catch {
        console.error(`bad assign: ${source} -${label}-> ${key} ${value}`)
        process.exitCode = 1
      }
    }
    edges.push({
      source,
      target: resolveTarget(spec.target, source, machineId),
      label,
      kind,
      guard: guardName(spec.guard),
      guardSrc: guardSource(spec.guard),
      delayMs: kind === 'after' ? delayMs : null,
      code: typeof spec.code === 'string' ? spec.code : null,
      assign,
    })
  }

  function walk(states, parentId) {
    for (const [key, state] of Object.entries(states || {})) {
      const id = parentId ? `${parentId}.${key}` : key
      const kind =
        state.type === 'final' ? 'final'
        : state.type === 'history' ? 'history'
        : state.type === 'parallel' ? 'parallel'
        : state.states ? 'compound'
        : 'atomic'
      nodes.push({
        id,
        key,
        label: key,
        parentId,
        kind,
        initialKey: state.initial || null,
        deep: state.history === 'deep',
        description: typeof state.description === 'string' ? state.description : null,
      })
      for (const [event, trans] of Object.entries(state.on || {})) {
        for (const item of asList(trans)) addEdge(id, item, event, 'event')
      }
      for (const [delay, trans] of Object.entries(state.after || {})) {
        for (const item of asList(trans)) addEdge(id, item, `after ${formatDelay(delay)}`, 'after', delayMs(delay))
      }
      for (const item of asList(state.always)) addEdge(id, item, 'always', 'always')
      if (state.onDone) addEdge(id, state.onDone, 'done', 'done')
      for (const inv of asList(state.invoke)) {
        if (inv?.onDone) addEdge(id, inv.onDone, 'done', 'invoke')
        if (inv?.onError) addEdge(id, inv.onError, 'error', 'error')
      }
      if (state.states) walk(state.states, id)
    }
  }

  walk(config.states, null)
  const byId = new Map(nodes.map((node) => [node.id, node]))
  for (const edge of edges) {
    if (!byId.has(edge.target)) {
      console.error(`missing target: ${edge.source} -${edge.label}-> ${edge.target}`)
      process.exitCode = 1
    }
  }
  return { id: machineId, initial: config.initial, context: plainObject(config.context) || {}, nodes, edges, byId }
}

function modelOf(graph) {
  return {
    initial: graph.initial,
    context: structuredClone(graph.context),
    nodes: graph.nodes.map(({ id, parentId, kind, initialKey, deep, label, description }) =>
      ({ id, parentId, kind, initialKey, deep, label, description })),
    edges: graph.edges.map(({ source, target, label, kind, delayMs, code, assign, guardSrc }) =>
      ({ source, target, label, kind, delayMs, code, assign, guardSrc })),
  }
}

function evalExpr(source, context) {
  const pattern = /\s*(?:(\d+(?:\.\d+)?)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)|(\|\||&&|[=!<>]=|[<>!+\-()]))/y
  const words = new Map([['true', true], ['false', false], ['null', null]])
  const compares = {
    '==': (a, b) => a === b,
    '!=': (a, b) => a !== b,
    '<': (a, b) => a < b,
    '>': (a, b) => a > b,
    '<=': (a, b) => a <= b,
    '>=': (a, b) => a >= b,
  }
  const tokens = []
  let at = 0
  let match
  while ((match = pattern.exec(source))) {
    at = pattern.lastIndex
    const [, number, quoted, path, op] = match
    tokens.push(
      number ? { value: Number(number) }
      : quoted ? { value: quoted.slice(1, -1).replace(/\\(.)/g, (_, char) => ({ n: '\n', t: '\t' })[char] ?? char) }
      : path ? (words.has(path) ? { value: words.get(path) } : { path: path.split('.') })
      : { op }
    )
  }
  if (source.slice(at).trim()) fail()
  let i = 0
  const value = or()
  if (i < tokens.length) fail()
  return value

  function fail() {
    throw new SyntaxError(`not an expression: ${source}`)
  }

  function eat(op) {
    if (tokens[i]?.op !== op) return false
    i++
    return true
  }

  function or() {
    let value = and()
    while (eat('||')) {
      const right = and()
      value = value || right
    }
    return value
  }

  function and() {
    let value = compare()
    while (eat('&&')) {
      const right = compare()
      value = value && right
    }
    return value
  }

  function compare() {
    const left = sum()
    const test = compares[tokens[i]?.op]
    if (!test) return left
    i++
    return test(left, sum())
  }

  function sum() {
    let value = unary()
    while (tokens[i]?.op === '+' || tokens[i]?.op === '-') {
      const op = tokens[i++].op
      const right = unary()
      value = op === '+' ? value + right : value - right
    }
    return value
  }

  function unary() {
    if (eat('!')) return !unary()
    if (eat('-')) return -unary()
    return primary()
  }

  function primary() {
    const token = tokens[i++]
    if (token && 'value' in token) return token.value
    if (token?.path) {
      return token.path.reduce((value, key) => (value != null && Object.hasOwn(value, key) ? value[key] : undefined), context)
    }
    if (token?.op !== '(') fail()
    const value = or()
    if (!eat(')')) fail()
    return value
  }
}

function guardSource(guard) {
  const raw = typeof guard === 'string' ? guard : typeof guard?.type === 'string' ? guard.type : null
  if (raw === null) return null
  try {
    evalExpr(raw, {})
    return raw
  } catch {
    return null
  }
}

function createPlayer(model, schedule, now, onChange) {
  const byId = new Map(model.nodes.map((node) => [node.id, node]))
  const timers = new Map()
  const frozen = new Map()
  let leaves, context, memory, steps, snapshots, view
  reset()
  settle()

  function restart() {
    reset()
    settle()
    onChange()
  }

  function send(index) {
    const forked = view < steps.length
    if (forked) {
      steps.length = view
      snapshots.length = view + 1
      frozen.clear()
    }
    if (enabled(model.edges[index])) {
      apply(index)
      settle()
      onChange()
    } else if (forked) {
      arm()
      onChange()
    }
  }

  function scrub(index) {
    const next = Math.max(0, Math.min(steps.length, index))
    if (next === view) return
    if (view === steps.length) freeze()
    view = next
    const shot = structuredClone(snapshots[view])
    leaves = shot.leaves
    context = shot.context
    memory = shot.memory
    if (view === steps.length) arm()
    onChange()
  }

  function replay(indexes) {
    reset()
    for (const index of indexes) {
      const edge = model.edges[index]
      if (!edge || !matches(edge)) break
      apply(index)
    }
    arm()
    onChange()
  }

  function snapshot() {
    const where = (test) => model.edges.flatMap((edge, index) => (test(edge) ? [index] : []))
    return {
      leaves: [...leaves],
      context: structuredClone(context),
      steps: [...steps],
      view,
      atLive: view === steps.length,
      ready: where(enabled),
      blocked: where((edge) => clickable(edge) && edge.guardSrc !== null && active(edge.source) && !passes(edge)),
      descriptions: leaves.map((id) => byId.get(id)?.description).filter(Boolean),
    }
  }

  function reset() {
    disarm()
    frozen.clear()
    context = structuredClone(model.context)
    memory = {}
    steps = []
    leaves = enter(model.initial)
    snapshots = [structuredClone({ leaves, context, memory })]
    view = 0
  }

  function enter(id) {
    const node = byId.get(id)
    if (!node) return []
    if (node.kind === 'parallel') return kids(id).flatMap((child) => enter(child.id))
    if (node.kind === 'history') return recall(node)
    if (node.kind === 'compound') {
      const next = node.initialKey ? id + '.' + node.initialKey : id
      return next === id ? [id] : enter(next)
    }
    return [id]
  }

  function recall(node) {
    const parent = byId.get(node.parentId)
    const remembered = memory[node.parentId]
    const fallback = parent && parent.initialKey ? node.parentId + '.' + parent.initialKey : node.parentId
    if (!remembered) return enter(fallback)
    if (node.deep) return enter(remembered)
    const rest = remembered.startsWith(node.parentId + '.') ? remembered.slice(node.parentId.length + 1).split('.')[0] : ''
    return enter(rest ? node.parentId + '.' + rest : fallback)
  }

  function apply(index) {
    const edge = model.edges[index]
    const from = leafLabels()
    const before = structuredClone(context)
    for (const [key, value] of Object.entries(edge.assign || {})) {
      context[key] = typeof value === 'string' && value.startsWith('=') ? evalExpr(value.slice(1), before) : structuredClone(value)
    }
    const after = structuredClone(context)
    for (const leaf of leaves) {
      if (!inside(leaf, edge.source)) continue
      for (let id = byId.get(leaf)?.parentId; id; id = byId.get(id)?.parentId) {
        if (byId.get(id)?.kind === 'compound' && !edge.target.startsWith(id + '.')) memory[id] = leaf
      }
    }
    leaves = leaves.filter((leaf) => !inside(leaf, edge.source))
    leaves.push(...enter(edge.target))
    steps.push({ index, label: edge.label, from, to: leafLabels(), code: edge.code, before, after })
    snapshots.push(structuredClone({ leaves, context, memory }))
    view = steps.length
  }

  function settle() {
    const seen = new Set()
    while (true) {
      const index = model.edges.findIndex((edge) => edge.kind === 'always' && matches(edge))
      if (index < 0 || seen.has(index)) break
      seen.add(index)
      apply(index)
    }
    arm()
  }

  function arm() {
    model.edges.forEach((edge, index) => {
      const due = edge.kind === 'after' && typeof edge.delayMs === 'number' && matches(edge)
      if (due && !timers.has(index)) {
        const delay = frozen.get(index) ?? edge.delayMs
        timers.set(index, { cancel: schedule(() => fire(index), delay), started: now(), delay })
      }
      if (!due && timers.has(index)) {
        timers.get(index).cancel()
        timers.delete(index)
      }
    })
    frozen.clear()
  }

  function fire(index) {
    timers.delete(index)
    if (view !== steps.length || !matches(model.edges[index])) return
    apply(index)
    settle()
    onChange()
  }

  function freeze() {
    for (const [index, timer] of timers) frozen.set(index, Math.max(0, timer.delay - (now() - timer.started)))
    disarm()
  }

  function disarm() {
    for (const timer of timers.values()) timer.cancel()
    timers.clear()
  }

  function matches(edge) {
    const winner = model.edges
      .filter((other) => other.label === edge.label && other.kind === edge.kind && active(other.source))
      .sort((a, b) => b.source.length - a.source.length)
      .find(passes)
    return winner === edge && (edge.kind !== 'done' || settled(edge.source))
  }

  function enabled(edge) {
    return clickable(edge) && matches(edge)
  }

  function settled(id) {
    const node = byId.get(id)
    if (!node) return false
    if (node.kind === 'parallel') return kids(id).every((child) => settled(child.id))
    if (node.kind === 'compound') {
      const leaf = leaves.find((item) => inside(item, id))
      return Boolean(leaf && leaf !== id && byId.get(leaf)?.kind === 'final')
    }
    return node.kind === 'final'
  }

  function passes(edge) {
    return edge.guardSrc === null || Boolean(evalExpr(edge.guardSrc, context))
  }

  function clickable(edge) {
    return edge.kind !== 'always' && edge.kind !== 'after'
  }

  function active(id) {
    return leaves.some((leaf) => inside(leaf, id))
  }

  function inside(leaf, id) {
    return leaf === id || leaf.startsWith(id + '.')
  }

  function kids(id) {
    return model.nodes.filter((node) => node.parentId === id)
  }

  function leafLabels() {
    return leaves.map((id) => byId.get(id)?.label).filter(Boolean).join(' · ')
  }

  return { restart, send, scrub, replay, snapshot }
}

function layout(graph) {
  for (const edge of graph.edges) edge.slot = null
  measure(graph, null)
  place(graph, null, 0, 0)
  const gutters = backGutters(graph)
  graph.routes = graph.edges.map((edge, index) => route(graph, edge, index, gutters))
  graph.markers = graph.nodes.filter((node) => isInitial(graph, node))
}

function measure(graph, id) {
  const node = id ? graph.byId.get(id) : null
  const kids = graph.nodes.filter((item) => item.parentId === id)
  for (const kid of kids) measure(graph, kid.id)
  for (const kid of kids) {
    if (kid.kind === 'atomic' || kid.kind === 'final') {
      const icon = kid.kind === 'final' ? 26 : 0
      kid.w = Math.max(188, Math.ceil(kid.label.length * 11 + 56 + icon))
      kid.h = 58
    } else if (kid.kind === 'history') {
      kid.w = 48
      kid.h = 48
    }
  }

  if (!kids.length) return

  const flow = flowOf(graph, id, kids)
  const header = node && (node.kind === 'compound' || node.kind === 'parallel') ? 46 : 0
  const pad = id === null ? PAD_ROOT : PAD_NEST
  const marker = MARKER
  const gap = flow === 'row' ? (node?.kind === 'parallel' ? GAP_REGION : GAP_X) : GAP_Y

  if (flow === 'row') {
    const rowH = Math.max(...kids.map((kid) => kid.h))
    let x = pad
    for (let i = 0; i < kids.length; i++) {
      const kid = kids[i]
      kid.rx = x
      kid.ry = header + marker + (rowH - kid.h) / 2
      const next = kids[i + 1]
      x += kid.w + (next ? gapBetween(graph, kid, next, gap) : 0)
    }
    const rowW = x - pad
    const labelW = node ? Math.ceil(node.label.length * 11 + 72) : 0
    const inner = Math.max(rowW, labelW)
    if (node) {
      node.w = inner + pad * 2
      node.h = header + marker + rowH + pad
    } else {
      graph.w = inner + pad * 2
      graph.h = marker + rowH + pad
    }
    const shift = pad + Math.max(0, (inner - rowW) / 2) - pad
    if (shift) for (const kid of kids) kid.rx += shift
    return
  }

  const ranks = rankKids(graph, id, kids)
  const gapHeights = assignDownSlots(graph, id, ranks)
  const rowWidths = ranks.map((row) => rowWidth(graph, row))
  const labelW = node ? Math.ceil(node.label.length * 11 + 72) : 0
  const inner = Math.max(labelW, ...rowWidths, 188)
  let y = header + marker
  for (let rowIndex = 0; rowIndex < ranks.length; rowIndex++) {
    const row = ranks[rowIndex]
    const rowW = rowWidth(graph, row)
    const rowH = Math.max(...row.map((kid) => kid.h))
    let x = pad + (inner - rowW) / 2
    for (let i = 0; i < row.length; i++) {
      const kid = row[i]
      kid.rx = x
      kid.ry = y
      const next = row[i + 1]
      x += kid.w + (next ? gapBetween(graph, kid, next, SIBLING) : 0)
    }
    const gapH = rowIndex < ranks.length - 1 ? gapHeights[rowIndex] : 0
    y += rowH + gapH
  }
  if (node) {
    node.w = inner + pad * 2
    node.h = y + pad
  } else {
    graph.w = inner + pad * 2
    graph.h = y + pad
  }
}

function place(graph, id, ox, oy) {
  for (const kid of graph.nodes.filter((item) => item.parentId === id)) {
    kid.x = ox + kid.rx
    kid.y = oy + kid.ry
    place(graph, kid.id, kid.x, kid.y)
  }
}

function route(graph, edge, index, gutters) {
  const source = graph.byId.get(edge.source)
  const target = graph.byId.get(edge.target)
  const back = isBack(graph, edge)
  const beside = isBeside(source, target)
  const same = edge.source === edge.target
  const slot = edge.slot ? downSlot(graph, edge) : null
  let points
  if (slot && !same) {
    const x1 = source.x + source.w / 2
    const x2 = target.x + target.w / 2
    const y1 = source.y + source.h
    const y2 = target.y
    if (Math.abs(x1 - x2) < 2) points = [[x1, y1], [x2, y2]]
    else {
      const elbow = Math.min(y2 - 18, Math.max(slot.top + slot.gapHeight - 12, slot.y))
      points = [[x1, y1], [x1, elbow], [x2, elbow], [x2, y2]]
    }
    const min = edge.kind === 'done' || edge.kind === 'error' ? 76 : 0
    return { index, edge, points, pill: pillBox(edge.label, x1, slot.y, min) }
  }
  if (beside) {
    const y = source.y + source.h / 2
    const x1 = source.x < target.x ? source.x + source.w : source.x
    const x2 = source.x < target.x ? target.x : target.x + target.w
    points = [[x1, y], [x2, y]]
  } else if (same) {
    const midY = source.y + source.h / 2
    const stem = Math.min(source.h - 12, 52)
    const y0 = midY - stem / 2
    const x = source.x + source.w
    const out = pillWidth(edge) / 2 + CLEAR
    points = [
      [x, y0],
      [x + out, y0],
      [x + out, y0 + stem],
      [x, y0 + stem],
    ]
  } else if (back) {
    const lane = gutters.get(index)
    const fromY = source.kind === 'compound' || source.kind === 'parallel' ? source.y + 24 : source.y + source.h / 2
    const toY = target.y + target.h / 2
    const fromX = lane.side === 'right' ? source.x + source.w : source.x
    const toX = lane.side === 'right' ? target.x + target.w : target.x
    points = [
      [fromX, fromY],
      [lane.gx, fromY],
      [lane.gx, toY],
      [toX, toY],
    ]
    const min = edge.kind === 'done' || edge.kind === 'error' ? 76 : 0
    return { index, edge, points, pill: pillBox(edge.label, lane.gx, lane.py, min) }
  } else {
    const shift = laneOffset(graph, edge, index)
    const x1 = source.x + source.w / 2 + shift
    const x2 = target.x + target.w / 2 + shift
    const y1 = source.y + source.h
    const y2 = target.y
    points = Math.abs(x1 - x2) < 2
      ? [[x1, y1], [x2, y2]]
      : [[x1, y1], [x1, (y1 + y2) / 2], [x2, (y1 + y2) / 2], [x2, y2]]
  }
  const mid = pillAnchor(graph, points)
  if (beside) mid[0] += laneOffset(graph, edge, index, true)
  const lift = edge.guard && !beside && !same && !back ? CAPTION_H / 2 : 0
  if (lift) {
    mid[1] -= lift
    if (points.length === 4) points[1][1] = points[2][1] = mid[1]
  }
  const min = edge.kind === 'done' || edge.kind === 'error' ? 76 : 0
  const pill = pillBox(edge.label, mid[0], mid[1], min)
  return { index, edge, points, pill }
}

function page(graph, title) {
  const bounds = boundsOf(graph)
  const pad = 56
  const view = [
    bounds.minX - pad,
    bounds.minY - pad,
    bounds.maxX - bounds.minX + pad * 2,
    bounds.maxY - bounds.minY + pad * 2,
  ].join(' ')
  const body = [
    ...graph.nodes.map((node) => nodeEl(graph, node)),
    ...graph.routes.map((route) => pathEl(route)),
    ...graph.markers.map((node) => markerEl(node)),
    ...graph.routes.map((route) => pillEl(route)),
  ].join('\n')
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
  :root { --ease: cubic-bezier(0.2, 0, 0, 1); }
  html, body { margin: 0; background: #070708; color: ${INK}; }
  body { min-height: 100vh; display: flex; align-items: center; justify-content: center; -webkit-font-smoothing: antialiased; }
  .shell {
    display: flex;
    align-items: flex-start;
    justify-content: center;
    gap: 28px;
    width: min(1200px, 100%);
    box-sizing: border-box;
    padding: 24px 28px;
  }
  .stage { display: grid; justify-items: center; gap: 22px; min-width: 0; }
  #trace {
    flex: 0 0 280px;
    margin: 8px 0 0;
    background: #070708;
    color: ${INK};
    font: 13px/1.5 ui-monospace, "Cascadia Mono", Consolas, monospace;
  }
  @media (max-width: 720px) {
    .shell { flex-direction: column; align-items: center; }
    #trace { flex-basis: auto; width: min(280px, 100%); }
  }
  .kicker {
    margin: 0 0 8px;
    font: 700 11px "Segoe UI", system-ui, sans-serif;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #8d91a3;
  }
  #context { margin: 0 0 22px; font: inherit; white-space: pre-wrap; font-variant-numeric: tabular-nums; }
  #steps { position: relative; display: grid; gap: 2px; max-height: 46vh; overflow-y: auto; }
  .row {
    display: grid;
    gap: 2px;
    padding: 6px 10px;
    border: 0;
    border-left: 2px solid transparent;
    border-radius: 0 8px 8px 0;
    background: transparent;
    color: ${MUTED};
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition: opacity 160ms var(--ease), background-color 160ms var(--ease), border-color 160ms var(--ease);
  }
  .row b { color: ${INK}; font-weight: 700; letter-spacing: 0.04em; }
  .row code { font: inherit; color: #8d91a3; }
  .row:hover { border-left-color: #3a3d4c; }
  .row.on { border-left-color: #f4f6f8; background: #12131a; }
  .row.ahead { opacity: 0.4; }
  .status {
    margin: 0;
    font-family: "Segoe UI", system-ui, sans-serif;
    font-size: 13px;
    letter-spacing: 0.04em;
    color: #8d91a3;
  }
  .status b { color: ${INK}; font-weight: 600; }
  .status .sep { margin: 0 8px; color: #4c4f5e; }
  .status i {
    font-style: normal;
    margin-left: 8px;
    padding: 4px 9px;
    border-radius: 999px;
    background: #f4f6f8;
    color: #14151c;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.08em;
  }
  .note {
    margin: 6px 0 0;
    max-width: 52ch;
    font: 13px/1.45 "Segoe UI", system-ui, sans-serif;
    color: ${MUTED};
    text-wrap: pretty;
  }
  .bar { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 18px; }
  .controls { display: flex; gap: 8px; }
  .controls button {
    font: 700 11px "Segoe UI", system-ui, sans-serif;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #f4f6f8;
    background: transparent;
    border: 1px solid #3a3d4c;
    border-radius: 999px;
    padding: 7px 12px;
    cursor: pointer;
    transition: border-color 160ms var(--ease), opacity 160ms var(--ease), transform 160ms var(--ease);
  }
  .controls button:hover:enabled { border-color: #f4f6f8; }
  .controls button:active:enabled { transform: scale(0.96); }
  .controls button:disabled { opacity: 0.35; cursor: default; }
  svg { height: 78vh; width: auto; max-width: 100%; }
  text { font-family: "Segoe UI", system-ui, sans-serif; }
  [data-node] { opacity: 0.4; transition: opacity 160ms var(--ease); }
  [data-node].live { opacity: 1; }
  [data-path] { transition: opacity 160ms var(--ease); }
  .card { fill: ${CARD}; stroke: ${CARD_LINE}; stroke-width: 1.5; transition: fill 160ms var(--ease), stroke 160ms var(--ease); }
  .region { fill: ${CARD}; stroke: ${CARD_LINE}; stroke-width: 1.5; stroke-dasharray: 6 5; transition: fill 160ms var(--ease), stroke 160ms var(--ease); }
  .live .card, .live .region { fill: #3a3c4e; stroke: #f4f6f8; stroke-width: 1.75; }
  .line { fill: none; stroke: #3e4152; stroke-width: 1.75; transition: stroke 160ms var(--ease); }
  .hot .line { stroke: #f4f6f8; stroke-width: 2; marker-end: url(#arrow-hot); }
  .pill { fill: #12131a; stroke: #3a3d4c; stroke-width: 1.5; transition: fill 160ms var(--ease), stroke 160ms var(--ease); }
  .event { fill: #8b8fa3; font-size: 13px; font-weight: 700; letter-spacing: 0.06em; transition: fill 160ms var(--ease); }
  [data-edge] { transform-box: fill-box; transform-origin: center; transition: opacity 160ms var(--ease), transform 160ms var(--ease); }
  .hot .pill { fill: #f4f6f8; stroke: #f4f6f8; }
  [data-edge].hot, [data-edge].hot * { cursor: pointer; }
  [data-edge].hot:active { transform: scale(0.96); }
  .hot .event { fill: #14151c; }
  .hot.kind-done .pill, .hot.kind-invoke .pill { fill: #10281f; stroke: ${DONE}; }
  .hot.kind-done .event, .hot.kind-invoke .event { fill: #c8f8df; }
  .blocked .pill { stroke: #6b6f84; stroke-dasharray: 5 4; }
  [data-edge].blocked, [data-edge].blocked * { cursor: not-allowed; }
  [data-edge]:focus { outline: none; }
  [data-edge]:focus-visible .pill { stroke: #8ab4f8; stroke-width: 3; }
  .cold { opacity: 0.42; }
  .name { fill: ${INK}; font-size: 18px; font-weight: 600; }
  .guard { fill: ${MUTED}; font-size: 12px; }
  @media (prefers-reduced-motion: reduce) {
    [data-node], [data-path], [data-edge], .card, .region, .line, .pill, .event, .row, .controls button { transition: none; }
  }
</style>
<body>
<div class="shell">
<div class="stage">
<svg viewBox="${view}" xmlns="http://www.w3.org/2000/svg" role="group" aria-label="${esc(title)} statechart">
  <defs>
    <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M0 1.2 L9 5 L0 8.8 Z" fill="#3e4152"/>
    </marker>
    <marker id="arrow-hot" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
      <path d="M0 1.2 L9 5 L0 8.8 Z" fill="#f4f6f8"/>
    </marker>
  </defs>
  ${body}
</svg>
<div class="bar">
<div>
<p class="status" id="status"></p>
<p class="note" id="note" hidden></p>
</div>
<div class="controls">
<button type="button" id="back">Back</button>
<button type="button" id="restart">Restart</button>
<button type="button" id="forward">Forward</button>
<button type="button" id="share">Copy link</button>
</div>
</div>
</div>
<aside id="trace">
<p class="kicker">State</p>
<pre id="context"></pre>
<p class="kicker">Steps</p>
<div id="steps"></div>
</aside>
</div>
<script>
const graph = ${JSON.stringify(modelOf(graph)).replaceAll('<', '\\u003c')}
${evalExpr.toString()}
${createPlayer.toString()}
const byId = new Map(graph.nodes.map((node) => [node.id, node]))
const $ = (id) => document.getElementById(id)
const player = createPlayer(graph, (fn, ms) => {
  const handle = setTimeout(fn, ms)
  return () => clearTimeout(handle)
}, Date.now, paint)
let shown = null
let copied = null

$('restart').addEventListener('click', () => player.restart())
$('back').addEventListener('click', () => player.scrub(shown.view - 1))
$('forward').addEventListener('click', () => player.scrub(shown.view + 1))
$('share').addEventListener('click', () => {
  navigator.clipboard?.writeText(location.href).then(() => {
    $('share').textContent = 'Copied'
    clearTimeout(copied)
    copied = setTimeout(() => { $('share').textContent = 'Copy link' }, 1200)
  })
})
$('steps').addEventListener('click', (event) => {
  const row = event.target.closest('[data-view]')
  if (row) player.scrub(Number(row.dataset.view))
})
document.querySelector('svg').addEventListener('click', (event) => {
  const pill = event.target.closest('[data-edge]')
  if (pill) take(Number(pill.dataset.edge))
})
document.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return
  const pill = event.target.closest('[data-edge]')
  if (pill && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault()
    take(Number(pill.dataset.edge))
  } else if (/^[1-9]$/.test(event.key)) {
    const index = shown.ready[Number(event.key) - 1]
    if (index !== undefined) player.send(index)
  } else if (event.key === 'r') {
    player.restart()
  } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    event.preventDefault()
    player.scrub(shown.view + (event.key === 'ArrowLeft' ? -1 : 1))
  } else if (event.key === 'Home') {
    event.preventDefault()
    player.scrub(0)
  } else if (event.key === 'End') {
    event.preventDefault()
    player.scrub(shown.steps.length)
  }
})

window.addEventListener('hashchange', follow)
if (!follow()) paint()

function follow() {
  if (!/^#\\d+(?:\\.\\d+)*$/.test(location.hash)) return false
  player.replay(location.hash.slice(1).split('.').map(Number))
  return true
}

function take(index) {
  if (shown.ready.includes(index)) player.send(index)
}

function paint() {
  shown = player.snapshot()
  const { leaves, steps, view, ready, blocked } = shown
  const live = new Set()
  for (const leaf of leaves) {
    for (let id = leaf; id; id = byId.get(id)?.parentId) live.add(id)
  }
  for (const node of graph.nodes) {
    document.querySelector('[data-node="' + CSS.escape(node.id) + '"]').classList.toggle('live', live.has(node.id))
  }
  graph.edges.forEach((edge, index) => {
    const hot = ready.includes(index)
    const stuck = blocked.includes(index)
    document.querySelectorAll('[data-edge="' + index + '"], [data-path="' + index + '"]').forEach((el) => {
      el.classList.toggle('hot', hot)
      el.classList.toggle('blocked', stuck)
      el.classList.toggle('cold', !hot && !stuck)
    })
    document.querySelector('[data-edge="' + index + '"]').setAttribute('tabindex', hot ? '0' : '-1')
  })
  const safe = (value) => String(value).replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char])
  const here = leaves.map((id) => byId.get(id)?.label).filter(Boolean)
  const chips = ready.map((index, i) => '<i>' + (i < 9 ? String(i + 1) + ' ' : '') + safe(graph.edges[index].label) + '</i>')
  $('status').innerHTML =
    here.map((name) => '<b>' + safe(name) + '</b>').join('<span class="sep">·</span>') +
    '<span class="sep">·</span>' +
    (chips.length ? 'send ' + chips.join('') : 'no events')
  $('note').textContent = shown.descriptions.join(' · ')
  $('note').hidden = !shown.descriptions.length
  $('context').textContent = JSON.stringify(shown.context, null, 2)
  const list = $('steps')
  const refocus = list.contains(document.activeElement)
  const row = (n, inner) =>
    '<button type="button" class="row' + (n === view ? ' on' : n > view ? ' ahead' : '') + '" data-view="' + n + '">' + inner + '</button>'
  list.innerHTML = [
    row(0, '<b>Start</b>'),
    ...steps.map((step, i) => row(i + 1,
      '<b>' + safe(step.label) + '</b><span>' + safe(step.from) + ' → ' + safe(step.to) + '</span>' +
      (step.code ? '<code>' + safe(step.code) + '</code>' : ''))),
  ].join('')
  const on = list.querySelector('.on')
  if (refocus) on.focus({ preventScroll: true })
  if (on.offsetTop < list.scrollTop) list.scrollTop = on.offsetTop
  else if (on.offsetTop + on.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = on.offsetTop + on.offsetHeight - list.clientHeight
  $('back').disabled = view === 0
  $('forward').disabled = shown.atLive
  const trail = steps.slice(0, view).map((step) => step.index).join('.')
  if (location.hash.slice(1) !== trail) history.replaceState(null, '', location.pathname + location.search + (trail ? '#' + trail : ''))
}
</script>
`
}

function nodeEl(graph, node) {
  const parent = node.parentId ? graph.byId.get(node.parentId) : null
  const dashed = parent?.kind === 'parallel'
  const title = node.kind === 'history' ? (node.deep ? 'H*' : 'H') : node.label
  if (node.kind === 'history') {
    const cx = node.x + node.w / 2
    const cy = node.y + node.h / 2
    return `<g data-node="${esc(node.id)}">
      <circle class="card" cx="${cx}" cy="${cy}" r="20"/>
      <text class="event" x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="central">${esc(title)}</text>
    </g>`
  }
  const cx = node.x + node.w / 2
  const cy = node.y + node.h / 2
  const header = node.kind === 'compound' || node.kind === 'parallel'
  const labelY = header ? node.y + 24 : cy
  const icon = node.kind === 'parallel'
    ? parallelIcon(node.x + 18, labelY)
    : node.kind === 'final'
      ? bullseye(cx - textWidth(title) / 2 - 16, cy)
      : ''
  const chevron = header ? `<text class="name" x="${node.x + (node.kind === 'parallel' ? 40 : 18)}" y="${labelY}" dominant-baseline="central">${node.kind === 'parallel' ? '' : '› '}${esc(title)}</text>` : ''
  const label = header
    ? chevron
    : `<text class="name" x="${cx + (node.kind === 'final' ? 10 : 0)}" y="${cy}" text-anchor="middle" dominant-baseline="central">${esc(title)}</text>`
  return `<g data-node="${esc(node.id)}">
    <rect class="${dashed ? 'region' : 'card'}" x="${node.x}" y="${node.y}" width="${node.w}" height="${node.h}" rx="${header ? 18 : 16}"/>
    ${icon}
    ${label}
  </g>`
}

function pathEl(route) {
  const d = route.points.map((point, i) => `${i === 0 ? 'M' : 'L'}${point[0].toFixed(1)} ${point[1].toFixed(1)}`).join(' ')
  return `<g data-path="${route.index}" class="kind-${route.edge.kind}"><path class="line" d="${d}" marker-end="url(#arrow)"/></g>`
}

function markerEl(node) {
  const cx = node.x + 8
  const cy = node.y - 22
  const tipX = node.x + 34
  const tipY = node.y
  return `<g>
    <circle cx="${cx}" cy="${cy}" r="5" fill="${INK}"/>
    <path class="line" d="M ${cx + 4} ${cy + 3} Q ${cx + 2} ${tipY - 4} ${tipX} ${tipY}" marker-end="url(#arrow)"/>
  </g>`
}

function pillEl(route) {
  const { pill, edge, index } = route
  const tone = edge.kind === 'done' ? DONE : INK
  const check = edge.kind === 'done'
    ? `<circle cx="${pill.x + 16}" cy="${pill.y + pill.h / 2}" r="7" fill="none" stroke="${DONE}" stroke-width="1.6"/>
       <path d="M ${pill.x + 12.5} ${pill.y + pill.h / 2} l 2.4 2.4 l 5 -5" fill="none" stroke="${DONE}" stroke-width="1.6"/>`
    : ''
  const textX = edge.kind === 'done' ? pill.x + pill.w / 2 + 8 : pill.x + pill.w / 2
  const guard = guardBlock(edge).lines.map((line, lineIndex) =>
    `<text class="guard" x="${pill.x + pill.w / 2}" y="${pill.y + pill.h + 14 + lineIndex * GUARD_LEAD}" text-anchor="middle">${esc(line)}</text>`
  ).join('')
  return `<g data-edge="${index}" class="kind-${edge.kind}" role="button" aria-label="${esc(edge.label)}" tabindex="-1">
    <rect class="pill" x="${pill.x}" y="${pill.y}" width="${pill.w}" height="${pill.h}" rx="${pill.h / 2}"/>
    ${check}
    <text class="event" x="${textX}" y="${pill.y + pill.h / 2}" text-anchor="middle" dominant-baseline="central" fill="${tone}">${esc(edge.label)}</text>
    ${guard}
  </g>`
}

function pillWidth(edge) {
  const min = edge.kind === 'done' || edge.kind === 'error' ? 76 : 0
  return Math.max(min, Math.ceil(edge.label.length * 8.4 + 28))
}

function pillBox(label, cx, cy, min = 0) {
  const w = Math.max(min, Math.ceil(label.length * 8.4 + 28))
  const h = PILL_H
  return { x: cx - w / 2, y: cy - h / 2, w, h }
}

function pillAnchor(graph, points) {
  if (points.length >= 4) {
    const [x1, y1] = points[1]
    const [x2, y2] = points[2]
    return [(x1 + x2) / 2, (y1 + y2) / 2]
  }
  const [x1, y1] = points[0]
  const [x2, y2] = points[points.length - 1]
  if (Math.abs(x1 - x2) < 2) return verticalAnchor(graph, x1, y1, y2)
  return [(x1 + x2) / 2, (y1 + y2) / 2]
}

function verticalAnchor(graph, x, y1, y2) {
  const top = Math.min(y1, y2)
  const bot = Math.max(y1, y2)
  let gaps = [[top, bot]]
  for (const node of graph.nodes) {
    if (x < node.x - 1 || x > node.x + node.w + 1) continue
    const overlaps = node.y < bot - 1 && node.y + node.h > top + 1
    const inside = node.y <= top + 1 && node.y + node.h >= bot - 1
    if (!overlaps || inside) continue
    const next = []
    for (const [g0, g1] of gaps) {
      const c0 = Math.max(g0, node.y)
      const c1 = Math.min(g1, node.y + node.h)
      if (c1 <= g0 || c0 >= g1) next.push([g0, g1])
      else {
        if (c0 > g0) next.push([g0, c0])
        if (c1 < g1) next.push([c1, g1])
      }
    }
    gaps = next
  }
  const open = gaps.filter(([a, b]) => b - a >= 8).sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))[0]
  const span = open || [top, bot]
  return [x, (span[0] + span[1]) / 2]
}

function boundsOf(graph) {
  const xs = []
  const ys = []
  for (const node of graph.nodes) {
    xs.push(node.x, node.x + node.w)
    ys.push(node.y, node.y + node.h)
  }
  for (const route of graph.routes) {
    for (const [x, y] of route.points) {
      xs.push(x)
      ys.push(y)
    }
    const ink = inkBox(route.edge, route.pill)
    xs.push(ink.x, ink.x + ink.w)
    ys.push(ink.y, ink.y + ink.h)
  }
  for (const node of graph.markers) {
    xs.push(node.x - 4)
    ys.push(node.y - 34)
  }
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }
}

function findUnreachable(graph) {
  const seen = new Set()
  const visit = (id) => {
    if (!id || seen.has(id) || !graph.byId.has(id)) return
    seen.add(id)
    const node = graph.byId.get(id)
    if (node.kind === 'parallel') {
      for (const child of graph.nodes.filter((item) => item.parentId === id)) visit(child.id)
    } else if (node.initialKey) {
      visit(`${id}.${node.initialKey}`)
    }
    for (const edge of graph.edges.filter((item) => item.source === id)) visit(edge.target)
  }
  visit(graph.initial)
  return graph.nodes.filter((node) => !seen.has(node.id)).map((node) => node.id)
}

// Downward edges that leave the same row used to drop their pills on one point.
// Stack those pills in the gap under the row, and grow the gap to hold them.
function assignDownSlots(graph, parentId, ranks) {
  const rankOf = new Map()
  ranks.forEach((row, index) => row.forEach((kid) => rankOf.set(kid.id, index)))
  const byRank = new Map()
  for (const edge of graph.edges) {
    if (edge.source === edge.target) continue
    const sourceChild = childUnder(graph, parentId, edge.source)
    const targetChild = childUnder(graph, parentId, edge.target)
    if (!sourceChild || !targetChild || sourceChild.id === targetChild.id) continue
    const fromRank = rankOf.get(sourceChild.id)
    const toRank = rankOf.get(targetChild.id)
    if (fromRank == null || toRank == null || toRank <= fromRank) continue
    if (!byRank.has(fromRank)) byRank.set(fromRank, [])
    byRank.get(fromRank).push(edge)
  }
  const gapHeights = ranks.map(() => GAP_Y)
  for (const [fromRank, edges] of byRank) {
    let cursor = CLEAR
    for (const edge of edges) {
      edge.slot = { parentId, fromRank, fromTop: cursor + PILL_H / 2, gapHeight: 0 }
      cursor += PILL_H + guardBlock(edge).h + CLEAR
    }
    gapHeights[fromRank] = Math.max(GAP_Y, cursor)
    for (const edge of edges) edge.slot.gapHeight = gapHeights[fromRank]
  }
  return gapHeights
}

function childUnder(graph, parentId, nodeId) {
  let current = graph.byId.get(nodeId)
  while (current && current.parentId !== parentId) {
    current = current.parentId ? graph.byId.get(current.parentId) : null
  }
  return current
}

function downSlot(graph, edge) {
  const kids = graph.nodes.filter((item) => item.parentId === edge.slot.parentId)
  const row = rankKids(graph, edge.slot.parentId, kids)[edge.slot.fromRank]
  const top = Math.max(...row.map((kid) => kid.y + kid.h))
  return { y: top + edge.slot.fromTop, top, gapHeight: edge.slot.gapHeight }
}

function guardLines(guard) {
  if (!guard) return []
  const words = guard.split(/\s+/)
  const lines = []
  let line = ''
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (line && next.length > GUARD_CHARS) {
      lines.push(line)
      line = word
    } else line = next
  }
  if (line) lines.push(line)
  return lines
}

function guardBlock(edge) {
  const lines = guardLines(edge.guard)
  const w = lines.reduce((max, line) => Math.max(max, Math.ceil(line.length * 7.2)), 0)
  const h = lines.length ? 14 + (lines.length - 1) * GUARD_LEAD + 4 : 0
  return { lines, w, h }
}

function occupiedBoxes(graph) {
  const boxes = graph.nodes.map((node) => ({ x: node.x, y: node.y, w: node.w, h: node.h }))
  for (const edge of graph.edges) {
    if (edge.source === edge.target) {
      const source = graph.byId.get(edge.source)
      const out = pillWidth(edge) / 2 + CLEAR
      const cx = source.x + source.w + out
      const cy = source.y + source.h / 2
      boxes.push(inkBox(edge, pillBox(edge.label, cx, cy)))
      continue
    }
    if (!edge.slot) continue
    const slot = downSlot(graph, edge)
    const source = graph.byId.get(edge.source)
    boxes.push(inkBox(edge, pillBox(edge.label, source.x + source.w / 2, slot.y)))
  }
  return boxes
}

function inkBox(edge, pill) {
  const guard = guardBlock(edge)
  const w = Math.max(pill.w, guard.w)
  const h = pill.h + guard.h
  return {
    label: edge.label,
    x: pill.x + pill.w / 2 - w / 2,
    y: pill.y,
    w,
    h,
  }
}

function gapBetween(graph, from, to, fallback) {
  const edges = graph.edges.filter((edge) =>
    (edge.source === from.id && edge.target === to.id) ||
    (edge.source === to.id && edge.target === from.id)
  )
  if (!edges.length) return fallback
  const between = Math.max(0, edges.length - 1) * CLEAR
  const needed = edges.reduce((sum, edge) => sum + pillWidth(edge), 0) + between + H_AIR * 2
  return Math.max(fallback, needed)
}

function rowWidth(graph, row) {
  let width = 0
  for (let i = 0; i < row.length; i++) {
    width += row[i].w
    if (row[i + 1]) width += gapBetween(graph, row[i], row[i + 1], SIBLING)
  }
  return width
}

function isBeside(source, target) {
  const sameBand = Math.abs(source.y - target.y) < 12
  const separated = source.x + source.w <= target.x + 4 || target.x + target.w <= source.x + 4
  return sameBand && separated
}

function isBack(graph, edge) {
  const source = graph.byId.get(edge.source)
  const target = graph.byId.get(edge.target)
  if (edge.source === edge.target || isBeside(source, target)) return false
  return target.y + target.h / 2 < source.y + 8
}

function laneOffset(graph, edge, index, bothWays = false) {
  const mates = []
  graph.edges.forEach((other, otherIndex) => {
    const forward = other.source === edge.source && other.target === edge.target
    const reverse = bothWays && other.source === edge.target && other.target === edge.source
    if (forward || reverse) mates.push(otherIndex)
  })
  if (mates.length < 2) return 0
  const widths = mates.map((otherIndex) => pillWidth(graph.edges[otherIndex]))
  const lane = mates.indexOf(index)
  let cursor = 0
  const centers = widths.map((width) => {
    const center = cursor + width / 2
    cursor += width + CLEAR
    return center
  })
  return centers[lane] - (cursor - CLEAR) / 2
}

function backGutters(graph) {
  const items = []
  graph.edges.forEach((edge, index) => {
    if (!isBack(graph, edge)) return
    const source = graph.byId.get(edge.source)
    const target = graph.byId.get(edge.target)
    const fromY = source.kind === 'compound' || source.kind === 'parallel' ? source.y + 24 : source.y + source.h / 2
    const toY = target.y + target.h / 2
    const crosses = (node, y) => node.id !== source.id && node.y < y && node.y + node.h > y
    const blocked = (dir) => graph.nodes.some((node) => {
      if (!crosses(node, fromY)) return false
      return dir === 'right' ? node.x >= source.x + source.w - 4 : node.x + node.w <= source.x + 4
    })
    // A return leaves along the open side so it does not cut through a sibling.
    const side = blocked('right') && !blocked('left') ? 'left' : 'right'
    const y0 = Math.min(fromY, toY)
    const y1 = Math.max(fromY, toY)
    let base = side === 'right'
      ? Math.max(source.x + source.w, target.x + target.w)
      : Math.min(source.x, target.x)
    for (const box of occupiedBoxes(graph)) {
      if (box.y + box.h <= y0 || box.y >= y1) continue
      base = side === 'right' ? Math.max(base, box.x + box.w) : Math.min(base, box.x)
    }
    const block = guardBlock(edge)
    items.push({
      index,
      side,
      base,
      w: Math.max(pillWidth(edge), block.w),
      h: PILL_H + block.h,
      y0,
      y1,
    })
  })
  const gutters = new Map()
  for (const side of ['right', 'left']) {
    const group = items.filter((item) => item.side === side)
    group.sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1) || a.index - b.index)
    const columns = []
    for (const item of group) {
      const prefer = (item.y0 + item.y1) / 2
      const lo = item.y0 + PILL_H / 2
      const hi = item.y1 - PILL_H / 2
      let column = columns.findIndex((intervals) => closestFree(intervals, lo, hi, prefer, item.h) != null)
      if (column === -1) {
        column = columns.length
        columns.push([])
      }
      const py = closestFree(columns[column], lo, hi, prefer, item.h) ?? prefer
      columns[column].push({ y0: py - PILL_H / 2, y1: py - PILL_H / 2 + item.h })
      item.col = column
      item.py = py
    }
    const lane = Math.max(0, ...group.map((item) => item.w))
    for (const item of group) {
      const mates = group.filter((other) => other.col === item.col)
      const rail = item.side === 'right'
        ? Math.max(...mates.map((other) => other.base))
        : Math.min(...mates.map((other) => other.base))
      const span = lane / 2 + item.col * (lane + CLEAR)
      item.gx = item.side === 'right' ? rail + CLEAR + span : rail - CLEAR - span
      gutters.set(item.index, item)
    }
  }
  return gutters
}

function closestFree(intervals, lo, hi, prefer, h) {
  if (!(lo <= hi)) return null
  const top = (y) => y - PILL_H / 2
  const bottom = (y) => top(y) + h
  const hits = (y) => intervals.some((it) => bottom(y) + CLEAR > it.y0 && top(y) - CLEAR < it.y1)
  const fits = (y) => y >= lo && y <= hi && !hits(y)
  if (fits(prefer)) return prefer
  let best = null
  let bestDist = Infinity
  for (let y = lo; y <= hi; y += 4) {
    if (!fits(y)) continue
    const dist = Math.abs(y - prefer)
    if (dist < bestDist) {
      best = y
      bestDist = dist
    }
  }
  return best
}

function tightSpots(graph) {
  const spots = []
  const ancestors = (id) => {
    const set = new Set()
    let current = graph.byId.get(id)
    while (current?.parentId) {
      set.add(current.parentId)
      current = graph.byId.get(current.parentId)
    }
    return set
  }
  const boxGap = (a, b) => {
    const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w))
    const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h))
    if (dx === 0 && dy === 0) return 0
    if (dx === 0) return dy
    if (dy === 0) return dx
    return Math.hypot(dx, dy)
  }
  const contains = (outer, inner) =>
    inner.x >= outer.x - 1 &&
    inner.y >= outer.y - 1 &&
    inner.x + inner.w <= outer.x + outer.w + 1 &&
    inner.y + inner.h <= outer.y + outer.h + 1
  for (let i = 0; i < graph.nodes.length; i++) {
    for (let j = i + 1; j < graph.nodes.length; j++) {
      const a = graph.nodes[i]
      const b = graph.nodes[j]
      if (contains(a, b) || contains(b, a)) continue
      const gap = boxGap(a, b)
      if (gap < 28) spots.push(`nodes ${a.id} and ${b.id} are ${gap.toFixed(0)}px apart`)
    }
  }
  const pills = graph.routes.map((route) => inkBox(route.edge, route.pill))
  for (const route of graph.routes) {
    const pill = pills[route.index]
    const skip = ancestors(route.edge.source)
    for (const id of ancestors(route.edge.target)) skip.add(id)
    for (const node of graph.nodes) {
      if (skip.has(node.id)) continue
      const gap = boxGap(pill, node)
      if (gap < 24) spots.push(`${route.edge.label} is ${gap.toFixed(0)}px from ${node.id}`)
    }
  }
  for (let i = 0; i < pills.length; i++) {
    for (let j = i + 1; j < pills.length; j++) {
      const gap = boxGap(pills[i], pills[j])
      if (gap < 20) spots.push(`pills ${pills[i].label} and ${pills[j].label} are ${gap.toFixed(0)}px apart`)
    }
  }
  return spots
}

function flowOf(graph, id, kids) {
  if (id === null) return 'column'
  const node = graph.byId.get(id)
  if (node.kind === 'parallel') return 'row'
  const parent = node.parentId ? graph.byId.get(node.parentId) : null
  const flat = kids.every((kid) => kid.kind === 'atomic' || kid.kind === 'final' || kid.kind === 'history')
  if (flat && parent?.kind === 'parallel') return 'row'
  return 'column'
}

function rankKids(graph, id, kids) {
  const ids = new Set(kids.map((kid) => kid.id))
  const initial = kids.find((kid) => kid.key === (id ? graph.byId.get(id).initialKey : graph.initial)) || kids[0]
  const rank = new Map([[initial.id, 0]])
  const queue = [initial]
  while (queue.length) {
    const current = queue.shift()
    for (const edge of graph.edges) {
      if (edge.source !== current.id || !ids.has(edge.target) || rank.has(edge.target)) continue
      rank.set(edge.target, rank.get(current.id) + 1)
      queue.push(graph.byId.get(edge.target))
    }
  }
  let extra = Math.max(-1, ...rank.values()) + 1
  for (const kid of kids) {
    if (!rank.has(kid.id)) rank.set(kid.id, extra++)
  }
  const rows = []
  for (const kid of kids) {
    const index = rank.get(kid.id)
    rows[index] ??= []
    rows[index].push(kid)
  }
  return rows.filter(Boolean)
}

function isInitial(graph, node) {
  if (node.parentId === null) return node.key === graph.initial
  return graph.byId.get(node.parentId).initialKey === node.key
}

function resolveTarget(target, source, machineId) {
  if (!target) return source
  if (target.startsWith('#')) {
    const body = target.slice(1)
    const prefix = `${machineId}.`
    return body.startsWith(prefix) ? body.slice(prefix.length) : body
  }
  const parent = source.includes('.') ? source.slice(0, source.lastIndexOf('.')) : ''
  return parent ? `${parent}.${target}` : target
}

function guardName(guard) {
  if (!guard) return null
  if (typeof guard === 'string') return `if ${guard}`
  if (typeof guard.type === 'string') return `if ${guard.type}`
  return null
}

function plainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  return structuredClone(value)
}

function asList(value) {
  if (value == null) return []
  return Array.isArray(value) ? value : [value]
}

function delayMs(delay) {
  const ms = Number(delay)
  return Number.isFinite(ms) ? ms : null
}

function formatDelay(delay) {
  const ms = Number(delay)
  if (!Number.isFinite(ms)) return String(delay)
  if (ms < 1000) return `${ms}ms`
  const seconds = ms / 1000
  return Number.isInteger(seconds) ? `${seconds}s` : `${seconds}s`
}

function textWidth(label) {
  return Math.ceil(label.length * 10.2)
}

function bullseye(x, y) {
  return `<circle cx="${x}" cy="${y}" r="9" fill="none" stroke="${INK}" stroke-width="1.7"/>
    <circle cx="${x}" cy="${y}" r="3.5" fill="${INK}"/>`
}

function parallelIcon(x, y) {
  return `<rect x="${x}" y="${y - 7}" width="4" height="14" rx="1" fill="${INK}"/>
    <rect x="${x + 7}" y="${y - 7}" width="4" height="14" rx="1" fill="${INK}"/>`
}

function esc(value) {
  return String(value).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])
}
