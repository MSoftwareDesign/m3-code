import * as Schema from "effect/Schema";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { Toolbar } from "@base-ui/react/toolbar";
import { type ProviderInstanceId } from "@t3tools/contracts";
import { memo, type Dispatch, type SetStateAction, useLayoutEffect, useRef, useState } from "react";
import { msg, T, useMessages } from "gt-react";
import { CloudDownloadIcon, PlusIcon, StarIcon } from "lucide-react";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import lmStudioLogo from "./lm-studio-logo.png";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { cn } from "~/lib/utils";
import type { MessageResolver } from "../../i18n/messages";
import {
  isProviderInstancePickerReady,
  shouldShowInstanceBadge,
  type ProviderInstanceEntry,
} from "../../providerInstances";

function describeUnavailableInstance(
  entry: ProviderInstanceEntry,
  resolve: MessageResolver,
): string {
  const label = entry.displayName;
  // An unavailable instance (a driver this build lacks or the policy leaves out) says why instead.
  if ((!entry.enabled && entry.isAvailable) || entry.status === "disabled") {
    return resolve(msg`${{ label }}: Disabled in settings.`);
  }
  if (entry.status === "ready" && entry.isAvailable) {
    return label;
  }
  const message = entry.snapshot.message?.trim();
  if (message) {
    return resolve(
      entry.status === "error"
        ? msg`${{ label }}: Unavailable. ${{ message }}`
        : entry.status === "warning"
          ? msg`${{ label }}: Limited. ${{ message }}`
          : msg`${{ label }}: Not ready. ${{ message }}`,
    );
  }
  return resolve(
    entry.status === "error"
      ? msg`${{ label }}: Unavailable.`
      : entry.status === "warning"
        ? msg`${{ label }}: Limited.`
        : msg`${{ label }}: Not ready.`,
  );
}

const PICKER_TOOLTIP_SIDE = "left" as const;
const PICKER_TOOLTIP_SIDE_OFFSET = 8;
const RAIL_BUTTON_CLASS_NAME =
  "relative isolate flex w-full cursor-pointer aspect-square items-center justify-center rounded-md transition-colors hover:bg-foreground/10 focus-visible:bg-foreground/10 focus-visible:outline-none";

const ModelPickerSidebarItem = memo(function ModelPickerSidebarItem(props: {
  entry: ProviderInstanceEntry;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  selected: boolean;
  hovered: boolean;
  disabledInstanceIds: ReadonlySet<ProviderInstanceId> | undefined;
  selectableUnavailableInstanceIds: ReadonlySet<ProviderInstanceId> | undefined;
  getDisabledInstanceTooltip: ((entry: ProviderInstanceEntry) => string) | undefined;
  messageResolver: MessageResolver;
  onSelectInstance: (instanceId: ProviderInstanceId | "favorites") => void;
  setHoveredInstanceId: Dispatch<SetStateAction<ProviderInstanceId | null>>;
}) {
  const isUnavailable = !isProviderInstancePickerReady(props.entry);
  const isContextDisabled = props.disabledInstanceIds?.has(props.entry.instanceId) ?? false;
  const unavailableSelectionIsReachable =
    props.selectableUnavailableInstanceIds?.has(props.entry.instanceId) ?? false;
  const isDisabled = (isUnavailable && !unavailableSelectionIsReachable) || isContextDisabled;
  const showInstanceBadge = shouldShowInstanceBadge(props.entry, props.instanceEntries);
  const tooltip = isUnavailable
    ? describeUnavailableInstance(props.entry, props.messageResolver)
    : isContextDisabled
      ? (props.getDisabledInstanceTooltip?.(props.entry) ?? props.entry.displayName)
      : props.entry.displayName;

  const button = (
    <Toolbar.Button
      className={cn(
        RAIL_BUTTON_CLASS_NAME,
        isDisabled && "opacity-50 cursor-not-allowed hover:bg-transparent",
      )}
      data-provider-accent-color={props.entry.accentColor}
      onClick={() => !isDisabled && props.onSelectInstance(props.entry.instanceId)}
      onMouseEnter={() => props.setHoveredInstanceId(props.entry.instanceId)}
      onMouseLeave={() =>
        props.setHoveredInstanceId((current) =>
          current === props.entry.instanceId ? null : current,
        )
      }
      onFocus={() => props.setHoveredInstanceId(props.entry.instanceId)}
      onBlur={() =>
        props.setHoveredInstanceId((current) =>
          current === props.entry.instanceId ? null : current,
        )
      }
      disabled={isDisabled}
      focusableWhenDisabled={!isDisabled}
      aria-pressed={props.selected}
      type="button"
      aria-label={isUnavailable || isContextDisabled ? tooltip : props.entry.displayName}
    >
      <ProviderInstanceIcon
        driverKind={props.entry.driverKind}
        displayName={props.entry.displayName}
        accentColor={props.entry.accentColor}
        acpRegistryAgentId={props.entry.acpRegistryAgentId}
        acpRegistryIconUrl={props.entry.acpRegistryIconUrl}
        showBadge={showInstanceBadge}
        className="size-6 z-30"
        iconClassName="size-5"
        indicatorBackground={
          props.hovered && !isDisabled
            ? "var(--muted)"
            : props.selected
              ? "var(--background)"
              : "color-mix(in oklab, var(--muted) 30%, transparent)"
        }
        {...(props.entry.accentColor ? { badgeClassName: "h-3 min-w-3 px-0.5 text-5xs" } : {})}
      />
    </Toolbar.Button>
  );

  const trigger = isDisabled ? <span className="relative block w-full">{button}</span> : button;

  return (
    <div className="relative w-full" data-model-picker-provider={props.entry.instanceId}>
      <Tooltip>
        <TooltipTrigger render={trigger} />
        <TooltipPopup
          side={PICKER_TOOLTIP_SIDE}
          sideOffset={PICKER_TOOLTIP_SIDE_OFFSET}
          align="center"
        >
          {tooltip}
        </TooltipPopup>
      </Tooltip>
    </div>
  );
});

export const ModelPickerSidebar = memo(function ModelPickerSidebar(props: {
  selectedInstanceId: ProviderInstanceId | "favorites";
  onSelectInstance: (instanceId: ProviderInstanceId | "favorites") => void;
  onFocusSearch: () => void;
  instanceEntries: ReadonlyArray<ProviderInstanceEntry>;
  showFavorites?: boolean;
  disabledInstanceIds?: ReadonlySet<ProviderInstanceId>;
  selectableUnavailableInstanceIds?: ReadonlySet<ProviderInstanceId>;
  getDisabledInstanceTooltip?: (entry: ProviderInstanceEntry) => string;
  /** Pins an Add provider action under the scrolling provider list. */
  onAddProvider?: () => void;
  onOpenLocalModels?: () => void;
  localModelsOpen?: boolean;
  /** True when LM Studio already has its own purple provider tab in the rail for picking models. */
  hasLmStudioModelTab?: boolean;
}) {
  const m = useMessages();
  const showFavorites = props.showFavorites ?? true;
  const [storedOrder, setStoredOrder] = useLocalStorage(
    "t3code:model-picker-provider-order",
    [],
    Schema.Array(Schema.String),
  );
  const providerIds = [...props.instanceEntries]
    .sort((a, b) => Number(b.driverKind === "codex") - Number(a.driverKind === "codex"))
    .map((entry) => entry.instanceId);
  const defaultOrder = [
    ...providerIds,
    ...(showFavorites ? ["favorites"] : []),
    ...(props.onOpenLocalModels ? ["local-model-library"] : []),
  ];
  const railOrder = [...new Set([...storedOrder, ...defaultOrder])].filter((id) =>
    defaultOrder.includes(id),
  );
  const moveIcon = (source: string, target: string) => {
    const from = railOrder.indexOf(source);
    const to = railOrder.indexOf(target);
    if (from === -1 || to === -1 || from === to) return;
    const next = [...railOrder];
    next.splice(from, 1);
    next.splice(to, 0, source);
    setStoredOrder([...next, ...storedOrder.filter((id) => !next.includes(id))]);
  };
  const [hoveredInstanceId, setHoveredInstanceId] = useState<ProviderInstanceId | null>(null);
  const sidebarContentRef = useRef<HTMLDivElement>(null);
  const [selectedIndicatorTop, setSelectedIndicatorTop] = useState<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the selected provider item's DOM offset to position the selection indicator
  useLayoutEffect(() => {
    const content = sidebarContentRef.current;
    if (!content) {
      return;
    }
    const selectedItem = Array.from(
      content.querySelectorAll<HTMLElement>("[data-model-picker-order-key]"),
    ).find(
      (item) =>
        item.dataset.modelPickerOrderKey ===
        (props.localModelsOpen ? "local-model-library" : props.selectedInstanceId),
    );
    if (!selectedItem) {
      setSelectedIndicatorTop(null);
      return;
    }
    setSelectedIndicatorTop(selectedItem.offsetTop + selectedItem.offsetHeight / 2 - 10);
  }, [
    // Adding, removing or reordering providers moves the selected item, so the indicator re-measures.
    props.instanceEntries,
    storedOrder,
    props.selectedInstanceId,
    props.localModelsOpen,
    showFavorites,
  ]);

  const favoritesButton = (
    <div className="relative w-full" data-model-picker-provider="favorites">
      <Tooltip>
        <TooltipTrigger
          render={
            <Toolbar.Button
              className={RAIL_BUTTON_CLASS_NAME}
              onClick={() => props.onSelectInstance("favorites")}
              type="button"
              aria-label={m(msg("Favorites"))}
              aria-pressed={!props.localModelsOpen && props.selectedInstanceId === "favorites"}
            >
              <StarIcon className="size-5 fill-current shrink-0" aria-hidden />
            </Toolbar.Button>
          }
        />
        <TooltipPopup
          side={PICKER_TOOLTIP_SIDE}
          sideOffset={PICKER_TOOLTIP_SIDE_OFFSET}
          align="center"
        >
          <T>Favorites · models you’ve starred</T>
        </TooltipPopup>
      </Tooltip>
    </div>
  );
  const localButton = (
    <div className="relative w-full" data-model-picker-provider="local-model-library">
      <Tooltip>
        <TooltipTrigger
          render={
            <Toolbar.Button
              className={RAIL_BUTTON_CLASS_NAME}
              onClick={props.onOpenLocalModels}
              type="button"
              aria-label={
                props.hasLmStudioModelTab ? m(msg("LM Studio Manager")) : m(msg("LM Studio"))
              }
              aria-pressed={Boolean(props.localModelsOpen)}
            >
              {props.hasLmStudioModelTab ? (
                <CloudDownloadIcon className="size-4.5 shrink-0" aria-hidden />
              ) : (
                <img
                  src={lmStudioLogo}
                  alt=""
                  draggable={false}
                  className="size-5 shrink-0 rounded-sm"
                />
              )}
            </Toolbar.Button>
          }
        />
        <TooltipPopup
          side={PICKER_TOOLTIP_SIDE}
          sideOffset={PICKER_TOOLTIP_SIDE_OFFSET}
          align="center"
        >
          {props.hasLmStudioModelTab ? (
            <T>LM Studio Manager · Fit, Discover &amp; Setup</T>
          ) : (
            <T>LM Studio</T>
          )}
        </TooltipPopup>
      </Tooltip>
    </div>
  );

  return (
    <Toolbar.Root
      className="flex w-11 shrink-0 flex-col overflow-hidden bg-muted/30"
      data-model-picker-sidebar="true"
      aria-label={m(msg("Providers"))}
      orientation="vertical"
      onKeyDown={(event) => {
        if (
          event.altKey &&
          !event.metaKey &&
          !event.ctrlKey &&
          !event.shiftKey &&
          (event.key === "ArrowUp" || event.key === "ArrowDown") &&
          event.target instanceof Element
        ) {
          const source = event.target.closest<HTMLElement>("[data-model-picker-order-key]")?.dataset
            .modelPickerOrderKey;
          if (source) {
            event.preventDefault();
            event.stopPropagation();
            const next = railOrder[railOrder.indexOf(source) + (event.key === "ArrowUp" ? -1 : 1)];
            if (next) moveIcon(source, next);
          }
          return;
        }
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (event.key === "ArrowRight") {
          event.preventDefault();
          props.onFocusSearch();
          return;
        }
      }}
    >
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div ref={sidebarContentRef} className="relative flex min-h-full flex-col gap-1 p-1">
          {selectedIndicatorTop !== null ? (
            <div
              data-model-picker-selected-indicator="true"
              className="pointer-events-none absolute right-1 z-10 h-5 w-0.75 rounded-full bg-primary transition-[top] duration-200 ease-out forced-colors:bg-[Highlight] motion-reduce:transition-none"
              style={{ top: selectedIndicatorTop }}
            />
          ) : null}
          {railOrder.map((id) => {
            const entry = props.instanceEntries.find((item) => item.instanceId === id);
            return (
              <div
                className="relative w-full"
                key={id}
                data-model-picker-order-key={id}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData("application/x-t3-provider-order", id);
                  event.dataTransfer.effectAllowed = "move";
                }}
                onDragOver={(event) => {
                  if (!event.dataTransfer.types.includes("application/x-t3-provider-order")) return;
                  event.preventDefault();
                  event.dataTransfer.dropEffect = "move";
                }}
                onDrop={(event) => {
                  const source = event.dataTransfer.getData("application/x-t3-provider-order");
                  if (!source) return;
                  event.preventDefault();
                  moveIcon(source, id);
                }}
              >
                {id === "favorites" ? (
                  favoritesButton
                ) : id === "local-model-library" ? (
                  localButton
                ) : entry ? (
                  <ModelPickerSidebarItem
                    entry={entry}
                    instanceEntries={props.instanceEntries}
                    selected={
                      !props.localModelsOpen && props.selectedInstanceId === entry.instanceId
                    }
                    hovered={hoveredInstanceId === entry.instanceId}
                    disabledInstanceIds={props.disabledInstanceIds}
                    selectableUnavailableInstanceIds={props.selectableUnavailableInstanceIds}
                    getDisabledInstanceTooltip={props.getDisabledInstanceTooltip}
                    messageResolver={m}
                    onSelectInstance={props.onSelectInstance}
                    setHoveredInstanceId={setHoveredInstanceId}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
      {props.onAddProvider ? (
        <div className="shrink-0 p-1 pt-0">
          <Tooltip>
            <TooltipTrigger
              render={
                <Toolbar.Button
                  className={cn(
                    RAIL_BUTTON_CLASS_NAME,
                    "text-muted-foreground hover:text-foreground focus-visible:text-foreground",
                  )}
                  onClick={props.onAddProvider}
                  type="button"
                  aria-label={m(msg("Add provider"))}
                >
                  <PlusIcon className="size-5 shrink-0" aria-hidden />
                </Toolbar.Button>
              }
            />
            <TooltipPopup
              side={PICKER_TOOLTIP_SIDE}
              sideOffset={PICKER_TOOLTIP_SIDE_OFFSET}
              align="center"
            >
              <T>Add provider</T>
            </TooltipPopup>
          </Tooltip>
        </div>
      ) : null}
    </Toolbar.Root>
  );
});
