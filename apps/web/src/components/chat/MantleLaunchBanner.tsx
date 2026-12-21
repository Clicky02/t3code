import { useAtomValue } from "@effect/atom-react";
import { type EnvironmentId, type ProviderSessionId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { ShieldQuestionIcon } from "lucide-react";
import { T } from "gt-react";
import { useState } from "react";

import {
  mantleLaunchGateAnswer,
  mantleLaunchGateCancel,
  mantleLaunchGateRead,
} from "~/state/mantleLaunchGate";
import { useAtomCommand } from "~/state/use-atom-command";
import { ComposerBanner } from "./ComposerBanner";
import { Button } from "../ui/button";

export function MantleLaunchBanner({
  environmentId,
  providerSessionId,
  canOperate,
}: {
  readonly environmentId: EnvironmentId;
  readonly providerSessionId: ProviderSessionId | null;
  readonly canOperate: boolean;
}) {
  const [responding, setResponding] = useState(false);
  const gate = useAtomValue(
    providerSessionId === null
      ? nullGateAtom
      : mantleLaunchGateRead({ environmentId, input: { providerSessionId } }),
  );
  const answer = useAtomCommand(mantleLaunchGateAnswer, { reportFailure: false });
  const cancel = useAtomCommand(mantleLaunchGateCancel, { reportFailure: false });
  const state = AsyncResult.getOrElse(gate, () => null);

  if (providerSessionId === null || state === null || state.awaiting === null) return null;

  const respond = async (decision: "y" | "n") => {
    setResponding(true);
    await answer({ environmentId, input: { providerSessionId, answer: decision } });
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
            <span aria-live="polite">Mantle</span>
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
            <Button
              size="xs"
              disabled={!canOperate || responding}
              onClick={() => respond("n")}
            >
              <T>Decline</T>
            </Button>
            <Button
              size="xs"
              disabled={!canOperate || responding}
              onClick={() => respond("y")}
            >
              <T>Continue</T>
            </Button>
          </ComposerBanner.Actions>
        </ComposerBanner.Row>
        <ComposerBanner.Children>
          <ComposerBanner.Scroll>
            <div className="max-h-56 overflow-auto whitespace-pre-wrap wrap-anywhere px-2 pb-2 text-sm text-muted-foreground">
              {state.output}
            </div>
          </ComposerBanner.Scroll>
        </ComposerBanner.Children>
      </ComposerBanner.Root>
    </ComposerBanner.Attachment>
  );
}

const nullGateAtom = Atom.make(AsyncResult.success(null));
