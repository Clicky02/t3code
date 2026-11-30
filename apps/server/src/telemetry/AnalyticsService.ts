import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { TelemetryOwner } from "./Identify.ts";

/**
 * Compatibility boundary for product-analytics call sites.
 *
 * This distribution does not transmit product analytics.
 */
export class AnalyticsService extends Context.Service<
  AnalyticsService,
  {
    readonly record: (
      event: string,
      properties?: Readonly<Record<string, unknown>>,
      options?: { readonly anonymous?: boolean },
    ) => Effect.Effect<boolean>;
    readonly flush: Effect.Effect<void>;
    readonly recordOwners: (
      owners: ReadonlyArray<TelemetryOwner>,
      observedBy: "server" | "client",
    ) => Effect.Effect<void>;
  }
>()("t3/telemetry/AnalyticsService") {}

const service = AnalyticsService.of({
  record: () => Effect.succeed(false),
  flush: Effect.void,
  recordOwners: () => Effect.void,
});

export const make = Effect.succeed(service);
export const layer = Layer.succeed(AnalyticsService, service);
