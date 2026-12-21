import { ProviderSessionId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";

const MAX_OUTPUT_CHARS = 32_000;
const CONFIRMATION_PROMPT = "Do you wish to continue? (y/n):";
const SECURITY_NOTICE =
  "By continuing, you affirm that you have read, understand, and accept the KUDU CloudAI Dev Privacy and Security Requirements.";
const COST_NOTICE = "By continuing, you affirm that you are charging the correct project.";
const DETECTION_TAIL_LENGTH = Math.max(
  CONFIRMATION_PROMPT.length,
  SECURITY_NOTICE.length,
  COST_NOTICE.length,
) - 1;
const NOTICE_BLOCK = /={72,}\r?\n([\s\S]*?)={72,}\r?\n/g;

export const MantleLaunchAnswer = Schema.Literals(["y", "n"]);
export type MantleLaunchAnswer = typeof MantleLaunchAnswer.Type;

export const MantleLaunchGateState = Schema.Struct({
  providerSessionId: ProviderSessionId,
  output: Schema.String,
  awaiting: Schema.NullOr(Schema.Literals(["security", "cost_allocation"])),
  answers: Schema.Array(MantleLaunchAnswer),
  terminal: Schema.NullOr(Schema.Literals(["declined", "cancelled", "failed", "ready"])),
  failure: Schema.NullOr(Schema.String),
});
export type MantleLaunchGateState = typeof MantleLaunchGateState.Type;

export class MantleLaunchGateError extends Schema.TaggedError<MantleLaunchGateError>()(
  "MantleLaunchGateError",
  { providerSessionId: ProviderSessionId, operation: Schema.String },
) {
  override get message() {
    return "Mantle is not waiting for that launch acknowledgement.";
  }
}

type ActiveGate = MantleLaunchGateState & {
  readonly response: Deferred.Deferred<MantleLaunchAnswer, never>;
  readonly promptTail: string;
};

export class MantleLaunchGate extends Context.Service<
  MantleLaunchGate,
  {
    readonly begin: (providerSessionId: ProviderSessionId) => Effect.Effect<void>;
    readonly read: (providerSessionId: ProviderSessionId) => Effect.Effect<MantleLaunchGateState | null>;
    readonly recordOutput: (providerSessionId: ProviderSessionId, output: string) => Effect.Effect<void>;
    readonly awaitAnswer: (
      providerSessionId: ProviderSessionId,
    ) => Effect.Effect<MantleLaunchAnswer, MantleLaunchGateError>;
    readonly answer: (input: {
      readonly providerSessionId: ProviderSessionId;
      readonly answer: MantleLaunchAnswer;
    }) => Effect.Effect<void, MantleLaunchGateError>;
    readonly cancel: (providerSessionId: ProviderSessionId) => Effect.Effect<void>;
    readonly fail: (providerSessionId: ProviderSessionId, failure: string) => Effect.Effect<void>;
    readonly ready: (providerSessionId: ProviderSessionId) => Effect.Effect<void>;
  }
>()("t3/provider/MantleLaunchGate") {}

const trimOutput = (value: string) =>
  value.length <= MAX_OUTPUT_CHARS ? value : value.slice(-MAX_OUTPUT_CHARS);

const nativeNotice = (output: string) => {
  const notice = [...output.matchAll(NOTICE_BLOCK)].at(-1)?.[1];
  return notice?.trim() ?? output;
};

const publicState = ({ response: _response, promptTail: _promptTail, output, ...state }: ActiveGate) => ({
  ...state,
  output: nativeNotice(output),
});

const make = Effect.gen(function* () {
  const gates = yield* Ref.make(new Map<ProviderSessionId, ActiveGate>());

  const update = <A>(
    providerSessionId: ProviderSessionId,
    f: (gate: ActiveGate) => readonly [ActiveGate, A],
  ) =>
    Ref.modify(gates, (entries) => {
      const gate = entries.get(providerSessionId);
      if (!gate) return [undefined, entries] as const;
      const [next, result] = f(gate);
      const copy = new Map(entries);
      copy.set(providerSessionId, next);
      return [result, copy] as const;
    });

  const begin = Effect.fn("MantleLaunchGate.begin")(function* (providerSessionId: ProviderSessionId) {
    const response = yield* Deferred.make<MantleLaunchAnswer, never>();
    yield* Ref.update(gates, (entries) => {
      const next = new Map(entries);
      next.set(providerSessionId, {
        providerSessionId,
        output: "",
        awaiting: null,
        answers: [],
        terminal: null,
        failure: null,
        response,
        promptTail: "",
      });
      return next;
    });
  });

  const recordOutput = Effect.fn("MantleLaunchGate.recordOutput")(function* (
    providerSessionId: ProviderSessionId,
    output: string,
  ) {
    yield* update(providerSessionId, (gate) => {
      if (gate.terminal !== null) return [gate, undefined];
      const combined = `${gate.promptTail}${output}`;
      // `read -p` suppresses its prompt when Mantle's stdin is a pipe. Its notices still reach
      // stdout, so their final acknowledgement sentences are the reliable non-TTY boundary.
      const sawPrompt = combined.includes(CONFIRMATION_PROMPT);
      const sawSecurityNotice = combined.includes(SECURITY_NOTICE);
      const sawCostNotice = combined.includes(COST_NOTICE);
      const awaiting =
        (sawPrompt || sawSecurityNotice || sawCostNotice) && gate.awaiting === null
          ? gate.answers.length === 0
            ? sawSecurityNotice || sawPrompt
              ? ("security" as const)
              : gate.awaiting
            : sawCostNotice || sawPrompt
              ? ("cost_allocation" as const)
              : gate.awaiting
          : gate.awaiting;
      return [
        {
          ...gate,
          output: trimOutput(`${gate.output}${output}`),
          awaiting,
          promptTail: combined.slice(-DETECTION_TAIL_LENGTH),
        },
        undefined,
      ];
    });
  });

  const awaitAnswer = Effect.fn("MantleLaunchGate.awaitAnswer")(function* (
    providerSessionId: ProviderSessionId,
  ) {
    const gate = (yield* Ref.get(gates)).get(providerSessionId);
    if (!gate)
      return yield* new MantleLaunchGateError({ providerSessionId, operation: "awaitAnswer" });
    return yield* Deferred.await(gate.response);
  });

  const answer = Effect.fn("MantleLaunchGate.answer")(function* ({
    providerSessionId,
    answer,
  }: {
    readonly providerSessionId: ProviderSessionId;
    readonly answer: MantleLaunchAnswer;
  }) {
    // The two launcher prompts are separate decisions. A new deferred prevents the accepted
    // security answer from becoming an implicit acceptance of cost allocation.
    const nextResponse = yield* Deferred.make<MantleLaunchAnswer, never>();
    const gate = yield* update(providerSessionId, (current) => {
      if (current.awaiting === null || current.terminal !== null) return [current, null];
      return [
        {
          ...current,
          awaiting: null,
          answers: [...current.answers, answer],
          terminal: answer === "n" ? ("declined" as const) : null,
          ...(answer === "y" ? { response: nextResponse } : {}),
        },
        current,
      ];
    });
    if (!gate) return yield* new MantleLaunchGateError({ providerSessionId, operation: "answer" });
    yield* Deferred.succeed(gate.response, answer);
  });

  const terminal = (providerSessionId: ProviderSessionId, state: ActiveGate["terminal"], failure: string | null) =>
    update(providerSessionId, (gate) => [
      { ...gate, awaiting: null, terminal: state, failure },
      gate.response,
    ]).pipe(
      Effect.flatMap((response) =>
        response === undefined ? Effect.void : Deferred.succeed(response, "n"),
      ),
    );

  return MantleLaunchGate.of({
    begin,
    read: Effect.fn("MantleLaunchGate.read")((providerSessionId: ProviderSessionId) =>
      Ref.get(gates).pipe(
        Effect.map((entries) => {
          const gate = entries.get(providerSessionId);
          return gate ? publicState(gate) : null;
        }),
      ),
    ),
    recordOutput,
    awaitAnswer,
    answer,
    cancel: Effect.fn("MantleLaunchGate.cancel")((providerSessionId: ProviderSessionId) =>
      terminal(providerSessionId, "cancelled", null),
    ),
    fail: Effect.fn("MantleLaunchGate.fail")((providerSessionId: ProviderSessionId, failure: string) =>
      terminal(providerSessionId, "failed", trimOutput(failure)),
    ),
    ready: Effect.fn("MantleLaunchGate.ready")((providerSessionId: ProviderSessionId) =>
      terminal(providerSessionId, "ready", null),
    ),
  });
});

export const layer = Layer.effect(MantleLaunchGate, make);
