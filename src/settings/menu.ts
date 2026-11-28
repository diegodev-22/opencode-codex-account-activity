import type { Direction, InlineAction, InlinePage, PageSelection, SettingsSection, SettingRow } from "./inline-page"
import { messages, type Messages } from "./messages"
import { PALETTE_NAMES, VISIBILITY_GROUPS, type Preferences } from "./preferences"

type Update = (mutation: (draft: Preferences) => void) => Promise<void>
const SECTIONS: readonly SettingsSection[] = ["general", "account", "activity", "limits", "subagents"]

function isSettingsSection(action: InlineAction): action is SettingsSection {
  return SECTIONS.includes(action as SettingsSection)
}

/** Wraps a finite set of values in the same order for both pointer and keyboard input. */
function cycle<T>(values: readonly T[], current: T, direction: Direction) {
  return values[(values.indexOf(current) + values.length + direction) % values.length]
}

/** Shares one presentation across the index and each section while keeping credit redemption separate. */
export async function openSettings(
  preferences: () => Preferences,
  update: Update,
  signal: AbortSignal,
  showPage: (page: InlinePage) => Promise<PageSelection | undefined>,
  openResets?: (text: Messages) => Promise<boolean>,
) {
  let section: SettingsSection | undefined
  let previous: SettingsSection | undefined
  let selected: string | undefined
  const text = () => messages(preferences().language)
  const appearance = { title: () => text().settings, text, palette: () => preferences().palette }

  // Keep a single dialog active at a time and preserve the selected row after saving.
  while (!signal.aborted) {
    if (!section) {
      const result = await showPage({
        ...appearance,
        selected: previous,
        rows: SECTIONS.map((page) => ({ id: page, label: () => text()[page], action: page })),
      })
      if (result === undefined || !isSettingsSection(result.action)) return
      section = result.action
      selected = undefined
      continue
    }

    const page = section
    const rows: SettingRow[] =
      page === "general"
        ? [
            {
              id: "language",
              label: () => text().language,
              value: () =>
                preferences().language === "system"
                  ? text().system
                  : preferences().language === "es"
                    ? text().spanish
                    : text().english,
              step: (direction) =>
                update((draft) => {
                  draft.language = cycle(["es", "en", "system"], preferences().language, direction)
                }),
            },
            {
              id: "palette",
              label: () => text().palette,
              value: () => text()[preferences().palette],
              step: (direction) =>
                update((draft) => {
                  draft.palette = cycle(PALETTE_NAMES, preferences().palette, direction)
                }),
            },
          ]
        : VISIBILITY_GROUPS[page].map((key) => ({
            id: key,
            label: () => (key === page ? text().section : text()[key]),
            value: () => (preferences()[key] ? text().on : text().off),
            step: () =>
              update((draft) => {
                draft[key] = !(draft[key] ?? preferences()[key])
              }),
          }))
    if (page === "limits") {
      rows.push({
        id: "alertThreshold",
        label: () => text().alertThreshold,
        value: () => `${preferences().alertThreshold}%`,
        step: (direction) =>
          update((draft) => {
            // Clamp numeric edits so continuing past 100% cannot accidentally arm a 1% alert.
            draft.alertThreshold = Math.max(1, Math.min(100, preferences().alertThreshold + direction))
          }),
      })
      rows.push({
        id: "weeklyAlertThreshold",
        label: () => text().weeklyAlertThreshold,
        value: () => `${preferences().weeklyAlertThreshold}%`,
        step: (direction) =>
          update((draft) => {
            // Keep each window's threshold independent while preventing values outside the supported range.
            draft.weeklyAlertThreshold = Math.max(1, Math.min(100, preferences().weeklyAlertThreshold + direction))
          }),
      })
      if (openResets) rows.push({ id: "usageResets", label: () => text().usageResets, action: "usageResets" })
    }
    rows.push({ id: "back", label: () => text().back, action: "back" })

    const result = await showPage({ ...appearance, section: () => text()[page], rows, selected })
    if (signal.aborted || result === undefined) return
    selected = result.id
    if (result.action === "back") {
      previous = section
      section = undefined
    } else if (result.action === "usageResets") {
      if (!openResets || !(await openResets(text()))) return
    }
  }
}
