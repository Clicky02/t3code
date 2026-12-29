import { TextGenerationError } from "@t3tools/contracts/git";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { CodexSettings } from "@t3tools/contracts/settings";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderDriverBoundary from "@t3tools/provider-core/server/driverBoundary";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@t3tools/provider-core/server/snapshotSettings";
import { type ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import { MantleSettings } from "@t3tools/provider-mantle/settings";
import { openMantleAppServerClient } from "@t3tools/provider-mantle/server/client";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import {
  CodexAppServerClientFactory,
  type CodexAdapterDriverEnv,
} from "../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import { createCodexAdapter } from "../../orchestration-v2/Adapters/CodexAdapter.ts";
import { codexAppServerArgs } from "../codexLaunchArgs.ts";
import { checkCodexProviderStatus } from "../CodexProvider.ts";
import { ProviderDriverError } from "../Errors.ts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as PtyAdapter from "@t3tools/shared/PtyAdapter";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import * as ProviderStartupInteractions from "@t3tools/provider-core/server/ProviderStartupInteractions";

const DRIVER = ProviderDriverKind.make("mantle");
const decodeSettings = Schema.decodeSync(MantleSettings);
const decodeCodexSettings = Schema.decodeSync(CodexSettings);
const MAINTENANCE = makeManualOnlyProviderMaintenanceCapabilities({
  provider: DRIVER,
  packageName: null,
});

const unsupportedTextGeneration: ProviderTextGeneration = (() => {
  const unavailable = (operation: string) =>
    Effect.fail(
      new TextGenerationError({ operation, detail: "Mantle text generation requires a turn." }),
    );
  return {
    generateCommitMessage: () => unavailable("generateCommitMessage"),
    generatePrContent: () => unavailable("generatePrContent"),
    generateBranchName: () => unavailable("generateBranchName"),
    generateThreadTitle: () => unavailable("generateThreadTitle"),
    generateReviewGuide: () => unavailable("generateReviewGuide"),
    generateTranscriptionPostProcessing: () => unavailable("generateTranscriptionPostProcessing"),
  };
})();

export type MantleDriverEnv =
  | CodexAdapterDriverEnv
  | ChildProcessSpawner.ChildProcessSpawner
  | FileSystem.FileSystem
  | Path.Path
  | ProviderHost.ProviderHost
  | PtyAdapter.PtyAdapter
  | ProviderStartupInteractions.ProviderStartupInteractions;

export const MantleDriver: ProviderDriver<MantleSettings, MantleDriverEnv> = {
  driverKind: DRIVER,
  // Mantle is a local launcher whose notices require explicit consent, so it is never a default.
  metadata: { displayName: "Mantle", supportsMultipleInstances: true, hasDefaultInstance: false },
  configSchema: MantleSettings,
  defaultConfig: (): MantleSettings => decodeSettings({}),
  create: Effect.fn("MantleDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    config,
  }) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const scope = yield* Scope.Scope;
    const interactions = yield* ProviderStartupInteractions.ProviderStartupInteractions;
    const pty = yield* PtyAdapter.PtyAdapter;
    const processEnvironment = yield* mergeProviderInstanceEnvironment(
      environment,
      yield* HostProcess.Environment,
    );
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: DRIVER,
      instanceId,
    });
    const stamp = withInstanceIdentity({
      instanceId,
      driverKind: DRIVER,
      displayName,
      accentColor,
      continuationGroupKey: continuationIdentity.continuationKey,
    });
    const snapshotSettings = yield* makeProviderSnapshotSettingsSource({ ...config, enabled });
    const snapshotFor = Effect.fn("MantleDriver.snapshot")(function* () {
      // Never probe the interactive launcher. Mantle delegates the app-server protocol to this
      // configured Codex executable, which is the only passive source for its status and models.
      const snapshot = yield* checkCodexProviderStatus(
        decodeCodexSettings({ binaryPath: config.binaryPath, enabled }),
        undefined,
        processEnvironment,
      ).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
        Effect.provideService(Scope.Scope, scope),
      );
      return stamp({ ...snapshot, displayName: "Mantle" });
    });
    const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<MantleSettings>>({
      resolveMaintenance: () => Effect.succeed(MAINTENANCE),
      getSettings: snapshotSettings.getSettings,
      streamSettings: snapshotSettings.streamSettings,
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      initialSnapshot: () => snapshotFor().pipe(Effect.orDie),
      checkProvider: snapshotFor(),
      refreshOnInterval: false,
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER,
            instanceId,
            detail: "Failed to build Mantle snapshot.",
            cause,
          }),
      ),
    );
    const factory = CodexAppServerClientFactory.of({
      open: Effect.fn("MantleDriver.openAppServer")(function* (input) {
        return yield* openMantleAppServerClient({
          settings: config,
          providerSessionId: input.providerSessionId,
          cwd: input.runtimePolicy.cwd ?? process.cwd(),
          // ChildProcessSpawner previously overlaid this runtime environment on the host process.
          // PTYs receive an exact environment, so preserve that inheritance explicitly.
          environment: { ...processEnvironment, ...input.environment },
          codexArgs: codexAppServerArgs().slice(1),
        }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.provideService(
            ProviderStartupInteractions.ProviderStartupInteractions,
            interactions,
          ),
          Effect.provideService(PtyAdapter.PtyAdapter, pty),
          Effect.mapError(
            (cause) =>
              new ProviderAdapter.ProviderAdapterOpenSessionError({
                driver: DRIVER,
                providerSessionId: input.providerSessionId,
                cause,
              }),
          ),
        );
      }),
    });
    const rawAdapter = yield* createCodexAdapter({
      instanceId,
      displayName,
      accentColor,
      environment,
      enabled,
      config: decodeCodexSettings({ binaryPath: config.binaryPath }),
    }).pipe(
      Effect.provideService(CodexAppServerClientFactory, factory),
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER,
            instanceId,
            detail: "Failed to build Mantle app-server adapter.",
            cause,
          }),
      ),
    );
    return {
      instanceId,
      driverKind: DRIVER,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      snapshot,
      orchestrationAdapter: ProviderDriverBoundary.withProviderDriverBoundary(rawAdapter, DRIVER),
      textGeneration: unsupportedTextGeneration,
    } satisfies ProviderInstance;
  }),
};
