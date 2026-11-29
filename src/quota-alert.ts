import type { QuotaWindow } from "./codex-account"

/** The last known reset timestamp and whether an alert has fired for the tracked window. */
export type QuotaAlertState = { resetAt: number | null; notified: boolean }

/**
 * Evaluates whether a fresh quota snapshot should trigger a usage warning.
 *
 * @remarks
 * A later reset timestamp rearms an already identified window. Until a reset
 * timestamp is known, a fresh reading below the threshold rearms the warning.
 * Missing, elapsed, and older snapshots do not change the alert state.
 *
 * @param state - The prior state for this window. Five-hour and weekly windows are tracked independently.
 * @param window - The latest normalized window, or `null` if it was unavailable.
 * @param threshold - The inclusive usage threshold on the same 0–100 scale as `window.used`.
 * @param now - The current Unix time in milliseconds.
 * @returns The next state and whether the caller should display a warning.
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
  // A missing timestamp must not erase evidence of a window that has already been reported.
  const resetAt = window.resetAt ?? state.resetAt
  const newWindow = resetAt !== null && state.resetAt !== null && resetAt > state.resetAt
  const above = window.used >= threshold
  const notified = newWindow ? false : state.notified
  const notify = above && !notified
  return {
    state: { resetAt, notified: above || (resetAt !== null && notified) },
    notify,
  }
}
