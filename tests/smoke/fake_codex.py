#!/usr/bin/env python3
"""Serve synthetic account snapshots over the Codex app-server stdio protocol."""

import json
import sys
from datetime import UTC, datetime


def read_message(method):
    """Require the expected protocol message before advancing the handshake."""
    message = json.loads(sys.stdin.readline())
    if message["method"] != method:
        raise ValueError(f"Expected {method}, received {message['method']}")
    return message


def respond(request, result):
    print(json.dumps({"id": request["id"], "result": result}), flush=True)


def main():
    if sys.argv[1:] != ["app-server"]:
        raise SystemExit("This fixture only supports codex app-server")

    respond(read_message("initialize"), {})
    read_message("initialized")

    # Use a current UTC bucket so the latest calendar page contains activity regardless of the run date.
    today = datetime.now(UTC).date().isoformat()
    snapshots = {
        "account/usage/read": {
            "summary": {"lifetimeTokens": 731},
            "dailyUsageBuckets": [{"startDate": today, "tokens": 731}],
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
