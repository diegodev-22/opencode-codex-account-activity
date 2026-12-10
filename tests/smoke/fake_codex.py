#!/usr/bin/env python3
"""Emulate one Codex app-server account read over standard I/O.

The smoke test installs this fixture as ``codex`` on its temporary PATH.
Invoke it as ``codex app-server``. It serves synthetic data only and
does not access the network or read credentials.
"""

import json
import sys
from datetime import UTC, datetime, timedelta


def read_message(method):
    """Read a JSON line and require the specified handshake method."""
    message = json.loads(sys.stdin.readline())
    if message["method"] != method:
        raise ValueError(f"Expected {method}, received {message['method']}")
    return message


def respond(request, result):
    """Reply on stdout and flush so the client can proceed before process exit."""
    print(json.dumps({"id": request["id"], "result": result}), flush=True)


def main():
    """Complete the handshake, then answer one usage or rate-limit read.

    Each fixture invocation serves a single operation, just as the plugin
    uses a separate app-server process for each account request.
    """
    if sys.argv[1:] != ["app-server"]:
        raise SystemExit("This fixture only supports codex app-server")

    respond(read_message("initialize"), {})
    read_message("initialized")

    # Use the current UTC date so the initial calendar page contains
    # activity regardless of when the test runs.
    today = datetime.now(UTC).date()
    snapshots = {
        "account/usage/read": {
            "summary": {"lifetimeTokens": 731},
            # A full year makes the narrow smoke layout exercise vertical scrolling.
            "dailyUsageBuckets": [
                {"startDate": (today - timedelta(days=offset)).isoformat(), "tokens": offset + 1}
                for offset in range(365)
            ],
        },
        "account/rateLimits/read": {
            "rateLimits": {
                "limitId": "codex",
                "primary": {"usedPercent": 37, "windowDurationMins": 300},
                "secondary": {"usedPercent": 68, "windowDurationMins": 10080},
            }
        },
    }
    request = json.loads(sys.stdin.readline())
    respond(request, snapshots[request["method"]])


if __name__ == "__main__":
    main()
