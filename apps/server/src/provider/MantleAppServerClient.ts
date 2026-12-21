import type { MantleSettings, ProviderSessionId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Sink from "effect/Sink";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as CodexClient from "effect-codex-app-server/client";
import * as CodexErrors from "effect-codex-app-server/errors";
import { MantleTransport } from "effect-codex-app-server/mantleTransport";

import * as MantleLaunchGate from "./MantleLaunchGate.ts";
import { mantleLaunchArgs, mantleLaunchEnvironment } from "./mantleLaunchArgs.ts";

const encoder = new TextEncoder();

/**
 * Starts one Mantle child and keeps its launcher preamble outside Codex's protocol stream.
 * This deliberately has no probe entry point: callers use it only while opening a turn session.
 */
export const openMantleAppServerClient = Effect.fn("MantleAppServerClient.open")(function* (input: {
  readonly settings: MantleSettings;
  readonly providerSessionId: ProviderSessionId;
  readonly cwd: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly codexArgs: ReadonlyArray<string>;
}) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const gate = yield* MantleLaunchGate.MantleLaunchGate;
  yield* gate.begin(input.providerSessionId);
  const handle = yield* spawner.spawn(
    ChildProcess.make(
      input.settings.launcherPath,
      mantleLaunchArgs(input.settings, input.codexArgs),
      { cwd: input.cwd, env: mantleLaunchEnvironment(input.environment), extendEnv: true },
    ),
  );
  const transport = new MantleTransport();
  const stderrTail = yield* Ref.make("");
  const protocolChunks = yield* Queue.unbounded<Uint8Array>();
  const childInput = yield* Queue.unbounded<Uint8Array>();
  // Keep the pipe open across Mantle's two reads and Codex's later JSON-RPC writes. Running a
  // one-item stream directly into handle.stdin closes it after the first acknowledgement.
  yield* Stream.fromQueue(childInput).pipe(Stream.run(handle.stdin), Effect.forkScoped);

  const handleLauncherChunk = Effect.fn("MantleAppServerClient.handleLauncherChunk")(function* (
    chunk: string,
  ) {
      const protocol = transport.push(encoder.encode(chunk));
      // Once Mantle has handed stdout to Codex, its JSON-RPC must never reach gate output.
      if (protocol.byteLength > 0) return protocol;
      yield* gate.recordOutput(input.providerSessionId, chunk);
      return protocol;
  });

  yield* handle.stdout.pipe(
    Stream.decodeText(),
    Stream.runForEach((chunk) =>
      handleLauncherChunk(chunk).pipe(
        Effect.flatMap((protocol) =>
          protocol.byteLength === 0 ? Effect.void : Queue.offer(protocolChunks, protocol),
        ),
      ),
    ),
    Effect.catch((cause) => gate.fail(input.providerSessionId, String(cause))),
    Effect.forkScoped,
  );

  // stderr contains launcher diagnostics and can carry a prompt on shell implementations.
  yield* handle.stderr.pipe(
    Stream.decodeText(),
    Stream.runForEach((chunk) =>
      Ref.update(stderrTail, (tail) => `${tail}${chunk}`.slice(-8_192)).pipe(
        Effect.andThen(handleLauncherChunk(chunk)),
      ),
    ),
    Effect.catch((cause) => gate.fail(input.providerSessionId, String(cause))),
    Effect.forkScoped,
  );

  const terminationError = Effect.matchEffect(handle.exitCode, {
    onFailure: (cause) =>
      Effect.succeed(
        new CodexErrors.CodexAppServerProcessExitedError({ pid: handle.pid, cause }),
      ),
    onSuccess: (code) =>
      Ref.get(stderrTail).pipe(
        Effect.map((stderr) =>
          new CodexErrors.CodexAppServerProcessExitedError({
            code,
            pid: handle.pid,
            ...(stderr.trim() ? { stderr: stderr.trim().slice(-512) } : {}),
          }),
        ),
      ),
  });
  yield* terminationError.pipe(
    Effect.flatMap((error) =>
      gate.read(input.providerSessionId).pipe(
        Effect.flatMap((state) =>
          state?.terminal === null ? gate.fail(input.providerSessionId, error.message) : Effect.void,
        ),
      ),
    ),
    Effect.forkScoped,
  );

  const acceptNotice = Effect.fn("MantleAppServerClient.acceptNotice")(function* () {
    const answer = yield* gate.awaitAnswer(input.providerSessionId);
    yield* Queue.offer(childInput, encoder.encode(`${answer}\n`));
    if (answer === "n")
      return yield* new MantleLaunchGate.MantleLaunchGateError({
        providerSessionId: input.providerSessionId,
        operation: "declined",
      });
    if (transport.awaitingConfirmation) transport.acceptConfirmation();
  });
  // Do not construct the Codex client until the launcher is done reading its own stdin.
  // Otherwise its initialize JSON is consumed as a y/n response before Codex starts.
  if (!input.settings.skipAcknowledgements) {
    yield* acceptNotice();
    yield* acceptNotice();
  }

  const stdio = Stdio.make({
    args: Effect.succeed([]),
    stdin: Stream.fromQueue(protocolChunks),
    stdout: () =>
      Sink.forEach((chunk: string | Uint8Array) =>
        Queue.offer(childInput, typeof chunk === "string" ? encoder.encode(chunk) : chunk),
      ),
    stderr: () => Sink.drain,
  });
  const context = yield* Layer.build(CodexClient.layerStdio(stdio, {}, terminationError));
  return yield* Effect.service(CodexClient.CodexAppServerClient).pipe(Effect.provide(context));
});
