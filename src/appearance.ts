import type { usePlugin } from "@opencode/plugin/tui"
import type { Palette } from "./settings/preferences"

export type Theme = ReturnType<typeof usePlugin>["theme"]

const PALETTES = {
  rose: {
    dark: { accent: "#ff79b9", levels: ["#9e3c68", "#c84f88", "#f76aac", "#ffacd3"] },
    light: { accent: "#a82465", levels: ["#bc5285", "#ad3771", "#9c235e", "#821146"] },
  },
  blue: {
    dark: { accent: "#82baff", levels: ["#385c91", "#4e7bb9", "#6ea7ee", "#a8ceff"] },
    light: { accent: "#21599a", levels: ["#5881b2", "#396da8", "#245a98", "#17447d"] },
  },
  teal: {
    dark: { accent: "#65d8c7", levels: ["#2e716a", "#38948a", "#52c7b6", "#9cebdd"] },
    light: { accent: "#146b61", levels: ["#4d887f", "#337b70", "#16685e", "#10534b"] },
  },
} satisfies Record<Palette, Record<"dark" | "light", { accent: string; levels: string[] }>>

/** Selects a shared sidebar and settings accent using the host foreground as a contrast proxy. */
export function accentPalette(theme: Theme, palette: Palette) {
  const { r, g, b } = theme.text.base
  return PALETTES[palette][0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5 ? "light" : "dark"]
}
