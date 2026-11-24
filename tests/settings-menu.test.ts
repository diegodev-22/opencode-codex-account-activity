import { describe, expect, test } from "bun:test"
import type { Dialog, DialogSelectOptions } from "@opencode/plugin/tui/context"
import { openSettings } from "../src/settings/menu"
import { DEFAULT_PREFERENCES, readPreferences } from "../src/settings/preferences"

/** Supplies native dialog results without starting a terminal renderer. */
async function navigate(...choices: (string | undefined)[]) {
  const settings = { ...DEFAULT_PREFERENCES }
  const pages: DialogSelectOptions<unknown>[] = []
  const warnings: string[] = []
  const dialog = {
    async select<Value>(options: DialogSelectOptions<Value>) {
      pages.push(options as DialogSelectOptions<unknown>)
      const choice = choices.shift()
      if (choice === undefined) return
      const option = options.options.find(({ value }) => value === choice)
      if (!option || option.disabled) throw new Error(`Unavailable dialog option: ${choice}`)
      return option.value
    },
    async prompt() {
      return choices.shift()
    },
    async alert({ message }: { message: string }) {
      warnings.push(message)
    },
  } satisfies Pick<Dialog, "select" | "prompt" | "alert">
  await openSettings(
    dialog,
    () => settings,
    async (mutate) => mutate(settings),
    new AbortController().signal,
  )
  return { settings, pages, warnings }
}

describe("Codex activity settings", () => {
  test("restores defaults for missing preferences", () => {
    expect(readPreferences({ language: "en", lifetimeTokens: false })).toEqual({
      ...DEFAULT_PREFERENCES,
      language: "en",
      lifetimeTokens: false,
    })
  })

  test("remembers the selected field after a visibility change", async () => {
    const { pages, settings } = await navigate("account", "lifetimeTokens", undefined)
    expect(settings.lifetimeTokens).toBe(false)
    expect(settings.activity).toBe(true)
    expect(pages[2].current).toBe("lifetimeTokens")
    expect(pages[2].options.find(({ value }) => value === "lifetimeTokens")?.footer).toBe("Desactivado")
  })

  test("switches languages and colors independently", async () => {
    const { pages, settings } = await navigate("general", "language", "en", "palette", "teal", "back", undefined)
    expect(settings.language).toBe("en")
    expect(settings.palette).toBe("teal")
    expect(pages.at(-1)?.title).toBe("Codex activity settings")
  })

  test("leaves settings without changes when Escape dismisses a picker", async () => {
    const { pages, settings } = await navigate("general", "palette", undefined)
    expect(pages).toHaveLength(3)
    expect(settings).toEqual(DEFAULT_PREFERENCES)
  })

  test("enables alerts and stores a valid threshold", async () => {
    const { settings } = await navigate("limits", "quotaAlerts", "alertThreshold", "95", undefined)
    expect(settings.quotaAlerts).toBe(true)
    expect(settings.alertThreshold).toBe(95)
  })

  test("rejects a threshold outside the supported percentages", async () => {
    const { settings, warnings } = await navigate("limits", "alertThreshold", "101")
    expect(settings.alertThreshold).toBe(80)
    expect(warnings).toHaveLength(1)
  })
})
