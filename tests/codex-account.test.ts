import { describe, expect, test } from "bun:test"
import { decodeQuota, decodeUsage, readQuota, readUsage } from "../src/codex-account"

describe("Codex account usage", () => {
  test("keeps unavailable metrics distinct from measured zeros", () => {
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
    const response = {
      rateLimits: { primary: { usedPercent: 99, windowDurationMins: 300 } },
      rateLimitsByLimitId: {
        codex: {
          primary: { usedPercent: 105, windowDurationMins: 10_080, resetsAt: 1_730_947_200 },
          secondary: { usedPercent: -5, windowDurationMins: 300 },
        },
      },
    }
    expect(decodeQuota(response)).toEqual({
      fiveHours: { used: 0, resetAt: null },
      weekly: { used: 100, resetAt: 1_730_947_200_000 },
    })
  })

  test("accepts the legacy Codex bucket but does not borrow other products' limits", () => {
    const primary = { usedPercent: 23, windowDurationMins: 300, resetsAt: 0 }
    expect(decodeQuota({ rateLimits: { primary } })).toEqual({
      fiveHours: { used: 23, resetAt: null },
      weekly: null,
    })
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
