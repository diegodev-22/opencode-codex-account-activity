import type { Dialog } from "@opencode/plugin/tui/context"
import type { Direction, InlinePage, PageSelection, SettingRow } from "./inline-page"
import { messages, type Messages } from "./messages"
import { VISIBILITY_GROUPS, type Preferences, type Section } from "./preferences"

type Update = (mutation: (draft: Preferences) => void) => Promise<void>

/** Wraps a finite set of values in the same order for both pointer and keyboard input. */
function cycle<T>(values: readonly T[], current: T, direction: Direction) {
  return values[(values.indexOf(current) + values.length + direction) % values.length]
}

/** Opens the section picker and keeps selectable values inline; only separate actions open another dialog. */
export async function openSettings(
  dialog: Pick<Dialog, "select">,
  preferences: () => Preferences,
  update: Update,
  signal: AbortSignal,
  showPage: (page: InlinePage) => Promise<PageSelection | undefined>,
  openResets?: (text: Messages) => Promise<boolean>,
) {
  type Page = "general" | Section
  let section: Page | undefined
  let previous: Page | undefined
  let selected: string | undefined

  // Keep a single dialog active at a time and preserve the selected row after saving.
  while (!signal.aborted) {
    const text = () => messages(preferences().language)
    if (!section) {
      const pages: Page[] = ["general", "account", "activity", "limits", "subagents"]
      section = await dialog.select({
        title: text().settings,
        current: previous,
        options: pages.map((page) => ({ title: text()[page], value: page })),
      })
      if (section === undefined) return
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
              value: () => (preferences().language === "es" ? "Español" : "English"),
              step: (direction) =>
                update((draft) => {
                  draft.language = cycle(["es", "en"], preferences().language, direction)
                }),
            },
            {
              id: "palette",
              label: () => text().palette,
              value: () => text()[preferences().palette],
              step: (direction) =>
                update((draft) => {
                  draft.palette = cycle(["rose", "blue", "teal"], preferences().palette, direction)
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
      if (openResets)
        rows.push({ id: "usageResets", label: () => text().usageResets, action: "usageResets", detail: () => "›" })
    }
    rows.push({ id: "back", label: () => text().back, action: "back", detail: () => "" })

    const result = await showPage({ title: () => text()[page], text, rows, selected })
    if (signal.aborted || result === undefined) return
    selected = result.id
    if (result.action === "back") {
      previous = section
      section = undefined
    } else {
      if (!openResets || !(await openResets(text()))) return
    }
  }
}
