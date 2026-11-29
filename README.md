# Codex Account Activity for OpenCode

[![OpenCode V2](https://img.shields.io/badge/OpenCode-V2-5E4AE3?logo=opencode&logoColor=white)](https://opencode.ai/docs/build/plugins)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9.3-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![SolidJS](https://img.shields.io/badge/SolidJS-1.9.17-2C4F7C?logo=solid&logoColor=white)](https://www.solidjs.com/)
[![OpenTUI](https://img.shields.io/badge/OpenTUI-0.8.4-20232A)](https://github.com/anomalyco/opentui)
[![Bun](https://img.shields.io/badge/Bun-1.4.4-f9f1e1?logo=bun&logoColor=000)](https://bun.sh/)

An unofficial **OpenCode V2 terminal plugin**. The session sidebar shows Codex account statistics, a daily token
heatmap, the five-hour and weekly usage windows when available, and the current session's subagents with their model
and reasoning effort. The interface defaults to Spanish and can be switched to English. It does not extend the
Desktop GUI.

## Platform compatibility

- **Windows:** Interactive use has been verified with OpenCode **2.3.2** and Codex CLI **0.162.1**.
  With OpenCode **2.4.3**, a synthetic TUI smoke test verified sidebar rendering, manual refresh, and the weekly quota alert.
- **Linux and macOS:** CI runs the checks and an OpenCode terminal smoke test with synthetic Codex responses.
  It does not test a real Codex installation, sign-in, live account requests, or the complete interactive workflow.
  Compatibility on these platforms has **not yet been fully verified**.

See the [live compatibility checklist](docs/live-compatibility.md) for the manual checks needed before considering
Linux or macOS verified.

## Requirements

- Install Codex and sign in with a ChatGPT account that exposes account activity and rate limits. API-key-only
  authentication does not expose the same activity data.
- On Linux and macOS, make sure `codex` is an executable on the `PATH` inherited by OpenCode. Shell aliases
  and functions are not available to the plugin.

## Agent-assisted installation

When asked to install this repository, an agent should:

1. Check whether the Codex CLI is available and signed in:

   ```sh
   codex --version
   codex login status
   codex app-server --help
   ```

   On Linux and macOS, also confirm that `codex` resolves to an executable on `PATH` with `command -v codex`.
   In PowerShell, use `Get-Command codex -ErrorAction SilentlyContinue`. If Codex is missing, stop and direct the user
   to the [official installation guide](https://developers.openai.com/codex/cli); do not install software or start
   sign-in without the user's permission. If the user is not signed in, ask them to run `codex login` themselves
   with a ChatGPT account that provides activity and rate-limit data.

2. Install the repository as one directory under the OpenCode global `plugins/` directory, following
   [Local installation](#local-installation). Keep `package.json`, `tui.tsx`, and `src/` together; do not flatten
   their contents into `plugins/`.
3. Add `./plugins/codex-account-activity` to the existing `plugins` array in the global `cli.json`. Preserve all
   other configuration and plugin entries.
4. Ask the user to run `/reload` or restart OpenCode, then verify that the sidebar and `/codex-activity` command load.

This plugin extends the OpenCode terminal UI, not the Desktop GUI. It does not install or authenticate the Codex CLI.
Although it attempts to launch Codex when loading account data, it does not check prerequisites in advance or
distinguish a missing CLI from other account-read failures in the UI.

## Local installation

Clone this repository or copy its complete plugin directory to `~/.config/opencode/plugins/codex-account-activity`.
If you use `XDG_CONFIG_HOME`, put it under `$XDG_CONFIG_HOME/opencode/plugins/` instead. Add the relative entry to
the existing `plugins` array in `~/.config/opencode/cli.json` (or `$XDG_CONFIG_HOME/opencode/cli.json`); keep any
other settings or plugin entries.

```json
{
  "plugins": ["./plugins/codex-account-activity"]
}
```

Run `/reload`. Open a session and show the sidebar if it is hidden. Use `/codex-activity` to refresh account data;
use the arrows to move between years and hover over a day for its token count. Click a subagent to open its session.

## Plugin settings

Run `/codex-activity-settings` or find **Ajustes de actividad de Codex** (**Codex activity settings**) in the
OpenCode command palette. Inside a section, use `↑` and `↓` to select a row, and `←` and `→` to change its value
in place. Click `<` or `>` for the previous or next value; clicking the label or pressing `Enter` selects the next
value. **Back to sections** returns to the section list, and `Esc` closes settings. Preferences apply immediately
and OpenCode saves them across restarts.

- **General:** Choose Spanish, English, or **System** for language; System follows the Windows/OpenCode locale and
  uses Spanish when it begins with `es`, otherwise English. Choose from 19 color palettes or **System** to use the
  active OpenCode theme's accent in both the sidebar and settings menu. Backgrounds and other neutral colors follow
  OpenCode's theme.
- **Codex account, Daily activity, Codex limits, and Subagents:** Show or hide each section and control
  individual items, such as lifetime tokens, day details, the weekly limit, or the subagent model.
- **Subagents → Clear list:** In an open session, clear completed subagents, waiting subagents, or all inactive
  subagents (including failed or interrupted runs) from that session's sidebar. Running subagents stay visible.
  Clearing the list preserves the underlying OpenCode sessions, persists across restarts, and lets a subagent
  reappear when it runs again.
- **Codex limits → 5-hour and weekly usage alerts:** Enable either in-app warning independently and set a separate
  whole-number threshold from 1% to 100% for each (80% by default). The plugin checks fresh quota data and warns once
  per reported window in the running TUI.
- **Codex limits → Usage limit resets:** See the count reported by Codex and select an eligible credit to use
  after confirming. The protocol does not reliably distinguish 5-hour and full resets; Codex decides which
  windows are eligible. An unavailable response is not a zero balance. If a redemption result is uncertain,
  verify it in Codex, especially before starting a new OpenCode process. A retry offered in the same process
  reuses the original request identifier.

## Data and compatibility

- The plugin asks the locally installed Codex app-server for `account/usage/read` and `account/rateLimits/read`
  over stdio. It only calls `account/rateLimitResetCredit/consume` after confirmation. It does not read credential
  files, request OAuth tokens, or start model turns. Codex handles authentication and network requests. Account
  snapshots and redemption attempts stay in memory; only preferences are persisted.
- The subagent panel reads the connected OpenCode server's session data through the documented TUI plugin context.
  To keep cleared rows hidden, the plugin saves their session IDs and timestamps. Copying the plugin does not
  migrate the server's sessions.
- Some metrics can be missing. Missing values are not treated as measured zeros. One failed account request does
  not prevent the other section from updating, and a failed refresh leaves the last successful snapshot in place.
- The scrollbar uses an optional OpenTUI compatibility adapter because the public slot API does not style host
  scrollbars. If the adapter cannot recognize the host scrollbar, the native style and scrolling are left alone.

## Development

From this directory, using [Bun](https://bun.sh/):

```sh
bun install --frozen-lockfile
bun run typecheck
bun run format:check
bun test
npm pack --dry-run
```

GitHub Actions runs these checks on Windows, Ubuntu, and macOS without a signed-in Codex account.
On Ubuntu and macOS, CI also launches OpenCode **2.4.3** in an isolated terminal and checks that the sidebar renders
the calendar and both quota windows using synthetic Codex app-server responses. This smoke test does not exercise
live account requests or establish full interactive compatibility.

To reproduce the smoke test on Linux or macOS with Python 3.11+ and OpenCode **2.4.3** already installed:

```sh
python3 tests/smoke/opencode_sidebar.py "$(command -v opencode)"
```

`tui.tsx` registers the plugin and schedules refreshes. `src/sidebar/` builds the sidebar; its scrollbar adapter
is the only module that accesses host renderer internals. `src/settings/` contains the native menus, preferences,
and translations. `src/codex-account.ts` handles Codex requests and response validation; `src/activity-calendar.ts`
and `src/quota-alert.ts` contain the corresponding calendar and alert logic.

Before updating compatibility claims, rerun the unit tests and follow the
[live compatibility checklist](docs/live-compatibility.md) in a desktop terminal. See the
[OpenCode plugin guide](https://opencode.ai/docs/build/plugins),
[TUI plugin guide](https://opencode.ai/docs/build/plugins/cli), and
[Codex app-server documentation](https://developers.openai.com/codex/app-server).

See [Contributing](CONTRIBUTING.md) for the branch and commit conventions.

## Release status

This repository's source is available under the [MIT License](LICENSE.md). The npm package remains private and
unpublished. A public package release still requires confirmation that the npm package name is available and
compatibility testing on the intended platforms.
