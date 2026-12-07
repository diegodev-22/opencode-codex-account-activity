import type { UsageBucket } from "./codex-account"
import type { Language } from "./settings/preferences"

/** The duration of a UTC day in milliseconds, independent of local daylight-saving changes. */
export const DAY_MS = 86_400_000

/** Default number of terminal columns reserved for a weekday label and its padding. */
export const WEEKDAY_WIDTH = 3

/** Calendar glyphs in increasing intensity order, starting with the marker for a day without recorded activity. */
export const LEVEL_GLYPHS = ["·", "░", "▒", "▓", "█"] as const

const DAYS_PER_WEEK = 7
const MAX_CELL_WIDTH = 3
const WEEKDAY_LABELS = {
  es: ["Do", "Lu", "Ma", "Mi", "Ju", "Vi", "Sá"],
  en: ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"],
}
const MONTH_LABELS = {
  es: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"],
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
}

/** An indexed snapshot shared by all year pages, with inclusive UTC day bounds and a common peak. */
type Activity = {
  firstDay: number
  todayUtc: number
  firstYear: number
  latestYear: number
  daily: ReadonlyMap<number, number>
  peak: number
}

/** A visible UTC day, with its timestamp in milliseconds and its intensity level (zero means no recorded activity). */
export type ActivityDay = { date: number; tokens: number; level: number }

/** The seven Sunday-first dates in one visual column; `null` cells are alignment padding. */
type ActivityWeek = { month: number; days: ReadonlyArray<ActivityDay | null> }
type ActivityYear = { start: number; end: number; weeks: ActivityWeek[] }

function parseDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN
  const time = Date.parse(`${value}T00:00:00Z`)
  // Require a round trip because Date.parse can normalize invalid dates such as February 30.
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN
}

/**
 * Builds an index of recorded UTC activity, or returns null if no valid positive bucket remains.
 *
 * @remarks
 * All year pages share the same peak so that a given token count has the same intensity in every year.
 * The navigation range ends in the year containing `today`, even if no activity was recorded that year.
 *
 * @param buckets - Daily totals reported by Codex. Invalid dates and nonpositive counts are ignored.
 * @param today - Reference instant used to exclude future UTC dates and bound navigation.
 * @returns The indexed snapshot, or `null` when the reference date or all buckets are unusable.
 */
export function activityHeatmap(buckets: readonly UsageBucket[], today = new Date()): Activity | null {
  const todayUtc = Math.floor(today.getTime() / DAY_MS) * DAY_MS
  if (!Number.isFinite(todayUtc)) return null

  const daily = new Map<number, number>()
  let firstDay = Infinity
  for (const { startDate, tokens } of buckets) {
    const day = parseDay(startDate)
    if (!Number.isFinite(day) || day > todayUtc || !Number.isFinite(tokens) || tokens <= 0) continue
    // Each bucket is a daily total, so a later entry replaces the previous snapshot for that date.
    daily.set(day, tokens)
    firstDay = Math.min(firstDay, day)
  }
  if (!daily.size) return null

  let peak = 0
  for (const tokens of daily.values()) peak = Math.max(peak, tokens)
  return {
    firstDay,
    todayUtc,
    firstYear: new Date(firstDay).getUTCFullYear(),
    latestYear: today.getUTCFullYear(),
    daily,
    peak,
  }
}

/**
 * Builds a Sunday-aligned year page bounded by the first recorded day and the current UTC day.
 *
 * @remarks
 * Dates outside the visible range are blank cells. Dates within the range without a bucket appear at zero intensity.
 *
 * @param activity - The full index, including the peak used across all years.
 * @param year - The UTC calendar year to display.
 * @returns The clipped date bounds and Sunday-aligned weeks; the weeks are empty for an invalid or out-of-range year.
 */
export function activityYear(activity: Activity, year: number): ActivityYear {
  const prefix = String(year).padStart(4, "0")
  const start = Math.max(activity.firstDay, parseDay(`${prefix}-01-01`))
  const end = Math.min(activity.todayUtc, parseDay(`${prefix}-12-31`))
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) return { start, end, weeks: [] }

  const weekMs = DAYS_PER_WEEK * DAY_MS
  const firstSunday = start - new Date(start).getUTCDay() * DAY_MS
  const weeks = Array.from({ length: Math.floor((end - firstSunday) / weekMs) + 1 }, (_, week) => {
    const sunday = firstSunday + week * weekMs
    return {
      // Label a clipped opening week by its first visible day, not by the preceding Sunday.
      month: new Date(Math.max(sunday, start)).getUTCMonth(),
      days: Array.from({ length: DAYS_PER_WEEK }, (_, day) => {
        const date = sunday + day * DAY_MS
        if (date < start || date > end) return null
        const tokens = activity.daily.get(date) ?? 0
        return { date, tokens, level: Math.ceil((tokens / activity.peak) * (LEVEL_GLYPHS.length - 1)) }
      }),
    }
  })
  return { start, end, weeks }
}

/** Formats a UTC date using compact labels that also fit the calendar axis. */
export function shortDate(time: number, language: Language = "es") {
  const date = new Date(time)
  const month = MONTH_LABELS[language][date.getUTCMonth()]
  return language === "es" ? `${date.getUTCDate()} ${month}` : `${month} ${date.getUTCDate()}`
}

/**
 * Groups consecutive weeks into the fewest bands that fit the terminal width.
 *
 * @remarks
 * Month labels and day cells share the same column grid. Cell starts are measured from the beginning
 * of the rendered row, including the weekday label, so they can also be used for mouse hit testing.
 *
 * @param width - The number of columns available for weeks, excluding the weekday labels.
 * @param weeks - Consecutive weeks from a single year page, already in chronological order.
 * @param weekdayWidth - The number of columns reserved for weekday labels.
 * @param language - The language used for the month axis and weekday labels.
 * @returns The bands in chronological order, with each cell's width and row-relative offset.
 */
export function chartBands(
  width: number,
  weeks: readonly ActivityWeek[],
  weekdayWidth = WEEKDAY_WIDTH,
  language: Language = "es",
) {
  const capacity = Number.isFinite(width) ? Math.max(1, Math.floor(width)) : 1
  const count = Math.ceil(weeks.length / capacity)
  let start = 0
  return Array.from({ length: count }, (_, band) => {
    const remaining = count - band
    const ideal = start + Math.ceil((weeks.length - start) / remaining)
    let end = ideal
    let distance = Infinity
    if (remaining > 1) {
      // Prefer a nearby month boundary without leaving the remaining bands empty or over capacity.
      const min = Math.max(start + 1, weeks.length - (remaining - 1) * capacity, ideal - 2)
      const max = Math.min(start + capacity, weeks.length - (remaining - 1), ideal + 2)
      for (let at = min; at <= max; at++) {
        if (weeks[at].month === weeks[at - 1].month || Math.abs(at - ideal) >= distance) continue
        end = at
        distance = Math.abs(at - ideal)
      }
    }
    const result = layoutBand(capacity, weeks.slice(start, end), weekdayWidth, language)
    start = end
    return result
  })
}

/** Lays out a nonempty band without letting month labels or gaps consume space needed by its week cells. */
function layoutBand(width: number, weeks: readonly ActivityWeek[], weekdayWidth: number, language: Language) {
  const boundaries = weeks.map(({ month }, week) => week > 0 && month !== weeks[week - 1].month)
  // Allocate width to day cells first; month separators use only the remaining columns.
  const baseCellWidth = Math.min(MAX_CELL_WIDTH, Math.floor(width / weeks.length))
  let spare = width - weeks.length * baseCellWidth
  const gaps = boundaries.map((boundary) => {
    if (!boundary || spare === 0) return 0
    spare--
    return 1
  })
  // Spread any remaining columns across the existing cells instead of adding new gaps.
  const extraColumns = baseCellWidth < MAX_CELL_WIDTH ? spare : 0
  let position = 0
  const columns = gaps.map((gap, week) => {
    const extraStart = Math.floor((week * extraColumns) / weeks.length)
    const extraEnd = Math.floor(((week + 1) * extraColumns) / weeks.length)
    const cellWidth = baseCellWidth + extraEnd - extraStart
    const start = position + gap
    position = start + cellWidth
    return { start, width: cellWidth, gap: " ".repeat(gap) }
  })

  const axis = Array.from({ length: Math.min(width, Math.max(position, 3)) }, () => " ")
  let nextStart = axis.length
  // Place newer labels first so that they take precedence when month labels would overlap.
  for (let week = weeks.length - 1; week >= 0; week--) {
    if (week !== 0 && !boundaries[week]) continue
    const label = MONTH_LABELS[language][weeks[week].month]
    const start = Math.min(columns[week].start, axis.length - label.length)
    if (start < 0 || start + label.length > nextStart) continue
    axis.splice(start, label.length, ...label)
    nextStart = start - 1
  }

  return {
    axis: axis.join("").trimEnd(),
    rows: WEEKDAY_LABELS[language].map((label, day) => ({
      label,
      cells: weeks.map(({ days }, week) => ({
        ...columns[week],
        day: days[day],
        start: weekdayWidth + columns[week].start,
      })),
    })),
  }
}
