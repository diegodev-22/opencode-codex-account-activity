"""Verify that the OpenCode TUI loads the plugin and renders synthetic account data."""

import errno
import fcntl
import json
import os
import pty
import re
import select
import shutil
import signal
import struct
import sys
import termios
import time
from pathlib import Path
from tempfile import TemporaryDirectory


REPOSITORY = Path(__file__).resolve().parents[2]
SESSION_ID = "ses_smokeSidebar"
TIMEOUT_SECONDS = 90
TERMINAL_TAIL_BYTES = 128 * 1024
TERMINAL_SEQUENCES = re.compile(rb"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))")
EXPECTED_TEXT = ("Cuenta Codex", "Actividad diaria", "731", "Límites de Codex", "37%", "68%")


def prepare_environment(root):
    """Keep config, session state, and the synthetic Codex executable outside the user's profile."""
    config = root / "config" / "opencode"
    config.mkdir(parents=True)
    (config / "cli.json").write_text(
        json.dumps(
            {
                "plugins": [REPOSITORY.as_uri()],
                "session": {"sidebar": "auto"},
                "theme": {"name": "tokyonight", "mode": "dark"},
                "animations": False,
                "highlights": False,
            }
        ),
        encoding="utf-8",
    )
    bin_dir = root / "bin"
    bin_dir.mkdir()
    codex = bin_dir / "codex"
    shutil.copyfile(Path(__file__).with_name("fake_codex.py"), codex)
    codex.chmod(0o700)
    home = root / "home"
    home.mkdir()

    # Do not forward credentials, OpenCode overrides, or provider settings from the runner.
    return {
        "HOME": str(home),
        "PATH": os.pathsep.join((str(bin_dir), os.environ["PATH"])),
        "XDG_CONFIG_HOME": str(config.parent),
        "XDG_DATA_HOME": str(root / "data"),
        "XDG_STATE_HOME": str(root / "state"),
        "XDG_CACHE_HOME": str(root / "cache"),
        "TERM": "xterm-256color",
        "COLORTERM": "truecolor",
    }


def wait_for_sidebar(terminal):
    """Read terminal output until every expected sidebar label and value has been drawn."""
    deadline = time.monotonic() + TIMEOUT_SECONDS
    output = b""
    missing = set(EXPECTED_TEXT)
    while missing:
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not select.select([terminal], [], [], remaining)[0]:
            break
        try:
            chunk = os.read(terminal, 8192)
        except OSError as error:
            # Linux reports EIO instead of an empty read when the PTY child exits.
            if error.errno != errno.EIO:
                raise
            break
        if not chunk:
            break
        output = (output + chunk)[-TERMINAL_TAIL_BYTES:]
        visible = TERMINAL_SEQUENCES.sub(b"", output).decode("utf-8", errors="replace")
        missing = {text for text in missing if text not in visible}

    if missing:
        tail = TERMINAL_SEQUENCES.sub(b" ", output).decode("utf-8", errors="replace")[-3000:]
        # Escape control characters rather than replaying the terminal stream in CI logs.
        raise SystemExit(f"Sidebar text not observed: {sorted(missing)}\nTerminal output tail: {tail!r}")


def smoke_test(binary, root):
    env = prepare_environment(root)
    project = root / "project"
    project.mkdir()
    command = [str(binary), "--standalone", "--session", SESSION_ID]
    pid, terminal = pty.fork()
    if pid == 0:
        try:
            # The automatic sidebar needs enough columns, and the chart and quota need vertical space.
            fcntl.ioctl(sys.stdout.fileno(), termios.TIOCSWINSZ, struct.pack("HHHH", 72, 180, 0, 0))
            os.chdir(project)
            os.execve(binary, command, env)
        except OSError as error:
            os.write(2, f"Could not launch OpenCode: {error}\n".encode())
            os._exit(1)

    try:
        wait_for_sidebar(terminal)
        print("OpenCode rendered the activity chart and both synthetic quota windows.")
    finally:
        # Terminate only the process group created for this PTY so no private server is left running.
        try:
            os.killpg(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        os.close(terminal)
        os.waitpid(pid, 0)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(f"Usage: {sys.argv[0]} /path/to/opencode")
    # Keep the npm-generated bin link intact: the packaged launcher may inspect how it was invoked.
    opencode = Path(sys.argv[1]).absolute()
    with TemporaryDirectory(prefix="codex-activity-smoke-") as directory:
        smoke_test(opencode, Path(directory).resolve())
