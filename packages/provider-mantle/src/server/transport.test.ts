import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { MantleSettings } from "../settings.ts";
import {
  mantleLaunchArgs,
  mantleLaunchEnvironment,
  mantleSkipsAcknowledgements,
  parseExtraArgs,
} from "./launch.ts";
import { MantleTransport, stripAnsi } from "./transport.ts";

const decoder = new TextDecoder();
const decodeMantleSettings = Schema.decodeSync(MantleSettings);

it("supplies a terminal type for Mantle's acknowledgement banners", () => {
  expect(mantleLaunchEnvironment({ PATH: "/bin" })).toEqual({
    PATH: "/bin",
    TERM: "xterm-256color",
  });
  expect(mantleLaunchEnvironment({ TERM: "screen", PATH: "/bin" })).toEqual({
    TERM: "screen",
    PATH: "/bin",
  });
});

it("recognizes Mantle's noninteractive acknowledgement flag", () => {
  expect(mantleSkipsAcknowledgements(decodeMantleSettings({ extraArgs: "-y" }))).toBe(true);
  expect(mantleSkipsAcknowledgements(decodeMantleSettings({ extraArgs: "--project demo" }))).toBe(
    false,
  );
});

it("forwards a JSON-RPC frame once when the launcher boundary splits across chunks", () => {
  const transport = new MantleTransport();
  const encoder = new TextEncoder();

  const first = transport.push(encoder.encode("Mantle notice\n{"));
  const second = transport.push(encoder.encode('"jsonrpc":"2.0"}\n'));

  expect(decoder.decode(first)).toBe("");
  expect(decoder.decode(second)).toBe('{"jsonrpc":"2.0"}\n');
  expect(decoder.decode(transport.push(encoder.encode('{"id":1}\n')))).toBe('{"id":1}\n');
});

it("keeps PTY diagnostics out of the JSON-RPC stream after startup", () => {
  const transport = new MantleTransport();
  const encoder = new TextEncoder();

  expect(decoder.decode(transport.push(encoder.encode('Mantle notice\n{"jsonrpc":"2.0"}\n')))).toBe(
    '{"jsonrpc":"2.0"}\n',
  );
  expect(
    decoder.decode(transport.push(encoder.encode('warning: launcher diagnostic\n{"id":1}\n'))),
  ).toBe('{"id":1}\n');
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

it("recognizes ANSI-styled and bracketed yes/no confirmation prompts", () => {
  const transport = new MantleTransport();

  transport.observeLauncherDiagnostics("\u001b[1;33mDo you wish to continue?\u001b[0m [y/N]: ");
  expect(transport.awaitingConfirmation).toBe(true);
  expect(stripAnsi("\u001b[1;33mNotice\u001b[0m")).toBe("Notice");
  transport.acceptConfirmation();
  expect(transport.awaitingConfirmation).toBe(false);

  transport.observeLauncherDiagnostics("Proceed? (Y/n)\n");
  expect(transport.awaitingConfirmation).toBe(true);
});

it("parses extra CLI args with shell-style quoting and appends them before app-server", () => {
  expect(parseExtraArgs("")).toEqual([]);
  expect(parseExtraArgs("--region us-east-1 --note \"hello world\" --tag 'a b'")).toEqual([
    "--region",
    "us-east-1",
    "--note",
    "hello world",
    "--tag",
    "a b",
  ]);

  const settings = decodeMantleSettings({
    awsProfile: "dev",
    project: "demo",
    extraArgs: '--region us-west-2 --label "my app"',
  });
  expect(mantleLaunchArgs(settings, ["--listen", "stdio://"])).toEqual([
    "--profile",
    "dev",
    "--project",
    "demo",
    "--region",
    "us-west-2",
    "--label",
    "my app",
    "app-server",
    "--listen",
    "stdio://",
  ]);
});
