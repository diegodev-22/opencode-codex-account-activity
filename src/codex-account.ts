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

/**
 * A rate-limit snapshot. A null window means Codex did not provide a usable entry for its duration.
 *
 * @remarks
 * Older or partial replies may omit the account ID or credit summary. The reset
 * menu uses the account ID to check whether a redemption still targets the same account.
 */
export type CodexQuota = {
  fiveHours: QuotaWindow | null
  weekly: QuotaWindow | null
  accountId?: string
  resetCredits?: ResetCredits
}

/** The reported count and supported credit details. `null` denotes an explicit count-only reply. */
export type ResetCredits = { availableCount: number; credits: readonly ResetCredit[] | null }

/** One itemized credit, with a display-safe title and an expiry in Unix milliseconds, if provided. */
export type ResetCredit = { id: string; title: string | null; expiresAt: number | null }

/** A redemption intent. Reuse its idempotency key on retry; omit the credit ID to let Codex choose. */
export type ResetRequest = { idempotencyKey: string; creditId?: string }

/** Outcomes the client recognizes as definitive responses to a redemption request. */
export type ResetOutcome = "reset" | "nothingToReset" | "noCredit" | "alreadyRedeemed"

type AccountMethod = "account/usage/read" | "account/rateLimits/read" | "account/rateLimitResetCredit/consume"

const INITIALIZE_ID = 0
const ACCOUNT_REQUEST_ID = 1
const REQUEST_TIMEOUT_MS = 20_000
const FIVE_HOUR_WINDOW_MINUTES = 300
const WEEKLY_WINDOW_MINUTES = 10_080
const APP_SERVER_ARGS = ["app-server"]

/** Resolves the executable without relying on shell aliases or interpolating account inputs. */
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
 * Each request owns a fresh app-server process and a single deadline covering initialization and the account
 * operation. Responses are matched by request ID; notifications and unrelated output are ignored. When the
 * request settles, the client closes its streams and terminates the child if it is still running.
 *
 * @param method - The account operation to send after initialization.
 * @param decode - Validates and normalizes the untrusted `result` before resolving the request.
 * @param signal - Cancels the operation, including before the process is launched.
 * @param options - Optional request parameters, process launcher, and deadline override.
 * @returns The decoded result. The promise rejects on cancellation, timeout, protocol failure, or decode failure.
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
        send({ method, id: ACCOUNT_REQUEST_ID, ...(params ? { params } : {}) })
        return
      }

      if (!initialized || message.id !== ACCOUNT_REQUEST_ID) return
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

/**
 * Requests redemption of one earned rate-limit reset through the Codex app-server.
 *
 * @remarks
 * Confirmation and eligibility checks belong to the caller. If the transport fails
 * after the request is sent, the result is uncertain; a retry must reuse the same idempotency key.
 */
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

/**
 * Normalizes the Codex rate-limit and reset-credit data used by the sidebar.
 *
 * @remarks
 * A named Codex bucket takes precedence over the legacy response field.
 * Window duration, rather than slot order, identifies the five-hour and
 * weekly limits. Missing windows remain `null` independently of one another.
 */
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

  const windows = [readWindow(bucket.primary), readWindow(bucket.secondary)]
  return {
    fiveHours: windows.find((entry) => entry?.minutes === FIVE_HOUR_WINDOW_MINUTES)?.window ?? null,
    weekly: windows.find((entry) => entry?.minutes === WEEKLY_WINDOW_MINUTES)?.window ?? null,
    ...(typeof result.accountId === "string" && result.accountId.trim() ? { accountId: result.accountId } : {}),
    ...readResetCredits(result.rateLimitResetCredits),
  }
}

/**
 * Retains Codex's reported count while filtering itemized credits to supported, available entries.
 *
 * @remarks
 * The visible list can be shorter than the count. Only an explicit `null` detail
 * field means Codex supplied a count-only response. An omitted or malformed field
 * becomes an empty list so the UI cannot treat it as permission to choose implicitly.
 */
function readResetCredits(value: unknown): { resetCredits?: ResetCredits } {
  const { availableCount, credits } = asRecord(value)
  if (typeof availableCount !== "number" || !Number.isSafeInteger(availableCount) || availableCount < 0) return {}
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
        // Strip terminal control characters before rendering backend-provided titles as plain text.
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
