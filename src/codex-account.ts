import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { version } from "../package.json"

export type UsageBucket = {
  startDate: string
  tokens: number
}

export type CodexUsage = {
  summary: {
    lifetimeTokens: number | null
    peakDailyTokens: number | null
    longestRunningTurnSec: number | null
    currentStreakDays: number | null
    longestStreakDays: number | null
  }
  dailyUsageBuckets: UsageBucket[]
}

export type QuotaWindow = {
  used: number
  resetAt: number | null
}

export type CodexQuota = {
  fiveHours: QuotaWindow | null
  weekly: QuotaWindow | null
}

const INITIALIZE_ID = 0
const READ_ID = 1
const REQUEST_TIMEOUT_MS = 20_000
const FIVE_HOUR_WINDOW_MINUTES = 300
const WEEKLY_WINDOW_MINUTES = 10_080
const APP_SERVER_ARGS = ["app-server"]

function codexCommand() {
  if (process.platform !== "win32") return { command: "codex", args: APP_SERVER_ARGS }

  // The npm shim is a batch file. Prefer its JS entrypoint so no shell is needed.
  const entry = process.env.APPDATA
    ? join(process.env.APPDATA, "npm", "node_modules", "@openai", "codex", "bin", "codex.js")
    : undefined

  if (entry && existsSync(entry)) return { command: "node", args: [entry, ...APP_SERVER_ARGS] }

  // Other Windows installations can expose either an executable or a batch shim on PATH.
  // This command is fixed; do not interpolate user input into it.
  return {
    command: process.env.ComSpec || "cmd.exe",
    args: ["/d", "/s", "/c", "codex app-server"],
  }
}

function readCodexAccount<T>(
  method: "account/usage/read" | "account/rateLimits/read",
  decode: (result: unknown) => T,
  signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted()
  const target = codexCommand()
  const child = spawn(target.command, target.args, {
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
  })
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })

  return new Promise((resolve, reject) => {
    let finished = false
    let initialized = false
    const timeout = setTimeout(() => fail(new Error("Codex app-server timed out")), REQUEST_TIMEOUT_MS)
    const abort = () => fail(new Error("Codex request cancelled"))

    function cleanup() {
      finished = true
      clearTimeout(timeout)
      signal.removeEventListener("abort", abort)
      lines.close()
      child.stdin.end()
      if (child.exitCode === null && child.signalCode === null) child.kill()
    }

    function fail(error: unknown) {
      if (finished) return
      cleanup()
      reject(error)
    }

    function send(message: unknown) {
      child.stdin.write(`${JSON.stringify(message)}\n`)
    }

    signal.addEventListener("abort", abort, { once: true })
    child.on("error", fail)
    child.stdin.on("error", fail)
    lines.on("error", fail)
    child.on("close", (code) => fail(new Error(`Codex app-server exited (${code ?? "unknown"})`)))

    lines.on("line", (line) => {
      if (finished) return
      let input: unknown
      try {
        input = JSON.parse(line)
      } catch {
        // Ignore non-protocol output. The timeout bounds the wait for a valid response.
        return
      }

      const message = asRecord(input)
      if (message.id === INITIALIZE_ID && !initialized) {
        if (message.error != null || !Object.hasOwn(message, "result")) {
          fail(new Error("Codex app-server initialization failed"))
          return
        }
        initialized = true
        // The app-server requires this notification before accepting account requests.
        send({ method: "initialized", params: {} })
        send({ method, id: READ_ID })
        return
      }

      if (!initialized || message.id !== READ_ID) return
      if (message.error != null || !Object.hasOwn(message, "result")) {
        fail(new Error(`Codex app-server request failed: ${method}`))
        return
      }

      try {
        const result = decode(message.result)
        cleanup()
        resolve(result)
      } catch (error) {
        fail(error)
      }
    })

    send({
      method: "initialize",
      id: INITIALIZE_ID,
      params: {
        clientInfo: {
          name: "opencode_codex_account_activity",
          title: "OpenCode Codex Account Activity",
          version,
        },
      },
    })
  })
}

/** Read account activity without starting a model turn. Availability varies by Codex release. */
export async function readUsage(signal: AbortSignal): Promise<CodexUsage> {
  return readCodexAccount("account/usage/read", decodeUsage, signal)
}

/** Read the rate-limit snapshot independently of account activity. */
export async function readQuota(signal: AbortSignal): Promise<CodexQuota> {
  return readCodexAccount("account/rateLimits/read", decodeQuota, signal)
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

/** Normalize untrusted app-server activity data before it reaches the UI. */
export function decodeUsage(value: unknown): CodexUsage {
  const result = asRecord(value)
  const summary = asRecord(result.summary)
  if (!Object.hasOwn(summary, "lifetimeTokens")) {
    throw new Error("Codex returned an unsupported usage response")
  }

  // Codex uses null for unavailable metrics; zero would imply measured inactivity.
  const nonnegative = (value: unknown) => (finiteNumber(value) && value >= 0 ? value : null)
  const buckets: unknown[] = Array.isArray(result.dailyUsageBuckets) ? result.dailyUsageBuckets : []
  const dailyUsageBuckets = buckets.flatMap((bucket) => {
    const { startDate, tokens } = asRecord(bucket)
    return typeof startDate === "string" && finiteNumber(tokens) ? [{ startDate, tokens }] : []
  })

  return {
    summary: {
      lifetimeTokens: nonnegative(summary.lifetimeTokens),
      peakDailyTokens: nonnegative(summary.peakDailyTokens),
      longestRunningTurnSec: nonnegative(summary.longestRunningTurnSec),
      currentStreakDays: nonnegative(summary.currentStreakDays),
      longestStreakDays: nonnegative(summary.longestStreakDays),
    },
    dailyUsageBuckets,
  }
}

/** Support both named limit buckets and the older single-bucket response. */
export function decodeQuota(value: unknown): CodexQuota {
  const result = asRecord(value)
  const legacy = asRecord(result.rateLimits)
  // Do not show another product's usage as Codex usage.
  const bucket = asRecord(
    asRecord(result.rateLimitsByLimitId).codex ??
      (legacy.limitId == null || legacy.limitId === "codex" ? legacy : null),
  )

  function readWindow(value: unknown) {
    const { usedPercent, windowDurationMins, resetsAt } = asRecord(value)
    if (!finiteNumber(usedPercent) || !finiteNumber(windowDurationMins)) return null
    // The app-server reports Unix seconds, while Date.now() and the UI use milliseconds.
    const resetAt = finiteNumber(resetsAt) ? resetsAt * 1000 : NaN
    return {
      minutes: windowDurationMins,
      window: {
        used: Math.max(0, Math.min(100, usedPercent)),
        resetAt: Number.isFinite(resetAt) && resetAt > 0 ? resetAt : null,
      },
    }
  }

  const windows = [readWindow(bucket.primary), readWindow(bucket.secondary)]
  return {
    fiveHours: windows.find((entry) => entry?.minutes === FIVE_HOUR_WINDOW_MINUTES)?.window ?? null,
    weekly: windows.find((entry) => entry?.minutes === WEEKLY_WINDOW_MINUTES)?.window ?? null,
  }
}
