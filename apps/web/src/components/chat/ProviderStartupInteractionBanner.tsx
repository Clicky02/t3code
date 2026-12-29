import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProviderSessionId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { ShieldQuestionIcon } from "lucide-react";
import { T } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { ComposerBanner } from "./ComposerBanner";

const emptyInteractionAtom = Atom.make(AsyncResult.success(null));

export function ProviderStartupInteractionBanner({
  environmentId,
  providerSessionId,
  canOperate,
}: {
  readonly environmentId: EnvironmentId;
  readonly providerSessionId: ProviderSessionId | null;
  readonly canOperate: boolean;
}) {
  const [responding, setResponding] = useState(false);
  const outputRef = useRef<HTMLDivElement | null>(null);
  const result = useAtomValue(
    providerSessionId === null
      ? emptyInteractionAtom
      : serverEnvironment.providerStartupInteraction({
          environmentId,
          input: { providerSessionId },
        }),
  );
  const respond = useAtomCommand(serverEnvironment.respondProviderStartupInteraction);
  const cancel = useAtomCommand(serverEnvironment.cancelProviderStartupInteraction);
  const interaction = AsyncResult.getOrElse(result, () => null);
  const output = interaction?.output ?? "";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keep streaming terminal output scrolled to the latest line
  useEffect(() => {
    const element = outputRef.current;
    if (output.length > 0 && element) element.scrollTop = element.scrollHeight;
  }, [output]);

  if (
    providerSessionId === null ||
    interaction === null ||
    interaction.terminal !== null ||
    (!interaction.awaiting && interaction.output.length === 0)
  )
    return null;

  const send = async (response: "accept" | "decline") => {
    setResponding(true);
    try {
      await respond({ environmentId, input: { providerSessionId, response } });
    } finally {
      setResponding(false);
    }
  };
  const abandon = async () => {
    setResponding(true);
    try {
      await cancel({ environmentId, input: { providerSessionId } });
    } finally {
      setResponding(false);
    }
  };

  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root variant={interaction.awaiting ? "warning" : "info"}>
        <ComposerBanner.Row layout="approval">
          <ComposerBanner.Icon>
            <ShieldQuestionIcon />
          </ComposerBanner.Icon>
          <ComposerBanner.Content>
            <span aria-live="polite">{interaction.title}</span>
          </ComposerBanner.Content>
          <ComposerBanner.Actions>
            <Button
              size="xs"
              variant="ghost"
              disabled={!canOperate || responding}
              onClick={abandon}
            >
              <T>Cancel</T>
            </Button>
            {interaction.awaiting ? (
              <>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!canOperate || responding}
                  onClick={() => send("decline")}
                >
                  <T>Decline</T>
                </Button>
                <Button
                  size="xs"
                  disabled={!canOperate || responding}
                  onClick={() => send("accept")}
                >
                  <T>Continue</T>
                </Button>
              </>
            ) : null}
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
        {interaction.output ? (
          <ComposerBanner.Children>
            <ComposerBanner.Scroll>
              <div
                ref={outputRef}
                className="max-h-56 overflow-auto whitespace-pre-wrap wrap-anywhere px-2 pb-2 font-mono text-xs text-muted-foreground"
              >
                {interaction.output}
              </div>
            </ComposerBanner.Scroll>
          </ComposerBanner.Children>
        ) : null}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
