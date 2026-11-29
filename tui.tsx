import { Plugin } from "@opencode/plugin/tui"
import { createMemo, createSignal } from "solid-js"
import { activityHeatmap, DAY_MS } from "./src/activity-calendar"
import { consumeReset, readQuota, readUsage, type CodexQuota, type CodexUsage } from "./src/codex-account"
import { quotaAlert, type QuotaAlertState } from "./src/quota-alert"
import { showInlinePage } from "./src/settings/inline-page"
import { openSettings } from "./src/settings/menu"
import { messages } from "./src/settings/messages"
import { DEFAULT_PREFERENCES, readPreferences } from "./src/settings/preferences"
import { openResetMenu, type ResetAttempt } from "./src/settings/reset-menu"
import { clearSubagents, type ClearedSubagents, type SubagentCleanupMode } from "./src/sidebar/subagents"
import { SidebarView } from "./src/sidebar/view"

const ACTIVITY_INTERVAL_MS = 30 * 60_000
const QUOTA_INTERVAL_MS = 60_000
// Delay event-driven reads long enough for usage to settle and coalesce bursts of session events.
const QUOTA_EVENT_COOLDOWN_MS = 15_000
const QUOTA_EVENT_DELAY_MS = 1_500
const CLOCK_INTERVAL_MS = 1_000
const REFRESH_COMMAND_ID = "opencode.codex-account-activity.refresh"
const SETTINGS_COMMAND_ID = "opencode.codex-account-activity.settings"

/**
 * Registers the OpenCode sidebar slot and the manual refresh and settings commands.
 *
 * @remarks
 * Setup owns the account reads, subscriptions, and timers so closing the sidebar does not
 * discard snapshots or interrupt refreshes. Preferences and cleared subagent revisions are
 * stored durably. Quota alert state and unresolved redemptions stay in TUI memory.
 */
export default Plugin.define({
  id: "opencode.codex-account-activity",
  setup(context) {
    const abort = new AbortController()
    const [stored, updatePreferences] = context.storage.store("preferences", { initial: DEFAULT_PREFERENCES })
    const [clearedSubagents, updateClearedSubagents] = context.storage.store<ClearedSubagents>("cleared-subagents", {
      initial: {},
    })
    const [fiveHourAlertState, updateFiveHourAlertState] = context.storage.memory<QuotaAlertState>("five-hour-alert", {
      initial: { resetAt: null, notified: false },
    })
    const [weeklyAlertState, updateWeeklyAlertState] = context.storage.memory<QuotaAlertState>("weekly-alert", {
      initial: { resetAt: null, notified: false },
    })
    const [resetState, updateResetState] = context.storage.memory<{ pending: ResetAttempt | null }>("reset-attempt", {
      initial: { pending: null },
    })
    const preferences = createMemo(() => readPreferences(stored))
    const text = () => messages(preferences().language)
    const [usage, setUsage] = createSignal<CodexUsage | null>(null)
    const [loading, setLoading] = createSignal(true)
    const [error, setError] = createSignal(false)
    const [updatedAt, setUpdatedAt] = createSignal(0)
    const [quota, setQuota] = createSignal<CodexQuota | null>(null)
    const [quotaError, setQuotaError] = createSignal(false)
    const [now, setNow] = createSignal(Date.now())
    // The countdown updates every second; calendar data changes only on a new snapshot or UTC day.
    const utcDay = createMemo(() => Math.floor(now() / DAY_MS) * DAY_MS)
    const chart = createMemo(() => {
      const current = usage()
      return current ? activityHeatmap(current.dailyUsageBuckets, new Date(utcDay())) : null
    })
    // Deduplicate each endpoint independently so a slow read does not block the other section.
    let activityJob: Promise<void> | undefined
    let quotaJob: Promise<CodexQuota | null> | undefined
    let queuedQuota: ReturnType<typeof setTimeout> | undefined
    let lastQuotaAttempt = 0
    const checkedResets = new Set<number>()
    let settingsOpen = false

    /** Rechecks visibility inside the storage update before reporting whether any rows were hidden. */
    async function clearSubagentList(sessionID: string, mode: SubagentCleanupMode) {
      let count = 0
      try {
        await updateClearedSubagents((draft) => {
          if (!abort.signal.aborted) count = clearSubagents(context.data.session, sessionID, mode, draft)
        })
      } catch {
        if (!abort.signal.aborted) context.ui.toast.show({ message: text().saveFailed, variant: "warning" })
        return
      }
      if (!abort.signal.aborted) {
        context.ui.toast.show({
          message: count ? text().subagentsCleared : text().noSubagentsToClear,
          variant: count ? "success" : "info",
        })
      }
    }

    /** Shares an in-flight activity read and preserves the last successful snapshot if a later read fails. */
    function refresh() {
      if (abort.signal.aborted) return
      if (activityJob) return activityJob
      setLoading(true)
      setError(false)
      activityJob = readUsage(abort.signal)
        .then((result) => {
          if (abort.signal.aborted) return
          setUsage(result)
          setUpdatedAt(Date.now())
        })
        .catch(() => {
          if (!abort.signal.aborted) setError(true)
        })
        .finally(() => {
          activityJob = undefined
          if (!abort.signal.aborted) setLoading(false)
        })
      return activityJob
    }

    /**
     * Reads fresh quota data, reusing an in-flight request and superseding any queued read.
     *
     * @remarks
     * Only a successful snapshot reaches the alert checks. On failure, return `null` to
     * callers that require fresh data while retaining the last successful snapshot for display.
     */
    function refreshQuota() {
      if (abort.signal.aborted) return
      clearTimeout(queuedQuota)
      queuedQuota = undefined
      if (quotaJob) return quotaJob
      lastQuotaAttempt = Date.now()
      quotaJob = readQuota(abort.signal)
        .then((result) => {
          if (abort.signal.aborted) return null
          setQuota(result)
          setQuotaError(false)
          if (preferences().quotaAlerts) {
            const alert = quotaAlert(fiveHourAlertState, result.fiveHours, preferences().alertThreshold, Date.now())
            updateFiveHourAlertState((draft) => {
              Object.assign(draft, alert.state)
            })
            if (alert.notify && result.fiveHours) {
              const percent = result.fiveHours.used.toLocaleString(preferences().language, { maximumFractionDigits: 2 })
              context.ui.toast.show({ message: `${text().quotaWarning} ${percent}%.`, variant: "warning" })
            }
          }
          if (preferences().weeklyQuotaAlerts) {
            const alert = quotaAlert(weeklyAlertState, result.weekly, preferences().weeklyAlertThreshold, Date.now())
            updateWeeklyAlertState((draft) => {
              Object.assign(draft, alert.state)
            })
            if (alert.notify && result.weekly) {
              const percent = result.weekly.used.toLocaleString(preferences().language, { maximumFractionDigits: 2 })
              context.ui.toast.show({ message: `${text().weeklyQuotaWarning} ${percent}%.`, variant: "warning" })
            }
          }
          return result
        })
        .catch(() => {
          if (!abort.signal.aborted) setQuotaError(true)
          return null
        })
        .finally(() => {
          quotaJob = undefined
        })
      return quotaJob
    }

    /** Waits for an earlier read before checking credits, including after a redemption. */
    async function freshQuota() {
      await quotaJob
      return (await refreshQuota()) ?? null
    }

    /** Reuses the sidebar snapshot or an in-flight first read before starting another request. */
    async function quotaForResetMenu() {
      if (quotaJob) return (await quotaJob) ?? null
      const current = quota()
      if (current) return current
      return (await refreshQuota()) ?? null
    }

    /** Schedules a read after the settle delay and the cooldown since the last attempt. */
    function queueQuotaRefresh() {
      if (abort.signal.aborted || queuedQuota) return
      queuedQuota = setTimeout(
        () => {
          queuedQuota = undefined
          if (quotaJob) {
            // Reschedule after the current read so a trigger received in flight is not lost.
            void quotaJob.then(queueQuotaRefresh)
            return
          }
          void refreshQuota()
        },
        Math.max(QUOTA_EVENT_DELAY_MS, lastQuotaAttempt + QUOTA_EVENT_COOLDOWN_MS - Date.now()),
      )
    }

    void refresh()
    void refreshQuota()
    const refreshTimer = setInterval(() => void refresh(), ACTIVITY_INTERVAL_MS)
    // Event-driven refreshes also postpone the next periodic quota read.
    const quotaTimer = setInterval(() => {
      if (Date.now() - lastQuotaAttempt >= QUOTA_INTERVAL_MS) void refreshQuota()
    }, QUOTA_EVENT_COOLDOWN_MS)
    const clock = setInterval(() => {
      const time = Date.now()
      setNow(time)
      const snapshot = quota()
      // Queue each elapsed reset timestamp once, even if the previous snapshot remains visible.
      for (const reset of [snapshot?.fiveHours?.resetAt, snapshot?.weekly?.resetAt]) {
        if (reset != null && reset <= time && !checkedResets.has(reset)) {
          checkedResets.add(reset)
          queueQuotaRefresh()
        }
      }
    }, CLOCK_INTERVAL_MS)
    const stopSucceeded = context.data.on("session.execution.succeeded", queueQuotaRefresh)
    const stopFailed = context.data.on("session.execution.failed", queueQuotaRefresh)

    context.keymap.layer(() => ({
      mode: "global",
      priority: 10,
      commands: [
        {
          id: REFRESH_COMMAND_ID,
          title: text().refresh,
          group: "Codex",
          palette: true,
          slash: { name: "codex-activity" },
          enabled: () => true,
          run: async () => {
            await Promise.all([refresh(), refreshQuota()])
            if (abort.signal.aborted) return
            const problem = error() ? text().activityError : quotaError() ? text().refreshFailed : undefined
            context.ui.toast.show({
              message: problem ?? text().refreshed,
              variant: problem ? "warning" : "success",
            })
          },
        },
        {
          id: SETTINGS_COMMAND_ID,
          title: text().settings,
          group: "Codex",
          palette: true,
          slash: { name: "codex-activity-settings" },
          run: async () => {
            if (settingsOpen || abort.signal.aborted) return
            settingsOpen = true
            try {
              // Scope cleanup to the session that opened settings; the home screen has no session list to clear.
              const route = context.ui.router.current()
              await openSettings(
                preferences,
                async (mutation) => {
                  try {
                    await updatePreferences(mutation)
                  } catch {
                    if (!abort.signal.aborted) context.ui.toast.show({ message: text().saveFailed, variant: "warning" })
                  }
                },
                abort.signal,
                (page) => showInlinePage(context.ui.dialog, page),
                {
                  openResets: (labels) =>
                    openResetMenu({
                      dialog: context.ui.dialog,
                      text: labels,
                      signal: abort.signal,
                      palette: () => preferences().palette,
                      showPage: (page) => showInlinePage(context.ui.dialog, page),
                      initial: quota(),
                      loadInitial: quotaForResetMenu,
                      read: freshQuota,
                      consume: (request) => consumeReset(request, abort.signal),
                      pending: () => resetState.pending,
                      setPending: (pending) => {
                        updateResetState((draft) => {
                          draft.pending = pending
                        })
                      },
                    }),
                  clearSubagents:
                    route.type === "session" ? (mode) => clearSubagentList(route.sessionID, mode) : undefined,
                },
              )
            } finally {
              settingsOpen = false
            }
          },
        },
      ],
      bindings: [REFRESH_COMMAND_ID, SETTINGS_COMMAND_ID],
    }))

    const stopSlot = context.ui.slot({
      append: "sidebar.content",
      render: ({ sessionID }) =>
        SidebarView(context, sessionID, {
          preferences,
          usage,
          loading,
          error,
          updatedAt,
          chart,
          quota,
          quotaError,
          now,
          clearedSubagents,
        }),
    })

    // Abort active requests before removing the timers and listeners that can schedule more work.
    return () => {
      abort.abort()
      clearInterval(refreshTimer)
      clearInterval(quotaTimer)
      clearInterval(clock)
      clearTimeout(queuedQuota)
      stopSucceeded()
      stopFailed()
      stopSlot()
    }
  },
})
