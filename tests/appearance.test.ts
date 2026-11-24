import { describe, expect, test } from "bun:test"
import { accentPalette, type Theme } from "../src/appearance"
import { PALETTE_NAMES } from "../src/settings/preferences"

/** Supplies the theme colors used by accent selection without mounting the TUI. */
function createTheme(base: { r: number; g: number; b: number }, focused: { r: number; g: number; b: number }) {
  return {
    text: {
      base,
      formfield: { focused },
    },
  } as unknown as Theme
}

describe("activity appearance", () => {
  test("retains the original built-in accents and exposes all palette choices", () => {
    const theme = createTheme({ r: 0.05, g: 0.05, b: 0.05 }, { r: 0.2, g: 0.5, b: 0.9 })

    expect(accentPalette(theme, "rose").accent).toBe("#ff79b9")
    expect(accentPalette(theme, "blue").accent).toBe("#82baff")
    expect(accentPalette(theme, "teal").accent).toBe("#65d8c7")
    expect(PALETTE_NAMES).toHaveLength(20)

    for (const palette of PALETTE_NAMES) {
      const appearance = accentPalette(theme, palette)
      expect(appearance.accent).toMatch(/^#[0-9a-f]{6}$/)
      expect(appearance.levels).toHaveLength(4)
    }
  })

  test("uses the active OpenCode theme accent for the system palette", () => {
    const focused = { r: 0.12, g: 0.45, b: 0.88 }
    const appearance = accentPalette(createTheme({ r: 0.95, g: 0.95, b: 0.95 }, focused), "system")

    expect(appearance.accent).toBe("#1f73e0")
    expect(appearance.levels).toHaveLength(4)
    expect(appearance.levels.at(-1)).toBe(appearance.accent)
  })
})
