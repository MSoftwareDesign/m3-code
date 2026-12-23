import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  type AutomaticCodexResetDurationHours,
  type AutomaticCodexResetWhen,
  DEFAULT_UNIFIED_SETTINGS,
  type ModelSelection,
  type ProviderInstanceId,
  type ServerProvider,
  type UsageLimitFallbackMode,
  type UsageLimitLocalMaxComplexity,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  AlertTriangleIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  GripVerticalIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
} from "lucide-react";
import { useMemo, useState } from "react";

import { cn } from "~/lib/utils";
import { ensureLocalApi } from "../../localApi";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { ScopedSwitch } from "./ScopedSwitch";
import { SettingResetButton, SettingsRow } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";
import { useScopedSettings, useUpdateScopedSettings } from "./useScopedSettings";

const FALLBACK_MODE_OPTIONS: ReadonlyArray<{
  readonly value: UsageLimitFallbackMode;
  readonly label: string;
}> = [
  { value: "dynamic", label: "Switch dynamically by task difficulty" },
  { value: "chain", label: "Follow my ordered backup list" },
  { value: "wait", label: "Wait for reset only" },
];

const LOCAL_MAX_COMPLEXITY_OPTIONS: ReadonlyArray<{
  readonly value: UsageLimitLocalMaxComplexity;
  readonly label: string;
}> = [
  { value: "quick", label: "Easy / quick tasks only" },
  { value: "standard", label: "Easy & standard tasks" },
  { value: "any", label: "Any complexity" },
];

const RESET_WHEN_OPTIONS: ReadonlyArray<{
  readonly value: AutomaticCodexResetWhen;
  readonly label: string;
}> = [
  { value: "no_backup", label: "Only if no backup works" },
  { value: "always_first", label: "Before switching providers" },
];

const RESET_DURATION_OPTIONS: ReadonlyArray<AutomaticCodexResetDurationHours> = [1, 4, 12, 24, 72];

const RESET_COUNT_OPTIONS = [1, 2, 3] as const;

function isLocalModel(instanceId: string, model: string): boolean {
  return model.startsWith("lmstudio/") || instanceId === "acp_open_interpreter_lm_studio";
}

function isLocalProvider(provider: ServerProvider): boolean {
  if (provider.instanceId === "acp_open_interpreter_lm_studio") return true;
  const activeModels = provider.models.filter((model) => !model.isLegacy);
  return (
    activeModels.length > 0 &&
    activeModels.every((model) => isLocalModel(provider.instanceId, model.slug))
  );
}

function modelKey(selection: Pick<ModelSelection, "instanceId" | "model">): string {
  return `${selection.instanceId}::${selection.model}`;
}

function formatDurationLabel(hours: number): string {
  if (hours === 1) return "1 hour";
  if (hours === 24) return "24 hours (1 day)";
  if (hours === 72) return "72 hours (3 days)";
  return `${hours} hours`;
}

function formatExpiry(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return iso;
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(ms));
}

interface SortableProviderRowProps {
  readonly provider: ServerProvider;
  readonly position: number;
  readonly count: number;
  readonly isLocal: boolean;
  readonly disabledControls: boolean;
  readonly onMove: (steps: -1 | 1) => void;
  readonly onToggleEnabled: (enabled: boolean) => void;
}

function SortableProviderRow(props: SortableProviderRowProps) {
  const gt = useGT();
  const { provider, position, count, isLocal, disabledControls, onMove, onToggleEnabled } = props;
  const label = provider.displayName?.trim() || provider.instanceId;
  const email = provider.auth.email?.trim() || null;
  const { listeners, attributes, setNodeRef, transform, transition, isDragging } = useSortable({
    id: provider.instanceId,
    disabled: disabledControls,
  });

  return (
    <li
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      aria-label={gt`Drag to reorder ${label}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "flex items-center justify-between gap-2 px-2.5 py-2 text-sm transition-colors select-none touch-none",
        disabledControls
          ? "cursor-not-allowed"
          : "cursor-grab hover:bg-muted/40 active:cursor-grabbing",
        isDragging && "relative z-10 rounded-lg bg-background shadow-md ring-1 ring-border",
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span
          aria-hidden
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground/70",
            disabledControls && "opacity-40",
          )}
        >
          <GripVerticalIcon className="size-3.5" />
        </span>
        <span className="w-5 shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
          {position}.
        </span>
        {provider.accentColor ? (
          <span
            aria-hidden
            className="size-2.5 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/15"
            style={{ backgroundColor: provider.accentColor }}
          />
        ) : null}
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium text-foreground">{label}</span>
            {isLocal ? (
              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                {gt`Local`}
              </span>
            ) : null}
          </div>
          {email ? <div className="truncate text-[11px] text-muted-foreground">{email}</div> : null}
        </div>
      </div>

      <div
        className="flex shrink-0 items-center gap-1.5"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="icon-xs"
            disabled={disabledControls || position === 1}
            aria-label={gt`Move ${label} up`}
            onClick={() => onMove(-1)}
          >
            <ArrowUpIcon className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            disabled={disabledControls || position === count}
            aria-label={gt`Move ${label} down`}
            onClick={() => onMove(1)}
          >
            <ArrowDownIcon className="size-3.5" />
          </Button>
        </div>
        <Switch
          checked
          disabled={disabledControls}
          onCheckedChange={(checked) => onToggleEnabled(Boolean(checked))}
          aria-label={gt`Use ${label} as backup`}
        />
      </div>
    </li>
  );
}

interface SortableChainRowProps {
  readonly id: string;
  readonly index: number;
  readonly count: number;
  readonly label: string;
  readonly isLocal: boolean;
  readonly providerExcluded: boolean;
  readonly disabledControls: boolean;
  readonly onMove: (steps: -1 | 1) => void;
  readonly onRemove: () => void;
  readonly onEnableProvider: () => void;
}

function SortableChainRow(props: SortableChainRowProps) {
  const gt = useGT();
  const {
    id,
    index,
    count,
    label,
    isLocal,
    providerExcluded,
    disabledControls,
    onMove,
    onRemove,
    onEnableProvider,
  } = props;
  const { listeners, attributes, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
    disabled: disabledControls,
  });

  return (
    <li
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      aria-label={gt`Drag to reorder ${label}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "flex items-center justify-between gap-2 rounded-md border border-border/70 bg-muted/30 px-2.5 py-1.5 text-sm transition-colors select-none touch-none",
        disabledControls
          ? "cursor-not-allowed"
          : "cursor-grab hover:bg-muted/50 active:cursor-grabbing",
        providerExcluded && "opacity-65",
        isDragging && "relative z-10 bg-background shadow-md ring-1 ring-border",
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground/70",
            disabledControls && "opacity-40",
          )}
        >
          <GripVerticalIcon className="size-3.5" />
        </span>
        <span className="w-5 shrink-0 text-xs font-medium text-muted-foreground tabular-nums">
          {index + 1}.
        </span>
        <span className="truncate">{label}</span>
        {isLocal ? (
          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
            {gt`Local`}
          </span>
        ) : null}
        {providerExcluded ? (
          <button
            type="button"
            className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={onEnableProvider}
          >
            {gt`Skipped · Enable`}
          </button>
        ) : null}
      </div>
      <div
        className="flex shrink-0 items-center gap-1"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <Button
          variant="ghost"
          size="icon-xs"
          disabled={disabledControls || index === 0}
          aria-label={gt`Move ${label} up`}
          onClick={() => onMove(-1)}
        >
          <ArrowUpIcon className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          disabled={disabledControls || index === count - 1}
          aria-label={gt`Move ${label} down`}
          onClick={() => onMove(1)}
        >
          <ArrowDownIcon className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          disabled={disabledControls}
          aria-label={gt`Remove ${label}`}
          onClick={onRemove}
        >
          <Trash2Icon className="size-3.5" />
        </Button>
      </div>
    </li>
  );
}

export function UsageLimitRecoverySettings(props: {
  readonly serverProviders: readonly ServerProvider[];
  readonly showCodexResetControls: boolean;
}) {
  const gt = useGT();
  const setting = useSearchableSetting();
  const settings = useScopedSettings();
  const updateSettings = useUpdateScopedSettings();

  const [pendingModelKey, setPendingModelKey] = useState<string | null>(null);
  const [selectedResetCount, setSelectedResetCount] = useState<number>(1);
  const [resetAuthorizationPending, setResetAuthorizationPending] = useState(false);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));

  const autoResume = settings.autoResumeLimitedThreads;
  const fallbackMode = settings.usageLimitFallbackMode;
  const fallbackChain = settings.usageLimitFallbackChain;
  const providerOrder = settings.usageLimitProviderOrder;
  const disabledProviders = settings.usageLimitDisabledProviders;
  const preferSameProviderAccount = settings.usageLimitPreferSameProviderAccount;
  const allowLocalFallback = settings.usageLimitAllowLocalFallback;
  const localMaxComplexity = settings.usageLimitLocalMaxComplexity;
  const resetWhen = settings.automaticCodexResetWhen;
  const resetDurationHours = settings.automaticCodexResetDurationHours;
  const resetUntil = settings.automaticCodexResetUntil;
  const resetUntilMs = Date.parse(resetUntil ?? "");
  const resetAuthorizationActive = Number.isFinite(resetUntilMs) && resetUntilMs > Date.now();
  const activeResetRemaining = resetAuthorizationActive
    ? (settings.automaticCodexResetRemaining ?? 1)
    : 0;

  const installedProviders = useMemo(
    () => props.serverProviders.filter((provider) => provider.enabled && provider.installed),
    [props.serverProviders],
  );

  const disabledProviderSet = useMemo(() => new Set(disabledProviders), [disabledProviders]);

  const orderedActiveProviders = useMemo(() => {
    const active = installedProviders.filter(
      (provider) => !disabledProviderSet.has(provider.instanceId),
    );
    const rank = new Map<ProviderInstanceId, number>();
    providerOrder.forEach((id, idx) => rank.set(id, idx));
    return active.toSorted((a, b) => {
      const rankA = rank.get(a.instanceId) ?? Number.MAX_SAFE_INTEGER;
      const rankB = rank.get(b.instanceId) ?? Number.MAX_SAFE_INTEGER;
      if (rankA !== rankB) return rankA - rankB;
      const localA = isLocalProvider(a) ? 1 : 0;
      const localB = isLocalProvider(b) ? 1 : 0;
      return localA - localB;
    });
  }, [disabledProviderSet, installedProviders, providerOrder]);

  const excludedProviders = useMemo(
    () => installedProviders.filter((provider) => disabledProviderSet.has(provider.instanceId)),
    [disabledProviderSet, installedProviders],
  );

  const sharedAntigravityWarning = useMemo(() => {
    const antigravity = installedProviders.filter((provider) => provider.driver === "antigravity");
    if (antigravity.length < 2) return false;
    const emails = antigravity
      .map((provider) => provider.auth.email?.trim().toLowerCase() ?? "")
      .filter(Boolean);
    return emails.length >= 2 && new Set(emails).size < emails.length;
  }, [installedProviders]);

  const modelOptions = useMemo(() => {
    const entries: Array<{
      readonly key: string;
      readonly selection: ModelSelection;
      readonly label: string;
      readonly isLocal: boolean;
    }> = [];
    for (const provider of installedProviders) {
      const providerLabel = provider.displayName ?? provider.instanceId;
      for (const model of provider.models) {
        if (model.isLegacy) continue;
        const selection: ModelSelection = {
          instanceId: provider.instanceId,
          model: model.slug,
        };
        entries.push({
          key: modelKey(selection),
          selection,
          label: `${providerLabel} · ${model.name}`,
          isLocal: isLocalModel(provider.instanceId, model.slug),
        });
      }
    }
    return entries;
  }, [installedProviders]);

  const modelLabelMap = useMemo(() => {
    const map = new Map<string, { readonly label: string; readonly isLocal: boolean }>();
    for (const option of modelOptions) {
      map.set(option.key, { label: option.label, isLocal: option.isLocal });
    }
    return map;
  }, [modelOptions]);

  const availableToAdd = useMemo(() => {
    const chosen = new Set(fallbackChain.map(modelKey));
    return modelOptions.filter((option) => !chosen.has(option.key));
  }, [fallbackChain, modelOptions]);

  const commitProviderOrder = (nextIds: readonly ProviderInstanceId[]) => {
    updateSettings({ usageLimitProviderOrder: [...nextIds] });
  };

  const handleProviderDragEnd = (event: DragEndEvent) => {
    if (event.over === null || event.active.id === event.over.id) return;
    const ids = orderedActiveProviders.map((provider) => provider.instanceId);
    const oldIndex = ids.indexOf(String(event.active.id) as ProviderInstanceId);
    const newIndex = ids.indexOf(String(event.over.id) as ProviderInstanceId);
    if (oldIndex === -1 || newIndex === -1) return;
    commitProviderOrder(arrayMove(ids, oldIndex, newIndex));
  };

  const moveProvider = (index: number, delta: -1 | 1) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= orderedActiveProviders.length) return;
    const ids = orderedActiveProviders.map((provider) => provider.instanceId);
    commitProviderOrder(arrayMove(ids, index, nextIndex));
  };

  const setProviderBackupEnabled = (instanceId: ProviderInstanceId, enabled: boolean) => {
    if (enabled) {
      const nextDisabled = disabledProviders.filter((id) => id !== instanceId);
      const nextOrder = providerOrder.includes(instanceId)
        ? providerOrder
        : [...orderedActiveProviders.map((p) => p.instanceId), instanceId];
      updateSettings({
        usageLimitDisabledProviders: nextDisabled,
        usageLimitProviderOrder: nextOrder,
      });
      return;
    }
    if (disabledProviderSet.has(instanceId)) return;
    updateSettings({
      usageLimitDisabledProviders: [...disabledProviders, instanceId],
    });
  };

  const addChainEntry = () => {
    const key = pendingModelKey ?? availableToAdd[0]?.key;
    if (!key) return;
    const option = modelOptions.find((entry) => entry.key === key);
    if (!option) return;
    updateSettings({
      usageLimitFallbackChain: [...fallbackChain, option.selection],
    });
    setPendingModelKey(null);
  };

  const moveChainEntry = (index: number, delta: -1 | 1) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= fallbackChain.length) return;
    updateSettings({ usageLimitFallbackChain: arrayMove([...fallbackChain], index, nextIndex) });
  };

  const handleChainDragEnd = (event: DragEndEvent) => {
    if (event.over === null || event.active.id === event.over.id) return;
    const ids = fallbackChain.map((entry, index) => `${modelKey(entry)}:${index}`);
    const oldIndex = ids.indexOf(String(event.active.id));
    const newIndex = ids.indexOf(String(event.over.id));
    if (oldIndex === -1 || newIndex === -1) return;
    updateSettings({ usageLimitFallbackChain: arrayMove([...fallbackChain], oldIndex, newIndex) });
  };

  const removeChainEntry = (index: number) => {
    updateSettings({
      usageLimitFallbackChain: fallbackChain.filter((_, idx) => idx !== index),
    });
  };

  const changeResetAuthorization = async () => {
    setResetAuthorizationPending(true);
    try {
      if (resetAuthorizationActive) {
        await updateSettings({
          automaticCodexResetUntil: null,
          automaticCodexResetRemaining: null,
        });
        return;
      }
      const countLabel =
        selectedResetCount === 1
          ? "1 banked Codex reset"
          : `${selectedResetCount} banked Codex resets`;
      const triggerLabel =
        resetWhen === "always_first"
          ? "before switching to another provider"
          : "only if no backup provider can continue";
      const confirmed = await ensureLocalApi().dialogs.confirm(
        gt`Authorize up to ${countLabel} in the next ${formatDurationLabel(resetDurationHours)}? M3 will spend a credit ${triggerLabel}. You can cancel this authorization here at any time.`,
        { variant: "destructive" },
      );
      if (!confirmed) return;
      await updateSettings({
        automaticCodexResetUntil: new Date(
          Date.now() + resetDurationHours * 60 * 60 * 1000,
        ).toISOString(),
        automaticCodexResetRemaining: selectedResetCount,
      });
    } finally {
      setResetAuthorizationPending(false);
    }
  };

  const fallbackModeDescription =
    fallbackMode === "dynamic"
      ? gt`Automatically picks an available backup model matching the task's reasoning effort (light, standard, or complex). Switching shares conversation context with that provider.`
      : fallbackMode === "chain"
        ? gt`Tries your ordered backup models from top to bottom, skipping any that are unavailable or at their limit. If none can run, M3 waits for the original reset instead of picking an unlisted model.`
        : gt`Never switches to another provider automatically. Waits until the original provider resets (or uses a preauthorized Codex reset credit if enabled below).`;

  const providerOrderFlowText = useMemo(() => {
    const names = orderedActiveProviders.map((p) => p.displayName?.trim() || p.instanceId);
    const steps = [
      gt`Active account`,
      ...(preferSameProviderAccount ? [gt`Other account of same provider`] : []),
      ...names,
      gt`Wait for reset`,
    ];
    return steps.join(" → ");
  }, [gt, orderedActiveProviders, preferSameProviderAccount]);

  const isProviderOrderCustomized = providerOrder.length > 0 || disabledProviders.length > 0;
  const chainItemIds = fallbackChain.map((entry, index) => `${modelKey(entry)}:${index}`);

  return (
    <>
      <SettingsRow
        serverScoped
        {...setting("usage-limit-fallback-mode")}
        description={fallbackModeDescription}
        settingKeys={["usageLimitFallbackMode"]}
        resetAction={
          fallbackMode !== DEFAULT_UNIFIED_SETTINGS.usageLimitFallbackMode ? (
            <SettingResetButton
              ariaLabel={gt`Reset fallback behavior to default`}
              onClick={() =>
                updateSettings({
                  usageLimitFallbackMode: DEFAULT_UNIFIED_SETTINGS.usageLimitFallbackMode,
                })
              }
            />
          ) : null
        }
        control={
          <Select
            value={fallbackMode}
            disabled={!autoResume}
            onValueChange={(value) => {
              if (value === "dynamic" || value === "chain" || value === "wait") {
                updateSettings({ usageLimitFallbackMode: value });
              }
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-full sm:w-64"
              aria-label={gt`When a usage limit is hit`}
            >
              <SelectValue>
                {(value: string | null) =>
                  FALLBACK_MODE_OPTIONS.find((option) => option.value === value)?.label
                }
              </SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {FALLBACK_MODE_OPTIONS.map((option) => (
                <SelectItem hideIndicator key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />

      {fallbackMode !== "wait" ? (
        <SettingsRow
          serverScoped
          {...setting("usage-limit-prefer-same-provider")}
          description={gt`Try another separate account of the same provider first (for example, Work → Personal) before switching to a different provider in your backup list.`}
          settingKeys={["usageLimitPreferSameProviderAccount"]}
          resetAction={
            preferSameProviderAccount !==
            DEFAULT_UNIFIED_SETTINGS.usageLimitPreferSameProviderAccount ? (
              <SettingResetButton
                ariaLabel={gt`Reset same-provider account preference to default`}
                onClick={() =>
                  updateSettings({
                    usageLimitPreferSameProviderAccount:
                      DEFAULT_UNIFIED_SETTINGS.usageLimitPreferSameProviderAccount,
                  })
                }
              />
            ) : null
          }
          control={
            <ScopedSwitch
              settingKeys={["usageLimitPreferSameProviderAccount"]}
              disabled={!autoResume}
              checked={preferSameProviderAccount}
              onCheckedChange={(checked) =>
                updateSettings({ usageLimitPreferSameProviderAccount: Boolean(checked) })
              }
              aria-label={gt`Try another account of the same provider first`}
            />
          }
        />
      ) : null}

      {fallbackMode !== "wait" && sharedAntigravityWarning ? (
        <div className="mx-4 my-2 flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-900 sm:mx-5 dark:text-amber-200">
          <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <p className="leading-relaxed">
            {gt`Both Antigravity instances currently report the same signed-in account. On the updated M3 Code build (which isolates each account via file-based token storage), sign out and re-authorize one instance with your second account so chats and usage bars stay separate.`}
          </p>
        </div>
      ) : null}

      {fallbackMode === "dynamic" ? (
        <div
          {...setting("usage-limit-provider-order")}
          className="space-y-3 border-t border-border/60 px-4 py-3 sm:px-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="text-sm font-medium text-foreground">
                {gt`Backup provider priority`}
              </div>
              <p className="text-xs text-muted-foreground">
                {gt`Drag providers to choose which one M3 tries first when your active account hits a limit. Toggle a provider off to never switch to it automatically.`}
              </p>
              <p className="pt-0.5 text-[11px] font-medium text-foreground/80">
                {providerOrderFlowText}
              </p>
            </div>
            {isProviderOrderCustomized ? (
              <Button
                variant="ghost"
                size="xs"
                disabled={!autoResume}
                onClick={() =>
                  updateSettings({
                    usageLimitProviderOrder: [],
                    usageLimitDisabledProviders: [],
                  })
                }
              >
                <RotateCcwIcon className="size-3" />
                {gt`Reset order`}
              </Button>
            ) : null}
          </div>

          {orderedActiveProviders.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
              {gt`All backup providers are turned off. M3 will wait for your active account to reset.`}
            </p>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              modifiers={[restrictToVerticalAxis, restrictToParentElement]}
              onDragEnd={handleProviderDragEnd}
            >
              <SortableContext
                items={orderedActiveProviders.map((provider) => provider.instanceId)}
                strategy={verticalListSortingStrategy}
              >
                <ol
                  aria-label={gt`Backup providers, highest priority first`}
                  className="divide-y divide-border/60 rounded-lg border border-border/70 bg-muted/20"
                >
                  {orderedActiveProviders.map((provider, index) => (
                    <SortableProviderRow
                      key={provider.instanceId}
                      provider={provider}
                      position={index + 1}
                      count={orderedActiveProviders.length}
                      isLocal={isLocalProvider(provider)}
                      disabledControls={!autoResume}
                      onMove={(delta) => moveProvider(index, delta)}
                      onToggleEnabled={(enabled) =>
                        setProviderBackupEnabled(provider.instanceId, enabled)
                      }
                    />
                  ))}
                </ol>
              </SortableContext>
            </DndContext>
          )}

          {excludedProviders.length > 0 ? (
            <div className="space-y-1.5 pt-1">
              <div className="text-xs font-medium text-muted-foreground">
                {gt`Excluded from backup (never used automatically)`}
              </div>
              <ul className="divide-y divide-border/50 rounded-lg border border-dashed border-border/70 bg-muted/10">
                {excludedProviders.map((provider) => {
                  const label = provider.displayName?.trim() || provider.instanceId;
                  const email = provider.auth.email?.trim() || null;
                  return (
                    <li
                      key={provider.instanceId}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-sm text-muted-foreground"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        {provider.accentColor ? (
                          <span
                            aria-hidden
                            className="size-2.5 shrink-0 rounded-full opacity-50"
                            style={{ backgroundColor: provider.accentColor }}
                          />
                        ) : null}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate">{label}</span>
                            {isLocalProvider(provider) ? (
                              <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                                {gt`Local`}
                              </span>
                            ) : null}
                          </div>
                          {email ? <div className="truncate text-[11px]">{email}</div> : null}
                        </div>
                      </div>
                      <Switch
                        checked={false}
                        disabled={!autoResume}
                        onCheckedChange={(checked) =>
                          setProviderBackupEnabled(provider.instanceId, Boolean(checked))
                        }
                        aria-label={gt`Use ${label} as backup`}
                      />
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {fallbackMode === "chain" ? (
        <div
          {...setting("usage-limit-provider-order")}
          className="space-y-3 border-t border-border/60 px-4 py-3 sm:px-5"
        >
          <div className="space-y-0.5">
            <div className="text-sm font-medium text-foreground">{gt`Ordered backup models`}</div>
            <p className="text-xs text-muted-foreground">
              {preferSameProviderAccount
                ? gt`Drag to reorder. Switch order: selected account → other account of same provider → this list top to bottom → wait for original reset.`
                : gt`Drag to reorder. Switch order: selected account → this list top to bottom → wait for original reset.`}
            </p>
          </div>

          {fallbackChain.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
              {gt`No backup models added yet. Add one below, or M3 will wait for the limit to reset.`}
            </p>
          ) : (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              modifiers={[restrictToVerticalAxis, restrictToParentElement]}
              onDragEnd={handleChainDragEnd}
            >
              <SortableContext items={chainItemIds} strategy={verticalListSortingStrategy}>
                <ol className="space-y-1.5">
                  {fallbackChain.map((entry, index) => {
                    const key = modelKey(entry);
                    const id = `${key}:${index}`;
                    const info = modelLabelMap.get(key);
                    const label = info?.label ?? `${entry.instanceId} · ${entry.model}`;
                    const local = info?.isLocal ?? isLocalModel(entry.instanceId, entry.model);
                    return (
                      <SortableChainRow
                        key={id}
                        id={id}
                        index={index}
                        count={fallbackChain.length}
                        label={label}
                        isLocal={local}
                        providerExcluded={disabledProviderSet.has(entry.instanceId)}
                        disabledControls={!autoResume}
                        onMove={(delta) => moveChainEntry(index, delta)}
                        onRemove={() => removeChainEntry(index)}
                        onEnableProvider={() => setProviderBackupEnabled(entry.instanceId, true)}
                      />
                    );
                  })}
                </ol>
              </SortableContext>
            </DndContext>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={pendingModelKey ?? availableToAdd[0]?.key ?? null}
              disabled={!autoResume || availableToAdd.length === 0}
              onValueChange={(value) => {
                if (typeof value === "string") setPendingModelKey(value);
              }}
            >
              <SelectTrigger
                size="sm"
                className="min-w-0 flex-1 sm:max-w-sm"
                aria-label={gt`Add backup model`}
              >
                <SelectValue>
                  {(value: string | null) =>
                    availableToAdd.length === 0
                      ? gt`All installed models are already in the list`
                      : (availableToAdd.find((option) => option.key === value)?.label ??
                        availableToAdd[0]?.label)
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="start" alignItemWithTrigger={false}>
                {availableToAdd.map((option) => (
                  <SelectItem hideIndicator key={option.key} value={option.key}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
            <Button
              variant="outline"
              size="sm"
              disabled={!autoResume || availableToAdd.length === 0}
              onClick={addChainEntry}
            >
              <PlusIcon className="size-3.5" />
              {gt`Add backup`}
            </Button>
          </div>
        </div>
      ) : null}

      {fallbackMode !== "wait" ? (
        <SettingsRow
          serverScoped
          {...setting("usage-limit-allow-local-fallback")}
          description={gt`When no cloud backup is available for light or standard work, M3 can launch LM Studio and continue on a local model. Turn off to keep chats on cloud providers and wait for a reset instead.`}
          settingKeys={["usageLimitAllowLocalFallback"]}
          resetAction={
            allowLocalFallback !== DEFAULT_UNIFIED_SETTINGS.usageLimitAllowLocalFallback ? (
              <SettingResetButton
                ariaLabel={gt`Reset local fallback to default`}
                onClick={() =>
                  updateSettings({
                    usageLimitAllowLocalFallback:
                      DEFAULT_UNIFIED_SETTINGS.usageLimitAllowLocalFallback,
                  })
                }
              />
            ) : null
          }
          control={
            <ScopedSwitch
              settingKeys={["usageLimitAllowLocalFallback"]}
              disabled={!autoResume}
              checked={allowLocalFallback}
              onCheckedChange={(checked) =>
                updateSettings({ usageLimitAllowLocalFallback: Boolean(checked) })
              }
              aria-label={gt`Allow local model fallback`}
            />
          }
        />
      ) : null}

      {fallbackMode !== "wait" && allowLocalFallback ? (
        <SettingsRow
          serverScoped
          {...setting("usage-limit-local-max-complexity")}
          description={gt`Local models in your backup flow only run when the task's reasoning effort is within this limit; harder tasks skip local and wait for the cloud account to reset.`}
          settingKeys={["usageLimitLocalMaxComplexity"]}
          resetAction={
            localMaxComplexity !== DEFAULT_UNIFIED_SETTINGS.usageLimitLocalMaxComplexity ? (
              <SettingResetButton
                ariaLabel={gt`Reset local complexity limit to default`}
                onClick={() =>
                  updateSettings({
                    usageLimitLocalMaxComplexity:
                      DEFAULT_UNIFIED_SETTINGS.usageLimitLocalMaxComplexity,
                  })
                }
              />
            ) : null
          }
          control={
            <Select
              value={localMaxComplexity}
              disabled={!autoResume}
              onValueChange={(value) => {
                if (value === "quick" || value === "standard" || value === "any") {
                  updateSettings({ usageLimitLocalMaxComplexity: value });
                }
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-full sm:w-56"
                aria-label={gt`Max task complexity for local fallback`}
              >
                <SelectValue>
                  {(value: string | null) =>
                    LOCAL_MAX_COMPLEXITY_OPTIONS.find((option) => option.value === value)?.label
                  }
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {LOCAL_MAX_COMPLEXITY_OPTIONS.map((option) => (
                  <SelectItem hideIndicator key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      ) : null}

      {props.showCodexResetControls ? (
        <div className="space-y-3 border-t border-border/60 px-4 py-3 sm:px-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 space-y-1">
              <div className="text-sm font-medium text-foreground">
                {gt`Banked Codex reset preauthorization`}
              </div>
              <p className="text-xs text-muted-foreground">
                {gt`Let M3 spend a banked Codex reset credit automatically during the time window you choose. Credits are never spent unless you explicitly authorize them here.`}
              </p>
              <p
                className={
                  resetAuthorizationActive
                    ? "text-xs font-medium text-foreground"
                    : "text-xs text-muted-foreground"
                }
              >
                {resetAuthorizationActive && resetUntil
                  ? activeResetRemaining === 1
                    ? gt`Active: 1 reset remaining until ${formatExpiry(resetUntil)}.`
                    : gt`Active: ${activeResetRemaining} resets remaining until ${formatExpiry(resetUntil)}.`
                  : gt`Not authorized.`}
              </p>
            </div>
            <Button
              variant={resetAuthorizationActive ? "outline" : "default"}
              disabled={resetAuthorizationPending || (!autoResume && !resetAuthorizationActive)}
              onClick={() => void changeResetAuthorization()}
            >
              {resetAuthorizationActive
                ? gt`Cancel authorization`
                : selectedResetCount === 1
                  ? gt`Authorize 1 reset`
                  : gt`Authorize ${selectedResetCount} resets`}
            </Button>
          </div>

          <div className="grid gap-3 pt-1 sm:grid-cols-3">
            <label className="space-y-1 text-xs">
              <span className="block font-medium text-muted-foreground">
                {gt`When to use credit`}
              </span>
              <Select
                value={resetWhen}
                onValueChange={(value) => {
                  if (value === "no_backup" || value === "always_first") {
                    updateSettings({ automaticCodexResetWhen: value });
                  }
                }}
              >
                <SelectTrigger size="sm" className="w-full" aria-label={gt`When to use credit`}>
                  <SelectValue>
                    {(value: string | null) =>
                      RESET_WHEN_OPTIONS.find((option) => option.value === value)?.label
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="start" alignItemWithTrigger={false}>
                  {RESET_WHEN_OPTIONS.map((option) => (
                    <SelectItem hideIndicator key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="block font-medium text-muted-foreground">{gt`Window`}</span>
              <Select
                value={String(resetDurationHours)}
                disabled={resetAuthorizationActive}
                onValueChange={(value) => {
                  const parsed = Number(value);
                  if (RESET_DURATION_OPTIONS.includes(parsed as AutomaticCodexResetDurationHours)) {
                    updateSettings({
                      automaticCodexResetDurationHours: parsed as AutomaticCodexResetDurationHours,
                    });
                  }
                }}
              >
                <SelectTrigger size="sm" className="w-full" aria-label={gt`Authorization window`}>
                  <SelectValue>
                    {(value: string | null) =>
                      value ? formatDurationLabel(Number(value)) : undefined
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="start" alignItemWithTrigger={false}>
                  {RESET_DURATION_OPTIONS.map((hours) => (
                    <SelectItem hideIndicator key={hours} value={String(hours)}>
                      {formatDurationLabel(hours)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="block font-medium text-muted-foreground">{gt`Max resets`}</span>
              <Select
                value={String(selectedResetCount)}
                disabled={resetAuthorizationActive}
                onValueChange={(value) => {
                  const parsed = Number(value);
                  if (parsed === 1 || parsed === 2 || parsed === 3) {
                    setSelectedResetCount(parsed);
                  }
                }}
              >
                <SelectTrigger size="sm" className="w-full" aria-label={gt`Max resets`}>
                  <SelectValue>
                    {(value: string | null) =>
                      value === "1" ? gt`1 reset` : value ? gt`${value} resets` : undefined
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup align="start" alignItemWithTrigger={false}>
                  {RESET_COUNT_OPTIONS.map((count) => (
                    <SelectItem hideIndicator key={count} value={String(count)}>
                      {count === 1 ? gt`1 reset` : gt`${count} resets`}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </label>
          </div>
        </div>
      ) : null}
    </>
  );
}
