import type { QuotaWindow } from "./codex-account"

export type QuotaAlertState = { resetAt: number | null; notified: boolean }

/**
 * Evaluates one fresh quota-window snapshot. A known reset time identifies the window;
 * without one, a fresh drop below the threshold is the only evidence that rearms the alert.
 */
export function quotaAlert(
  state: QuotaAlertState,
  window: QuotaWindow | null,
  threshold: number,
  now: number,
): { state: QuotaAlertState; notify: boolean } {
  if (!window || (window.resetAt !== null && (window.resetAt <= now || window.resetAt < (state.resetAt ?? 0)))) {
    return { state, notify: false }
  }
  const resetAt = window.resetAt ?? state.resetAt
  // A missing timestamp must not erase evidence of a window that has already been reported.
  const newWindow = resetAt !== null && state.resetAt !== null && resetAt > state.resetAt
  const above = window.used >= threshold
  const notified = newWindow ? false : state.notified
  const notify = above && !notified
  return {
    state: { resetAt, notified: above || (resetAt !== null && notified) },
    notify,
  }
}
