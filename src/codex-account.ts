import { spawn, type ChildProcessByStdio } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { createInterface } from "node:readline"
import type { Readable, Writable } from "node:stream"
import { version } from "../package.json"

/** A daily token total whose `YYYY-MM-DD` date is interpreted as UTC by the activity calendar. */
export type UsageBucket = {
  startDate: string
  tokens: number
}

/** An account activity snapshot. A null summary metric is unavailable, not a measured zero. */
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

/** A single Codex rate-limit window after normalization. */
export type QuotaWindow = {
  /** Percentage of the window consumed, on a scale from 0 to 100 inclusive. */
  used: number
  /** Reported reset time in Unix milliseconds, or null if there is no valid timestamp. */
  resetAt: number | null
}

/** A rate-limit snapshot. A null window means the response did not provide a usable entry for its duration. */
export type CodexQuota = {
  fiveHours: QuotaWindow | null
  weekly: QuotaWindow | null
  accountId?: string
  resetCredits?: ResetCredits
}

/** A null credit list means Codex reported a count without itemized credits. */
export type ResetCredits = { availableCount: number; credits: readonly ResetCredit[] | null }
export type ResetCredit = { id: string; title: string | null; expiresAt: number | null }
export type ResetRequest = { idempotencyKey: string; creditId?: string }
export type ResetOutcome = "reset" | "nothingToReset" | "noCredit" | "alreadyRedeemed"

type AccountMethod = "account/usage/read" | "account/rateLimits/read" | "account/rateLimitResetCredit/consume"

const INITIALIZE_ID = 0
const READ_ID = 1
const REQUEST_TIMEOUT_MS = 20_000
const FIVE_HOUR_WINDOW_MINUTES = 300
const WEEKLY_WINDOW_MINUTES = 10_080
const APP_SERVER_ARGS = ["app-server"]

function codexCommand() {
  if (process.platform !== "win32") return { command: "codex", args: APP_SERVER_ARGS }

  // Bypass the Windows npm batch shim by invoking its JavaScript entry point directly.
  const entry = process.env.APPDATA
    ? join(process.env.APPDATA, "npm", "node_modules", "@openai", "codex", "bin", "codex.js")
    : undefined

  if (entry && existsSync(entry)) return { command: "node", args: [entry, ...APP_SERVER_ARGS] }

  // cmd.exe resolves both executables and batch shims on PATH. Keep its command string free of user input.
  return {
    command: process.env.ComSpec || "cmd.exe",
    args: ["/d", "/s", "/c", "codex app-server"],
  }
}

/** Starts Codex with pipes dedicated to the account protocol. */
function startCodex() {
  const target = codexCommand()
  return spawn(target.command, target.args, {
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
  })
}

/**
 * Runs one account request over the app-server's newline-delimited JSON transport.
 *
 * @remarks
 * Each request owns a fresh app-server process, and the deadline covers both initialization and the account read.
 * When the request settles, the client closes the transport and requests termination if the child is still running.
 * Tests can supply a local fixture process and a shorter deadline without changing the normal Codex launcher.
 *
 * @internal
 */
export function readCodexAccount<T>(
  method: AccountMethod,
  decode: (result: unknown) => T,
  signal: AbortSignal,
  {
    start = startCodex,
    timeoutMs = REQUEST_TIMEOUT_MS,
    params,
  }: {
    start?: () => ChildProcessByStdio<Writable, Readable, Readable | null>
    timeoutMs?: number
    params?: ResetRequest
  } = {},
): Promise<T> {
  signal.throwIfAborted()
  const child = start()
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })

  return new Promise((resolve, reject) => {
    let finished = false
    let initialized = false
    const timeout = setTimeout(() => fail(new Error("Codex app-server timed out")), timeoutMs)
    const abort = () => fail(new Error("Codex request cancelled"))

    // Mark the request complete before closing streams, which can trigger further events.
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
        // Tolerate non-JSON output without extending the request deadline.
        return
      }

      const message = asRecord(input)
      if (message.id === INITIALIZE_ID && !initialized) {
        if (message.error != null || !Object.hasOwn(message, "result")) {
          fail(new Error("Codex app-server initialization failed"))
          return
        }
        initialized = true
        // Complete the initialization handshake before issuing the account request.
        send({ method: "initialized", params: {} })
        send({ method, id: READ_ID, ...(params ? { params } : {}) })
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

/** Reads account activity without starting a model turn. Endpoint availability depends on the installed Codex release. */
export async function readUsage(signal: AbortSignal): Promise<CodexUsage> {
  return readCodexAccount("account/usage/read", decodeUsage, signal)
}

/** Reads the Codex rate-limit snapshot without querying account activity. */
export async function readQuota(signal: AbortSignal): Promise<CodexQuota> {
  return readCodexAccount("account/rateLimits/read", decodeQuota, signal)
}

/** Redeems one earned reset through the documented Codex app-server method. */
export async function consumeReset(request: ResetRequest, signal: AbortSignal): Promise<ResetOutcome> {
  return readCodexAccount("account/rateLimitResetCredit/consume", decodeResetOutcome, signal, { params: request })
}

/** Rejects unrecognized replies so they cannot be reported as completed redemptions. */
export function decodeResetOutcome(value: unknown): ResetOutcome {
  const { outcome } = asRecord(value)
  if (outcome === "reset" || outcome === "nothingToReset" || outcome === "noCredit" || outcome === "alreadyRedeemed") {
    return outcome
  }
  throw new Error("Codex returned an unsupported reset response")
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function finiteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

/**
 * Validates the account usage response and normalizes unavailable summary metrics.
 *
 * @remarks
 * This decoder validates bucket field types. Calendar date validity, duplicate dates, and chart eligibility
 * are handled by the activity calendar.
 *
 * @throws An error if the response lacks the expected `lifetimeTokens` field in its summary.
 */
export function decodeUsage(value: unknown): CodexUsage {
  const result = asRecord(value)
  const summary = asRecord(result.summary)
  if (!Object.hasOwn(summary, "lifetimeTokens")) {
    throw new Error("Codex returned an unsupported usage response")
  }

  // Preserve zero as a measured value; use null for missing or invalid metrics.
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

/** Normalizes the named or legacy Codex rate-limit bucket and identifies each window by duration. */
export function decodeQuota(value: unknown): CodexQuota {
  const result = asRecord(value)
  const legacy = asRecord(result.rateLimits)
  // Accept an unnamed legacy bucket for compatibility, but reject one explicitly labeled for another product.
  const bucket = asRecord(
    asRecord(result.rateLimitsByLimitId).codex ??
      (legacy.limitId == null || legacy.limitId === "codex" ? legacy : null),
  )

  function readWindow(value: unknown) {
    const { usedPercent, windowDurationMins, resetsAt } = asRecord(value)
    if (!finiteNumber(usedPercent) || !finiteNumber(windowDurationMins)) return null
    // Convert the server's Unix seconds to milliseconds for comparisons with Date.now().
    const resetAt = finiteNumber(resetsAt) ? resetsAt * 1000 : NaN
    return {
      minutes: windowDurationMins,
      window: {
        used: Math.max(0, Math.min(100, usedPercent)),
        resetAt: Number.isFinite(resetAt) && resetAt > 0 ? resetAt : null,
      },
    }
  }

  // Window duration identifies the limit; primary and secondary are not fixed duration labels.
  const windows = [readWindow(bucket.primary), readWindow(bucket.secondary)]
  return {
    fiveHours: windows.find((entry) => entry?.minutes === FIVE_HOUR_WINDOW_MINUTES)?.window ?? null,
    weekly: windows.find((entry) => entry?.minutes === WEEKLY_WINDOW_MINUTES)?.window ?? null,
    ...(typeof result.accountId === "string" && result.accountId.trim() ? { accountId: result.accountId } : {}),
    ...readResetCredits(result.rateLimitResetCredits),
  }
}

/** Exposes only supported, available credits while retaining the authoritative count. */
function readResetCredits(value: unknown): { resetCredits?: ResetCredits } {
  const { availableCount, credits } = asRecord(value)
  if (typeof availableCount !== "number" || !Number.isSafeInteger(availableCount) || availableCount < 0) return {}
  // An invalid detail payload is not equivalent to Codex explicitly returning a count-only response.
  const seen = new Set<string>()
  const rows = Array.isArray(credits)
    ? credits.flatMap((row): ResetCredit[] => {
        const { id, resetType, status, expiresAt, title } = asRecord(row)
        if (typeof id !== "string" || !id.trim() || seen.has(id) || status !== "available") return []
        if (resetType !== "codexRateLimits") return []
        if (expiresAt !== null && (!finiteNumber(expiresAt) || expiresAt <= 0 || !Number.isFinite(expiresAt * 1000))) {
          return []
        }
        seen.add(id)
        // Backend-provided titles are plain terminal text, not formatting or terminal escape sequences.
        const label =
          typeof title === "string"
            ? title
                .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
                .replace(/\s+/g, " ")
                .trim()
            : ""
        return [
          {
            id,
            expiresAt: expiresAt === null ? null : expiresAt * 1000,
            title: label.slice(0, 100) || null,
          },
        ]
      })
    : credits === null
      ? null
      : []
  return { resetCredits: { availableCount, credits: rows } }
}
