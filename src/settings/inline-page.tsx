import { usePlugin } from "@opencode/plugin/tui"
import { useTerminalDimensions } from "@opentui/solid"
import { For, Show, createSignal } from "solid-js"
import { accentPalette } from "../appearance"
import type { SubagentCleanupMode } from "../sidebar/subagents"
import type { Messages } from "./messages"
import type { Palette, Section } from "./preferences"

/** One backward or forward step, shared by keyboard and pointer controls. */
export type Direction = -1 | 1
export type SettingsSection = "general" | Section
export type SectionAction = SettingsSection | "back" | "usageResets" | "clearSubagents"
export type InlineAction = SectionAction | SubagentCleanupMode | "redeemReset" | "retryReset" | "nextReset"
/**
 * A row either edits a preference in place or returns a selection to the caller.
 *
 * @remarks
 * Labels, descriptions, and values are accessors so preference changes update the mounted dialog.
 * Action rows may display details without acquiring the value-editing behavior.
 */
export type SettingRow = { id: string; label: () => string; description: () => string } & (
  | { value: () => string; step: (direction: Direction) => Promise<void> }
  | { action: InlineAction; detail?: () => string }
)
/**
 * The dialog model.
 *
 * @remarks
 * `section` supplies a heading and distinguishes a section from the settings index.
 * A subtitle, when present, is rendered below the heading.
 */
export type InlinePage = {
  title: () => string
  subtitle?: () => string
  section?: () => string
  text: () => Messages
  palette: () => Palette
  rows: readonly SettingRow[]
  selected?: string
}
/** The action and originating row ID, which distinguish multiple rows with the same action. */
export type PageSelection = { action: InlineAction; id: string }

// Reserve one shared value column; changing an option must not move either arrow's hit target.
const VALUE_WIDTH = 12
const CONTROL_WIDTH = 3
const LABEL_GUTTER = 2

/**
 * Shows a reactive settings page in OpenCode's dialog.
 *
 * @param dialog - The host dialog API that handles dismissal and focus restoration.
 * @param page - The page model, including the initial row to focus, if supplied.
 * @returns The chosen action after the dialog closes, or `undefined` if it closed without a selection.
 */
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

/** Renders the visible slice of rows and shares input handling between keyboard and pointer controls. */
function InlineSettings(props: { page: InlinePage; choose: (selection: PageSelection) => void }) {
  const context = usePlugin()
  const dimensions = useTerminalDimensions()
  const rows = props.page.rows
  const lastRow = rows.at(-1)
  const hasBackRow = rows.length > 1 && lastRow && "action" in lastRow && lastRow.action === "back"
  const [active, setActive] = createSignal(
    Math.max(
      0,
      rows.findIndex((row) => row.id === props.page.selected),
    ),
  )
  // Hover previews help without shifting the scroll position or keyboard selection.
  const [hovered, setHovered] = createSignal<SettingRow>()
  const [saving, setSaving] = createSignal(false)
  const horizontalInset = () => (dimensions().width >= 60 ? 3 : dimensions().width >= 36 ? 2 : 1)
  const verticalInset = () => (dimensions().height >= 18 ? 1 : 0)
  const descriptionHeight = () => (dimensions().height >= 18 ? 2 : 1)
  const subtitleHeight = () => (props.page.subtitle ? 1 : 0)
  // Reserve the same footer space for every description so the rows do not move when it wraps.
  const rowBudget = () =>
    Math.max(1, dimensions().height - 10 - 2 * verticalInset() - descriptionHeight() - subtitleHeight())
  const backGap = () => (hasBackRow && rowBudget() >= 3 ? 1 : 0)
  const rowGap = () => (rowBudget() >= rows.length * 2 - 1 + backGap() ? 1 : 0)
  // Account for the extra space so the back row remains reachable in short terminals.
  const rowCount = () => Math.floor((rowBudget() + rowGap() - backGap()) / (1 + rowGap()))
  // Shift the visible slice only far enough to include the active row, within the available rows.
  const start = () => Math.max(0, Math.min(active() - rowCount() + 1, rows.length - rowCount()))
  const visible = () => rows.slice(start(), start() + rowCount())
  const description = () => (visible().find((row) => row === hovered()) ?? rows[active()])?.description()
  const theme = () => context.theme
  const accent = () => accentPalette(theme(), props.page.palette()).accent
  const heading = () => props.page.section?.() ?? props.page.title()

  function move(delta: Direction) {
    setHovered(undefined)
    setActive((index) => (index + delta + rows.length) % rows.length)
  }

  /** Restores the keyboard row as the source of help when a keyboard command is used. */
  function keyboardRow() {
    setHovered(undefined)
    return rows[active()]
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
      { bind: "left", run: () => change(keyboardRow(), -1) },
      { bind: "right", run: () => (props.page.section ? change(keyboardRow(), 1) : activate(keyboardRow())) },
      { bind: "return", run: () => activate(keyboardRow()) },
    ],
  }))

  return (
    <box flexDirection="column" gap={1} paddingX={horizontalInset()} paddingY={verticalInset()}>
      <box flexDirection="column" paddingLeft={LABEL_GUTTER}>
        <box flexDirection="row" justifyContent="space-between" columnGap={1} paddingRight={1}>
          <text fg={accent()} flexGrow={1} minWidth={0} selectable={false} wrapMode="none" truncate>
            <b>{heading()}</b>
          </text>
          <text fg={theme().text.muted} flexShrink={0} wrapMode="none" selectable={false}>
            {props.page.text().closeHint}
          </text>
        </box>
        <Show when={props.page.subtitle}>
          <text fg={theme().text.muted} selectable={false} wrapMode="none">
            {props.page.subtitle?.()}
          </text>
        </Show>
      </box>
      <box
        flexDirection="column"
        gap={rowGap()}
        onMouseScroll={(event) => {
          // Keep rows reachable with the mouse when a short terminal clips the section.
          if (rows.length <= rowCount()) return
          const direction = event.scroll?.direction
          if (direction !== "up" && direction !== "down") return
          setHovered(undefined)
          setActive((index) => Math.max(0, Math.min(rows.length - 1, index + (direction === "up" ? -1 : 1))))
        }}
      >
        <For each={visible()}>
          {(row, offset) => {
            const index = () => start() + offset()
            const selected = () => active() === index()
            const control = (direction: Direction) => (
              <text
                fg={selected() ? accent() : theme().text.muted}
                selectable={false}
                width={CONTROL_WIDTH}
                textAlign="center"
                flexShrink={0}
                onMouseUp={(event) => {
                  if (event.button !== 0) return
                  // The arrow handles its own step; bubbling would also activate the row.
                  event.stopPropagation()
                  setActive(index())
                  void change(row, direction)
                }}
              >
                {direction === -1 ? "<" : ">"}
              </text>
            )
            return (
              <box
                flexDirection="row"
                marginTop={offset() > 0 && row === lastRow ? backGap() : 0}
                backgroundColor={selected() ? theme().background.raised.base : undefined}
                onMouseMove={() => setHovered(row)}
                onMouseOut={() => setHovered(undefined)}
                onMouseUp={(event) => {
                  if (event.button !== 0) return
                  setActive(index())
                  void activate(row)
                }}
              >
                <text fg={accent()} width={LABEL_GUTTER} flexShrink={0} selectable={false}>
                  {selected() ? "┃ " : "  "}
                </text>
                <text fg={theme().text.base} flexGrow={1} minWidth={0} wrapMode="none" truncate selectable={false}>
                  {row.label()}
                </text>
                <Show
                  when={"step" in row}
                  fallback={
                    <box flexDirection="row" alignItems="center">
                      <text
                        fg={selected() ? accent() : theme().text.muted}
                        width={VALUE_WIDTH}
                        textAlign="right"
                        flexShrink={0}
                        selectable={false}
                      >
                        {"action" in row ? row.detail?.() : ""}
                      </text>
                      <text
                        fg={selected() ? accent() : theme().text.muted}
                        width={CONTROL_WIDTH}
                        textAlign="center"
                        flexShrink={0}
                        selectable={false}
                      >
                        {"action" in row && row.action === "back" ? "‹" : "›"}
                      </text>
                    </box>
                  }
                >
                  {control(-1)}
                  <text
                    fg={selected() ? accent() : theme().text.base}
                    width={VALUE_WIDTH}
                    textAlign="center"
                    wrapMode="none"
                    truncate
                    flexShrink={0}
                    selectable={false}
                  >
                    {"value" in row ? row.value() : ""}
                  </text>
                  {control(1)}
                </Show>
              </box>
            )
          }}
        </For>
      </box>
      <box
        marginLeft={LABEL_GUTTER}
        paddingRight={1}
        border={["top"]}
        borderStyle="single"
        borderColor={theme().border.base}
      >
        <text fg={theme().text.muted} height={descriptionHeight()} wrapMode="word" selectable={false}>
          {description()}
        </text>
      </box>
    </box>
  )
}
