import type { EnvironmentId } from "@t3tools/contracts";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { T, useGT } from "gt-react";
import {
  ArrowUpRightIcon,
  Maximize2Icon,
  Minimize2Icon,
  MonitorIcon,
  PanelTopIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";

import { cn } from "../../lib/utils";
import { useComputerUsePreviewStore } from "../../computerUsePreviewStore";
import {
  computerObservationLabel,
  observedLiveTarget,
  observedWindowEntries,
} from "./computerObservation.logic";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";

type LiveWindowStatus = "connecting" | "playing" | "permission" | "window" | "stream";
type PipCorner = "bottom-right" | "bottom-left" | "top-right" | "top-left";
type PipDockMode = "island" | "corner";

const PIP_CORNER_STORAGE_KEY = "m3.facetimePipCorner.v1";
const PIP_DOCK_STORAGE_KEY = "m3.facetimePipDock.v1";
const PIP_EDGE_X = 20;
const PIP_ISLAND_TOP = 6;
const PIP_TOP_INSET = 96;
const PIP_BOTTOM_INSET = 96;
const PIP_SPRING_TRANSITION =
  "transform 340ms cubic-bezier(0.22, 1, 0.36, 1), width 220ms cubic-bezier(0.22, 1, 0.36, 1)";

function readStoredDockMode(): PipDockMode {
  if (typeof window === "undefined") return "island";
  try {
    const raw = window.localStorage.getItem(PIP_DOCK_STORAGE_KEY);
    if (raw === "island" || raw === "corner") return raw;
  } catch {
    // Ignore storage read errors.
  }
  return "island";
}

function writeStoredDockMode(mode: PipDockMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PIP_DOCK_STORAGE_KEY, mode);
  } catch {
    // Ignore storage write errors.
  }
}

function readStoredCorner(): PipCorner {
  if (typeof window === "undefined") return "bottom-right";
  try {
    const raw = window.localStorage.getItem(PIP_CORNER_STORAGE_KEY);
    if (
      raw === "bottom-right" ||
      raw === "bottom-left" ||
      raw === "top-right" ||
      raw === "top-left"
    ) {
      return raw;
    }
  } catch {
    // Ignore storage read errors.
  }
  return "bottom-right";
}

function writeStoredCorner(corner: PipCorner): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PIP_CORNER_STORAGE_KEY, corner);
  } catch {
    // Ignore storage write errors.
  }
}

function computeCornerCoords(
  corner: PipCorner,
  width: number,
  height: number,
): { readonly x: number; readonly y: number } {
  const vw =
    typeof document !== "undefined" && document.documentElement.clientWidth > 0
      ? document.documentElement.clientWidth
      : typeof window !== "undefined"
        ? window.innerWidth
        : 1280;
  const vh =
    typeof document !== "undefined" && document.documentElement.clientHeight > 0
      ? document.documentElement.clientHeight
      : typeof window !== "undefined"
        ? window.innerHeight
        : 800;
  const edgeX = vw < 520 ? 12 : PIP_EDGE_X;
  const topInset = vh < 520 ? 56 : PIP_TOP_INSET;
  const bottomInset = vh < 520 ? 64 : PIP_BOTTOM_INSET;
  const maxX = Math.max(edgeX, vw - width - edgeX);
  const maxY = Math.max(topInset, vh - height - bottomInset);
  switch (corner) {
    case "bottom-left":
      return { x: edgeX, y: maxY };
    case "top-right":
      return { x: maxX, y: topInset };
    case "top-left":
      return { x: edgeX, y: topInset };
    default:
      return { x: maxX, y: maxY };
  }
}

/**
 * Subtle FaceTime-style floating Picture-in-Picture corner window showing a smooth live 24 fps
 * video stream of what the AI agent is currently viewing on your display.
 * Uses a single GPU-composited translate3d(x, y, 0) coordinate system so snapping to any corner
 * glides smoothly with an Apple-style spring curve instead of jumping.
 */
export function ComputerUsePreview({
  observation,
  observations,
}: {
  environmentId: EnvironmentId;
  observation: ThreadStructureVisibleTurnItem;
  observations: readonly ThreadStructureVisibleTurnItem[];
  onImageExpand?: (image: ExpandedImagePreview) => void;
}) {
  const gt = useGT();
  const previewEnabled = useComputerUsePreviewStore((state) => state.enabled);
  const [dockMode, setDockMode] = useState<PipDockMode>(() => readStoredDockMode());
  const [corner, setCorner] = useState<PipCorner>(() => readStoredCorner());
  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [pinnedKey, setPinnedKey] = useState<string | null>(null);
  const [pageVisible, setPageVisible] = useState(() =>
    typeof document === "undefined" ? true : document.visibilityState === "visible",
  );
  const [liveStatus, setLiveStatus] = useState<LiveWindowStatus>("connecting");
  const [dragOffset, setDragOffset] = useState<{ readonly x: number; readonly y: number } | null>(
    null,
  );
  const [pipSize, setPipSize] = useState<{ readonly w: number; readonly h: number }>({
    w: 264,
    h: 165,
  });
  const [viewportTick, setViewportTick] = useState(0);

  const asideRef = useRef<HTMLElement>(null);
  const dragOriginRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const dragOffsetRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const didDragRef = useRef(false);

  const fallbackLabel = gt`Live Screen`;
  const windowEntries = observedWindowEntries(observations, fallbackLabel);
  const activeEntry = windowEntries.find((entry) => entry.isActive) ?? windowEntries.at(-1);
  const pinnedEntry = pinnedKey
    ? windowEntries.find((entry) => entry.key === pinnedKey)
    : undefined;
  const selectedEntry = pinnedEntry ?? activeEntry;
  const liveTarget =
    selectedEntry?.target ?? observedLiveTarget(observation.item) ?? "__frontmost__";
  const label = selectedEntry?.label ?? computerObservationLabel(observation.item, fallbackLabel);
  const isViewingActive = !pinnedEntry || pinnedEntry.isActive;
  const hasMultipleWindows = windowEntries.length >= 2;
  const canFocus = !!liveTarget && !!window.desktopBridge?.computerWindow;
  const isPlaying = liveStatus === "playing";
  const shouldStream = previewEnabled && !dismissed && !minimized && pageVisible;

  // Pause ScreenCaptureKit completely when M3 Code is hidden/backgrounded so GPU usage drops to 0.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks document visibility for ScreenCaptureKit lifecycle
  useEffect(() => {
    if (typeof document === "undefined") return;
    const onVisibilityChange = () => setPageVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  // Keep corner coordinates accurate as the PiP resizes (compact/expanded/minimized) or window resizes.
  useLayoutEffect(() => {
    const node = asideRef.current;
    if (!node) return;
    const measure = () => {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setPipSize((prev) =>
          Math.abs(prev.w - rect.width) > 1 || Math.abs(prev.h - rect.height) > 1
            ? { w: rect.width, h: rect.height }
            : prev,
        );
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(node);
    const onResize = () => setViewportTick((t) => t + 1);
    window.addEventListener("resize", onResize);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [dismissed, expanded, isPlaying, minimized]);

  if (!previewEnabled || dismissed || typeof document === "undefined") return null;

  void viewportTick;
  const vw =
    typeof document !== "undefined" && document.documentElement.clientWidth > 0
      ? document.documentElement.clientWidth
      : typeof window !== "undefined"
        ? window.innerWidth
        : 1280;
  const vh =
    typeof document !== "undefined" && document.documentElement.clientHeight > 0
      ? document.documentElement.clientHeight
      : typeof window !== "undefined"
        ? window.innerHeight
        : 800;
  const responsivePlayingWidth =
    minimized || !isPlaying
      ? null
      : Math.max(176, Math.min(expanded ? 384 : 264, vw - (vw < 520 ? 24 : 40)));
  const effectiveWidth =
    responsivePlayingWidth !== null ? Math.max(pipSize.w, responsivePlayingWidth) : pipSize.w;
  const effectiveHeight =
    responsivePlayingWidth !== null
      ? Math.max(
          pipSize.h,
          Math.round((responsivePlayingWidth * 10) / 16) + (hasMultipleWindows ? 34 : 0),
        )
      : pipSize.h;
  const baseCoords =
    dockMode === "island"
      ? {
          x: Math.max(vw < 520 ? 12 : PIP_EDGE_X, Math.round((vw - effectiveWidth) / 2)),
          y: PIP_ISLAND_TOP,
        }
      : computeCornerCoords(corner, effectiveWidth, effectiveHeight);
  const edgeX = vw < 520 ? 12 : PIP_EDGE_X;
  const minY = dockMode === "island" ? PIP_ISLAND_TOP : 12;
  const liveX = Math.min(
    Math.max(edgeX, baseCoords.x + (dragOffset?.x ?? 0)),
    Math.max(edgeX, vw - effectiveWidth - edgeX),
  );
  const liveY = Math.min(
    Math.max(minY, baseCoords.y + (dragOffset?.y ?? 0)),
    Math.max(minY, vh - effectiveHeight - 12),
  );

  const focusViewedApp = async (targetToFocus: string = liveTarget) => {
    if (!targetToFocus || !window.desktopBridge?.computerWindow) {
      return;
    }
    await window.desktopBridge
      .computerWindow({ appId: targetToFocus, action: "focus" })
      .catch(() => null);
  };

  const handleDragPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // Allow dragging from the collapsed pill body too; only skip dedicated action buttons.
    if ((event.target as HTMLElement).closest('button:not([data-allow-drag="true"])')) return;
    didDragRef.current = false;
    dragOriginRef.current = { x: event.clientX, y: event.clientY };
    dragOffsetRef.current = null;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic/unsupported pointer capture errors.
    }
  };

  const handleDragPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragOriginRef.current) return;
    const dx = event.clientX - dragOriginRef.current.x;
    const dy = event.clientY - dragOriginRef.current.y;
    if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
      didDragRef.current = true;
    }
    const nextOffset = { x: dx, y: dy };
    dragOffsetRef.current = nextOffset;
    setDragOffset(nextOffset);
  };

  const handleDragPointerUp = () => {
    if (!dragOriginRef.current) return;
    dragOriginRef.current = null;
    const finalOffset = dragOffsetRef.current;
    dragOffsetRef.current = null;
    if (finalOffset && (Math.abs(finalOffset.x) > 24 || Math.abs(finalOffset.y) > 24)) {
      const centerX = baseCoords.x + finalOffset.x + effectiveWidth / 2;
      const centerY = baseCoords.y + finalOffset.y + effectiveHeight / 2;
      const nearTopCenter = centerY < 76 && Math.abs(centerX - vw / 2) < Math.max(140, vw * 0.18);
      if (nearTopCenter) {
        setDockMode("island");
        writeStoredDockMode("island");
      } else {
        const horizontal = centerX < vw / 2 ? "left" : "right";
        const vertical = centerY < vh / 2 ? "top" : "bottom";
        const nextCorner: PipCorner = `${vertical}-${horizontal}`;
        setDockMode("corner");
        writeStoredDockMode("corner");
        setCorner(nextCorner);
        writeStoredCorner(nextCorner);
      }
    }
    setDragOffset(null);
  };

  const pipContent = (
    <aside
      ref={asideRef}
      aria-label={gt`Live screen preview`}
      data-testid="facetime-live-pip"
      data-pip-dock={dockMode}
      data-pip-corner={corner}
      data-pip-status={liveStatus}
      onPointerDown={handleDragPointerDown}
      onPointerMove={handleDragPointerMove}
      onPointerUp={handleDragPointerUp}
      onPointerCancel={() => {
        dragOriginRef.current = null;
        setDragOffset(null);
      }}
      style={{
        left: 0,
        top: 0,
        ...(responsivePlayingWidth !== null ? { width: `${responsivePlayingWidth}px` } : {}),
        transform: `translate3d(${Math.round(liveX)}px, ${Math.round(liveY)}px, 0)`,
        transition: dragOffset ? "none" : PIP_SPRING_TRANSITION,
      }}
      className={cn(
        "fixed z-[60] max-w-[calc(100vw-1.5rem)] select-none overflow-hidden border border-white/18 text-white shadow-2xl shadow-black/50 will-change-transform [-webkit-app-region:no-drag]",
        minimized || !isPlaying
          ? "w-auto max-w-[min(17rem,calc(100vw-1.5rem))] rounded-full bg-black/88 backdrop-blur-md"
          : "rounded-2xl bg-black/94",
        dragOffset ? "cursor-grabbing" : "cursor-grab",
      )}
    >
      {/* Only run ScreenCaptureKit while the PiP is actually expanded/visible; stops GPU capture when minimized or backgrounded. */}
      <div
        className={cn(
          "group/pip relative overflow-hidden bg-black",
          isPlaying && !minimized
            ? "aspect-[16/10] w-full"
            : "pointer-events-none absolute size-px opacity-0",
        )}
      >
        {shouldStream ? (
          <LiveObservedStream
            appId={liveTarget}
            onStatusChange={setLiveStatus}
            onClickVideo={
              canFocus
                ? () => {
                    if (didDragRef.current) {
                      didDragRef.current = false;
                      return;
                    }
                    void focusViewedApp();
                  }
                : undefined
            }
          />
        ) : null}

        {/* Top protective scrim so badges & buttons keep high contrast over both pure-white and pure-black windows */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-11 bg-gradient-to-b from-black/55 via-black/20 to-transparent"
        />

        {/* Subtle FaceTime-style top-left live badge */}
        <div className="pointer-events-none absolute top-2 left-2 flex max-w-[calc(100%-7.25rem)] items-center gap-1.5 rounded-full bg-black/82 px-2 py-0.5 text-[11px] font-medium text-white shadow-sm shadow-black/50 ring-1 ring-white/20">
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              isViewingActive ? "m3-soft-pulse bg-emerald-400" : "bg-white/60",
            )}
          />
          <span className="truncate">{label}</span>
        </div>

        {/* Top-right controls: always visible with guaranteed high contrast over light or dark content */}
        <div className="absolute top-2 right-2 flex items-center gap-1">
          {dockMode === "corner" ? (
            <button
              type="button"
              data-testid="pip-dock-island"
              aria-label={gt`Dock preview to top bar`}
              title={gt`Dock to top bar`}
              onClick={() => {
                setDockMode("island");
                writeStoredDockMode("island");
              }}
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full bg-black/82 text-white shadow-sm shadow-black/60 ring-1 ring-white/25 transition-colors hover:bg-black hover:ring-white/55"
            >
              <PanelTopIcon className="size-3" aria-hidden />
            </button>
          ) : null}
          <button
            type="button"
            data-testid="pip-toggle-expand"
            aria-label={expanded ? gt`Compact preview` : gt`Enlarge preview`}
            title={expanded ? gt`Compact` : gt`Enlarge`}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full bg-black/82 text-white shadow-sm shadow-black/60 ring-1 ring-white/25 transition-colors hover:bg-black hover:ring-white/55"
          >
            {expanded ? (
              <Minimize2Icon className="size-3" aria-hidden />
            ) : (
              <Maximize2Icon className="size-3" aria-hidden />
            )}
          </button>
          <button
            type="button"
            data-testid="pip-minimize"
            aria-label={gt`Minimize preview`}
            title={gt`Minimize`}
            onClick={() => setMinimized(true)}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full bg-black/82 text-white shadow-sm shadow-black/60 ring-1 ring-white/25 transition-colors hover:bg-black hover:ring-white/55"
          >
            <XIcon className="size-3" aria-hidden />
          </button>
          {canFocus ? (
            <button
              type="button"
              data-testid="pip-focus-window"
              aria-label={gt`Bring ${label} into focus`}
              title={gt`Focus ${label}`}
              onClick={() => void focusViewedApp()}
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full bg-black/88 text-white shadow-sm shadow-black/60 ring-1 ring-white/35 transition-colors hover:bg-black hover:ring-white/70"
            >
              <ArrowUpRightIcon className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </div>
      </div>

      {/* Clickable multi-window pill strip — only shown when the agent has touched 2+ windows */}
      {isPlaying && !minimized && hasMultipleWindows ? (
        <div
          data-testid="pip-window-switcher"
          className="flex items-center gap-1 overflow-x-auto border-t border-white/10 bg-black/95 px-2 py-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {windowEntries.map((entry) => {
            const isSelected = entry.key === selectedEntry?.key;
            return (
              <button
                key={entry.key}
                type="button"
                data-testid={`pip-window-pill-${entry.key}`}
                data-window-active={entry.isActive ? "true" : "false"}
                data-window-selected={isSelected ? "true" : "false"}
                title={
                  entry.isActive
                    ? gt`${entry.label} (AI is viewing)`
                    : gt`Switch preview to ${entry.label}`
                }
                onClick={() => {
                  setPinnedKey(entry.isActive ? null : entry.key);
                }}
                className={cn(
                  "inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-medium leading-tight transition-colors",
                  isSelected
                    ? "bg-white/18 text-white ring-1 ring-white/25"
                    : "text-white/65 hover:bg-white/10 hover:text-white/90",
                )}
              >
                {entry.isActive ? (
                  <span
                    aria-hidden
                    className="m3-soft-pulse size-1.5 shrink-0 rounded-full bg-emerald-400"
                  />
                ) : null}
                <span className="max-w-[7.5rem] truncate">{entry.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}

      {/* Subtle compact pill when minimized, connecting, or awaiting Screen Recording permission */}
      {minimized || !isPlaying ? (
        <div className="flex items-center gap-1.5 px-3 py-1.5 text-[11.5px] leading-none">
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              isPlaying || minimized
                ? "m3-soft-pulse bg-emerald-400"
                : liveStatus === "permission"
                  ? "bg-amber-400"
                  : "m3-soft-pulse bg-white/55",
            )}
          />
          <MonitorIcon className="size-3.5 shrink-0 text-white/75" aria-hidden />
          <button
            type="button"
            data-testid="pip-collapsed-toggle"
            data-allow-drag="true"
            className="min-w-0 flex-1 cursor-pointer truncate text-left font-medium text-white/90"
            onClick={() => {
              if (didDragRef.current) {
                didDragRef.current = false;
                return;
              }
              if (liveStatus === "permission") {
                void window.desktopBridge?.openSystemSettings("screen-recording");
              } else if (minimized) {
                setMinimized(false);
              }
            }}
          >
            {liveStatus === "permission" ? (
              <T>Enable Screen Recording</T>
            ) : minimized ? (
              hasMultipleWindows ? (
                gt`${label} · ${windowEntries.length} windows`
              ) : (
                label
              )
            ) : hasMultipleWindows ? (
              gt`${label} · ${windowEntries.length} windows`
            ) : (
              gt`Viewing ${label}…`
            )}
          </button>
          {canFocus && liveStatus !== "permission" ? (
            <button
              type="button"
              data-testid="pip-collapsed-focus"
              aria-label={gt`Bring ${label} into focus`}
              title={gt`Focus ${label}`}
              onClick={() => void focusViewedApp()}
              className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-white/80 transition-colors hover:bg-white/15 hover:text-white"
            >
              <ArrowUpRightIcon className="size-3" aria-hidden />
            </button>
          ) : null}
          <button
            type="button"
            aria-label={gt`Hide screen preview`}
            onClick={() => setDismissed(true)}
            className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full text-white/60 transition-colors hover:bg-white/15 hover:text-white"
          >
            <XIcon className="size-3" aria-hidden />
          </button>
        </div>
      ) : null}
    </aside>
  );

  return createPortal(pipContent, document.body);
}

function LiveObservedStream({
  appId,
  onStatusChange,
  onClickVideo,
}: {
  appId: string | undefined;
  onStatusChange: (status: LiveWindowStatus) => void;
  onClickVideo?: (() => void) | undefined;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to Electron desktopCapturer window MediaStream for smooth FaceTime-style PiP
  useEffect(() => {
    const bridge = window.desktopBridge;
    const video = videoRef.current;
    if (!appId || !bridge?.computerWindow || !video || !navigator.mediaDevices) {
      onStatusChange("window");
      return;
    }

    let disposed = false;
    let stream: MediaStream | undefined;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retries = 0;
    const MAX_WINDOW_RETRIES = 12;

    const stopStream = () => {
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer);
        retryTimer = undefined;
      }
      for (const track of stream?.getTracks() ?? []) track.stop();
      stream = undefined;
    };

    const scheduleRetry = () => {
      if (disposed || retries >= MAX_WINDOW_RETRIES) return;
      retries += 1;
      retryTimer = setTimeout(() => {
        retryTimer = undefined;
        void connect().catch(() => {
          stopStream();
          if (!disposed) onStatusChange("stream");
        });
      }, 1_400);
    };

    const resolveSourceId = async (): Promise<string | null> => {
      const direct = await bridge.computerWindow?.({ appId, action: "source" }).catch(() => null);
      if (direct) return direct;
      if (appId !== "__frontmost__") {
        // Fall back smoothly to the active frontmost window so the live feed never drops blank.
        return (
          (await bridge
            .computerWindow?.({ appId: "__frontmost__", action: "source" })
            .catch(() => null)) ?? null
        );
      }
      return null;
    };

    const connect = async () => {
      const sourceId = await resolveSourceId();
      if (disposed) return;
      if (!sourceId) {
        const state = await bridge.getSnapShotState().catch(() => undefined);
        if (disposed) return;
        if (state?.macPermissions?.screenRecording === false) {
          onStatusChange("permission");
        } else {
          onStatusChange("window");
          scheduleRetry();
        }
        return;
      }

      const desktopVideo = {
        mandatory: {
          chromeMediaSource: "desktop",
          chromeMediaSourceId: sourceId,
          maxWidth: 960,
          maxHeight: 640,
          maxFrameRate: 24,
        },
      };
      const nextStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: desktopVideo as unknown as MediaTrackConstraints,
      });
      if (disposed) {
        for (const track of nextStream.getTracks()) track.stop();
        return;
      }

      // Swap streams smoothly without clearing the previous frame first.
      const prevStream = stream;
      stream = nextStream;
      retries = 0;
      for (const track of nextStream.getVideoTracks()) {
        track.addEventListener(
          "ended",
          () => {
            if (disposed || stream !== nextStream) return;
            stream = undefined;
            onStatusChange("connecting");
            scheduleRetry();
          },
          { once: true },
        );
      }
      video.srcObject = nextStream;
      await video.play();
      for (const track of prevStream?.getTracks() ?? []) track.stop();
    };

    void connect().catch(() => {
      stopStream();
      if (!disposed) onStatusChange("stream");
    });

    return () => {
      disposed = true;
      stopStream();
    };
  }, [appId, onStatusChange]);

  return (
    <video
      ref={videoRef}
      muted
      playsInline
      onClick={onClickVideo}
      onPlaying={() => onStatusChange("playing")}
      className={cn(
        "h-full w-full object-cover",
        onClickVideo ? "cursor-pointer" : "pointer-events-none",
      )}
    />
  );
}
