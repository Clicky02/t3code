import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { defineProviderClient } from "@t3tools/provider-core/client";

import { MantleSettings } from "./settings.ts";

export const mantleClient = defineProviderClient({
  driverKind: ProviderDriverKind.make("mantle"),
  label: "Mantle",
  modelFamilies: ["GPT-", "GPT "],
  settingsSchema: MantleSettings,
});
