import { BoxRenderable, RGBA, ScrollBoxRenderable, TextRenderable } from "@opentui/core"
import { createTestRenderer } from "@opentui/core/testing"
import { describe, expect, test } from "bun:test"
import type { Theme } from "../src/appearance"
import { styleSidebarScrollbar } from "../src/sidebar/scrollbar"

describe("sidebar scrollbar adapter", () => {
  test("styles and restores the host OpenTUI scrollbar", async () => {
    const setup = await createTestRenderer({ width: 20, height: 8 })
    try {
      const scrollbox = new ScrollBoxRenderable(setup.renderer, { width: 12, height: 6 })
      const panel = new BoxRenderable(setup.renderer, { flexDirection: "column" })
      scrollbox.add(panel)
      setup.renderer.root.add(scrollbox)
      await setup.renderOnce()

      const bar = scrollbox.verticalScrollBar
      const original = bar._native()
      const backgroundColor = RGBA.fromHex("#234567")
      const foregroundColor = RGBA.fromHex("#789abc")
      const theme = {
        background: { raised: { base: RGBA.fromHex("#123456") } },
        border: { base: foregroundColor },
        decrease: () => backgroundColor,
      } as unknown as Theme
      const restore = styleSidebarScrollbar(panel, theme, ScrollBoxRenderable)

      expect(restore).toBeDefined()
      expect(bar._native().backgroundColor.equals(backgroundColor)).toBe(true)
      expect(bar._native().foregroundColor.equals(foregroundColor)).toBe(true)

      restore?.()

      expect(bar._native().backgroundColor.equals(original.backgroundColor)).toBe(true)
      expect(bar._native().foregroundColor.equals(original.foregroundColor)).toBe(true)
    } finally {
      await setup.dispose()
    }
  })

  test("keeps a tall sidebar panel scrollable in a short viewport", async () => {
    const setup = await createTestRenderer({ width: 20, height: 8 })
    try {
      const scrollbox = new ScrollBoxRenderable(setup.renderer, { width: 12, height: 6 })
      // Model the plugin panel: its intrinsic content height must not shrink to the viewport.
      const panel = new BoxRenderable(setup.renderer, { flexDirection: "column", flexShrink: 0 })
      for (let index = 0; index < 20; index++) {
        panel.add(new TextRenderable(setup.renderer, { content: `row-${index}` }))
      }
      scrollbox.add(panel)
      setup.renderer.root.add(scrollbox)
      await setup.renderOnce()

      expect(scrollbox.scrollHeight).toBeGreaterThan(6)

      scrollbox.scrollTo(Infinity)
      await setup.renderOnce()

      expect(scrollbox.scrollTop).toBeGreaterThan(0)
      expect(setup.captureCharFrame()).toContain("row-19")
    } finally {
      await setup.dispose()
    }
  })
})
