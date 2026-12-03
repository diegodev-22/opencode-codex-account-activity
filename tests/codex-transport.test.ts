import { describe, expect, test } from "bun:test"
import { spawn, type ChildProcessByStdio } from "node:child_process"
import { createInterface } from "node:readline"
import type { Readable, Writable } from "node:stream"
import { fileURLToPath } from "node:url"
import { decodeQuota, decodeResetOutcome, decodeUsage, readCodexAccount } from "../src/codex-account"

const fixture = fileURLToPath(new URL("./fixtures/codex-transport.ts", import.meta.url))
type FixtureChild = ChildProcessByStdio<Writable, Readable, Readable>

/**
 * Runs an assertion against a real child process that implements the synthetic protocol.
 *
 * @remarks
 * The callback can assert that the transport terminated its own child. The
 * fallback disposal runs afterward so a failed assertion cannot leave a process behind.
 */
async function withServer(scenario: string, verify: (server: ReturnType<typeof createServer>) => Promise<void>) {
  const server = createServer(scenario)
  try {
    await verify(server)
  } finally {
    await server.dispose()
  }
}

/** Captures process closure and the fixture's out-of-band acknowledgment of an account request. */
function createServer(scenario: string) {
  let child: FixtureChild | undefined
  let closed: Promise<number | null> | undefined
  let markReadStarted!: () => void
  const readStarted = new Promise<void>((resolve) => (markReadStarted = resolve))

  function start() {
    const processHandle = spawn(process.execPath, [fixture, scenario], { stdio: ["pipe", "pipe", "pipe"] })
    child = processHandle
    closed = new Promise((resolve) => processHandle.once("close", resolve))
    // Synchronize with the fixture without putting its acknowledgment on the protocol stream.
    const diagnostics = createInterface({ input: processHandle.stderr })
    diagnostics.on("line", (line) => {
      if (line === "account request received") markReadStarted()
    })
    return processHandle
  }

  return {
    start,
    readStarted,
    async expectTerminated() {
      // The fixture intentionally outlives stdin, so a successful kill and process closure are both required.
      expect(child?.stdin.writableEnded).toBe(true)
      expect(child?.killed).toBe(true)
      await closed
    },
    waitForClose: () => closed,
    async dispose() {
      if (child && child.exitCode === null && child.signalCode === null && !child.killed) child.kill()
      await closed
    },
  }
}

describe("Codex account transport", () => {
  test("completes the usage handshake and ignores unrelated output", async () => {
    await withServer("usage", async (server) => {
      const result = await readCodexAccount("account/usage/read", decodeUsage, new AbortController().signal, server)
      expect(result.summary.lifetimeTokens).toBe(731)
      await server.expectTerminated()
    })
  })

  test("reads and decodes a quota window without querying usage", async () => {
    await withServer("quota", async (server) => {
      await expect(
        readCodexAccount("account/rateLimits/read", decodeQuota, new AbortController().signal, server),
      ).resolves.toEqual({ fiveHours: { used: 37, resetAt: null }, weekly: null })
      await server.expectTerminated()
    })
  })

  test("sends the selected credit and idempotency key in the reset request", async () => {
    await withServer("redeem", async (server) => {
      const outcome = await readCodexAccount(
        "account/rateLimitResetCredit/consume",
        decodeResetOutcome,
        new AbortController().signal,
        { ...server, params: { idempotencyKey: "synthetic-attempt", creditId: "synthetic-credit" } },
      )
      expect(outcome).toBe("alreadyRedeemed")
      await server.expectTerminated()
    })
  })

  test.each([
    ["initialize-error", "Codex app-server initialization failed"],
    ["request-error", "Codex app-server request failed: account/usage/read"],
    ["missing-result", "Codex app-server request failed: account/usage/read"],
    ["invalid-usage", "Codex returned an unsupported usage response"],
  ])("rejects and terminates the process for %s", async (scenario, error) => {
    await withServer(scenario, async (server) => {
      await expect(
        readCodexAccount("account/usage/read", decodeUsage, new AbortController().signal, server),
      ).rejects.toThrow(error)
      await server.expectTerminated()
    })
  })

  test("rejects if the app-server exits before responding", async () => {
    await withServer("exit", async (server) => {
      await expect(
        readCodexAccount("account/usage/read", decodeUsage, new AbortController().signal, server),
      ).rejects.toThrow("Codex app-server exited (17)")
      expect(await server.waitForClose()).toBe(17)
    })
  })

  test("propagates a child-process startup failure", async () => {
    const missing = fileURLToPath(new URL("./fixtures/nonexistent-codex", import.meta.url))
    await expect(
      readCodexAccount("account/usage/read", decodeUsage, new AbortController().signal, {
        start: () => spawn(missing, [], { stdio: ["pipe", "pipe", "ignore"] }),
      }),
    ).rejects.toMatchObject({ code: "ENOENT" })
  })

  test("does not launch a process for a pre-aborted request", () => {
    const signal = AbortSignal.abort(new Error("Plugin reloaded"))
    const start = () => {
      throw new Error("The launcher must not be called")
    }
    expect(() => readCodexAccount("account/usage/read", decodeUsage, signal, { start })).toThrow("Plugin reloaded")
  })

  test("terminates the app-server when an active account read is cancelled", async () => {
    await withServer("stall-read", async (server) => {
      const controller = new AbortController()
      const request = readCodexAccount("account/usage/read", decodeUsage, controller.signal, server)
      // Surface a failure during initialization rather than waiting for an acknowledgment that cannot arrive.
      await Promise.race([server.readStarted, request])
      controller.abort()
      await expect(request).rejects.toThrow("Codex request cancelled")
      await server.expectTerminated()
    })
  })

  test("applies the request deadline during initialization", async () => {
    await withServer("stall-initialize", async (server) => {
      // A short deadline exercises the production timer without waiting for its full default duration.
      await expect(
        readCodexAccount("account/usage/read", decodeUsage, new AbortController().signal, {
          start: server.start,
          timeoutMs: 300,
        }),
      ).rejects.toThrow("Codex app-server timed out")
      await server.expectTerminated()
    })
  })

  test("keeps the request deadline active after the handshake", async () => {
    await withServer("stall-read", async (server) => {
      const request = readCodexAccount("account/usage/read", decodeUsage, new AbortController().signal, {
        start: server.start,
        timeoutMs: 1_500,
      })
      // Require the fixture's acknowledgment to distinguish a stalled account read from stalled initialization.
      await Promise.race([server.readStarted, request])
      await expect(request).rejects.toThrow("Codex app-server timed out")
      await server.expectTerminated()
    })
  })
})
