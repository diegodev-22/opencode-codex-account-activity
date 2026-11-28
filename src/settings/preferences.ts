export const PALETTE_NAMES = [
  "rose",
  "blue",
  "teal",
  "red",
  "coral",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "cyan",
  "sky",
  "indigo",
  "violet",
  "purple",
  "magenta",
  "pink",
  "slate",
  "system",
] as const

export type Palette = (typeof PALETTE_NAMES)[number]

/** Defaults keep the original sidebar visible and leave notifications opt-in. */
export const DEFAULT_PREFERENCES = {
  language: "es" as "es" | "en" | "system",
  palette: "rose" as Palette,
  account: true,
  lifetimeTokens: true,
  peakDailyTokens: true,
  longestRunningTurnSec: true,
  currentStreakDays: true,
  longestStreakDays: true,
  syncStatus: true,
  activity: true,
  yearNavigation: true,
  dayDetails: true,
  limits: true,
  fiveHours: true,
  weekly: true,
  countdown: true,
  quotaAlerts: false,
  alertThreshold: 80,
  weeklyQuotaAlerts: false,
  weeklyAlertThreshold: 80,
  subagents: true,
  activeCount: true,
  agentStatus: true,
  agentModel: true,
  agentEffort: true,
  agentTask: true,
}

export type Preferences = typeof DEFAULT_PREFERENCES
export type LanguagePreference = Preferences["language"]
export type Language = Exclude<LanguagePreference, "system">
const SYSTEM_LOCALE = Intl.DateTimeFormat().resolvedOptions().locale
export type Visibility = {
  [Key in keyof Preferences]: Preferences[Key] extends boolean ? Key : never
}[keyof Preferences]

/** Defines the sidebar controls shared by the native menu and the renderer. */
export const VISIBILITY_GROUPS = {
  account: [
    "account",
    "lifetimeTokens",
    "peakDailyTokens",
    "longestRunningTurnSec",
    "currentStreakDays",
    "longestStreakDays",
    "syncStatus",
  ],
  activity: ["activity", "yearNavigation", "dayDetails"],
  limits: ["limits", "fiveHours", "weekly", "countdown", "quotaAlerts", "weeklyQuotaAlerts"],
  subagents: ["subagents", "activeCount", "agentStatus", "agentModel", "agentEffort", "agentTask"],
} as const satisfies Record<string, readonly Visibility[]>

export type Section = keyof typeof VISIBILITY_GROUPS

/** Preserves existing behavior when durable storage predates a preference or contains an invalid value. */
export function readPreferences(stored: Partial<Preferences>): Preferences {
  const preferences = { ...DEFAULT_PREFERENCES }
  for (const keys of Object.values(VISIBILITY_GROUPS)) {
    for (const key of keys) {
      const value = stored[key]
      if (typeof value === "boolean") preferences[key] = value
    }
  }
  if (stored.language === "en" || stored.language === "system") preferences.language = stored.language
  if (typeof stored.palette === "string" && PALETTE_NAMES.some((palette) => palette === stored.palette)) {
    preferences.palette = stored.palette as Palette
  }
  if (validThreshold(stored.alertThreshold)) preferences.alertThreshold = stored.alertThreshold
  if (validThreshold(stored.weeklyAlertThreshold)) preferences.weeklyAlertThreshold = stored.weeklyAlertThreshold
  return preferences
}

/** Maps Spanish system locales to Spanish and falls back to English for all other locales. */
export function resolveLanguage(language: LanguagePreference, systemLocale = SYSTEM_LOCALE): Language {
  if (language !== "system") return language
  return systemLocale.toLowerCase().startsWith("es") ? "es" : "en"
}

/** Accepts percentages that the alert can represent without rounding a user preference. */
export function validThreshold(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 100
}
