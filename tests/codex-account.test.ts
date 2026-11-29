import { describe, expect, test } from "bun:test"
import { decodeQuota, decodeUsage, readQuota, readUsage } from "../src/codex-account"

// Decoder tests use synthetic replies; process and protocol behavior belongs to the transport tests.
describe("Codex account usage", () => {
  test("keeps unavailable metrics distinct from measured zeros", () => {
    // A zero-day streak is a valid measurement. Omitted metrics and a null bucket list are not measurements.
    expect(decodeUsage({ summary: { lifetimeTokens: null, currentStreakDays: 0 }, dailyUsageBuckets: null })).toEqual({
      summary: {
        lifetimeTokens: null,
        peakDailyTokens: null,
        longestRunningTurnSec: null,
        currentStreakDays: 0,
        longestStreakDays: null,
      },
      dailyUsageBuckets: [],
    })
  })

  test("rejects an unrecognized response and filters malformed daily buckets", () => {
    // Reject an unknown summary shape, but retain usable entries when only individual buckets are malformed.
    expect(() => decodeUsage({ summary: {} })).toThrow("unsupported usage response")
    expect(
      decodeUsage({
        summary: { lifetimeTokens: 42 },
        dailyUsageBuckets: [{ startDate: "2025-01-01", tokens: 42 }, null, { tokens: Infinity }, { startDate: "bad" }],
      }).dailyUsageBuckets,
    ).toEqual([{ startDate: "2025-01-01", tokens: 42 }])
  })
})

describe("Codex rate limits", () => {
  test("prefers the named bucket and matches windows by duration, not position", () => {
    // The legacy percentage conflicts with the named bucket, which puts the weekly window first.
    const response = {
      rateLimits: { primary: { usedPercent: 99, windowDurationMins: 300 } },
      rateLimitsByLimitId: {
        codex: {
          primary: { usedPercent: 105, windowDurationMins: 10_080, resetsAt: 1_730_947_200 },
          secondary: { usedPercent: -5, windowDurationMins: 300 },
        },
      },
    }
    // The same fixture checks percentage bounds and conversion of the reported reset from seconds to milliseconds.
    expect(decodeQuota(response)).toEqual({
      fiveHours: { used: 0, resetAt: null },
      weekly: { used: 100, resetAt: 1_730_947_200_000 },
    })
  })

  test("accepts the legacy Codex bucket but does not borrow other products' limits", () => {
    // A zero reset is treated as unavailable, not as a timestamp at the Unix epoch.
    const primary = { usedPercent: 23, windowDurationMins: 300, resetsAt: 0 }
    expect(decodeQuota({ rateLimits: { primary } })).toEqual({
      fiveHours: { used: 23, resetAt: null },
      weekly: null,
    })
    // Reuse the identical window to isolate the product identifier as the reason for rejecting it.
    expect(decodeQuota({ rateLimits: { limitId: "codex_other", primary } })).toEqual({
      fiveHours: null,
      weekly: null,
    })
  })
})

test("aborted reads reject before starting Codex", async () => {
  // A pre-aborted signal keeps this test independent of any installed Codex CLI or signed-in account.
  const signal = AbortSignal.abort(new Error("Plugin reloaded"))
  await expect(readUsage(signal)).rejects.toThrow("Plugin reloaded")
  await expect(readQuota(signal)).rejects.toThrow("Plugin reloaded")
})
