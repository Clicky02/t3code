// Shared with the client settings form; keep schema code browser-safe.
import { TrimmedString } from "@t3tools/contracts/baseSchemas";
import { makeBinaryPathSetting, makeProviderSettingsSchema } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const MantleSettings = makeProviderSettingsSchema(
  {
    enabled: Schema.Boolean.pipe(
      Schema.withDecodingDefault(Effect.succeed(false)),
      Schema.annotateKey({ providerSettingsForm: { hidden: true } }),
    ),
    launcherPath: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("codex-mantle.sh")),
      Schema.annotateKey({
        title: "Launcher path",
        description: "Path to the Mantle launcher used for new app-server sessions.",
        providerSettingsForm: { placeholder: "codex-mantle.sh", clearWhenEmpty: "omit" },
      }),
    ),
    binaryPath: makeBinaryPathSetting("codex").pipe(
      Schema.annotateKey({
        title: "Codex binary path",
        description: "Codex executable used for passive status and model discovery.",
        providerSettingsForm: { placeholder: "codex", clearWhenEmpty: "omit" },
      }),
    ),
    awsProfile: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "AWS profile",
        description: "Optional AWS profile passed to Mantle.",
        providerSettingsForm: { clearWhenEmpty: "omit" },
      }),
    ),
    project: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Mantle project",
        description: "Optional Mantle project passed to the launcher.",
        providerSettingsForm: { clearWhenEmpty: "omit" },
      }),
    ),
    modelKey: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Model key",
        description: "Optional Mantle model key passed to the launcher.",
        providerSettingsForm: { clearWhenEmpty: "omit" },
      }),
    ),
    extraArgs: TrimmedString.pipe(
      Schema.withDecodingDefault(Effect.succeed("")),
      Schema.annotateKey({
        title: "Extra CLI args",
        description:
          "Optional additional CLI arguments passed to the Mantle launcher (shell-style quoting supported).",
        providerSettingsForm: {
          placeholder: "--region us-east-1",
          clearWhenEmpty: "omit",
        },
      }),
    ),
  },
  { order: ["launcherPath", "binaryPath", "awsProfile", "project", "modelKey", "extraArgs"] },
);
export type MantleSettings = typeof MantleSettings.Type;
