import { describe, expect, test } from "bun:test"
import type { DialogSelectOptions } from "@opencode/plugin/tui/context"
import { decodeQuota, decodeResetOutcome, type CodexQuota, type ResetRequest } from "../src/codex-account"
import { messages } from "../src/settings/messages"
import { openResetMenu, type ResetAttempt } from "../src/settings/reset-menu"

const credits = decodeQuota({
  accountId: "test-account",
  rateLimitResetCredits: {
    availableCount: 2,
    credits: [
      { id: "earned", title: "Earned reset", status: "available", resetType: "codexRateLimits", expiresAt: null },
      { id: "other", status: "available", resetType: "unknown", expiresAt: null },
    ],
  },
})

/** Records the network and dialog sequence without reading or spending real credits. */
function harness(account = credits) {
  let snapshot = account
  let attempt: ResetAttempt | null = null
  const requests: ResetRequest[] = []
  const alerts: string[] = []
  const pages: string[] = []
  const events: string[] = []
  const text = messages("en")
  return {
    requests,
    alerts,
    pages,
    events,
    setSnapshot: (value: CodexQuota) => {
      snapshot = value
    },
    getPending: () => attempt,
    run: (choice: number | string | undefined, confirmed = true, fail = false, onConfirm?: () => void) =>
      openResetMenu({
        text,
        signal: new AbortController().signal,
        dialog: {
          async select<Value>(options: DialogSelectOptions<Value>) {
            pages.push(options.title)
            return options.options.find(({ value, disabled }) => value === choice && !disabled)?.value
          },
          async confirm() {
            events.push("confirm")
            onConfirm?.()
            return confirmed
          },
          async alert({ message }) {
            alerts.push(message)
          },
        },
        read: async () => {
          events.push("read")
          return snapshot
        },
        consume: async (request) => {
          events.push("consume")
          requests.push(request)
          if (fail) throw new Error("Synthetic transport failure")
          return requests.length === 1 ? "reset" : "alreadyRedeemed"
        },
        pending: () => attempt,
        setPending: (next) => {
          attempt = next
        },
      }),
  }
}

describe("Earned rate-limit resets", () => {
  test("retains the reported count without assuming unknown types are redeemable", () => {
    expect(credits.resetCredits).toEqual({
      availableCount: 2,
      credits: [{ id: "earned", title: "Earned reset", expiresAt: null }],
    })
    expect(
      decodeQuota({ rateLimitResetCredits: { availableCount: 0, credits: null } }).resetCredits?.availableCount,
    ).toBe(0)
    expect(decodeQuota({}).resetCredits).toBeUndefined()
    expect(() => decodeResetOutcome({ outcome: "unknown" })).toThrow("unsupported reset response")
  })

  test("cancelling confirmation does not spend a credit", async () => {
    const reset = harness()
    expect(await reset.run(0, false)).toBe(false)
    expect(reset.requests).toEqual([])
    expect(reset.getPending()).toBeNull()
  })

  test("shows a reported zero and missing data as distinct statuses", async () => {
    const empty = harness({ ...credits, resetCredits: { availableCount: 0, credits: [] } })
    await empty.run(undefined)
    expect(empty.alerts).toEqual([messages("en").noCredits])
    const unavailable = harness({ ...credits, resetCredits: undefined })
    await unavailable.run(undefined)
    expect(unavailable.alerts).toEqual([messages("en").creditsUnknown])
  })

  test("rechecks eligibility before spending and refreshes afterward", async () => {
    const reset = harness()
    await reset.run(0)
    expect(reset.events).toEqual(["read", "confirm", "read", "consume", "read"])
    expect(reset.requests[0].creditId).toBe("earned")
    expect(reset.getPending()).toBeNull()
  })

  test("blocks a redemption when the account changes before the request", async () => {
    const reset = harness()
    await reset.run(0, true, false, () => reset.setSnapshot({ ...credits, accountId: "other" }))
    expect(reset.requests).toEqual([])
    expect(reset.alerts).toEqual([messages("en").resetChanged])
  })

  test("reuses the idempotency key after an ambiguous outcome without an automatic retry", async () => {
    const reset = harness()
    await reset.run(0, true, true)
    expect(reset.requests).toHaveLength(1)
    expect(reset.getPending()?.request).toEqual(reset.requests[0])
    expect(reset.alerts).toEqual([messages("en").resetUncertain])
    await reset.run("retry")
    expect(reset.requests[1]).toEqual(reset.requests[0])
    expect(reset.getPending()).toBeNull()
  })

  test("does not use an implicit credit if the count-only response lacks an account identifier", async () => {
    const quota = { ...credits, resetCredits: { availableCount: 2, credits: null } }
    const identifiable = harness(quota)
    await identifiable.run("next")
    expect(identifiable.requests).toHaveLength(1)
    expect(identifiable.requests[0].creditId).toBeUndefined()
    const anonymous = harness({ ...quota, accountId: undefined })
    await anonymous.run("next")
    expect(anonymous.requests).toEqual([])
  })
})
