import { describe, expect, test } from "bun:test"
import { accentPalette, type Theme } from "../src/appearance"
import { PALETTE_NAMES } from "../src/settings/preferences"

/**
 * Supplies only the theme tokens that accent selection is expected to use.
 *
 * @remarks
 * The focus and accent colors can differ, which makes using the wrong host token observable.
 */
function createTheme(options: {
  text: { r: number; g: number; b: number }
  background: { r: number; g: number; b: number }
  focused: { r: number; g: number; b: number }
  accent: { r: number; g: number; b: number }
}) {
  const { text, background, focused, accent } = options
  return {
    text: {
      base: text,
      formfield: { focused },
    },
    background: { base: background },
    hue: { accent: Object.fromEntries([100, 200, 300, 400, 500, 600, 700, 800, 900].map((step) => [step, accent])) },
  } as unknown as Theme
}

describe("activity appearance", () => {
  test("retains the original built-in accents and exposes all palette choices", () => {
    const theme = createTheme({
      text: { r: 0.05, g: 0.05, b: 0.05 },
      background: { r: 0.05, g: 0.05, b: 0.05 },
      focused: { r: 0.2, g: 0.5, b: 0.9 },
      accent: { r: 1, g: 0.4745, b: 0.7255 },
    })

    expect(accentPalette(theme, "rose").accent).toBe("#ff79b9")
    expect(
      accentPalette(
        createTheme({
          text: { r: 0.05, g: 0.05, b: 0.05 },
          background: { r: 0.95, g: 0.95, b: 0.95 },
          focused: { r: 0.2, g: 0.5, b: 0.9 },
          accent: { r: 1, g: 0.4745, b: 0.7255 },
        }),
        "rose",
      ).accent,
    ).toBe("#ff79b9")
    expect(accentPalette(theme, "blue").accent).toBe("#82baff")
    expect(accentPalette(theme, "teal").accent).toBe("#65d8c7")
    expect(PALETTE_NAMES).toHaveLength(20)

    // The chart indexes four nonempty intensity levels regardless of the selected palette.
    for (const palette of PALETTE_NAMES) {
      const appearance = accentPalette(theme, palette)
      expect(appearance.accent).toMatch(/^#[0-9a-f]{6}$/)
      expect(appearance.levels).toHaveLength(4)
    }
  })

  test("uses the active OpenCode theme accent for the system palette", () => {
    const theme = createTheme({
      text: { r: 0.95, g: 0.95, b: 0.95 },
      background: { r: 0.05, g: 0.05, b: 0.05 },
      focused: { r: 0.12, g: 0.45, b: 0.88 },
      accent: { r: 1, g: 0.4745, b: 0.7255 },
    })
    const appearance = accentPalette(theme, "system")

    expect(appearance.accent).toBe("#ff79b9")
    expect(appearance.levels).toHaveLength(4)
    expect(appearance.levels.at(-1)).toBe(appearance.accent)
  })
})
