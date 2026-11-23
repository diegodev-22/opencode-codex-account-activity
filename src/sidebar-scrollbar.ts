import type { BoxRenderable, ScrollBoxRenderable } from "@opentui/core"
import type { usePlugin } from "@opencode/plugin/tui"

type Theme = ReturnType<typeof usePlugin>["theme"]

/** Match the chat palette without creating a second scrollbox or changing host layout. */
export function styleSidebarScrollbar(
  panel: BoxRenderable,
  theme: Theme,
  ScrollBox: typeof ScrollBoxRenderable,
): (() => void) | undefined {
  let parent = panel.parent
  while (parent && !(parent instanceof ScrollBox)) parent = parent.parent
  if (!parent || parent.isDestroyed) return

  // OpenCode has no slot API for host scrollbars. OpenTUI 0.8 exposes the native
  // colors through an internal method. If it changes, keep the host's style.
  const bar = parent.verticalScrollBar
  if (typeof bar?._native !== "function" || !("trackOptions" in bar)) return

  const original = bar._native()
  if (
    typeof original?.backgroundColor?.equals !== "function" ||
    typeof original?.foregroundColor?.equals !== "function"
  ) {
    return
  }
  const backgroundColor = theme.decrease(theme.background.raised.base)
  const foregroundColor = theme.border.base
  bar.trackOptions = { backgroundColor, foregroundColor }

  return () => {
    if (parent.isDestroyed) return
    const current = bar._native()
    // Do not undo a newer palette set by OpenCode or another plugin.
    if (current?.backgroundColor?.equals?.(backgroundColor) && current?.foregroundColor?.equals?.(foregroundColor)) {
      bar.trackOptions = {
        backgroundColor: original.backgroundColor,
        foregroundColor: original.foregroundColor,
      }
    }
  }
}
