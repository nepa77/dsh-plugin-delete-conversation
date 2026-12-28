/**
 * dsh-plugin-delete-conversation —Host half.
 *
 * WHY THIS EXISTS
 *   DSH can archive, unarchive, pin, rename and fork a Session, but nothing in
 *   the shipped composition can REMOVE one: the persistence seam
 *   (`ctx.sessionPersistence`) is append-only by design and its README states
 *   that no code path deletes session files. This plugin adds that missing
 *   capability and exposes it to the sidebar through its Client half.
 *
 * WHAT IT DELETES (all of it, or nothing)
 *   1. the running work owned by the Session —through the shipped stop path, so
 *      the durable archive gate is written before any stop is requested;
 *   2. the Session's durable log directory
 *      `<dshHome>/sessions/<projectKey(cwd)>/<sessionId>/session.v*.jsonl[.zstd]`;
 *   3. its `session_projcache` projection record
 *      (`<dshHome>/storages/session_projcache/sessions/<id>.json`);
 *   4. its membership in every Workspace record (`sessionIds`);
 *   5. its entry in the workspace domain global (`archivedSessionIds`,
 *      `pinnedSessionIds`).
 *
 *   Attachment objects are deliberately NOT touched: they are content-addressed
 *   and shared by forks, and DSH never collects them.
 *
 * WHY IT LOOKS LIKE THIS (read before adapting to a new DSH version)
 *   - No `import`/`require` of any `@deepseek-ai/dsh-*` or `@deepseek-ai/cordis`
 *     package. Every Host capability is read through `ctx.get(name)` and
 *     feature-detected, so a DSH upgrade that renames or removes one degrades
 *     this plugin instead of breaking the whole profile boot. That is also why
 *     the package declares no `@deepseek-ai/dsh-*` peer dependency: the profile
 *     loader's peer gate stays out of the way, and `doctor()` is the real check.
 *   - Shipped APIs are preferred over direct storage edits, in this order:
 *     `workspaceRegistry.archiveSession/unarchiveSession/unpinSession` and
 *     `Workspace.detachSession` when present; the live storage domain is only a
 *     fallback, so durability, validation and `domain/changed` stay DSH-owned.
 *   - The only bridge to the browser half is an ordinary HTTP route on
 *     `ctx.webServer` plus `fetch()` in the client bundle, because DSH's own
 *     Remote (@Remote / ctx.remote) requires generated Typert artifacts and this
 *     plugin deliberately ships no build step.
 *
 * Every DSH seam used here is recorded in `../compat/expected-surface.json`;
 * `GET <prefix>/doctor` reports the live verdict, and the adaptation runbook is
 * `../skill/dsh-plugin-delete-conversation/SKILL.md`.
 */

'use strict'

const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')

const PACKAGE_NAME = 'dsh-plugin-delete-conversation'
const ROUTE_PREFIX = '/dsh-plugin-delete-conversation'
const VERSION = '1.0.6'
const ADAPTED_FOR = 'DSH 0.4.0-rc.1 (desktop profile)'
/**
 * A custom header cannot be set by a cross-origin page without a CORS preflight,
 * and this route never approves one, so drive-by web pages cannot reach it.
 */
const REQUIRED_HEADER = 'x-dsh-plugin-delete-conversation'

const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/* ------------------------------------------------------------------ *
 * helpers
 * ------------------------------------------------------------------ */

function safeGet(getter, fallback) {
  try {
    const value = getter()
    return value === undefined || value === null ? fallback : value
  } catch {
    return fallback
  }
}

/** The DSH home that owns `sessions/`, `storages/` and `profiles/`. */
function resolveDshHome(ctx) {
  const configured = safeGet(() => ctx.config && ctx.config.dshHome, undefined)
  if (typeof configured === 'string' && configured.length > 0) return configured
  for (const key of ['DSH_HOME', 'DSH_DATA_DIR', 'DSH_DIR']) {
    const value = process.env[key]
    if (typeof value === 'string' && value.length > 0) return value
  }
  return path.join(os.homedir(), '.dsh')
}

/**
 * Every plausible session-log root. `session-persistence-jsonl` takes its root
 * from a required Config field (written as a `!!js` expression in the shipped
 * patch) and exposes no env var, so the plugin resolves candidates and finds the
 * session by id instead of assuming one.
 */
async function resolveSessionsRoots(ctx, dshHome) {
  const candidates = []
  const explicit = safeGet(() => ctx.config && ctx.config.sessionsRoot, undefined)
  if (typeof explicit === 'string' && explicit.length > 0) candidates.push(explicit)
  for (const key of ['DSH_SESSIONS_DIR', 'DSH_SESSION_ROOT']) {
    const value = process.env[key]
    if (typeof value === 'string' && value.length > 0) candidates.push(value)
  }
  candidates.push(path.join(dshHome, 'sessions'))
  // Any sibling directory literally named `sessions` (or declared in a config we
  // cannot read) is worth probing: it is cheap and keeps this working when the
  // shipped root is moved.
  try {
    for (const entry of await fs.readdir(dshHome, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name === 'sessions') candidates.push(path.join(dshHome, entry.name))
    }
  } catch {
    /* dshHome may not exist yet */
  }
  const unique = []
  for (const candidate of candidates) {
    const normalized = path.resolve(candidate)
    if (!unique.includes(normalized)) unique.push(normalized)
  }
  return unique
}

function isWorkspaceRecord(value) {
  return value !== null && typeof value === 'object' && Array.isArray(value.sessionIds)
}

function without(value, sessionId) {
  if (!Array.isArray(value)) return { next: value, changed: false }
  if (!value.includes(sessionId)) return { next: value, changed: false }
  return { next: value.filter((entry) => entry !== sessionId), changed: true }
}

/** Membership comparison for the report: the shipped unarchive/unpin calls resolve on a no-op. */
function sameIds(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after)) return before === after
  if (before.length !== after.length) return false
  return before.every((entry, index) => entry === after[index])
}

function isRunning(agents, sessionId) {
  const agent = safeGet(() => agents.get(sessionId), undefined)
  if (agent === undefined) return false
  const status = safeGet(() => agent.status, undefined)
  return status === 'running'
}

/**
 * 0.3.0 removed `Agent.status`: "what still runs for this Session" is now the
 * `workspace/session-activity` waterfall (turn, jobs, subagents, schedules) — the
 * registry itself asks it before archiving without stopActivity. Returns
 * undefined when the waterfall is unavailable (older builds), so the caller can
 * fall back to the old status field.
 */
async function sessionActivity(ctx, sessionId) {
  if (typeof ctx?.waterfall !== 'function') return undefined
  try {
    const activity = await ctx.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([]))
    return Array.isArray(activity) ? activity.length > 0 : undefined
  } catch {
    return undefined
  }
}

/** Run `whenReady(service)` as soon as `name` is resolvable, then stop caring. */
function whenService(ctx, name, whenReady) {
  if (ctx.get(name) !== undefined) {
    whenReady(ctx.get(name))
    return
  }
  if (typeof ctx.inject === 'function') {
    try {
      ctx.inject([name], (scoped) => {
        const service = scoped.get(name)
        if (service !== undefined) whenReady(service)
      })
      return
    } catch {
      /* fall through to polling */
    }
  }
  let attempts = 0
  const interval = setInterval(() => {
    attempts += 1
    const service = ctx.get(name)
    if (service !== undefined) {
      clearInterval(interval)
      whenReady(service)
      return
    }
    if (attempts >= 600) {
      clearInterval(interval)
      ctx.logger?.warn?.(`[${PACKAGE_NAME}] gave up waiting for service "${name}"`)
    }
  }, 250)
  if (interval.unref) interval.unref()
  ctx.effect(() => () => clearInterval(interval))
}

/* ------------------------------------------------------------------ *
 * Delete scope: working directory + files the Session produced
 *
 * A Session records its cwd in the persisted header, and its log records every
 * tool call plus the file/image blocks it attached. Neither is a curated
 * "artifacts" index: the working directory is commonly shared by several
 * Sessions, and a file can be created by a script whose path only appears inside
 * a shell command. So this section stays conservative: it offers the directory
 * only when nothing else uses it, and lists produced files only when the log
 * names them AND they resolve inside the cwd.
 * ------------------------------------------------------------------ */

/** Tool names whose calls create or modify files. */
const FILE_WRITING_TOOL = /(write|edit|patch|create|save|present|export|convert|recalc|render|download)/i
/** Argument keys that carry a file path in a tool call. */
const PATH_ARGUMENT_KEYS = [
  'file_path',
  'filePath',
  'path',
  'target',
  'output',
  'output_path',
  'outputPath',
  'dest',
  'destination',
  'filename',
  'fileName',
]

function normalizeForCompare(value) {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** True when `candidate` sits strictly inside `parent`. */
function isInside(parent, candidate) {
  const relative = path.relative(normalizeForCompare(parent), normalizeForCompare(candidate))
  return relative.length > 0 && !relative.startsWith('..') && !path.isAbsolute(relative)
}

function samePath(left, right) {
  return normalizeForCompare(left) === normalizeForCompare(right)
}

function parseJsonSafe(text) {
  if (typeof text !== 'string' || text.length === 0) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/** Collect path-looking argument values from a parsed tool call. */
function collectArgumentPaths(value, collected, depth = 0) {
  if (depth > 4 || value === null || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const entry of value) collectArgumentPaths(entry, collected, depth + 1)
    return
  }
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string' && PATH_ARGUMENT_KEYS.includes(key)) {
      collected.push(entry)
      continue
    }
    if (typeof entry === 'object' && entry !== null) collectArgumentPaths(entry, collected, depth + 1)
  }
}

function absoluteFrom(value, cwd) {
  if (typeof value !== 'string') return undefined
  const cleaned = value.trim().replace(/^["'`]+|["'`]+$/g, '')
  if (cleaned.length === 0 || cleaned.includes('\n') || cleaned.length > 4096) return undefined
  if (!path.isAbsolute(cleaned)) return cwd === undefined ? undefined : path.resolve(cwd, cleaned)
  return path.resolve(cleaned)
}

/**
 * Read a Session's events through the shipped persistence seam. Paged, bounded,
 * and never fatal: an unreadable log degrades the produced-file option instead of
 * blocking the dialog.
 */
async function readSessionEvents(persistence, sessionId, limit = 20000) {
  const open = safeGet(() => persistence?.open, undefined)
  if (typeof open !== 'function') return { events: [], error: 'sessionPersistence.open is unavailable' }
  let handle
  try {
    handle = await open.call(persistence, sessionId, 'read')
  } catch (cause) {
    return { events: [], error: cause instanceof Error ? cause.message : String(cause) }
  }
  const events = []
  let error
  try {
    if (typeof handle?.read !== 'function') {
      error = 'the SessionHandle has no read()'
    } else {
      let offset = 0
      let expectedSeq
      while (events.length < limit) {
        const page = await handle.read(offset, 200)
        const batch = Array.isArray(page?.events) ? page.events : []
        if (batch.length === 0) break
        // The log is contiguous from seq 0; a gap means the paging offset means
        // something else, so stop instead of reporting a partial file list.
        for (const event of batch) {
          if (expectedSeq !== undefined && typeof event?.seq === 'number' && event.seq !== expectedSeq) {
            error = 'non-contiguous events; the produced-file list may be incomplete'
            break
          }
          if (typeof event?.seq === 'number') expectedSeq = event.seq + 1
        }
        if (error !== undefined) break
        events.push(...batch)
        offset += batch.length
        if (batch.length < 200) break
      }
      if (events.length >= limit) error = `stopped after ${limit} events`
    }
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause)
  }
  try {
    if (typeof handle?.close === 'function') await handle.close()
  } catch {
    /* closing a read handle is best-effort */
  }
  return { events, error }
}

/** Best-effort list of files this Session wrote, resolved inside its cwd. */
function extractProducedFiles(events, cwd) {
  const collected = new Map()
  const attachCandidates = []
  for (const event of events) {
    const data = event?.data
    if (data === null || typeof data !== 'object') continue
    if (event.type === 'tool/call') {
      const name = data.name
      if (typeof name !== 'string' || !FILE_WRITING_TOOL.test(name)) continue
      const parsed = parseJsonSafe(data.arguments)
      if (parsed === undefined) continue
      const raw = []
      collectArgumentPaths(parsed, raw)
      for (const value of raw) {
        const absolute = absoluteFrom(value, cwd)
        if (absolute !== undefined) {
          collected.set(normalizeForCompare(absolute), {
            path: absolute,
            source: `tool:${name}`,
            // `present` shows the file to the user; other writers are tooling.
            group: /present/i.test(name) ? 'deliverable' : 'process',
          })
        }
      }
      continue
    }
    const blocks = data.message?.content
    if (!Array.isArray(blocks)) continue
    for (const block of blocks) {
      if (block === null || typeof block !== 'object') continue
      if (block.type !== 'file' && block.type !== 'image') continue
      const name = block.attachment?.name
      if (typeof name !== 'string' || name.length === 0 || cwd === undefined) continue
      const absolute = path.resolve(cwd, name)
      attachCandidates.push({ path: absolute, source: 'attachment', group: 'deliverable' })
    }
  }
  for (const candidate of attachCandidates) {
    const key = normalizeForCompare(candidate.path)
    if (!collected.has(key)) collected.set(key, candidate)
  }
  return [...collected.values()]
}

/** Existing regular files among the candidates, with sizes. */
async function resolveProducedFiles(candidates, cwd, limit = 500) {
  const files = []
  const seen = new Set()
  for (const candidate of candidates) {
    if (files.length >= limit) break
    if (cwd === undefined || !isInside(cwd, candidate.path)) continue
    const key = normalizeForCompare(candidate.path)
    if (seen.has(key)) continue
    seen.add(key)
    const info = await fs.stat(candidate.path).catch(() => undefined)
    if (!info?.isFile()) continue
    files.push({
      path: candidate.path,
      bytes: info.size,
      source: candidate.source,
      group: candidate.group === 'deliverable' ? 'deliverable' : 'process',
    })
  }
  return files.sort((left, right) => left.path.localeCompare(right.path))
}

/* ------------------------------------------------------------------ *
 * "Other" leftovers: attachment objects, subagent Sessions, schedules
 * ------------------------------------------------------------------ */

/**
 * Unique attachment references carried by a Session's own events.
 *
 * The same reference appears in several shapes — `assistant/message` and
 * `tool/result` under `data.message.content`, `user/message` under `data.content`,
 * and `agent/inbox/spliced` under `data.inserted[].content`. A deep walk collects
 * all of them instead of hardcoding three paths that may change again.
 */
function collectAttachmentRefs(events) {
  const refs = new Map()
  const visit = (value, depth) => {
    if (depth > 8 || value === null || typeof value !== 'object') return
    if (Array.isArray(value)) {
      for (const entry of value) visit(entry, depth + 1)
      return
    }
    const id = value.attachmentId
    if (typeof id === 'string' && id.startsWith('sha256:')) {
      if (!refs.has(id)) {
        refs.set(id, {
          attachmentId: id,
          name: typeof value.name === 'string' ? value.name : '',
          bytes: typeof value.bytes === 'number' ? value.bytes : 0,
        })
      }
      return
    }
    for (const entry of Object.values(value)) {
      if (typeof entry === 'object') visit(entry, depth + 1)
    }
  }
  for (const event of events) visit(event?.data, 0)
  return [...refs.values()]
}

/**
 * Every path an attachment ref may live at: the shipped service's own locator
 * (file, then image) plus the on-disk layout, which is what the service returns
 * on this build for images. All candidates are returned because the service can
 * answer with a path that does not exist for the ref's kind; the deletion then
 * takes the first candidate that is a real file instead of silently skipping it.
 */
function attachmentObjectCandidates(ctx, state, ref) {
  const attachments = ctx.get('attachments')
  const candidates = []
  for (const method of ['fileHostPath', 'imageHostPath']) {
    const found = safeGet(() => {
      if (typeof attachments?.[method] === 'function') return attachments[method](ref)
      return undefined
    }, undefined)
    if (typeof found === 'string' && found.length > 0) candidates.push(found)
  }
  const hex =
    typeof ref.attachmentId === 'string' && ref.attachmentId.startsWith('sha256:') ? ref.attachmentId.slice(7) : undefined
  if (hex !== undefined && /^[0-9a-f]{64}$/i.test(hex)) {
    candidates.push(path.join(state.dshHome, 'attachments', 'v1', 'objects', hex.slice(0, 2).toLowerCase(), hex))
  }
  return [...new Set(candidates)]
}

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/**
 * Read a Session log as text, or `null` when it cannot be decoded (unreadable
 * file, too large, zstd unavailable). The append-only log is a sequence of
 * independent zstd frames, so a single-shot decompress returns only the first
 * append; every magic-delimited frame is decompressed here. Used only for the
 * reference scan that protects other Sessions — never for the delete decision.
 */
async function readSessionLogText(dir, maxBytes = 96 * 1024 * 1024) {
  const names = await fs.readdir(dir).catch(() => null)
  if (names === null) return ''
  const log = names.find((name) => name.startsWith('session.v') && name.includes('jsonl'))
  if (log === undefined) return ''
  const file = path.join(dir, log)
  const info = await fs.stat(file).catch(() => null)
  if (info === null) return ''
  if (!info.isFile() || info.size > maxBytes) return null
  const raw = await fs.readFile(file).catch(() => null)
  if (raw === null) return null
  if (!file.endsWith('.zstd')) return raw.toString('utf8')
  const decompress = safeGet(() => require('node:zlib').zstdDecompressSync, undefined)
  if (typeof decompress !== 'function') return null
  const starts = []
  let at = raw.indexOf(ZSTD_MAGIC, 0)
  while (at !== -1) {
    starts.push(at)
    at = raw.indexOf(ZSTD_MAGIC, at + 4)
  }
  const parts = []
  for (let index = 0; index < starts.length; index += 1) {
    const end = index + 1 < starts.length ? starts[index + 1] : raw.length
    try {
      parts.push(decompress(raw.subarray(starts[index], end)))
    } catch {
      // Magic bytes inside a payload, or a truncated tail: skip that slice.
    }
  }
  return Buffer.concat(parts).toString('utf8')
}

/** A Windows path appears JSON-escaped (`D:\\\\x`) inside the JSONL events. */
function needleVariants(needle) {
  const variants = new Set([needle, needle.replace(/\\/g, '\\\\')])
  if (needle.includes('\\')) variants.add(needle.replace(/\\/g, '/'))
  return [...variants]
}

/**
 * Look for `needles` in every other stored Session's log.
 *
 * `unreadable` counts Sessions whose log could not be decoded. Callers must treat
 * that as "might reference everything": keeping a file or an object is always
 * preferable to breaking another Session.
 */
async function scanOtherSessionLogs(ctx, state, excludedSessionIds, needles) {
  const result = { found: new Set(), unreadable: 0, scanned: 0 }
  if (needles.length === 0) return result
  const variants = new Map(needles.map((needle) => [needle, needleVariants(needle)]))
  const persistence = ctx.get('sessionPersistence')
  const snapshots = await Promise.resolve()
    .then(() => (typeof persistence?.list === 'function' ? persistence.list() : []))
    .catch(() => [])
  for (const snapshot of snapshots ?? []) {
    const id = snapshot?.header?.id
    if (typeof id !== 'string' || excludedSessionIds.has(id)) continue
    const dirs = await findSessionDirs(state, id)
    if (dirs.length === 0) continue
    let text = ''
    let unreadable = false
    for (const dir of dirs) {
      const part = await readSessionLogText(dir)
      if (part === null) {
        unreadable = true
        continue
      }
      text += part
    }
    if (unreadable) {
      result.unreadable += 1
      continue
    }
    result.scanned += 1
    for (const needle of needles) {
      if (result.found.has(needle)) continue
      if (variants.get(needle).some((variant) => text.includes(variant))) result.found.add(needle)
    }
  }
  return result
}

/**
 * Absolute paths a Session's own tool calls name. Only structured `tool/call`
 * arguments count — a path merely mentioned in a shell command, a report, or a
 * search result does NOT mean the other Session depends on that file.
 */
function structuredReferences(text, cwd) {
  const found = new Set()
  for (const line of text.split('\n')) {
    if (line.length === 0 || !line.includes('"tool/call"')) continue
    let event
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    const rawArguments = event?.data?.arguments
    if (typeof rawArguments !== 'string') continue
    const parsed = parseJsonSafe(rawArguments)
    if (parsed === undefined) continue
    const values = []
    collectArgumentPaths(parsed, values)
    for (const value of values) {
      const absolute = absoluteFrom(value, cwd)
      if (absolute !== undefined) found.add(normalizeForCompare(absolute))
    }
  }
  return found
}

/** Every structured file reference held by the *other* stored Sessions. */
async function scanOtherSessionStructuredPaths(ctx, state, excludedSessionIds) {
  const paths = new Set()
  let unreadable = 0
  let scanned = 0
  const persistence = ctx.get('sessionPersistence')
  const snapshots = await Promise.resolve()
    .then(() => (typeof persistence?.list === 'function' ? persistence.list() : []))
    .catch(() => [])
  for (const snapshot of snapshots ?? []) {
    const header = snapshot?.header
    const id = header?.id
    if (typeof id !== 'string' || excludedSessionIds.has(id)) continue
    const cwd = typeof header?.cwd === 'string' ? header.cwd : undefined
    const dirs = await findSessionDirs(state, id)
    if (dirs.length === 0) continue
    let text = ''
    let failed = false
    for (const dir of dirs) {
      const part = await readSessionLogText(dir)
      if (part === null) {
        failed = true
        continue
      }
      text += part
    }
    if (failed) {
      unreadable += 1
      continue
    }
    scanned += 1
    for (const path of structuredReferences(text, cwd)) paths.add(path)
  }
  return { paths, unreadable, scanned }
}

/** Kept files among `files` that no other Session references. */
async function filterSharedProducedFiles(ctx, state, excludedSessionIds, files) {
  const scan = await scanOtherSessionStructuredPaths(ctx, state, excludedSessionIds)
  if (scan.unreadable > 0) {
    return { kept: [], skipped: files.map((file) => file.path), unreadable: scan.unreadable }
  }
  const keep = files.filter((file) => !scan.paths.has(normalizeForCompare(file.path)))
  const skipped = files
    .filter((file) => scan.paths.has(normalizeForCompare(file.path)))
    .map((file) => file.path)
  return { kept: keep, skipped, unreadable: 0 }
}

/** How many structured references other Sessions hold inside `dir`. */
async function dirReferencedByOthers(ctx, state, excludedSessionIds, dir) {
  const scan = await scanOtherSessionStructuredPaths(ctx, state, excludedSessionIds)
  if (scan.unreadable > 0) return { references: 0, unreadable: scan.unreadable, scanned: scan.scanned }
  const prefix = normalizeForCompare(dir) + (process.platform === 'win32' ? '\\' : '/')
  let references = 0
  for (const path of scan.paths) {
    if (path.startsWith(prefix)) references += 1
  }
  return { references, unreadable: 0, scanned: scan.scanned }
}

/**
 * Subagent Sessions whose header names this Session as their parent.
 *
 * A fork is NOT a child: forks are seeded Sessions that can carry `parentSession`
 * too, and deleting a fork because its source was deleted would destroy data the
 * user deliberately kept. Only `origin === 'subagent'` (and not seeded) recurses.
 */
async function listChildSessions(ctx, sessionId) {
  const persistence = ctx.get('sessionPersistence')
  const snapshots = await Promise.resolve()
    .then(() => (typeof persistence?.list === 'function' ? persistence.list() : []))
    .catch(() => [])
  const children = []
  for (const snapshot of snapshots ?? []) {
    const header = snapshot?.header
    if (header === null || typeof header !== 'object') continue
    if (header.parentSession !== sessionId || typeof header.id !== 'string') continue
    if (header.origin !== 'subagent' || header.isSeeded === true) continue
    children.push({ id: header.id, cwd: typeof header.cwd === 'string' ? header.cwd : null, origin: header.origin })
  }
  return children
}

/**
 * Whether the shipped permanent-deletion API can be used on this build:
 * `workspaceRegistry.deleteSession` exists (DSH >= 0.4.0) and the persistence
 * backend says it can delete (`capabilities().delete`; SQLite reports false).
 */
function officialDeleteAvailable(ctx) {
  const registry = ctx.get('workspaceRegistry')
  if (typeof registry?.deleteSession !== 'function') return false
  const persistence = ctx.get('sessionPersistence')
  const capabilities = safeGet(
    () => (typeof persistence?.capabilities === 'function' ? persistence.capabilities() : undefined),
    undefined,
  )
  return capabilities === undefined || capabilities?.delete !== false
}

/**
 * 1.0.0: the deletion set of the shipped `workspaceRegistry.deleteSession` — the
 * root plus its subagent and side-conversation descendants. Mirrors
 * @deepseek-ai/dsh-workspace's collectDeletionSet: only children whose origin is
 * 'subagent' or 'side' are followed; forks and rewind children stay out.
 * Read before the deletion so the set's leftovers (attachments, schedules) can
 * be gathered while its logs still exist.
 */
async function collectDeletionSetIds(ctx, sessionId) {
  const headers = []
  const persistence = ctx.get('sessionPersistence')
  if (typeof persistence?.list === 'function') {
    try {
      for (const snapshot of (await persistence.list()) ?? []) {
        if (snapshot?.header !== null && typeof snapshot?.header === 'object') headers.push(snapshot.header)
      }
    } catch {
      /* fall through with what we have */
    }
  }
  try {
    for (const session of ctx.get('sessions')?.list?.() ?? []) {
      if (session?.header !== null && typeof session?.header === 'object') headers.push(session.header)
    }
  } catch {
    /* optional */
  }
  const children = new Map()
  for (const header of headers) {
    if (typeof header?.parentSession !== 'string' || typeof header.id !== 'string') continue
    if (header.origin !== 'subagent' && header.origin !== 'side') continue
    const siblings = children.get(header.parentSession)
    if (siblings === undefined) children.set(header.parentSession, [header.id])
    else if (!siblings.includes(header.id)) siblings.push(header.id)
  }
  const collected = [sessionId]
  const seen = new Set(collected)
  for (let index = 0; index < collected.length; index += 1) {
    for (const child of children.get(collected[index]) ?? []) {
      if (seen.has(child)) continue
      seen.add(child)
      collected.push(child)
    }
  }
  return collected
}

/**
 * Attachment references and schedule keys of a whole deletion set (root first).
 * The shipped deleteSession removes every member's history, so the leftovers of
 * its subagent/side descendants have to be gathered from their logs beforehand.
 * `rootEvents` lets the caller reuse the root log it already read.
 */
async function collectExtrasForIds(ctx, persistence, ids, rootEvents) {
  const refs = new Map()
  const scheduleKeys = new Set()
  for (let index = 0; index < ids.length; index += 1) {
    const id = ids[index]
    const events =
      index === 0 && Array.isArray(rootEvents)
        ? rootEvents
        : (await readSessionEvents(persistence, id).catch(() => ({ events: [] }))).events ?? []
    for (const ref of collectAttachmentRefs(events)) {
      if (!refs.has(ref.attachmentId)) refs.set(ref.attachmentId, ref)
    }
    for (const key of listSchedulesFor(ctx, id)) scheduleKeys.add(key)
  }
  return { attachments: [...refs.values()], scheduleKeys: [...scheduleKeys] }
}

/** The shipped schedule store: domain `schedule` v1, table `tasks`. */
function scheduleTasksTable(ctx) {
  const storageDomain = ctx.get('storageDomain')
  const scheduleDomain = safeGet(() => storageDomain.get('schedule'), undefined)
  return safeGet(() => scheduleDomain?.table?.('tasks'), undefined)
}

/** Task keys whose record mentions this Session id anywhere. */
function listSchedulesFor(ctx, sessionId) {
  const table = scheduleTasksTable(ctx)
  if (typeof table?.entries !== 'function') return []
  const keys = []
  try {
    for (const [key, record] of table.entries()) {
      let text
      try {
        text = JSON.stringify(record)
      } catch {
        continue
      }
      if (typeof text === 'string' && text.includes(sessionId)) keys.push(key)
    }
  } catch {
    return []
  }
  return keys
}

async function removeSchedulesFor(ctx, sessionId) {
  const table = scheduleTasksTable(ctx)
  if (typeof table?.delete !== 'function') return []
  const removed = []
  for (const key of listSchedulesFor(ctx, sessionId)) {
    try {
      await table.delete(key)
      removed.push(String(key))
    } catch {
      /* a task that cannot be removed is reported through the count */
    }
  }
  return removed
}

/** Delete the unshared attachment objects among `refs`; report what was skipped. */
async function removeAttachmentObjects(ctx, state, refs, excludedSessionIds) {
  const ids = refs.map((ref) => ref.attachmentId)
  if (ids.length === 0) return { deleted: [], skipped: [], missing: [], bytes: 0, unreadable: 0 }
  const scan = await scanOtherSessionLogs(ctx, state, excludedSessionIds, ids)
  if (scan.unreadable > 0) {
    // One unreadable log could hold a reference to any of them: keep everything.
    return { deleted: [], skipped: ids, missing: [], bytes: 0, unreadable: scan.unreadable }
  }
  const deleted = []
  const skipped = [...scan.found]
  const missing = []
  let bytes = 0
  for (const ref of refs) {
    if (scan.found.has(ref.attachmentId)) continue
    let removed = false
    // The service's locator can name a path that does not exist for this kind of
    // ref; take the first candidate that is a real file instead of skipping.
    for (const candidate of attachmentObjectCandidates(ctx, state, ref)) {
      const info = await fs.stat(candidate).catch(() => undefined)
      if (!info?.isFile()) continue
      try {
        await fs.rm(candidate, { force: true })
        deleted.push(ref.attachmentId)
        bytes += info.size
        removed = true
      } catch {
        skipped.push(ref.attachmentId)
        removed = true
      }
      break
    }
    if (!removed) missing.push(ref.attachmentId)
  }
  return { deleted, skipped, missing, bytes, unreadable: 0 }
}

/** Refuse paths whose deletion would break DSH or the machine. */
function workdirGuard(state, dir) {
  const root = path.parse(dir).root
  if (samePath(dir, root)) {
    return { code: 'filesystem-root', message: `拒绝删除文件系统根目录 ${root}` }
  }
  const home = path.resolve(os.homedir())
  const dshHome = path.resolve(state.dshHome)
  if (samePath(dir, home) || isInside(dir, home)) {
    return { code: 'home-directory', message: `拒绝删除用户主目录或它的上级（${home}）` }
  }
  if (samePath(dir, dshHome) || isInside(dir, dshHome)) {
    return { code: 'dsh-home', message: `拒绝删除 DSH 数据目录或它的上级（${dshHome}）` }
  }
  if (isInside(dshHome, dir)) {
    return { code: 'inside-dsh-home', message: `拒绝删除 DSH 数据目录里面的内容（${dshHome}）` }
  }
  const install = path.dirname(process.execPath)
  if (samePath(dir, install) || isInside(dir, install)) {
    return { code: 'install-directory', message: `拒绝删除 DSH 安装目录或它的上级（${install}）` }
  }
  return undefined
}

/** Bounded total size of a directory (top-level entries + bytes). */
async function measureDirectory(dir, maxEntries = 5000) {
  let entries = 0
  let bytes = 0
  let truncated = false
  const stack = [dir]
  while (stack.length > 0) {
    const current = stack.pop()
    let children
    try {
      children = await fs.readdir(current, { withFileTypes: true })
    } catch {
      continue
    }
    for (const child of children) {
      entries += 1
      if (entries > maxEntries) {
        truncated = true
        return { entries, bytes, truncated }
      }
      const childPath = path.join(current, child.name)
      if (child.isDirectory()) {
        stack.push(childPath)
      } else if (child.isFile()) {
        const info = await fs.stat(childPath).catch(() => undefined)
        if (info) bytes += info.size
      }
    }
  }
  return { entries, bytes, truncated }
}

/** Sessions whose cwd is this directory or lies inside it. */
async function findSessionsSharingCwd(ctx, sessionId, dir) {
  const persistence = ctx.get('sessionPersistence')
  if (typeof persistence?.list !== 'function') return []
  const snapshots = await Promise.resolve()
    .then(() => persistence.list())
    .catch(() => [])
  const sharing = []
  for (const snapshot of snapshots ?? []) {
    const id = snapshot?.header?.id
    const otherCwd = snapshot?.header?.cwd
    if (typeof id !== 'string' || id === sessionId || typeof otherCwd !== 'string') continue
    if (samePath(otherCwd, dir) || isInside(dir, otherCwd)) {
      sharing.push({ id, cwd: otherCwd })
    }
  }
  return sharing
}

/**
 * How many of this Session's produced files are also referenced by another stored
 * Session. Cached briefly because the scan decompresses every other log (about
 * 1.5 s on a 57-session store) and the dialog can be reopened repeatedly.
 */
async function producedAccounting(ctx, state, sessionId, files, childIds) {
  if (!(state.scopeAccounting instanceof Map)) state.scopeAccounting = new Map()
  const key = files
    .map((file) => file.path)
    .sort()
    .join('|')
  const cached = state.scopeAccounting.get(sessionId)
  if (cached !== undefined && cached.key === key && Date.now() - cached.at < 60000) return cached.value
  const scan = await scanOtherSessionStructuredPaths(ctx, state, new Set([sessionId, ...childIds]))
  const shared =
    scan.unreadable > 0 ? files.length : files.filter((file) => scan.paths.has(normalizeForCompare(file.path))).length
  const value = { total: files.length, shared, exclusive: files.length - shared, unreadable: scan.unreadable }
  state.scopeAccounting.set(sessionId, { at: Date.now(), key, value })
  return value
}

/**
 * Everything the confirmation dialog needs before the user picks a scope:
 * the Session's cwd, whether it is safe and unshared, and the produced files.
 */
async function buildScopeReport(ctx, state, sessionId) {
  const persistence = ctx.get('sessionPersistence')
  const snapshot = await Promise.resolve()
    .then(() => (typeof persistence?.stat === 'function' ? persistence.stat(sessionId) : undefined))
    .catch(() => undefined)
  const settled = snapshot === undefined ? undefined : await Promise.resolve(snapshot).catch(() => undefined)
  const cwdRaw = safeGet(() => settled?.header?.cwd, undefined)
  const cwd = typeof cwdRaw === 'string' && cwdRaw.length > 0 ? path.resolve(cwdRaw) : undefined

  const workdir = {
    path: cwd ?? null,
    exists: false,
    entries: 0,
    bytes: 0,
    truncated: false,
    otherSessions: [],
    blocked: null,
    produced: null,
  }
  // One read of the session log feeds the produced-file list, the attachment
  // references and the "other" counts; the dialog never triggers a second pass.
  const produced = await readSessionEvents(persistence, sessionId)
  const children = await listChildSessions(ctx, sessionId)
  // 1.0.0: when the shipped deleteSession is usable, it deletes the root together
  // with its subagent and side descendants, so the leftover counts cover that
  // whole deletion set (attachments/schedules the deletion will actually touch).
  const deletionSet = await collectDeletionSetIds(ctx, sessionId)
  const wholeSetExtras = officialDeleteAvailable(ctx)
    ? await collectExtrasForIds(ctx, persistence, deletionSet, produced.events)
    : undefined
  const attachmentRefs = wholeSetExtras === undefined ? collectAttachmentRefs(produced.events) : wholeSetExtras.attachments
  const scheduleKeys = wholeSetExtras === undefined ? listSchedulesFor(ctx, sessionId) : wholeSetExtras.scheduleKeys
  let producedFiles = {
    state: 'unavailable',
    files: [],
    note: produced.error ?? 'sessionPersistence.read is unavailable',
  }

  if (cwd === undefined) {
    workdir.blocked = { code: 'no-cwd', message: '该会话没有记录工作目录（可能是子智能体会话或旧格式）' }
  } else {
    const guard = workdirGuard(state, cwd)
    if (guard) workdir.blocked = guard
    const info = await fs.stat(cwd).catch(() => undefined)
    if (guard === undefined && !info?.isDirectory()) {
      workdir.blocked = { code: 'missing', message: '工作目录不存在，或不是一个目录' }
    }
    if (guard === undefined && info?.isDirectory()) {
      workdir.exists = true
      const measured = await measureDirectory(cwd)
      workdir.entries = measured.entries
      workdir.bytes = measured.bytes
      workdir.truncated = measured.truncated
      const sharing = await findSessionsSharingCwd(ctx, sessionId, cwd)
      workdir.otherSessions = sharing
      if (sharing.length > 0) {
        workdir.blocked = {
          code: 'shared',
          message: `该目录还被另外 ${sharing.length} 个会话使用，删除会破坏它们的数据`,
          otherSessions: sharing,
        }
      }
      // Produced files do NOT depend on whether the whole directory may be
      // deleted: a directory shared with other Sessions still allows removing only
      // the files this Session wrote, each checked for sharing at delete time.
      if (produced.error !== undefined && produced.events.length === 0) {
        producedFiles = { state: 'unavailable', files: [], note: produced.error }
      } else {
        const files = await resolveProducedFiles(extractProducedFiles(produced.events, cwd), cwd)
        producedFiles =
          files.length === 0
            ? { state: 'none', files: [], note: '会话日志里没有可解析的写入路径，无法列出产出文件' }
            : { state: 'listed', files, note: produced.error ?? '' }
      }
    }
  }

  const logBytes = safeGet(() => settled?.sizeBytes, undefined)
  // Orphan projection-cache records (global): the dialog shows them as an optional
  // row when there are any. scanOrphanProjcache fails safe (available:false → 0).
  let orphanScan
  try {
    orphanScan = await scanOrphanProjcache(ctx, state)
  } catch {
    orphanScan = { available: false, count: 0, items: [] }
  }
  const orphanBytes = (orphanScan.items ?? []).reduce(
    (total, item) => total + (typeof item.bytes === 'number' ? item.bytes : 0),
    0,
  )
  // Only when the directory is shared: that is when "how much of this is mine"
  // decides whether the user should use the file groups instead of the directory.
  if (producedFiles.state === 'listed' && workdir.blocked !== null && workdir.blocked.code === 'shared') {
    workdir.produced = await producedAccounting(
      ctx,
      state,
      sessionId,
      producedFiles.files,
      wholeSetExtras === undefined ? children.map((child) => child.id) : deletionSet.slice(1),
    )
  }
  return {
    sessionId,
    cwd: cwd ?? null,
    logBytes,
    workdir,
    producedFiles,
    extras: {
      attachments: {
        count: attachmentRefs.length,
        bytes: attachmentRefs.reduce((total, ref) => total + (typeof ref.bytes === 'number' ? ref.bytes : 0), 0),
        refs: attachmentRefs,
      },
      subagents: children,
      schedules: { count: scheduleKeys.length, keys: scheduleKeys },
    },
    orphans: orphanScan.available
      ? { available: true, count: orphanScan.count, bytes: orphanBytes, items: orphanScan.items }
      : { available: false, count: 0, bytes: 0, items: [] },
    readError: produced.error ?? null,
  }
}

/* ------------------------------------------------------------------ *
 * Compatibility self-check
 * ------------------------------------------------------------------ */

/**
 * Verify every seam against the running DSH build. Required failures mean
 * "delete will refuse"; the optional entries only downgrade a step.
 */
/* ------------------------------------------------------------------ *
 * Orphan projection-cache records
 * ------------------------------------------------------------------ */

/** Session ids that have a log directory under any candidate sessions root. */
async function collectSessionDirIds(state) {
  const ids = new Set()
  for (const root of state.sessionsRoots) {
    let slugs
    try {
      slugs = await fs.readdir(root, { withFileTypes: true })
    } catch {
      continue
    }
    for (const slug of slugs) {
      if (!slug.isDirectory()) continue
      let names
      try {
        names = await fs.readdir(path.join(root, slug.name), { withFileTypes: true })
      } catch {
        continue
      }
      for (const name of names) if (name.isDirectory()) ids.add(name.name)
    }
  }
  return ids
}

/**
 * Every record of the shipped projection cache: through the storage-domain table
 * when it can enumerate, else from its per-record files
 * (`<dshHome>/storages/session_projcache/sessions/<id>.json`).
 */
async function listProjcacheRecords(ctx, state) {
  const storageDomain = ctx.get('storageDomain')
  const table = safeGet(() => storageDomain?.get?.('session_projcache')?.table?.('sessions'), undefined)
  if (typeof table?.entries === 'function') {
    try {
      const records = []
      for (const [key, record] of table.entries()) records.push({ id: String(key), record })
      return { available: true, source: 'table', records, table }
    } catch {
      /* fall through to the files */
    }
  }
  const dir = path.join(state.dshHome, 'storages', 'session_projcache', 'sessions')
  let names
  try {
    names = await fs.readdir(dir)
  } catch {
    return { available: false, source: 'none', records: [], table: undefined }
  }
  const records = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    try {
      const parsed = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8'))
      records.push({ id: name.slice(0, -5), record: parsed?.record ?? parsed })
    } catch {
      /* an unreadable record cannot be classified safely; leave it alone */
    }
  }
  return { available: true, source: 'file', records, table: typeof table?.delete === 'function' ? table : undefined }
}

/**
 * Find orphan projection-cache records: a cache row whose Session no longer exists
 * anywhere we can trust — no log directory, absent from sessionPersistence.list(),
 * and not named by the workspace registry (sessionIds / archived / pinned).
 *
 * Why they exist: the plugin deletes a Session's files while DSH may still hold the
 * Session object in memory (`stillInMemory: true` in lastDelete). On shutdown the
 * shipped session-projection-cache checkpoints every disposed Session one final time
 * (session/disposed -> write -> put), which recreates the record after a restart.
 *
 * Fail-safe: returns available:false whenever the real-session list or the workspace
 * references cannot be enumerated — the caller must not delete anything then.
 */
async function scanOrphanProjcache(ctx, state) {
  const unavailable = (reason) => ({ available: false, reason, count: 0, items: [], source: undefined })
  const cache = await listProjcacheRecords(ctx, state)
  if (!cache.available) return unavailable('session_projcache is not readable (no domain table and no record files)')
  if (cache.records.length === 0) return { available: true, source: cache.source, table: cache.table, count: 0, items: [] }

  const dirIds = await collectSessionDirIds(state)
  let persistenceIds = null
  const persistence = ctx.get('sessionPersistence')
  if (typeof persistence?.list === 'function') {
    try {
      const snapshots = await persistence.list()
      persistenceIds = new Set()
      for (const snapshot of snapshots ?? []) {
        const id = snapshot?.header?.id
        if (typeof id === 'string') persistenceIds.add(id)
      }
    } catch {
      persistenceIds = null
    }
  }
  if (persistenceIds === null && dirIds.size === 0) {
    return unavailable(
      'cannot enumerate the real Sessions (sessionPersistence.list() and the log directories are both unavailable)',
    )
  }
  const known = new Set([...(persistenceIds ?? []), ...dirIds])

  const referenced = new Set()
  let workspaceReadable = false
  const storageDomain = ctx.get('storageDomain')
  const workspaceDomain = safeGet(() => storageDomain?.get?.('workspace'), undefined)
  const workspacesTable = safeGet(() => workspaceDomain?.table?.('workspaces'), undefined)
  if (typeof workspacesTable?.entries === 'function') {
    try {
      for (const [, record] of workspacesTable.entries()) {
        for (const id of Array.isArray(record?.sessionIds) ? record.sessionIds : []) referenced.add(id)
      }
      workspaceReadable = true
    } catch {
      workspaceReadable = false
    }
  }
  if (!workspaceReadable) {
    try {
      const list = ctx.get('workspaceRegistry')?.list?.()
      if (Array.isArray(list)) {
        for (const workspace of list) {
          for (const id of workspace?.sessionIds ?? []) referenced.add(id)
        }
        workspaceReadable = true
      }
    } catch {
      workspaceReadable = false
    }
  }
  const global = safeGet(() => workspaceDomain?.global?.get?.(), undefined)
  if (global !== undefined) {
    for (const id of global?.archivedSessionIds ?? []) referenced.add(id)
    for (const id of global?.pinnedSessionIds ?? []) referenced.add(id)
    workspaceReadable = true
  }
  if (!workspaceReadable) {
    return unavailable(
      'cannot read the workspace references (workspaces table, registry list and global are all unavailable)',
    )
  }

  const items = []
  for (const { id, record } of cache.records) {
    if (known.has(id) || referenced.has(id)) continue
    const title = safeGet(() => record?.rows?.title?.val, undefined)
    const cwd = safeGet(() => record?.identity?.cwd, undefined)
    const bytes = await fs
      .stat(path.join(state.dshHome, 'storages', 'session_projcache', 'sessions', `${id}.json`))
      .then((info) => info.size)
      .catch(() => undefined)
    items.push({
      id,
      title: typeof title === 'string' ? title : undefined,
      cwd: typeof cwd === 'string' ? cwd : undefined,
      bytes,
    })
  }
  return { available: true, source: cache.source, table: cache.table, count: items.length, items }
}

/** Delete the orphan projection-cache records found by scanOrphanProjcache(). */
async function cleanOrphanProjcache(ctx, state) {
  const scan = await scanOrphanProjcache(ctx, state)
  const at = Date.now()
  if (!scan.available) {
    const result = {
      at,
      ok: false,
      code: 'orphan-scan-unavailable',
      message: scan.reason,
      removed: [],
      refused: [],
      bytes: 0,
      count: 0,
    }
    return result
  }
  const removed = []
  const refused = []
  let bytes = 0
  for (const item of scan.items) {
    try {
      if (typeof scan.table?.delete === 'function') {
        await scan.table.delete(item.id)
      } else {
        await fs.rm(path.join(state.dshHome, 'storages', 'session_projcache', 'sessions', `${item.id}.json`), {
          force: true,
        })
      }
      removed.push(item)
      bytes += typeof item.bytes === 'number' ? item.bytes : 0
    } catch (cause) {
      refused.push({ id: item.id, message: cause instanceof Error ? cause.message : String(cause) })
    }
  }
  const result = { at, ok: true, removed, refused, bytes, count: removed.length }
  return result
}

/* ------------------------------------------------------------------ *
 * Empty sessions (created but never messaged)
 * ------------------------------------------------------------------ */

/**
 * 1.0.3: empty sessions — root Sessions whose log never got a message (only the
 * session header and meta events such as permission/preset, sandbox/mode,
 * approval/policy). Cold sessions only: anything live in this Host (the
 * conversation being composed in, an open session) is never offered.
 */
async function findEmptySessions(ctx, state) {
  const persistence = ctx.get('sessionPersistence')
  if (typeof persistence?.list !== 'function') {
    return { available: false, reason: 'sessionPersistence.list is unavailable', count: 0, bytes: 0, items: [] }
  }
  let snapshots
  try {
    snapshots = await persistence.list()
  } catch (cause) {
    return {
      available: false,
      reason: `sessionPersistence.list failed: ${cause instanceof Error ? cause.message : String(cause)}`,
      count: 0,
      bytes: 0,
      items: [],
    }
  }
  const sessions = ctx.get('sessions')
  const agents = ctx.get('agents')
  const items = []
  let bytes = 0
  for (const snapshot of snapshots ?? []) {
    const header = snapshot?.header
    if (header === null || typeof header !== 'object' || typeof header.id !== 'string') continue
    // Descendants (subagent / side), forks and rewind copies are never "empty sessions".
    if (typeof header.parentSession === 'string' || header.origin !== undefined) continue
    // 1.0.4: a brand-new conversation ("新会话") is live in this Host — exactly the
    // kind of empty session to offer. Mark it live: the dialog says so and the
    // cleanup falls back to the legacy flow for it (the shipped deleteSession
    // refuses a session that still has an active write handle).
    const live =
      safeGet(() => sessions?.get?.(header.id), undefined) !== undefined ||
      safeGet(() => agents?.get?.(header.id), undefined) !== undefined
    // Cheap prefilter: a conversation that got any message is far larger than the
    // few-hundred-byte initialization log; only small logs are read to confirm.
    if (typeof snapshot.sizeBytes === 'number' && snapshot.sizeBytes > 4096) continue
    const read = await readSessionEvents(persistence, header.id, 1000)
    const events = read.events ?? []
    if (
      events.some(
        (event) =>
          event?.type === 'user/message' || event?.type === 'turn/start' || event?.type === 'assistant/message',
      )
    ) {
      continue
    }
    const size = typeof snapshot.sizeBytes === 'number' ? snapshot.sizeBytes : 0
    items.push({
      id: header.id,
      cwd: typeof header.cwd === 'string' ? header.cwd : null,
      createdAt: typeof header.createdAt === 'number' ? header.createdAt : null,
      bytes: size,
      live,
    })
    bytes += size
  }
  items.sort((left, right) => (left.createdAt ?? 0) - (right.createdAt ?? 0))
  return { available: true, count: items.length, bytes, items }
}

/** 1.0.3: delete every empty session findEmptySessions() reports (re-scanned first). */
async function cleanEmptySessions(ctx, state) {
  const report = await findEmptySessions(ctx, state)
  if (!report.available) {
    return { ok: false, code: 'empty-scan-unavailable', message: report.reason, count: 0, removed: [], failed: [] }
  }
  const removed = []
  const failed = []
  for (const item of report.items) {
    try {
      // 1.0.4: allowLegacy lets a live (just-created) empty session fall back to the
      // legacy flow after SessionAlreadyOwnedError; cold ones still use the shipped
      // deleteSession.
      await deleteConversation(ctx, state, item.id, { allowLegacy: true })
      removed.push(item.id)
    } catch (cause) {
      failed.push({ id: item.id, message: cause instanceof Error ? cause.message : String(cause) })
    }
  }
  return { ok: true, count: removed.length, removed, failed, live: report.items.filter((item) => item.live === true).length }
}

async function buildDoctorReport(ctx, state) {
  const checks = []
  const check = (id, level, ok, detail) =>
    checks.push({ id, level, ok: Boolean(ok), detail })

  const storageDomain = ctx.get('storageDomain')
  check('storageDomain.get/table', 'required', typeof storageDomain?.get === 'function', 'ctx.get("storageDomain") —mounted domain facility')

  const workspaceDomain = safeGet(() => storageDomain.get('workspace'), undefined)
  check('domain:workspace open', 'required', typeof workspaceDomain?.table === 'function', 'storageDomain.get("workspace") —v2, single layout, opened by workspaceRegistry')

  const workspacesTable = safeGet(() => workspaceDomain.table('workspaces'), undefined)
  check(
    'domain-table:workspace.workspaces',
    'fallback',
    typeof workspacesTable?.entries === 'function' && typeof workspacesTable?.put === 'function',
    'record {path,title,sessionIds,createdAt,updatedAt} —used only when Workspace.detachSession is unavailable',
  )

  const domainGlobal = safeGet(() => workspaceDomain.global, undefined)
  check(
    'domain-global:workspace',
    'fallback',
    typeof domainGlobal?.get === 'function' && typeof domainGlobal?.set === 'function',
    '{initialized,defaultWorkspaceId,workspaceIds,archivedSessionIds,pinnedSessionIds,pendingMutation?} —used only when unarchiveSession/unpinSession are unavailable',
  )

  const registry = ctx.get('workspaceRegistry')
  check('workspaceRegistry.archiveSession', 'required', typeof registry?.archiveSession === 'function', 'stops live work (writes the archive gate first); the legacy path without deleteSession')
  let officialDelete = false
  try {
    officialDelete = officialDeleteAvailable(ctx)
  } catch {
    officialDelete = false
  }
  check(
    'workspaceRegistry.deleteSession',
    'optional',
    officialDelete,
    'the shipped permanent-deletion path (DSH >= 0.4.0) — used when present and sessionPersistence.capabilities().delete is true; otherwise the legacy flow runs',
  )
  check('workspaceRegistry.unarchiveSession', 'fallback', typeof registry?.unarchiveSession === 'function', 'clears archivedSessionIds')
  check('workspaceRegistry.unpinSession', 'fallback', typeof registry?.unpinSession === 'function', 'clears pinnedSessionIds')
  check('workspaceRegistry.list', 'fallback', typeof registry?.list === 'function', 'returns Workspace entities for detachSession')
  const entity = safeGet(() => (typeof registry?.list === 'function' ? registry.list()[0] : undefined), undefined)
  check('Workspace.detachSession', 'fallback', typeof entity?.detachSession === 'function', 'the only shipped writer that removes an id from sessionIds')

  const projcacheTable = safeGet(() => storageDomain.get('session_projcache')?.table?.('sessions'), undefined)
  check(
    'domain-table:session_projcache.sessions',
    'optional',
    typeof projcacheTable?.delete === 'function',
    'projection cache (derived data) —falls back to unlinking <dshHome>/storages/session_projcache/sessions/<id>.json',
  )

  check('webServer.register', 'required', typeof ctx.get('webServer')?.register === 'function', 'ctx.get("webServer").register({kind,path,handler})')
  check('sessions.get', 'optional', typeof ctx.get('sessions')?.get === 'function', 'detects a live Session')
  check('agents.get', 'optional', typeof ctx.get('agents')?.get === 'function', 'detects a live agent; the running-turn check uses the workspace/session-activity waterfall (0.3.0 removed Agent.status)')
  check(
    'workspace/session-activity waterfall',
    'optional',
    typeof ctx.waterfall === 'function',
    'the shipped "what still runs for this Session" question — polled after the stop request; falls back to Agent.status on older builds',
  )
  check('sessionPersistence.stat', 'optional', typeof ctx.get('sessionPersistence')?.stat === 'function', 'reads the header (cwd) and verifies the log afterwards')
  check(
    'sessionPersistence.open',
    'optional',
    typeof ctx.get('sessionPersistence')?.open === 'function',
    'reads a session log for produced files and attachment references',
  )
  check(
    'attachments.fileHostPath',
    'optional',
    typeof ctx.get('attachments')?.fileHostPath === 'function',
    'maps an attachment ref to its object file — falls back to <dshHome>/attachments/v1/objects/<xx>/<hex>',
  )
  check(
    'domain:schedule open',
    'optional',
    typeof scheduleTasksTable(ctx)?.entries === 'function',
    'the schedule store (domain "schedule" v1, table "tasks") used by the "other" scope',
  )

  const found = []
  for (const root of state.sessionsRoots) {
    const info = await fs.stat(root).catch(() => undefined)
    if (info?.isDirectory()) found.push(root)
  }
  check(
    'layout:sessions-root',
    'required',
    found.length > 0,
    `a readable session-log root; probed: ${state.sessionsRoots.join(', ')}`,
  )
  check(
    'layout:session-dir',
    'info',
    state.layoutVerified,
    'expected layout <root>/<projectKey(cwd)>/<sessionId>/session.v*.jsonl[.zstd] — set to true once a delete has located a real session directory',
  )

  // The browser half reports what it wired through POST /client-status. Optional:
  // a page that has not loaded since the Host started has nothing to report yet.
  const clientStatus = state.clientStatus
  const reported = clientStatus !== undefined
  check(
    'client:data-action',
    'optional',
    reported && clientStatus.dataAction === true,
    reported
      ? `browser report at ${new Date(clientStatus.at).toISOString()}: dataAction=${Boolean(clientStatus.dataAction)} contextMenus=${Boolean(clientStatus.contextMenus)}`
      : `no browser report yet — load the Web UI once; the client posts its wiring to POST ${ROUTE_PREFIX}/client-status`,
  )
  check(
    'client:confirm-dialog',
    'optional',
    reported && clientStatus.dialog === true,
    reported
      ? `dialog=${Boolean(clientStatus.dialog)} icon=${Boolean(clientStatus.icon)} primitives=${JSON.stringify(clientStatus.primitives ?? {})}`
      : 'no browser report yet',
  )

  const required = checks.filter((entry) => entry.level === 'required')
  return {
    plugin: PACKAGE_NAME,
    version: VERSION,
    adaptedFor: ADAPTED_FOR,
    dshHome: state.dshHome,
    sessionsRoots: state.sessionsRoots,
    clientStatus: clientStatus ?? null,
    lastDelete: state.lastDelete ?? null,
    ok: required.every((entry) => entry.ok),
    requiredFailures: required.filter((entry) => !entry.ok).map((entry) => entry.id),
    checks,
  }
}

/* ------------------------------------------------------------------ *
 * The delete operation
 * ------------------------------------------------------------------ */

/** Locate the on-disk session directories for one id across every candidate root. */
async function findSessionDirs(state, sessionId) {
  const found = []
  for (const root of state.sessionsRoots) {
    let slugs
    try {
      slugs = await fs.readdir(root, { withFileTypes: true })
    } catch {
      continue
    }
    for (const slug of slugs) {
      if (!slug.isDirectory()) continue
      const directory = path.join(root, slug.name, sessionId)
      const info = await fs.stat(directory).catch(() => undefined)
      if (info?.isDirectory()) found.push(directory)
    }
  }
  return found
}

/** Remove one projection-cache row: the domain table first, else the per-record file. */
async function removeProjectionCacheRecord(ctx, state, id, warnings) {
  const storageDomain = ctx.get('storageDomain')
  const table = safeGet(() => storageDomain?.get?.('session_projcache')?.table?.('sessions'), undefined)
  if (typeof table?.delete === 'function') {
    try {
      return await table.delete(id)
    } catch (cause) {
      warnings.push(`projection cache record was not removed: ${cause instanceof Error ? cause.message : String(cause)}`)
      return false
    }
  }
  const cacheFile = path.join(state.dshHome, 'storages', 'session_projcache', 'sessions', `${id}.json`)
  try {
    await fs.rm(cacheFile, { force: true })
    return true
  } catch (cause) {
    warnings.push(`projection cache file was not removed: ${cause instanceof Error ? cause.message : String(cause)}`)
    return false
  }
}

/** Map workspaceRegistry.deleteSession's typed refusals onto the plugin's coded errors. */
function officialDeleteError(cause) {
  const name = safeGet(() => cause?.name, '')
  const message = cause instanceof Error ? cause.message : String(cause)
  const known = {
    WorkspaceUnknownSessionError: 'unknown-session',
    WorkspaceSessionDeleteOriginError: 'delete-origin',
    WorkspaceSessionDeleteUnsupportedError: 'delete-unsupported',
    WorkspaceSessionReleaseTimeoutError: 'session-still-running',
    SessionAlreadyOwnedError: 'session-owned',
    WorkspaceSessionDeleteFailedError: 'delete-failed',
  }
  const error = codedError(known[name] ?? 'official-delete-failed', message)
  error.cause = cause
  return error
}

/**
 * 1.0.0: the shipped permanent-deletion path (DSH >= 0.4.0). `deleteSession`
 * stops the whole deletion set (subagent + side descendants included), waits for
 * their release, takes each member's write lock, removes the stored history and
 * clears the registry references. It does NOT touch session_projcache — that is
 * removed here for every deleted member.
 */
async function officialDeleteSession(ctx, state, sessionId, warnings) {
  const registry = ctx.get('workspaceRegistry')
  let ids
  try {
    ids = await registry.deleteSession(sessionId)
  } catch (cause) {
    throw officialDeleteError(cause)
  }
  if (!Array.isArray(ids) || ids.length === 0) ids = [sessionId]
  let cacheOk = true
  for (const id of ids) {
    if (typeof id !== 'string' || !SESSION_ID_PATTERN.test(id)) continue
    const ok = await removeProjectionCacheRecord(ctx, state, id, warnings)
    if (ok === false) cacheOk = false
  }
  return { ids: [...ids], projectionCacheEntry: cacheOk }
}

/**
 * Permanently delete one conversation.
 *
 * Preflight first: when a required seam is missing, or the live log cannot be
 * removed, the function aborts before touching workspace membership, so a
 * conversation is never left half-listed or half-present.
 *
 * @param ctx Host Cordis context
 * @param state activation state
 * @param sessionId the Session to delete
 * @param options `{ stopActivity?: boolean }` (default true)
 */
async function deleteConversation(ctx, state, sessionId, options = {}) {
  const stopActivity = options.stopActivity !== false
  const warnings = []
  const removed = {
    via: null,
    deletedSessionIds: null,
    fallbackFromOfficial: false,
    stoppedActivity: false,
    archivedGate: false,
    logDirectories: [],
    projectionCacheEntry: false,
    detachedFromWorkspaces: [],
    domainGlobalFields: [],
    workdir: null,
    producedFiles: [],
    producedFilesSkipped: [],
    extras: null,
  }

  if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) {
    throw codedError('bad-session-id', `refusing to delete: "${String(sessionId)}" is not a well-formed session id`)
  }

  const storageDomain = ctx.get('storageDomain')
  const workspaceDomain = safeGet(() => storageDomain?.get('workspace'), undefined)
  if (workspaceDomain === undefined) {
    throw codedError(
      'workspace-domain-unavailable',
      `the "workspace" storage domain is not open, so the conversation list cannot be updated safely; see GET ${ROUTE_PREFIX}/doctor`,
    )
  }
  const registry = ctx.get('workspaceRegistry')
  const sessions = ctx.get('sessions')
  const agents = ctx.get('agents')
  const persistence = ctx.get('sessionPersistence')

  // ---- scope preflight: validate and claim extra paths before deleting ----
  // Runs before any destructive step, so a refused scope deletes nothing. When the
  // working directory is requested it is first RENAMED aside: the rename fails on a
  // locked file (a useful preflight) and it is undone if the session removal fails.
  const wantsWorkdir = options?.scope?.workingDirectory === true
  const wantsProduced = options?.scope?.producedFiles === true
  const wantsExtras = options?.scope?.extras === true
  const depth = typeof options?.depth === 'number' ? options.depth : 0
  let renamedWorkdir
  let producedPlan = []
  let extrasPlan
  let childSessionIds = []
  if (wantsWorkdir || wantsProduced || wantsExtras) {
    const report = await buildScopeReport(ctx, state, sessionId)
    if (wantsExtras) extrasPlan = report.extras
    // The deletion set is about to be deleted with this Session (the whole
    // subagent + side tree when the shipped deleteSession is usable), so their
    // references do not count as "another session" for the share checks below.
    childSessionIds = officialDeleteAvailable(ctx)
      ? (await collectDeletionSetIds(ctx, sessionId)).filter((id) => id !== sessionId)
      : (report.extras?.subagents ?? []).map((child) => child?.id).filter((id) => typeof id === 'string')
    const excluded = new Set([sessionId, ...childSessionIds])
    if (wantsWorkdir) {
      if (report.workdir.blocked !== null) {
        throw codedError('workdir-refused', `the working directory cannot be deleted: ${report.workdir.blocked.message}`)
      }
      // Deleting a directory another Session referenced would silently break it.
      const referenced = await dirReferencedByOthers(ctx, state, excluded, report.workdir.path)
      if (referenced.unreadable > 0) {
        throw codedError(
          'workdir-refused',
          `${referenced.unreadable} session log(s) could not be read, so this directory cannot be proven unused; nothing was deleted`,
        )
      }
      if (referenced.references > 0) {
        throw codedError(
          'workdir-refused',
          'another session references files inside this directory; nothing was deleted',
        )
      }
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const renamed = `${report.workdir.path}.dsh-deleting-${stamp}`
      try {
        await fs.rename(report.workdir.path, renamed)
      } catch (cause) {
        throw codedError(
          'workdir-busy',
          `could not move the working directory aside (${cause instanceof Error ? cause.message : String(cause)}); nothing was deleted`,
        )
      }
      renamedWorkdir = { original: report.workdir.path, renamed }
      removed.workdir = { path: report.workdir.path, deleted: false, renamedTo: renamed }
    } else if (wantsProduced) {
      if (report.producedFiles.state === 'listed') {
        // The browser may narrow the list to whole groups or to explicit paths; only
        // files the Host itself derived are ever deletable, so a forged entry is
        // ignored instead of trusted.
        const groups = options?.scope?.producedGroups
        const wanted = Array.isArray(options?.scope?.producedPaths)
          ? new Set(options.scope.producedPaths.map((entry) => normalizeForCompare(String(entry))))
          : null
        producedPlan = report.producedFiles.files
        if (groups !== null && typeof groups === 'object') {
          producedPlan = producedPlan.filter((file) =>
            file.group === 'deliverable' ? groups.deliverable === true : groups.process === true,
          )
        }
        if (wanted !== null) {
          producedPlan = producedPlan.filter((file) => wanted.has(normalizeForCompare(file.path)))
        }
      } else {
        warnings.push(`no produced files could be listed (${report.producedFiles.note ?? report.producedFiles.state})`)
      }
    }
  }

  // ---- 0. stop live work, write the durable gate, let derived state clean up
  const live =
    safeGet(() => sessions?.get(sessionId), undefined) !== undefined ||
    isRunning(agents, sessionId) ||
    (await sessionActivity(ctx, sessionId)) === true
  const canArchive = typeof registry?.archiveSession === 'function'
  if (live && !stopActivity) {
    throw codedError('session-running', 'the conversation is running; pass stopActivity to stop it first')
  }
  if (live && !canArchive) {
    throw codedError('stop-path-unavailable', 'the conversation is running and ctx.get("workspaceRegistry").archiveSession is unavailable, so it cannot be stopped safely')
  }
  // The shipped path owns the order that makes this safe: the durable archive gate
  // is written first, then `workspace/session-stop` asks every provider (turn, jobs,
  // subagents, schedules) to stop. Since 0.2.2 archiving also lets the worktree
  // service drop the Session's clean checkout, so this preamble runs for a cold
  // Session too. The gate is cleared at step 4, or unwound below on failure.
  let archivedGate = false
  /** Ids deleted by the shipped deleteSession (root first), or null on the legacy path. */
  let officialIds = null
  if (canArchive) {
    try {
      await registry.archiveSession(sessionId, { stopActivity: true })
      archivedGate = true
      removed.archivedGate = true
      if (live) removed.stoppedActivity = true
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      if (live) throw codedError('stop-failed', `could not stop the running conversation: ${message}`)
      // Cold Session: the preamble is best-effort (worktree cleanup), so a failure
      // here must not block the deletion itself.
      warnings.push(`the archive/stop preamble failed for a cold session (continuing): ${message}`)
    }
  }
  // With the gate written, any later failure unwinds it so a refused delete leaves
  // the Session exactly as it was: still listed, still unarchived.
  try {
    if (live) {
      // 0.3.0: ask the shipped activity waterfall (turn, jobs, subagents,
      // schedules) instead of the removed Agent.status; the old status field is
      // still consulted for older builds.
      const stillActive = async () => isRunning(agents, sessionId) || (await sessionActivity(ctx, sessionId)) === true
      const deadline = Date.now() + 5000
      while ((await stillActive()) && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      if (await stillActive()) {
        throw codedError('session-still-running', 'the conversation is still running after the stop request — nothing was deleted')
      }
    }

    // ---- 1–4. session data ------------------------------------------------
    // 1.0.0: the shipped permanent deletion does the whole "session data" step
    // (stop the deletion set, write locks, stored history, registry references).
    // Without it (older DSH, a backend without delete capability) the legacy
    // hand-rolled flow below stays: delete the log directory, the projection
    // cache record, the workspace accounts and the archive/pin entries ourselves.
    let official = null
    if (officialDeleteAvailable(ctx)) {
      try {
        official = await officialDeleteSession(ctx, state, sessionId, warnings)
      } catch (cause) {
        // The shipped deleteSession refuses while the Session has an active write
        // handle — the currently open conversation keeps one (SessionAlreadyOwnedError).
        // 1.0.2: do NOT fall back silently. Surface session-owned to the dialog so the
        // user can pick: legacy flow (allowLegacy: true) or cancel + restart.
        if (safeGet(() => cause?.code, undefined) !== 'session-owned') throw cause
        if (options?.allowLegacy !== true) throw cause
        warnings.push(
          'the shipped deleteSession refused this attempt: the conversation is held by an active write handle (it is open in the UI); fell back to the legacy deletion path',
        )
        removed.fallbackFromOfficial = true
      }
    }
    if (official !== null) {
      officialIds = official.ids
      removed.via = 'workspaceRegistry.deleteSession'
      removed.deletedSessionIds = [...official.ids]
      removed.projectionCacheEntry = official.projectionCacheEntry
      // What the registry cleared (workspace accounts, archive, pin) is not
      // reported field-by-field any more; deletedSessionIds is the record.
    } else {
  // ---- 1. the durable log (the step that can fail on a locked file) -----
  const directories = await findSessionDirs(state, sessionId)
  const failures = []
  for (const directory of directories) {
    try {
      await fs.rm(directory, { recursive: true, force: true })
      removed.logDirectories.push(directory)
    } catch (cause) {
      failures.push(`${directory}: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  }
  if (directories.length > 0 && removed.logDirectories.length === 0) {
    // Nothing was removed: leave the workspace picture untouched and report why.
    throw codedError(
      'log-removal-failed',
      `could not remove the session log (${failures.join('; ')}). On Windows an open handle can block deletion; close the conversation or restart DSH and retry.`,
    )
  }
  for (const failure of failures) warnings.push(`partially removed: ${failure}`)
  // A per-cwd bucket that becomes empty is a leftover of the deleted Session; drop
  // it so the sessions tree has no hollow shell (its siblings are untouched).
  for (const directory of removed.logDirectories) {
    const bucket = path.dirname(directory)
    if (path.dirname(bucket) === bucket) continue
    const left = await fs.readdir(bucket).catch(() => null)
    if (left !== null && left.length === 0) await fs.rmdir(bucket).catch(() => {})
  }
  if (directories.length === 0) {
    warnings.push('no durable log directory was found for this session (it may never have been materialized)')
  } else {
    state.layoutVerified = true
  }

  // ---- 2. projection cache (derived data) ------------------------------
  removed.projectionCacheEntry = await removeProjectionCacheRecord(ctx, state, sessionId, warnings)

  // ---- 3. workspace membership -----------------------------------------
  const workspacesTable = safeGet(() => workspaceDomain.table('workspaces'), undefined)
  if (typeof registry?.list === 'function') {
    let workspaces = []
    try {
      workspaces = registry.list() || []
    } catch (cause) {
      warnings.push(`workspaceRegistry.list() failed: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
    for (const workspace of workspaces) {
      if (typeof workspace?.detachSession !== 'function') continue
      const id = safeGet(() => workspace.id ?? workspace.record?.id, undefined)
      // Only claim a workspace as detached when its record actually held the id;
      // an unreadable or unknown record keeps the optimistic report instead of
      // silently under-reporting.
      const record = id === undefined ? undefined : safeGet(() => workspacesTable?.get?.(id), undefined)
      const held = isWorkspaceRecord(record) ? record.sessionIds.includes(sessionId) : undefined
      try {
        await workspace.detachSession(sessionId)
        if (held !== false && id !== undefined) removed.detachedFromWorkspaces.push(String(id))
      } catch (cause) {
        warnings.push(`detachSession failed for workspace ${String(id)}: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
    }
  }
  if (typeof workspacesTable?.entries === 'function' && typeof workspacesTable?.put === 'function') {
    for (const [workspaceId, record] of workspacesTable.entries()) {
      if (!isWorkspaceRecord(record)) {
        warnings.push(`workspace record ${workspaceId} has an unexpected shape and was left untouched`)
        continue
      }
      const { next, changed } = without(record.sessionIds, sessionId)
      if (!changed) continue
      await workspacesTable.put(workspaceId, { ...record, sessionIds: next, updatedAt: new Date().toISOString() })
      if (!removed.detachedFromWorkspaces.includes(String(workspaceId))) {
        removed.detachedFromWorkspaces.push(String(workspaceId))
      }
    }
  } else if (removed.detachedFromWorkspaces.length === 0) {
    warnings.push('no workspace membership could be removed (neither Workspace.detachSession nor the workspaces table was usable)')
  }

  // ---- 4. archive / pin membership (the gate is cleared last) ----------
  const domainGlobal = safeGet(() => workspaceDomain.global, undefined)
  const globalBefore = safeGet(() => domainGlobal?.get(), undefined)
  let archivedCleared = false
  let pinnedCleared = false
  if (typeof registry?.unarchiveSession === 'function') {
    await registry.unarchiveSession(sessionId).then(
      () => {
        archivedCleared = true
      },
      (cause) => warnings.push(`unarchiveSession failed: ${cause instanceof Error ? cause.message : String(cause)}`),
    )
  }
  if (typeof registry?.unpinSession === 'function') {
    await registry.unpinSession(sessionId).then(
      () => {
        pinnedCleared = true
      },
      (cause) => warnings.push(`unpinSession failed: ${cause instanceof Error ? cause.message : String(cause)}`),
    )
  }
  const globalAfter = safeGet(() => domainGlobal?.get(), undefined)
  if (globalBefore !== undefined && globalAfter !== undefined) {
    // Report only what the registry actually changed: both calls resolve on a no-op.
    if (!sameIds(globalBefore.archivedSessionIds, globalAfter.archivedSessionIds)) {
      removed.domainGlobalFields.push('archivedSessionIds')
    }
    if (!sameIds(globalBefore.pinnedSessionIds, globalAfter.pinnedSessionIds)) {
      removed.domainGlobalFields.push('pinnedSessionIds')
    }
  }
  if ((!archivedCleared || !pinnedCleared) && typeof domainGlobal?.get === 'function' && typeof domainGlobal?.set === 'function') {
    // Wait out a transient registry mutation rather than fighting it.
    let globalValue = domainGlobal.get()
    for (let attempt = 0; attempt < 10 && globalValue?.pendingMutation !== undefined; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 200))
      globalValue = domainGlobal.get()
    }
    if (globalValue !== null && typeof globalValue === 'object') {
      const archived = without(globalValue.archivedSessionIds, sessionId)
      const pinned = without(globalValue.pinnedSessionIds, sessionId)
      if (archived.changed || pinned.changed) {
        await domainGlobal.set({ ...globalValue, archivedSessionIds: archived.next, pinnedSessionIds: pinned.next })
        if (archived.changed && !removed.domainGlobalFields.includes('archivedSessionIds')) {
          removed.domainGlobalFields.push('archivedSessionIds')
        }
        if (pinned.changed && !removed.domainGlobalFields.includes('pinnedSessionIds')) {
          removed.domainGlobalFields.push('pinnedSessionIds')
        }
      }
    }
  }
    } // end of the legacy session-data branch (official deleteSession handled above)

  // ---- 4b. the extra scope: working directory or produced files --------
  if (renamedWorkdir !== undefined) {
    try {
      await fs.rm(renamedWorkdir.renamed, { recursive: true, force: true })
      removed.workdir.deleted = true
    } catch (cause) {
      warnings.push(
        `the working directory was moved to ${renamedWorkdir.renamed} but could not be removed: ${cause instanceof Error ? cause.message : String(cause)}`,
      )
    }
  } else if (producedPlan.length > 0) {
    // A file another Session wrote or read stays: deleting it would break that one.
    const excluded = new Set([sessionId, ...childSessionIds])
    const filtered = await filterSharedProducedFiles(ctx, state, excluded, producedPlan)
    removed.producedFilesSkipped = filtered.skipped
    if (filtered.unreadable > 0) {
      warnings.push(`${filtered.unreadable} session log(s) could not be read, so no produced file was removed`)
    } else if (filtered.skipped.length > 0) {
      warnings.push(`${filtered.skipped.length} produced file(s) were kept because another session references them`)
    }
    for (const file of filtered.kept) {
      try {
        await fs.rm(file.path, { force: true })
        removed.producedFiles.push(file.path)
      } catch (cause) {
        warnings.push(`could not remove ${file.path}: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
    }
  }

  // ---- 4c. "other" leftovers: subagent Sessions, schedules, attachments ----
  if (wantsExtras) {
    const extras = extrasPlan ?? { attachments: { refs: [] }, subagents: [], schedules: { keys: [] } }
    const removedExtras = {
      subagents: [],
      schedules: [],
      attachments: { deleted: [], skipped: [], missing: [], bytes: 0 },
    }

    if (officialIds !== null) {
      // 1.0.0: the shipped deleteSession already removed the root's subagent and
      // side-conversation descendants together with it.
      removedExtras.subagents = officialIds.slice(1)
    } else if (depth < 8) {
      // Legacy path: a subagent is an independent stored Session, so it is deleted
      // as one. Its working directory is deliberately NOT touched: children share
      // the parent's.
      for (const child of extras.subagents ?? []) {
        if (typeof child?.id !== 'string' || !SESSION_ID_PATTERN.test(child.id)) continue
        try {
          await deleteConversation(ctx, state, child.id, { scope: { extras: true }, depth: depth + 1 })
          removedExtras.subagents.push(child.id)
        } catch (cause) {
          warnings.push(
            `could not delete subagent session ${child.id}: ${cause instanceof Error ? cause.message : String(cause)}`,
          )
        }
      }
    } else {
      warnings.push('subagent recursion stopped at depth 8')
    }

    // Scheduled tasks whose record mentions this Session.
    const scheduleTable = scheduleTasksTable(ctx)
    if (typeof scheduleTable?.delete === 'function') {
      for (const key of extras.schedules?.keys ?? []) {
        try {
          await scheduleTable.delete(key)
          removedExtras.schedules.push(String(key))
        } catch (cause) {
          warnings.push(`could not remove schedule ${String(key)}: ${cause instanceof Error ? cause.message : String(cause)}`)
        }
      }
    }

    // Content-addressed objects shared with a fork or another Session are kept.
    const excluded = new Set([sessionId, ...removedExtras.subagents])
    removedExtras.attachments = await removeAttachmentObjects(ctx, state, extras.attachments?.refs ?? [], excluded)
    if (removedExtras.attachments.unreadable > 0) {
      warnings.push(
        `${removedExtras.attachments.unreadable} session log(s) could not be read, so no attachment object was removed`,
      )
    }
    if (removedExtras.attachments.missing.length > 0) {
      warnings.push(
        `${removedExtras.attachments.missing.length} attachment object(s) were not found on disk (checked the service locator and the object layout)`,
      )
    }
    if (removedExtras.attachments.skipped.length > 0) {
      warnings.push(
        `${removedExtras.attachments.skipped.length} attachment object(s) were kept because another session still references them or they are not on disk`,
      )
    }
    removed.extras = removedExtras
  }

  // ---- 4d. orphan projection-cache records (opt-in, top level only) ------
  // Cache rows of Sessions that are already gone: DSH checkpoints a deleted but
  // still-in-memory Session one last time on shutdown (session/disposed -> write).
  // The dialog shows this as a checkbox only when /scope found some.
  if (depth === 0 && options?.scope?.orphans === true) {
    const sweep = await cleanOrphanProjcache(ctx, state).catch((cause) => ({
      ok: false,
      message: cause instanceof Error ? cause.message : String(cause),
      removed: [],
      refused: [],
      bytes: 0,
    }))
    if (sweep.ok) {
      removed.orphans = {
        count: sweep.removed.length,
        removed: sweep.removed,
        refused: sweep.refused,
        bytes: sweep.bytes,
      }
      if (sweep.refused.length > 0) {
        warnings.push(`${sweep.refused.length} orphan projection-cache record(s) could not be removed`)
      }
    } else {
      warnings.push(`orphan projection-cache cleanup was unavailable: ${sweep.message}`)
    }
  }

  } catch (cause) {
    // Undo the best-effort gate so a failed deletion changes nothing observable.
    if (archivedGate) {
      const unarchive = safeGet(() => registry?.unarchiveSession, undefined)
      if (typeof unarchive === 'function') {
        await Promise.resolve(unarchive.call(registry, sessionId)).catch(() => {})
      }
    }
    // Put the working directory back under its own name.
    if (renamedWorkdir !== undefined) {
      await fs.rename(renamedWorkdir.renamed, renamedWorkdir.original).catch(() => {
        warnings.push(`the working directory stays at ${renamedWorkdir.renamed}; rename it back manually`)
      })
    }
    if (depth === 0) {
      state.lastDelete = {
        at: Date.now(),
        sessionId,
        ok: false,
        code: safeGet(() => cause?.code, undefined),
        message: cause instanceof Error ? cause.message : String(cause),
        warnings,
      }
    }
    throw cause
  }

  // ---- 5. tell the rest of DSH the Session is gone ----------------------
  // `api-session/removed` is the shipped "a Session left the live Host registry"
  // notification. Every consumer that builds its own list —the browser's session
  // model above all —rebuilds from it, which is what stops a deleted
  // conversation from reappearing in the sidebar's "ungrouped" bucket purely
  // because the browser still had it cached. Without this, deleting a session
  // whose durable artifacts are gone still looks like "moved to ungrouped".
  removed.notified = false
  if (typeof ctx.emit === 'function') {
    let notifiedAll = true
    const noticeIds = officialIds === null ? [sessionId] : officialIds
    for (const id of noticeIds) {
      try {
        ctx.emit('api-session/removed', id)
      } catch (cause) {
        notifiedAll = false
        warnings.push(`the api-session/removed notification failed for ${id}: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
    }
    removed.notified = notifiedAll
  } else {
    warnings.push('ctx.emit is unavailable, so the browser was not told the session is gone')
  }

  // The one thing a third-party plugin cannot undo: a Session that is live in
  // this process stays in the in-memory store (`ctx.sessions`) until DSH
  // restarts, and the sidebar keeps listing it from there. There is no public
  // dispose for another owner's session, so report it instead of pretending.
  removed.stillInMemory = safeGet(() => sessions?.get(sessionId), undefined) !== undefined
  if (removed.stillInMemory) {
    warnings.push('this conversation is still held in DSH memory; restart DSH to drop it from the list entirely')
  }

  // ---- 6. verify -------------------------------------------------------
  const stillStored = safeGet(() => persistence?.stat(sessionId), undefined)
  const settled = stillStored === undefined ? undefined : await stillStored.catch(() => undefined)
  if (settled !== undefined) {
    warnings.push('the session still reports stored state after deletion; a live handle may have re-materialized it (reload or restart DSH)')
  }

  if (depth === 0) state.lastDelete = { at: Date.now(), sessionId, ok: true, removed, warnings }
  return { ok: true, sessionId, removed, warnings }
}

function codedError(code, message) {
  const error = new Error(message)
  error.code = code
  return error
}

/* ------------------------------------------------------------------ *
 * HTTP face
 * ------------------------------------------------------------------ */

async function readJsonBody(request) {
  if (typeof request.json === 'function') return await request.json()
  const chunks = []
  for await (const chunk of request) chunks.push(Buffer.from(chunk))
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim().length === 0) return {}
  return JSON.parse(text)
}

function sendJson(response, status, payload) {
  const body = JSON.stringify(payload)
  if (typeof response.writeHead === 'function') {
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(body),
      'cache-control': 'no-store',
    })
    response.end(body)
    return
  }
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.end(body)
}

function statusFor(code) {
  if (code === 'bad-session-id') return 400
  if (code === 'forbidden') return 403
  if (code === 'unknown-session') return 404
  if (code === 'session-running' || code === 'session-still-running') return 409
  if (code === 'delete-origin' || code === 'session-owned') return 409
  if (code === 'workspace-domain-unavailable' || code === 'stop-path-unavailable' || code === 'delete-unsupported') return 503
  return 500
}

/**
 * 0.3.0: `webServer.register` routes default to `auth: 'required'` (they used to be
 * open). These routes never relied on the login session — they carry their own
 * custom-header guard. Admit exactly the requests that present that header as
 * anonymous; everything else goes through the normal authentication. The handler
 * still enforces the header, so an anonymous admission grants nothing by itself.
 */
function routeAuth(request) {
  const headers = request?.headers
  if (headers === null || headers === undefined) return 'required'
  const value = typeof headers.get === 'function' ? headers.get(REQUIRED_HEADER) : headers[REQUIRED_HEADER]
  return typeof value === 'string' && value.length > 0 ? 'anonymous' : 'required'
}

function registerRoutes(ctx, state) {
  whenService(ctx, 'webServer', (webServer) => {
    if (state.routesRegistered) return
    state.routesRegistered = true

    const respond = (response, run) => {
      Promise.resolve()
        .then(run)
        .then((payload) => sendJson(response, 200, payload))
        .catch((cause) => {
          const code = (cause && cause.code) || 'delete-failed'
          const message = cause instanceof Error ? cause.message : String(cause)
          ctx.logger?.warn?.(`[${PACKAGE_NAME}] ${code}: ${message}`)
          sendJson(response, statusFor(code), { ok: false, code, message })
        })
    }

    const guard = (label, register) => {
      try {
        return register()
      } catch (cause) {
        ctx.logger?.warn?.(`[${PACKAGE_NAME}] could not register the ${label} route: ${cause instanceof Error ? cause.message : String(cause)}`)
        return undefined
      }
    }

    guard(
      'doctor',
      () =>
        ctx.effect(() =>
          webServer.register({
            kind: 'exact',
            path: `${ROUTE_PREFIX}/doctor`,
            // The diagnostic route has always been open (it only reads state).
            auth: 'anonymous',
            handler: (request, response) => respond(response, () => buildDoctorReport(ctx, state)),
          }),
        ),
    )

    guard(
      'delete',
      () =>
        ctx.effect(() =>
          webServer.register({
            kind: 'exact',
            path: `${ROUTE_PREFIX}/delete`,
            auth: routeAuth,
            handler: (request, response) =>
              respond(response, async () => {
                const header = safeGet(() => request.headers?.[REQUIRED_HEADER], undefined)
                if (typeof header !== 'string' || header.length === 0) {
                  throw codedError('forbidden', `missing ${REQUIRED_HEADER} header`)
                }
                const body = await readJsonBody(request)
                return await deleteConversation(ctx, state, body && body.sessionId, {
                  stopActivity: body?.stopActivity,
                  scope: body?.scope,
                  // 1.0.2: only the user's explicit choice (the dialog's "use legacy"
                  // button) allows the fallback after SessionAlreadyOwnedError.
                  allowLegacy: body?.allowLegacy === true,
                })
              }),
          }),
        ),
    )

    guard(
      'scope',
      () =>
        ctx.effect(() =>
          webServer.register({
            kind: 'exact',
            path: `${ROUTE_PREFIX}/scope`,
            auth: routeAuth,
            handler: (request, response) =>
              respond(response, async () => {
                const header = safeGet(() => request.headers?.[REQUIRED_HEADER], undefined)
                if (typeof header !== 'string' || header.length === 0) {
                  throw codedError('forbidden', `missing ${REQUIRED_HEADER} header`)
                }
                const body = await readJsonBody(request)
                const sessionId = body?.sessionId
                if (typeof sessionId !== 'string' || !SESSION_ID_PATTERN.test(sessionId)) {
                  throw codedError('bad-session-id', `refusing to inspect: "${String(sessionId)}" is not a well-formed session id`)
                }
                return { ok: true, ...(await buildScopeReport(ctx, state, sessionId)) }
              }),
          }),
        ),
    )

    guard(
      'client-status',
      () =>
        ctx.effect(() =>
          webServer.register({
            kind: 'exact',
            path: `${ROUTE_PREFIX}/client-status`,
            auth: routeAuth,
            handler: (request, response) =>
              respond(response, async () => {
                const header = safeGet(() => request.headers?.[REQUIRED_HEADER], undefined)
                if (typeof header !== 'string' || header.length === 0) {
                  throw codedError('forbidden', `missing ${REQUIRED_HEADER} header`)
                }
                const body = await readJsonBody(request)
                const primitives = body !== null && typeof body.primitives === 'object' && body.primitives !== null ? body.primitives : {}
                const report = {
                  at: Date.now(),
                  version: typeof body?.version === 'string' ? body.version : undefined,
                  contextMenus: body?.contextMenus === true,
                  dataAction: body?.dataAction === true,
                  icon: body?.icon === true,
                  dialog: body?.dialog === true,
                  primitives,
                  note: typeof body?.note === 'string' ? body.note : '',
                }
                state.clientStatus = report
                if (!report.dataAction || !report.dialog) {
                  ctx.logger?.warn?.(
                    `[${PACKAGE_NAME}] browser half reported incomplete wiring: ${JSON.stringify(report)}`,
                  )
                }
                return { ok: true, recorded: report }
              }),
          }),
        ),
    )

    guard(
      'empty-sessions',
      () =>
        ctx.effect(() =>
          webServer.register({
            kind: 'exact',
            path: `${ROUTE_PREFIX}/empty-sessions`,
            auth: routeAuth,
            handler: (request, response) =>
              respond(response, async () => {
                const header = safeGet(() => request.headers?.[REQUIRED_HEADER], undefined)
                if (typeof header !== 'string' || header.length === 0) {
                  throw codedError('forbidden', `missing ${REQUIRED_HEADER} header`)
                }
                const report = await findEmptySessions(ctx, state)
                if (!report.available) throw codedError('empty-scan-unavailable', report.reason)
                return { ok: true, ...report }
              }),
          }),
        ),
    )

    guard(
      'empty-sessions/clean',
      () =>
        ctx.effect(() =>
          webServer.register({
            kind: 'exact',
            path: `${ROUTE_PREFIX}/empty-sessions/clean`,
            auth: routeAuth,
            handler: (request, response) =>
              respond(response, async () => {
                const header = safeGet(() => request.headers?.[REQUIRED_HEADER], undefined)
                if (typeof header !== 'string' || header.length === 0) {
                  throw codedError('forbidden', `missing ${REQUIRED_HEADER} header`)
                }
                const result = await cleanEmptySessions(ctx, state)
                if (!result.ok) throw codedError(result.code, result.message)
                return result
              }),
          }),
        ),
    )

    ctx.logger?.info?.(
      `[${PACKAGE_NAME}] routes ready: GET ${ROUTE_PREFIX}/doctor, POST ${ROUTE_PREFIX}/delete, POST ${ROUTE_PREFIX}/scope, POST ${ROUTE_PREFIX}/client-status, POST ${ROUTE_PREFIX}/empty-sessions, POST ${ROUTE_PREFIX}/empty-sessions/clean`,
    )
  })
}

/* ------------------------------------------------------------------ *
 * Plugin
 * ------------------------------------------------------------------ */

/**
 * Publish the adaptation runbook as a runtime skill, so "how to re-adapt this
 * plugin after a DSH upgrade" is available in every Session rather than only in
 * the checkout. A file-based skill with the same name (project- or user-scoped)
 * outranks this one and is the fallback when the plugin cannot load at all.
 */
function registerAdaptationSkill(ctx) {
  whenService(ctx, 'skills', (skills) => {
    if (typeof skills.register !== 'function') return
    let markdown
    try {
      markdown = require('node:fs').readFileSync(
        path.join(__dirname, '..', 'skill', `${PACKAGE_NAME}`, 'SKILL.md'),
        'utf8',
      )
    } catch {
      return
    }
    // Providers parse frontmatter themselves; a runtime registration takes the body,
    // and its routing text comes from the same frontmatter so the two cannot drift.
    const frontmatterMatch = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(markdown)
    const frontmatter = frontmatterMatch === null ? '' : frontmatterMatch[1]
    const body = frontmatterMatch === null ? markdown : markdown.slice(frontmatterMatch[0].length)
    const descriptionMatch = /^description:\s*(.+)$/m.exec(frontmatter)
    const description = descriptionMatch === null ? PACKAGE_NAME : descriptionMatch[1].trim()
    try {
      ctx.effect(() =>
        skills.register({
          name: PACKAGE_NAME,
          description,
          // `source` is part of SkillRegistration (SkillDefinition extends SkillSummary)
          // and DSH validates it when the skill is loaded: omitting it surfaces as
          // `loaded skill "<name>" source must be a string`. 'runtime' is the canonical
          // bucket for a same-process contribution like this one.
          source: 'runtime',
          content: body,
        }),
      )
      ctx.logger?.info?.(`[${PACKAGE_NAME}] adaptation skill registered`)
    } catch (cause) {
      ctx.logger?.warn?.(`[${PACKAGE_NAME}] adaptation skill not registered: ${String(cause)}`)
    }
  })
}

function apply(ctx) {
  const dshHome = resolveDshHome(ctx)
  const state = {
    dshHome,
    sessionsRoots: [path.join(dshHome, 'sessions')],
    layoutVerified: false,
    routesRegistered: false,
    /** Last `POST /client-status` body: what the browser half wired, or undefined. */
    clientStatus: undefined,
    /** sessionId -> { at, key, value }: the produced/owned file split, TTL 60 s. */
    scopeAccounting: new Map(),
  }

  resolveSessionsRoots(ctx, dshHome)
    .then((roots) => {
      state.sessionsRoots = roots
    })
    .then(() => buildDoctorReport(ctx, state))
    .then((report) => {
      if (report.requiredFailures.length > 0) {
        ctx.logger?.warn?.(
          `[${PACKAGE_NAME}] ${VERSION} needs adaptation for this DSH build —missing: ${report.requiredFailures.join(', ')}. ` +
            `GET ${ROUTE_PREFIX}/doctor and the dsh-plugin-delete-conversation skill explain what to change.`,
        )
      } else {
        ctx.logger?.info?.(`[${PACKAGE_NAME}] ${VERSION} ready (dshHome=${dshHome})`)
      }
    })
    .catch((cause) => {
      ctx.logger?.warn?.(`[${PACKAGE_NAME}] startup self-check failed: ${String(cause)}`)
    })

  registerRoutes(ctx, state)
  registerAdaptationSkill(ctx)
}

/**
 * CommonJS exports in the most interoperable form: plain `exports.X = value`
 * assignments are picked up as named exports by cjs-module-lexer, so the module
 * behaves the same whether the loader reads `module.exports`, `mod.default`, or
 * `mod.apply`.
 */
exports.name = PACKAGE_NAME
exports.apply = apply
/** Exported for the adaptation workflow: call these from a host-side test or REPL. */
exports.deleteConversation = deleteConversation
exports.buildScopeReport = buildScopeReport
exports.buildDoctorReport = buildDoctorReport
exports.registerAdaptationSkill = registerAdaptationSkill
exports.scanOrphanProjcache = scanOrphanProjcache
exports.cleanOrphanProjcache = cleanOrphanProjcache
exports.findEmptySessions = findEmptySessions
exports.cleanEmptySessions = cleanEmptySessions
