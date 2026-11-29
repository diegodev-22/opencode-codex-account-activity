import { SUBAGENT_CLEANUP_MODES, type SubagentCleanupMode } from "../sidebar/subagents"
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

/**
 * Runs the settings workflow using the same inline dialog for the index, sections, and action choices.
 *
 * @remarks
 * Preference edits keep the current dialog mounted. Navigation actions close that page before
 * opening the next, and the row ID restores focus on return. External actions are shown only
 * when their callbacks are available; this menu does not decide credit or subagent eligibility.
 *
 * @param preferences - Reactive accessor for the normalized preferences.
 * @param update - Persists an in-place edit to the preferences draft.
 * @param signal - Indicates plugin teardown; do not dispatch a selection after cancellation.
 * @param showPage - Opens one page and resolves when it closes.
 * @param actions - Optional handlers for reset credits and session-scoped subagent cleanup.
 */
export async function openSettings(
  preferences: () => Preferences,
  update: Update,
  signal: AbortSignal,
  showPage: (page: InlinePage) => Promise<PageSelection | undefined>,
  actions: {
    openResets?: (text: Messages) => Promise<boolean>
    clearSubagents?: (mode: SubagentCleanupMode) => Promise<void>
  } = {},
) {
  let section: SettingsSection | undefined
  let previous: SettingsSection | undefined
  let selected: string | undefined
  const text = () => messages(preferences().language)
  const appearance = { title: () => text().settings, text, palette: () => preferences().palette }

  while (!signal.aborted) {
    if (!section) {
      const result = await showPage({
        ...appearance,
        selected: previous,
        rows: SECTIONS.map((page) => ({
          id: page,
          label: () => text()[page],
          description: () => text().descriptions[page],
          action: page,
        })),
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
              description: () => text().descriptions.language,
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
              description: () => text().descriptions.palette,
              value: () => text()[preferences().palette],
              step: (direction) =>
                update((draft) => {
                  draft.palette = cycle(PALETTE_NAMES, preferences().palette, direction)
                }),
            },
          ]
        : VISIBILITY_GROUPS[page].flatMap((key): SettingRow[] => {
            const label = key === page ? "section" : key
            const row: SettingRow = {
              id: key,
              label: () => text()[label],
              description: () => text().descriptions[label],
              value: () => (preferences()[key] ? text().on : text().off),
              step: () =>
                update((draft) => {
                  draft[key] = !(draft[key] ?? preferences()[key])
                }),
            }
            if (page !== "limits") return [row]

            // Group each quota alert with its own threshold without making the threshold a boolean preference.
            const threshold =
              key === "quotaAlerts"
                ? "alertThreshold"
                : key === "weeklyQuotaAlerts"
                  ? "weeklyAlertThreshold"
                  : undefined
            if (!threshold) return [row]
            return [
              row,
              {
                id: threshold,
                label: () => text()[threshold],
                description: () => text().descriptions[threshold],
                value: () => `${preferences()[threshold]}%`,
                step: (direction) =>
                  update((draft) => {
                    draft[threshold] = Math.max(1, Math.min(100, preferences()[threshold] + direction))
                  }),
              },
            ]
          })
    if (page === "limits" && actions.openResets) {
      rows.push({
        id: "usageResets",
        label: () => text().usageResets,
        description: () => text().descriptions.usageResets,
        action: "usageResets",
      })
    }
    if (page === "subagents" && actions.clearSubagents) {
      rows.push({
        id: "clearSubagents",
        label: () => text().clearSubagents,
        description: () => text().descriptions.clearSubagents,
        action: "clearSubagents",
      })
    }
    rows.push({ id: "back", label: () => text().back, description: () => text().descriptions.back, action: "back" })

    const result = await showPage({ ...appearance, section: () => text()[page], rows, selected })
    if (signal.aborted || result === undefined) return
    selected = result.id
    if (result.action === "back") {
      previous = section
      section = undefined
    } else if (result.action === "usageResets") {
      if (!actions.openResets || !(await actions.openResets(text()))) return
    } else if (result.action === "clearSubagents" && actions.clearSubagents) {
      const choice = await showPage({
        ...appearance,
        section: () => text().clearSubagents,
        rows: [
          ...SUBAGENT_CLEANUP_MODES.map((mode) => ({
            id: mode,
            label: () => text()[mode],
            description: () => text().descriptions[mode],
            action: mode,
          })),
          {
            id: "back",
            label: () => text().backToSubagents,
            description: () => text().descriptions.backToSubagents,
            action: "back",
          },
        ],
      })
      if (signal.aborted || choice === undefined) return
      const mode = SUBAGENT_CLEANUP_MODES.find((mode) => mode === choice.action)
      if (mode) await actions.clearSubagents(mode)
    }
  }
}
