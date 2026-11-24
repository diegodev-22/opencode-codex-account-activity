import { randomUUID } from "node:crypto"
import type { Dialog } from "@opencode/plugin/tui/context"
import type { InlinePage, PageSelection, SettingRow } from "./inline-page"
import type { CodexQuota, ResetOutcome, ResetRequest } from "../codex-account"
import type { Messages } from "./messages"
import type { Palette } from "./preferences"

export type ResetAttempt = { request: ResetRequest; accountId?: string }

type ResetMenu = {
  dialog: Pick<Dialog, "confirm" | "alert">
  text: Messages
  signal: AbortSignal
  palette: () => Palette
  showPage: (page: InlinePage) => Promise<PageSelection | undefined>
  initial?: CodexQuota | null
  loadInitial: () => Promise<CodexQuota | null>
  read: () => Promise<CodexQuota | null>
  consume: (request: ResetRequest) => Promise<ResetOutcome>
  pending: () => ResetAttempt | null
  setPending: (attempt: ResetAttempt | null) => void
}

function eligible(snapshot: CodexQuota, now: number) {
  const summary = snapshot.resetCredits
  if (!summary?.availableCount) return []
  return (summary.credits ?? []).filter(({ expiresAt }) => expiresAt === null || expiresAt > now)
}

/** Lets the backend choose a credit only when a count-only reply also identifies the account. */
function canUseNext(snapshot: CodexQuota) {
  return Boolean(snapshot.accountId && snapshot.resetCredits?.availableCount && snapshot.resetCredits.credits === null)
}

/** A retry must target the same account or the same globally opaque credit identifier. */
function canRetry(snapshot: CodexQuota, attempt: ResetAttempt) {
  return attempt.accountId
    ? snapshot.accountId === attempt.accountId
    : Boolean(attempt.request.creditId && !snapshot.accountId)
}

/**
 * Presents reported credits and confirms any write. A lost reply keeps one in-memory attempt so
 * a manual retry reuses the same idempotency key instead of spending a second credit.
 *
 * @returns Whether the settings workflow should return to the limits section.
 */
export async function openResetMenu({
  dialog,
  text,
  signal,
  palette,
  showPage,
  initial,
  loadInitial,
  read,
  consume,
  pending,
  setPending,
}: ResetMenu) {
  // Use the sidebar's current quota snapshot to show available credits without waiting on the network.
  let snapshot = initial
  if (!snapshot) snapshot = await loadInitial()
  if (signal.aborted) return false
  const count = snapshot?.resetCredits?.availableCount
  const previous = pending()
  const title = count === undefined ? text.usageResets : `${text.usageResets} · ${text.availableCredits}: ${count}`
  const rows: SettingRow[] = []
  const choices = snapshot ? eligible(snapshot, Date.now()) : []
  if (previous && (!snapshot || !canRetry(snapshot, previous))) {
    await dialog.alert({ title, message: text.resetBlocked })
    return false
  }
  if (previous) {
    rows.push({
      id: "retry",
      label: () => text.retryReset,
      detail: () => text.useCredit,
      action: "retryReset",
    })
  } else if (snapshot) {
    for (const [index, choice] of choices.entries()) {
      rows.push({
        id: `credit-${index}`,
        label: () => choice.title ?? `${text.resetCredit} ${index + 1}`,
        detail: () => text.useCredit,
        action: "redeemReset",
      })
    }
    if (canUseNext(snapshot)) {
      rows.push({
        id: "next",
        label: () => text.countOnlyCredit,
        detail: () => text.useCredit,
        action: "nextReset",
      })
    }
  }
  if (!rows.length) {
    const status = !snapshot
      ? text.limitsError
      : count === undefined
        ? text.creditsUnknown
        : count === 0
          ? text.noCredits
          : text.noRedeemableCredits
    // The inline page has no disabled-row variant, so keep unavailable states in a native alert.
    await dialog.alert({ title, message: status })
    return false
  }
  rows.push({ id: "back", label: () => text.backToLimits, action: "back" })
  const selected = await showPage({
    title: () => title,
    text: () => text,
    palette,
    rows,
    selected: rows[0].id,
  })
  if (signal.aborted || selected === undefined) return false
  if (!snapshot || selected.action === "back") return true

  const retry = selected.action === "retryReset" ? previous : null
  const creditIndex = selected.action === "redeemReset" ? Number(selected.id.slice("credit-".length)) : -1
  const credit = Number.isInteger(creditIndex) && creditIndex >= 0 ? choices[creditIndex] : undefined
  const useNext = selected.action === "nextReset"
  if (!retry && !credit && !useNext) return true
  const confirmed = await dialog.confirm({
    title: text.usageResets,
    message: retry ? text.confirmRetry : `${text.confirmReset} ${text.resetScope}`,
    label: { confirm: text.useCredit, cancel: text.cancel },
  })
  // OpenCode 2.4.1 reports Escape as explicit cancellation with the new dialog design.
  if (signal.aborted || !confirmed) return false

  // Re-read after the user confirms; a dialog may have been open while the account or credits changed.
  const current = await read()
  if (signal.aborted) return false
  const stillEligible =
    current &&
    (retry
      ? canRetry(current, retry)
      : current.accountId === snapshot.accountId &&
        (credit ? eligible(current, Date.now()).some(({ id }) => id === credit.id) : useNext && canUseNext(current)))
  if (!stillEligible || pending()?.request.idempotencyKey !== previous?.request.idempotencyKey) {
    await dialog.alert({ title: text.usageResets, message: text.resetChanged })
    return false
  }
  const attempt = retry ?? {
    request: { idempotencyKey: randomUUID(), ...(credit ? { creditId: credit.id } : {}) },
    accountId: snapshot.accountId,
  }
  setPending(attempt)
  let outcome: ResetOutcome | undefined
  try {
    outcome = await consume(attempt.request)
    setPending(null)
  } catch {
    // A transport failure may occur after Codex applies the reset. Never retry it automatically.
  }
  if (signal.aborted) return false
  await read()
  if (signal.aborted) return false
  const message =
    outcome === "reset" || outcome === "alreadyRedeemed"
      ? text.resetSuccess
      : outcome === "nothingToReset"
        ? text.resetNothing
        : outcome === "noCredit"
          ? text.noCredits
          : text.resetUncertain
  await dialog.alert({ title: text.usageResets, message })
  return false
}
