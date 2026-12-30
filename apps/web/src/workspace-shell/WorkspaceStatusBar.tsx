/* oxlint-disable no-restricted-imports, shadcn/no-arbitrary-values, shadcn/no-raw-colors, t3code/no-native-title-tooltip, t3code/no-sparkles-icon, t3code/no-unreasoned-state-sync, t3code/no-untranslated-copy, unicorn/no-useless-fallback-in-spread -- fork-only workspace-shell stays isolated from upstream i18n and UI rules */
import { useEffect, useState, useTransition } from "react";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChartPieIcon,
  CheckIcon,
  Code2Icon,
  CpuIcon,
  FileDiffIcon,
  FilesIcon,
  GaugeIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GitPullRequestIcon,
  Globe2Icon,
  GripVerticalIcon,
  Loader2Icon,
  MessagesSquareIcon,
  PencilIcon,
  PinIcon,
  PlayIcon,
  PlusIcon,
  RotateCcwIcon,
  ServerIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  TerminalSquareIcon,
  UploadIcon,
} from "lucide-react";

import { cn } from "../lib/utils";
import {
  DEFAULT_TERMINAL_ID,
  deriveLocalBranchNameFromRemoteRef,
  editorRequestForScript,
  EMPTY_PROJECT_SCRIPT_INPUT,
  runTerminalCommandInTab,
  sanitizeNewRefName,
  scopeThreadRef,
  shouldIncludeBranchPickerItem,
  T3BranchPicker,
  T3BranchPickerRefItem,
  T3ComboboxItem,
  T3ComboboxTrigger,
  T3ContextWindow,
  T3Dialog,
  T3DialogDescription,
  T3DialogFooter,
  T3DialogHeader,
  T3DialogPanel,
  T3DialogPopup,
  T3DialogTitle,
  T3MachineLoad,
  T3ProjectScriptEditorDialog,
  T3ScriptIcon,
  T3UsageLimits,
  trimAsciiWhitespace,
  useOpenWorkspaceInEditor,
  usePaginatedBranches,
  useRightPanelStore,
  useThreadContextWindow,
  useWorkspaceActions,
  useWorkspaceEnvironmentInfo,
  useWorkspaceGitActions,
  useWorkspaceScripts,
  useWorkspaceVcsStatus,
  type ProjectScriptEditorRequest,
  type ProjectScriptSubmit,
  type ScopedThreadRef,
  type WorkspaceScriptEntry,
  type WorktreeWorkspace,
} from "./t3Adapter";
import { useWorkspaceDockController } from "./WorkspaceDockLayout";
import { useWorkspaceActiveAgentStore } from "./workspaceActiveAgent";

export const CLOSE_WORKSPACE_POPOVERS_EVENT = "t3-ws-close-popovers";

export function dispatchCloseWorkspacePopovers(source?: string): void {
  window.dispatchEvent(new CustomEvent(CLOSE_WORKSPACE_POPOVERS_EVENT, { detail: { source } }));
}

type StatusPopover = "git" | "scripts" | "context" | "usage" | "load" | "customize" | null;

type StatusBarItemKey =
  | "gitActions"
  | "environment"
  | "git"
  | "changes"
  | "pr"
  | "scripts"
  | "limits"
  | "context"
  | "editor"
  | "load"
  | "launchers";

type StatusBarSide = "left" | "right";

const DEFAULT_LEFT_ORDER: ReadonlyArray<StatusBarItemKey> = [
  "gitActions",
  "environment",
  "git",
  "changes",
  "pr",
  "scripts",
];

const DEFAULT_RIGHT_ORDER: ReadonlyArray<StatusBarItemKey> = [
  "limits",
  "context",
  "editor",
  "load",
  "launchers",
];

const STATUS_BAR_ITEM_LABELS: Record<StatusBarItemKey, string> = {
  gitActions: "Git Actions",
  environment: "Environment",
  git: "Branch",
  changes: "Git Status",
  pr: "Pull Request",
  scripts: "Actions / Scripts",
  limits: "Usage Limits",
  context: "Context Window",
  editor: "Open in Editor",
  load: "Machine Load",
  launchers: "Quick Tab Icons",
};

const VALID_ITEM_KEYS = new Set<string>([...DEFAULT_LEFT_ORDER, ...DEFAULT_RIGHT_ORDER]);

function isStatusBarItemKey(value: string): value is StatusBarItemKey {
  return VALID_ITEM_KEYS.has(value);
}

function reconcileOrders(
  savedLeft: ReadonlyArray<StatusBarItemKey> | undefined,
  savedRight: ReadonlyArray<StatusBarItemKey> | undefined,
): {
  readonly leftOrder: ReadonlyArray<StatusBarItemKey>;
  readonly rightOrder: ReadonlyArray<StatusBarItemKey>;
} {
  if (!savedLeft?.length && !savedRight?.length) {
    return { leftOrder: DEFAULT_LEFT_ORDER, rightOrder: DEFAULT_RIGHT_ORDER };
  }
  const seen = new Set<StatusBarItemKey>();
  const leftOrder: StatusBarItemKey[] = [];
  const rightOrder: StatusBarItemKey[] = [];
  for (const key of savedLeft ?? []) {
    if (isStatusBarItemKey(key) && !seen.has(key)) {
      seen.add(key);
      leftOrder.push(key);
    }
  }
  for (const key of savedRight ?? []) {
    if (isStatusBarItemKey(key) && !seen.has(key)) {
      seen.add(key);
      rightOrder.push(key);
    }
  }
  for (const key of DEFAULT_LEFT_ORDER) {
    if (!seen.has(key)) {
      seen.add(key);
      leftOrder.push(key);
    }
  }
  for (const key of DEFAULT_RIGHT_ORDER) {
    if (!seen.has(key)) {
      seen.add(key);
      rightOrder.push(key);
    }
  }
  return { leftOrder, rightOrder };
}

const DEFAULT_VISIBLE: Record<StatusBarItemKey, boolean> = {
  gitActions: true,
  environment: true,
  git: true,
  changes: true,
  pr: true,
  scripts: true,
  limits: true,
  context: true,
  editor: true,
  load: true,
  launchers: true,
};

interface StatusBarPrefsState {
  readonly visible: Partial<Record<StatusBarItemKey, boolean>>;
  readonly leftOrder: ReadonlyArray<StatusBarItemKey>;
  readonly rightOrder: ReadonlyArray<StatusBarItemKey>;
  readonly pinnedActionsByProject: Record<string, ReadonlyArray<string>>;
  toggleItem: (key: StatusBarItemKey) => void;
  moveItem: (
    sourceKey: StatusBarItemKey,
    targetSide: StatusBarSide,
    targetKey: StatusBarItemKey | null,
    position?: "before" | "after",
  ) => void;
  nudgeItem: (key: StatusBarItemKey, direction: -1 | 1) => void;
  resetLayout: () => void;
  togglePinnedAction: (projectKey: string, actionKey: string) => void;
}

const EMPTY_PINNED_ACTIONS: ReadonlyArray<string> = [];

function getActionPinKey(entry: WorkspaceScriptEntry): string {
  return entry.fromFile ? `file:${entry.name.trim().toLowerCase()}` : entry.id;
}

const useStatusBarPrefsStore = create<StatusBarPrefsState>()(
  persist(
    (set) => ({
      visible: DEFAULT_VISIBLE,
      leftOrder: DEFAULT_LEFT_ORDER,
      rightOrder: DEFAULT_RIGHT_ORDER,
      pinnedActionsByProject: {},
      toggleItem: (key) =>
        set((state) => ({
          visible: {
            ...state.visible,
            [key]: !(
              state.visible[key] ?? (key === "gitActions" ? (state.visible.git ?? true) : true)
            ),
          },
        })),
      moveItem: (sourceKey, targetSide, targetKey, position = "before") =>
        set((state) => {
          if (sourceKey === targetKey) return state;
          const { leftOrder, rightOrder } = reconcileOrders(state.leftOrder, state.rightOrder);
          const nextLeft = leftOrder.filter((k) => k !== sourceKey);
          const nextRight = rightOrder.filter((k) => k !== sourceKey);
          const targetList = targetSide === "left" ? nextLeft : nextRight;
          if (targetKey === null) {
            targetList.push(sourceKey);
          } else {
            const idx = targetList.indexOf(targetKey);
            if (idx === -1) {
              targetList.push(sourceKey);
            } else {
              targetList.splice(position === "after" ? idx + 1 : idx, 0, sourceKey);
            }
          }
          return { leftOrder: nextLeft, rightOrder: nextRight };
        }),
      nudgeItem: (key, direction) =>
        set((state) => {
          const { leftOrder, rightOrder } = reconcileOrders(state.leftOrder, state.rightOrder);
          const leftIdx = leftOrder.indexOf(key);
          if (leftIdx !== -1) {
            const nextIdx = leftIdx + direction;
            if (nextIdx < 0 || nextIdx >= leftOrder.length) return state;
            const nextLeft = [...leftOrder];
            const [item] = nextLeft.splice(leftIdx, 1);
            if (item) nextLeft.splice(nextIdx, 0, item);
            return { leftOrder: nextLeft, rightOrder };
          }
          const rightIdx = rightOrder.indexOf(key);
          if (rightIdx !== -1) {
            const nextIdx = rightIdx + direction;
            if (nextIdx < 0 || nextIdx >= rightOrder.length) return state;
            const nextRight = [...rightOrder];
            const [item] = nextRight.splice(rightIdx, 1);
            if (item) nextRight.splice(nextIdx, 0, item);
            return { leftOrder, rightOrder: nextRight };
          }
          return state;
        }),
      resetLayout: () =>
        set({
          visible: DEFAULT_VISIBLE,
          leftOrder: DEFAULT_LEFT_ORDER,
          rightOrder: DEFAULT_RIGHT_ORDER,
        }),
      togglePinnedAction: (projectKey, actionKey) =>
        set((state) => {
          const current = state.pinnedActionsByProject?.[projectKey] ?? [];
          const exists = current.includes(actionKey);
          const next = exists ? current.filter((k) => k !== actionKey) : [...current, actionKey];
          return {
            pinnedActionsByProject: {
              ...(state.pinnedActionsByProject ?? {}),
              [projectKey]: next,
            },
          };
        }),
    }),
    {
      name: "t3code:workspace-shell:status-bar-prefs:v1",
    },
  ),
);

function WorkspaceBranchSelector({
  workspace,
  branchLabel,
  popupAlign = "start",
  onBranchPickerOpen,
}: {
  workspace: WorktreeWorkspace;
  branchLabel: string;
  popupAlign?: "start" | "end";
  onBranchPickerOpen: () => void;
}) {
  const cwd = workspace.worktreePath ?? workspace.projectCwd;
  const { refreshBranches, switchBranch, createBranch } = useWorkspaceGitActions(workspace);

  const [open, setOpen] = useState(false);
  const [branchQuery, setBranchQuery] = useState("");
  const [isPending, startTransition] = useTransition();

  const trimmedQuery = trimAsciiWhitespace(branchQuery);
  const sanitizedQuery = sanitizeNewRefName(trimmedQuery);
  const branchRefState = usePaginatedBranches({
    environmentId: workspace.environmentId,
    cwd: open ? cwd : null,
    query: sanitizedQuery,
  });

  const refs = branchRefState.refs;
  const branchByName = new Map(refs.map((r) => [r.name, r] as const));
  const normalizedQuery = trimmedQuery.toLowerCase();
  const hasExactMatch = branchByName.has(sanitizedQuery);
  const createBranchItemValue =
    trimmedQuery.length > 0 && !hasExactMatch ? `__create_new_branch__:${trimmedQuery}` : null;

  const items = [
    ...refs.map((r) => r.name),
    ...(createBranchItemValue ? [createBranchItemValue] : []),
  ];
  const filteredItems =
    normalizedQuery.length === 0
      ? items
      : items.filter((itemValue) =>
          shouldIncludeBranchPickerItem({
            itemValue,
            normalizedQuery,
            createBranchItemValue,
            checkoutPullRequestItemValue: null,
          }),
        );

  const hasNextPage =
    branchRefState.data?.nextCursor !== null && branchRefState.data?.nextCursor !== undefined;
  const totalCount = branchRefState.data?.totalCount ?? 0;
  const statusText = hasNextPage ? `Showing ${refs.length} of ${totalCount} refs` : null;

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (nextOpen) {
      onBranchPickerOpen();
      void refreshBranches();
    } else {
      setBranchQuery("");
    }
  };

  const handleSelectItem = (itemValue: string) => {
    if (itemValue === createBranchItemValue) {
      const name = sanitizeNewRefName(trimmedQuery);
      if (!name || isPending) return;
      handleOpenChange(false);
      startTransition(async () => {
        await createBranch(name);
        branchRefState.refresh();
      });
      return;
    }

    const ref = branchByName.get(itemValue);
    if (!ref || isPending) return;
    handleOpenChange(false);
    if (ref.current) return;

    startTransition(async () => {
      const target = ref.isRemote ? ref.name : ref.name;
      await switchBranch(target);
      branchRefState.refresh();
    });
  };

  const renderItem = (itemValue: string, index: number) => {
    if (createBranchItemValue && itemValue === createBranchItemValue) {
      return (
        <T3ComboboxItem
          hideIndicator
          key={itemValue}
          index={index}
          value={itemValue}
          onClick={() => handleSelectItem(itemValue)}
        >
          <span className="truncate">Create new ref &quot;{sanitizedQuery}&quot;</span>
        </T3ComboboxItem>
      );
    }

    const ref = branchByName.get(itemValue);
    if (!ref) return null;

    const displayHint = ref.isRemote
      ? deriveLocalBranchNameFromRemoteRef(ref.name, ref.remoteName)
      : ref.name;

    return (
      <T3BranchPickerRefItem
        branch={ref}
        projectCwd={workspace.projectCwd}
        index={index}
        value={itemValue}
        disabled={isPending}
        onClick={() => handleSelectItem(itemValue)}
        onContextMenu={(e) => {
          e.preventDefault();
          void navigator.clipboard?.writeText(displayHint);
        }}
      />
    );
  };

  return (
    <T3BranchPicker
      items={items}
      filteredItems={filteredItems}
      open={open}
      onOpenChange={handleOpenChange}
      onSelectItem={handleSelectItem}
      value={branchLabel}
      query={branchQuery}
      onQueryChange={setBranchQuery}
      hasNextPage={hasNextPage}
      isFetchingNextPage={branchRefState.isFetchingNextPage}
      onLoadNext={branchRefState.loadNext}
      statusText={statusText}
      isLoadingRefs={branchRefState.isLoadingFirstPage}
      renderItem={renderItem}
      getItemType={(item) => (item === createBranchItemValue ? "create-branch" : "branch")}
      popupProps={{
        align: popupAlign,
        side: "top",
        className: "flex w-80 flex-col",
      }}
    >
      <T3ComboboxTrigger
        render={
          <button
            type="button"
            disabled={isPending}
            title={`${cwd} (click to switch or create branch)`}
            aria-label={`Branch: ${branchLabel}`}
            className="inline-flex max-w-64 cursor-pointer items-center gap-1.5 rounded px-1.5 py-0.5 transition hover:bg-accent hover:text-foreground disabled:opacity-60"
          />
        }
      >
        <span className="max-w-24 truncate font-medium text-foreground/85">
          {workspace.projectName}
        </span>
        <span className="text-muted-foreground/40">/</span>
        {isPending ? (
          <Loader2Icon className="size-3 shrink-0 animate-spin text-primary" />
        ) : (
          <GitBranchIcon
            className={cn(
              "size-3 shrink-0",
              workspace.kind === "worktree" ? "text-emerald-500" : "text-muted-foreground",
            )}
          />
        )}
        <span className="truncate text-foreground/90">{branchLabel}</span>
        {workspace.kind === "worktree" && (
          <span className="rounded bg-emerald-500/15 px-1 py-px text-[10px] font-medium text-emerald-500">
            wt
          </span>
        )}
      </T3ComboboxTrigger>
    </T3BranchPicker>
  );
}

export function WorkspaceStatusBar({
  workspace,
  standaloneThreadRef = null,
}: {
  workspace: WorktreeWorkspace | null;
  standaloneThreadRef?: ScopedThreadRef | null;
}) {
  const dock = useWorkspaceDockController();
  const activeDockAgent = useWorkspaceActiveAgentStore((s) =>
    workspace ? (s.activeAgentByWorktreeKey[workspace.key] ?? null) : null,
  );
  const contextThreadRef: ScopedThreadRef | null = dock
    ? activeDockAgent && !activeDockAgent.draftId
      ? scopeThreadRef(activeDockAgent.environmentId, activeDockAgent.threadId)
      : null
    : standaloneThreadRef;
  const contextWindow = useThreadContextWindow(contextThreadRef);
  const contextUsedPct =
    contextWindow &&
    contextWindow.maxTokens != null &&
    contextWindow.maxTokens > 0 &&
    contextWindow.usedPercentage != null
      ? Math.round(Math.max(0, Math.min(100, contextWindow.usedPercentage)))
      : null;
  const vcsStatus = useWorkspaceVcsStatus(workspace);
  const { canOpenInEditor, openWorkspace } = useOpenWorkspaceInEditor(workspace);
  const envInfo = useWorkspaceEnvironmentInfo(workspace);
  const { scripts, projectScripts, keybindings, addScript, updateScript, deleteScript } =
    useWorkspaceScripts(workspace);
  const { actionState, runStackedAction } = useWorkspaceGitActions(workspace);
  const { openRoute, createThreadInWorkspace } = useWorkspaceActions();

  const openSurface = (
    kind: "agent" | "terminal" | "diff" | "files" | "preview",
    options?: { readonly title?: string; readonly initialCommand?: string },
  ) => {
    if (dock) {
      dock.openTab(kind, options);
      return;
    }
    if (kind === "agent") {
      if (workspace) createThreadInWorkspace(workspace);
      return;
    }
    if (!standaloneThreadRef) return;
    const rp = useRightPanelStore.getState();
    if (kind === "terminal") {
      rp.openTerminal(standaloneThreadRef, DEFAULT_TERMINAL_ID);
      if (options?.initialCommand && workspace) {
        const cwd = workspace.worktreePath ?? workspace.projectCwd;
        void runTerminalCommandInTab({
          environmentId: standaloneThreadRef.environmentId,
          threadId: standaloneThreadRef.threadId,
          terminalId: DEFAULT_TERMINAL_ID,
          cwd,
          worktreePath: workspace.worktreePath,
          command: options.initialCommand,
        });
      }
      return;
    }
    rp.open(standaloneThreadRef, kind);
  };

  const visible = useStatusBarPrefsStore((s) => s.visible);
  const savedLeftOrder = useStatusBarPrefsStore((s) => s.leftOrder);
  const savedRightOrder = useStatusBarPrefsStore((s) => s.rightOrder);
  const toggleItem = useStatusBarPrefsStore((s) => s.toggleItem);
  const moveItem = useStatusBarPrefsStore((s) => s.moveItem);
  const nudgeItem = useStatusBarPrefsStore((s) => s.nudgeItem);
  const resetLayout = useStatusBarPrefsStore((s) => s.resetLayout);
  const { leftOrder, rightOrder } = reconcileOrders(savedLeftOrder, savedRightOrder);
  const projectKey = workspace ? `${workspace.environmentId}:${workspace.projectId}` : "";
  const pinnedActionKeys = useStatusBarPrefsStore((s) =>
    projectKey
      ? (s.pinnedActionsByProject?.[projectKey] ?? EMPTY_PINNED_ACTIONS)
      : EMPTY_PINNED_ACTIONS,
  );
  const togglePinnedAction = useStatusBarPrefsStore((s) => s.togglePinnedAction);

  const [openPopover, setOpenPopover] = useState<StatusPopover>(null);
  const [editorRequest, setEditorRequest] = useState<ProjectScriptEditorRequest | null>(null);
  const [manualCommitOpen, setManualCommitOpen] = useState(false);
  const [manualCommitMessage, setManualCommitMessage] = useState("");
  const [manualCommitAndPush, setManualCommitAndPush] = useState(false);
  const [draggedItem, setDraggedItem] = useState<StatusBarItemKey | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    readonly side: StatusBarSide;
    readonly key: StatusBarItemKey | null;
    readonly position: "before" | "after";
  } | null>(null);

  useEffect(() => {
    const onCloseAll = (e: Event) => {
      const detail = (e as CustomEvent<{ source?: string }>).detail;
      if (detail?.source !== "status-bar") {
        setOpenPopover(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenPopover(null);
      }
    };
    window.addEventListener(CLOSE_WORKSPACE_POPOVERS_EVENT, onCloseAll);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener(CLOSE_WORKSPACE_POPOVERS_EVENT, onCloseAll);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  if (!workspace) {
    return null;
  }

  const branchLabel = vcsStatus?.refName ?? workspace.branch ?? workspace.label;
  const hasChanges = vcsStatus?.hasWorkingTreeChanges === true;
  const prNumber = workspace.pullRequestNumber ?? vcsStatus?.pr?.number ?? null;
  const prUrl = workspace.pullRequestUrl ?? vcsStatus?.pr?.url ?? null;
  const workspaceCwd = workspace.worktreePath ?? workspace.projectCwd;
  const pinnedActionSet = new Set(pinnedActionKeys);
  const pinnedScripts = scripts.filter((s) => pinnedActionSet.has(getActionPinKey(s)));

  const activeProviders = envInfo.providers.filter(
    (p) =>
      p.status !== "disabled" && (p.usageLimits != null || envInfo.usageLimitSources.length > 0),
  );
  const hasAnyReportedLimits =
    activeProviders.some((p) => (p.usageLimits?.windows?.length ?? 0) > 0) ||
    envInfo.usageLimitSources.length > 0;

  const togglePopover = (next: Exclude<StatusPopover, null>) => {
    setOpenPopover((prev) => {
      const target = prev === next ? null : next;
      if (target !== null) {
        dispatchCloseWorkspacePopovers("status-bar");
      }
      return target;
    });
  };

  const openAddActionModal = () => {
    setOpenPopover(null);
    setEditorRequest({
      scriptId: null,
      initial: EMPTY_PROJECT_SCRIPT_INPUT,
    });
  };

  const openEditActionModal = (entry: WorkspaceScriptEntry) => {
    setOpenPopover(null);
    if (entry.projectScript) {
      setEditorRequest(editorRequestForScript(entry.projectScript, keybindings));
      return;
    }
    const fs = entry.fileScript;
    setEditorRequest({
      scriptId: null,
      initial: {
        name: entry.name,
        command: entry.command,
        icon: entry.icon,
        runOnWorktreeCreate: entry.runOnWorktreeCreate,
        waitForSetup: fs?.runOnWorktreeCreate === true && fs.async === false,
        runOnSettle: fs?.runOnSettle ?? false,
        stopOnSettle: fs?.stopOnSettle ?? false,
        keybinding: null,
        previewUrl: fs?.previewUrl ?? null,
        autoOpenPreview: fs?.previewUrl ? (fs.autoOpenPreview ?? false) : false,
      },
    });
  };

  const handleSubmitScript: ProjectScriptSubmit = (
    scriptId,
    input,
    onActionCreated,
    retryingCreation,
  ) =>
    scriptId === null
      ? addScript(input, onActionCreated)
      : updateScript(scriptId, input, retryingCreation);

  const handleSubmitManualCommit = async () => {
    const trimmed = manualCommitMessage.trim();
    if (!trimmed || actionState.isRunning || !hasChanges) return;
    const ok = await runStackedAction(manualCommitAndPush ? "commit_push" : "commit", {
      commitMessage: trimmed,
    });
    if (ok) {
      setManualCommitOpen(false);
      setManualCommitMessage("");
      setManualCommitAndPush(false);
    }
  };

  const isItemVisible = (key: StatusBarItemKey): boolean =>
    visible[key] ?? (key === "gitActions" ? (visible.git ?? true) : true);

  const canRenderItem = (key: StatusBarItemKey): boolean => {
    if (!isItemVisible(key)) return false;
    switch (key) {
      case "gitActions":
        return vcsStatus?.isRepo === true;
      case "environment":
        return true;
      case "git":
        return true;
      case "changes":
        return vcsStatus?.isRepo === true;
      case "pr":
        return prNumber !== null;
      case "scripts":
        return true;
      case "limits":
        return true;
      case "context":
        return contextWindow !== null && contextUsedPct !== null;
      case "editor":
        return canOpenInEditor;
      case "load":
        return true;
      case "launchers":
        return Boolean(dock || standaloneThreadRef);
    }
  };

  const renderedLeftItems = leftOrder.filter(canRenderItem);
  const renderedRightItems = rightOrder.filter(canRenderItem);

  const clearDrag = () => {
    setDraggedItem(null);
    setDropTarget(null);
  };

  const renderStatusBarItem = (key: StatusBarItemKey, side: StatusBarSide) => {
    const popoverAlignClass = side === "left" ? "left-0" : "right-0";
    switch (key) {
      case "gitActions":
        return (
          <div className="relative">
            <button
              type="button"
              onClick={() => togglePopover("git")}
              title="Git commit, push, and PR actions"
              aria-label="Git actions"
              className="inline-flex size-5.5 cursor-pointer items-center justify-center rounded transition hover:bg-accent hover:text-foreground"
            >
              {actionState.isRunning ? (
                <Loader2Icon className="size-3.5 animate-spin text-primary" />
              ) : (
                <GitCommitHorizontalIcon className="size-3.5" />
              )}
            </button>

            {openPopover === "git" && (
              <div
                className={cn(
                  "absolute bottom-full z-40 mb-1.5 w-64 rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-xl",
                  popoverAlignClass,
                )}
              >
                <div className="mb-1.5 flex items-center justify-between px-1">
                  <span className="text-[11px] font-semibold text-foreground">Git Actions</span>
                  <span className="truncate text-[10px] text-muted-foreground">{branchLabel}</span>
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    disabled={actionState.isRunning || !hasChanges}
                    onClick={() => {
                      setOpenPopover(null);
                      setManualCommitAndPush(false);
                      setManualCommitOpen(true);
                    }}
                    title="Write your own commit message"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border/70 px-2 py-1 text-xs transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <PencilIcon className="size-3.5 shrink-0" />
                    <span className="truncate">Commit…</span>
                  </button>
                  <button
                    type="button"
                    disabled={actionState.isRunning || !hasChanges}
                    onClick={() => {
                      setOpenPopover(null);
                      void runStackedAction("commit");
                    }}
                    title="Auto-generate commit message with AI"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border/70 px-2 py-1 text-xs transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <SparklesIcon className="size-3.5 shrink-0" />
                    <span className="truncate">AI Commit</span>
                  </button>
                  <button
                    type="button"
                    disabled={actionState.isRunning}
                    onClick={() => {
                      setOpenPopover(null);
                      void runStackedAction(hasChanges ? "commit_push" : "push");
                    }}
                    title={
                      hasChanges
                        ? "Auto-generate commit message with AI and push"
                        : "Push local commits"
                    }
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border/70 px-2 py-1 text-xs transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <UploadIcon className="size-3.5 shrink-0" />
                    <span className="truncate">{hasChanges ? "AI Commit & Push" : "Push"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={actionState.isRunning}
                    onClick={() => {
                      setOpenPopover(null);
                      void runStackedAction("commit_push_pr");
                    }}
                    title="Auto-generate commit and PR with AI"
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border/70 px-2 py-1 text-xs transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <GitPullRequestIcon className="size-3.5 shrink-0" />
                    <span className="truncate">AI Create PR</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenPopover(null);
                      openSurface("diff");
                    }}
                    className="col-span-2 inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-border/70 px-2 py-1 text-xs transition hover:bg-accent"
                  >
                    <FileDiffIcon className="size-3.5 shrink-0" />
                    <span>Open Diff</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        );

      case "environment":
        return (
          <span
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-muted-foreground"
            title={`Environment: ${envInfo.label}`}
          >
            <ServerIcon className="size-3" />
            <span className="max-w-24 truncate">{envInfo.label}</span>
          </span>
        );

      case "git":
        return (
          <WorkspaceBranchSelector
            workspace={workspace}
            branchLabel={branchLabel}
            popupAlign={side === "left" ? "start" : "end"}
            onBranchPickerOpen={() => {
              setOpenPopover(null);
              dispatchCloseWorkspacePopovers("status-bar");
            }}
          />
        );

      case "changes":
        return (
          <button
            type="button"
            onClick={() => openSurface("diff")}
            title={
              hasChanges
                ? "Working tree has uncommitted changes. Click to open Diff."
                : "Working tree is clean. Click to open Diff."
            }
            className={cn(
              "inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-accent hover:text-foreground",
              hasChanges && "text-amber-500",
            )}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                hasChanges ? "bg-amber-500" : "bg-emerald-500/70",
              )}
            />
            <span>{hasChanges ? "Changes" : "Clean"}</span>
          </button>
        );

      case "pr":
        return (
          <a
            href={prUrl ?? "#"}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-accent hover:text-foreground"
            title={`Open Pull Request #${prNumber}`}
          >
            <GitPullRequestIcon className="size-3 text-sky-500" />
            <span>#{prNumber}</span>
          </a>
        );

      case "scripts":
        return (
          <div className="flex items-center gap-1.5">
            <div className="relative">
              <button
                type="button"
                onClick={() => togglePopover("scripts")}
                title="Run, add, or edit project actions & scripts"
                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-accent hover:text-foreground"
              >
                <PlayIcon className="size-3" />
                <span>Actions{scripts.length > 0 ? ` (${scripts.length})` : ""}</span>
              </button>

              {openPopover === "scripts" && (
                <div
                  className={cn(
                    "absolute bottom-full z-40 mb-1.5 w-76 rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-xl",
                    popoverAlignClass,
                  )}
                >
                  <div className="mb-1.5 flex items-center justify-between px-1">
                    <span className="text-[11px] font-semibold text-foreground">
                      Project Actions
                    </span>
                    <button
                      type="button"
                      onClick={openAddActionModal}
                      className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium text-primary hover:bg-accent"
                    >
                      <PlusIcon className="size-3" />
                      <span>Add action</span>
                    </button>
                  </div>

                  {scripts.length === 0 ? (
                    <div className="px-2 py-3 text-center text-xs text-muted-foreground">
                      No project actions yet. Click <strong>+ Add action</strong> to create one.
                    </div>
                  ) : (
                    <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto">
                      {scripts.map((script) => {
                        const pinKey = getActionPinKey(script);
                        const isPinned = pinnedActionSet.has(pinKey);
                        return (
                          <div
                            key={script.id}
                            className="group/sc flex items-center gap-1 rounded px-1.5 py-1 hover:bg-accent"
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setOpenPopover(null);
                                openSurface("terminal", {
                                  title: script.name,
                                  initialCommand: script.command,
                                });
                              }}
                              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                            >
                              <T3ScriptIcon
                                icon={script.icon}
                                className="size-3.5 shrink-0 text-muted-foreground"
                              />
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                                  <span className="truncate">{script.name}</span>
                                  {script.runOnWorktreeCreate && (
                                    <span className="rounded bg-emerald-500/15 px-1 text-[9px] text-emerald-500">
                                      setup
                                    </span>
                                  )}
                                  {script.fromFile && (
                                    <span className="rounded bg-muted px-1 text-[9px] text-muted-foreground">
                                      t3.json
                                    </span>
                                  )}
                                </span>
                                <span className="truncate font-mono text-[10px] text-muted-foreground">
                                  {script.command}
                                </span>
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                togglePinnedAction(projectKey, pinKey);
                              }}
                              title={
                                isPinned
                                  ? `Unpin ${script.name} from bottom bar`
                                  : `Pin ${script.name} to bottom bar`
                              }
                              aria-label={isPinned ? `Unpin ${script.name}` : `Pin ${script.name}`}
                              aria-pressed={isPinned}
                              className={cn(
                                "inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded transition hover:bg-background/80",
                                isPinned
                                  ? "text-primary"
                                  : "text-muted-foreground hover:text-foreground",
                              )}
                            >
                              <PinIcon className={cn("size-3", isPinned && "fill-current")} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openEditActionModal(script);
                              }}
                              title={
                                script.fromFile
                                  ? `Edit ${script.name} (saves override to project actions)`
                                  : `Edit ${script.name}`
                              }
                              aria-label={`Edit ${script.name}`}
                              className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition hover:bg-background/80 hover:text-foreground"
                            >
                              <PencilIcon className="size-3" />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>

            {pinnedScripts.map((script) => (
              <button
                key={`pinned:${script.id}`}
                type="button"
                onClick={() =>
                  openSurface("terminal", {
                    title: script.name,
                    initialCommand: script.command,
                  })
                }
                title={`Run "${script.name}": ${script.command}`}
                className="inline-flex max-w-32 shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-accent hover:text-foreground"
              >
                <T3ScriptIcon icon={script.icon} className="size-3 shrink-0" />
                <span className="truncate">{script.name}</span>
              </button>
            ))}
          </div>
        );

      case "limits":
        return (
          <div className="relative">
            <button
              type="button"
              onClick={() => togglePopover("usage")}
              title="Provider usage limits"
              aria-label="Provider usage limits"
              className="inline-flex size-5.5 cursor-pointer items-center justify-center rounded transition hover:bg-accent hover:text-foreground"
            >
              <GaugeIcon className="size-3.5" />
            </button>
            {openPopover === "usage" && (
              <div
                className={cn(
                  "absolute bottom-full z-40 mb-1.5 w-72 rounded-lg border border-border bg-popover p-2.5 text-popover-foreground shadow-xl",
                  popoverAlignClass,
                )}
              >
                {hasAnyReportedLimits && activeProviders.length > 0 ? (
                  <div className="flex flex-col gap-2">
                    {activeProviders.map((provider) => (
                      <T3UsageLimits
                        key={provider.instanceId}
                        environmentId={workspace.environmentId}
                        providerInstanceId={provider.instanceId}
                        model={null}
                        sources={envInfo.usageLimitSources}
                        cwd={workspaceCwd}
                      />
                    ))}
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2 py-2 text-center">
                    <p className="text-xs text-muted-foreground">
                      No provider usage limits are currently reported.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setOpenPopover(null);
                        openRoute("/usage");
                      }}
                      className="cursor-pointer rounded-md border border-border px-2.5 py-1 text-xs font-medium text-foreground transition hover:bg-accent"
                    >
                      Open Usage Page
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        );

      case "context":
        return (
          <div className="relative">
            <button
              type="button"
              onClick={() => togglePopover("context")}
              title="Context window usage for active chat"
              className={cn(
                "inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-accent hover:text-foreground",
                contextUsedPct !== null && contextUsedPct >= 85 && "text-amber-500",
              )}
            >
              <ChartPieIcon className="size-3" />
              <span className="tabular-nums">{contextUsedPct}% ctx</span>
            </button>
            {openPopover === "context" && contextWindow && (
              <div
                className={cn(
                  "absolute bottom-full z-40 mb-1.5 w-64 rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-xl",
                  popoverAlignClass,
                )}
              >
                <T3ContextWindow usage={contextWindow} />
              </div>
            )}
          </div>
        );

      case "editor":
        return (
          <button
            type="button"
            onClick={openWorkspace}
            title={`Open ${workspaceCwd} in preferred editor`}
            aria-label="Open in preferred editor"
            className="inline-flex size-5.5 cursor-pointer items-center justify-center rounded transition hover:bg-accent hover:text-foreground"
          >
            <Code2Icon className="size-3.5" />
          </button>
        );

      case "load":
        return (
          <div className="relative">
            <button
              type="button"
              onClick={() => togglePopover("load")}
              title="Host machine load (CPU, memory, disk)"
              className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 transition hover:bg-accent hover:text-foreground"
            >
              <CpuIcon className="size-3" />
              {envInfo.hostPressure && envInfo.hostPressure !== "none" && (
                <span
                  className={cn(
                    "size-1.5 rounded-full",
                    envInfo.hostPressure === "severe" ? "bg-destructive" : "bg-amber-500",
                  )}
                />
              )}
            </button>
            {openPopover === "load" && (
              <div
                className={cn(
                  "absolute bottom-full z-40 mb-1.5 w-72 rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-xl",
                  popoverAlignClass,
                )}
              >
                <T3MachineLoad environmentId={workspace.environmentId} />
              </div>
            )}
          </div>
        );

      case "launchers":
        return (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => openSurface("agent")}
              title={dock ? "New Agent Chat tab" : "New standalone chat"}
              className="inline-flex size-5.5 cursor-pointer items-center justify-center rounded transition hover:bg-accent hover:text-foreground"
            >
              <MessagesSquareIcon className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => openSurface("terminal")}
              title={dock ? "New Terminal tab" : "Open Terminal"}
              className="inline-flex size-5.5 cursor-pointer items-center justify-center rounded transition hover:bg-accent hover:text-foreground"
            >
              <TerminalSquareIcon className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => openSurface("diff")}
              title={dock ? "Open Diff tab" : "Open Diff"}
              className="inline-flex size-5.5 cursor-pointer items-center justify-center rounded transition hover:bg-accent hover:text-foreground"
            >
              <FileDiffIcon className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => openSurface("files")}
              title={dock ? "Open Files explorer tab" : "Open Files"}
              className="inline-flex size-5.5 cursor-pointer items-center justify-center rounded transition hover:bg-accent hover:text-foreground"
            >
              <FilesIcon className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => openSurface("preview")}
              title={dock ? "Open Browser Preview tab" : "Open Browser Preview"}
              className="inline-flex size-5.5 cursor-pointer items-center justify-center rounded transition hover:bg-accent hover:text-foreground"
            >
              <Globe2Icon className="size-3.5" />
            </button>
          </div>
        );
    }
  };

  const renderDraggableBarItem = (key: StatusBarItemKey, side: StatusBarSide, index: number) => {
    const showDividerBefore =
      (key === "scripts" && index > 0) || (key === "launchers" && index > 0);
    const isDropBefore =
      dropTarget?.side === side && dropTarget.key === key && dropTarget.position === "before";
    const isDropAfter =
      dropTarget?.side === side && dropTarget.key === key && dropTarget.position === "after";

    return (
      <div key={key} className="flex min-w-0 items-center">
        {showDividerBefore && <span className="mr-1.5 h-3 w-px shrink-0 bg-border/60" />}
        <div
          draggable
          onDragStart={(e) => {
            setOpenPopover(null);
            setDraggedItem(key);
            e.dataTransfer.effectAllowed = "move";
            e.dataTransfer.setData("text/plain", key);
          }}
          onDragOver={(e) => {
            if (!draggedItem || draggedItem === key) return;
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = "move";
            const rect = e.currentTarget.getBoundingClientRect();
            const position = e.clientX - rect.left < rect.width / 2 ? "before" : "after";
            setDropTarget({ side, key, position });
          }}
          onDrop={(e) => {
            if (!draggedItem || draggedItem === key) return;
            e.preventDefault();
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            const position = e.clientX - rect.left < rect.width / 2 ? "before" : "after";
            moveItem(draggedItem, side, key, position);
            clearDrag();
          }}
          onDragEnd={clearDrag}
          className={cn(
            "relative flex min-w-0 items-center rounded",
            draggedItem === key && "opacity-40",
          )}
        >
          {isDropBefore && (
            <span className="pointer-events-none absolute top-0.5 bottom-0.5 -left-1 w-0.5 rounded-full bg-primary" />
          )}
          {renderStatusBarItem(key, side)}
          {isDropAfter && (
            <span className="pointer-events-none absolute top-0.5 bottom-0.5 -right-1 w-0.5 rounded-full bg-primary" />
          )}
        </div>
      </div>
    );
  };

  const renderCustomizeSection = (side: StatusBarSide, items: ReadonlyArray<StatusBarItemKey>) => (
    <div
      key={side}
      onDragOver={(e) => {
        if (!draggedItem) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setDropTarget({ side, key: null, position: "after" });
      }}
      onDrop={(e) => {
        if (!draggedItem) return;
        e.preventDefault();
        moveItem(draggedItem, side, null, "after");
        clearDrag();
      }}
      className="flex flex-col gap-0.5"
    >
      <div className="px-2 pt-1 pb-0.5 text-[10px] font-semibold tracking-wide text-muted-foreground/80 uppercase">
        {side === "left" ? "Left" : "Right"}
      </div>
      {items.map((key, idx) => {
        const isDropBefore =
          dropTarget?.side === side && dropTarget.key === key && dropTarget.position === "before";
        const isDropAfter =
          dropTarget?.side === side && dropTarget.key === key && dropTarget.position === "after";
        return (
          <div
            key={key}
            draggable
            onDragStart={(e) => {
              setDraggedItem(key);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", key);
            }}
            onDragOver={(e) => {
              if (!draggedItem || draggedItem === key) return;
              e.preventDefault();
              e.stopPropagation();
              e.dataTransfer.dropEffect = "move";
              const rect = e.currentTarget.getBoundingClientRect();
              const position = e.clientY - rect.top < rect.height / 2 ? "before" : "after";
              setDropTarget({ side, key, position });
            }}
            onDrop={(e) => {
              if (!draggedItem || draggedItem === key) return;
              e.preventDefault();
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              const position = e.clientY - rect.top < rect.height / 2 ? "before" : "after";
              moveItem(draggedItem, side, key, position);
              clearDrag();
            }}
            onDragEnd={clearDrag}
            className={cn(
              "relative flex items-center gap-1 rounded px-1.5 py-1 text-xs transition hover:bg-accent",
              draggedItem === key && "opacity-40",
            )}
          >
            {isDropBefore && (
              <span className="pointer-events-none absolute right-1 left-1 -top-0.5 h-0.5 rounded-full bg-primary" />
            )}
            <GripVerticalIcon className="size-3 shrink-0 cursor-grab text-muted-foreground/60" />
            <button
              type="button"
              onClick={() => toggleItem(key)}
              className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-left"
            >
              <span className="truncate">{STATUS_BAR_ITEM_LABELS[key]}</span>
              {isItemVisible(key) && <CheckIcon className="size-3 shrink-0 text-primary" />}
            </button>
            <div className="flex shrink-0 items-center">
              <button
                type="button"
                disabled={idx === 0}
                onClick={(e) => {
                  e.stopPropagation();
                  nudgeItem(key, -1);
                }}
                title="Move up"
                aria-label={`Move ${STATUS_BAR_ITEM_LABELS[key]} up`}
                className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition hover:bg-background/80 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
              >
                <ArrowUpIcon className="size-3" />
              </button>
              <button
                type="button"
                disabled={idx === items.length - 1}
                onClick={(e) => {
                  e.stopPropagation();
                  nudgeItem(key, 1);
                }}
                title="Move down"
                aria-label={`Move ${STATUS_BAR_ITEM_LABELS[key]} down`}
                className="inline-flex size-5 cursor-pointer items-center justify-center rounded text-muted-foreground transition hover:bg-background/80 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-30"
              >
                <ArrowDownIcon className="size-3" />
              </button>
            </div>
            {isDropAfter && (
              <span className="pointer-events-none absolute right-1 left-1 -bottom-0.5 h-0.5 rounded-full bg-primary" />
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      <footer
        onContextMenu={(e) => {
          e.preventDefault();
          dispatchCloseWorkspacePopovers("status-bar");
          setOpenPopover("customize");
        }}
        className="relative z-30 flex h-7 shrink-0 items-center justify-between gap-2 border-t border-border/70 bg-sidebar/90 px-2.5 text-[11px] text-muted-foreground select-none"
      >
        {/* Backdrop to dismiss open bottom popovers */}
        {openPopover !== null && (
          <div className="fixed inset-0 z-30" onClick={() => setOpenPopover(null)} />
        )}

        {/* Left status bar section (drag items to reorder) */}
        <div
          onDragOver={(e) => {
            if (!draggedItem) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDropTarget({ side: "left", key: null, position: "after" });
          }}
          onDrop={(e) => {
            if (!draggedItem) return;
            e.preventDefault();
            moveItem(draggedItem, "left", null, "after");
            clearDrag();
          }}
          className="flex min-w-0 items-center gap-1.5"
        >
          {renderedLeftItems.map((key, index) => renderDraggableBarItem(key, "left", index))}
        </div>

        {/* Right status bar section (drag items to reorder) */}
        <div
          onDragOver={(e) => {
            if (!draggedItem) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDropTarget({ side: "right", key: null, position: "after" });
          }}
          onDrop={(e) => {
            if (!draggedItem) return;
            e.preventDefault();
            moveItem(draggedItem, "right", null, "after");
            clearDrag();
          }}
          className="flex shrink-0 items-center gap-1"
        >
          {workspace.activeCount > 0 && (
            <span
              className="mr-1 inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-500"
              title={`${workspace.activeCount} running`}
            >
              <SparklesIcon className="size-2.5 animate-pulse" />
              <span>{workspace.activeCount}</span>
            </span>
          )}

          {renderedRightItems.map((key, index) => renderDraggableBarItem(key, "right", index))}

          {/* Customize status bar items popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => togglePopover("customize")}
              title="Customize & reorder bottom bar items (or right-click bar)"
              className="inline-flex size-5.5 cursor-pointer items-center justify-center rounded text-muted-foreground/80 transition hover:bg-accent hover:text-foreground"
            >
              <SlidersHorizontalIcon className="size-3" />
            </button>
            {openPopover === "customize" && (
              <div className="absolute right-0 bottom-full z-40 mb-1.5 w-60 rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-xl">
                <div className="mb-1 flex items-center justify-between px-2 py-0.5">
                  <span className="text-[10px] font-semibold text-muted-foreground">
                    Bottom Bar Items (drag to reorder)
                  </span>
                  <button
                    type="button"
                    onClick={resetLayout}
                    title="Reset bottom bar order and visibility"
                    className="inline-flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 text-[10px] text-muted-foreground transition hover:bg-accent hover:text-foreground"
                  >
                    <RotateCcwIcon className="size-2.5" />
                    <span>Reset</span>
                  </button>
                </div>
                <div className="flex max-h-80 flex-col gap-1 overflow-y-auto">
                  {renderCustomizeSection("left", leftOrder)}
                  <div className="my-0.5 h-px bg-border/60" />
                  {renderCustomizeSection("right", rightOrder)}
                </div>
              </div>
            )}
          </div>
        </div>
      </footer>

      {/* Manual Commit Modal */}
      <T3Dialog
        open={manualCommitOpen}
        onOpenChange={(open) => {
          if (!actionState.isRunning) {
            setManualCommitOpen(open);
          }
        }}
      >
        <T3DialogPopup className="max-w-md">
          <T3DialogHeader>
            <T3DialogTitle>Commit changes</T3DialogTitle>
            <T3DialogDescription>
              Commit working tree changes on <span className="font-mono">{branchLabel}</span> with a
              custom message.
            </T3DialogDescription>
          </T3DialogHeader>
          <T3DialogPanel>
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="ws-manual-commit-message"
                  className="text-xs font-medium text-foreground"
                >
                  Commit message
                </label>
                <textarea
                  id="ws-manual-commit-message"
                  rows={4}
                  autoFocus
                  disabled={actionState.isRunning}
                  value={manualCommitMessage}
                  onChange={(e) => setManualCommitMessage(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                      e.preventDefault();
                      void handleSubmitManualCommit();
                    }
                  }}
                  placeholder="feat: describe your changes…"
                  className="w-full resize-y rounded-md border border-input bg-background px-2.5 py-2 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-ring focus:outline-none disabled:opacity-60"
                />
                <span className="text-[10px] text-muted-foreground">
                  Press Ctrl+Enter (Cmd+Enter) to submit.
                </span>
              </div>
              <label className="inline-flex w-fit cursor-pointer items-center gap-2 text-xs text-foreground">
                <input
                  type="checkbox"
                  checked={manualCommitAndPush}
                  disabled={actionState.isRunning}
                  onChange={(e) => setManualCommitAndPush(e.target.checked)}
                  className="size-3.5 cursor-pointer rounded border-input accent-primary"
                />
                <span>Push after committing</span>
              </label>
            </div>
          </T3DialogPanel>
          <T3DialogFooter>
            <button
              type="button"
              disabled={actionState.isRunning}
              onClick={() => setManualCommitOpen(false)}
              className="cursor-pointer rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground transition hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={
                actionState.isRunning || !hasChanges || manualCommitMessage.trim().length === 0
              }
              onClick={() => void handleSubmitManualCommit()}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {actionState.isRunning && <Loader2Icon className="size-3.5 animate-spin" />}
              <span>{manualCommitAndPush ? "Commit & Push" : "Commit"}</span>
            </button>
          </T3DialogFooter>
        </T3DialogPopup>
      </T3Dialog>

      {/* Classic UI Project Script Editor Modal */}
      <T3ProjectScriptEditorDialog
        environmentId={workspace.environmentId}
        request={editorRequest}
        scripts={projectScripts}
        onSubmit={handleSubmitScript}
        onDelete={(scriptId) => void deleteScript(scriptId)}
        onClose={() => setEditorRequest(null)}
      />
    </>
  );
}
