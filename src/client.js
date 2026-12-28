/**
 * dsh-plugin-delete-conversation — Client half (browser bundle).
 *
 * This file is NOT compiled. DSH serves the bytes of `exports["./client"]` to the
 * browser, where the shell's lazy-CJS module table executes it: running the script
 * only registers the factory below; the factory runs at materialization with a
 * `require` bound to the frozen platform module table.
 *
 * TWO REGISTRATION PATHS, ONE ROW
 *   - DSH 0.2.2 moved the built-in Session actions to the data-driven context menu
 *     service (`ctx.contextMenus`) and re-labelled the old component slot
 *     `sidebar.workspaces.session.menu.item` as "legacy external rows, rendered
 *     before the built-in Archive action". This plugin therefore registers a
 *     **data action** for the `session` target (danger styling, last position, icon
 *     through the keyed `contextMenu.icon` slot) and keeps the legacy component row
 *     only as a fallback for a build without the service. The legacy row renders
 *     nothing while the data action is active, so the menu never shows two rows.
 *   - Selecting the action opens a confirmation dialog registered into
 *     `shell.overlay`. The dialog uses the shipped `Modal` + `Button` primitives
 *     when this build exposes them and otherwise renders its own minimal overlay, so
 *     the confirmation exists in every build — the primitives only decide how it
 *     looks.
 *
 * COMPONENT DETECTION
 *   React components are often `forwardRef`/`memo` objects, not functions, so every
 *   optional primitive is detected by truthiness. A `typeof x === 'function'` test
 *   silently disables the dialog on a build that exposes those objects.
 *
 * REPORTING
 *   After wiring, the client posts what it registered to this plugin's own
 *   `/client-status` route, so `GET /doctor` reports the browser half too instead of
 *   only the host seams.
 *
 * Seams used: client `slots`, `contextMenus.register`, the keyed slots
 * `contextMenu.icon` and `shell.overlay`, the `session` context-menu target, and
 * `MenuItemButton` / `IconTrashOutlineRegular` / `Modal` / `Button`. All are
 * recorded in `../compat/expected-surface.json`.
 */

window.__ModuleLoader__.load({
  id: 'dsh-plugin-delete-conversation',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    var React = require('react')
    // Guards: a build that stops exposing the primitives degrades appearance only.
    var primitives = null
    try {
      primitives = require('@deepseek-ai/dsh-client-ui-primitives') || null
    } catch (error) {
      primitives = null
    }
    // Truthiness, never typeof: forwardRef/memo exports are objects.
    var MenuItemButton = primitives ? primitives.MenuItemButton || null : null
    var Modal = primitives ? primitives.Modal || null : null
    var Button = primitives ? primitives.Button || null : null
    var TrashIcon = primitives ? primitives.IconTrashOutlineRegular || null : null
    /**
     * 1.0.6: broom for the "clean up empty sessions" action. Hand-drawn on the
     * shipped 16px outline grid (16 viewBox, 1.1px stroke, currentColor) so it
     * keeps the same weight as the theme's product icons at the 14px menu size.
     * The collar connects the handle to the fan-shaped bristle head; two
     * full-length bristles keep the head legible without crowding it.
     */
    var BROOM_PATHS = [
      'M14 1.4L8.8 8.2',
      'M7.881 7.281L9.719 9.119L8.8 10.038L6.962 8.2Z',
      'M6.962 8.2L8.8 10.038L7.457 15.2L1.8 9.543Z',
      'M7.575 8.813L3.685 11.429',
      'M8.187 9.425L5.572 13.314',
    ]
    var BroomGlyph = function BroomGlyph() {
      return React.createElement(
        'svg',
        {
          width: 14,
          height: 14,
          viewBox: '0 0 16 16',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.1,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': 'true',
          focusable: 'false',
        },
        BROOM_PATHS.map(function (d, index) {
          return React.createElement('path', {
            key: index,
            vectorEffect: 'non-scaling-stroke',
            d: d,
          })
        }),
      )
    }

    var ROUTE = '/dsh-plugin-delete-conversation'
    var REQUEST_HEADERS = {
      'content-type': 'application/json',
      'x-dsh-plugin-delete-conversation': '1',
    }
    var CONTRIBUTION_ID = 'delete-conversation'
    var ACTION_ID = 'delete-session'
    /** After every shipped Session action. */
    var ACTION_ORDER = 900
    var ICON_KEY = 'dsh-plugin-delete-conversation.delete'
    var CLEAN_ICON_KEY = 'dsh-plugin-delete-conversation.clean-empty'
    var OVERLAY_ID = 'delete-conversation-confirm'
    var LEGACY_SLOT = 'sidebar.workspaces.session.menu.item'
    var LEGACY_ROW_ORDER = 500
    var STYLE_ID = 'dsh-plugin-delete-conversation/row.css'
    var VERSION = '1.0.6'
    // Only the legacy fallback row and the self-rendered dialog use this; values
    // mirror the shipped Menu.module.css row and the theme's danger tokens.
    var CSS =
      '.dsh-delete-conversation-row{display:flex;align-items:center;gap:8px;box-sizing:border-box;width:100%;min-height:30px;padding:4px 8px;border:0;border-radius:var(--dsw-radius-md,6px);background:transparent;font:inherit;font-size:13px;line-height:20px;text-align:left;cursor:pointer;color:var(--dsw-alias-state-error-primary,#e5534b)}' +
      '.dsh-delete-conversation-row:hover:not(:disabled),.dsh-delete-conversation-row:focus-visible:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-danger,rgba(229,83,75,.12));outline:none}' +
      '.dsh-delete-conversation-row:disabled{opacity:.4;cursor:not-allowed}' +
      '.dsh-delete-conversation-icon{display:inline-flex;flex:none;width:14px;height:14px;align-items:center;justify-content:center}' +
      '.dsh-delete-conversation-icon svg{width:14px;height:14px}' +
      '.dsh-delete-conversation-hint{display:block;white-space:normal;font-size:11px;line-height:15px;opacity:.8;color:var(--dsw-alias-label-caption,inherit)}' +
      '.dsh-delete-conversation-scrim{position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.42)}' +
      '.dsh-delete-conversation-card{box-sizing:border-box;width:min(460px,calc(100vw - 32px));padding:18px;border-radius:12px;background:var(--dsw-alias-bg-primary,#fff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:0 12px 32px rgba(0,0,0,.28);font-size:13px;line-height:20px}' +
      '.dsh-delete-conversation-card h2{margin:0 0 8px;font-size:15px;line-height:22px;font-weight:600}' +
      '.dsh-delete-conversation-card p{margin:0 0 14px;white-space:normal}' +
      '.dsh-delete-conversation-card .dsh-delete-conversation-actions{display:flex;gap:8px;justify-content:flex-end}' +
      '.dsh-delete-conversation-card button{padding:4px 12px;border:1px solid var(--dsw-alias-border-l3,#d0d7de);border-radius:8px;background:transparent;color:inherit;font:inherit;cursor:pointer}' +
      '.dsh-delete-conversation-card button:disabled{opacity:.5;cursor:not-allowed}' +
      '.dsh-delete-conversation-card .dsh-delete-conversation-danger{color:var(--dsw-alias-state-error-primary,#e5534b);border-color:currentColor}' +
      '.dsh-delete-conversation-card .dsh-delete-conversation-failure{margin:0 0 10px;color:var(--dsw-alias-state-error-primary,#e5534b)}' +
      // C: the shipped Modal has overflow:hidden and no max-height ("consumers cap
      // growth with max-height: 100%"). Cap the dialog, and let OUR content column
      // scroll so the product's footer (取消 / 删除) always stays in the viewport.
      '.dsh-delete-conversation-dialog{max-height:100%}' +
      // Let the flex column actually shrink: dialog (max-height:100%, overflow hidden)
      // → .content (our contentClassName, min-height:0) → the Modal .body holding our
      // scroll column (min-height:0 + overflow hidden, matched with :has) → scroll.
      // Without these the content is taller than the capped dialog and the footer
      // is clipped away (overflow:hidden), which is exactly what happened at 0.3.3.
      '.dsh-delete-conversation-content{min-height:0}' +
      '.dsh-delete-conversation-content > div:has(> .dsh-delete-conversation-scroll){min-height:0;overflow:hidden;flex:0 1 auto}' +
      '.dsh-delete-conversation-scroll{overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;max-height:calc(100vh - 280px);min-height:0;flex:1 1 auto;padding-right:2px}' +
      // the self-rendered fallback dialog: one card, cap it and scroll inside it.
      '.dsh-delete-conversation-card{max-height:calc(100vh - 32px);overflow-y:auto}'

    /* ---------------------------------------------------------------- *
     * helpers
     * ---------------------------------------------------------------- */

    /** Resolve a service now, or as soon as it appears. */
    function whenService(ctx, name, whenReady) {
      var service = ctx.get(name)
      if (service !== undefined) {
        whenReady(service)
        return
      }
      if (typeof ctx.inject === 'function') {
        try {
          ctx.inject([name], function (scoped) {
            var ready = scoped.get(name)
            if (ready !== undefined) whenReady(ready)
          })
          return
        } catch (error) {
          /* fall through to polling */
        }
      }
      var attempts = 0
      var interval = setInterval(function () {
        attempts += 1
        var late = ctx.get(name)
        if (late !== undefined) {
          clearInterval(interval)
          whenReady(late)
        } else if (attempts > 80) {
          clearInterval(interval)
        }
      }, 250)
      ctx.effect(function () {
        return function () {
          clearInterval(interval)
        }
      })
    }

    /** A bare `getSnapshot`/`subscribe` source for the renderer's hook props. */
    function createSource(initial) {
      var value = initial
      var listeners = new Set()
      return {
        getSnapshot: function () {
          return value
        },
        subscribe: function (listener) {
          listeners.add(listener)
          return function () {
            listeners.delete(listener)
          }
        },
        set: function (next) {
          if (Object.is(next, value)) return
          value = next
          listeners.forEach(function (listener) {
            try {
              listener()
            } catch (error) {
              /* a listener must not break the setter */
            }
          })
        },
      }
    }

    /**
     * A stable subscription hook for one of this plugin's sources. React 18's
     * useSyncExternalStore is the canonical path; the state+effect fallback keeps an
     * older renderer working. The branch is chosen once at load, so the hook order
     * inside either implementation never changes.
     */
    var useSource =
      typeof React.useSyncExternalStore === 'function'
        ? function (source) {
            return React.useSyncExternalStore(source.subscribe, source.getSnapshot, source.getSnapshot)
          }
        : function (source) {
            var pair = React.useState(source.getSnapshot())
            React.useEffect(function () {
              return source.subscribe(function () {
                pair[1](source.getSnapshot())
              })
            }, [source])
            return pair[0]
          }

    function localeId(ctx) {
      var candidates = []
      try {
        var locale = ctx.get('locale')
        if (locale !== undefined) {
          var snapshot = typeof locale.getSnapshot === 'function' ? locale.getSnapshot() : undefined
          var current = typeof locale.getLocale === 'function' ? locale.getLocale() : undefined
          if (snapshot) candidates.push(snapshot.id, snapshot.locale, snapshot.current)
          if (current) candidates.push(current.id, current.locale)
        }
      } catch (error) {
        /* ignore */
      }
      if (typeof navigator !== 'undefined') candidates.push(navigator.language)
      if (typeof document !== 'undefined' && document.documentElement) {
        candidates.push(document.documentElement.lang)
      }
      for (var index = 0; index < candidates.length; index += 1) {
        if (typeof candidates[index] === 'string' && candidates[index].length > 0) return candidates[index]
      }
      return ''
    }

    /**
     * Read the labels for the active locale. Called per resolve/render rather than
     * cached at apply time, so switching the UI language updates the row.
     */
    function labels(ctx) {
      var id = String(localeId(ctx)).toLowerCase()
      var chinese = id === '' || id.indexOf('zh') === 0
      if (chinese) {
        return {
          menu: '删除会话',
          confirmTitle: '删除会话',
          confirmDescription: function (title) {
            return '「' + title + '」的日志、投影缓存与工作区归属都会被永久删除，无法恢复；若它创建过工作树，干净的工作树会被一并清理（分支保留）。'
          },
          confirm: '删除',
          cancel: '取消',
          close: '关闭',
          busy: '正在删除…',
          failed: '删除失败',
          deleted: '已删除会话',
          restartHint: '该会话仍在 DSH 内存中，重启 DSH 后从列表消失',
          busyMenu: '正在删除…',
          dialogFailed: '确认框渲染失败',
          scopeTitle: '删除范围',
          scopeSession: '会话数据（必选）',
          scopeSessionDetail: '事件日志、投影缓存、列表归属（含子会话与 side 会话）',
          scopeWorkdir: '工作目录',
          scopeProduced: '产出文件',
          scopeIncluded: '已包含在工作目录里',
          scopeLoading: '正在读取会话信息…',
          scopeEntries: function (count) {
            return count + ' 项'
          },
          scopeGroupDetail: function (count, bytes) {
            return count + ' 个' + (bytes ? ' · ' + bytes : '')
          },
          scopeProducedAll: function (total) {
            return '共 ' + total + ' 个'
          },
          scopeProducedSelected: function (selected, total) {
            return '已选 ' + selected + ' / 共 ' + total + ' 个'
          },
          scopeWorkdirOwned: function (total, exclusive, shared) {
            return '本会话文件 ' + total + ' 个（独占 ' + exclusive + ' · 共用 ' + shared + '）'
          },
          scopeWorkdirHint: '整目录删除已禁用；请用「过程文件 / 成果」只删本会话的文件',
          scopeSharedList: function (count) {
            return '查看是哪些会话（' + count + '）'
          },
          scopeProducedNote: '被其它会话引用的文件会保留',
          scopeDeliverables: '成果',
          scopeProcess: '过程文件',
          scopeProducedNone: '会话记录里没有可解析的写入路径',
          scopeProducedUnavailable: '无法读取会话记录',
          scopeOther: '其他',
          scopeOtherDetail: function (attachments, bytes, schedules) {
            return (
              '会话附件 ' +
              attachments +
              ' 个' +
              (bytes ? '（' + bytes + '）' : '') +
              ' · 定时任务 ' +
              schedules +
              ' 个'
            )
          },
          scopeOtherEmpty: '没有其他残留',
          scopeOtherNote: '只删除未被其它会话引用的附件；子会话与 side 会话会随会话数据一起删除',
          scopeOrphans: '孤儿缓存',
          scopeOrphansDetail: function (count, bytes) {
            return count + ' 条' + (bytes ? '（' + bytes + '）' : '') + ' · 已删除会话残留的投影缓存记录'
          },
          scopeError: '读取删除范围失败：',
          scopeOneShot: '会话数据必删；未勾选的范围会留在磁盘上，之后需要手动删除（本会话删除后无法再通过本插件处理）',
          ownedChoice:
            '官方删除被拒绝了：这个会话还开在界面里（仍持有活跃写句柄）。可以点「取消」，重启 DSH 后不要打开它再从侧栏删除 → 走官方路径；或者用旧流程删除（删完需要重启才会从列表里消失）。',
          ownedLegacy: '用旧流程删除',
          cleanEmptyMenu: function (count) {
            return '清理空会话（' + count + '）'
          },
          cleanupTitle: '清理空会话',
          cleanupDesc: function (count, bytes) {
            return '找到 ' + count + ' 个从没发过消息的空会话' + (bytes ? '（' + bytes + '）' : '') + '。删除后无法恢复。'
          },
          cleanupConfirm: function (count) {
            return '删除 ' + count + ' 个'
          },
          cleanupNone: '没有空会话',
          cleanupDone: function (count) {
            return '已清理 ' + count + ' 个空会话'
          },
          cleanupListMore: function (shown, total) {
            return '… 还有 ' + (total - shown) + ' 条未显示'
          },
          cleanupLiveNote: function (count) {
            return '其中 ' + count + ' 个还开在内存里（刚新建）：会用旧流程删除，删完需要重启 DSH 才会从列表消失。'
          },
          cleanupLiveTag: '刚新建',
          blockedNoCwd: '该会话没有记录工作目录',
          blockedMissing: '工作目录不存在或已被删除',
          blockedRoot: '拒绝删除文件系统根目录',
          blockedHome: '拒绝删除用户主目录',
          blockedDshHome: '拒绝删除 DSH 数据目录',
          blockedInstall: '拒绝删除 DSH 安装目录',
          blockedShared: function (count) {
            return '该目录还被另外' + count + '个会话使用，删除会破坏它们，整目录删除已禁用'
          },
          deletedWithDir: '已删除会话与工作目录',
          armed: '再次点击确认删除',
          idle: '删除会话',
        }
      }
      return {
        menu: 'Delete session',
        confirmTitle: 'Delete session',
        confirmDescription: function (title) {
          return 'The log, projection cache and workspace membership of “' + title + '” are deleted permanently and cannot be restored. A clean worktree created by this session is removed too (its branch is kept).'
        },
        confirm: 'Delete',
        cancel: 'Cancel',
        close: 'Close',
        busy: 'Deleting…',
        failed: 'Delete failed',
        deleted: 'Session deleted',
        restartHint: 'Still held in DSH memory; restart DSH to drop it from the list',
        busyMenu: 'Deleting…',
        dialogFailed: 'The confirmation dialog failed to render',
        scopeTitle: 'Delete scope',
        scopeSession: 'Session data (required)',
        scopeSessionDetail: 'event log, projection cache, list membership (subagent and side sessions included)',
        scopeWorkdir: 'Working directory',
        scopeProduced: 'Produced files',
        scopeIncluded: 'Included in the working directory',
        scopeLoading: 'Reading session info…',
        scopeEntries: function (count) {
          return count + ' entries'
        },
        scopeGroupDetail: function (count, bytes) {
          return count + (bytes ? ' · ' + bytes : '')
        },
        scopeProducedAll: function (total) {
          return total + ' file(s)'
        },
        scopeProducedSelected: function (selected, total) {
          return selected + ' of ' + total + ' selected'
        },
        scopeWorkdirOwned: function (total, exclusive, shared) {
          return 'This session owns ' + total + ' file(s): ' + exclusive + ' exclusive, ' + shared + ' shared'
        },
        scopeWorkdirHint: 'Deleting the whole directory is disabled; use the file groups to remove only this session’s files',
        scopeSharedList: function (count) {
          return 'Show the sessions (' + count + ')'
        },
        scopeProducedNote: 'Files another session references are kept',
        scopeDeliverables: 'Deliverables',
        scopeProcess: 'Working files',
        scopeProducedNone: 'The session log names no writable file paths',
        scopeProducedUnavailable: 'The session log could not be read',
        scopeOther: 'Other',
        scopeOtherDetail: function (attachments, bytes, schedules) {
          return (
            'attachment objects: ' +
            attachments +
            (bytes ? ' (' + bytes + ')' : '') +
            ' · scheduled tasks: ' +
            schedules
          )
        },
        scopeOtherEmpty: 'No other leftovers',
        scopeOtherNote: 'Only attachment objects no other session references are removed; subagent and side sessions are deleted together with the session data',
        scopeOrphans: 'Orphan caches',
        scopeOrphansDetail: function (count, bytes) {
          return count + (bytes ? ' (' + bytes + ')' : '') + ' · projection-cache records left by deleted sessions'
        },
        scopeError: 'Could not read the delete scope: ',
        scopeOneShot: 'Session data is always deleted; unchecked scopes stay on disk and must be removed manually afterwards (this plugin cannot reach them once the session is gone)',
        ownedChoice:
          'The shipped deletion refused: this conversation is still open and holds an active write handle. Cancel, restart DSH, do not open it, then delete again to use the shipped path — or delete with the legacy flow (a restart is needed before it leaves the list).',
        ownedLegacy: 'Use the legacy flow',
        cleanEmptyMenu: function (count) {
          return 'Clean up empty sessions (' + count + ')'
        },
        cleanupTitle: 'Clean up empty sessions',
        cleanupDesc: function (count, bytes) {
          return 'Found ' + count + ' empty session(s) that never received a message' + (bytes ? ' (' + bytes + ')' : '') + '. Deleting them cannot be undone.'
        },
        cleanupConfirm: function (count) {
          return 'Delete ' + count
        },
        cleanupNone: 'No empty sessions',
        cleanupDone: function (count) {
          return 'Cleaned ' + count + ' empty session(s)'
        },
        cleanupListMore: function (shown, total) {
          return '… ' + (total - shown) + ' more not shown'
        },
        cleanupLiveNote: function (count) {
          return count + ' of them are still live (just created): they use the legacy flow and need a DSH restart to leave the list.'
        },
        cleanupLiveTag: 'just created',
        blockedNoCwd: 'This session records no working directory',
        blockedMissing: 'The working directory does not exist',
        blockedRoot: 'Refusing to delete a filesystem root',
        blockedHome: 'Refusing to delete the user home directory',
        blockedDshHome: 'Refusing to delete the DSH data directory',
        blockedInstall: 'Refusing to delete the DSH installation directory',
        blockedShared: function (count) {
          return 'This directory is still used by ' + count + ' other session(s); deleting it would destroy them. Whole-directory deletion is disabled.'
        },
        deletedWithDir: 'Session and working directory deleted',
        armed: 'Click again to confirm',
        idle: 'Delete session',
      }
    }

    /**
     * Inject the stylesheet, and REFRESH it when this bundle is hot-reloaded: the
     * old tag survives a module reload, so returning early on an existing tag left
     * freshly added rules (the dialog scroll cap) out of the page.
     */
    function ensureStyles() {
      if (typeof document === 'undefined' || !document.head) return
      var existing = document.querySelector('style[data-plugin-css=' + JSON.stringify(STYLE_ID) + ']')
      if (existing !== null) {
        if (existing.textContent !== CSS) existing.textContent = CSS
        return
      }
      var tag = document.createElement('style')
      tag.dataset.plugin = 'dsh-plugin-delete-conversation'
      tag.dataset.pluginCss = STYLE_ID
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    function postJson(path, body) {
      return fetch(ROUTE + path, {
        method: 'POST',
        headers: REQUEST_HEADERS,
        body: JSON.stringify(body),
      }).then(
        function (response) {
          return response.json().then(
            function (payload) {
              return { status: response.status, payload: payload }
            },
            function () {
              return { status: response.status, payload: null }
            },
          )
        },
        function (error) {
          return { status: 0, payload: null, transport: String((error && error.message) || error) }
        },
      )
    }

    var postDelete = function (sessionId) {
      return postJson('/delete', { sessionId: sessionId })
    }

    function failureReason(result) {
      if (result.transport !== undefined) return result.transport
      var reason = (result.payload && result.payload.message) || 'HTTP ' + result.status
      if (result.status === 404 || result.status === 405 || result.payload === null) {
        reason += ' — the Host route is not answering; check ' + ROUTE + '/doctor'
      }
      return reason
    }

    /* ---------------------------------------------------------------- *
     * confirmation dialog (shell.overlay)
     * ---------------------------------------------------------------- */

    function formatBytes(bytes) {
      if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return ''
      if (bytes < 1024) return bytes + ' B'
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
      if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
      return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB'
    }

    /** Localized text for a host-side workdir refusal code. */
    function blockedText(text, report) {
      const blocked = report && report.workdir ? report.workdir.blocked : null
      if (blocked === null || blocked === undefined) return ''
      const code = blocked.code
      if (code === 'no-cwd') return text.blockedNoCwd
      if (code === 'missing') return text.blockedMissing
      if (code === 'filesystem-root') return text.blockedRoot
      if (code === 'home-directory') return text.blockedHome
      if (code === 'dsh-home' || code === 'inside-dsh-home') return text.blockedDshHome
      if (code === 'install-directory') return text.blockedInstall
      if (code === 'shared') {
        // Count only — the old inline list of 60+ session ids made the dialog
        // taller than the viewport. The full list is still in the /scope JSON.
        const others = Array.isArray(blocked.otherSessions) ? blocked.otherSessions : []
        return text.blockedShared(others.length)
      }
      return blocked.message || ''
    }

    function makeConfirmDialog(ctx, sources) {
      return function DeleteConversationDialog(props) {
        // Subscribe to this plugin's own sources with React's canonical hook instead
        // of relying on the renderer's `inject.hooks` → `usePending` convention, so
        // the dialog re-renders on a click even if that binding changes.
        // Every hook runs on every render, BEFORE the early return: calling a hook
        // only once a request exists changes the hook order between renders, and
        // React then throws on the very click that opens the dialog, which looks
        // exactly like "nothing happened".
        var request = useSource(sources.pending)
        var phase = useSource(sources.status)
        var note = useSource(sources.message)
        var scope = useSource(sources.scope)
        var scopeLoading = useSource(sources.scopeLoading)
        var scopeError = useSource(sources.scopeError)
        var choice = useSource(sources.choice)
        var owned = useSource(sources.owned)
        var cleanup = useSource(sources.cleanup)
        // 1.0.3: the "clean up empty sessions" dialog (independent of a delete request).
        if (cleanup !== null) {
          var cleanupText = labels(ctx)
          var cleanupItems = Array.isArray(cleanup.items) ? cleanup.items : []
          var cleanupShown = cleanupItems.slice(0, 30)
          var cleanupLiveCount = cleanupItems.filter(function (item) {
            return item.live === true
          }).length
          var cleanupDesc =
            cleanupText.cleanupDesc(cleanup.count, formatBytes(cleanup.bytes || 0)) +
            (cleanupLiveCount > 0 ? ' ' + cleanupText.cleanupLiveNote(cleanupLiveCount) : '')
          var cleanupList = React.createElement(
            'div',
            {
              key: 'cleanup-list',
              style: { maxHeight: '220px', overflowY: 'auto', marginTop: '6px', fontSize: '11px', lineHeight: '16px', opacity: 0.85 },
            },
            cleanupShown
              .map(function (item) {
                return React.createElement(
                  'div',
                  { key: item.id, style: { wordBreak: 'break-all' } },
                  item.id +
                    (item.cwd ? ' · ' + item.cwd : '') +
                    (item.createdAt ? ' · ' + new Date(item.createdAt).toLocaleString() : '') +
                    (item.live === true ? ' · ' + cleanupText.cleanupLiveTag : ''),
                )
              })
              .concat(
                cleanupItems.length > cleanupShown.length
                  ? [
                      React.createElement(
                        'div',
                        { key: 'more' },
                        cleanupText.cleanupListMore(cleanupShown.length, cleanupItems.length),
                      ),
                    ]
                  : [],
              ),
          )
          if (Modal !== null && Button !== null) {
            return React.createElement(
              Modal,
              {
                open: true,
                onClose: props.cancelCleanup,
                closeLabel: cleanupText.close,
                title: cleanupText.cleanupTitle,
                description: cleanupDesc,
                footer: React.createElement('div', { style: { display: 'flex', gap: '8px', justifyContent: 'flex-end' } }, [
                  React.createElement(Button, { key: 'cancel', variant: 'outline', onClick: props.cancelCleanup }, cleanupText.cancel),
                  React.createElement(
                    Button,
                    { key: 'go', variant: 'outline', onClick: props.confirmCleanup },
                    cleanupText.cleanupConfirm(cleanup.count),
                  ),
                ]),
              },
              cleanupList,
            )
          }
          return React.createElement(
            'div',
            { className: 'dsh-delete-conversation-scrim', role: 'presentation', onClick: props.cancelCleanup },
            React.createElement(
              'div',
              {
                className: 'dsh-delete-conversation-card',
                role: 'dialog',
                'aria-modal': 'true',
                'aria-label': cleanupText.cleanupTitle,
                onClick: function (event) {
                  if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
                },
              },
              [
                React.createElement('h2', { key: 'title' }, cleanupText.cleanupTitle),
                React.createElement('p', { key: 'desc' }, cleanupDesc),
                cleanupList,
                React.createElement('div', { key: 'actions', className: 'dsh-delete-conversation-actions' }, [
                  React.createElement('button', { key: 'cancel', type: 'button', onClick: props.cancelCleanup }, cleanupText.cancel),
                  React.createElement(
                    'button',
                    { key: 'go', type: 'button', className: 'dsh-delete-conversation-danger', onClick: props.confirmCleanup },
                    cleanupText.cleanupConfirm(cleanup.count),
                  ),
                ]),
              ],
            ),
          )
        }
        if (request === null) return null

        var text = labels(ctx)
        var busy = phase === 'busy'
        var workdir = scope !== null && typeof scope === 'object' ? scope.workdir : null
        var blocked = workdir !== null && workdir !== undefined ? workdir.blocked : null
        var canWorkdir = workdir !== null && workdir !== undefined && workdir.exists === true && blocked === null
        var produced = scope !== null && typeof scope === 'object' ? scope.producedFiles : null
        var canProduced = produced !== null && produced !== undefined && produced.state === 'listed'
        var withDir = canWorkdir && choice.workingDirectory === true
        var withFiles = canProduced && !withDir && choice.producedFiles === true
        var set = function (patch) {
          props.setChoice(
            Object.assign(
              {
                workingDirectory: false,
                producedGroups: { deliverable: false, process: false },
                extras: false,
                orphans: false,
              },
              choice,
              patch,
            ),
          )
        }

        var rows = []
        // 1. session data — always included
        rows.push(
          React.createElement(
            'label',
            { key: 'session-data', style: { display: 'flex', gap: '8px', alignItems: 'flex-start', padding: '4px 0' } },
            [
              React.createElement('input', {
                key: 'box',
                type: 'checkbox',
                checked: true,
                disabled: true,
                readOnly: true,
                style: { marginTop: '2px' },
              }),
              React.createElement('span', { key: 'copy', style: { display: 'block', fontSize: '13px', lineHeight: '20px' } }, [
                React.createElement('span', { key: 'label' }, text.scopeSession),
                React.createElement(
                  'span',
                  { key: 'detail', style: { display: 'block', fontSize: '11px', lineHeight: '16px', opacity: 0.75 } },
                  text.scopeSessionDetail +
                    (scope !== null && typeof scope === 'object' && typeof scope.logBytes === 'number'
                      ? ' · ' + formatBytes(scope.logBytes)
                      : ''),
                ),
              ]),
            ],
          ),
        )
        // 2. working directory
        rows.push(
          React.createElement(
            'label',
            {
              key: 'workdir',
              style: {
                display: 'flex',
                gap: '8px',
                alignItems: 'flex-start',
                padding: '4px 0',
                cursor: canWorkdir && !busy ? 'pointer' : 'not-allowed',
                opacity: canWorkdir ? 1 : 0.6,
              },
            },
            [
              React.createElement('input', {
                key: 'box',
                type: 'checkbox',
                checked: withDir,
                disabled: !canWorkdir || busy,
                onChange: function () {
                  set({ workingDirectory: !withDir })
                },
                style: { marginTop: '2px' },
              }),
              React.createElement('span', { key: 'copy', style: { display: 'block', fontSize: '13px', lineHeight: '20px', flex: 1 } }, [
                React.createElement('span', { key: 'label' }, text.scopeWorkdir),
                React.createElement(
                  'span',
                  { key: 'detail', style: { display: 'block', fontSize: '11px', lineHeight: '16px', opacity: 0.75, wordBreak: 'break-all' } },
                  workdir !== null && workdir !== undefined && typeof workdir.path === 'string'
                    ? workdir.path +
                      (workdir.exists
                        ? ' · ' + text.scopeEntries(workdir.entries) + (typeof workdir.bytes === 'number' ? ' · ' + formatBytes(workdir.bytes) : '')
                        : '')
                    : scopeLoading
                      ? text.scopeLoading
                      : '',
                ),
                blocked !== null && blocked !== undefined
                  ? React.createElement(
                      'span',
                      { key: 'blocked', style: { display: 'block', fontSize: '11px', lineHeight: '16px', color: 'var(--dsw-alias-state-error-primary, #e5534b)' } },
                      blockedText(text, scope),
                    )
                  : null,
                // When the directory is shared, show how much of it is this session's.
                blocked !== null && blocked !== undefined && blocked.code === 'shared' && workdir.produced
                  ? React.createElement(
                      'span',
                      { key: 'owned', style: { display: 'block', fontSize: '11px', lineHeight: '16px', opacity: 0.85 } },
                      text.scopeWorkdirOwned(
                        workdir.produced.total,
                        workdir.produced.exclusive,
                        workdir.produced.shared,
                      ),
                    )
                  : null,
                blocked !== null && blocked !== undefined && blocked.code === 'shared'
                  ? React.createElement(
                      'span',
                      { key: 'hint', style: { display: 'block', fontSize: '11px', lineHeight: '16px', opacity: 0.7 } },
                      text.scopeWorkdirHint,
                    )
                  : null,
              ]),
            ],
          ),
        )
        // A (collapsed): the full list of sessions that share this directory. It
        // stays folded so a workspace with dozens of sessions does not stretch the
        // dialog; expanding shows the session ids (the same list is in /scope JSON).
        var otherSessions =
          blocked !== null && blocked !== undefined && blocked.code === 'shared' && Array.isArray(blocked.otherSessions)
            ? blocked.otherSessions
            : []
        if (otherSessions.length > 0) {
          rows.push(
            React.createElement(
              'details',
              { key: 'workdir-shared', style: { margin: '0 0 4px 22px', fontSize: '11px', lineHeight: '16px' } },
              [
                React.createElement(
                  'summary',
                  { key: 'summary', style: { cursor: 'pointer', opacity: 0.75 } },
                  text.scopeSharedList(otherSessions.length),
                ),
                React.createElement(
                  'div',
                  { key: 'list', style: { marginTop: '2px', opacity: 0.7, userSelect: 'text' } },
                  otherSessions
                    .map(function (entry) {
                      return entry && typeof entry.id === 'string'
                        ? React.createElement(
                            'div',
                            { key: entry.id, style: { wordBreak: 'break-all' } },
                            entry.id,
                          )
                        : null
                    })
                    .filter(Boolean),
                ),
              ],
            ),
          )
        }
        // 3. produced files: one parent row with two group rows beneath it.
        //    Checking the parent selects both groups; each group selects all of its
        //    files. The Host re-derives the list and drops anything another Session
        //    references (structured tool-call references only).
        var producedFiles =
          produced !== null && produced !== undefined && produced.state === 'listed' ? produced.files || [] : []
        var deliverableFiles = producedFiles.filter(function (file) {
          return file.group === 'deliverable'
        })
        var processFiles = producedFiles.filter(function (file) {
          return file.group !== 'deliverable'
        })
        var producedGroups = choice.producedGroups || { deliverable: false, process: false }
        var groupBytes = function (members) {
          return members.reduce(function (total, file) {
            return total + (typeof file.bytes === 'number' ? file.bytes : 0)
          }, 0)
        }
        var allGroups = producedGroups.process === true && producedGroups.deliverable === true
        var someGroup = producedGroups.process === true || producedGroups.deliverable === true
        var selectedFiles =
          (producedGroups.process === true ? processFiles.length : 0) +
          (producedGroups.deliverable === true ? deliverableFiles.length : 0)
        var producedAvailable = produced !== null && produced !== undefined && produced.state === 'listed'
        var producedBlocked = withDir || !producedAvailable || busy

        rows.push(
          React.createElement(
            'label',
            {
              key: 'produced',
              style: {
                display: 'flex',
                gap: '8px',
                alignItems: 'flex-start',
                padding: '4px 0',
                cursor: producedBlocked ? 'not-allowed' : 'pointer',
                opacity: producedAvailable || !withDir ? 1 : 0.6,
              },
            },
            [
              React.createElement('input', {
                key: 'box',
                type: 'checkbox',
                checked: allGroups,
                disabled: producedBlocked,
                ref: function (node) {
                  if (node) node.indeterminate = someGroup && !allGroups
                },
                onChange: function () {
                  var next = !allGroups
                  set({ producedGroups: { process: next, deliverable: next } })
                },
                style: { marginTop: '2px' },
              }),
              React.createElement('span', { key: 'copy', style: { display: 'block', fontSize: '13px', lineHeight: '20px', flex: 1 } }, [
                React.createElement('span', { key: 'label' }, text.scopeProduced),
                React.createElement(
                  'span',
                  { key: 'detail', style: { display: 'block', fontSize: '11px', lineHeight: '16px', opacity: 0.75 } },
                  withDir
                    ? text.scopeIncluded
                    : produced === null || produced === undefined
                      ? scopeLoading
                        ? text.scopeLoading
                        : ''
                      : produced.state !== 'listed'
                        ? produced.state === 'none'
                          ? text.scopeProducedNone
                          : text.scopeProducedUnavailable
                        : someGroup
                          ? text.scopeProducedSelected(selectedFiles, producedFiles.length)
                          : text.scopeProducedAll(producedFiles.length),
                ),
              ]),
            ],
          ),
        )
        var groupRow = function (key, label, members) {
          if (!producedAvailable || withDir || members.length === 0) return null
          return React.createElement(
            'label',
            {
              key: 'group-' + key,
              style: {
                display: 'flex',
                gap: '8px',
                alignItems: 'flex-start',
                padding: '2px 0 2px 22px',
                cursor: busy ? 'not-allowed' : 'pointer',
              },
            },
            [
              React.createElement('input', {
                key: 'box',
                type: 'checkbox',
                checked: producedGroups[key] === true,
                disabled: busy,
                onChange: function () {
                  var next = Object.assign({}, producedGroups)
                  next[key] = !producedGroups[key]
                  set({ producedGroups: next })
                },
                style: { marginTop: '2px' },
              }),
              React.createElement('span', { key: 'copy', style: { display: 'block', fontSize: '12px', lineHeight: '18px', flex: 1 } }, [
                React.createElement('span', { key: 'label' }, label),
                React.createElement(
                  'span',
                  { key: 'detail', style: { display: 'block', fontSize: '11px', lineHeight: '16px', opacity: 0.75 } },
                  text.scopeGroupDetail(members.length, formatBytes(groupBytes(members))),
                ),
              ]),
            ],
          )
        }
        rows.push(groupRow('process', text.scopeProcess, processFiles))
        rows.push(groupRow('deliverable', text.scopeDeliverables, deliverableFiles))

        // 4. everything else, merged into one option: attachment objects and
        //    scheduled tasks. 1.0.0: subagent + side sessions are no longer an
        //    option — the shipped deleteSession removes them with the session data.
        var extras = scope !== null && typeof scope === 'object' && scope.extras !== null ? scope.extras : null
        var attachmentCount = extras !== null && extras.attachments ? Number(extras.attachments.count) || 0 : 0
        var attachmentBytes = extras !== null && extras.attachments ? formatBytes(extras.attachments.bytes) : ''
        var scheduleCount = extras !== null && extras.schedules ? Number(extras.schedules.count) || 0 : 0
        var extrasTotal = attachmentCount + scheduleCount
        var withExtras = extrasTotal > 0 && choice.extras === true
        rows.push(
          React.createElement(
            'label',
            {
              key: 'extras',
              style: {
                display: 'flex',
                gap: '8px',
                alignItems: 'flex-start',
                padding: '4px 0',
                cursor: extrasTotal > 0 && !busy ? 'pointer' : 'not-allowed',
                opacity: extrasTotal > 0 ? 1 : 0.6,
              },
            },
            [
              React.createElement('input', {
                key: 'box',
                type: 'checkbox',
                checked: withExtras,
                disabled: extrasTotal === 0 || busy,
                onChange: function () {
                  set({ extras: !withExtras })
                },
                style: { marginTop: '2px' },
              }),
              React.createElement('span', { key: 'copy', style: { display: 'block', fontSize: '13px', lineHeight: '20px', flex: 1 } }, [
                React.createElement('span', { key: 'label' }, text.scopeOther),
                React.createElement(
                  'span',
                  { key: 'detail', style: { display: 'block', fontSize: '11px', lineHeight: '16px', opacity: 0.75 } },
                  scope === null
                    ? scopeLoading
                      ? text.scopeLoading
                      : ''
                    : extrasTotal === 0
                      ? text.scopeOtherEmpty
                      : text.scopeOtherDetail(attachmentCount, attachmentBytes, scheduleCount),
                ),
                withExtras
                  ? React.createElement(
                      'span',
                      { key: 'note', style: { display: 'block', fontSize: '11px', lineHeight: '16px', opacity: 0.7 } },
                      text.scopeOtherNote,
                    )
                  : null,
              ]),
            ],
          ),
        )

        // 5. orphan projection-cache records: cache rows of Sessions that are already
        // gone (DSH checkpoints a deleted-but-still-in-memory Session one last time
        // when the process shuts down). Shown only when /scope found some; optional.
        var orphanInfo = scope !== null && typeof scope === 'object' ? scope.orphans : null
        var orphanCount =
          orphanInfo !== null && orphanInfo !== undefined && orphanInfo.available !== false
            ? Number(orphanInfo.count) || 0
            : 0
        var orphanBytes =
          orphanInfo !== null && orphanInfo !== undefined && typeof orphanInfo.bytes === 'number' ? orphanInfo.bytes : 0
        var withOrphans = orphanCount > 0 && choice.orphans === true
        if (orphanCount > 0) {
          rows.push(
            React.createElement(
              'label',
              {
                key: 'orphans',
                style: {
                  display: 'flex',
                  gap: '8px',
                  alignItems: 'flex-start',
                  padding: '4px 0',
                  cursor: busy ? 'not-allowed' : 'pointer',
                },
              },
              [
                React.createElement('input', {
                  key: 'box',
                  type: 'checkbox',
                  checked: withOrphans,
                  disabled: busy,
                  onChange: function () {
                    set({ orphans: !withOrphans })
                  },
                  style: { marginTop: '2px' },
                }),
                React.createElement('span', { key: 'copy', style: { display: 'block', fontSize: '13px', lineHeight: '20px', flex: 1 } }, [
                  React.createElement('span', { key: 'label' }, text.scopeOrphans),
                  React.createElement(
                    'span',
                    { key: 'detail', style: { display: 'block', fontSize: '11px', lineHeight: '16px', opacity: 0.75 } },
                    text.scopeOrphansDetail(orphanCount, formatBytes(orphanBytes)),
                  ),
                ]),
              ],
            ),
          )
        }

        var scopeSection = React.createElement('div',
          { key: 'scope', style: { marginTop: '10px' } },
          [
            React.createElement(
              'div',
              { key: 'title', style: { fontSize: '12px', lineHeight: '18px', fontWeight: 600, opacity: 0.8, marginBottom: '2px' } },
              text.scopeTitle,
            ),
            React.createElement('div', { key: 'rows' }, rows),
            // Deletion is one-shot: the session data always goes, so an unchecked
            // scope cannot be revisited afterwards.
            React.createElement(
              'div',
              { key: 'one-shot', style: { marginTop: '6px', fontSize: '11px', lineHeight: '16px', opacity: 0.65 } },
              text.scopeOneShot,
            ),
            scopeError
              ? React.createElement(
                  'div',
                  { key: 'scope-error', role: 'alert', style: { marginTop: '4px', fontSize: '11px', color: 'var(--dsw-alias-state-error-primary, #e5534b)' } },
                  text.scopeError + scopeError,
                )
              : null,
          ],
        )

        if (Modal !== null && Button !== null) {
          var body = [scopeSection]
          if (busy) body.push(React.createElement('div', { key: 'status', role: 'status', style: { marginTop: '8px' } }, text.busy))
          if (note) {
            body.push(
              React.createElement(
                'div',
                {
                  key: 'failure',
                  role: 'alert',
                  style: { marginTop: '6px', color: 'var(--dsw-alias-state-error-primary, #e5534b)' },
                },
                note,
              ),
            )
          }
          // 1.0.2: the shipped deleteSession refused with SessionAlreadyOwnedError
          // (the conversation is open and holds a write handle). Offer the choice:
          // legacy flow now, or cancel and restart to use the shipped path.
          if (owned && !busy) {
            body.push(
              React.createElement(
                'div',
                {
                  key: 'owned-choice',
                  role: 'alert',
                  style: {
                    marginTop: '8px',
                    padding: '8px 10px',
                    borderRadius: '8px',
                    background: 'var(--dsw-alias-bg-layer-1, rgba(127,127,127,.12))',
                    fontSize: '12px',
                    lineHeight: '18px',
                  },
                },
                [
                  React.createElement('div', { key: 'text' }, text.ownedChoice),
                  React.createElement(
                    'div',
                    { key: 'row', style: { display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '8px' } },
                    [
                      React.createElement(
                        Button,
                        { key: 'legacy', variant: 'outline', disabled: busy, onClick: props.confirmLegacy },
                        text.ownedLegacy,
                      ),
                    ],
                  ),
                ],
              ),
            )
          }
          // C: our own scroll column inside the Modal body — the Modal's header,
          // description and footer stay put while this scrolls.
          var scrollBody = React.createElement(
            'div',
            {
              key: 'scroll',
              className: 'dsh-delete-conversation-scroll',
              // Inline as well as via the stylesheet: a stale <style> tag (hot reload)
              // must not be able to disable the cap that keeps the footer visible.
              style: {
                overflowY: 'auto',
                overflowX: 'hidden',
                overscrollBehavior: 'contain',
                maxHeight: 'calc(100vh - 280px)',
                minHeight: 0,
                flex: '1 1 auto',
                paddingRight: '2px',
              },
            },
            body,
          )
          return React.createElement(
            Modal,
            {
              open: true,
              onClose: props.cancel,
              closeLabel: text.close,
              title: text.confirmTitle,
              description: text.confirmDescription(request.displayTitle),
              className: 'dsh-delete-conversation-dialog',
              contentClassName: 'dsh-delete-conversation-content',
              footer: React.createElement('div', { style: { display: 'flex', gap: '8px', justifyContent: 'flex-end' } }, [
                React.createElement(
                  Button,
                  { key: 'cancel', variant: 'outline', disabled: busy, onClick: props.cancel },
                  text.cancel,
                ),
                React.createElement(
                  Button,
                  { key: 'confirm', variant: 'outline', disabled: busy, onClick: props.confirm },
                  text.confirm,
                ),
              ]),
            },
            scrollBody,
          )
        }

        // Self-rendered fallback: the confirmation still exists, without primitives.
        var children = [React.createElement('h2', { key: 'title' }, text.confirmTitle)]
        children.push(React.createElement('p', { key: 'body' }, text.confirmDescription(request.displayTitle)))
        children.push(scopeSection)
        if (busy) children.push(React.createElement('p', { key: 'status', role: 'status' }, text.busy))
        if (note) {
          children.push(
            React.createElement('p', { key: 'failure', className: 'dsh-delete-conversation-failure', role: 'alert' }, note),
          )
        }
        if (owned && !busy) {
          children.push(React.createElement('p', { key: 'owned-choice', role: 'alert' }, text.ownedChoice))
          children.push(
            React.createElement('div', { key: 'owned-actions', className: 'dsh-delete-conversation-actions' }, [
              React.createElement(
                'button',
                { key: 'legacy', type: 'button', disabled: busy, onClick: props.confirmLegacy },
                text.ownedLegacy,
              ),
            ]),
          )
        }
        children.push(
          React.createElement('div', { key: 'actions', className: 'dsh-delete-conversation-actions' }, [
            React.createElement(
              'button',
              { key: 'cancel', type: 'button', disabled: busy, onClick: props.cancel },
              text.cancel,
            ),
            React.createElement(
              'button',
              {
                key: 'confirm',
                type: 'button',
                className: 'dsh-delete-conversation-danger',
                disabled: busy,
                onClick: props.confirm,
              },
              text.confirm,
            ),
          ]),
        )
        return React.createElement(
          'div',
          { className: 'dsh-delete-conversation-scrim', role: 'presentation', onClick: props.cancel },
          React.createElement(
            'div',
            {
              className: 'dsh-delete-conversation-card',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': text.confirmTitle,
              onClick: function (event) {
                if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
              },
            },
            children,
          ),
        )
      }
    }

    /**
     * Wrap the dialog so a render crash is reported to the Host and shown, instead
     * of disappearing: an overlay entry that throws renders nothing at all, which is
     * indistinguishable from "the button does nothing".
     */
    function makeGuardedDialog(ctx, sources, report) {
      var Inner = makeConfirmDialog(ctx, sources)
      return class DeleteConversationDialogBoundary extends React.Component {
        constructor(props) {
          super(props)
          this.state = { failed: false, reason: '' }
          this.retry = this.retry.bind(this)
        }

        static getDerivedStateFromError(error) {
          return { failed: true, reason: String((error && error.message) || error) }
        }

        componentDidCatch(error) {
          report('dialog render failed: ' + String((error && error.message) || error))
        }

        retry() {
          this.setState({ failed: false, reason: '' })
        }

        render() {
          if (!this.state.failed) return React.createElement(Inner, this.props)
          var text = labels(ctx)
          return React.createElement(
            'div',
            { className: 'dsh-delete-conversation-scrim' },
            React.createElement(
              'div',
              {
                className: 'dsh-delete-conversation-card',
                role: 'alertdialog',
                'aria-label': text.dialogFailed,
              },
              [
                React.createElement('h2', { key: 'title' }, text.dialogFailed),
                React.createElement(
                  'p',
                  { key: 'reason', className: 'dsh-delete-conversation-failure' },
                  this.state.reason,
                ),
                React.createElement(
                  'p',
                  { key: 'hint', className: 'dsh-delete-conversation-hint' },
                  '该错误已记录在 ' + ROUTE + '/doctor 的 clientStatus 里。',
                ),
                React.createElement(
                  'div',
                  { key: 'actions', className: 'dsh-delete-conversation-actions' },
                  [
                    React.createElement(
                      'button',
                      { key: 'cancel', type: 'button', onClick: this.props.cancel },
                      text.cancel,
                    ),
                    React.createElement(
                      'button',
                      { key: 'retry', type: 'button', onClick: this.retry },
                      text.menu,
                    ),
                  ],
                ),
              ],
            ),
          )
        }
      }
    }

    /* ---------------------------------------------------------------- *
     * legacy component row (DSH builds without ctx.contextMenus)
     * ---------------------------------------------------------------- */

    function makeLegacyRow(ctx, isDataActive) {
      return function DeleteConversationRow(props) {
        var text = labels(ctx)
        var sessionId = props.sessionId
        var displayTitle = props.displayTitle || sessionId || ''
        var armed = React.useState(false)
        var phase = React.useState('idle')
        var message = React.useState('')
        var hook = props.useMenuOpenState
        var setMenuOpen = undefined
        if (typeof hook === 'function') {
          try {
            var pair = hook()
            if (Array.isArray(pair) && typeof pair[1] === 'function') setMenuOpen = pair[1]
            else if (pair && typeof pair.setOpen === 'function') setMenuOpen = pair.setOpen
          } catch (error) {
            setMenuOpen = undefined
          }
        }

        React.useEffect(function () {
          if (!armed[0]) return undefined
          var timer = setTimeout(function () {
            armed[1](false)
          }, 6000)
          return function () {
            clearTimeout(timer)
          }
        }, [armed[0]])

        var activate = function (event) {
          if (event && typeof event.preventDefault === 'function') event.preventDefault()
          if (phase[0] === 'busy') return
          if (!armed[0]) {
            armed[1](true)
            phase[1]('idle')
            message[1]('')
            return
          }
          armed[1](false)
          phase[1]('busy')
          message[1]('')
          postDelete(sessionId).then(function (result) {
            if (result.payload && result.payload.ok) {
              phase[1]('idle')
              if (typeof setMenuOpen === 'function') setMenuOpen(false)
              return
            }
            phase[1]('error')
            message[1](failureReason(result))
          })
        }

        if (isDataActive()) return null
        var label = phase[0] === 'busy' ? text.busy : phase[0] === 'error' ? text.failed : armed[0] ? text.armed : text.idle
        var icon = TrashIcon !== null ? React.createElement(TrashIcon, { size: 14 }) : null
        var hint =
          phase[0] === 'error' && message[0]
            ? React.createElement('span', { key: 'hint', className: 'dsh-delete-conversation-hint' }, message[0])
            : null
        if (MenuItemButton !== null) {
          var menuProps = { danger: true, disabled: phase[0] === 'busy', onSelect: activate }
          if (icon !== null) menuProps.icon = icon
          return React.createElement(
            MenuItemButton,
            menuProps,
            hint === null ? label : [React.createElement('span', { key: 'label' }, label), hint],
          )
        }
        return React.createElement(
          'button',
          {
            type: 'button',
            role: 'menuitem',
            className: 'dsh-delete-conversation-row',
            title: displayTitle,
            disabled: phase[0] === 'busy',
            onClick: activate,
          },
          [
            icon === null ? null : React.createElement('span', { key: 'icon', className: 'dsh-delete-conversation-icon' }, icon),
            React.createElement('span', { key: 'label' }, label),
            hint,
          ],
        )
      }
    }

    /** Required services for the fiber; `slots` is the only one this plugin needs. */
    exports.inject = ['slots']

    exports.apply = function apply(ctx) {
      ensureStyles()

      var pending = createSource(null)
      var status = createSource('idle')
      var message = createSource('')
      var scope = createSource(null)
      var scopeLoading = createSource(false)
      var scopeError = createSource('')
      var choice = createSource({ workingDirectory: false, producedFiles: false, orphans: false })
      var owned = createSource(false)
      var cleanup = createSource(null)
      var sources = {
        pending: pending,
        status: status,
        message: message,
        scope: scope,
        scopeLoading: scopeLoading,
        scopeError: scopeError,
        choice: choice,
        owned: owned,
        cleanup: cleanup,
      }
      var dataActive = { value: false }
      var dialogReady = { value: false }
      var iconReady = { value: false }
      var lastReport = ''

      /** Publish the browser half's wiring to the Host, so doctor covers both halves. */
      var report = function (note) {
        var payload = {
          version: VERSION,
          contextMenus: typeof ctx.get('contextMenus') === 'object' && ctx.get('contextMenus') !== null,
          dataAction: dataActive.value,
          icon: iconReady.value,
          dialog: dialogReady.value,
          primitives: { menuItem: MenuItemButton !== null, modal: Modal !== null, button: Button !== null, trash: TrashIcon !== null },
          note: note || '',
        }
        var fingerprint = JSON.stringify(payload)
        if (fingerprint === lastReport) return
        lastReport = fingerprint
        postJson('/client-status', payload).then(function () {}, function () {})
      }

      var settle = function () {
        pending.set(null)
        status.set('idle')
        message.set('')
        owned.set(false)
      }

      var notify = function (line, success) {
        var menus = ctx.get('contextMenus')
        if (menus !== undefined && typeof menus.notify === 'function') {
          try {
            menus.notify(line, success)
          } catch (error) {
            /* toast is a courtesy, not the result */
          }
        }
      }

      /** Ask the Host what this session's working directory and produced files are. */
      var loadScope = function (sessionId) {
        scope.set(null)
        scopeError.set('')
        scopeLoading.set(true)
        postJson('/scope', { sessionId: sessionId }).then(function (result) {
          var current = pending.getSnapshot()
          if (current === null || current.sessionId !== sessionId) return
          scopeLoading.set(false)
          if (result.payload && result.payload.ok) {
            scope.set(result.payload)
          } else {
            scopeError.set(failureReason(result))
          }
        })
      }

      var runDelete = function (request, selected, allowLegacy) {
        if (request === null) return
        var text = labels(ctx)
        status.set('busy')
        message.set('')
        // Two group rows only: a group is either fully selected or not at all. The
        // Host re-derives the list and re-checks every file for sharing.
        var groups = (selected && selected.producedGroups) || {}
        var wanted = {
          deliverable: groups.deliverable === true,
          process: groups.process === true,
        }
        var wantsFiles = wanted.deliverable || wanted.process
        postJson('/delete', {
          sessionId: request.sessionId,
          scope: {
            workingDirectory: Boolean(selected && selected.workingDirectory),
            producedFiles: wantsFiles,
            producedGroups: wantsFiles ? wanted : undefined,
            extras: Boolean(selected && selected.extras),
            orphans: Boolean(selected && selected.orphans),
          },
          // 1.0.2: only the explicit "use the legacy flow" choice allows the fallback.
          allowLegacy: allowLegacy === true,
        }).then(function (result) {
          if (result.payload && result.payload.ok) {
            settle()
            var removed = result.payload.removed || {}
            var stillInMemory = Boolean(removed.stillInMemory)
            var workdirDeleted = Boolean(removed.workdir && removed.workdir.deleted)
            var line = stillInMemory ? text.restartHint : workdirDeleted ? text.deletedWithDir : text.deleted
            notify(line, !stillInMemory)
            return
          }
          status.set('error')
          message.set(failureReason(result))
          owned.set(Boolean(result.payload && result.payload.code === 'session-owned'))
        })
      }

      var confirm = function () {
        if (status.getSnapshot() === 'busy') return
        runDelete(pending.getSnapshot(), choice.getSnapshot())
      }

      /** 1.0.2: the user picked "use the legacy flow" after session-owned. */
      var confirmLegacy = function () {
        if (status.getSnapshot() === 'busy') return
        runDelete(pending.getSnapshot(), choice.getSnapshot(), true)
      }

      /** 1.0.3: ask the Host for the empty sessions; open the cleanup dialog when there are any. */
      var openCleanup = function () {
        postJson('/empty-sessions', {}).then(function (result) {
          var text = labels(ctx)
          var payload = result.payload
          if (payload && payload.ok) {
            if ((payload.count || 0) === 0) {
              notify(text.cleanupNone, true)
              return
            }
            cleanup.set(payload)
          } else {
            notify(failureReason(result), false)
          }
        })
      }

      var cancelCleanup = function () {
        cleanup.set(null)
      }

      var confirmCleanup = function () {
        var current = cleanup.getSnapshot()
        if (current === null) return
        postJson('/empty-sessions/clean', {}).then(function (result) {
          var text = labels(ctx)
          var payload = result.payload
          if (payload && payload.ok) {
            cleanup.set(null)
            var failed = Array.isArray(payload.failed) ? payload.failed.length : 0
            notify(text.cleanupDone(payload.count || 0) + (failed > 0 ? ' · ' + failed + ' failed' : ''), failed === 0)
          } else {
            cleanup.set(null)
            notify(failureReason(result), false)
          }
        })
      }

      var cancel = function () {
        if (status.getSnapshot() === 'busy') return
        settle()
      }

      var requestConfirm = function (sessionId, displayTitle) {
        var request = { sessionId: sessionId, displayTitle: displayTitle || sessionId }
        // Record the click before anything can throw: doctor then shows that the
        // action fired even if the dialog fails to render.
        report('dialog-open-requested for ' + request.sessionId)
        if (dialogReady.value) {
          status.set('idle')
          message.set('')
          owned.set(false)
          choice.set({ workingDirectory: false, producedGroups: { deliverable: false, process: false }, extras: false, orphans: false })
          pending.set(request)
          loadScope(sessionId)
          return
        }
        // No overlay slot in this build: keep a confirmation, via the platform dialog.
        if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
          var text = labels(ctx)
          if (!window.confirm(text.confirmTitle + '\n\n' + text.confirmDescription(request.displayTitle))) return
          runDelete(request, { workingDirectory: false, producedFiles: false })
          return
        }
        pending.set(request)
        loadScope(sessionId)
      }

      /** 0.2.2+: one data action for the `session` target family. */
      var activateDataPath = function (menus) {
        if (dataActive.value) return
        if (menus === null || typeof menus !== 'object' || typeof menus.register !== 'function') return
        dataActive.value = true

        try {
          ctx.effect(function () {
            return menus.register({
              id: CONTRIBUTION_ID,
              target: 'session',
              order: ACTION_ORDER,
              resolve: function (value) {
                if (value === null || typeof value !== 'object' || typeof value.sessionId !== 'string') return []
                var text = labels(ctx)
                var action = {
                  id: ACTION_ID,
                  label: text.menu,
                  icon: { key: ICON_KEY },
                  danger: true,
                  afterContent: true,
                  failureLabel: text.failed,
                  run: function () {
                    requestConfirm(value.sessionId, value.displayTitle)
                  },
                }
                // While one deletion is running, the row says so and refuses a second.
                if (status.getSnapshot() === 'busy') {
                  action.disabled = true
                  action.label = text.busy
                }
                // 1.0.3: add a "clean up empty sessions (N)" row when there are any.
                // 1.0.5: both rows are footer (afterContent) entries and keep the order
                // [clean up, delete] — the footer renders in array order — with one
                // separator above them (archive → — → clean up → delete).
                return postJson('/empty-sessions', {}).then(
                  function (result) {
                    var payload = result.payload
                    if (payload && payload.ok && (payload.count || 0) > 0) {
                      return [
                        {
                          id: ACTION_ID + '.clean-empty',
                          label: text.cleanEmptyMenu(payload.count),
                          icon: { key: CLEAN_ICON_KEY },
                          separatorBefore: true,
                          afterContent: true,
                          run: function () {
                            openCleanup()
                          },
                        },
                        action,
                      ]
                    }
                    action.separatorBefore = true
                    return [action]
                  },
                  function () {
                    action.separatorBefore = true
                    return [action]
                  },
                )
              },
            })
          })
        } catch (error) {
          console.error('[dsh-plugin-delete-conversation] contextMenus.register failed:', error)
          report('contextMenus.register failed: ' + String((error && error.message) || error))
        }

        ctx.slots.inject('contextMenu.icon', function () {
          iconReady.value = true
          var trashRegistration = ctx.slots.register({ name: 'contextMenu.icon', key: ICON_KEY }, function DeleteGlyph() {
            return TrashIcon === null ? null : React.createElement(TrashIcon, { size: 14 })
          })
          var broomRegistration = ctx.slots.register(
            { name: 'contextMenu.icon', key: CLEAN_ICON_KEY },
            BroomGlyph,
          )
          report('icons registered')
          return function () {
            broomRegistration()
            trashRegistration()
          }
        })

        ctx.slots.inject('shell.overlay', function () {
          var registration = ctx.slots.register(
            {
              name: 'shell.overlay',
              id: OVERLAY_ID,
              order: 500,
              inject: function () {
                // The dialog subscribes to these sources itself, so it needs no
                // `hooks` face: plain callbacks plus the scope choice setter.
                return {
                  confirm: confirm,
                  cancel: cancel,
                  confirmLegacy: confirmLegacy,
                  cancelCleanup: cancelCleanup,
                  confirmCleanup: confirmCleanup,
                  setChoice: function (next) {
                    choice.set(next)
                  },
                }
              },
            },
            makeGuardedDialog(ctx, sources, report),
          )
          dialogReady.value = true
          report('dialog registered')
          return registration
        })

        report('data action registered')
      }

      var menus = ctx.get('contextMenus')
      if (menus !== undefined) activateDataPath(menus)
      else whenService(ctx, 'contextMenus', activateDataPath)

      // The legacy row stays registered as the fallback for an older build; it
      // renders nothing as soon as the data action is active.
      whenService(ctx, 'slots', function (slots) {
        if (typeof slots.inject !== 'function' || typeof slots.register !== 'function') {
          console.error(
            '[dsh-plugin-delete-conversation] the slots service no longer looks like {inject, register}; ' +
              'see the dsh-plugin-delete-conversation skill and GET ' + ROUTE + '/doctor',
          )
          report('slots service shape changed')
          return
        }
        slots.inject(LEGACY_SLOT, function () {
          var Row = makeLegacyRow(ctx, function () {
            return dataActive.value
          })
          var registration = slots.register({ name: LEGACY_SLOT, id: CONTRIBUTION_ID, order: LEGACY_ROW_ORDER }, Row)
          report('legacy row registered (fallback)')
          return registration
        })
      })
    }

    return module.exports
  },
})
