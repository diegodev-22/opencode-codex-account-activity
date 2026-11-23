import type { UsageBucket } from "./codex-account"

export const DAY_MS = 86_400_000
export const WEEKDAY_WIDTH = 3
export const LEVEL_GLYPHS = ["·", "░", "▒", "▓", "█"] as const

const DAYS_PER_WEEK = 7
const MAX_CELL_WIDTH = 3
const WEEKDAY_LABELS = ["Do", "Lu", "Ma", "Mi", "Ju", "Vi", "Sá"]
const MONTH_LABELS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]

type Activity = {
  firstDay: number
  todayUtc: number
  firstYear: number
  latestYear: number
  daily: ReadonlyMap<number, number>
  peak: number
}

export type ActivityDay = { date: number; tokens: number; level: number }
type ActivityWeek = { month: number; days: ReadonlyArray<ActivityDay | null> }
type ActivityYear = { start: number; end: number; weeks: ActivityWeek[] }

function parseDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN
  const time = Date.parse(`${value}T00:00:00Z`)
  // Date.parse may roll invalid calendar dates into the following month.
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN
}

/** Index UTC day snapshots and keep a common intensity scale across years. */
export function activityHeatmap(buckets: readonly UsageBucket[], today = new Date()): Activity | null {
  const todayUtc = Math.floor(today.getTime() / DAY_MS) * DAY_MS
  if (!Number.isFinite(todayUtc)) return null

  const daily = new Map<number, number>()
  let firstDay = Infinity
  for (const { startDate, tokens } of buckets) {
    const day = parseDay(startDate)
    if (!Number.isFinite(day) || day > todayUtc || !Number.isFinite(tokens) || tokens <= 0) continue
    // A bucket is already a daily total. Never sum duplicate snapshots.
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

/** Build one Sunday-aligned page, with blanks outside the visible date range. */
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

/** Format a UTC day using the calendar's month labels. */
export function shortDate(time: number) {
  const date = new Date(time)
  return `${date.getUTCDate()} ${MONTH_LABELS[date.getUTCMonth()]}`
}

/** Fit weeks into as few balanced bands as possible without losing any days. */
export function chartBands(width: number, weeks: readonly ActivityWeek[], weekdayWidth = WEEKDAY_WIDTH) {
  const capacity = Number.isFinite(width) ? Math.max(1, Math.floor(width)) : 1
  const count = Math.ceil(weeks.length / capacity)
  let start = 0
  return Array.from({ length: count }, (_, band) => {
    const remaining = count - band
    const ideal = start + Math.ceil((weeks.length - start) / remaining)
    let end = ideal
    let distance = Infinity
    if (remaining > 1) {
      // Prefer a nearby month boundary, but reserve space for the remaining bands.
      const min = Math.max(start + 1, weeks.length - (remaining - 1) * capacity, ideal - 2)
      const max = Math.min(start + capacity, weeks.length - (remaining - 1), ideal + 2)
      for (let at = min; at <= max; at++) {
        if (weeks[at].month === weeks[at - 1].month || Math.abs(at - ideal) >= distance) continue
        end = at
        distance = Math.abs(at - ideal)
      }
    }
    const result = layoutBand(capacity, weeks.slice(start, end), weekdayWidth)
    start = end
    return result
  })
}

function layoutBand(width: number, weeks: readonly ActivityWeek[], weekdayWidth: number) {
  const boundaries = weeks.map(({ month }, week) => week > 0 && month !== weeks[week - 1].month)
  // Preserve wider day blocks; month gaps use only the remaining columns.
  const cellWidth = Math.min(MAX_CELL_WIDTH, Math.max(1, Math.floor(width / weeks.length)))
  let spare = width - weeks.length * cellWidth
  let position = 0
  const gaps = boundaries.map((boundary) => {
    if (!boundary || spare === 0) return 0
    spare--
    return 1
  })
  const positions = gaps.map((gap) => {
    const start = position + gap
    position = start + cellWidth
    return start
  })

  const axis = Array.from({ length: Math.min(width, Math.max(position, 3)) }, () => " ")
  let nextStart = axis.length
  // Give newer month labels priority when the terminal is too narrow for all of them.
  for (let week = weeks.length - 1; week >= 0; week--) {
    if (week !== 0 && !boundaries[week]) continue
    const label = MONTH_LABELS[weeks[week].month]
    const start = Math.min(positions[week], axis.length - label.length)
    if (start < 0 || start + label.length > nextStart) continue
    axis.splice(start, label.length, ...label)
    nextStart = start - 1
  }

  return {
    axis: axis.join("").trimEnd(),
    cellWidth,
    rows: WEEKDAY_LABELS.map((label, day) => ({
      label,
      cells: weeks.map(({ days }, week) => ({
        day: days[day],
        start: weekdayWidth + positions[week],
        gap: " ".repeat(gaps[week]),
      })),
    })),
  }
}
