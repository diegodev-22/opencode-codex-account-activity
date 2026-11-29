import { describe, expect, test } from "bun:test"
import type { Direction, InlinePage, PageSelection, SettingsSection } from "../src/settings/inline-page"
import { messages } from "../src/settings/messages"
import { openSettings } from "../src/settings/menu"
import {
  DEFAULT_PREFERENCES,
  PALETTE_NAMES,
  readPreferences,
  resolveLanguage,
  VISIBILITY_GROUPS,
} from "../src/settings/preferences"

/**
 * Drives the settings workflow without a terminal renderer.
 *
 * @remarks
 * Opens the target section once, then passes section and submenu pages to the
 * test. Returning to the index exposes its restored selection without reopening it.
 */
async function navigate(
  section: SettingsSection,
  interact: (page: InlinePage) => Promise<PageSelection | undefined>,
  initial = DEFAULT_PREFERENCES,
  actions?: Parameters<typeof openSettings>[4],
) {
  const settings = { ...initial }
  const indexPages: InlinePage[] = []
  await openSettings(
    () => settings,
    async (mutate) => mutate(settings),
    new AbortController().signal,
    async (page) => {
      if (page.section) return interact(page)
      indexPages.push(page)
      if (indexPages.length === 1) return { id: section, action: section }
    },
    actions,
  )
  return { settings, pages: indexPages }
}

/** Reads the updated label from the same row that accepted the input. */
async function step(page: InlinePage, id: string, direction: Direction) {
  const row = page.rows.find((row) => row.id === id)
  if (!row || !("step" in row)) throw new Error(`Expected an inline adjustment for ${id}`)
  await row.step(direction)
  return row.value()
}

function value(page: InlinePage, id: string) {
  const row = page.rows.find((row) => row.id === id)
  if (!row || !("value" in row)) throw new Error(`Expected a value for ${id}`)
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

  test("persists system language and palette preferences", () => {
    expect(readPreferences({ language: "system", palette: "system" })).toEqual({
      ...DEFAULT_PREFERENCES,
      language: "system",
      palette: "system",
    })
    expect(readPreferences({ language: "system", palette: "invalid" as never })).toEqual({
      ...DEFAULT_PREFERENCES,
      language: "system",
    })
  })

  test("resolves the Windows locale to a supported system language", () => {
    expect(resolveLanguage("system", "es-MX")).toBe("es")
    expect(resolveLanguage("system", "es-419")).toBe("es")
    expect(resolveLanguage("system", "en-US")).toBe("en")
    expect(resolveLanguage("system", "fr-FR")).toBe("en")
    expect(resolveLanguage("es", "en-US")).toBe("es")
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
    for (const section of ["account", "activity", "limits", "subagents"] as const) {
      const keys = VISIBILITY_GROUPS[section]
      const { settings } = await navigate(section, async (page) => {
        for (const key of keys) {
          expect(await step(page, key, -1)).toBe(DEFAULT_PREFERENCES[key] ? "Desactivado" : "Activado")
        }
        return undefined
      })
      for (const key of keys) expect(settings[key]).toBe(!DEFAULT_PREFERENCES[key])
    }
  })

  test("updates the open section and index with the same language and accent", async () => {
    const { pages, settings } = await navigate("general", async (page) => {
      expect(page.palette()).toBe("rose")
      const languageRow = page.rows[0]
      expect(languageRow.description()).toBe(messages("es").descriptions.language)
      expect(await step(page, "language", 1)).toBe("English")
      expect(languageRow.label()).toBe("Language")
      expect(languageRow.description()).toBe(messages("en").descriptions.language)
      expect(page.section?.()).toBe("General")
      expect(await step(page, "palette", 1)).toBe("Blue")
      expect(page.palette()).toBe("blue")
      expect(await step(page, "palette", -1)).toBe("Rose")
      expect(await step(page, "palette", -1)).toBe("System")
      return { action: "back", id: "back" }
    })
    expect(settings.language).toBe("en")
    expect(settings.palette).toBe("system")
    expect(pages.at(-1)?.title()).toBe("Codex activity settings")
    expect(pages.at(-1)?.palette()).toBe("system")
    expect(pages.at(-1)?.selected).toBe("general")
    expect(pages.at(-1)?.rows[0].description()).toBe(messages("en").descriptions.general)
  })

  test("offers every palette in the inline color control", async () => {
    const { settings } = await navigate("general", async (page) => {
      const expected = PALETTE_NAMES.map((palette) => messages("es")[palette])
      const actual: string[] = []
      for (let index = 0; index < PALETTE_NAMES.length; index += 1) {
        actual.push(value(page, "palette"))
        await step(page, "palette", 1)
      }
      expect(actual).toEqual(expected)
      return undefined
    })
    expect(settings.palette).toBe("rose")
  })

  test("cycles language through Spanish, English, and the system locale", async () => {
    const { settings } = await navigate("general", async (page) => {
      expect(await step(page, "language", 1)).toBe("English")
      expect(await step(page, "language", 1)).toBe(messages("system").system)
      expect(await step(page, "language", 1)).toBe("Español")
      return undefined
    })
    expect(settings.language).toBe("es")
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
      expect(await step(page, "weeklyQuotaAlerts", 1)).toBe("Activado")
      expect(await step(page, "weeklyAlertThreshold", -1)).toBe("79%")
      return undefined
    })
    expect(settings.quotaAlerts).toBe(true)
    expect(settings.alertThreshold).toBe(81)
    expect(settings.weeklyQuotaAlerts).toBe(true)
    expect(settings.weeklyAlertThreshold).toBe(79)
  })

  test("places each quota alert immediately before its threshold", async () => {
    await navigate("limits", async (page) => {
      const ids = page.rows.map(({ id }) => id)
      const fiveHourAlert = ids.indexOf("quotaAlerts")
      expect(ids.slice(fiveHourAlert, fiveHourAlert + 4)).toEqual([
        "quotaAlerts",
        "alertThreshold",
        "weeklyQuotaAlerts",
        "weeklyAlertThreshold",
      ])
      return undefined
    })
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

  test.each([
    [1, -1],
    [100, 1],
  ] as const)("clamps the weekly threshold at %i%%", async (threshold, direction) => {
    const { settings } = await navigate(
      "limits",
      async (page) => {
        expect(await step(page, "weeklyAlertThreshold", direction)).toBe(`${threshold}%`)
        return undefined
      },
      { ...DEFAULT_PREFERENCES, weeklyAlertThreshold: threshold },
    )
    expect(settings.weeklyAlertThreshold).toBe(threshold)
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
      {
        openResets: async () => {
          opened = true
          return false
        },
      },
    )
    expect(opened).toBe(true)
  })

  test("opens subagent cleanup choices and returns to the selected settings row", async () => {
    const applied: string[] = []
    let opened = false
    await navigate(
      "subagents",
      async (page) => {
        if (page.section?.() === "Limpiar lista") {
          expect(page.rows.map(({ label }) => label())).toEqual([
            "Solo completados",
            "Solo en espera",
            "Todos los inactivos",
            "Volver a subagentes",
          ])
          return { id: "clearWaiting", action: "clearWaiting" }
        }
        if (opened) {
          expect(page.selected).toBe("clearSubagents")
          return undefined
        }
        expect(page.rows.find(({ id }) => id === "clearSubagents")).toMatchObject({ action: "clearSubagents" })
        opened = true
        return { id: "clearSubagents", action: "clearSubagents" }
      },
      DEFAULT_PREFERENCES,
      { clearSubagents: async (mode) => void applied.push(mode) },
    )
    expect(applied).toEqual(["clearWaiting"])
  })

  test("does not clear subagents when the cleanup menu is dismissed", async () => {
    let applied = false
    await navigate(
      "subagents",
      async (page) =>
        page.section?.() === "Subagentes" ? { id: "clearSubagents", action: "clearSubagents" } : undefined,
      DEFAULT_PREFERENCES,
      {
        clearSubagents: async () => {
          applied = true
        },
      },
    )
    expect(applied).toBe(false)
  })
})
