import { usePlugin } from "@opencode/plugin/tui"
import { useTerminalDimensions } from "@opentui/solid"
import { For, Show, createSignal } from "solid-js"
import type { Messages } from "./messages"

export type Direction = -1 | 1
export type SectionAction = "back" | "usageResets"
export type SettingRow = { id: string; label: () => string } & (
  | { value: () => string; step: (direction: Direction) => Promise<void> }
  | { action: SectionAction; detail: () => string }
)
export type InlinePage = {
  title: () => string
  text: () => Messages
  rows: readonly SettingRow[]
  selected?: string
}
export type PageSelection = { action: SectionAction; id: string }

/** Keeps a section mounted while its reactive values change, using the host modal for dismissal. */
export function showInlinePage(dialog: ReturnType<typeof usePlugin>["ui"]["dialog"], page: InlinePage) {
  return new Promise<PageSelection | undefined>((resolve) => {
    let selection: PageSelection | undefined
    dialog.show(
      () => (
        <InlineSettings
          page={page}
          choose={(next) => {
            selection = next
            dialog.clear()
          }}
        />
      ),
      () => resolve(selection),
    )
  })
}

/** Uses the same increment action for the keyboard, row clicks, and the individual arrow hit targets. */
function InlineSettings(props: { page: InlinePage; choose: (selection: PageSelection) => void }) {
  const context = usePlugin()
  const dimensions = useTerminalDimensions()
  const rows = props.page.rows
  const [active, setActive] = createSignal(
    Math.max(
      0,
      rows.findIndex((row) => row.id === props.page.selected),
    ),
  )
  const [saving, setSaving] = createSignal(false)
  const rowCount = () => Math.max(1, dimensions().height - 9)
  const start = () => Math.max(0, Math.min(active() - rowCount() + 1, rows.length - rowCount()))
  const visible = () => rows.slice(start(), start() + rowCount())
  const theme = () => context.theme

  function move(delta: Direction) {
    setActive((index) => (index + delta + rows.length) % rows.length)
  }

  async function change(row: SettingRow, direction: Direction) {
    // Avoid overlapping durable writes when a key repeats or the mouse is clicked rapidly.
    if (saving() || !("step" in row)) return
    setSaving(true)
    try {
      await row.step(direction)
    } finally {
      setSaving(false)
    }
  }

  function activate(row: SettingRow) {
    if (saving()) return
    if ("step" in row) return change(row, 1)
    props.choose({ action: row.action, id: row.id })
  }

  // This layer is scoped to the mounted dialog. The host handles Escape and restores prompt focus.
  context.keymap.layer(() => ({
    mode: "modal",
    commands: [
      {
        bind: "up",
        run: () => {
          move(-1)
        },
      },
      {
        bind: "down",
        run: () => {
          move(1)
        },
      },
      { bind: "left", run: () => change(rows[active()], -1) },
      { bind: "right", run: () => change(rows[active()], 1) },
      { bind: "return", run: () => activate(rows[active()]) },
    ],
  }))

  return (
    <box flexDirection="column" gap={1}>
      <text fg={theme().text.base} selectable={false} wrapMode="none" truncate>
        <b>{props.page.title()}</b>
      </text>
      <box
        flexDirection="column"
        onMouseScroll={(event) => {
          // Keep rows reachable with the mouse when a short terminal clips the section.
          if (rows.length <= rowCount()) return
          const direction = event.scroll?.direction
          if (direction !== "up" && direction !== "down") return
          setActive((index) => Math.max(0, Math.min(rows.length - 1, index + (direction === "up" ? -1 : 1))))
        }}
      >
        <For each={visible()}>
          {(row, offset) => {
            const index = () => start() + offset()
            const selected = () => active() === index()
            const accent = () => theme().text.formfield.focused
            const control = (direction: Direction) => (
              <text
                fg={accent()}
                selectable={false}
                flexShrink={0}
                onMouseUp={(event) => {
                  if (event.button !== 0) return
                  event.stopPropagation()
                  setActive(index())
                  void change(row, direction)
                }}
              >
                {direction === -1 ? " < " : " > "}
              </text>
            )
            return (
              <box
                flexDirection="row"
                backgroundColor={selected() ? theme().background.raised.base : undefined}
                onMouseUp={(event) => {
                  if (event.button !== 0) return
                  setActive(index())
                  void activate(row)
                }}
              >
                <text fg={accent()} width={2} flexShrink={0} selectable={false}>
                  {selected() ? "┃ " : "  "}
                </text>
                <text fg={theme().text.base} flexGrow={1} minWidth={0} wrapMode="none" truncate selectable={false}>
                  {row.label()}
                </text>
                <Show
                  when={"step" in row}
                  fallback={
                    <text fg={theme().text.muted} flexShrink={0} selectable={false}>
                      {"detail" in row ? row.detail() : ""}
                    </text>
                  }
                >
                  {control(-1)}
                  <text fg={theme().text.base} flexShrink={0} selectable={false}>
                    {"value" in row ? row.value() : ""}
                  </text>
                  {control(1)}
                </Show>
              </box>
            )
          }}
        </For>
      </box>
      <text fg={theme().text.muted} wrapMode="word" selectable={false}>
        {props.page.text().inlineHint}
      </text>
    </box>
  )
}
