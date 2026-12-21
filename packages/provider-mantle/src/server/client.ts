import type { ProviderSessionId } from "@t3tools/contracts";
import * as ProviderStartupInteractions from "@t3tools/provider-core/server/ProviderStartupInteractions";
import * as PtyAdapter from "@t3tools/shared/PtyAdapter";
import type { MantleSettings } from "../settings.ts";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Exit from "effect/Exit";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Sink from "effect/Sink";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import * as CodexClient from "effect-codex-app-server/client";
import * as CodexErrors from "effect-codex-app-server/errors";
import {
  mantleLaunchArgs,
  mantleLaunchEnvironment,
  mantleSkipsAcknowledgements,
} from "./launch.ts";
import { MantleTransport, stripAnsi } from "./transport.ts";

const encoder = new TextEncoder();
const QUIET_PROMPT_DELAY = "250 millis";

/**
 * Opens Mantle only for a turn session. Status and model probes use the configured Codex binary
 * directly, because opening Mantle can display interactive policy notices.
 */
export const openMantleAppServerClient = Effect.fn("MantleAppServerClient.open")(function* (input: {
  readonly settings: MantleSettings;
  readonly providerSessionId: ProviderSessionId;
  readonly cwd: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly codexArgs: ReadonlyArray<string>;
}) {
  const pty = yield* PtyAdapter.PtyAdapter;
  const interactions = yield* ProviderStartupInteractions.ProviderStartupInteractions;
  yield* interactions.begin({
    providerSessionId: input.providerSessionId,
    title: "Confirm Mantle startup",
  });
  yield* Effect.addFinalizer(() => interactions.cancel(input.providerSessionId));
  const child = yield* pty.spawn({
    // `read -p` only displays its prompt on a terminal. Disable echo and canonical mode before
    // Mantle starts so requests do not echo back or get truncated by the terminal line buffer.
    shell: "/bin/sh",
    args: [
      "-c",
      'stty -echo -icanon min 1 time 0; exec "$@"',
      "mantle-pty",
      input.settings.launcherPath,
      ...mantleLaunchArgs(input.settings, input.codexArgs),
    ],
    cwd: input.cwd,
    cols: 80,
    rows: 24,
    env: mantleLaunchEnvironment(input.environment),
  });
  yield* Effect.addFinalizer(() => Effect.sync(() => child.kill()));
  const protocol = yield* Queue.unbounded<Uint8Array>();
  const stdin = yield* Queue.unbounded<Uint8Array>();
  const prompts = yield* Queue.unbounded<void>();
  const promptOutstanding = yield* Ref.make(false);
  const quietPromptGeneration = yield* Ref.make(0);
  const protocolStarted = yield* Deferred.make<void, never>();
  const processExit = yield* Deferred.make<{ readonly code: number }, never>();
  const transport = new MantleTransport();
  const stdinDecoder = new TextDecoder();

  yield* Stream.fromQueue(stdin).pipe(
    Stream.runForEach((chunk) =>
      Effect.sync(() => child.write(stdinDecoder.decode(chunk, { stream: true }))),
    ),
    Effect.forkScoped,
  );

  const triggerPrompt = Effect.fn("MantleAppServerClient.triggerPrompt")(function* () {
    if (yield* Deferred.isDone(protocolStarted)) return;
    const newlyPrompted = yield* Ref.modify(promptOutstanding, (outstanding) =>
      outstanding ? ([false, true] as const) : ([true, true] as const),
    );
    if (newlyPrompted) {
      yield* interactions.requestResponse(input.providerSessionId);
      yield* Queue.offer(prompts, undefined);
    }
  });

  const launcherOutput = Effect.fn("MantleAppServerClient.launcherOutput")(function* (
    chunk: string,
  ) {
    const cleaned = stripAnsi(chunk);
    yield* interactions.appendOutput(input.providerSessionId, cleaned);
    if (transport.awaitingConfirmation) {
      yield* Ref.update(quietPromptGeneration, (n) => n + 1);
      return yield* triggerPrompt();
    }
    if (cleaned.trim().length === 0) return;
    // Bash `read -r -p` suppresses its prompt string when stdin is a pipe (not a TTY),
    // leaving the notice text printed while the launcher silently blocks on stdin.
    const generation = yield* Ref.updateAndGet(quietPromptGeneration, (n) => n + 1);
    yield* Effect.sleep(QUIET_PROMPT_DELAY).pipe(
      Effect.andThen(
        Effect.gen(function* () {
          if ((yield* Ref.get(quietPromptGeneration)) !== generation) return;
          if (yield* Deferred.isDone(protocolStarted)) return;
          yield* triggerPrompt();
        }),
      ),
      Effect.forkScoped,
    );
  });

  const output = Effect.fn("MantleAppServerClient.output")(function* (chunk: string) {
    const bytes = transport.push(encoder.encode(chunk));
    if (bytes.byteLength) {
      yield* Ref.update(quietPromptGeneration, (n) => n + 1);
      yield* Deferred.succeed(protocolStarted, undefined);
      return yield* Queue.offer(protocol, bytes);
    }
    if (!transport.protocolStarted) yield* launcherOutput(chunk);
  });

  const outputQueue = yield* Queue.unbounded<string>();
  const detachData = child.onData((chunk) => Queue.offerUnsafe(outputQueue, chunk));
  const detachExit = child.onExit(({ exitCode }) =>
    Deferred.doneUnsafe(processExit, Exit.succeed({ code: exitCode })),
  );
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      detachData();
      detachExit();
    }),
  );
  yield* Stream.fromQueue(outputQueue).pipe(Stream.runForEach(output), Effect.forkScoped);

  // A child that exits while a consent is visible must release the waiting RPC and launcher.
  const exited = Deferred.await(processExit).pipe(
    Effect.andThen(({ code }) =>
      interactions
        .fail(input.providerSessionId)
        .pipe(
          Effect.andThen(
            Effect.fail(new CodexErrors.CodexAppServerProcessExitedError({ code, pid: child.pid })),
          ),
        ),
    ),
  );

  const cancelled = interactions
    .awaitCancelled(input.providerSessionId)
    .pipe(
      Effect.andThen(
        Effect.fail(new CodexErrors.CodexAppServerProcessExitedError({ pid: child.pid })),
      ),
    );

  if (!mantleSkipsAcknowledgements(input.settings)) {
    // Handle up to 2 startup confirmation prompts, exiting early if Codex JSON-RPC begins first.
    for (let prompt = 0; prompt < 2; prompt += 1) {
      if (yield* Deferred.isDone(protocolStarted)) break;
      const event = yield* Effect.raceFirst(
        Queue.take(prompts).pipe(Effect.as("prompt" as const)),
        Effect.raceFirst(
          Deferred.await(protocolStarted).pipe(Effect.as("protocol" as const)),
          Effect.raceFirst(cancelled, exited),
        ),
      );
      if (event === "protocol") break;

<<<<<<< Updated upstream
    const response = yield* Effect.raceFirst(
      interactions.awaitResponse(input.providerSessionId),
      Effect.raceFirst(
        Deferred.await(protocolStarted).pipe(Effect.as("protocol" as const)),
        Effect.raceFirst(cancelled, Deferred.await(processExit)),
      ),
    );
    if (response === "protocol") break;
    // Clear confirmation state BEFORE writing to stdin so any immediate response chunk
    // from Mantle cannot be wiped by acceptConfirmation() or deduplicated incorrectly.
    yield* Ref.update(quietPromptGeneration, (n) => n + 1);
    yield* Ref.set(promptOutstanding, false);
    if (transport.awaitingConfirmation) {
      transport.acceptConfirmation();
=======
      const response = yield* Effect.raceFirst(
        interactions.awaitResponse(input.providerSessionId),
        Effect.raceFirst(cancelled, exited),
      );
      // Clear confirmation state BEFORE writing to stdin so any immediate response chunk
      // from Mantle cannot be wiped by acceptConfirmation() or deduplicated incorrectly.
      yield* Ref.set(promptOutstanding, false);
      if (transport.awaitingConfirmation) {
        transport.acceptConfirmation();
      }
      yield* Queue.offer(stdin, encoder.encode(`${response === "accept" ? "y" : "n"}\n`));
      if (response === "decline")
        return yield* new CodexErrors.CodexAppServerProcessExitedError({ pid: child.pid });
>>>>>>> Stashed changes
    }
  }

  yield* interactions.complete(input.providerSessionId);
  return yield* CodexClient.make(
    Stdio.make({
      args: Effect.succeed([]),
      stdin: Stream.fromQueue(protocol),
      stdout: () =>
        Sink.forEach((chunk: string | Uint8Array) =>
          Queue.offer(stdin, typeof chunk === "string" ? encoder.encode(chunk) : chunk),
        ),
      stderr: () => Sink.drain,
    }),
  );
});
