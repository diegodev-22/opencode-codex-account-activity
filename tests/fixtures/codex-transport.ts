import assert from "node:assert/strict"
import { createInterface } from "node:readline"

// The parent selects one scenario per child process, mirroring the production transport's request scope.
const scenario = process.argv[2]
const input = createInterface({ input: process.stdin })

/** Writes a complete JSONL frame using CRLF to exercise the transport's line handling. */
function reply(message: unknown) {
  process.stdout.write(`${JSON.stringify(message)}\r\n`)
}

/**
 * Asserts the wire sequence and serves the selected synthetic response or failure.
 *
 * @remarks
 * Protocol frames go to stdout. The stalled-read scenario acknowledges receipt
 * on stderr so the parent can cancel at a known point without completing the request.
 */
async function serve() {
  let received = 0
  for await (const line of input) {
    const request = JSON.parse(line)
    if (received++ === 0) {
      assert.equal(request.method, "initialize")
      assert.equal(request.id, 0)
      assert.equal(request.params.clientInfo.name, "opencode_codex_account_activity")
      assert.ok(request.params.clientInfo.version)

      if (scenario === "exit") process.exit(17)
      if (scenario === "stall-initialize") return
      if (scenario === "initialize-error") {
        reply({ id: 0, error: { code: -32603, message: "Synthetic initialization failure" } })
        return
      }

      if (scenario === "usage") {
        // A matching read ID is not valid until the initialization handshake has completed.
        reply({ id: 1, result: { summary: { lifetimeTokens: 999 } } })
      }
      reply({ id: 0, result: {} })
      continue
    }
    if (received === 2) {
      assert.deepEqual(request, { method: "initialized", params: {} })
      continue
    }

    if (scenario === "redeem") {
      assert.deepEqual(request, {
        id: 1,
        method: "account/rateLimitResetCredit/consume",
        params: { idempotencyKey: "synthetic-attempt", creditId: "synthetic-credit" },
      })
      reply({ id: 1, result: { outcome: "alreadyRedeemed" } })
      return
    }
    assert.deepEqual(request, {
      id: 1,
      method: scenario === "quota" ? "account/rateLimits/read" : "account/usage/read",
    })
    switch (scenario) {
      case "usage":
        // Neither an invalid JSON line nor an unrelated response may settle the active request.
        process.stdout.write("synthetic non-protocol output\r\n")
        reply({ id: 91, result: { summary: { lifetimeTokens: 999 } } })
        reply({ id: 1, result: { summary: { lifetimeTokens: 731 } } })
        return
      case "quota":
        reply({ id: 1, result: { rateLimits: { primary: { usedPercent: 37, windowDurationMins: 300 } } } })
        return
      case "request-error":
        reply({ id: 1, error: { code: -32603, message: "Synthetic account failure" } })
        return
      case "missing-result":
        reply({ id: 1 })
        return
      case "invalid-usage":
        reply({ id: 1, result: { summary: {} } })
        return
      case "stall-read":
        // Signal receipt without completing the read so tests can observe an active request.
        process.stderr.write("account request received\n")
        return
      default:
        throw new Error(`Unsupported transport fixture scenario: ${scenario}`)
    }
  }
}

// Keep the fixture alive after stdin closes so a close event proves the client terminated it.
const keepAlive = setInterval(() => {}, 60_000)
try {
  await serve()
} catch (error) {
  clearInterval(keepAlive)
  input.close()
  process.stdin.destroy()
  throw error
}
