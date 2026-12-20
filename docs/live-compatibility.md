# Live compatibility checklist

Run this check separately in a desktop terminal on Linux and on macOS. CI pins OpenCode 2.6.5 and uses a fake
Codex executable to verify synthetic sidebar rendering. That smoke test does not establish compatibility with a
signed-in account or verify mouse and layout behavior.

## Check the environment

The current CI compatibility target is OpenCode **2.6.5**, the latest stable release when this baseline was updated.
The existing Windows interactive baseline is OpenCode **2.3.2** with Codex CLI **0.162.1**. Record the exact versions
you run; a result applies only to the tested combination.

```sh
uname -sm
git rev-parse --short HEAD
command -v codex
codex --version
codex login status
codex app-server --help
opencode --version
```

Use an actual `codex` executable on `PATH`, not a shell alias or function. The TUI launches `codex app-server`
directly on Linux and macOS. On Windows, it prefers the npm JavaScript entry point under `%APPDATA%` when present;
otherwise, it uses `cmd.exe` to resolve Codex. The current smoke test covers only the Linux and macOS launch path
with a fixture on `PATH`.

If needed, run `codex login` in the same environment and complete the browser sign-in yourself. Use a ChatGPT account
that exposes activity and limits, not API-key-only authentication. Do not copy credentials into the test profile or CI.

## Load the packed plugin

From the checkout, run this in a POSIX shell (`sh`, `bash`, or `zsh`) with npm available. Use a shell without custom
OpenCode environment overrides. The commands pack locally without publishing, give OpenCode a temporary profile,
and keep `HOME`, `CODEX_HOME`, and `PATH` unchanged so Codex can use its existing sign-in.

```sh
(
  set -eu
  profile=$(mktemp -d)
  config="$profile/config/opencode"
  plugin="$config/plugins/codex-account-activity"
  mkdir -p "$plugin" "$profile/project"
  archive=$(npm pack --pack-destination "$profile" --silent)
  tar -xzf "$profile/$archive" --strip-components 1 -C "$plugin"
  cat >"$config/cli.json" <<'JSON'
{
  "plugins": ["./plugins/codex-account-activity"],
  "session": { "sidebar": "auto" },
  "highlights": false
}
JSON
  printf 'Temporary OpenCode profile: %s\n' "$profile"
  cd "$profile/project"
  XDG_CONFIG_HOME="$profile/config" XDG_DATA_HOME="$profile/data" \
    XDG_STATE_HOME="$profile/state" XDG_CACHE_HOME="$profile/cache" \
    opencode --standalone --session ses_000000000000ActivityCheck1
)
```

OpenCode creates the session if it does not exist. No prompt or OpenCode model-provider sign-in is required.
You can remove the printed temporary directory after quitting OpenCode.

## Verify the sidebar

1. Start with a wide terminal. If the sidebar is hidden, toggle it with `Ctrl+X`, then `B`. Confirm that
   **Cuenta Codex** and **Límites de Codex** appear and move past the loading state.
2. Check that the account summary loads. If the account has daily history, use the calendar arrows to change
   years and hover over a populated day to see its date and token count. With no daily history, expect
   **Sin actividad diaria registrada** instead of a populated chart.
3. Check the **5 horas** and **Semanal** rows. For each window Codex supplies, verify the used percentage and,
   if supplied, the reset countdown. An absent window should show **No disponible**, not `0%`.
4. Run `/codex-activity`. Verify that the activity and limits refresh and that a success notification appears.
   The account values need not change between reads. If you see a warning, record which section failed.
5. Resize to a shorter terminal and scroll over the sidebar. Confirm that the chart and quotas remain reachable
   and that the native scrollbar still moves the entire sidebar. Restore the original size and repeat the refresh.
6. Open `/codex-activity-settings`. Use `↑` and `↓` to reach **Tokens de por vida**, then toggle it with `←` or
   `→` and verify that only that sidebar row disappears. Click the `<` and `>` controls to change the accent,
   language, or alert threshold without opening another dialog. Press `Esc` to close settings and verify that
   the changes persist after `/reload`.
7. Open **Usage limit resets** and verify that the menu distinguishes a reported zero from unavailable data.
   If a credit is shown, open its confirmation and cancel. Do not redeem a real credit just to test the interface.

## Record the result

For each run, record the plugin commit, OS and version, CPU architecture, terminal, OpenCode and Codex versions,
Codex installation method, and the outcome of each check. Mark account-dependent checks **not exercised** if the
account did not supply the necessary data. If the sidebar loads but real account requests fail, report those
results separately. Include only sanitized error text, not credentials, account values, screenshots containing
personal data, or raw app-server replies.

Update the README with a verified OS and version combination only after a successful live run. Leave untested
combinations unverified, even when the synthetic smoke test passes.
