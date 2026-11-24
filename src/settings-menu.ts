import type { Dialog, DialogSelectOption } from "@opencode/plugin/tui/context"
import { messages } from "./messages"
import { VISIBILITY_GROUPS, type Preferences, type Section, type Visibility } from "./preferences"

type Update = (mutation: (draft: Preferences) => void) => Promise<void>

/** Opens native, searchable dialogs. Escape dismisses settings from any section. */
export async function openSettings(
  dialog: Pick<Dialog, "select">,
  preferences: () => Preferences,
  update: Update,
  signal: AbortSignal,
) {
  type Page = "general" | Section
  let section: Page | undefined
  let previous: Page | undefined
  let selected: string | undefined

  // Keep a single dialog active at a time and preserve the selected row after saving.
  while (!signal.aborted) {
    const settings = preferences()
    const text = messages(settings.language)
    if (!section) {
      const pages: Page[] = ["general", "account", "activity", "limits", "subagents"]
      section = await dialog.select({
        title: text.settings,
        current: previous,
        options: pages.map((page) => ({ title: text[page], value: page })),
      })
      if (section === undefined) return
      selected = undefined
      continue
    }

    const options: DialogSelectOption<string>[] =
      section === "general"
        ? [
            { title: text.language, value: "language", footer: settings.language === "es" ? "Español" : "English" },
            { title: text.palette, value: "palette", footer: text[settings.palette] },
          ]
        : VISIBILITY_GROUPS[section].map((key) => ({
            title: key === section ? text.section : text[key],
            value: key,
            footer: settings[key] ? text.on : text.off,
          }))
    options.push({ title: text.back, value: "back" })

    selected = await dialog.select({ title: text[section], current: selected, options })
    if (signal.aborted || selected === undefined) return
    if (selected === "back") {
      previous = section
      section = undefined
    } else if (selected === "language") {
      const language = await dialog.select<Preferences["language"]>({
        title: text.language,
        current: settings.language,
        options: [
          { title: "Español", value: "es" },
          { title: "English", value: "en" },
        ],
      })
      if (signal.aborted || language === undefined) return
      await update((draft) => (draft.language = language))
    } else if (selected === "palette") {
      const palettes = ["rose", "blue", "teal"] as const
      const palette = await dialog.select({
        title: text.palette,
        current: settings.palette,
        options: palettes.map((value) => ({ title: text[value], value })),
      })
      if (signal.aborted || palette === undefined) return
      await update((draft) => (draft.palette = palette))
    } else {
      const key = selected as Visibility
      await update((draft) => (draft[key] = !settings[key]))
    }
  }
}
