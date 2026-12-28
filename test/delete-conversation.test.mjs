/**
 * Dependency-free checks for the Host half's delete algorithm.
 *
 * These run the real `deleteConversation()` from `src/index.js` against a fake DSH
 * composition (in-memory domains + registry) and a throwaway `<dshHome>` tree, so
 * they verify the ordering guarantees and the fail-closed paths without touching
 * a live profile.
 *
 * Run:  node test/delete-conversation.test.mjs
 *
 * Keep this file green when adapting the plugin: it is the cheapest proof that a
 * patched seam still produces "all of it, or nothing".
 */

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const fsp = require('node:fs/promises')
const plugin = require('../src/index.js')

const SESSION_ID = 'session-11111111-2222-3333-4444-555555555555'
const OTHER_ID = 'session-99999999-8888-7777-6666-555555555555'
const WORKSPACE_ID = 'w-0001'

let checks = 0
function ok(label) {
  checks += 1
  process.stdout.write(`  ok  ${label}\n`)
}

/** A throwaway dshHome with one real session-log directory. */
async function makeHome(sessionId = SESSION_ID) {
  const home = await mkdtemp(path.join(tmpdir(), 'dsh-delete-test-'))
  const sessionsRoot = path.join(home, 'sessions')
  const logDir = path.join(sessionsRoot, '--D-work--', sessionId)
  await mkdir(logDir, { recursive: true })
  await writeFile(path.join(logDir, 'session.v4.jsonl.zstd'), 'fake-log')
  const cacheDir = path.join(home, 'storages', 'session_projcache', 'sessions')
  await mkdir(cacheDir, { recursive: true })
  await writeFile(path.join(cacheDir, `${sessionId}.json`), '{"identity":{}}')
  return { home, sessionsRoot, logDir }
}

/**
 * A fake Host context with the exact seams the plugin reads, all mutable so the
 * test can assert what the algorithm did.
 */
function makeHost({ home, sessionsRoot, names = ['storageDomain', 'workspaceRegistry', 'sessions', 'agents', 'sessionPersistence', 'webServer', 'skills'] }) {
  const state = {
    records: new Map([
      [WORKSPACE_ID, { path: 'D:\\work', title: 'work', sessionIds: [SESSION_ID, OTHER_ID], createdAt: 'a', updatedAt: 'b' }],
    ]),
    globalValue: {
      initialized: true,
      defaultWorkspaceId: WORKSPACE_ID,
      workspaceIds: [WORKSPACE_ID],
      archivedSessionIds: [SESSION_ID],
      pinnedSessionIds: [SESSION_ID],
    },
    cacheDeletes: [],
    detached: [],
    archiveCalls: [],
    events: [],
    live: false,
    running: false,
    /** sessionId -> { cwd } for the scope tests. */
    persistence: {},
    /** sessionId -> SessionEvent[] returned by open(id,'read'). */
    eventsById: {},
    /** schedule key -> task record. */
    schedules: new Map(),
  }

  const workspacesTable = {
    get: (key) => state.records.get(key),
    entries: () => state.records.entries(),
    put: async (key, value) => {
      state.records.set(key, value)
    },
    delete: async (key) => state.records.delete(key),
  }
  const workspaceDomain = {
    name: 'workspace',
    global: { get: () => state.globalValue, set: async (value) => { state.globalValue = value } },
    table: (name) => (name === 'workspaces' ? workspacesTable : undefined),
    close: async () => {},
  }
  const projcacheDomain = {
    name: 'session_projcache',
    table: (name) =>
      name === 'sessions'
        ? {
            delete: async (key) => {
              state.cacheDeletes.push(key)
              // the shipped domain table persists per-record; mirror that in the fake
              try {
                await rm(path.join(home, 'storages', 'session_projcache', 'sessions', `${key}.json`), { force: true })
              } catch {
                /* the file may not exist */
              }
              return true
            },
          }
        : undefined,
  }
  const scheduleDomain = {
    name: 'schedule',
    table: (name) =>
      name === 'tasks'
        ? {
            entries: () => state.schedules.entries(),
            delete: async (key) => state.schedules.delete(key),
          }
        : undefined,
  }
  const registry = {
    async archiveSession(id, options) {
      state.archiveCalls.push([id, options])
      // The shipped registry rejects an id it has never seen; the plugin must treat
      // that as a best-effort preamble failure for a cold Session, not as fatal.
      if (id !== SESSION_ID && id !== OTHER_ID) {
        const unknown = new Error(`workspace: unknown session '${id}'`)
        unknown.code = 'workspace/unknown-session'
        throw unknown
      }
      state.globalValue = {
        ...state.globalValue,
        archivedSessionIds: state.globalValue.archivedSessionIds.includes(id)
          ? state.globalValue.archivedSessionIds
          : [...state.globalValue.archivedSessionIds, id],
        pinnedSessionIds: state.globalValue.pinnedSessionIds.filter((entry) => entry !== id),
      }
      // Simulate the shipped `workspace/session-stop` listener cancelling the turn.
      state.running = false
    },
    async unarchiveSession(id) {
      state.globalValue = {
        ...state.globalValue,
        archivedSessionIds: state.globalValue.archivedSessionIds.filter((entry) => entry !== id),
      }
    },
    async unpinSession(id) {
      state.globalValue = {
        ...state.globalValue,
        pinnedSessionIds: state.globalValue.pinnedSessionIds.filter((entry) => entry !== id),
      }
    },
    list() {
      return [
        {
          id: WORKSPACE_ID,
          async detachSession(id) {
            state.detached.push(id)
            const record = state.records.get(WORKSPACE_ID)
            if (record !== undefined) {
              state.records.set(WORKSPACE_ID, {
                ...record,
                sessionIds: record.sessionIds.filter((entry) => entry !== id),
              })
            }
          },
        },
      ]
    },
  }

  const available = {
    storageDomain: {
      get: (name) =>
        name === 'workspace'
          ? workspaceDomain
          : name === 'session_projcache'
            ? projcacheDomain
            : name === 'schedule'
              ? scheduleDomain
              : undefined,
    },
    workspaceRegistry: registry,
    sessions: { get: (id) => (state.live && id === SESSION_ID ? { id } : undefined) },
    agents: { get: (id) => (id === SESSION_ID && state.running ? { status: 'running' } : undefined) },
    sessionPersistence: {
      stat: async (id) =>
        state.persistence[id] === undefined
          ? undefined
          : { header: { id, cwd: state.persistence[id].cwd }, sizeBytes: 2048 },
      list: async () =>
        Object.entries(state.persistence).map(([id, value]) => ({
          header: {
            id,
            cwd: value.cwd,
            parentSession: value.parentSession,
            origin: value.origin,
            isSeeded: value.isSeeded === true,
          },
        })),
      open: async (id) => {
        const events = state.eventsById[id] ?? []
        return {
          read: async (offset, length) => ({ events: events.slice(offset, offset + length) }),
          close: async () => {},
        }
      },
    },
    webServer: { register: () => () => {} },
    skills: { register: () => () => {} },
  }

  const ctx = {
    config: {},
    logger: { info() {}, warn() {} },
    get: (name) => (names.includes(name) ? available[name] : undefined),
    effect: (callback) => callback(),
    emit: (event, payload) => {
      state.events.push([event, payload])
    },
  }

  return { ctx, state, workspaceDomain }
}

const fakeState = (fixture) => ({
  dshHome: fixture.home,
  sessionsRoots: [fixture.sessionsRoot],
  layoutVerified: false,
  routesRegistered: false,
  version: 'test',
  adaptedFor: 'test',
})

async function exists(target) {
  return (await stat(target).catch(() => undefined)) !== undefined
}

/* ------------------------------------------------------------------ */

process.stdout.write('cold session: everything is removed, in order\n')
{
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  const hostState = fakeState(fixture)
  const result = await plugin.deleteConversation(ctx, hostState, SESSION_ID)

  assert.equal(result.ok, true)
  assert.deepEqual(result.warnings, [], `unexpected warnings: ${JSON.stringify(result.warnings)}`)
  assert.equal(await exists(fixture.logDir), false, 'log directory must be gone')
  assert.deepEqual(state.cacheDeletes, [SESSION_ID], 'projection cache record must be deleted through the domain')
  assert.deepEqual(state.detached, [SESSION_ID], 'Workspace.detachSession must be used')
  assert.deepEqual(state.records.get(WORKSPACE_ID).sessionIds, [OTHER_ID], 'only the deleted id leaves sessionIds')
  assert.deepEqual(state.globalValue.archivedSessionIds, [], 'archive gate must be cleared last')
  assert.deepEqual(state.globalValue.pinnedSessionIds, [], 'pin membership must be cleared last')
  assert.equal(result.removed.projectionCacheEntry, true)
  assert.equal(result.removed.archivedGate, true, 'the archive/stop preamble runs even for a cold session')
  assert.deepEqual(
    state.archiveCalls.map(([id, options]) => [id, options.stopActivity]),
    [[SESSION_ID, true]],
    'the preamble is one archiveSession call with stopActivity',
  )
  assert.deepEqual(
    result.removed.domainGlobalFields,
    ['archivedSessionIds'],
    'the preamble already dropped the pin, so only the archive gate changes afterwards',
  )
  assert.equal(hostState.layoutVerified, true, 'locating a real directory marks the layout verified')
  assert.deepEqual(state.events, [['api-session/removed', SESSION_ID]], 'the browser must be told the session is gone')
  assert.equal(result.removed.notified, true)
  assert.equal(result.removed.stillInMemory, false, 'a cold session leaves nothing in memory')
  await rm(fixture.home, { recursive: true, force: true })
  ok('deleted log + cache + membership, warnings empty, browser notified')
}

process.stdout.write('unknown session id: deletes nothing and reports no membership change\n')
{
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  const result = await plugin.deleteConversation(ctx, fakeState(fixture), 'session-00000000-0000-4000-8000-000000000000')

  assert.equal(result.ok, true)
  assert.deepEqual(result.removed.logDirectories, [])
  assert.deepEqual(result.removed.detachedFromWorkspaces, [], 'no workspace held that id')
  assert.deepEqual(result.removed.domainGlobalFields, [], 'neither archive nor pin set held that id')
  assert.equal(result.removed.archivedGate, false, 'the preamble failed for an unknown id, so no gate was written')
  assert.equal(result.warnings.length, 2, 'the preamble failure and the missing log directory are both reported')
  assert.ok(
    result.warnings.some((warning) => warning.includes('preamble failed')),
    'the cold best-effort preamble failure is reported, not swallowed',
  )
  assert.deepEqual(state.records.get(WORKSPACE_ID).sessionIds, [SESSION_ID, OTHER_ID], 'real membership untouched')
  assert.equal(await exists(fixture.logDir), true, 'the real log is untouched')
  await rm(fixture.home, { recursive: true, force: true })
  ok('fabricated id: preamble failure is a warning, nothing removed, no membership reported')
}

process.stdout.write('live session: stop first, then delete\n')
{
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  state.live = true
  state.running = true
  const result = await plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID)

  assert.deepEqual(
    state.archiveCalls.map(([id, options]) => [id, options.stopActivity]),
    [[SESSION_ID, true]],
    'the shipped stop path must run with stopActivity',
  )
  assert.equal(result.removed.stoppedActivity, true)
  assert.equal(await exists(fixture.logDir), false)
  // The session is still in the in-memory store, which is the one leftover a plugin
  // cannot clean; the report must say so instead of claiming a clean removal.
  assert.equal(result.removed.stillInMemory, true)
  assert.ok(
    result.warnings.some((warning) => warning.includes('restart DSH')),
    `the live-session leftover must be reported: ${JSON.stringify(result.warnings)}`,
  )
  await rm(fixture.home, { recursive: true, force: true })
  ok('archiveSession(id, {stopActivity:true}) ran before the removal; the in-memory leftover is reported')
}

process.stdout.write('running session that refuses to stop: nothing is deleted\n')
{
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  state.live = true
  state.running = true
  // The stop never lands: keep reporting "running" no matter what.
  const realGet = ctx.get
  ctx.get = (name) =>
    name === 'agents'
      ? { get: (id) => (id === SESSION_ID ? { status: 'running' } : undefined) }
      : realGet(name)

  await assert.rejects(
    () => plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID),
    (error) => error.code === 'session-still-running',
  )
  assert.equal(await exists(fixture.logDir), true, 'log must survive a refused delete')
  assert.deepEqual(state.detached, [], 'membership must not change')
  assert.deepEqual(state.globalValue.archivedSessionIds, [], 'the archive gate is unwound on refusal')
  await rm(fixture.home, { recursive: true, force: true })
  ok('session-still-running, log and membership untouched, gate unwound')
}

process.stdout.write('log removal failure: abort before touching membership\n')
{
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  const originalRm = fsp.rm
  fsp.rm = async () => {
    const error = new Error('EBUSY: simulated open handle')
    error.code = 'EBUSY'
    throw error
  }
  let failure
  try {
    await plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID)
  } catch (error) {
    failure = error
  } finally {
    fsp.rm = originalRm
  }
  assert.equal(failure?.code, 'log-removal-failed')
  assert.deepEqual(state.detached, [], 'membership must be left alone when the log survives')
  assert.deepEqual(state.cacheDeletes, [], 'the cache must not be pruned either')
  assert.deepEqual(state.records.get(WORKSPACE_ID).sessionIds, [SESSION_ID, OTHER_ID])
  assert.deepEqual(state.globalValue.archivedSessionIds, [], 'the preamble gate is unwound when the delete aborts')
  assert.equal(await exists(fixture.logDir), true)
  await rm(fixture.home, { recursive: true, force: true })
  ok('log-removal-failed, nothing else changed, preamble gate unwound')
}

process.stdout.write('missing workspace domain: fail closed\n')
{
  const fixture = await makeHome()
  const { ctx } = makeHost({ ...fixture, names: ['workspaceRegistry', 'sessions'] })
  await assert.rejects(
    () => plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID),
    (error) => error.code === 'workspace-domain-unavailable',
  )
  assert.equal(await exists(fixture.logDir), true)
  await rm(fixture.home, { recursive: true, force: true })
  ok('workspace-domain-unavailable before any write')
}

process.stdout.write('malformed session id: refused\n')
{
  const fixture = await makeHome()
  const { ctx } = makeHost(fixture)
  for (const bad of ['', '..', '../../etc', 'a/b', null, 42]) {
    await assert.rejects(
      () => plugin.deleteConversation(ctx, fakeState(fixture), bad),
      (error) => error.code === 'bad-session-id',
      `id ${String(bad)} must be refused`,
    )
  }
  assert.equal(await exists(fixture.logDir), true)
  await rm(fixture.home, { recursive: true, force: true })
  ok('bad-session-id for traversal-shaped ids')
}

process.stdout.write('fallback: no detachSession, no unarchive/unpin\n')
{
  const fixture = await makeHome()
  const { ctx, state, workspaceDomain } = makeHost(fixture)
  const registry = ctx.get('workspaceRegistry')
  const bare = { archiveSession: registry.archiveSession }
  const realGet = ctx.get
  ctx.get = (name) => (name === 'workspaceRegistry' ? bare : realGet(name))

  const result = await plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID)

  assert.deepEqual(state.records.get(WORKSPACE_ID).sessionIds, [OTHER_ID], 'the workspaces table carries the fallback')
  assert.deepEqual(workspaceDomain.global.get().archivedSessionIds, [])
  assert.deepEqual(workspaceDomain.global.get().pinnedSessionIds, [])
  assert.equal(result.ok, true)
  await rm(fixture.home, { recursive: true, force: true })
  ok('domain table and domain global carry the fallback')
}

process.stdout.write('cache fallback: unlink the projection file when the domain is absent\n')
{
  const fixture = await makeHome()
  const { ctx } = makeHost({ ...fixture, names: ['storageDomain', 'workspaceRegistry'] })
  // Replace storageDomain with one that has no session_projcache domain at all.
  const realGet = ctx.get
  const original = realGet('storageDomain')
  ctx.get = (name) =>
    name === 'storageDomain' ? { get: (domain) => (domain === 'workspace' ? original.get('workspace') : undefined) } : realGet(name)

  const result = await plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID)
  assert.equal(result.removed.projectionCacheEntry, true)
  assert.equal(
    await exists(path.join(fixture.home, 'storages', 'session_projcache', 'sessions', `${SESSION_ID}.json`)),
    false,
  )
  await rm(fixture.home, { recursive: true, force: true })
  ok('projection cache file removed on disk')
}

process.stdout.write('delete scope: produced files are listed from the log and deleted selectively\n')
{
  // A real cwd, outside the fake dshHome (a cwd inside it is refused by design).
  const work = await mkdtemp(path.join(tmpdir(), 'dsh-delete-work-'))
  const produced = path.join(work, 'report.xlsx')
  const unrelated = path.join(work, 'keep.txt')
  await writeFile(produced, 'x'.repeat(32))
  await writeFile(unrelated, 'keep')

  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  state.persistence[SESSION_ID] = { cwd: work }
  state.eventsById[SESSION_ID] = [
    { type: 'tool/call', data: { name: 'write', arguments: JSON.stringify({ file_path: produced, content: '…' }) } },
    { type: 'tool/call', data: { name: 'read', arguments: JSON.stringify({ file_path: unrelated }) } },
    {
      type: 'assistant/message',
      data: { message: { content: [{ type: 'file', attachment: { name: path.basename(produced) } }] } },
    },
  ]

  const report = await plugin.buildScopeReport(ctx, fakeState(fixture), SESSION_ID)
  assert.equal(report.cwd, work)
  assert.equal(report.workdir.exists, true)
  assert.equal(report.workdir.blocked, null)
  assert.equal(report.producedFiles.state, 'listed', 'a write tool call and an attachment name both count')
  assert.deepEqual(report.producedFiles.files.map((file) => path.basename(file.path)), ['report.xlsx'])
  assert.deepEqual(report.producedFiles.files.map((file) => file.group), ['process'])

  const result = await plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID, {
    scope: { producedFiles: true },
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.removed.producedFiles.map((entry) => path.basename(entry)), ['report.xlsx'])
  assert.equal(await exists(produced), false, 'the listed file is gone')
  assert.equal(await exists(unrelated), true, 'an unlisted file is untouched')
  assert.equal(await exists(work), true, 'the directory itself stays')
  await rm(work, { recursive: true, force: true })
  await rm(fixture.home, { recursive: true, force: true })
  ok('scope lists produced files; producedFiles deletes only those')
}

process.stdout.write('delete scope: working directory removed; a shared directory is refused\n')
{
  const work = await mkdtemp(path.join(tmpdir(), 'dsh-delete-work-'))
  await writeFile(path.join(work, 'a.txt'), 'a')
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  state.persistence[SESSION_ID] = { cwd: work }
  state.eventsById[SESSION_ID] = []

  const result = await plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID, {
    scope: { workingDirectory: true },
  })
  assert.equal(result.ok, true)
  assert.equal(result.removed.workdir.deleted, true)
  assert.equal(await exists(work), false, 'the working directory is gone')
  await rm(fixture.home, { recursive: true, force: true })
  ok('workingDirectory removed together with the session')

  const shared = await mkdtemp(path.join(tmpdir(), 'dsh-delete-work-'))
  await writeFile(path.join(shared, 'b.txt'), 'b')
  const fixture2 = await makeHome()
  const host2 = makeHost(fixture2)
  host2.state.persistence[SESSION_ID] = { cwd: shared }
  host2.state.persistence[OTHER_ID] = { cwd: shared }
  const report = await plugin.buildScopeReport(host2.ctx, fakeState(fixture2), SESSION_ID)
  assert.equal(report.workdir.blocked.code, 'shared', 'another session uses the same cwd')
  await assert.rejects(
    () =>
      plugin.deleteConversation(host2.ctx, fakeState(fixture2), SESSION_ID, { scope: { workingDirectory: true } }),
    (error) => error.code === 'workdir-refused',
  )
  assert.equal(await exists(shared), true, 'a shared directory survives')
  assert.equal(await exists(fixture2.logDir), true, 'and the session log is untouched too')
  await rm(shared, { recursive: true, force: true })
  await rm(fixture2.home, { recursive: true, force: true })
  ok('workdir-refused for a shared directory: nothing deleted')
}

process.stdout.write('delete scope: a filesystem root is refused\n')
{
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  state.persistence[SESSION_ID] = { cwd: path.parse(tmpdir()).root }
  const report = await plugin.buildScopeReport(ctx, fakeState(fixture), SESSION_ID)
  assert.equal(report.workdir.blocked.code, 'filesystem-root')
  await rm(fixture.home, { recursive: true, force: true })
  ok('filesystem root is refused')
}

process.stdout.write('delete scope: "other" removes unshared attachments, subagent sessions and schedules\n')
{
  const HEX_A = 'a1'.repeat(32)
  const HEX_B = 'b2'.repeat(32)
  const HEX_C = 'c3'.repeat(32)
  const CHILD_ID = 'session-cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const FORK_ID = 'session-ffffffff-ffff-4fff-8fff-ffffffffffff'
  const OTHER_SESSION = 'session-oooooooo-oooo-4ooo-8ooo-oooooooooooo'

  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)

  // Two attachment objects: A is referenced only here, B is also referenced by
  // another stored session and must survive.
  const objectA = path.join(fixture.home, 'attachments', 'v1', 'objects', HEX_A.slice(0, 2), HEX_A)
  const objectB = path.join(fixture.home, 'attachments', 'v1', 'objects', HEX_B.slice(0, 2), HEX_B)
  await mkdir(path.dirname(objectA), { recursive: true })
  await mkdir(path.dirname(objectB), { recursive: true })
  await writeFile(objectA, 'A'.repeat(10))
  await writeFile(objectB, 'B'.repeat(20))

  const childDir = path.join(fixture.sessionsRoot, '--D-work--', CHILD_ID)
  await mkdir(childDir, { recursive: true })
  await writeFile(path.join(childDir, 'session.v4.jsonl.zstd'), 'child-log')

  const otherDir = path.join(fixture.sessionsRoot, '--D-other--', OTHER_SESSION)
  await mkdir(otherDir, { recursive: true })
  await writeFile(path.join(otherDir, 'session.v4.jsonl'), `another session references sha256:${HEX_B}`)

  const block = (id, name, bytes) => ({
    type: 'assistant/message',
    data: { message: { content: [{ type: 'file', attachment: { attachmentId: `sha256:${id}`, name, bytes } }] } },
  })
  // A user upload lives under data.content, not data.message.content.
  const userBlock = (id, name, bytes) => ({
    type: 'user/message',
    data: { content: [{ type: 'image', attachment: { attachmentId: `sha256:${id}`, name, bytes } }] },
  })
  state.eventsById[SESSION_ID] = [
    block(HEX_A, 'a.xlsx', 10),
    block(HEX_B, 'b.png', 20),
    userBlock(HEX_C, 'c.png', 40),
  ]
  state.persistence[SESSION_ID] = {}
  state.persistence[CHILD_ID] = { parentSession: SESSION_ID, origin: 'subagent' }
  // A fork also carries parentSession; it must never be treated as a child.
  state.persistence[FORK_ID] = { parentSession: SESSION_ID, isSeeded: true }
  state.persistence[OTHER_SESSION] = {}
  state.schedules.set('task-1', { id: 'task-1', prompt: 'ping', target: { sessionId: SESSION_ID } })
  state.schedules.set('task-2', { id: 'task-2', prompt: 'unrelated' })

  const report = await plugin.buildScopeReport(ctx, fakeState(fixture), SESSION_ID)
  assert.equal(report.extras.attachments.count, 3, 'assistant, tool-result and user-message shapes all count')
  assert.equal(report.extras.attachments.bytes, 70)
  assert.deepEqual(
    report.extras.subagents.map((entry) => entry.id),
    [CHILD_ID],
    'only the subagent session is attributed to its parent, not the fork',
  )
  assert.equal(report.extras.schedules.count, 1, 'only the task mentioning this session counts')

  const result = await plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID, { scope: { extras: true } })
  assert.equal(result.ok, true)
  assert.deepEqual(result.removed.extras.subagents, [CHILD_ID])
  assert.deepEqual(result.removed.extras.schedules, ['task-1'])
  assert.equal(state.schedules.has('task-1'), false, 'the referencing task is gone')
  assert.equal(state.schedules.has('task-2'), true, 'an unrelated task stays')
  assert.equal(await exists(objectA), false, 'the unshared attachment object is gone')
  assert.equal(await exists(objectB), true, 'an object another session references survives')
  assert.deepEqual(result.removed.extras.attachments.skipped, [`sha256:${HEX_B}`])
  assert.equal(await exists(childDir), false, 'the subagent session log is gone')
  await rm(fixture.home, { recursive: true, force: true })
  ok('other: unshared attachment + subagent + schedule removed; shared attachment kept')
}

process.stdout.write('delete scope: a produced file another session references is kept\n')
{
  const work = await mkdtemp(path.join(tmpdir(), 'dsh-delete-work-'))
  const sharedFile = path.join(work, 'shared.txt')
  const ownFile = path.join(work, 'own.txt')
  await writeFile(sharedFile, 'S')
  await writeFile(ownFile, 'O')

  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  const OTHER = 'session-oooooooo-oooo-4ooo-8ooo-oooooooooooo'
  state.persistence[SESSION_ID] = { cwd: work }
  state.persistence[OTHER] = {}
  // The other session names the file in its log, JSON-escaped.
  const otherDir = path.join(fixture.sessionsRoot, '--D-other--', OTHER)
  await mkdir(otherDir, { recursive: true })
  await writeFile(path.join(otherDir, 'session.v4.jsonl'), JSON.stringify({ type: 'tool/call', data: { name: 'read', arguments: JSON.stringify({ file_path: sharedFile }) } }))

  state.eventsById[SESSION_ID] = [
    { seq: 0, type: 'tool/call', data: { name: 'write', arguments: JSON.stringify({ file_path: sharedFile }) } },
    { seq: 1, type: 'tool/call', data: { name: 'write', arguments: JSON.stringify({ file_path: ownFile }) } },
  ]

  const result = await plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID, {
    scope: { producedFiles: true },
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.removed.producedFiles.map((entry) => path.basename(entry)), ['own.txt'])
  assert.deepEqual(result.removed.producedFilesSkipped.map((entry) => path.basename(entry)), ['shared.txt'])
  assert.equal(await exists(sharedFile), true, 'the file another session references survives')
  assert.equal(await exists(ownFile), false, 'the private file is gone')
  await rm(work, { recursive: true, force: true })
  await rm(fixture.home, { recursive: true, force: true })
  ok('produced file referenced by another session is kept and reported')
}

process.stdout.write('delete scope: a directory another session references is refused\n')
{
  const work = await mkdtemp(path.join(tmpdir(), 'dsh-delete-work-'))
  const inside = path.join(work, 'a.txt')
  await writeFile(inside, 'x')

  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  const OTHER = 'session-pppppppp-pppp-4ppp-8ppp-pppppppppppp'
  state.persistence[SESSION_ID] = { cwd: work }
  state.persistence[OTHER] = {}
  const otherDir = path.join(fixture.sessionsRoot, '--D-other--', OTHER)
  await mkdir(otherDir, { recursive: true })
  await writeFile(path.join(otherDir, 'session.v4.jsonl'), JSON.stringify({ type: 'tool/call', data: { name: 'read', arguments: JSON.stringify({ file_path: inside }) } }))

  await assert.rejects(
    () =>
      plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID, { scope: { workingDirectory: true } }),
    (error) => error.code === 'workdir-refused',
  )
  assert.equal(await exists(work), true, 'the referenced directory survives')
  assert.equal(await exists(fixture.logDir), true, 'and the session log is untouched too')
  await rm(work, { recursive: true, force: true })
  await rm(fixture.home, { recursive: true, force: true })
  ok('workdir-refused when another session referenced a file inside it')
}

process.stdout.write('delete scope: a shared workdir still lists produced files\n')
{
  const work = await mkdtemp(path.join(tmpdir(), 'dsh-delete-work-'))
  const own = path.join(work, 'own.txt')
  const shared = path.join(work, 'shared.txt')
  await writeFile(own, 'own')
  await writeFile(shared, 'shared')

  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  state.persistence[SESSION_ID] = { cwd: work }
  state.persistence[OTHER_ID] = { cwd: work }
  state.eventsById[SESSION_ID] = [
    { seq: 0, type: 'tool/call', data: { name: 'write', arguments: JSON.stringify({ file_path: own }) } },
    { seq: 1, type: 'tool/call', data: { name: 'write', arguments: JSON.stringify({ file_path: shared }) } },
  ]
  // The other session also touched `shared`, so only `own` is exclusive.
  const otherDir = path.join(fixture.sessionsRoot, '--D-other--', OTHER_ID)
  await mkdir(otherDir, { recursive: true })
  await writeFile(path.join(otherDir, 'session.v4.jsonl'), JSON.stringify({ type: 'tool/call', data: { name: 'read', arguments: JSON.stringify({ file_path: shared }) } }))

  const report = await plugin.buildScopeReport(ctx, fakeState(fixture), SESSION_ID)
  assert.equal(report.workdir.blocked.code, 'shared', 'the directory itself is refused')
  assert.equal(report.producedFiles.state, 'listed', 'produced files stay available for a shared directory')
  assert.deepEqual(report.producedFiles.files.map((file) => path.basename(file.path)), ['own.txt', 'shared.txt'])
  assert.deepEqual(
    report.workdir.produced,
    { total: 2, shared: 1, exclusive: 1, unreadable: 0 },
    'the dialog can say how much of the directory belongs to this session',
  )
  await rm(work, { recursive: true, force: true })
  await rm(fixture.home, { recursive: true, force: true })
  ok('shared workdir: directory refused, produced files listed, exclusive/shared counted')
}

process.stdout.write('delete scope: per-file selection and deliverable/process grouping\n')
{
  const work = await mkdtemp(path.join(tmpdir(), 'dsh-delete-work-'))
  const deliverable = path.join(work, 'report.xlsx')
  const tooling = path.join(work, 'make.py')
  const forged = path.join(work, '..', 'outside.txt')
  await writeFile(deliverable, 'd')
  await writeFile(tooling, 't')

  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  state.persistence[SESSION_ID] = { cwd: work }
  state.eventsById[SESSION_ID] = [
    { seq: 0, type: 'tool/call', data: { name: 'present', arguments: JSON.stringify({ file_path: deliverable }) } },
    { seq: 1, type: 'tool/call', data: { name: 'write', arguments: JSON.stringify({ file_path: tooling }) } },
  ]

  const report = await plugin.buildScopeReport(ctx, fakeState(fixture), SESSION_ID)
  const byName = Object.fromEntries(report.producedFiles.files.map((file) => [path.basename(file.path), file.group]))
  assert.equal(byName['report.xlsx'], 'deliverable', 'a presented file is a deliverable')
  assert.equal(byName['make.py'], 'process', 'a written script is a working file')

  const result = await plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID, {
    scope: { producedFiles: true, producedPaths: [deliverable, forged] },
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.removed.producedFiles.map((entry) => path.basename(entry)), ['report.xlsx'])
  assert.equal(await exists(deliverable), false, 'the selected deliverable is gone')
  assert.equal(await exists(tooling), true, 'the unselected script stays')
  await rm(work, { recursive: true, force: true })
  await rm(fixture.home, { recursive: true, force: true })
  ok('per-file selection: only selected paths deleted, a forged path is ignored')
}

process.stdout.write('delete scope: group selection (process only)\n')
{
  const work = await mkdtemp(path.join(tmpdir(), 'dsh-delete-work-'))
  const deliverable = path.join(work, 'out.xlsx')
  const tooling = path.join(work, 'gen.py')
  await writeFile(deliverable, 'd')
  await writeFile(tooling, 'p')

  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  state.persistence[SESSION_ID] = { cwd: work }
  state.eventsById[SESSION_ID] = [
    { seq: 0, type: 'tool/call', data: { name: 'present', arguments: JSON.stringify({ file_path: deliverable }) } },
    { seq: 1, type: 'tool/call', data: { name: 'write', arguments: JSON.stringify({ file_path: tooling }) } },
  ]

  const result = await plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID, {
    scope: { producedFiles: true, producedGroups: { deliverable: false, process: true } },
  })
  assert.equal(result.ok, true)
  assert.deepEqual(result.removed.producedFiles.map((entry) => path.basename(entry)), ['gen.py'])
  assert.equal(await exists(deliverable), true, 'a group that was not selected stays')
  assert.equal(await exists(tooling), false, 'the selected group is deleted')
  await rm(work, { recursive: true, force: true })
  await rm(fixture.home, { recursive: true, force: true })
  ok('group selection deletes only the checked group')
}

process.stdout.write('delete scope: a wrong service locator still finds the object on disk\n')
{
  const HEX = 'd4'.repeat(32)
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  const objectPath = path.join(fixture.home, 'attachments', 'v1', 'objects', HEX.slice(0, 2), HEX)
  await mkdir(path.dirname(objectPath), { recursive: true })
  await writeFile(objectPath, 'x'.repeat(16))
  state.persistence[SESSION_ID] = {}
  state.eventsById[SESSION_ID] = [
    {
      seq: 0,
      type: 'assistant/message',
      data: { message: { content: [{ type: 'image', attachment: { attachmentId: `sha256:${HEX}`, name: 'shot.png', bytes: 16 } }] } },
    },
  ]
  const realGet = ctx.get
  ctx.get = (name) =>
    name === 'attachments'
      ? {
          // Both locators answer with paths that do not exist for this ref kind.
          fileHostPath: () => path.join(fixture.home, 'nowhere', 'wrong.bin'),
          imageHostPath: () => path.join(fixture.home, 'nowhere2', 'wrong2.bin'),
        }
      : realGet(name)

  const result = await plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID, { scope: { extras: true } })
  assert.deepEqual(result.removed.extras.attachments.deleted, [`sha256:${HEX}`], 'the on-disk layout is the fallback')
  assert.equal(await exists(objectPath), false, 'the object is really gone')
  await rm(fixture.home, { recursive: true, force: true })
  ok('a bogus service locator falls back to the object layout instead of silently skipping')
}

process.stdout.write('delete scope: an object that is not on disk is reported as missing\n')
{
  const HEX = 'e5'.repeat(32)
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  state.persistence[SESSION_ID] = {}
  state.eventsById[SESSION_ID] = [
    {
      seq: 0,
      type: 'assistant/message',
      data: { message: { content: [{ type: 'file', attachment: { attachmentId: `sha256:${HEX}`, name: 'gone.bin', bytes: 1 } }] } },
    },
  ]
  const result = await plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID, { scope: { extras: true } })
  assert.deepEqual(result.removed.extras.attachments.deleted, [])
  assert.deepEqual(result.removed.extras.attachments.missing, [`sha256:${HEX}`])
  assert.ok(result.warnings.some((warning) => warning.includes('not found on disk')), 'the missing object is reported')
  await rm(fixture.home, { recursive: true, force: true })
  ok('a missing object is reported in missing + warnings, not silently ignored')
}

process.stdout.write('0.3.0: the activity waterfall marks a session as live (Agent.status is gone)\n')
{
  const fixture = await makeHome()
  const { ctx } = makeHost(fixture)
  ctx.waterfall = async (name) => (name === 'workspace/session-activity' ? [{ kind: 'turn' }] : [])
  await assert.rejects(
    () => plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID, { stopActivity: false }),
    (error) => error.code === 'session-running',
  )
  assert.equal(await exists(fixture.logDir), true, 'a running turn must not be deleted')
  await rm(fixture.home, { recursive: true, force: true })
  ok('activity waterfall => session-running without stopActivity')
}

process.stdout.write('orphan projcache: offered by /scope, removed only when the dialog scope ticks scope.orphans\n')
{
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  const cacheDir = path.join(fixture.home, 'storages', 'session_projcache', 'sessions')
  const ghostId = 'session-ghost000-0000-4000-8000-000000000000'
  await writeFile(
    path.join(cacheDir, `${ghostId}.json`),
    JSON.stringify({
      version: 7,
      record: { identity: { cwd: 'D:\\gone' }, rows: { title: { ver: 1, seq: 1, val: '已删会话' } } },
    }),
  )
  // a record that is also referenced by the archive list must NOT be treated as orphan
  const archivedGhostId = 'session-ghost111-0000-4000-8000-000000000000'
  await writeFile(path.join(cacheDir, `${archivedGhostId}.json`), JSON.stringify({ version: 7, record: { rows: {} } }))
  state.globalValue.archivedSessionIds = [...state.globalValue.archivedSessionIds, archivedGhostId]

  const hostState = fakeState(fixture)
  const scan = await plugin.scanOrphanProjcache(ctx, hostState)
  assert.equal(scan.available, true)
  assert.equal(scan.count, 1)
  assert.equal(scan.items[0].id, ghostId)
  assert.equal(scan.items[0].title, '已删会话')
  assert.equal(scan.items[0].cwd, 'D:\\gone')

  const offered = await plugin.buildScopeReport(ctx, hostState, SESSION_ID)
  assert.equal(offered.orphans.available, true)
  assert.equal(offered.orphans.count, 1, '/scope offers the orphan row')
  assert.equal(offered.orphans.items[0].id, ghostId)
  assert.ok(offered.orphans.bytes > 0, 'its size is offered for the label')
  assert.equal(state.cacheDeletes.length, 0, 'reading never deletes anything')

  const result = await plugin.deleteConversation(ctx, hostState, SESSION_ID, { scope: { orphans: true } })
  assert.equal(result.ok, true)
  assert.equal(result.removed.orphans.count, 1)
  assert.equal(result.removed.orphans.removed[0].id, ghostId)
  assert.ok(state.cacheDeletes.includes(ghostId), 'the orphan goes through the domain table delete')
  assert.equal(await exists(path.join(cacheDir, `${ghostId}.json`)), false)
  assert.equal(await exists(path.join(cacheDir, `${archivedGhostId}.json`)), true, 'a referenced record is kept')

  // without the checkbox nothing global is touched
  const fixture2 = await makeHome()
  const second = makeHost(fixture2)
  const cacheDir2 = path.join(fixture2.home, 'storages', 'session_projcache', 'sessions')
  await writeFile(path.join(cacheDir2, `${ghostId}.json`), JSON.stringify({ version: 7, record: { rows: {} } }))
  const plain = await plugin.deleteConversation(second.ctx, fakeState(fixture2), SESSION_ID, { scope: {} })
  assert.equal(plain.removed.orphans, undefined, 'no orphan cleanup unless the checkbox was ticked')
  assert.equal(second.state.cacheDeletes.includes(ghostId), false)
  assert.equal(await exists(path.join(cacheDir2, `${ghostId}.json`)), true)

  // fail-safe: without a way to enumerate real sessions nothing may be deleted
  const blind = makeHost({ ...fixture2, names: ['storageDomain'] })
  const blindState = fakeState(fixture2)
  blindState.sessionsRoots = [path.join(fixture2.home, 'no-such-root')]
  const blindScan = await plugin.scanOrphanProjcache(blind.ctx, blindState)
  assert.equal(blindScan.available, false, 'no session enumeration -> unavailable')
  const blindClean = await plugin.cleanOrphanProjcache(blind.ctx, blindState)
  assert.equal(blindClean.ok, false)
  assert.equal(blindClean.removed.length, 0)

  await rm(fixture.home, { recursive: true, force: true })
  await rm(fixture2.home, { recursive: true, force: true })
  ok('orphan projcache offered by /scope, cleaned only via scope.orphans; referenced records / unticked cases untouched; fails closed')
}

process.stdout.write('1.0.0: the shipped deleteSession path is preferred; the whole deletion set and its leftovers go with it\n')
{
  const CHILD_ID = 'session-c11d0000-0000-4000-8000-000000000001'
  const SIDE_ID = 'session-51de0000-0000-4000-8000-000000000002'
  const CHILD_HEX = 'd4'.repeat(32)
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  for (const id of [CHILD_ID, SIDE_ID]) {
    const dir = path.join(fixture.sessionsRoot, '--D-work--', id)
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'session.v4.jsonl.zstd'), 'fake-log')
    await writeFile(
      path.join(fixture.home, 'storages', 'session_projcache', 'sessions', `${id}.json`),
      '{"identity":{}}',
    )
  }
  const childObject = path.join(fixture.home, 'attachments', 'v1', 'objects', CHILD_HEX.slice(0, 2), CHILD_HEX)
  await mkdir(path.dirname(childObject), { recursive: true })
  await writeFile(childObject, 'x'.repeat(5))

  state.persistence[SESSION_ID] = {}
  state.persistence[CHILD_ID] = { parentSession: SESSION_ID, origin: 'subagent' }
  state.persistence[SIDE_ID] = { parentSession: SESSION_ID, origin: 'side' }
  state.eventsById[CHILD_ID] = [
    {
      seq: 0,
      type: 'assistant/message',
      data: { message: { content: [{ type: 'image', attachment: { attachmentId: `sha256:${CHILD_HEX}`, name: 'child.png', bytes: 5 } }] } },
    },
  ]
  state.schedules.set('task-child', { id: 'task-child', prompt: 'ping', target: { sessionId: CHILD_ID } })

  const registry = ctx.get('workspaceRegistry')
  let officialCalls = 0
  registry.deleteSession = async (id) => {
    officialCalls += 1
    assert.equal(id, SESSION_ID)
    for (const each of [id, CHILD_ID, SIDE_ID]) {
      delete state.persistence[each]
      await rm(path.join(fixture.sessionsRoot, '--D-work--', each), { recursive: true, force: true })
    }
    return [id, CHILD_ID, SIDE_ID]
  }

  const report = await plugin.buildScopeReport(ctx, fakeState(fixture), SESSION_ID)
  assert.equal(report.extras.attachments.count, 1, 'scope covers the attachment of a descendant')
  assert.equal(report.extras.schedules.count, 1, 'scope covers a schedule of a descendant')

  const hostState = fakeState(fixture)
  const result = await plugin.deleteConversation(ctx, hostState, SESSION_ID, { scope: { extras: true } })
  assert.equal(result.ok, true)
  assert.equal(officialCalls, 1, 'the shipped deleteSession is called once')
  assert.equal(result.removed.via, 'workspaceRegistry.deleteSession')
  assert.deepEqual(result.removed.deletedSessionIds, [SESSION_ID, CHILD_ID, SIDE_ID])
  assert.deepEqual(result.removed.extras.subagents, [CHILD_ID, SIDE_ID], 'the descendants are reported, not re-recursed')
  assert.ok(state.cacheDeletes.includes(CHILD_ID) && state.cacheDeletes.includes(SIDE_ID), 'projection cache rows of every member are removed')
  assert.ok(result.removed.extras.schedules.includes('task-child'))
  assert.equal(state.schedules.has('task-child'), false)
  assert.ok(result.removed.extras.attachments.deleted.includes(`sha256:${CHILD_HEX}`), 'the descendant attachment object is removed')
  assert.equal(await exists(childObject), false)
  assert.deepEqual(
    state.events.map(([name, id]) => [name, id]),
    [
      ['api-session/removed', SESSION_ID],
      ['api-session/removed', CHILD_ID],
      ['api-session/removed', SIDE_ID],
    ],
    'every member is announced as removed',
  )
  assert.equal(state.archiveCalls.length, 1, 'the archive preamble still runs once before the shipped deletion')

  await rm(fixture.home, { recursive: true, force: true })
  ok('deleteSession preferred: descendants + their attachments/schedules + projcache rows gone, all ids announced')
}

process.stdout.write('1.0.0: deleteSession refusals become coded errors; capabilities().delete=false falls back to the legacy flow\n')
{
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  state.persistence[SESSION_ID] = {}
  const registry = ctx.get('workspaceRegistry')
  registry.deleteSession = async () => {
    const error = new Error('no such session')
    error.name = 'WorkspaceUnknownSessionError'
    throw error
  }
  await assert.rejects(
    () => plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID),
    (error) => error.code === 'unknown-session',
  )
  assert.equal(await exists(fixture.logDir), true, 'a refused official call deletes nothing')

  const fixture2 = await makeHome()
  const second = makeHost(fixture2)
  let called = 0
  second.ctx.get('workspaceRegistry').deleteSession = async () => {
    called += 1
    return [SESSION_ID]
  }
  second.ctx.get('sessionPersistence').capabilities = () => ({ delete: false })
  const legacy = await plugin.deleteConversation(second.ctx, fakeState(fixture2), SESSION_ID)
  assert.equal(legacy.ok, true)
  assert.equal(called, 0, 'capabilities().delete=false keeps the legacy flow')
  assert.equal(legacy.removed.via, null)
  assert.equal(await exists(fixture2.logDir), false)

  await rm(fixture.home, { recursive: true, force: true })
  await rm(fixture2.home, { recursive: true, force: true })
  ok('deleteSession error mapped to coded error; delete-capable=false falls back to legacy')
}

process.stdout.write('1.0.2: session-owned is returned to the dialog — only allowLegacy:true runs the legacy fallback\n')
{
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  state.persistence[SESSION_ID] = {}
  const registry = ctx.get('workspaceRegistry')
  registry.deleteSession = async () => {
    const error = new Error('session "x" is already owned by an active write handle')
    error.name = 'SessionAlreadyOwnedError'
    throw error
  }
  await assert.rejects(
    () => plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID),
    (error) => error.code === 'session-owned',
  )
  assert.equal(await exists(fixture.logDir), true, 'no silent fallback: nothing is deleted without the user choice')
  assert.deepEqual(state.cacheDeletes, [])

  const result = await plugin.deleteConversation(ctx, fakeState(fixture), SESSION_ID, { allowLegacy: true })
  assert.equal(result.ok, true)
  assert.equal(result.removed.fallbackFromOfficial, true)
  assert.equal(result.removed.via, null)
  assert.ok(result.warnings.some((warning) => warning.includes('fell back to the legacy deletion path')))
  assert.equal(await exists(fixture.logDir), false, 'the legacy flow still deletes the log directory')
  assert.deepEqual(state.cacheDeletes, [SESSION_ID], 'and the projection cache record')
  await rm(fixture.home, { recursive: true, force: true })
  ok('session-owned → error (nothing deleted) by default; allowLegacy:true → legacy fallback deletes')
}

process.stdout.write('1.0.3: empty sessions — cold root sessions with no message are found and cleaned (descendants excluded)\n')
{
  const EMPTY_ID = 'session-eeee0000-0000-4000-8000-000000000001'
  const CHILD_ID = 'session-cccc0000-0000-4000-8000-000000000002'
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  state.eventsById[SESSION_ID] = [{ seq: 0, type: 'user/message', data: {} }]
  state.persistence[SESSION_ID] = {}
  state.persistence[EMPTY_ID] = {}
  state.eventsById[EMPTY_ID] = []
  state.persistence[CHILD_ID] = { parentSession: SESSION_ID, origin: 'subagent' }
  state.eventsById[CHILD_ID] = []
  const emptyDir = path.join(fixture.sessionsRoot, '--D-work--', EMPTY_ID)
  await mkdir(emptyDir, { recursive: true })
  await writeFile(path.join(emptyDir, 'session.v4.jsonl.zstd'), 'x')

  const report = await plugin.findEmptySessions(ctx, fakeState(fixture))
  assert.equal(report.available, true)
  assert.equal(report.count, 1, 'only the cold root with no message counts')
  assert.equal(report.items[0].id, EMPTY_ID)

  const cleaned = await plugin.cleanEmptySessions(ctx, fakeState(fixture))
  assert.equal(cleaned.ok, true)
  assert.equal(cleaned.count, 1)
  assert.deepEqual(cleaned.removed, [EMPTY_ID])
  assert.equal(await exists(emptyDir), false, 'the empty session log is gone')
  assert.equal(await exists(fixture.logDir), true, 'the session that has a message is untouched')
  await rm(fixture.home, { recursive: true, force: true })
  ok('findEmptySessions → only message-less cold roots; cleanEmptySessions deletes just those')
}

process.stdout.write('1.0.4: a just-created (live) empty session is listed with live:true and cleaned via the legacy fallback\n')
{
  const EMPTY_ID = 'session-1111eeee-0000-4000-8000-000000000003'
  const fixture = await makeHome()
  const { ctx, state } = makeHost(fixture)
  state.eventsById[SESSION_ID] = [{ seq: 0, type: 'user/message', data: {} }]
  state.persistence[SESSION_ID] = {}
  state.persistence[EMPTY_ID] = {}
  state.eventsById[EMPTY_ID] = []
  const emptyDir = path.join(fixture.sessionsRoot, '--D-work--', EMPTY_ID)
  await mkdir(emptyDir, { recursive: true })
  await writeFile(path.join(emptyDir, 'session.v4.jsonl.zstd'), 'x')

  const baseGet = ctx.get
  ctx.get = (name) =>
    name === 'sessions'
      ? { get: (id) => (id === EMPTY_ID ? { id: EMPTY_ID } : baseGet('sessions').get(id)) }
      : baseGet(name)
  const registry = ctx.get('workspaceRegistry')
  const baseArchive = registry.archiveSession
  registry.archiveSession = async (id, options) => {
    if (id === EMPTY_ID) return
    return baseArchive(id, options)
  }
  registry.deleteSession = async () => {
    const error = new Error('session is already owned by an active write handle')
    error.name = 'SessionAlreadyOwnedError'
    throw error
  }

  const report = await plugin.findEmptySessions(ctx, fakeState(fixture))
  assert.equal(report.count, 1, 'a live empty session is listed now (no restart needed)')
  assert.equal(report.items[0].id, EMPTY_ID)
  assert.equal(report.items[0].live, true, 'marked live')

  const cleaned = await plugin.cleanEmptySessions(ctx, fakeState(fixture))
  assert.equal(cleaned.ok, true)
  assert.equal(cleaned.live, 1)
  assert.deepEqual(cleaned.removed, [EMPTY_ID], 'the live empty session is removed via the allowLegacy fallback')
  assert.equal(await exists(emptyDir), false)

  await rm(fixture.home, { recursive: true, force: true })
  ok('live empty session listed without restart; cleanup falls back to the legacy flow for it')
}

process.stdout.write('doctor report\n')
{
  const fixture = await makeHome()
  const complete = makeHost(fixture)
  const report = await plugin.buildDoctorReport(complete.ctx, fakeState(fixture))
  assert.equal(report.ok, true, `expected a healthy report, got ${JSON.stringify(report.requiredFailures)}`)
  assert.deepEqual(report.requiredFailures, [])
  assert.ok(report.checks.length > 8, 'the report must cover every seam')

  // The browser half posts what it wired; doctor must surface it without letting an
  // absent report fail the required set.
  const clientChecks = report.checks.filter((entry) => entry.id.startsWith('client:'))
  assert.equal(clientChecks.length, 2, 'doctor reports both client-side checks')
  assert.ok(clientChecks.every((entry) => entry.level === 'optional'), 'a missing browser report is not a failure')
  assert.equal(report.clientStatus, null)

  const withClient = fakeState(fixture)
  withClient.clientStatus = {
    at: Date.now(),
    version: 'test',
    contextMenus: true,
    dataAction: true,
    icon: true,
    dialog: true,
    primitives: { menuItem: true, modal: true, button: true, trash: true },
    note: '',
  }
  const reported = await plugin.buildDoctorReport(complete.ctx, withClient)
  const dataAction = reported.checks.find((entry) => entry.id === 'client:data-action')
  const dialog = reported.checks.find((entry) => entry.id === 'client:confirm-dialog')
  assert.equal(dataAction.ok, true, 'a browser report turns the client check green')
  assert.equal(dialog.ok, true)
  assert.equal(reported.ok, true)

  const broken = makeHost({ ...fixture, names: ['sessions'] })
  const brokenReport = await plugin.buildDoctorReport(broken.ctx, fakeState(fixture))
  assert.equal(brokenReport.ok, false)
  assert.ok(brokenReport.requiredFailures.includes('workspaceRegistry.archiveSession'))
  assert.ok(brokenReport.requiredFailures.includes('webServer.register'))

  await rm(fixture.home, { recursive: true, force: true })
  ok('healthy report passes; a missing seam is named; the browser report is optional but surfaced')
}

process.stdout.write('shipped SKILL.md is present and parseable as frontmatter + body\n')
{
  const skillPath = path.join(import.meta.dirname, '..', 'skill', 'dsh-plugin-delete-conversation', 'SKILL.md')
  const markdown = await readFile(skillPath, 'utf8')
  assert.match(markdown, /^---\nname: dsh-plugin-delete-conversation\n/)
  assert.ok(markdown.length > 2000, 'the runbook must actually describe the seams')
  ok('skill file present')
}

process.stdout.write('the runtime skill registration carries the fields DSH validates\n')
{
  // DSH 0.2.1 validates `source` at load time: a registration without it stays in the
  // catalog but every load fails with `source must be a string`. This asserts the shape
  // the Host half actually registers, including that the routing text comes from the
  // SKILL.md frontmatter instead of a second hand-written copy.
  const skillPath = path.join(import.meta.dirname, '..', 'skill', 'dsh-plugin-delete-conversation', 'SKILL.md')
  const markdown = await readFile(skillPath, 'utf8')
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(markdown)[1]
  const frontmatterDescription = /^description:[ ]*(.+)$/m.exec(frontmatter)[1].trim()

  let registered
  const ctx = {
    config: {},
    logger: { info() {}, warn() {} },
    effect: (callback) => callback(),
    get: (name) =>
      name === 'skills'
        ? {
            register: (skill) => {
              registered = skill
              return () => {}
            },
          }
        : undefined,
  }
  plugin.registerAdaptationSkill(ctx)

  assert.ok(registered !== undefined, 'the skill must be registered when ctx.get("skills") answers')
  assert.equal(registered.name, 'dsh-plugin-delete-conversation')
  assert.equal(typeof registered.source, 'string', 'source is required by SkillSummary and validated at load time')
  assert.equal(registered.source, 'runtime')
  assert.equal(registered.description, frontmatterDescription, 'routing text must come from the frontmatter')
  assert.equal(registered.content.trimStart().startsWith('---'), false, 'the body must not repeat the frontmatter')
  assert.match(registered.content.trimStart(), /^# 重新适配/, 'the body is the runbook itself')
  ok('name + source + frontmatter description + body-only content')
}

process.stdout.write(`\n${checks} checks passed\n`)
