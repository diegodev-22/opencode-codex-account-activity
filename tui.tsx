import { Plugin, type usePlugin } from "@opencode/plugin/tui"
import { ScrollBoxRenderable, type BoxRenderable } from "@opentui/core"
import { useTerminalDimensions } from "@opentui/solid"
import { For, Show, createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import {
  DAY_MS,
  LEVEL_GLYPHS,
  WEEKDAY_WIDTH,
  activityHeatmap,
  activityYear,
  chartBands,
  shortDate,
  type ActivityDay,
} from "./src/activity-calendar"
import {
  consumeReset,
  readQuota,
  readUsage,
  type CodexQuota,
  type CodexUsage,
  type QuotaWindow,
} from "./src/codex-account"
import { messages, type Messages } from "./src/messages"
import { DEFAULT_PREFERENCES, readPreferences, type Language, type Palette, type Preferences } from "./src/preferences"
import { quotaAlert, type QuotaAlertState } from "./src/quota-alert"
import { openResetMenu, type ResetAttempt } from "./src/reset-menu"
import { openSettings } from "./src/settings-menu"
import { styleSidebarScrollbar } from "./src/sidebar-scrollbar"

type TuiContext = ReturnType<typeof usePlugin>
type Theme = TuiContext["theme"]
type Activity = NonNullable<ReturnType<typeof activityHeatmap>>

const ACTIVITY_INTERVAL_MS = 30 * 60_000
const QUOTA_INTERVAL_MS = 60_000
const QUOTA_EVENT_COOLDOWN_MS = 15_000
const QUOTA_EVENT_DELAY_MS = 1_500
const CLOCK_INTERVAL_MS = 1_000
const QUOTA_BAR_WIDTH = 12
const SIDEBAR_RIGHT_GUTTER = 2
const COMPACT_TERMINAL_HEIGHT = 38
const REFRESH_COMMAND_ID = "opencode.codex-account-activity.refresh"
const SETTINGS_COMMAND_ID = "opencode.codex-account-activity.settings"

const PALETTES = {
  rose: {
    dark: { accent: "#ff79b9", levels: ["#9e3c68", "#c84f88", "#f76aac", "#ffacd3"] },
    light: { accent: "#a82465", levels: ["#bc5285", "#ad3771", "#9c235e", "#821146"] },
  },
  blue: {
    dark: { accent: "#82baff", levels: ["#385c91", "#4e7bb9", "#6ea7ee", "#a8ceff"] },
    light: { accent: "#21599a", levels: ["#5881b2", "#396da8", "#245a98", "#17447d"] },
  },
  teal: {
    dark: { accent: "#65d8c7", levels: ["#2e716a", "#38948a", "#52c7b6", "#9cebdd"] },
    light: { accent: "#146b61", levels: ["#4d887f", "#337b70", "#16685e", "#10534b"] },
  },
}
type Accent = (typeof PALETTES)[Palette]["dark"]
type Appearance = { theme: Theme; accent: Accent; text: Messages; language: Language }
const syncTime = {
  es: new Intl.DateTimeFormat("es", { hour: "2-digit", minute: "2-digit", hour12: false }),
  en: new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit" }),
}
const ACCOUNT_METRICS = [
  "lifetimeTokens",
  "peakDailyTokens",
  "longestRunningTurnSec",
  "currentStreakDays",
  "longestStreakDays",
] as const

function record(value: unknown) {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {}
}

/**
 * Formats the time until a reported quota reset.
 *
 * @remarks
 * An elapsed reset time does not confirm that Codex has opened a new window. The label reports
 * that verification is pending rather than assuming the limit has reset.
 */
function quotaCountdown(resetAt: number | null, now: number, text: Messages, compact = false) {
  if (resetAt === null) return compact ? "—" : text.noResetTime
  const seconds = Math.ceil((resetAt - now) / 1000)
  if (seconds <= 0) return compact ? text.checking : text.checkingReset
  const days = Math.floor(seconds / 86_400)
  const hours = Math.floor(seconds / 3600) % 24
  const minutes = Math.floor(seconds / 60) % 60
  const remaining = [
    days ? `${days}d` : "",
    days || hours ? `${hours}h` : "",
    days || hours || minutes ? `${minutes}m` : "",
    `${seconds % 60}s`,
  ]
    .filter(Boolean)
    .join(" ")
  return compact ? remaining : `${text.resetIn} ${remaining}`
}

/** Returns separate filled and unfilled segments so the renderer can color them independently. */
function quotaBar(used: number, width = QUOTA_BAR_WIDTH) {
  // A partial glyph represents up to seven eighths of a column without increasing the bar's width.
  const fill = Math.round((Math.max(0, Math.min(100, used)) / 100) * width * 8)
  const solid = Math.floor(fill / 8)
  const partial = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"][fill % 8]
  return ["█".repeat(solid) + partial, "░".repeat(width - solid - Number(Boolean(partial)))]
}

function formatTokens(value: number | null, language: Language) {
  return value === null ? "—" : Math.round(value).toLocaleString(language)
}

function formatDuration(seconds: number | null) {
  if (seconds === null || seconds <= 0) return "—"
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainder = Math.floor(seconds % 60)
  if (hours) return `${hours}h ${minutes}m ${remainder}s`
  if (minutes) return `${minutes}m ${remainder}s`
  return `${remainder}s`
}

function formatDays(days: number | null, text: Messages) {
  return days === null ? "—" : `${days} ${days === 1 ? text.day : text.days}`
}

/** Formats each account metric without treating a missing value as a measured zero. */
function formatMetric(key: (typeof ACCOUNT_METRICS)[number], value: number | null, appearance: Appearance) {
  if (key === "longestRunningTurnSec") return formatDuration(value)
  if (key === "currentStreakDays" || key === "longestStreakDays") return formatDays(value, appearance.text)
  return formatTokens(value, appearance.language)
}

function accentPalette(theme: Theme, palette: Palette) {
  // Use the base text color as a proxy for terminal contrast when selecting the accent palette.
  const { r, g, b } = theme.text.base
  return PALETTES[palette][0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5 ? "light" : "dark"]
}

function measureWidth(setWidth: (width: number) => void, padding = 0) {
  return function (this: BoxRenderable) {
    const width = this.width - padding
    // Defer the reactive update until after the renderer's size-change callback returns.
    if (width > 0) queueMicrotask(() => setWidth(width))
  }
}

/** Moves the value below the label when both cannot fit on one line without wrapping the value. */
function MetricRow(props: Appearance & { label: string; value: string; width: number; primary?: boolean }) {
  const stacked = () => props.label.length + 1 + props.value.length > props.width
  return (
    <box flexDirection={stacked() ? "column" : "row"} justifyContent="space-between" columnGap={1}>
      <text fg={props.theme.text.muted} wrapMode="word">
        {props.label}
      </text>
      <text
        fg={props.primary ? props.accent.accent : props.theme.text.base}
        alignSelf={stacked() ? "flex-end" : "auto"}
        flexShrink={0}
        wrapMode="none"
      >
        <b>{props.value}</b>
      </text>
    </box>
  )
}

/** Renders one quota window, distinguishing an unavailable window from one with zero usage. */
function QuotaRow(
  props: Appearance & {
    label: string
    window: QuotaWindow | null
    now: number
    inline: boolean
    width: number
    countdown: boolean
  },
) {
  const accent = () => props.accent.accent
  const muted = () => props.theme.text.muted
  const percent = () => `${(props.window?.used ?? 0).toLocaleString(props.language, { maximumFractionDigits: 2 })}%`
  const countdownWidth = 15
  // Reserve space for the labels and inline countdown first. The bar can shrink to zero columns.
  const barWidth = () =>
    Math.max(
      0,
      Math.min(
        props.inline ? 7 : QUOTA_BAR_WIDTH,
        props.width - props.label.length - percent().length - 2 - (props.inline ? countdownWidth + 1 : 0),
      ),
    )
  const bar = createMemo(() => quotaBar(props.window?.used ?? 0, barWidth()))
  const countdown = () => {
    const full = quotaCountdown(props.window?.resetAt ?? null, props.now, props.text)
    return full.length <= props.width
      ? full
      : quotaCountdown(props.window?.resetAt ?? null, props.now, props.text, true)
  }

  return (
    <box flexDirection="column">
      <box flexDirection="row" justifyContent="space-between" columnGap={1}>
        <text fg={props.theme.text.base}>
          <b>{props.label}</b>
        </text>
        <Show when={props.window} fallback={<text fg={muted()}>{props.text.missing}</text>}>
          {(window) => (
            <box flexDirection="row" columnGap={1} flexShrink={0}>
              <text fg={props.theme.text.base} flexShrink={0} wrapMode="none">
                <span style={{ fg: accent() }}>{bar()[0]}</span>
                <span style={{ fg: muted() }}>{bar()[1]}</span>
                {(barWidth() ? " " : "") + percent()}
              </text>
              <Show when={props.inline}>
                <text fg={muted()} width={countdownWidth} wrapMode="none" textAlign="right">
                  {quotaCountdown(window().resetAt, props.now, props.text, true)}
                </text>
              </Show>
            </box>
          )}
        </Show>
      </box>
      <Show when={props.countdown && !props.inline && props.window}>
        <text fg={muted()} alignSelf="flex-end" wrapMode="none">
          {countdown()}
        </text>
      </Show>
    </box>
  )
}

/**
 * Renders both quota windows and indicates whether the displayed snapshot is current or stale.
 *
 * @remarks
 * Without a successful snapshot, the panel reports loading or failure. If a refresh fails after
 * a successful read, it retains the previous values and marks them as stale.
 */
function QuotaPanel(
  props: Appearance & {
    quota: CodexQuota | null
    error: boolean
    now: number
    width: number
    short: boolean
    preferences: Preferences
  },
) {
  // Use the inline countdown to save vertical space only when the sidebar is wide enough.
  const inline = () => props.preferences.countdown && props.short && props.width >= 33
  const muted = () => props.theme.text.muted
  const accent = () => props.accent.accent
  const warning = () => props.theme.text.feedback.warning.base
  return (
    <box flexDirection="column" gap={props.short ? 0 : 1}>
      <box flexDirection="row" justifyContent="space-between" columnGap={1}>
        <text fg={accent()}>
          <b>{props.text.limits}</b>
        </text>
        <Show when={props.quota && props.width >= 20}>
          <text fg={muted()} flexShrink={0}>
            {inline() ? props.text.reset : props.text.usage}
          </text>
        </Show>
      </box>
      <Show
        when={props.quota}
        fallback={
          <text fg={props.error ? warning() : muted()}>
            {props.error ? props.text.limitsError : props.text.limitsLoading}
          </text>
        }
      >
        {(snapshot) => (
          <box flexDirection="column" gap={props.short ? 0 : 1}>
            <For each={["fiveHours", "weekly"] as const}>
              {(key) => (
                <Show when={props.preferences[key]}>
                  <QuotaRow
                    label={props.text[key]}
                    window={snapshot()[key]}
                    now={props.now}
                    inline={inline()}
                    countdown={props.preferences.countdown}
                    width={props.width}
                    theme={props.theme}
                    accent={props.accent}
                    text={props.text}
                    language={props.language}
                  />
                </Show>
              )}
            </For>
            <Show when={props.error}>
              <text fg={warning()}>{props.text.lastData}</text>
            </Show>
          </box>
        )}
      </Show>
    </box>
  )
}

type SessionCache = TuiContext["data"]["session"]
type SubagentState = "running" | "succeeded" | "failed" | "interrupted" | "waiting"
type SubagentModel = { id: string; providerID: string; variant?: string }

/** Parses a model reference from a subagent tool call: `provider/model` with an optional `#variant` suffix. */
function requestedModel(value: unknown): SubagentModel | undefined {
  if (typeof value !== "string") return
  const [ref, variant] = value.split("#", 2)
  const separator = ref.indexOf("/")
  if (separator < 1 || separator === ref.length - 1) return
  return {
    providerID: ref.slice(0, separator),
    id: ref.slice(separator + 1),
    ...(variant ? { variant } : {}),
  }
}

function taskTitle(title: string, model: string, effort: string) {
  if (!effort) return title
  // Remove only a delimited suffix matching the model effort displayed separately in the panel.
  const efforts: Record<string, string[]> = {
    low: ["low", "bajo", "baja"],
    medium: ["medium", "medio", "media"],
    high: ["high", "alto", "alta"],
    xhigh: ["xhigh", "extra high", "very high", "muy alto"],
    max: ["max", "maximum", "máximo"],
  }
  const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const variant = effort.toLowerCase()
  const effortLabels = Object.hasOwn(efforts, variant) ? efforts[variant] : [effort]
  const modelLabels = [model, model.replace(/^gpt-\d+(?:\.\d+)?-/i, "").replace(/[-_]/g, " ")].filter(Boolean)
  const details = [
    ...effortLabels.map(escape),
    ...modelLabels.flatMap((label) =>
      effortLabels.map((variant) => `${escape(label)}\\s*(?:[·#|—–-]\\s*|\\s+)${escape(variant)}`),
    ),
  ]
  const suffix = new RegExp(`\\s*[·|—–-]\\s*(?:${details.join("|")})$`, "i")
  return title.replace(suffix, "").trim()
}

/**
 * Builds sidebar entries from unarchived child sessions in the current session family.
 *
 * @remarks
 * Parent tool calls supply task descriptions and requested models. For an active session,
 * only a reply from the current run can supply the displayed model. If no eligible reply
 * provides a model, fall back to the stored session model and then to the tool request.
 */
function subagentEntries(sessions: SessionCache, sessionID: string) {
  const followups = new Map<string, Map<string, { description?: string; model?: SubagentModel }>>()

  function taskFor(parentID: string, childID: string) {
    // Index each parent transcript once per evaluation because sibling sessions share its tool calls.
    let tasks = followups.get(parentID)
    if (!tasks) {
      tasks = new Map()
      followups.set(parentID, tasks)
      const messages = sessions.message.list(parentID)
      for (const message of messages) {
        if (message.type !== "assistant") continue
        for (const part of message.content) {
          if (part.type !== "tool" || part.name !== "subagent" || part.state.status === "streaming") continue
          const input = record(part.state.input)
          const metadata = record(part.state.metadata)
          // Prefer the session ID returned by the tool. Failed calls cannot fall back to the requested ID.
          const id =
            metadata.sessionID ?? metadata.sessionId ?? (part.state.status !== "error" ? input.sessionID : undefined)
          if (typeof id !== "string") continue
          const { description, model } = input
          tasks.set(id, {
            ...(typeof description === "string" && description.trim() ? { description } : {}),
            model: requestedModel(model),
          })
        }
      }
    }
    return tasks.get(childID)
  }

  return sessions
    .family(sessionID)
    .flatMap((id) => {
      const child = sessions.get(id)
      if (!child?.parentID || child.time.archived != null) return []
      const state: SubagentState = sessions.status(id) === "running" ? "running" : (child.outcome ?? "waiting")
      const task = taskFor(child.parentID, id)
      const title = (task?.description ?? child.title ?? "").replace(/\s+/g, " ").trim()
      const assistant = sessions.message.list(id).findLast((message) => message.type === "assistant")
      // While a reused session is running, a reply from a previous run may report a different model.
      const inCurrentRun = assistant && assistant.time.created >= (child.time.busy ?? 0)
      const model = (state !== "running" || inCurrentRun ? assistant?.model : undefined) ?? child.model ?? task?.model
      return [
        {
          id,
          name: child.agent,
          title: taskTitle(title, model?.id ?? "", model?.variant ?? ""),
          model: model?.id,
          effort: model?.variant,
          state,
          updated: child.time.updated,
        },
      ]
    })
    .sort((a, b) => Number(b.state === "running") - Number(a.state === "running") || b.updated - a.updated)
}

/** Summarizes linked subagents and lets the user open a child session; it does not replay their activity. */
function SubagentPanel(
  props: Appearance & {
    sessionID: string
    context: TuiContext
    width: number
    short: boolean
    preferences: Preferences
  },
) {
  const entries = createMemo(() => subagentEntries(props.context.data.session, props.sessionID))
  const active = createMemo(() => entries().filter((entry) => entry.state === "running").length)
  const theme = () => props.context.theme
  const muted = () => theme().text.muted
  const accent = () => props.accent.accent

  function stateColor(state: SubagentState) {
    if (state === "running") return accent()
    if (state === "failed" || state === "interrupted") return theme().text.feedback.warning.base
    return muted()
  }

  function renderEntries() {
    return (
      <For each={entries()}>
        {(entry, index) => (
          <box
            flexDirection="column"
            marginTop={index() > 0 && !props.short ? 1 : 0}
            onMouseUp={(event) => {
              if (event.button === 0 && entry.id !== props.sessionID) {
                props.context.ui.router.navigate({ type: "session", sessionID: entry.id })
              }
            }}
          >
            <box flexDirection="row" justifyContent="space-between" columnGap={1}>
              <text fg={theme().text.base} selectable={false} wrapMode="none" truncate>
                <Show when={props.preferences.agentStatus}>
                  <span style={{ fg: stateColor(entry.state) }}>{entry.state === "running" ? "● " : "○ "}</span>
                </Show>
                <b>{entry.name || props.text.subagent}</b>
              </text>
              <Show when={props.preferences.agentStatus}>
                <text fg={stateColor(entry.state)} flexShrink={0} selectable={false} wrapMode="none">
                  {props.text[entry.state]}
                </text>
              </Show>
            </box>
            <Show when={props.preferences.agentModel || props.preferences.agentEffort}>
              <text fg={muted()} selectable={false} wrapMode="none" truncate>
                {[
                  props.preferences.agentModel ? (entry.model ?? props.text.noModel) : "",
                  props.preferences.agentEffort ? (entry.effort ?? props.text.defaultEffort) : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </text>
            </Show>
            <Show when={props.preferences.agentTask}>
              <text fg={muted()} selectable={false} wrapMode="word">
                {entry.title || props.text.noTask}
              </text>
            </Show>
          </box>
        )}
      </For>
    )
  }

  return (
    <Show when={entries().length > 0 || !props.short}>
      <box flexDirection="column" gap={props.short ? 0 : 1}>
        <box flexDirection={props.width >= 23 ? "row" : "column"} justifyContent="space-between" columnGap={1}>
          <text fg={accent()}>
            <b>{props.text.subagents}</b>
          </text>
          <Show when={props.preferences.activeCount && entries().length > 0}>
            <text fg={theme().text.base} flexShrink={0} wrapMode="none">
              {active()} {props.text.runningCount}
            </text>
          </Show>
        </box>
        <Show when={entries().length > 0} fallback={<text fg={muted()}>{props.text.noSubagents}</text>}>
          <box flexDirection="column">{renderEntries()}</box>
        </Show>
      </box>
    </Show>
  )
}

/**
 * Renders one UTC calendar year with year navigation and per-day token totals on hover.
 *
 * @remarks
 * The selected year stays within the current snapshot's bounds. The calendar module computes
 * the display spacing and mouse hit-test offsets from the same column grid.
 */
function ActivityChart(
  props: Appearance & {
    chart: Activity
    width: number
    short: boolean
    preferences: Preferences
  },
) {
  // An unset selection follows the latest year as new snapshots arrive or the UTC year changes.
  const [selectedYear, setSelectedYear] = createSignal<number>()
  const [hovered, setHovered] = createSignal<ActivityDay | null>(null)
  const dayDetail = () => (props.preferences.dayDetails ? hovered() : null)
  const dateLabel = (day: number) => shortDate(day, props.language)
  const year = () =>
    Math.max(props.chart.firstYear, Math.min(props.chart.latestYear, selectedYear() ?? props.chart.latestYear))
  const page = createMemo(() => activityYear(props.chart, year()))
  const weekdayWidth = () => (props.width < 18 ? 2 : WEEKDAY_WIDTH)
  const bands = createMemo(() => chartBands(props.width - weekdayWidth(), page().weeks, weekdayWidth(), props.language))
  const dateRange = () => {
    const { start, end } = page()
    return start === end ? dateLabel(start) : `${dateLabel(start)} – ${dateLabel(end)}`
  }
  const title = () => {
    const day = dayDetail()
    return day ? dateLabel(day.date) : props.text.activity
  }
  const subtitle = () => {
    const day = dayDetail()
    return day ? `${formatTokens(day.tokens, props.language)} tokens` : dateRange()
  }
  const fits = () => props.width >= title().length + 1 + subtitle().length
  const muted = () => props.theme.text.muted
  const accent = () => props.accent.accent
  const yearLimit = (direction: number) => (direction < 0 ? props.chart.firstYear : props.chart.latestYear)

  function yearArrow(direction: number) {
    const enabled = () => year() !== yearLimit(direction)
    return (
      <text
        fg={enabled() ? accent() : muted()}
        selectable={false}
        width={3}
        textAlign="center"
        onMouseUp={(event) => {
          if (event.button !== 0 || !enabled()) return
          const next = year() + direction
          setHovered(null)
          setSelectedYear(next === props.chart.latestYear ? undefined : next)
        }}
      >
        {direction < 0 ? "‹" : "›"}
      </text>
    )
  }

  return (
    <box flexDirection="column" gap={props.short ? 0 : 1} width="100%">
      <box flexDirection="column">
        <box flexDirection={fits() ? "row" : "column"} justifyContent="space-between" columnGap={1}>
          <text fg={accent()}>
            <b>{title()}</b>
          </text>
          <text fg={muted()} flexShrink={0} wrapMode="none" truncate>
            {subtitle()}
          </text>
        </box>
        <Show when={props.preferences.yearNavigation && props.chart.firstYear !== props.chart.latestYear}>
          <box flexDirection="row" alignSelf="flex-end" columnGap={1}>
            {yearArrow(-1)}
            <text fg={props.theme.text.base}>
              <b>{year()}</b>
            </text>
            {yearArrow(1)}
          </box>
        </Show>
      </box>
      <box flexDirection="column" gap={1} width="100%">
        <For each={bands()}>
          {(band) => (
            <box flexDirection="column">
              <text fg={muted()} wrapMode="none">
                {" ".repeat(weekdayWidth()) + band.axis}
              </text>
              <For each={band.rows}>
                {(row) => (
                  <text
                    fg={muted()}
                    wrapMode="none"
                    selectable={false}
                    onMouseMove={(event) => {
                      if (!props.preferences.dayDetails || !event.currentTarget) return
                      // Convert terminal coordinates to row coordinates. Cell offsets already include weekday labels.
                      const x = event.x - event.currentTarget.x
                      const cell = row.cells.find(({ start }) => x >= start && x < start + band.cellWidth)
                      setHovered(cell?.day ?? null)
                    }}
                    onMouseOut={() => setHovered(null)}
                  >
                    {row.label.padEnd(weekdayWidth())}
                    <For each={row.cells}>
                      {({ day, gap }) => (
                        <span style={{ fg: day?.level ? props.accent.levels[day.level - 1] : muted() }}>
                          {gap +
                            (day?.level
                              ? LEVEL_GLYPHS[day.level].repeat(band.cellWidth)
                              : (day ? LEVEL_GLYPHS[0] : " ").padEnd(band.cellWidth))}
                        </span>
                      )}
                    </For>
                  </text>
                )}
              </For>
            </box>
          )}
        </For>
      </box>
    </box>
  )
}

/**
 * Registers the Codex sidebar, user preferences, and manual refresh in OpenCode.
 *
 * @remarks
 * Account snapshots and background refreshes belong to the plugin instance. Each sidebar render
 * owns its layout and interaction state, and reads subagent data for the session it displays.
 */
export default Plugin.define({
  id: "opencode.codex-account-activity",
  setup(context) {
    const abort = new AbortController()
    const [stored, updatePreferences] = context.storage.store("preferences", { initial: DEFAULT_PREFERENCES })
    const [alertState, updateAlertState] = context.storage.memory<QuotaAlertState>("five-hour-alert", {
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
    // The countdown needs second-level updates. The calendar only needs a new snapshot or a UTC day change.
    const utcDay = createMemo(() => Math.floor(now() / DAY_MS) * DAY_MS)
    const chart = createMemo(() => {
      const current = usage()
      return current ? activityHeatmap(current.dailyUsageBuckets, new Date(utcDay())) : null
    })
    // Deduplicate requests per endpoint so that activity and rate limits can refresh independently.
    let activityJob: Promise<void> | undefined
    let quotaJob: Promise<CodexQuota | null> | undefined
    let queuedQuota: ReturnType<typeof setTimeout> | undefined
    let lastQuotaAttempt = 0
    const checkedResets = new Set<number>()
    let settingsOpen = false

    // Keep the last successful activity snapshot and its timestamp if a refresh fails.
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

    // A direct refresh supersedes queued work and preserves the previous quota snapshot on failure.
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
            const alert = quotaAlert(alertState, result.fiveHours, preferences().alertThreshold, Date.now())
            updateAlertState((draft) => {
              Object.assign(draft, alert.state)
            })
            if (alert.notify && result.fiveHours) {
              const percent = result.fiveHours.used.toLocaleString(preferences().language, { maximumFractionDigits: 2 })
              context.ui.toast.show({ message: `${text().quotaWarning} ${percent}%.`, variant: "warning" })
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

    function queueQuotaRefresh() {
      if (abort.signal.aborted || queuedQuota) return
      // Coalesce session completions and expired resets. Allow usage to settle and respect the quota cooldown.
      queuedQuota = setTimeout(
        () => {
          queuedQuota = undefined
          if (quotaJob) {
            // Schedule another attempt after the current read so a trigger received in flight is not lost.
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
    // Check the last attempt so event-driven refreshes also postpone the periodic quota read.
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
              await openSettings(
                context.ui.dialog,
                preferences,
                async (mutation) => {
                  try {
                    await updatePreferences(mutation)
                  } catch {
                    if (!abort.signal.aborted) context.ui.toast.show({ message: text().saveFailed, variant: "warning" })
                  }
                },
                abort.signal,
                (labels) =>
                  openResetMenu({
                    dialog: context.ui.dialog,
                    text: labels,
                    signal: abort.signal,
                    read: freshQuota,
                    consume: (request) => consumeReset(request, abort.signal),
                    pending: () => resetState.pending,
                    setPending: (pending) => {
                      updateResetState((draft) => {
                        draft.pending = pending
                      })
                    },
                  }),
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
      render: (input) => {
        const dimensions = useTerminalDimensions()
        const short = () => dimensions().height < COMPACT_TERMINAL_HEIGHT
        const appearance = createMemo<Appearance>(() => ({
          theme: context.theme,
          accent: accentPalette(context.theme, preferences().palette),
          text: text(),
          language: preferences().language,
        }))
        const showActivity = () => preferences().account || preferences().activity
        const [width, setWidth] = createSignal(35)
        const [panel, setPanel] = createSignal<BoxRenderable>()
        createEffect(() => {
          const box = panel()
          const theme = context.theme
          if (!box || !(showActivity() || preferences().limits || preferences().subagents)) return
          let disposed = false
          let restore: (() => void) | undefined
          // Defer the ancestor lookup until OpenTUI has had a chance to attach the panel to the host layout.
          queueMicrotask(() => {
            if (!disposed && !box.isDestroyed) restore = styleSidebarScrollbar(box, theme, ScrollBoxRenderable)
          })
          // Invalidate deferred work and restore the palette before the effect reruns or is disposed.
          onCleanup(() => {
            disposed = true
            restore?.()
          })
        })
        return (
          <box
            ref={setPanel}
            flexDirection="column"
            gap={1}
            paddingRight={SIDEBAR_RIGHT_GUTTER}
            onSizeChange={measureWidth(setWidth, SIDEBAR_RIGHT_GUTTER)}
          >
            <Show when={showActivity()}>
              <Show when={preferences().account}>
                <text fg={appearance().accent.accent}>
                  <b>{text().account}</b>
                </text>
              </Show>
              <Show
                when={usage()?.summary}
                fallback={
                  <text fg={error() ? context.theme.text.feedback.warning.base : context.theme.text.muted}>
                    {loading() ? text().activityLoading : error() ? text().activityError : ""}
                  </text>
                }
              >
                {(summary) => (
                  <Show when={preferences().account && ACCOUNT_METRICS.some((key) => preferences()[key])}>
                    <box flexDirection="column">
                      <For each={ACCOUNT_METRICS}>
                        {(key) => (
                          <Show when={preferences()[key]}>
                            <MetricRow
                              {...appearance()}
                              width={width()}
                              primary={key === "lifetimeTokens"}
                              label={text()[key]}
                              value={formatMetric(key, summary()[key], appearance())}
                            />
                          </Show>
                        )}
                      </For>
                    </box>
                  </Show>
                )}
              </Show>
              <Show when={preferences().activity && usage()}>
                <Show when={chart()} fallback={<text fg={context.theme.text.muted}>{text().noActivity}</text>}>
                  {(data) => (
                    <ActivityChart
                      {...appearance()}
                      chart={data()}
                      width={width()}
                      short={short()}
                      preferences={preferences()}
                    />
                  )}
                </Show>
              </Show>
              <Show when={preferences().account && preferences().syncStatus && usage()}>
                <box flexDirection="row" justifyContent="space-between" columnGap={1}>
                  <text fg={error() ? context.theme.text.feedback.warning.base : context.theme.text.muted}>
                    {loading() ? text().updating : error() ? text().stale : text().updated}
                  </text>
                  <Show when={!loading() && updatedAt()}>
                    {(time) => (
                      <text fg={context.theme.text.muted} flexShrink={0} wrapMode="none">
                        {syncTime[preferences().language].format(time())}
                      </text>
                    )}
                  </Show>
                </box>
              </Show>
            </Show>
            <Show when={preferences().limits}>
              <QuotaPanel
                {...appearance()}
                quota={quota()}
                error={quotaError()}
                now={now()}
                width={width()}
                short={short()}
                preferences={preferences()}
              />
            </Show>
            <Show when={preferences().subagents}>
              <SubagentPanel
                {...appearance()}
                sessionID={input.sessionID}
                context={context}
                width={width()}
                short={short()}
                preferences={preferences()}
              />
            </Show>
          </box>
        )
      },
    })

    // Plugin teardown covers requests, timers, and subscriptions that outlive an individual sidebar render.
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
