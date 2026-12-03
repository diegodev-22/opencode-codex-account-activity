import { randomUUID } from "node:crypto"
import type { Dialog } from "@opencode/plugin/tui/context"
import type { CodexQuota, ResetOutcome, ResetRequest } from "../codex-account"
import type { InlinePage, PageSelection, SettingRow } from "./inline-page"
import type { Messages } from "./messages"
import type { Palette } from "./preferences"

/** The original redemption request and account identity retained until the outcome is known. */
export type ResetAttempt = { request: ResetRequest; accountId?: string }

type ResetMenu = {
  dialog: Pick<Dialog, "confirm" | "alert">
  text: Messages
  signal: AbortSignal
  palette: () => Palette
  showPage: (page: InlinePage) => Promise<PageSelection | undefined>
  /** Cached quota data for the first display; it is not sufficient to authorize a redemption. */
  initial?: CodexQuota | null
  /** Provides the first snapshot when the menu opens without cached data. */
  loadInitial: () => Promise<CodexQuota | null>
  /** Forces a fresh read before a confirmed redemption and again after the attempt. */
  read: () => Promise<CodexQuota | null>
  consume: (request: ResetRequest) => Promise<ResetOutcome>
  pending: () => ResetAttempt | null
  setPending: (attempt: ResetAttempt | null) => void
}

const EXPIRY_FORMATTERS = {
  es: new Intl.DateTimeFormat("es", { dateStyle: "medium", timeStyle: "short" }),
  en: new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }),
}

/** Formats a known expiry in the selected language and avoids rendering invalid dates. */
function expiryDescription(expiresAt: number | null, text: Messages) {
  if (expiresAt === null) return text.noExpiryDate
  if (!Number.isFinite(new Date(expiresAt).getTime())) return text.expiryUnavailable
  return `${text.expiresAt}: ${EXPIRY_FORMATTERS[text.dateLocale].format(expiresAt)}`
}

/** Excludes locally expired credits even if the server snapshot still lists them as available. */
function eligible(snapshot: CodexQuota, now: number) {
  const summary = snapshot.resetCredits
  if (!summary?.availableCount) return []
  return (summary.credits ?? []).filter(({ expiresAt }) => expiresAt === null || expiresAt > now)
}

/** Lets the backend choose a credit only when a count-only reply also identifies the account. */
function canUseNext(snapshot: CodexQuota) {
  return Boolean(snapshot.accountId && snapshot.resetCredits?.availableCount && snapshot.resetCredits.credits === null)
}

/** Checks account identity when known. An anonymous retry must retain its original explicit credit ID. */
function canRetry(snapshot: CodexQuota, attempt: ResetAttempt) {
  return attempt.accountId
    ? snapshot.accountId === attempt.accountId
    : Boolean(attempt.request.creditId && !snapshot.accountId)
}

/**
 * Presents reported credits and requires confirmation before requesting redemption.
 *
 * @remarks
 * Before sending the request, recheck the account, credit eligibility, and any pending attempt
 * because the confirmation dialog may have stayed open while those changed. An ambiguous
 * result keeps the request in memory so an explicit retry can reuse its idempotency key.
 *
 * @returns `true` to return to the limits section, or `false` to end the settings workflow.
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
      description: () => text.descriptions.retryReset,
      detail: () => text.useCredit,
      action: "retryReset",
    })
  } else if (snapshot) {
    for (const [index, choice] of choices.entries()) {
      rows.push({
        id: `credit-${index}`,
        label: () => choice.title ?? `${text.resetCredit} ${index + 1}`,
        description: () => expiryDescription(choice.expiresAt, text),
        detail: () => text.useCredit,
        action: "redeemReset",
      })
    }
    if (canUseNext(snapshot)) {
      rows.push({
        id: "next",
        label: () => text.countOnlyCredit,
        description: () => text.expiryUnavailable,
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
  rows.push({
    id: "back",
    label: () => text.backToLimits,
    description: () => text.descriptions.backToLimits,
    action: "back",
  })
  const selected = await showPage({
    title: () => text.usageResets,
    ...(count === undefined ? {} : { subtitle: () => `${text.availableCredits}: ${count}` }),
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
  // The host can report Escape as a negative confirmation; only a positive result permits redemption.
  if (signal.aborted || !confirmed) return false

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
