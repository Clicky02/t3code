import { expect, it } from "@effect/vitest";
import { ProviderDriverKind, ProviderSessionId } from "@t3tools/contracts";

import * as ProviderAdapter from "./ProviderAdapter.ts";
import {
  rewriteProviderAdapterErrorDriver,
  rewriteProviderAdapterEventDriver,
} from "./driverBoundary.ts";

const mantle = ProviderDriverKind.make("mantle");

it("rewrites an adapter error without mutating the source error", () => {
  const source = new ProviderAdapter.ProviderAdapterOpenSessionError({
    driver: ProviderDriverKind.make("codex"),
    providerSessionId: ProviderSessionId.make("provider-session:test"),
  });
  const rewritten = rewriteProviderAdapterErrorDriver(source, mantle);
  expect(rewritten).not.toBe(source);
  expect(rewritten.driver).toBe(mantle);
  expect(source.driver).toBe("codex");
});

it("rewrites both an event and its provider session lifecycle record", () => {
  const event = {
    type: "provider_session.updated",
    driver: ProviderDriverKind.make("codex"),
    providerSession: { driver: ProviderDriverKind.make("codex") },
  } as ProviderAdapter.ProviderAdapterV2Event;
  const rewritten = rewriteProviderAdapterEventDriver(event, mantle);
  expect(rewritten.driver).toBe(mantle);
  if (rewritten.type === "provider_session.updated") {
    expect(rewritten.providerSession.driver).toBe(mantle);
  }
});
