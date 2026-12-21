import { CodexSettings, MantleSettings, ProviderDriverKind, TextGenerationError } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as CodexAdapterV2 from "../../orchestration-v2/Adapters/CodexAdapterV2.ts";
import * as MantleAppServerClient from "../MantleAppServerClient.ts";
import * as MantleLaunchGate from "../MantleLaunchGate.ts";
import { codexAppServerArgs } from "../codexLaunchArgs.ts";
import { applyCodexModelCatalog } from "../codexModelCatalog.ts";
import { checkCodexProviderStatus } from "../CodexProvider.ts";
import { ProviderDriverError } from "../Errors.ts";
import * as ModelCatalog from "@t3tools/provider-core/server/ModelCatalog";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as ProviderDriverBoundary from "@t3tools/provider-core/server/driverBoundary";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@t3tools/provider-core/server/snapshotSettings";
import { buildServerProvider } from "@t3tools/provider-core/server/snapshotProbe";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import * as HostProcess from "@t3tools/shared/HostProcess";

const DRIVER = ProviderDriverKind.make("mantle");
const decodeSettings = Schema.decodeSync(MantleSettings);
const decodeCodexSettings = Schema.decodeSync(CodexSettings);
const MAINTENANCE = makeManualOnlyProviderMaintenanceCapabilities({ provider: DRIVER, packageName: null });

const unsupportedTextGeneration: ProviderTextGeneration = (() => {
  const unavailable = (operation: string) =>
    Effect.fail(new TextGenerationError({ operation, detail: "Mantle text generation requires a turn." }));
  return {
    generateCommitMessage: () => unavailable("generateCommitMessage"),
    generatePrContent: () => unavailable("generatePrContent"),
    generateBranchName: () => unavailable("generateBranchName"),
    generateThreadTitle: () => unavailable("generateThreadTitle"),
    generateReviewGuide: () => unavailable("generateReviewGuide"),
    generateTranscriptionPostProcessing: () => unavailable("generateTranscriptionPostProcessing"),
  };
})();

const presentation = { displayName: "Mantle", showInteractionModeToggle: true, reportsContextWindow: true } as const;

export type MantleDriverEnv =
  | CodexAdapterV2.CodexAdapterV2DriverEnv
  | ChildProcessSpawner.ChildProcessSpawner
  | MantleLaunchGate.MantleLaunchGate
  | ModelCatalog.ModelCatalog
  | FileSystem.FileSystem
  | Path.Path
  | ProviderHost.ProviderHost;

export const MantleDriver: ProviderDriver<MantleSettings, MantleDriverEnv> = {
  driverKind: DRIVER,
  // Mantle is an opt-in local launcher. Do not construct it on every server boot before a person
  // has explicitly added an instance in Settings.
  metadata: { displayName: "Mantle", supportsMultipleInstances: true, hasDefaultInstance: false },
  configSchema: MantleSettings,
  defaultConfig: (): MantleSettings => decodeSettings({}),
  create: Effect.fn("MantleDriver.create")(function* ({ instanceId, displayName, accentColor, environment, enabled, config }) {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const gate = yield* MantleLaunchGate.MantleLaunchGate;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const processEnvironment = yield* mergeProviderInstanceEnvironment(environment, yield* HostProcess.Environment);
    const continuationIdentity = defaultProviderContinuationIdentity({ driverKind: DRIVER, instanceId });
    const stamp = withInstanceIdentity({ instanceId, driverKind: DRIVER, displayName, accentColor, continuationGroupKey: continuationIdentity.continuationKey });
    const snapshotSettings = yield* makeProviderSnapshotSettingsSource({ ...config, enabled });
    const catalog = yield* ModelCatalog.ModelCatalog;
    // Probing the launcher would invoke its interactive policy flow. Probe Codex directly instead:
    // it reads the same CODEX_HOME configuration and supplies the actual configured model catalog.
    const snapshotFor = Effect.fn("MantleDriver.snapshot")(function* () {
      const codexSnapshot = yield* checkCodexProviderStatus(
        decodeCodexSettings({ binaryPath: config.binaryPath, enabled }),
        undefined,
        processEnvironment,
      ).pipe(
        Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
        Effect.provideService(FileSystem.FileSystem, fileSystem),
        Effect.provideService(Path.Path, path),
        Effect.catch((cause) =>
          DateTime.now.pipe(
            Effect.map((now) =>
              buildServerProvider({
                presentation,
                enabled,
                checkedAt: DateTime.formatIso(now),
                models: [],
                skills: [],
                probe: {
                  installed: false,
                  version: null,
                  status: "error",
                  auth: { status: "unknown" },
                  message: `Could not inspect Codex for Mantle: ${cause.message}.`,
                },
              }),
            ),
          ),
        ),
      );
      return stamp(
        applyCodexModelCatalog(
          {
            ...codexSnapshot,
            displayName: presentation.displayName,
            showInteractionModeToggle: presentation.showInteractionModeToggle,
            reportsContextWindow: presentation.reportsContextWindow,
          },
          yield* catalog.current(ProviderDriverKind.make("codex")),
        ),
      );
    });
    const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<MantleSettings>>({
      resolveMaintenance: () => Effect.succeed(MAINTENANCE),
      getSettings: snapshotSettings.getSettings,
      streamSettings: snapshotSettings.streamSettings,
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      initialSnapshot: () => snapshotFor(),
      checkProvider: snapshotFor(),
      refreshOnInterval: false,
    }).pipe(Effect.mapError((cause) => new ProviderDriverError({ driver: DRIVER, instanceId, detail: "Failed to build Mantle snapshot.", cause })));

    const codexSettings = decodeCodexSettings({ binaryPath: config.launcherPath, launchArgs: "" });
    const mantleFactory = CodexAdapterV2.CodexAppServerClientFactory.of({
      open: Effect.fn("MantleDriver.openAppServer")(function* (input) {
        return yield* (
        MantleAppServerClient.openMantleAppServerClient({
          settings: config,
          providerSessionId: input.providerSessionId,
          cwd: input.runtimePolicy.cwd ?? process.cwd(),
          environment: input.environment,
          // mantleLaunchArgs inserts the app-server subcommand before these Codex-only arguments.
          codexArgs: codexAppServerArgs().slice(1),
        }).pipe(
          Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
          Effect.provideService(MantleLaunchGate.MantleLaunchGate, gate),
          Effect.mapError((cause) => new ProviderAdapter.ProviderAdapterOpenSessionError({ driver: DRIVER, providerSessionId: input.providerSessionId, cause })),
        )
      );
      }),
    });
    const rawAdapter = yield* CodexAdapterV2.createCodexAdapterV2({ instanceId, displayName, accentColor, environment, enabled, config: codexSettings }, {
      onInitialized: (providerSessionId) => gate.ready(providerSessionId),
    }).pipe(
      Effect.provideService(CodexAdapterV2.CodexAppServerClientFactory, mantleFactory),
      Effect.mapError((cause) => new ProviderDriverError({ driver: DRIVER, instanceId, detail: "Failed to build Mantle app-server adapter.", cause })),
    );
    const adapter = ProviderDriverBoundary.withProviderDriverBoundary(rawAdapter, DRIVER);
    const mantleAdapter = ProviderAdapter.ProviderAdapterV2.of({
      ...adapter,
      initialProviderSession: Effect.fn("MantleDriver.initialProviderSession")(function* (input) {
        const now = yield* DateTime.now;
        return {
          id: input.providerSessionId,
          driver: DRIVER,
          providerInstanceId: instanceId,
          status: "starting",
          cwd: input.runtimePolicy.cwd ?? process.cwd(),
          model: input.modelSelection.model,
          capabilities: CodexAdapterV2.CodexProviderCapabilitiesV2,
          createdAt: now,
          updatedAt: now,
          lastError: null,
          startupPhase: "mantle_confirmation",
          startupPhaseThreadId: input.threadId,
        };
      }),
    });
    return {
      instanceId, driverKind: DRIVER, continuationIdentity, displayName, accentColor, enabled,
      snapshot, orchestrationAdapter: mantleAdapter,
      textGeneration: unsupportedTextGeneration,
    } satisfies ProviderInstance;
  }),
};
