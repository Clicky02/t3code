import type { MantleSettings } from "../settings.ts";

/** Mantle clears the terminal between its two acknowledgement prompts. */
export function mantleLaunchEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return environment.TERM ? environment : { ...environment, TERM: "xterm-256color" };
}

/** Splits a shell-style argument string into argv tokens, supporting single/double quotes and backslash escapes. */
export function parseExtraArgs(raw: string): ReadonlyArray<string> {
  const args: string[] = [];
  let current = "";
  let inToken = false;
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === '"') {
        quote = null;
      } else if (ch === "\\" && i + 1 < raw.length) {
        const next = raw[i + 1]!;
        if (next === '"' || next === "\\" || next === "$" || next === "`") {
          current += next;
          i += 1;
        } else {
          current += ch;
        }
      } else {
        current += ch;
      }
      continue;
    }

    if (/\s/u.test(ch)) {
      if (inToken) {
        args.push(current);
        current = "";
        inToken = false;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }

    if (ch === "\\" && i + 1 < raw.length) {
      current += raw[i + 1]!;
      inToken = true;
      i += 1;
      continue;
    }

    current += ch;
    inToken = true;
  }

  if (inToken) {
    args.push(current);
  }

  return args;
}

/** `codex-mantle -y` bypasses both interactive acknowledgement banners. */
export function mantleSkipsAcknowledgements(settings: MantleSettings): boolean {
  return parseExtraArgs(settings.extraArgs).includes("-y");
}

export function mantleLaunchArgs(
  settings: MantleSettings,
  codexArgs: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return [
    ...(settings.awsProfile ? ["--profile", settings.awsProfile] : []),
    ...(settings.project ? ["--project", settings.project] : []),
    ...(settings.modelKey ? ["--model-key", settings.modelKey] : []),
    ...parseExtraArgs(settings.extraArgs),
    "app-server",
    ...codexArgs,
  ];
}
