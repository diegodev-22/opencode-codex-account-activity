import { describe, expect, test } from "bun:test"
import { activityHeatmap, activityYear, chartBands } from "../src/activity-calendar"

// Use a fixed UTC clock and synthetic buckets to make calendar boundary cases reproducible.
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

function visibleDays(page: ReturnType<typeof activityYear>) {
  return page.weeks.flatMap((week) => week.days).filter((day) => day !== null)
}

describe("activity calendar", () => {
  test("filters invalid days and keeps the latest snapshot for each UTC date", () => {
    const activity = fixture()
    expect(activity.firstYear).toBe(2023)
    expect(activity.latestYear).toBe(2025)
    expect(activity.peak).toBe(900)
    expect(activity.daily.size).toBe(3)
    expect(activity.daily.get(Date.parse("2024-02-29"))).toBe(900)
  })

  test("clips partial years, retains leap day, and advances at midnight UTC", () => {
    const activity = fixture()
    expect(visibleDays(activityYear(activity, 2023))).toHaveLength(1)
    expect(visibleDays(activityYear(activity, 2024))).toHaveLength(366)
    expect(visibleDays(activityYear(activity, 2025))).toHaveLength(5)
    expect(activityYear(activity, 2026).weeks).toHaveLength(0)

    const next = fixture("2026-01-01T00:00:00Z")
    expect(next.latestYear).toBe(2026)
    expect(visibleDays(activityYear(next, 2026))).toEqual([{ date: Date.parse("2026-01-01"), tokens: 0, level: 0 }])
  })

  test("keeps all weeks in order and every cell within the available columns", () => {
    const { weeks } = activityYear(fixture(), 2024)
    for (const width of [1, 2, 9, 17, 26, 30, 33, 36, 52, 53, 70]) {
      for (const length of [1, 5, 13, 27, weeks.length]) {
        const slice = weeks.slice(0, length)
        const bands = chartBands(width, slice, 3)
        expect(bands).toHaveLength(Math.ceil(length / width))
        for (let row = 0; row < 7; row++) {
          expect(bands.flatMap((band) => band.rows[row].cells.map((cell) => cell.day))).toEqual(
            slice.map((week) => week.days[row]),
          )
          for (const band of bands) {
            expect(band.axis.length).toBeLessThanOrEqual(width)
            for (const cell of band.rows[row].cells) {
              // Cell offsets include the three weekday-label columns excluded from the chart width.
              expect(cell.start + band.cellWidth).toBeLessThanOrEqual(width + 3)
            }
          }
        }
      }
    }
  })
})
