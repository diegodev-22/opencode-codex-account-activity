import type { BoxRenderable, ScrollBoxRenderable } from "@opentui/core"
import type { Theme } from "../appearance"

/**
 * Applies the host theme to the sidebar scrollbar without changing the scroll layout.
 *
 * @remarks
 * The public OpenCode slot API does not expose host scrollbar styling. This adapter checks for
 * the expected OpenTUI 0.8 scrollbar internals and leaves hosts that lack them unchanged.
 * Restoration is conditional so cleanup cannot overwrite a newer style applied by the host.
 *
 * @param panel - The mounted plugin renderable whose ancestors contain the host scroll box.
 * @param theme - The active host theme from which the track and thumb colors are derived.
 * @param ScrollBox - The scroll box constructor from the OpenTUI instance used by the host renderer.
 * @returns A cleanup callback, or `undefined` if no compatible scrollbar was found.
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
  // These are host internals; verify support before reading or writing the native palette.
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
    if (current?.backgroundColor?.equals?.(backgroundColor) && current?.foregroundColor?.equals?.(foregroundColor)) {
      bar.trackOptions = {
        backgroundColor: original.backgroundColor,
        foregroundColor: original.foregroundColor,
      }
    }
  }
}
