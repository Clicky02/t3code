import { expect, it } from "@effect/vitest";
import { MantleTransport } from "./mantleTransport.ts";

const bytes = (value: string) => new TextEncoder().encode(value);

it("keeps launcher text out of protocol input through both confirmations", () => {
  const transport = new MantleTransport();
  expect(transport.push(bytes("security banner\nDo you wish to cont"))).toEqual(bytes(""));
  expect(transport.awaitingConfirmation).toBe(false);
  transport.push(bytes("inue? (y/n):"));
  expect(transport.awaitingConfirmation).toBe(true);
  transport.acceptConfirmation();
  transport.push(bytes("allocation banner\nDo you wish to continue? (y/n):"));
  expect(transport.awaitingConfirmation).toBe(true);
  transport.acceptConfirmation();
  const rpc = bytes('{"jsonrpc":"2.0","id":1}\n');
  expect(transport.push(rpc)).toEqual(rpc);
});

it("hands off to Codex when a launcher skips confirmations", () => {
  const transport = new MantleTransport();
  expect(transport.push(bytes("Launching Codex through Bedrock Mantle\n"))).toEqual(bytes(""));
  const rpc = bytes('{"jsonrpc":"2.0","id":1}\n');
  expect(transport.push(rpc)).toEqual(rpc);
});

it("does not mistake a split UTF-8 launcher preamble for protocol", () => {
  const transport = new MantleTransport();
  const banner = bytes("Mäntle\nDo you wish to continue? (y/n):");
  expect(transport.push(banner.slice(0, 2))).toEqual(bytes(""));
  expect(transport.push(banner.slice(2))).toEqual(bytes(""));
  expect(transport.awaitingConfirmation).toBe(true);
});
