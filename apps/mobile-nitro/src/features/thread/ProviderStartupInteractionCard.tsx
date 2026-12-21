import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type ProviderSessionId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult, Atom } from "effect/reactivity";
import { msg } from "gt-i18n";
import { useState } from "react";
import { ScrollView, ScrollViewContent, Text, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { serverEnvironment, useEnvironmentScope } from "../../state/server.ts";
import { Button } from "../../ui/Button.tsx";
import { useTheme } from "../../ui/theme.ts";

const emptyInteractionAtom = Atom.make(AsyncResult.success(null));

export function ProviderStartupInteractionCard(props: {
  readonly threadRef: ScopedThreadRef;
  readonly providerSessionId: ProviderSessionId | null;
}) {
  const m = useMessages();
  const theme = useTheme();
  const canOperate = useEnvironmentScope(
    props.threadRef.environmentId,
    AuthOrchestrationOperateScope,
  );
  const result = useAtomValue(
    props.providerSessionId === null
      ? emptyInteractionAtom
      : serverEnvironment.providerStartupInteraction({
          environmentId: props.threadRef.environmentId,
          input: { providerSessionId: props.providerSessionId },
        }),
  );
  const [responding, setResponding] = useState(false);
  const interaction = AsyncResult.getOrElse(result, () => null);
  if (props.providerSessionId === null || interaction === null || interaction.terminal !== null)
    return null;
  const providerSessionId = props.providerSessionId;
  const submit = async (response: "accept" | "decline") => {
    setResponding(true);
    await runAtomCommand(appAtomRegistry, serverEnvironment.respondProviderStartupInteraction, {
      environmentId: props.threadRef.environmentId,
      input: { providerSessionId, response },
    });
    setResponding(false);
  };
  const abandon = async () => {
    setResponding(true);
    await runAtomCommand(appAtomRegistry, serverEnvironment.cancelProviderStartupInteraction, {
      environmentId: props.threadRef.environmentId,
      input: { providerSessionId },
    });
    setResponding(false);
  };
  return (
    <View style={{ background: theme.warning, cornerRadius: 12 }} layout={{ gap: 8, padding: 12 }}>
      <Text fontWeight="bold" color={theme.foreground}>
        {interaction.title}
      </Text>
      {interaction.output ? (
        <ScrollView
          contentInsetAdjustmentBehavior="never"
          isNestedScrollingEnabled
          layout={{ maxHeight: 180 }}
        >
          <ScrollViewContent>
            <Text color={theme.foreground}>{interaction.output}</Text>
          </ScrollViewContent>
        </ScrollView>
      ) : null}
      <View layout={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
        <Button
          label={m(msg("Cancel"))}
          disabled={!canOperate || responding}
          onPress={() => void abandon()}
        />
        {interaction.awaiting ? (
          <>
            <Button
              label={m(msg("Decline"))}
              disabled={!canOperate || responding}
              onPress={() => void submit("decline")}
            />
            <Button
              label={m(msg("Continue"))}
              disabled={!canOperate || responding}
              onPress={() => void submit("accept")}
            />
          </>
        ) : null}
      </View>
    </View>
  );
}
