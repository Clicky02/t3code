import { expect, it } from "@effect/vitest";

import { MantleTransport } from "./transport.ts";

const decoder = new TextDecoder();

it("forwards a JSON-RPC frame once when the launcher boundary splits across chunks", () => {
  const transport = new MantleTransport();
  const encoder = new TextEncoder();

  const first = transport.push(encoder.encode("Mantle notice\n{"));
  const second = transport.push(encoder.encode('"jsonrpc":"2.0"}\n'));

  expect(decoder.decode(first)).toBe("");
  expect(decoder.decode(second)).toBe('{"jsonrpc":"2.0"}\n');
  expect(decoder.decode(transport.push(encoder.encode('{"id":1}\n')))).toBe('{"id":1}\n');
});

it("does not treat a prompt as protocol before an explicit confirmation", () => {
  const transport = new MantleTransport();
  const encoder = new TextEncoder();

  expect(decoder.decode(transport.push(encoder.encode("Do you wish to continue? (y/n):")))).toBe(
    "",
  );
  expect(transport.awaitingConfirmation).toBe(true);
  transport.acceptConfirmation();
  expect(transport.awaitingConfirmation).toBe(false);
});

it("recognizes a confirmation prompt written to launcher diagnostics", () => {
  const transport = new MantleTransport();

  transport.observeLauncherDiagnostics("Do you wish to con");
  expect(transport.awaitingConfirmation).toBe(false);
  transport.observeLauncherDiagnostics("tinue? (y/n):");
  expect(transport.awaitingConfirmation).toBe(true);
  transport.acceptConfirmation();
  expect(transport.awaitingConfirmation).toBe(false);
});
