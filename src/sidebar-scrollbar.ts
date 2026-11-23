import type { BoxRenderable, ScrollBoxRenderable } from "@opentui/core"
import type { usePlugin } from "@opencode/plugin/tui"

type Theme = ReturnType<typeof usePlugin>["theme"]

/**
 * Applies the chat palette to the host sidebar scrollbar without changing the scroll layout.
 *
 * @remarks
 * The public OpenCode slot API does not expose host scrollbar styling. This adapter checks for
 * the OpenTUI 0.8 renderer interface and leaves incompatible hosts unchanged.
 *
 * @param ScrollBox - The scroll box constructor from the OpenTUI instance used by the host renderer.
 * @returns A callback that restores the previous palette, or undefined if no style was applied.
 */
export function styleSidebarScrollbar(
  panel: BoxRenderable,
  theme: Theme,
  ScrollBox: typeof ScrollBoxRenderable,
): (() => void) | undefined {
  let parent = panel.parent
  while (parent && !(parent instanceof ScrollBox)) parent = parent.parent
  if (!parent || parent.isDestroyed) return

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
    // Restore the original palette only if the current colors still match those applied by this adapter.
    if (current?.backgroundColor?.equals?.(backgroundColor) && current?.foregroundColor?.equals?.(foregroundColor)) {
      bar.trackOptions = {
        backgroundColor: original.backgroundColor,
        foregroundColor: original.foregroundColor,
      }
    }
  }
}
