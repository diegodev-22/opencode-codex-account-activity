import { describe, expect, test } from "bun:test"
import { activityHeatmap, activityYear, chartBands, shortDate } from "../src/activity-calendar"

/**
 * Builds an activity index against a fixed UTC clock.
 *
 * @remarks
 * The duplicate leap-day buckets test replacement, while the impossible and future
 * dates have larger totals so accepting either would also change the intensity scale.
 */
function fixture(today = "2025-01-05T23:59:59Z") {
  const activity = activityHeatmap(
    [
      { startDate: "2023-12-31", tokens: 42 },
      { startDate: "2024-02-29", tokens: 90 },
      { startDate: "2024-02-29", tokens: 900 },
      { startDate: "2024-02-30", tokens: 2000 },
      { startDate: "2025-01-03", tokens: 30 },
      { startDate: "2025-01-07", tokens: 5000 },
    ],
    new Date(today),
  )
  if (!activity) throw new Error("Expected activity in the calendar fixture")
  return activity
}

/** Excludes alignment padding while retaining visible days with no recorded activity. */
function visibleDays(page: ReturnType<typeof activityYear>) {
  return page.weeks.flatMap((week) => week.days).filter((day) => day !== null)
}

describe("activity calendar", () => {
  test("filters invalid days and keeps the latest snapshot for each UTC date", () => {
    const activity = fixture()
    expect(activity.firstYear).toBe(2023)
    expect(activity.latestYear).toBe(2025)
    // The invalid and future buckets have larger totals, so accepting either would distort the shared intensity scale.
    expect(activity.peak).toBe(900)
    expect(activity.daily.size).toBe(3)
    expect(activity.daily.get(Date.parse("2024-02-29"))).toBe(900)
  })

  test("clips partial years, retains leap day, and advances at midnight UTC", () => {
    const activity = fixture()
    // The visible range spans December 31, 2023 through January 5, 2025, leaving one complete leap year.
    expect(visibleDays(activityYear(activity, 2023))).toHaveLength(1)
    expect(visibleDays(activityYear(activity, 2024))).toHaveLength(366)
    expect(visibleDays(activityYear(activity, 2025))).toHaveLength(5)
    expect(activityYear(activity, 2026).weeks).toHaveLength(0)

    // Navigation follows the UTC clock, so the new year is visible even without a bucket for January 1.
    const next = fixture("2026-01-01T00:00:00Z")
    expect(next.latestYear).toBe(2026)
    expect(visibleDays(activityYear(next, 2026))).toEqual([{ date: Date.parse("2026-01-01"), tokens: 0, level: 0 }])
  })

  test("keeps all weeks in order and every cell within the available columns", () => {
    const { weeks } = activityYear(fixture(), 2024)
    // Combine partial and full calendars with widths that force wrapping or leave room for wider cells.
    for (const width of [1, 2, 9, 17, 26, 30, 33, 36, 52, 53, 70]) {
      for (const length of [1, 5, 13, 27, weeks.length]) {
        const slice = weeks.slice(0, length)
        const bands = chartBands(width, slice, 3)
        expect(bands).toHaveLength(Math.ceil(length / width))
        for (let row = 0; row < 7; row++) {
          // Reassemble each weekday row across bands to detect missing or reordered cells, including padding.
          expect(bands.flatMap((band) => band.rows[row].cells.map((cell) => cell.day))).toEqual(
            slice.map((week) => week.days[row]),
          )
          for (const band of bands) {
            expect(band.axis.length).toBeLessThanOrEqual(width)
            let end = 3
            for (const cell of band.rows[row].cells) {
              expect(cell.start).toBe(end + cell.gap.length)
              expect(cell.width).toBeGreaterThanOrEqual(1)
              expect(cell.width).toBeLessThanOrEqual(3)
              end = cell.start + cell.width
              expect(end).toBeLessThanOrEqual(width + 3)
            }
          }
        }
      }
    }
  })

  test("fills leftover columns without changing the month separators or dates", () => {
    const activity = activityHeatmap([{ startDate: "2026-08-21", tokens: 42 }], new Date("2026-12-07T00:00:00Z"))
    if (!activity) throw new Error("Expected activity in the calendar fixture")
    const { weeks } = activityYear(activity, 2026)
    const [{ rows }] = chartBands(32, weeks)
    const { cells } = rows[1]
    expect(cells).toHaveLength(17)
    expect(cells.flatMap(({ gap }, week) => (gap ? [week] : []))).toEqual([3, 7, 11, 16])
    expect(cells.reduce((sum, cell) => sum + cell.width + cell.gap.length, 0)).toBe(32)
    expect(cells.map(({ day }) => day)).toEqual(weeks.map(({ days }) => days[1]))
    expect(cells.at(-1)?.day?.date).toBe(Date.parse("2026-12-07"))
  })

  test("localizes the UTC date and axis without changing mouse hit-test positions", () => {
    const { weeks } = activityYear(fixture(), 2025)
    const [spanish] = chartBands(12, weeks, 3, "es")
    const [english] = chartBands(12, weeks, 3, "en")
    expect(spanish.axis).toContain("ene")
    expect(english.axis).toContain("Jan")
    expect(english.rows[0].label).toBe("Su")
    // Compare cell geometry as well as day data because localization must not move the hover targets.
    expect(english.rows.map(({ cells }) => cells)).toEqual(spanish.rows.map(({ cells }) => cells))
    const timestamp = Date.parse("2025-01-05T23:59:59Z")
    expect(shortDate(timestamp, "es")).toBe("5 ene")
    expect(shortDate(timestamp, "en")).toBe("Jan 5")
  })
})
