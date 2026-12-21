/** Separates Mantle's launcher notices from Codex's newline-delimited JSON-RPC stream. */
export class MantleTransport {
  #preamble = "";
  #confirmationOutput = "";
  #decoder = new TextDecoder();
  #encoder = new TextEncoder();
  #protocolStarted = false;

  get awaitingConfirmation(): boolean {
    return (
      !this.#protocolStarted && this.#confirmationOutput.includes("Do you wish to continue? (y/n):")
    );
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
