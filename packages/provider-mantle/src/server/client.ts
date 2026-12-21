import type { ProviderSessionId } from "@t3tools/contracts";
import * as ProviderStartupInteractions from "@t3tools/provider-core/server/ProviderStartupInteractions";
import type { MantleSettings } from "../settings.ts";
import * as Effect from "effect/Effect";
import * as Deferred from "effect/Deferred";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Sink from "effect/Sink";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as CodexClient from "effect-codex-app-server/client";
import * as CodexErrors from "effect-codex-app-server/errors";
import { mantleLaunchArgs } from "./launch.ts";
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
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const interactions = yield* ProviderStartupInteractions.ProviderStartupInteractions;
  yield* interactions.begin({
    providerSessionId: input.providerSessionId,
    title: "Confirm Mantle startup",
  });
  yield* Effect.addFinalizer(() => interactions.cancel(input.providerSessionId));
  const child = yield* spawner.spawn(
    ChildProcess.make(
      input.settings.launcherPath,
      mantleLaunchArgs(input.settings, input.codexArgs),
      {
        cwd: input.cwd,
        env: input.environment,
        extendEnv: true,
      },
    ),
  );
  const protocol = yield* Queue.unbounded<Uint8Array>();
  const stdin = yield* Queue.unbounded<Uint8Array>();
  const prompts = yield* Queue.unbounded<void>();
  const promptOutstanding = yield* Ref.make(false);
  const quietPromptGeneration = yield* Ref.make(0);
  const protocolStarted = yield* Deferred.make<void, never>();
  const processExit = yield* Deferred.make<never, CodexErrors.CodexAppServerProcessExitedError>();
  const transport = new MantleTransport();

  yield* Stream.fromQueue(stdin).pipe(Stream.run(child.stdin), Effect.forkScoped);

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
    yield* launcherOutput(chunk);
  });

  yield* child.stdout.pipe(Stream.decodeText(), Stream.runForEach(output), Effect.forkScoped);
  // Stderr contains launcher diagnostics and must never be mistaken for protocol bytes.
  yield* child.stderr.pipe(
    Stream.decodeText(),
    Stream.runForEach((chunk) =>
      Effect.sync(() => transport.observeLauncherDiagnostics(chunk)).pipe(
        Effect.andThen(launcherOutput(chunk)),
      ),
    ),
    Effect.forkScoped,
  );

  // A child that exits while a consent is visible must release the waiting RPC and launcher.
  yield* child.exitCode.pipe(
    Effect.matchEffect({
      onFailure: (cause) =>
        Deferred.fail(
          processExit,
          new CodexErrors.CodexAppServerProcessExitedError({ pid: child.pid, cause }),
        ).pipe(Effect.andThen(interactions.fail(input.providerSessionId))),
      onSuccess: (code) =>
        Deferred.fail(
          processExit,
          new CodexErrors.CodexAppServerProcessExitedError({ code, pid: child.pid }),
        ).pipe(Effect.andThen(interactions.fail(input.providerSessionId))),
    }),
    Effect.forkScoped,
  );

  const cancelled = interactions
    .awaitCancelled(input.providerSessionId)
    .pipe(
      Effect.andThen(
        Effect.fail(new CodexErrors.CodexAppServerProcessExitedError({ pid: child.pid })),
      ),
    );

  // Handle up to 2 startup confirmation prompts, exiting early if Codex JSON-RPC begins first.
  for (let prompt = 0; prompt < 2; prompt += 1) {
    if (yield* Deferred.isDone(protocolStarted)) break;
    const event = yield* Effect.raceFirst(
      Queue.take(prompts).pipe(Effect.as("prompt" as const)),
      Effect.raceFirst(
        Deferred.await(protocolStarted).pipe(Effect.as("protocol" as const)),
        Effect.raceFirst(cancelled, Deferred.await(processExit)),
      ),
    );
    if (event === "protocol") break;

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
    }
    yield* Queue.offer(stdin, encoder.encode(`${response === "accept" ? "y" : "n"}\n`));
    if (response === "decline")
      return yield* new CodexErrors.CodexAppServerProcessExitedError({ pid: child.pid });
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
