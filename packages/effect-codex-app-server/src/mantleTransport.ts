/**
 * Separates Mantle's human-readable launcher preamble from Codex's newline-delimited JSON-RPC.
 * The caller advances the gate only after it has sent each explicit acknowledgement, so JSON
 * bytes arriving in the same chunk as the final prompt are retained exactly once.
 */
export class MantleTransport {
  #preamble = "";
  #decoder = new TextDecoder();
  #encoder = new TextEncoder();
  #protocolStarted = false;

  get preamble(): string {
    return this.#preamble;
  }

  get awaitingConfirmation(): boolean {
    return !this.#protocolStarted && this.#preamble.includes("Do you wish to continue? (y/n):");
  }

  acceptConfirmation(): void {
    if (!this.awaitingConfirmation) throw new Error("Mantle is not awaiting a confirmation.");
    this.#preamble = "";
  }

  push(chunk: Uint8Array): Uint8Array {
    if (this.#protocolStarted) return chunk;
    const text = this.#decoder.decode(chunk, { stream: true });
    this.#preamble += text;
    // Mantle's notices are optional and its prompt count is launcher-defined. Once Codex starts,
    // let JSON-RPC through even when the launcher showed fewer (or no) notices.
    const protocolBoundary = /(^|[\r\n])\{"/u.exec(this.#preamble);
    if (protocolBoundary !== null) {
      this.#protocolStarted = true;
      const protocol = this.#preamble.slice(protocolBoundary.index + protocolBoundary[1]!.length);
      this.#preamble = "";
      return this.#encoder.encode(protocol);
    }
    return new Uint8Array();
  }
}
