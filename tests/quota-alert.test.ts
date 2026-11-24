import { describe, expect, test } from "bun:test"
import { quotaAlert } from "../src/quota-alert"

const initial = { resetAt: null, notified: false }

describe("Five-hour quota alert", () => {
  test("notifies at the threshold once per reported window", () => {
    const reached = quotaAlert(initial, { used: 80, resetAt: 100 }, 80, 1)
    const dip = quotaAlert(reached.state, { used: 79, resetAt: 100 }, 80, 2)
    expect(reached.notify).toBe(true)
    expect(dip.notify).toBe(false)
    expect(quotaAlert(dip.state, { used: 95, resetAt: 100 }, 80, 3).notify).toBe(false)
    expect(quotaAlert(dip.state, { used: 95, resetAt: 200 }, 80, 101).notify).toBe(true)
  })

  test("does not infer that an absent or elapsed window has reset", () => {
    expect(quotaAlert(initial, null, 80, 1)).toEqual({ state: initial, notify: false })
    expect(quotaAlert(initial, { used: 100, resetAt: 100 }, 80, 100)).toEqual({ state: initial, notify: false })
  })

  test("rearms below the threshold if no reset timestamp has been observed", () => {
    const reached = quotaAlert(initial, { used: 90, resetAt: null }, 80, 1)
    expect(quotaAlert(reached.state, { used: 90, resetAt: null }, 80, 2).notify).toBe(false)
    const below = quotaAlert(reached.state, { used: 30, resetAt: null }, 80, 3)
    expect(quotaAlert(below.state, { used: 85, resetAt: null }, 80, 4).notify).toBe(true)
  })
})
