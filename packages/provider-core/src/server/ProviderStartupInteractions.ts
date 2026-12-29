import type { ProviderSessionId } from "@t3tools/contracts/baseSchemas";
import {
  type ProviderStartupInteraction,
  ProviderStartupInteractionError,
} from "@t3tools/contracts/providerSetup";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

const MAX_OUTPUT_CHARS = 32_000;
const MAX_RETAINED_TERMINAL_ENTRIES = 64;

type Response = "accept" | "decline";
type Active = ProviderStartupInteraction & {
  readonly response: Deferred.Deferred<Response, never> | null;
  readonly cancelled: Deferred.Deferred<void, never>;
};

export class ProviderStartupInteractions extends Context.Service<
  ProviderStartupInteractions,
  {
    readonly begin: (input: {
      readonly providerSessionId: ProviderSessionId;
      readonly title: string;
    }) => Effect.Effect<void>;
    readonly appendOutput: (id: ProviderSessionId, output: string) => Effect.Effect<void>;
    readonly requestResponse: (id: ProviderSessionId) => Effect.Effect<void>;
    readonly awaitResponse: (
      id: ProviderSessionId,
    ) => Effect.Effect<Response, ProviderStartupInteractionError>;
    readonly awaitCancelled: (id: ProviderSessionId) => Effect.Effect<void>;
    readonly read: (id: ProviderSessionId) => Effect.Effect<ProviderStartupInteraction | null>;
    readonly respond: (input: {
      readonly providerSessionId: ProviderSessionId;
      readonly response: Response;
    }) => Effect.Effect<void, ProviderStartupInteractionError>;
    readonly cancel: (id: ProviderSessionId) => Effect.Effect<void>;
    readonly complete: (id: ProviderSessionId) => Effect.Effect<void>;
    readonly fail: (id: ProviderSessionId) => Effect.Effect<void>;
  }
>()("@t3tools/provider-core/server/ProviderStartupInteractions") {}

const publicInteraction = ({
  response: _response,
  cancelled: _cancelled,
  ...interaction
}: Active): ProviderStartupInteraction => interaction;

const make = Effect.gen(function* () {
  const entries = yield* Ref.make(new Map<ProviderSessionId, Active>());
  const update = <A>(
    id: ProviderSessionId,
    f: (value: Active) => readonly [Active, A],
  ): Effect.Effect<A | undefined> =>
    Ref.modify(entries, (all) => {
      const value = all.get(id);
      if (!value) return [undefined, all] as const;
      const [next, result] = f(value);
      const copy = new Map(all);
      copy.set(id, next);
      return [result, copy] as const;
    });

  const finish = (
    id: ProviderSessionId,
    terminal: NonNullable<ProviderStartupInteraction["terminal"]>,
  ) =>
    update(id, (value) =>
      value.terminal === null
        ? [
            { ...value, awaiting: false, terminal, response: null },
            {
              response: value.response,
              cancelled: terminal === "cancelled" ? value.cancelled : null,
            },
          ]
        : [value, null],
    ).pipe(
      Effect.flatMap((settled) =>
        Effect.gen(function* () {
          if (settled?.response) {
            yield* Deferred.succeed(settled.response, "decline");
          }
          if (settled?.cancelled) {
            yield* Deferred.succeed(settled.cancelled, undefined);
          }
        }),
      ),
    );

  return ProviderStartupInteractions.of({
    begin: Effect.fn("ProviderStartupInteractions.begin")(function* ({ providerSessionId, title }) {
      const cancelled = yield* Deferred.make<void, never>();
      yield* Ref.update(entries, (all) => {
        const next = new Map(all);
        // Evict oldest terminal entries so long-running servers do not retain unbounded output.
        let terminalCount = 0;
        for (const entry of next.values()) {
          if (entry.terminal !== null) terminalCount += 1;
        }
        if (terminalCount >= MAX_RETAINED_TERMINAL_ENTRIES) {
          for (const [key, entry] of next.entries()) {
            if (entry.terminal !== null) {
              next.delete(key);
              terminalCount -= 1;
              if (terminalCount < MAX_RETAINED_TERMINAL_ENTRIES) break;
            }
          }
        }
        next.set(providerSessionId, {
          providerSessionId,
          title,
          output: "",
          awaiting: false,
          terminal: null,
          response: null,
          cancelled,
        });
        return next;
      });
    }),
    appendOutput: Effect.fn("ProviderStartupInteractions.appendOutput")((id, output) =>
      update(
        id,
        (value) =>
          [
            { ...value, output: `${value.output}${output}`.slice(-MAX_OUTPUT_CHARS) },
            undefined,
          ] as const,
      ).pipe(Effect.asVoid),
    ),
    requestResponse: Effect.fn("ProviderStartupInteractions.requestResponse")(function* (id) {
      const response = yield* Deferred.make<Response, never>();
      yield* update(id, (value) =>
        value.terminal === null && !value.awaiting
          ? [{ ...value, awaiting: true, response }, undefined]
          : [value, undefined],
      );
    }),
    awaitResponse: Effect.fn("ProviderStartupInteractions.awaitResponse")(function* (id) {
      const value = (yield* Ref.get(entries)).get(id);
      if (!value?.response || !value.awaiting)
        return yield* new ProviderStartupInteractionError({
          providerSessionId: id,
          operation: "await-response",
        });
      return yield* Deferred.await(value.response);
    }),
    awaitCancelled: Effect.fn("ProviderStartupInteractions.awaitCancelled")(function* (id) {
      const value = (yield* Ref.get(entries)).get(id);
      if (!value) return;
      if (value.terminal === "cancelled") return;
      return yield* Deferred.await(value.cancelled);
    }),
    read: Effect.fn("ProviderStartupInteractions.read")((id) =>
      Ref.get(entries).pipe(
        Effect.map((all) => all.get(id)),
        Effect.map((value) => (value ? publicInteraction(value) : null)),
      ),
    ),
    respond: Effect.fn("ProviderStartupInteractions.respond")(function* ({
      providerSessionId,
      response,
    }) {
      const deferred = yield* update(providerSessionId, (value) =>
        !value.awaiting || value.terminal !== null || value.response === null
          ? [value, null]
          : [
              {
                ...value,
                awaiting: false,
                terminal: response === "decline" ? "declined" : null,
                response: null,
              },
              value.response,
            ],
      );
      if (!deferred)
        return yield* new ProviderStartupInteractionError({
          providerSessionId,
          operation: "respond",
        });
      yield* Deferred.succeed(deferred, response);
    }),
    cancel: Effect.fn("ProviderStartupInteractions.cancel")((id) => finish(id, "cancelled")),
    complete: Effect.fn("ProviderStartupInteractions.complete")((id) => finish(id, "ready")),
    fail: Effect.fn("ProviderStartupInteractions.fail")((id) => finish(id, "failed")),
  });
});

export const layer = Layer.effect(ProviderStartupInteractions, make);
