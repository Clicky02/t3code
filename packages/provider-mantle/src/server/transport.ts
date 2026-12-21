const ANSI_ESCAPE_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/gu;

const CONFIRMATION_PROMPT_RE =
  /(?:do you (?:wish|want) to continue|continue|proceed|confirm)\b[^\r\n]*?(?:\(\s*[yn]\s*\/\s*[yn]\s*\)|\[\s*[yn]\s*\/\s*[yn]\s*\]|\(\s*yes\s*\/\s*no\s*\)|\[\s*yes\s*\/\s*no\s*\])\s*:?\s*$|\(\s*[yn]\s*\/\s*[yn]\s*\)\s*:?\s*$|\[\s*[yn]\s*\/\s*[yn]\s*\]\s*:?\s*$|\(\s*yes\s*\/\s*no\s*\)\s*:?\s*$|\[\s*yes\s*\/\s*no\s*\]\s*:?\s*$/iu;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_ESCAPE_RE, "");
}

/** Separates Mantle's launcher notices from Codex's newline-delimited JSON-RPC stream. */
export class MantleTransport {
  #preamble = "";
  #confirmationOutput = "";
  #decoder = new TextDecoder();
  #encoder = new TextEncoder();
  #protocolStarted = false;

  get awaitingConfirmation(): boolean {
    if (this.#protocolStarted) return false;
    const cleaned = stripAnsi(this.#confirmationOutput);
    return CONFIRMATION_PROMPT_RE.test(cleaned);
  }

  get preamble(): string {
    return this.#preamble;
  }

  acceptConfirmation(): void {
    if (!this.awaitingConfirmation) throw new Error("Mantle is not awaiting a confirmation.");
    this.#confirmationOutput = "";
  }

  /** Mantle writes its interactive launcher prompt to stderr on some installations. */
  observeLauncherDiagnostics(chunk: string): void {
    if (!this.#protocolStarted) this.#confirmationOutput += chunk;
  }

  push(chunk: Uint8Array): Uint8Array {
    if (this.#protocolStarted) return chunk;
    const text = this.#decoder.decode(chunk, { stream: true });
    this.#preamble += text;
    this.#confirmationOutput += text;
    const boundary = /(^|[\r\n])\{"(?:jsonrpc|id|method|result|error)"/u.exec(this.#preamble);
    if (boundary === null) return new Uint8Array();
    this.#protocolStarted = true;
    const protocol = this.#preamble.slice(boundary.index + boundary[1]!.length);
    this.#preamble = "";
    return this.#encoder.encode(protocol);
  }
}
