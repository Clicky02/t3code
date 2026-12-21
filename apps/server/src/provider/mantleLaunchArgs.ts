import type { MantleSettings } from "@t3tools/contracts";

/** The launcher owns its policy flags; never synthesize or append acknowledgement flags here. */
export function mantleLaunchArgs(
  settings: Pick<MantleSettings, "awsProfile" | "project" | "modelKey" | "skipAcknowledgements">,
  codexArgs: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const args: Array<string> = [];
  if (settings.awsProfile.trim()) args.push("--profile", settings.awsProfile.trim());
  if (settings.project.trim()) args.push("--project", settings.project.trim());
  if (settings.modelKey.trim()) args.push("--model-key", settings.modelKey.trim());
  if (settings.skipAcknowledgements) args.push("-y");
  return [...args, "app-server", ...codexArgs];
}

/** Mantle clears its cost notice after the first acknowledgement, which needs a usable TERM. */
export function mantleLaunchEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return environment.TERM === undefined || environment.TERM === "" || environment.TERM === "dumb"
    ? { ...environment, TERM: "xterm-256color" }
    : environment;
}
