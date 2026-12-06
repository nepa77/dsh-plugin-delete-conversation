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
    var OVERLAY_ID = 'delete-conversation-confirm'
    var LEGACY_SLOT = 'sidebar.workspaces.session.menu.item'
    var LEGACY_ROW_ORDER = 500
    var STYLE_ID = 'dsh-plugin-delete-conversation/row.css'
    var VERSION = '0.1.9'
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
      '.dsh-delete-conversation-card .dsh-delete-conversation-failure{margin:0 0 10px;color:var(--dsw-alias-state-error-primary,#e5534b)}'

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
        armed: 'Click again to confirm',
        idle: 'Delete session',
      }
    }

    function ensureStyles() {
      if (typeof document === 'undefined' || !document.head) return
      if (document.querySelector('style[data-plugin-css=' + JSON.stringify(STYLE_ID) + ']') !== null) return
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
        if (request === null) return null
        var text = labels(ctx)
        var busy = phase === 'busy'

        if (Modal !== null && Button !== null) {
          var body = []
          if (busy) body.push(React.createElement('div', { key: 'status', role: 'status' }, text.busy))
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
          return React.createElement(
            Modal,
            {
              open: true,
              onClose: props.cancel,
              closeLabel: text.close,
              title: text.confirmTitle,
              description: text.confirmDescription(request.displayTitle),
              footer: React.createElement(
                'div',
                { style: { display: 'flex', gap: '8px', justifyContent: 'flex-end' } },
                [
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
                ],
              ),
            },
            body.length === 0 ? null : body,
          )
        }

        // Self-rendered fallback: the confirmation still exists, without primitives.
        var children = [React.createElement('h2', { key: 'title' }, text.confirmTitle)]
        children.push(React.createElement('p', { key: 'body' }, text.confirmDescription(request.displayTitle)))
        if (busy) children.push(React.createElement('p', { key: 'status', role: 'status' }, text.busy))
        if (note) {
          children.push(
            React.createElement('p', { key: 'failure', className: 'dsh-delete-conversation-failure', role: 'alert' }, note),
          )
        }
        children.push(
          React.createElement(
            'div',
            { key: 'actions', className: 'dsh-delete-conversation-actions' },
            [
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
            ],
          ),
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
      var sources = { pending: pending, status: status, message: message }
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

      var runDelete = function (request) {
        if (request === null) return
        var text = labels(ctx)
        status.set('busy')
        message.set('')
        postDelete(request.sessionId).then(function (result) {
          if (result.payload && result.payload.ok) {
            settle()
            var stillInMemory = Boolean(result.payload.removed && result.payload.removed.stillInMemory)
            notify(stillInMemory ? text.restartHint : text.deleted, !stillInMemory)
            return
          }
          status.set('error')
          message.set(failureReason(result))
        })
      }

      var confirm = function () {
        if (status.getSnapshot() === 'busy') return
        runDelete(pending.getSnapshot())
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
          pending.set(request)
          return
        }
        // No overlay slot in this build: keep a confirmation, via the platform dialog.
        if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
          var text = labels(ctx)
          if (!window.confirm(text.confirmTitle + '\n\n' + text.confirmDescription(request.displayTitle))) return
          runDelete(request)
          return
        }
        pending.set(request)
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
                  separatorBefore: true,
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
                return [action]
              },
            })
          })
        } catch (error) {
          console.error('[dsh-plugin-delete-conversation] contextMenus.register failed:', error)
          report('contextMenus.register failed: ' + String((error && error.message) || error))
        }

        ctx.slots.inject('contextMenu.icon', function () {
          iconReady.value = true
          var registration = ctx.slots.register({ name: 'contextMenu.icon', key: ICON_KEY }, function DeleteGlyph() {
            return TrashIcon === null ? null : React.createElement(TrashIcon, { size: 14 })
          })
          report('icon registered')
          return registration
        })

        ctx.slots.inject('shell.overlay', function () {
          var registration = ctx.slots.register(
            {
              name: 'shell.overlay',
              id: OVERLAY_ID,
              order: 500,
              inject: function () {
                // The dialog subscribes to these sources itself, so it needs no
                // `hooks` face: only the two plain callbacks.
                return {
                  confirm: confirm,
                  cancel: cancel,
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
