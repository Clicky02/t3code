import type { MantleSettings } from "../settings.ts";

export function mantleLaunchArgs(
  settings: MantleSettings,
  codexArgs: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return [
    ...(settings.awsProfile ? ["--profile", settings.awsProfile] : []),
    ...(settings.project ? ["--project", settings.project] : []),
    ...(settings.modelKey ? ["--model-key", settings.modelKey] : []),
    "app-server",
    ...codexArgs,
  ];
}
