import { expect, it } from "@effect/vitest";
import { mantleLaunchArgs, mantleLaunchEnvironment } from "./mantleLaunchArgs.ts";

it("uses only documented Mantle flags before app-server", () => {
  expect(
    mantleLaunchArgs(
      { awsProfile: " engineering ", project: "atlas", modelKey: "prod", skipAcknowledgements: false },
      ["--experimental", "--stdio"],
    ),
  ).toEqual([
    "--profile",
    "engineering",
    "--project",
    "atlas",
    "--model-key",
    "prod",
    "app-server",
    "--experimental",
    "--stdio",
  ]);
});

it("adds app-server exactly once before normal Codex arguments", () => {
  expect(mantleLaunchArgs({ awsProfile: "", project: "", modelKey: "", skipAcknowledgements: false }, ["-c", "x=1"])).toEqual(
    ["app-server", "-c", "x=1"],
  );
});

it("passes -y before app-server when acknowledgements are disabled", () => {
  expect(
    mantleLaunchArgs(
      { awsProfile: "", project: "", modelKey: "", skipAcknowledgements: true },
      ["--experimental"],
    ),
  ).toEqual(["-y", "app-server", "--experimental"]);
});

it("gives Mantle a terminal type when T3 launches it without one", () => {
  expect(mantleLaunchEnvironment({ TERM: "dumb", PROJECT: "atlas" })).toEqual({
    TERM: "xterm-256color",
    PROJECT: "atlas",
  });
  expect(mantleLaunchEnvironment({ PROJECT: "atlas" })).toEqual({
    TERM: "xterm-256color",
    PROJECT: "atlas",
  });
  expect(mantleLaunchEnvironment({ TERM: "", PROJECT: "atlas" })).toEqual({
    TERM: "xterm-256color",
    PROJECT: "atlas",
  });
  const terminalEnvironment = { TERM: "screen-256color", PROJECT: "atlas" };
  expect(mantleLaunchEnvironment(terminalEnvironment)).toBe(terminalEnvironment);
});
