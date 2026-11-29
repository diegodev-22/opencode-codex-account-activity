import type { usePlugin } from "@opencode/plugin/tui"

type SessionCache = Pick<ReturnType<typeof usePlugin>["data"]["session"], "family" | "get" | "status">
export type SubagentState = "running" | "succeeded" | "failed" | "interrupted" | "waiting"
export type ClearedSubagents = Record<string, number | undefined>

export const SUBAGENT_CLEANUP_MODES = ["clearCompleted", "clearWaiting", "clearInactive"] as const
export type SubagentCleanupMode = (typeof SUBAGENT_CLEANUP_MODES)[number]

/** Lists the unarchived children shown by the panel for the current session family. */
export function visibleSubagents(sessions: SessionCache, sessionID: string, cleared: Readonly<ClearedSubagents>) {
  return sessions.family(sessionID).flatMap((id) => {
    const child = sessions.get(id)
    if (!child?.parentID || child.time.archived != null) return []

    // The live status overrides both a prior outcome and any previously cleared snapshot.
    const state: SubagentState = sessions.status(id) === "running" ? "running" : (child.outcome ?? "waiting")
    const revision = Math.max(child.time.updated, child.time.busy ?? 0, child.time.idle ?? 0)
    if (state !== "running" && revision <= (cleared[id] ?? -Infinity)) return []
    return [{ id, parentID: child.parentID, child, state, revision }]
  })
}

/** Clears only the visible snapshots that match the selected action. */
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

    // A later update to the session makes it eligible to appear in the sidebar again.
    draft[id] = revision
    count++
  }
  return count
}
