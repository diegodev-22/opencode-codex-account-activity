"""Verify that the OpenCode sidebar renders synthetic Codex account data.

Run ``python3 tests/smoke/opencode_sidebar.py /path/to/opencode`` on
Linux or macOS. The test creates a temporary profile and an empty
session on a private server. It does not submit a model prompt or
check a live Codex account.
"""

import base64
import errno
import fcntl
import json
import os
import pty
import re
import secrets
import select
import shutil
import signal
import struct
import subprocess
import sys
import termios
import time
from http.client import HTTPConnection
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit


REPOSITORY = Path(__file__).resolve().parents[2]
TIMEOUT_SECONDS = 90
# Keep recent redraws for diagnostics without storing the full stream.
TERMINAL_TAIL_BYTES = 128 * 1024
SERVER_ADDRESS = re.compile(rb"server listening on (http://127\.0\.0\.1:\d+)\r?\n")
TERMINAL_SEQUENCES = re.compile(rb"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))")
# Match labels and fixture values to distinguish populated panels
# from loading or error states.
EXPECTED_TEXT = ("Cuenta Codex", "Actividad diaria", "731", "Límites de Codex", "37%", "68%")


def prepare_environment(root):
    """Build an isolated environment for the server and terminal client.

    Put the Codex fixture first on PATH so the plugin exercises normal
    executable lookup without using a separately installed Codex CLI.
    """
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

    # Build the environment from an allowlist rather than inheriting
    # credentials, profile overrides, or provider settings.
    return {
        "HOME": str(home),
        "PATH": os.pathsep.join((str(bin_dir), os.environ["PATH"])),
        "XDG_CONFIG_HOME": str(config.parent),
        "XDG_DATA_HOME": str(root / "data"),
        "XDG_STATE_HOME": str(root / "state"),
        "XDG_CACHE_HOME": str(root / "cache"),
        "OPENCODE_PASSWORD": secrets.token_urlsafe(24),
        "TERM": "xterm-256color",
        "COLORTERM": "truecolor",
    }


def wait_for_server(pipe):
    """Return the private server's loopback URL from its startup output.

    Report only the missing address on failure because startup output
    can include the server password.
    """
    deadline = time.monotonic() + 30
    output = b""
    while (remaining := deadline - time.monotonic()) > 0:
        if not select.select([pipe], [], [], remaining)[0]:
            break
        chunk = os.read(pipe.fileno(), 4096)
        if not chunk:
            break
        output = (output + chunk)[-TERMINAL_TAIL_BYTES:]
        if match := SERVER_ADDRESS.search(output):
            return match[1].decode("ascii")
    raise SystemExit("OpenCode did not report a private server address")


def create_session(address, project, password, title, parent_id=None, agent=None):
    """Create an empty session in the disposable project and return its ID.

    Authenticate to the private loopback server with the temporary password.
    Creating a session directly keeps the UI test independent of providers.
    """
    auth = base64.b64encode(f"opencode:{password}".encode()).decode("ascii")
    server = urlsplit(address)
    # Bypass runner proxy settings when connecting to loopback.
    connection = HTTPConnection(server.hostname, server.port, timeout=20)
    try:
        connection.request(
            "POST",
            "/api/session",
            body=json.dumps(
                {
                    "title": title,
                    "location": {"directory": str(project)},
                    **({"parentID": parent_id} if parent_id else {}),
                    **({"agent": agent} if agent else {}),
                }
            ),
            headers={"Authorization": f"Basic {auth}", "Content-Type": "application/json"},
        )
        response = connection.getresponse()
        if not 200 <= response.status < 300:
            raise SystemExit(f"Could not create the smoke-test session (HTTP {response.status})")
        return json.load(response)["data"]["id"]
    finally:
        connection.close()


def wait_for_sidebar(terminal, expected_text=EXPECTED_TEXT, timeout=TIMEOUT_SECONDS):
    """Wait for every sidebar marker or report the missing ones.

    Read from a pseudoterminal (PTY). Markers may arrive in separate
    redraws, so scan the recent output and retain prior matches.
    """
    deadline = time.monotonic() + timeout
    output = b""
    missing = set(expected_text)
    while missing:
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not select.select([terminal], [], [], remaining)[0]:
            break
        try:
            chunk = os.read(terminal, 8192)
        except OSError as error:
            # On Linux, a closed PTY peer can report EIO instead of EOF.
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
        # Quote the diagnostic tail so CI logs do not interpret terminal
        # control characters.
        raise SystemExit(f"Sidebar text not observed: {sorted(missing)}\nTerminal output tail: {tail!r}")


def run_tui(
    binary,
    project,
    env,
    address,
    session_id,
    width=180,
    height=72,
    verify_windowed_scroll=False,
):
    """Verify sidebar rendering in a terminal attached to the test server.

    A pseudoterminal supplies the dimensions OpenCode needs to show the
    sidebar. Reap the child when the check succeeds or fails.
    """
    command = [str(binary), "--server", address, "--session", session_id]
    pid, terminal = pty.fork()
    if pid == 0:
        try:
            # Keep the sidebar visible for both runs; the regression uses a short terminal.
            fcntl.ioctl(sys.stdout.fileno(), termios.TIOCSWINSZ, struct.pack("HHHH", height, width, 0, 0))
            os.chdir(project)
            os.execve(binary, command, env)
        except OSError as error:
            os.write(2, f"Could not launch OpenCode: {error}\n".encode())
            os._exit(1)

    try:
        if verify_windowed_scroll:
            wait_for_sidebar(terminal, ("Cuenta Codex", "731", "Actividad diaria"))
            # SGR mouse-wheel events scroll the right-hand session sidebar to its final section.
            wheel_down = f"\x1b[<65;{width - 2};{height // 2}M".encode()
            for attempt in range(4):
                for _ in range(24):
                    os.write(terminal, wheel_down)
                    time.sleep(0.01)
                try:
                    wait_for_sidebar(terminal, ("synthetic-subagent-08",), timeout=2)
                    break
                except SystemExit:
                    if attempt == 3:
                        raise
            print("OpenCode scrolled a compact sidebar through Codex limits to the final subagent.")
        else:
            wait_for_sidebar(terminal)
            print("OpenCode rendered the activity chart and both synthetic quota windows.")
    finally:
        # Limit cleanup to the process group created for this PTY.
        try:
            os.killpg(pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        os.close(terminal)
        os.waitpid(pid, 0)


def smoke_test(binary, root):
    """Run the sidebar check against a dedicated OpenCode server.

    Bind the server to an ephemeral loopback port to avoid the user's
    background service. Stop it even if session creation or rendering
    fails.
    """
    env = prepare_environment(root)
    project = root / "project"
    project.mkdir()
    with subprocess.Popen(
        [binary, "serve", "--hostname", "127.0.0.1", "--port", "0"],
        cwd=project,
        env=env,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    ) as server:
        try:
            address = wait_for_server(server.stdout)
            password = env["OPENCODE_PASSWORD"]
            session_id = create_session(address, project, password, "Sidebar smoke test")
            for index in range(1, 9):
                create_session(
                    address,
                    project,
                    password,
                    f"Synthetic subagent {index:02d}",
                    parent_id=session_id,
                    agent=f"synthetic-subagent-{index:02d}",
                )
            run_tui(binary, project, env, address, session_id)
            run_tui(binary, project, env, address, session_id, width=180, height=34, verify_windowed_scroll=True)
        finally:
            server.terminate()
            try:
                server.wait(timeout=5)
            except subprocess.TimeoutExpired:
                server.kill()


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(f"Usage: {sys.argv[0]} /path/to/opencode")
    # Preserve the npm-generated link because the launcher may inspect
    # the path used to invoke it.
    opencode = Path(sys.argv[1]).absolute()
    with TemporaryDirectory(prefix="codex-activity-smoke-") as directory:
        smoke_test(opencode, Path(directory).resolve())
