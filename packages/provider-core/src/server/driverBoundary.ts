import type { ProviderDriverKind } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import * as ProviderAdapter from "./ProviderAdapter.ts";

/**
 * A protocol implementation can be shared by branded drivers (for example a launcher that
 * starts Codex), but its events must still belong to the driver the registry opened. Keeping the
 * rewrite here prevents an adapter implementation from leaking its implementation identity.
 */
export function withProviderDriverBoundary(
  adapter: ProviderAdapter.ProviderAdapterV2["Service"],
  driver: ProviderDriverKind,
): ProviderAdapter.ProviderAdapterV2["Service"] {
  const map = <A, R>(
    effect: Effect.Effect<A, ProviderAdapter.ProviderAdapterV2Error, R>,
  ): Effect.Effect<A, ProviderAdapter.ProviderAdapterV2Error, R> =>
    effect.pipe(Effect.mapError((error) => rewriteProviderAdapterErrorDriver(error, driver)));
  const runtime = (
    value: ProviderAdapter.ProviderAdapterV2SessionRuntime,
  ): ProviderAdapter.ProviderAdapterV2SessionRuntime => ({
    ...value,
    driver,
    providerSession: { ...value.providerSession, driver },
    events: value.events.pipe(
      Stream.map((event) => rewriteProviderAdapterEventDriver(event, driver)),
      Stream.mapError((error) => rewriteProviderAdapterErrorDriver(error, driver)),
    ),
    ...(value.subscribeEvents === undefined
      ? {}
      : {
          subscribeEvents: value.subscribeEvents.pipe(
            Effect.map((subscription) => ({
              ...subscription,
              events: subscription.events.pipe(
                Stream.map((event) => rewriteProviderAdapterEventDriver(event, driver)),
                Stream.mapError((error) => rewriteProviderAdapterErrorDriver(error, driver)),
              ),
            })),
          ),
        }),
  });

  return ProviderAdapter.ProviderAdapterV2.of({
    ...adapter,
    driver,
    getCapabilities: Effect.fn("ProviderAdapterDriverBoundary.getCapabilities")(() =>
      map(adapter.getCapabilities()),
    ),
    planSelectionTransition: Effect.fn("ProviderAdapterDriverBoundary.planSelectionTransition")(
      (input) => map(adapter.planSelectionTransition(input)),
    ),
    ...(adapter.initialProviderSession === undefined
      ? {}
      : {
          initialProviderSession: Effect.fn(
            "ProviderAdapterDriverBoundary.initialProviderSession",
          )((input) =>
            map(adapter.initialProviderSession!(input)).pipe(
              Effect.map((session) => ({ ...session, driver })),
            ),
          ),
        }),
    openSession: Effect.fn("ProviderAdapterDriverBoundary.openSession")((input) =>
      map(adapter.openSession(input)).pipe(Effect.map(runtime)),
    ),
  });
}

export const rewriteProviderAdapterErrorDriver = <E extends ProviderAdapter.ProviderAdapterV2Error>(
  error: E,
  driver: ProviderDriverKind,
): E => Object.assign(Object.create(Object.getPrototypeOf(error)), error, { driver }) as E;

export const rewriteProviderAdapterEventDriver = (
  event: ProviderAdapter.ProviderAdapterV2Event,
  driver: ProviderDriverKind,
): ProviderAdapter.ProviderAdapterV2Event => ({
  ...event,
  driver,
  ...(event.type === "provider_session.updated"
    ? { providerSession: { ...event.providerSession, driver } }
    : {}),
});
