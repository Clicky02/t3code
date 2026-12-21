import { expect, it } from "@effect/vitest";
import { ProviderSessionId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as MantleLaunchGate from "./MantleLaunchGate.ts";

const session = ProviderSessionId.make("mantle-gate-test");

it.layer(MantleLaunchGate.layer)("MantleLaunchGate", (it) => {
  it.effect("waits for each detected launcher confirmation", () =>
    Effect.gen(function* () {
      const gate = yield* MantleLaunchGate.MantleLaunchGate;
      yield* gate.begin(session);
      yield* gate.recordOutput(session, "Security banner\nDo you wish to continue? (y/");
      expect((yield* gate.read(session))?.awaiting).toBeNull();
      yield* gate.recordOutput(session, "n):");
      expect((yield* gate.read(session))?.awaiting).toBe("security");
      yield* gate.answer({ providerSessionId: session, answer: "y" }).pipe(Effect.orDie);
      yield* gate.recordOutput(session, "Cost allocation\nDo you wish to continue? (y/n):");
      expect((yield* gate.read(session))?.awaiting).toBe("cost_allocation");
      yield* gate.answer({ providerSessionId: session, answer: "n" }).pipe(Effect.orDie);
      expect(yield* gate.read(session)).toMatchObject({
        answers: ["y", "n"],
        terminal: "declined",
      });
    }),
  );

  it.effect("cancels a pending acknowledgement and preserves launcher output", () =>
    Effect.gen(function* () {
      const gate = yield* MantleLaunchGate.MantleLaunchGate;
      yield* gate.begin(session);
      yield* gate.recordOutput(session, "actual launcher banner\nDo you wish to continue? (y/n):");
      yield* gate.cancel(session);
      expect(yield* gate.read(session)).toMatchObject({
        output: "actual launcher banner\nDo you wish to continue? (y/n):",
        terminal: "cancelled",
      });
    }),
  );

  it.effect("recognizes Mantle notices when its non-TTY prompt is suppressed", () =>
    Effect.gen(function* () {
      const gate = yield* MantleLaunchGate.MantleLaunchGate;
      yield* gate.begin(session);
      yield* gate.recordOutput(
        session,
        "By continuing, you affirm that you have read, understand, and accept the KUDU CloudAI Dev Privacy and Security Requirements.",
      );
      expect((yield* gate.read(session))?.awaiting).toBe("security");
      yield* gate.answer({ providerSessionId: session, answer: "y" }).pipe(Effect.orDie);
      yield* gate.recordOutput(
        session,
        "By continuing, you affirm that you are charging the correct project.",
      );
      expect((yield* gate.read(session))?.awaiting).toBe("cost_allocation");
    }),
  );

  it.effect("publishes only the newest delimiter-bounded notice", () =>
    Effect.gen(function* () {
      const gate = yield* MantleLaunchGate.MantleLaunchGate;
      yield* gate.begin(session);
      yield* gate.recordOutput(
        session,
        "========================================================================\nsecurity\n========================================================================\nDo you wish to continue? (y/n):",
      );
      yield* gate.answer({ providerSessionId: session, answer: "y" }).pipe(Effect.orDie);
      yield* gate.recordOutput(
        session,
        "===========================================================================\ncost allocation",
      );
      expect((yield* gate.read(session))?.output).toBe("security");
      yield* gate.recordOutput(
        session,
        "\n===========================================================================\nDo you wish to continue? (y/n):",
      );
      expect((yield* gate.read(session))?.output).toBe("cost allocation");
    }),
  );
});
