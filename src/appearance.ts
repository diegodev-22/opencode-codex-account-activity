import type { usePlugin } from "@opencode/plugin/tui"
import type { Palette } from "./settings/preferences"

/** Theme tokens provided by the OpenCode renderer, shared by all plugin views. */
export type Theme = ReturnType<typeof usePlugin>["theme"]

type RGB = { r: number; g: number; b: number }
/** Four heatmap colors ordered from the lowest nonzero intensity to the peak. */
type AccentPalette = { accent: string; levels: string[] }
type BuiltInPalette = Exclude<Palette, "system">

// Preserve the original colors for established palette choices; newer presets are generated from their hue.
const LEGACY_PALETTES = {
  rose: {
    dark: { accent: "#ff79b9", levels: ["#9e3c68", "#c84f88", "#f76aac", "#ffacd3"] },
    light: { accent: "#ff79b9", levels: ["#bc5285", "#ad3771", "#9c235e", "#821146"] },
  },
  blue: {
    dark: { accent: "#82baff", levels: ["#385c91", "#4e7bb9", "#6ea7ee", "#a8ceff"] },
    light: { accent: "#21599a", levels: ["#5881b2", "#396da8", "#245a98", "#17447d"] },
  },
  teal: {
    dark: { accent: "#65d8c7", levels: ["#2e716a", "#38948a", "#52c7b6", "#9cebdd"] },
    light: { accent: "#146b61", levels: ["#4d887f", "#337b70", "#16685e", "#10534b"] },
  },
} satisfies Record<"rose" | "blue" | "teal", Record<"dark" | "light", AccentPalette>>

const HUES: Record<Exclude<BuiltInPalette, "rose" | "blue" | "teal">, number> = {
  red: 4,
  coral: 16,
  orange: 28,
  amber: 42,
  yellow: 52,
  lime: 82,
  green: 136,
  emerald: 156,
  cyan: 188,
  sky: 202,
  indigo: 230,
  violet: 258,
  purple: 278,
  magenta: 300,
  pink: 320,
  slate: 218,
}

function hex(value: number) {
  return Math.round(Math.max(0, Math.min(1, value)) * 255)
    .toString(16)
    .padStart(2, "0")
}

/** Converts a hue in degrees and normalized saturation and lightness to a terminal-ready RGB hex color. */
function hslColor(hue: number, saturation: number, lightness: number) {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation
  const segment = hue / 60
  const secondary = chroma * (1 - Math.abs((segment % 2) - 1))
  const offset = lightness - chroma / 2
  const [r, g, b] =
    segment < 1
      ? [chroma, secondary, 0]
      : segment < 2
        ? [secondary, chroma, 0]
        : segment < 3
          ? [0, chroma, secondary]
          : segment < 4
            ? [0, secondary, chroma]
            : segment < 5
              ? [secondary, 0, chroma]
              : [chroma, 0, secondary]
  return `#${hex(r + offset)}${hex(g + offset)}${hex(b + offset)}`
}

function hueOf({ r, g, b }: RGB) {
  const maximum = Math.max(r, g, b)
  const minimum = Math.min(r, g, b)
  const difference = maximum - minimum
  if (difference === 0) return 0
  if (maximum === r) return (60 * ((g - b) / difference) + 360) % 360
  if (maximum === g) return 60 * ((b - r) / difference + 2)
  return 60 * ((r - g) / difference + 4)
}

function saturationOf({ r, g, b }: RGB) {
  const maximum = Math.max(r, g, b)
  const minimum = Math.min(r, g, b)
  const lightness = (maximum + minimum) / 2
  const difference = maximum - minimum
  return difference === 0 ? 0 : difference / (1 - Math.abs(2 * lightness - 1))
}

function rgbHex({ r, g, b }: RGB) {
  return `#${hex(r)}${hex(g)}${hex(b)}`
}

/** Moves higher intensities away from the background by reversing the lightness ramp on light themes. */
function generatedPalette(hue: number, dark: boolean, saturation = 0.88): AccentPalette {
  const levels = dark ? [0.34, 0.47, 0.6, 0.73] : [0.7, 0.57, 0.45, 0.34]
  const accentLightness = dark ? 0.72 : 0.38
  return {
    accent: hslColor(hue, saturation, accentLightness),
    levels: levels.map((lightness) => hslColor(hue, saturation, lightness)),
  }
}

function systemPalette(theme: Theme, dark: boolean): AccentPalette {
  // The semantic accent hue follows OpenCode's system theme and terminal palette; form-field focus may be another hue.
  const accent = theme.hue.accent[500]
  const hue = hueOf(accent)
  const saturation = saturationOf(accent)
  const levels = dark ? [0.34, 0.47, 0.6] : [0.7, 0.57, 0.45]
  return {
    accent: rgbHex(accent),
    levels: [...levels.map((lightness) => hslColor(hue, saturation, lightness)), rgbHex(accent)],
  }
}

/**
 * Resolves the accent and heatmap colors shared by the sidebar and settings.
 *
 * @remarks
 * The background's weighted brightness selects the light or dark ramp. The
 * `system` palette uses OpenCode's semantic accent; the other choices keep their
 * own hue while the host theme continues to supply neutral UI colors.
 */
export function accentPalette(theme: Theme, palette: Palette) {
  const { r, g, b } = theme.background.base
  const dark = 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5
  if (palette === "system") return systemPalette(theme, dark)
  if (palette === "rose" || palette === "blue" || palette === "teal") {
    return LEGACY_PALETTES[palette][dark ? "dark" : "light"]
  }
  return generatedPalette(HUES[palette], dark, palette === "slate" ? 0.25 : 0.88)
}
