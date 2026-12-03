import { describe, expect, test } from "bun:test"
import { decodeQuota, decodeResetOutcome, type CodexQuota, type ResetRequest } from "../src/codex-account"
import type { InlinePage, PageSelection } from "../src/settings/inline-page"
import { messages } from "../src/settings/messages"
import { openResetMenu, type ResetAttempt } from "../src/settings/reset-menu"

// The reported count can exceed the number of credit types the plugin can redeem.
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

/**
 * Records dialog and transport operations without reading or spending real credits.
 *
 * @remarks
 * `onConfirm` lets tests change the account while the confirmation is open.
 * An injected failure records the request before throwing, simulating a lost reply.
 */
function harness(account = credits, language: "en" | "es" = "en") {
  let snapshot = account
  let attempt: ResetAttempt | null = null
  const requests: ResetRequest[] = []
  const alerts: string[] = []
  const pages: string[] = []
  const subtitles: string[] = []
  const views: InlinePage[] = []
  const events: string[] = []
  const text = messages(language)
  return {
    requests,
    alerts,
    pages,
    subtitles,
    views,
    events,
    setSnapshot: (value: CodexQuota) => {
      snapshot = value
    },
    getPending: () => attempt,
    run: (
      choice: number | string | undefined,
      confirmed = true,
      fail = false,
      onConfirm?: () => void,
      useCache = true,
    ) =>
      openResetMenu({
        text,
        signal: new AbortController().signal,
        palette: () => "rose",
        initial: useCache ? snapshot : null,
        async showPage(page: InlinePage): Promise<PageSelection | undefined> {
          pages.push(page.title())
          subtitles.push(page.subtitle?.() ?? "")
          views.push(page)
          events.push("show")
          const id = typeof choice === "number" ? `credit-${choice}` : choice
          const row = page.rows.find((candidate) => candidate.id === id)
          if (!row || !("action" in row)) return undefined
          return { id: row.id, action: row.action }
        },
        dialog: {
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
        loadInitial: async () => {
          events.push("load")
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
    expect(reset.events).toEqual(["show", "confirm", "read", "consume", "read"])
    expect(reset.requests[0].creditId).toBe("earned")
    expect(reset.getPending()).toBeNull()
  })

  test("renders cached credits in the shared inline page before starting a network read", async () => {
    const reset = harness()
    await reset.run(0)
    expect(reset.pages).toEqual(["Usage limit resets"])
    expect(reset.subtitles).toEqual(["Available: 2"])
    expect(reset.events[0]).toBe("show")
    expect(reset.events.indexOf("read")).toBeGreaterThan(reset.events.indexOf("confirm"))
    expect(reset.views[0]?.rows[0]).toMatchObject({ id: "credit-0", action: "redeemReset" })
    const firstCredit = reset.views[0]?.rows[0]
    expect(firstCredit && "detail" in firstCredit ? firstCredit.detail?.() : undefined).toBe(messages("en").useCredit)
    expect(firstCredit?.description()).toBe(messages("en").noExpiryDate)
    expect(reset.views[0]?.rows.at(-1)).toMatchObject({ id: "back", action: "back" })
  })

  test("shows each credit expiry in the selected language and identifies credits without a date", async () => {
    const expiry = Date.UTC(2027, 0, 15, 16, 30)
    const quota = {
      ...credits,
      resetCredits: {
        availableCount: 2,
        credits: [
          { id: "five-hours", title: "5-hour reset", expiresAt: expiry },
          { id: "weekly", title: "Weekly reset", expiresAt: null },
        ],
      },
    }
    const english = harness(quota)
    await english.run(undefined)
    const englishRows = english.views[0]?.rows ?? []
    expect(englishRows[0]?.description()).toBe(
      `Expires: ${new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(expiry)}`,
    )
    expect(englishRows[1]?.description()).toBe(messages("en").noExpiryDate)

    const spanish = harness(quota, "es")
    await spanish.run(undefined)
    const spanishRows = spanish.views[0]?.rows ?? []
    expect(spanishRows[0]?.description()).toBe(
      `Vence: ${new Intl.DateTimeFormat("es", { dateStyle: "medium", timeStyle: "short" }).format(expiry)}`,
    )
    expect(spanishRows[1]?.description()).toBe(messages("es").noExpiryDate)
  })

  test("explains that count-only credits have no reported expiry date", async () => {
    const quota = { ...credits, resetCredits: { availableCount: 1, credits: null } }
    const reset = harness(quota)
    await reset.run(undefined)
    expect(reset.views[0]?.rows[0]?.description()).toBe(messages("en").expiryUnavailable)
  })

  test("falls back to unavailable text for an invalid expiry timestamp", async () => {
    const quota = {
      ...credits,
      resetCredits: {
        availableCount: 1,
        credits: [{ id: "invalid-expiry", title: null, expiresAt: Number.MAX_VALUE }],
      },
    }
    const reset = harness(quota)
    await reset.run(undefined)
    expect(reset.views[0]?.rows[0]?.description()).toBe(messages("en").expiryUnavailable)
  })

  test("loads credits when no cached quota snapshot is available", async () => {
    const reset = harness()
    await reset.run(0, true, false, undefined, false)
    expect(reset.events).toEqual(["load", "show", "confirm", "read", "consume", "read"])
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
