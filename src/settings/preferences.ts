/** Defaults keep the original sidebar visible and leave notifications opt-in. */
export const DEFAULT_PREFERENCES = {
  language: "es" as "es" | "en",
  palette: "rose" as "rose" | "blue" | "teal",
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
  subagents: true,
  activeCount: true,
  agentStatus: true,
  agentModel: true,
  agentEffort: true,
  agentTask: true,
}

export type Preferences = typeof DEFAULT_PREFERENCES
export type Language = Preferences["language"]
export type Palette = Preferences["palette"]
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
  limits: ["limits", "fiveHours", "weekly", "countdown", "quotaAlerts"],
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
  if (stored.language === "en") preferences.language = "en"
  if (stored.palette === "blue" || stored.palette === "teal") preferences.palette = stored.palette
  if (validThreshold(stored.alertThreshold)) preferences.alertThreshold = stored.alertThreshold
  return preferences
}

/** Accepts percentages that the alert can represent without rounding a user preference. */
export function validThreshold(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 100
}
