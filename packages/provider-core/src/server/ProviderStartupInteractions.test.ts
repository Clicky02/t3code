import { expect, it } from "@effect/vitest";
import { ProviderSessionId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import * as ProviderStartupInteractions from "./ProviderStartupInteractions.ts";

const session = ProviderSessionId.make("provider-session:test");

it.effect("requires a fresh response for each startup prompt", () =>
  Effect.gen(function* () {
    const interactions = yield* ProviderStartupInteractions.ProviderStartupInteractions;
    yield* interactions.begin({ providerSessionId: session, title: "Confirm" });
    yield* interactions.requestResponse(session);
    const first = yield* Effect.forkChild(interactions.awaitResponse(session), {
      startImmediately: true,
    });
    yield* interactions.respond({ providerSessionId: session, response: "accept" });
    expect(yield* Fiber.join(first)).toBe("accept");
    yield* interactions.requestResponse(session);
    expect((yield* interactions.read(session))?.awaiting).toBe(true);
  }).pipe(Effect.provide(ProviderStartupInteractions.layer)),
);

it.effect("settles a pending response when cancelled, failed, or completed", () =>
  Effect.forEach(["cancel", "fail", "complete"] as const, (terminal) =>
    Effect.gen(function* () {
      const interactions = yield* ProviderStartupInteractions.ProviderStartupInteractions;
      yield* interactions.begin({ providerSessionId: session, title: "Confirm" });
      yield* interactions.requestResponse(session);
      const response = yield* Effect.forkChild(interactions.awaitResponse(session), {
        startImmediately: true,
      });
      yield* interactions[terminal](session);
      expect(yield* Fiber.join(response)).toBe("decline");
      expect((yield* interactions.read(session))?.terminal).toBe(
        terminal === "complete" ? "ready" : terminal === "cancel" ? "cancelled" : "failed",
      );
      expect(
        (yield* interactions
          .respond({ providerSessionId: session, response: "accept" })
          .pipe(Effect.flip)).operation,
      ).toBe("respond");
    }),
  ).pipe(Effect.provide(ProviderStartupInteractions.layer)),
);

it.effect("does not replace a completed interaction with a later cancellation", () =>
  Effect.gen(function* () {
    const interactions = yield* ProviderStartupInteractions.ProviderStartupInteractions;
    yield* interactions.begin({ providerSessionId: session, title: "Confirm" });
    yield* interactions.complete(session);
    yield* interactions.cancel(session);
    expect((yield* interactions.read(session))?.terminal).toBe("ready");
  }).pipe(Effect.provide(ProviderStartupInteractions.layer)),
);
