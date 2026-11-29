import type { usePlugin } from "@opencode/plugin/tui"

/** The read-only operations needed to resolve family members, session records, and live status. */
type SessionCache = Pick<ReturnType<typeof usePlugin>["data"]["session"], "family" | "get" | "status">

/**
 * The state displayed for a subagent in the sidebar.
 *
 * @remarks
 * `running` comes from OpenCode's live status. For an idle session, the stored
 * outcome determines the state; `waiting` means that no outcome has been recorded.
 */
export type SubagentState = "running" | "succeeded" | "failed" | "interrupted" | "waiting"

/**
 * Maps each cleared subagent's session ID to the revision that was cleared.
 *
 * @remarks
 * A revision lets the sidebar hide an old snapshot while showing the same
 * session again after a newer update. A missing entry means no revision
 * has been cleared for that session.
 */
export type ClearedSubagents = Record<string, number | undefined>

/** Lists cleanup actions in menu order. Each identifier also keys its localized label. */
export const SUBAGENT_CLEANUP_MODES = ["clearCompleted", "clearWaiting", "clearInactive"] as const

/** A cleanup action supported by both the settings menu and the sidebar. */
export type SubagentCleanupMode = (typeof SUBAGENT_CLEANUP_MODES)[number]

/**
 * Returns the unarchived subagents that should appear in the current session's sidebar.
 *
 * @remarks
 * OpenCode supplies the whole session family, which can include more than the
 * current session's direct children. Root sessions and sessions missing from the
 * cache are excluded. Running subagents remain visible even if their inactive
 * snapshot was cleared; inactive subagents must be uncleared or have a newer revision.
 *
 * @param sessions - The OpenCode cache used to resolve family members and live status.
 * @param sessionID - The current session ID, used to look up its family.
 * @param cleared - The last cleared revision for each subagent session ID.
 * @returns The visible child records, with their parent IDs, display states, and revisions.
 */
export function visibleSubagents(sessions: SessionCache, sessionID: string, cleared: Readonly<ClearedSubagents>) {
  return sessions.family(sessionID).flatMap((id) => {
    const child = sessions.get(id)
    if (!child?.parentID || child.time.archived != null) return []

    // A reused session can retain an outcome from an earlier run while it is working again.
    const state: SubagentState = sessions.status(id) === "running" ? "running" : (child.outcome ?? "waiting")
    // Execution timestamps can advance independently of the general update timestamp.
    const revision = Math.max(child.time.updated, child.time.busy ?? 0, child.time.idle ?? 0)
    if (state !== "running" && revision <= (cleared[id] ?? -Infinity)) return []
    return [{ id, parentID: child.parentID, child, state, revision }]
  })
}

/**
 * Records which visible subagents should be hidden without altering their OpenCode sessions.
 *
 * @remarks
 * Using the sidebar's visibility rules prevents a repeated action from counting
 * rows that are already hidden. Running subagents are never eligible. The completed
 * action matches successful runs, the waiting action matches sessions without an
 * outcome, and the inactive action also includes failed and interrupted runs.
 *
 * @param sessions - The OpenCode cache read when the action is applied.
 * @param sessionID - The current session ID, used to scope the cleanup to its family.
 * @param mode - The cleanup action selected in the settings menu.
 * @param draft - The mutable plugin storage draft that receives the cleared revisions.
 * @returns The number of entries newly hidden by this action.
 */
export function clearSubagents(
  sessions: SessionCache,
  sessionID: string,
  mode: SubagentCleanupMode,
  draft: ClearedSubagents,
) {
  let count = 0
  for (const { id, state, revision } of visibleSubagents(sessions, sessionID, draft)) {
    if (state === "running") continue
    if (mode === "clearCompleted" && state !== "succeeded") continue
    if (mode === "clearWaiting" && state !== "waiting") continue

    draft[id] = revision
    count++
  }
  return count
}
