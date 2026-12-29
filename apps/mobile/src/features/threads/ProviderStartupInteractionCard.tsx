import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { ScrollView, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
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
  const gt = useGT();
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
  const respond = useAtomCommand(serverEnvironment.respondProviderStartupInteraction);
  const cancel = useAtomCommand(serverEnvironment.cancelProviderStartupInteraction);
  const [responding, setResponding] = useState(false);
  const interaction = AsyncResult.getOrElse(result, () => null);
  if (
    threadRef === null ||
    providerSessionId === null ||
    interaction === null ||
    interaction.terminal !== null ||
    (!interaction.awaiting && interaction.output.length === 0)
  )
    return null;
  const send = async (response: "accept" | "decline") => {
    setResponding(true);
    try {
      await respond({
        environmentId: threadRef.environmentId,
        input: { providerSessionId, response },
      });
    } finally {
      setResponding(false);
    }
  };
  const abandon = async () => {
    setResponding(true);
    try {
      await cancel({ environmentId: threadRef.environmentId, input: { providerSessionId } });
    } finally {
      setResponding(false);
    }
  };
  return (
    <View
      className={
        interaction.awaiting
          ? "mx-3.5 my-2 gap-2.5 rounded-xl border border-warning bg-card p-3"
          : "mx-3.5 my-2 gap-2.5 rounded-xl border border-border bg-card p-3"
      }
    >
      <AppText className="font-t3-bold text-sm text-foreground">{interaction.title}</AppText>
      {interaction.output ? (
        <ScrollView className="max-h-44" nestedScrollEnabled>
          <AppText className="font-mono text-xs text-muted-foreground">
            {interaction.output}
          </AppText>
        </ScrollView>
      ) : null}
      <View className="flex-row flex-wrap justify-end gap-2">
        <Button
          size="compact"
          tone="text"
          label={gt`Cancel`}
          disabled={!canOperate || responding}
          onPress={() => void abandon()}
        />
        {interaction.awaiting ? (
          <>
            <Button
              size="compact"
              tone="secondary"
              label={gt`Decline`}
              disabled={!canOperate || responding}
              onPress={() => void send("decline")}
            />
            <Button
              size="compact"
              tone="primary"
              label={gt`Continue`}
              disabled={!canOperate || responding}
              onPress={() => void send("accept")}
            />
          </>
        ) : null}
      </View>
    </View>
  );
}
