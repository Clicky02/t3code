import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ProviderSessionId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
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
  if (
    props.providerSessionId === null ||
    interaction === null ||
    interaction.terminal !== null ||
    (!interaction.awaiting && interaction.output.length === 0)
  )
    return null;
  const providerSessionId = props.providerSessionId;
  const submit = async (response: "accept" | "decline") => {
    setResponding(true);
    try {
      await runAtomCommand(appAtomRegistry, serverEnvironment.respondProviderStartupInteraction, {
        environmentId: props.threadRef.environmentId,
        input: { providerSessionId, response },
      });
    } finally {
      setResponding(false);
    }
  };
  const abandon = async () => {
    setResponding(true);
    try {
      await runAtomCommand(appAtomRegistry, serverEnvironment.cancelProviderStartupInteraction, {
        environmentId: props.threadRef.environmentId,
        input: { providerSessionId },
      });
    } finally {
      setResponding(false);
    }
  };
  const titleColor = interaction.awaiting ? theme.warningForeground : theme.foreground;
  return (
    <View
      style={{
        background: interaction.awaiting ? theme.warningBackground : theme.card,
        borderColor: interaction.awaiting ? theme.warningBorder : theme.border,
        cornerRadius: 12,
      }}
      layout={{ borderWidth: 1, gap: 8, padding: 12 }}
    >
      <Text fontWeight="bold" color={titleColor}>
        {interaction.title}
      </Text>
      {interaction.output ? (
        <ScrollView
          contentInsetAdjustmentBehavior="never"
          isNestedScrollingEnabled
          layout={{ maxHeight: 180 }}
        >
          <ScrollViewContent>
            <Text fontSize={12} color={theme.secondary}>
              {interaction.output}
            </Text>
          </ScrollViewContent>
        </ScrollView>
      ) : null}
      <View layout={{ flexDirection: "row", gap: 8, justifyContent: "flex-end" }}>
        <Button
          compact
          tone="text"
          label={m(msg("Cancel"))}
          disabled={!canOperate || responding}
          onPress={() => void abandon()}
        />
        {interaction.awaiting ? (
          <>
            <Button
              compact
              tone="secondary"
              label={m(msg("Decline"))}
              disabled={!canOperate || responding}
              onPress={() => void submit("decline")}
            />
            <Button
              compact
              tone="primary"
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
