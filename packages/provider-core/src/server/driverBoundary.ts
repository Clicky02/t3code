import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import * as ProviderAdapter from "./ProviderAdapter.ts";

/** Keeps a shared protocol adapter from leaking its implementation driver's identity. */
export function withProviderDriverBoundary(
  adapter: ProviderAdapter.ProviderAdapter["Service"],
  driver: ProviderDriverKind,
): ProviderAdapter.ProviderAdapter["Service"] {
  const rewriteError = <E extends ProviderAdapter.ProviderAdapterError>(error: E): E =>
    Object.assign(Object.create(Object.getPrototypeOf(error)), error, { driver }) as E;
  const rewriteEvent = (
    event: ProviderAdapter.ProviderAdapterEvent,
  ): ProviderAdapter.ProviderAdapterEvent => ({
    ...event,
    driver,
    ...(event.type === "provider_session.updated"
      ? { providerSession: { ...event.providerSession, driver } }
      : {}),
  });
  const rewriteRuntime = (runtime: ProviderAdapter.ProviderAdapterSessionRuntime) => ({
    ...runtime,
    driver,
    providerSession: { ...runtime.providerSession, driver },
    events: runtime.events.pipe(Stream.map(rewriteEvent), Stream.mapError(rewriteError)),
    ...(runtime.subscribeEvents === undefined
      ? {}
      : {
          subscribeEvents: (accept?: (event: ProviderAdapter.ProviderAdapterEvent) => boolean) =>
            runtime.subscribeEvents!(accept).pipe(
              Effect.map((subscription) => ({
                ...subscription,
                events: subscription.events.pipe(
                  Stream.map(rewriteEvent),
                  Stream.mapError(rewriteError),
                ),
              })),
            ),
        }),
  });

  return ProviderAdapter.ProviderAdapter.of({
    ...adapter,
    driver,
    getCapabilities: Effect.fn("ProviderDriverBoundary.getCapabilities")(() =>
      adapter.getCapabilities().pipe(Effect.mapError(rewriteError)),
    ),
    planSelectionTransition: Effect.fn("ProviderDriverBoundary.planSelectionTransition")((input) =>
      adapter.planSelectionTransition(input).pipe(Effect.mapError(rewriteError)),
    ),
    openSession: Effect.fn("ProviderDriverBoundary.openSession")((input) =>
      adapter.openSession(input).pipe(Effect.map(rewriteRuntime), Effect.mapError(rewriteError)),
    ),
  });
}
