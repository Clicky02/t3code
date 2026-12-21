import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope, type ScopedThreadRef } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { T } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useQuietThreadStructure } from "../../state/use-thread-detail";

const emptyInteractionAtom = Atom.make(AsyncResult.success(null));

export function ProviderStartupInteractionCard({
  threadRef,
}: {
  readonly threadRef: ScopedThreadRef | null;
}) {
  const structure = useQuietThreadStructure(threadRef);
  const providerSessionId =
    structure?.projection.providerThreads.find(
      (providerThread) => providerThread.appThreadId === threadRef?.threadId,
    )?.providerSessionId ?? null;
  const canOperate = useEnvironmentScope(
    threadRef?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const result = useAtomValue(
    threadRef === null || providerSessionId === null
      ? emptyInteractionAtom
      : serverEnvironment.providerStartupInteraction({
          environmentId: threadRef.environmentId,
          input: { providerSessionId },
        }),
  );
  const respond = useAtomCommand(serverEnvironment.respondProviderStartupInteraction, {
    reportFailure: false,
  });
  const cancel = useAtomCommand(serverEnvironment.cancelProviderStartupInteraction, {
    reportFailure: false,
  });
  const [responding, setResponding] = useState(false);
  const interaction = AsyncResult.getOrElse(result, () => null);
  if (
    threadRef === null ||
    providerSessionId === null ||
    interaction === null ||
    interaction.terminal !== null
  )
    return null;
  const send = async (response: "accept" | "decline") => {
    setResponding(true);
    await respond({
      environmentId: threadRef.environmentId,
      input: { providerSessionId, response },
    });
    setResponding(false);
  };
  const abandon = async () => {
    setResponding(true);
    await cancel({ environmentId: threadRef.environmentId, input: { providerSessionId } });
    setResponding(false);
  };
  return (
    <View className="mx-3.5 my-2 gap-2 rounded-xl border border-warning p-3">
      <AppText className="font-t3-bold text-sm text-foreground">{interaction.title}</AppText>
      {interaction.output ? (
        <AppText className="text-sm text-muted-foreground">{interaction.output}</AppText>
      ) : null}
      <View className="flex-row justify-end gap-2">
        <Pressable disabled={!canOperate || responding} onPress={() => void abandon()}>
          <AppText>
            <T>Cancel</T>
          </AppText>
        </Pressable>
        {interaction.awaiting ? (
          <>
            <Pressable disabled={!canOperate || responding} onPress={() => void send("decline")}>
              <AppText>
                <T>Decline</T>
              </AppText>
            </Pressable>
            <Pressable disabled={!canOperate || responding} onPress={() => void send("accept")}>
              <AppText>
                <T>Continue</T>
              </AppText>
            </Pressable>
          </>
        ) : null}
      </View>
    </View>
  );
}
