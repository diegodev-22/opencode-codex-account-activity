# Codex Account Activity for OpenCode

[![OpenCode V2](https://img.shields.io/badge/OpenCode-V2-5E4AE3?logo=opencode&logoColor=white)](https://opencode.ai/docs/build/plugins)
[![Codex CLI](https://img.shields.io/badge/Codex-CLI-412991?logo=openai&logoColor=white)](https://developers.openai.com/codex/cli)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9.3-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![SolidJS](https://img.shields.io/badge/SolidJS-1.9.17-2C4F7C?logo=solid&logoColor=white)](https://www.solidjs.com/)
[![OpenTUI](https://img.shields.io/badge/OpenTUI-0.8.4-20232A)](https://github.com/anomalyco/opentui)
[![Bun](https://img.shields.io/badge/Bun-1.4.4-f9f1e1?logo=bun&logoColor=000)](https://bun.sh/)

An unofficial plugin for the **OpenCode terminal UI**. It adds Codex account usage, a daily activity calendar, rate
limits, and current-session subagents to the sidebar. Settings let you choose the language, visible sections, and
usage alerts.

## Requirements

- OpenCode V2 in a terminal. This plugin does not extend the OpenCode Desktop app.
- The **Codex CLI** installed and available to OpenCode. The plugin uses `codex app-server` to connect OpenCode to
  your Codex account and read activity and rate limits.
- Sign in to Codex CLI with a ChatGPT account that provides account activity and rate-limit data. API-key-only
  authentication may not provide this data. Install Codex and sign in using the
  [official Codex CLI guide](https://developers.openai.com/codex/cli).

## Install

Clone or copy the complete repository to:

```text
~/.config/opencode/plugins/codex-account-activity
```

If you use `XDG_CONFIG_HOME`, use `$XDG_CONFIG_HOME/opencode/plugins/` instead. Add the plugin path to the `plugins`
array in `~/.config/opencode/cli.json`, preserving your existing settings:

```json
{
  "plugins": ["./plugins/codex-account-activity"]
}
```

Run `/reload` or restart OpenCode.

## Use

- Run `/codex-activity` to refresh account activity and limits.
- Run `/codex-activity-settings` or select **Codex activity settings** from the command palette to configure the
  sidebar and alerts.
- Use the sidebar calendar arrows to change years, hover over a day for its token count, and select a subagent to
  open its session.
- Under **Codex limits → Usage limit resets**, review available credits. Codex decides which limits a credit can
  reset; the plugin asks for confirmation before redeeming one.

## Account data

Codex CLI handles account authentication and network requests. The plugin does not read credential files or start
model turns. Account snapshots and reset attempts remain in memory; plugin preferences are saved by OpenCode.

## Development

Install [Bun](https://bun.sh/), then run:

```sh
bun install --frozen-lockfile
bun run typecheck
bun run format:check
bun test
npm pack --dry-run
```

See [Contributing](CONTRIBUTING.md) for repository workflow and pull request checks.
