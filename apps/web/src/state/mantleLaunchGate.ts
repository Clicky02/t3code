import { WS_METHODS } from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const mantleLaunchGateRead = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:mantle-launch-gate:read",
  tag: WS_METHODS.mantleLaunchGateRead,
  staleTimeMs: 500,
  idleTtlMs: 60_000,
  refreshIntervalMs: 750,
});

export const mantleLaunchGateAnswer = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mantle-launch-gate:answer",
  tag: WS_METHODS.mantleLaunchGateAnswer,
});

export const mantleLaunchGateCancel = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mantle-launch-gate:cancel",
  tag: WS_METHODS.mantleLaunchGateCancel,
});
