import { describe, expect, test } from "bun:test"
import type { Dialog, DialogSelectOptions } from "@opencode/plugin/tui/context"
import type { Direction, InlinePage, PageSelection } from "../src/settings/inline-page"
import { openSettings } from "../src/settings/menu"
import { DEFAULT_PREFERENCES, readPreferences, VISIBILITY_GROUPS } from "../src/settings/preferences"

/** Exercises the section model without remounting it or starting a terminal renderer. */
async function navigate(
  section: string,
  interact: (page: InlinePage) => Promise<PageSelection | undefined>,
  initial = DEFAULT_PREFERENCES,
  openResets?: Parameters<typeof openSettings>[5],
) {
  const settings = { ...initial }
  const pages: DialogSelectOptions<unknown>[] = []
  const dialog = {
    async select<Value>(options: DialogSelectOptions<Value>) {
      pages.push(options as DialogSelectOptions<unknown>)
      if (pages.length === 1) return options.options.find(({ value }) => value === section)?.value
    },
  } satisfies Pick<Dialog, "select">
  await openSettings(
    dialog,
    () => settings,
    async (mutate) => mutate(settings),
    new AbortController().signal,
    interact,
    openResets,
  )
  return { settings, pages }
}

/** Reads the updated label from the same row that accepted the input. */
async function step(page: InlinePage, id: string, direction: Direction) {
  const row = page.rows.find((row) => row.id === id)
  if (!row || !("step" in row)) throw new Error(`Expected an inline adjustment for ${id}`)
  await row.step(direction)
  return row.value()
}

describe("Codex activity settings", () => {
  test("restores defaults for missing preferences", () => {
    expect(readPreferences({ language: "en", lifetimeTokens: false })).toEqual({
      ...DEFAULT_PREFERENCES,
      language: "en",
      lifetimeTokens: false,
    })
  })

  test("toggles visibility in either direction without reopening the section", async () => {
    const { pages, settings } = await navigate("account", async (page) => {
      expect(await step(page, "lifetimeTokens", -1)).toBe("Desactivado")
      expect(await step(page, "lifetimeTokens", 1)).toBe("Activado")
      expect(await step(page, "peakDailyTokens", 1)).toBe("Desactivado")
      return undefined
    })
    expect(settings.lifetimeTokens).toBe(true)
    expect(settings.peakDailyTokens).toBe(false)
    expect(pages).toHaveLength(1)
  })

  test("exposes every visibility option as an inline control", async () => {
    for (const [section, keys] of Object.entries(VISIBILITY_GROUPS)) {
      const { settings } = await navigate(section, async (page) => {
        for (const key of keys) {
          expect(await step(page, key, -1)).toBe(DEFAULT_PREFERENCES[key] ? "Desactivado" : "Activado")
        }
        return undefined
      })
      for (const key of keys) expect(settings[key]).toBe(!DEFAULT_PREFERENCES[key])
    }
  })

  test("switches languages and colors independently", async () => {
    const { pages, settings } = await navigate("general", async (page) => {
      expect(await step(page, "language", 1)).toBe("English")
      expect(page.rows[0].label()).toBe("Language")
      expect(await step(page, "palette", 1)).toBe("Blue")
      expect(await step(page, "palette", -1)).toBe("Rose")
      expect(await step(page, "palette", -1)).toBe("Teal")
      return { action: "back", id: "back" }
    })
    expect(settings.language).toBe("en")
    expect(settings.palette).toBe("teal")
    expect(pages.at(-1)?.title).toBe("Codex activity settings")
  })

  test("leaves settings without changes when Escape dismisses a section", async () => {
    const { pages, settings } = await navigate("general", async () => undefined)
    expect(pages).toHaveLength(1)
    expect(settings).toEqual(DEFAULT_PREFERENCES)
  })

  test("enables alerts and stores a valid threshold", async () => {
    const { settings } = await navigate("limits", async (page) => {
      expect(await step(page, "quotaAlerts", 1)).toBe("Activado")
      expect(await step(page, "alertThreshold", 1)).toBe("81%")
      return undefined
    })
    expect(settings.quotaAlerts).toBe(true)
    expect(settings.alertThreshold).toBe(81)
  })

  test.each([
    [1, -1],
    [100, 1],
  ] as const)("clamps the threshold at %i%%", async (threshold, direction) => {
    const { settings } = await navigate(
      "limits",
      async (page) => {
        expect(await step(page, "alertThreshold", direction)).toBe(`${threshold}%`)
        return undefined
      },
      { ...DEFAULT_PREFERENCES, alertThreshold: threshold },
    )
    expect(settings.alertThreshold).toBe(threshold)
  })

  test("keeps reset credits separate from arrow-controlled preferences", async () => {
    let opened = false
    await navigate(
      "limits",
      async (page) => {
        const row = page.rows.find(({ id }) => id === "usageResets")
        expect(row).toMatchObject({ action: "usageResets" })
        expect(row).not.toHaveProperty("step")
        return { action: "usageResets", id: "usageResets" }
      },
      DEFAULT_PREFERENCES,
      async () => {
        opened = true
        return false
      },
    )
    expect(opened).toBe(true)
  })
})
