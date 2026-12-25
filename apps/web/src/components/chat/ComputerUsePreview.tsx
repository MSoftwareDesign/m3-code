import type { EnvironmentId } from "@t3tools/contracts";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import { T, useGT } from "gt-react";
import { ExternalLinkIcon, Maximize2Icon, Minimize2Icon, MonitorIcon, XIcon } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";

import { cn } from "../../lib/utils";
import { computerObservationLabel, observedLiveTarget } from "./computerObservation.logic";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";

type LiveWindowStatus = "connecting" | "playing" | "permission" | "window" | "stream";
type PipCorner = "bottom-right" | "bottom-left" | "top-right" | "top-left";

const PIP_CORNER_STORAGE_KEY = "m3.facetimePipCorner.v1";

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

function cornerPositionClass(corner: PipCorner): string {
  switch (corner) {
    case "bottom-left":
      return "bottom-24 left-5";
    case "top-right":
      return "top-24 right-5";
    case "top-left":
      return "top-24 left-5";
    default:
      return "bottom-24 right-5";
  }
}

/**
 * Subtle FaceTime-style floating Picture-in-Picture corner window showing a smooth live 24 fps
 * video stream of what the AI agent is currently viewing on your display.
 * No stacked static screenshots — just one quiet, corner-snappable live preview.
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
  const [corner, setCorner] = useState<PipCorner>(() => readStoredCorner());
  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [liveStatus, setLiveStatus] = useState<LiveWindowStatus>("connecting");
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number } | null>(null);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);

  const target =
    observations.findLast(({ item }) => {
      const resolved = observedLiveTarget(item);
      return resolved !== undefined && resolved !== "__frontmost__";
    }) ?? observations.findLast(({ item }) => observedLiveTarget(item) !== undefined);
  const liveTarget = target ? observedLiveTarget(target.item) : "__frontmost__";
  const label = computerObservationLabel(target?.item ?? observation.item, gt`Live Screen`);
  const canFocus =
    !!liveTarget && liveTarget !== "__frontmost__" && !!window.desktopBridge?.computerWindow;
  const isPlaying = liveStatus === "playing";

  if (dismissed || typeof document === "undefined") return null;

  const focusViewedApp = async () => {
    if (!liveTarget || liveTarget === "__frontmost__" || !window.desktopBridge?.computerWindow) {
      return;
    }
    await window.desktopBridge
      .computerWindow({ appId: liveTarget, action: "focus" })
      .catch(() => null);
  };

  const handleDragPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest("button")) return;
    dragOriginRef.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handleDragPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragOriginRef.current) return;
    setDragOffset({
      x: event.clientX - dragOriginRef.current.x,
      y: event.clientY - dragOriginRef.current.y,
    });
  };

  const handleDragPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragOriginRef.current) return;
    dragOriginRef.current = null;
    if (dragOffset && (Math.abs(dragOffset.x) > 36 || Math.abs(dragOffset.y) > 36)) {
      const horizontal = event.clientX < window.innerWidth / 2 ? "left" : "right";
      const vertical = event.clientY < window.innerHeight / 2 ? "top" : "bottom";
      const nextCorner: PipCorner = `${vertical}-${horizontal}`;
      setCorner(nextCorner);
      writeStoredCorner(nextCorner);
    }
    setDragOffset(null);
  };

  const pipContent = (
    <aside
      aria-label={gt`Live screen preview`}
      data-testid="facetime-live-pip"
      data-pip-corner={corner}
      data-pip-status={liveStatus}
      onPointerDown={handleDragPointerDown}
      onPointerMove={handleDragPointerMove}
      onPointerUp={handleDragPointerUp}
      onPointerCancel={() => {
        dragOriginRef.current = null;
        setDragOffset(null);
      }}
      style={
        dragOffset
          ? {
              transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
              transition: "none",
            }
          : undefined
      }
      className={cn(
        "fixed z-40 select-none overflow-hidden border border-white/15 bg-black/80 text-white shadow-2xl shadow-black/40 backdrop-blur-2xl transition-[width,transform,opacity] duration-200 ease-out [-webkit-app-region:no-drag]",
        cornerPositionClass(corner),
        minimized || !isPlaying
          ? "w-auto max-w-[17rem] rounded-full"
          : expanded
            ? "w-[24rem] rounded-2xl"
            : "w-[16.5rem] rounded-2xl",
        dragOffset ? "cursor-grabbing" : "cursor-grab",
      )}
    >
      {/* Keep the live video mounted continuously so switching target apps never flashes or unmounts */}
      <div
        className={cn(
          "group/pip relative overflow-hidden bg-black",
          isPlaying && !minimized
            ? "aspect-[16/10] w-full"
            : "pointer-events-none absolute size-px opacity-0",
        )}
      >
        <LiveObservedStream
          appId={liveTarget}
          onStatusChange={setLiveStatus}
          onClickVideo={canFocus ? () => void focusViewedApp() : undefined}
        />

        {/* Subtle FaceTime-style top-left live badge */}
        <div className="pointer-events-none absolute top-2 left-2 flex max-w-[calc(100%-5.5rem)] items-center gap-1.5 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-medium text-white/95 backdrop-blur-md">
          <span
            aria-hidden
            className="size-1.5 shrink-0 rounded-full bg-emerald-400 motion-safe:animate-pulse"
          />
          <span className="truncate">{label}</span>
        </div>

        {/* Hover-only subtle corner controls */}
        <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover/pip:opacity-100 focus-within:opacity-100">
          {canFocus ? (
            <button
              type="button"
              aria-label={gt`Bring viewed app forward`}
              title={gt`Focus app`}
              onClick={() => void focusViewedApp()}
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white/90 backdrop-blur-md transition-colors hover:bg-black/85"
            >
              <ExternalLinkIcon className="size-3" aria-hidden />
            </button>
          ) : null}
          <button
            type="button"
            aria-label={expanded ? gt`Compact preview` : gt`Enlarge preview`}
            title={expanded ? gt`Compact` : gt`Enlarge`}
            onClick={() => setExpanded((prev) => !prev)}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white/90 backdrop-blur-md transition-colors hover:bg-black/85"
          >
            {expanded ? (
              <Minimize2Icon className="size-3" aria-hidden />
            ) : (
              <Maximize2Icon className="size-3" aria-hidden />
            )}
          </button>
          <button
            type="button"
            aria-label={gt`Minimize preview`}
            title={gt`Minimize`}
            onClick={() => setMinimized(true)}
            className="inline-flex size-6 cursor-pointer items-center justify-center rounded-full bg-black/60 text-white/90 backdrop-blur-md transition-colors hover:bg-black/85"
          >
            <XIcon className="size-3" aria-hidden />
          </button>
        </div>
      </div>

      {/* Subtle compact pill when minimized, connecting, or awaiting Screen Recording permission */}
      {minimized || !isPlaying ? (
        <div className="flex items-center gap-2 px-3 py-1.5 text-[11.5px] leading-none">
          <span
            aria-hidden
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              isPlaying
                ? "bg-emerald-400 motion-safe:animate-pulse"
                : liveStatus === "permission"
                  ? "bg-amber-400"
                  : "bg-white/55 motion-safe:animate-pulse",
            )}
          />
          <MonitorIcon className="size-3.5 shrink-0 text-white/75" aria-hidden />
          <button
            type="button"
            className="min-w-0 flex-1 cursor-pointer truncate text-left font-medium text-white/90"
            onClick={() => {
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
              label
            ) : (
              gt`Viewing ${label}…`
            )}
          </button>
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
