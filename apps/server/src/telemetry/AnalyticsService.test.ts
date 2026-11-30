import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as AnalyticsService from "./AnalyticsService.ts";

it.effect("AnalyticsService never records product telemetry", () =>
  Effect.gen(function* () {
    const analytics = yield* AnalyticsService.AnalyticsService;

    assert.isFalse(yield* analytics.record("server.boot.heartbeat", { version: "test" }));
    yield* analytics.recordOwners([{ source: "device", ownerId: "a".repeat(64) }], "client");
    yield* analytics.flush;
  }).pipe(Effect.provide(AnalyticsService.layer)),
);
