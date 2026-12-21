import { useAtomValue } from "@effect/atom-react";
import { type EnvironmentId, type ProviderSessionId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { ShieldQuestionIcon } from "lucide-react";
import { T } from "gt-react";
import { useState } from "react";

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
  const result = useAtomValue(
    providerSessionId === null
      ? emptyInteractionAtom
      : serverEnvironment.providerStartupInteraction({
          environmentId,
          input: { providerSessionId },
        }),
  );
  const respond = useAtomCommand(serverEnvironment.respondProviderStartupInteraction, {
    reportFailure: false,
  });
  const cancel = useAtomCommand(serverEnvironment.cancelProviderStartupInteraction, {
    reportFailure: false,
  });
  const interaction = AsyncResult.getOrElse(result, () => null);

  if (providerSessionId === null || interaction === null || interaction.terminal !== null)
    return null;

  const send = async (response: "accept" | "decline") => {
    setResponding(true);
    await respond({ environmentId, input: { providerSessionId, response } });
    setResponding(false);
  };
  const abandon = async () => {
    setResponding(true);
    await cancel({ environmentId, input: { providerSessionId } });
    setResponding(false);
  };

  return (
    <ComposerBanner.Attachment>
      <ComposerBanner.Root variant="warning">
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
              <div className="max-h-56 overflow-auto whitespace-pre-wrap wrap-anywhere px-2 pb-2 text-sm text-muted-foreground">
                {interaction.output}
              </div>
            </ComposerBanner.Scroll>
          </ComposerBanner.Children>
        ) : null}
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}
