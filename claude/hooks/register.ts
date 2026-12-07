import type { EngineInterface, Register } from 'claude-code'

const GET = 'mcp__ccd_session_mgmt__get_session'
const RENAME = 'mcp__ccd_session_mgmt__set_session_title'
const T3_GET = 'mcp__t3-code__t3_thread_read'
const T3_RENAME = 'mcp__t3-code__t3_thread_update'
const TITLE_TOOLS = new Set([GET, RENAME, T3_GET, T3_RENAME])

const WORKING = '⚙️'
const PERMISSION = '🔐'
const QUESTION = '❓'
const NO_LIGHT = '⚪'
const FAILED = '⚠️'
// ⚙️ is a reply light too: a reply that ends on the gear says background work this session started still runs,
// which the plugin cannot see for shells, monitors and workflows.
const TICKER = /🟢|🟡|🔴|⏰|⏳|⚙️/gu
const PREFIX = /^(?:(?:⚙️|🔐|❓|⚪|⚠️|🟢|🟡|🔴|⏰|⏳)\s*)+/u
const ASKS_PERSON = new Set(['AskUserQuestion', 'ExitPlanMode'])
// The desktop app's own tools that hold a question for the person: a start_session offer waits for its answer,
// and a wrap_up marked blocked ends the turn waiting on one.
const OFFER = 'mcp__ccd_session__start_session'
const WRAP_UP = 'mcp__ccd_turn__wrap_up'
// A call that puts a question to the person, by its name and arguments.
const asksQuestion = (tool: string, args: unknown) =>
  ASKS_PERSON.has(tool) || (tool === OFFER && (args as { initiation?: unknown } | undefined)?.initiation === 'offer')

let want: string | undefined
let shown: string | undefined
let busy = false
// The main loop's wrap_up said the turn ends waiting on the person's answer.
let blocked = false
// The main loop is inside a turn, and the light its last reply ended on, shown again once the helpers it waited on finish.
let inTurn = false
let replyLight = NO_LIGHT
// Calls held at a permission check, so 🔐 clears only once every one of them has run.
const waiting = new Set<string>()
// Calls that put a question to the person. The dialog for one also raises a permission_prompt notice, which must not show 🔐.
const asking = new Set<string>()

// A short local record of the permission signals that reach this plugin, one file per session, so a missed 🔐 can be
// traced: a plugin in a higher tier can handle PermissionRequest itself and never pass it on. Names and verdicts only.
const LOG_LINES = 200
const logged: string[] = []
const note = ($: EngineInterface, what: string, fields: Record<string, unknown>) => {
  logged.push(`${new Date().toISOString()} ${what} ${JSON.stringify(fields)}`)
  if (logged.length > LOG_LINES) logged.splice(0, logged.length - LOG_LINES)
  void (async () => {
    const home = await $.env.get('HOME')
    if (home) await $.fs.write(`${home}/.claude/session-lights/${await $.session.id()}.log`, logged.join('\n') + '\n')
  })().catch(() => undefined)
}

// Helper agents still at work. Claude Code 2.1.317 stopped telling plugins about background work after a reply, but
// $.agent.list() still names the subagents; a helper in a pane of its own is left out, since its status can stand stale.
// 'waiting' is not work: Claude Code 2.1.321 reports a finished helper as idle, and as 'waiting' while it has unread
// mail, so it stayed that way for good and every later reply showed the gear.
const LIVE = new Set(['pending', 'running'])
const helpersWorking = async ($: EngineInterface, except?: string) => {
  const agents = await $.agent.list()
  note($, 'helpers', { except, agents: agents.map(a => ({ id: a.id, status: a.status, pane: a.teammateId !== undefined })) })
  return agents.some(a => a.id !== except && !a.teammateId && LIVE.has(a.status))
}

// While T3 generates a title, the light waits and flush tries again every RETRY_MS, up to RETRY_MAX times per request.
const RETRY_MS = 2000
const RETRY_MAX = 30
let retries = 0
let retryTimer = false

const show = ($: EngineInterface, light: string) => {
  want = light
  if (!retryTimer) retries = 0
  $.clock.after(0, () => void flush($).catch(err => note($, 'flush failed', { error: String(err) })))
}

// The turn's end light is written before turn.complete returns, the latest point T3 Code may still accept the rename.
const showNow = async ($: EngineInterface, light: string) => {
  want = light
  if (!retryTimer) retries = 0
  for (let i = 0; busy && i < 100; i++) await new Promise<void>(done => $.clock.after(50, done))
  await flush($).catch(err => note($, 'flush failed', { error: String(err) }))
}

const flush = async ($: EngineInterface) => {
  if (busy) return
  busy = true
  let generating = false
  try {
    while (want !== shown) {
      const light = want as string
      // T3 Code sets T3CODE_THREAD_ID; the desktop app has its own session tools.
      const threadId = await $.env.get('T3CODE_THREAD_ID')
      const got = threadId
        ? await $.tool.call({ tool: T3_GET, threadId, limit: 1, maxCharsPerItem: 1 } as never)
        : await $.tool.call({ tool: GET, session_id: 'self' } as never)
      const parsed = JSON.parse(String(got.text))
      const title = String((threadId ? parsed.thread?.title : parsed.title) ?? '')
      const base = title.replace(PREFIX, '')
      // T3 shows a provisional title while it generates one; renaming then would cancel the generation.
      // Forgetting what was shown makes the retry apply the light again once generation settles.
      if (threadId && parsed.thread?.titleRegeneration) {
        shown = undefined
        generating = true
        return
      }
      if (!base) return
      // T3 rejects titles over 512 characters.
      if (threadId && `${light} ${base}`.length > 512) return
      if (title !== `${light} ${base}`) {
        const renamed = await $.tool.call(
          (threadId
            ? { tool: T3_RENAME, action: 'rename', threadId, title: `${light} ${base}` }
            : { tool: RENAME, session_id: 'self', title: `${light} ${base}` }) as never,
        )
        // T3 refuses a rename once the run has ended; a Stop hook outside this plugin carries that light in T3.
        if (String(renamed.text).includes('OrchestratorMcpFailure')) note($, 'rename refused', { light, text: String(renamed.text).slice(0, 200) })
      }
      shown = light
      retries = 0
    }
  } finally {
    busy = false
    // Scheduled after busy is released; one timer at a time.
    if (generating && !retryTimer && retries < RETRY_MAX) {
      retries++
      retryTimer = true
      $.clock.after(RETRY_MS, () => {
        retryTimer = false
        void flush($).catch(() => undefined)
      })
    }
  }
}

export const register: Register = on => {
  on('turn.start', ($, e, next) => {
    if (!e.agentId) {
      blocked = false
      inTurn = true
      show($, WORKING)
    }
    return next(e)
  })

  on('tool.check', async ($, e, next) => {
    const ours = next.origin.plugin === $.plugin.name
    if (ours && TITLE_TOOLS.has(e.tool)) return { decision: 'allow' }
    const verdict = await next(e)
    // An ask is not yet a person's: a mode or a classifier (auto mode's, the browser's site check) may settle it.
    if (!ours && verdict.decision === 'ask' && e.tool_use_id) {
      waiting.add(e.tool_use_id)
      const { decision, plugin, hook, rule, setting } = verdict as Record<string, unknown>
      note($, 'ask', { tool: e.tool, id: e.tool_use_id, agentId: e.agentId, approver: e.approver, decision, plugin, hook, rule, setting })
    }
    return verdict
  })

  // Raised only once an ask goes to a person, from the main loop or a helper, in every mode. tool.check runs inside
  // tool.call's next() before any classifier or person is asked, so every id it raises for is already in waiting.
  on('classic.PermissionRequest', ($, e, next) => {
    note($, 'PermissionRequest', { tool: e.tool_name, mode: e.permission_mode })
    if (!asksQuestion(e.tool_name, e.tool_input)) show($, PERMISSION)
    return next(e)
  })

  // The dialog's own notice. It still arrives when a higher-tier plugin handles PermissionRequest and stops it there.
  on('classic.Notification', ($, e, next) => {
    note($, 'Notification', { type: e.notification_type })
    if (e.notification_type === 'permission_prompt' && asking.size === 0) show($, PERMISSION)
    return next(e)
  })

  on('tool.call', async ($, e, next) => {
    if (next.origin.plugin === $.plugin.name) return next(e)
    const args = e as unknown as Record<string, unknown>
    if (e.tool === WRAP_UP && !e.agentId) blocked = args.blocked === true
    if (asksQuestion(e.tool, args)) {
      waiting.add(e.tool_use_id)
      asking.add(e.tool_use_id)
      show($, QUESTION)
    }
    try {
      return await next(e)
    } finally {
      waiting.delete(e.tool_use_id)
      asking.delete(e.tool_use_id)
      if (waiting.size === 0 && (want === PERMISSION || want === QUESTION)) show($, WORKING)
    }
  })

  // The turn's end. classic.Stop never reaches a module in Claude Code 2.1.317, so the light is read here.
  // A reply that lands while helper agents still run shows the gear, not its own light, until the last one ends.
  on('turn.complete', async ($, e, next) => {
    if (!e.agentId) {
      inTurn = false
      waiting.clear()
      asking.clear()
      replyLight = e.answer.match(TICKER)?.at(-1) ?? NO_LIGHT
      if (e.reason === 'error' || e.reason === 'refusal') await showNow($, FAILED)
      else if (blocked && e.reason === 'answer') await showNow($, QUESTION)
      else await showNow($, (await helpersWorking($).catch(() => false)) ? WORKING : replyLight)
    } else if (!inTurn && want === WORKING && !(await helpersWorking($, e.agentId).catch(() => true))) {
      show($, replyLight)
    }
    return next(e)
  })
}
