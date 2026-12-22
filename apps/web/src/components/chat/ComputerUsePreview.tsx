import type { EnvironmentId } from "@t3tools/contracts";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import {
  turnItemDetailRevision,
  turnItemOutputImages,
} from "@t3tools/client-runtime/work-log/item-detail";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, MonitorIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { useTurnItemDetail } from "../../state/queries";
import { ChatMarkdownAssetImage } from "./ChatMarkdownMedia";
import {
  computerObservationLabel,
  observedAppId,
  screenshotCandidates,
} from "./computerObservation.logic";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";

export function ComputerUsePreview({
  environmentId,
  observation,
  observations,
  onImageExpand,
}: {
  environmentId: EnvironmentId;
  observation: ThreadStructureVisibleTurnItem;
  observations: readonly ThreadStructureVisibleTurnItem[];
  onImageExpand: (image: ExpandedImagePreview) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(true);
  const target = observations.findLast(({ item }) => observedAppId(item) !== undefined);
  const appId = target ? observedAppId(target.item) : undefined;
  const [focusFailed, setFocusFailed] = useState(false);
  const label = computerObservationLabel(target?.item ?? observation.item, gt`Computer Use`);
  const canFocus = !!appId && !!window.desktopBridge?.computerWindow;

  async function focusViewedApp() {
    if (!appId || !window.desktopBridge?.computerWindow) return;
    const focused = await window.desktopBridge
      .computerWindow({ appId, action: "focus" })
      .catch(() => null);
    setFocusFailed(!focused);
  }

  return (
    <section
      aria-label={gt`Screen view`}
      className="mb-2 ml-auto w-full max-w-sm overflow-hidden rounded-2xl border border-border bg-card/90 shadow-lg shadow-black/10 motion-safe:transition-colors supports-[backdrop-filter]:bg-card/75 supports-[backdrop-filter]:backdrop-blur-xl [@media(prefers-reduced-transparency:reduce)]:bg-card"
    >
      <div className="flex items-center text-xs">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          onClick={canFocus ? () => void focusViewedApp() : () => setExpanded(!expanded)}
          title={canFocus ? gt`Bring the viewed app forward` : undefined}
          aria-expanded={canFocus ? undefined : expanded}
        >
          <MonitorIcon aria-hidden className="size-4 shrink-0 text-primary" />
          <span className="font-medium">
            <T>Screen view</T>
          </span>
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{label}</span>
        </button>
        <button
          type="button"
          className="group px-3 py-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={expanded ? gt`Collapse Screen view` : gt`Expand Screen view`}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronDownIcon aria-hidden className="size-3 group-aria-[expanded=false]:-rotate-90" />
        </button>
      </div>
      {focusFailed ? (
        <p role="status" className="px-3 pb-2 text-xs text-muted-foreground">
          <T>Could not bring the viewed app forward.</T>
        </p>
      ) : null}
      {expanded ? (
        <div className="max-h-52 space-y-2 overflow-y-auto border-t border-border/60 px-3 py-2">
          <LiveObservedWindow
            key={appId ?? "no-window"}
            appId={appId}
            onFocus={canFocus ? focusViewedApp : undefined}
          >
            <ObservationImages
              candidates={screenshotCandidates(observations)}
              latest={observation}
              environmentId={environmentId}
              onImageExpand={onImageExpand}
            />
          </LiveObservedWindow>
        </div>
      ) : null}
    </section>
  );
}

function LiveObservedWindow({
  appId,
  onFocus,
  children,
}: {
  appId: string | undefined;
  onFocus?: (() => Promise<void>) | undefined;
  children: React.ReactNode;
}) {
  const gt = useGT();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const bridge = window.desktopBridge;
    const video = videoRef.current;
    if (!appId || !bridge?.computerWindow || !video || !navigator.mediaDevices) return;
    let disposed = false;
    let stream: MediaStream | undefined;
    const stop = () => {
      for (const track of stream?.getTracks() ?? []) track.stop();
      video.srcObject = null;
    };
    const connect = async () => {
      const sourceId = await bridge.computerWindow?.({ appId, action: "source" });
      if (!sourceId || disposed) return;
      const desktopVideo = {
        mandatory: {
          chromeMediaSource: "desktop",
          chromeMediaSourceId: sourceId,
          maxWidth: 960,
          maxHeight: 640,
          maxFrameRate: 15,
        },
      };
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: desktopVideo as unknown as MediaTrackConstraints,
      });
      if (disposed) {
        stop();
        return;
      }
      for (const track of stream.getVideoTracks()) {
        track.addEventListener("ended", () => setPlaying(false), { once: true });
      }
      video.srcObject = stream;
      await video.play();
    };
    void connect().catch(() => {
      stop();
      if (!disposed) setPlaying(false);
    });
    return () => {
      disposed = true;
      stop();
    };
  }, [appId]);

  return (
    <>
      {playing ? (
        <p className="text-xs text-muted-foreground">
          <T>Live window</T>
        </p>
      ) : null}
      <button
        type="button"
        hidden={!playing}
        disabled={!onFocus}
        onClick={() => void onFocus?.()}
        aria-label={gt`Bring the viewed window forward`}
        className="w-full rounded-lg"
      >
        <video
          ref={videoRef}
          muted
          playsInline
          onPlaying={() => setPlaying(true)}
          className="mx-auto max-h-40 max-w-full rounded-lg object-contain"
        />
      </button>
      {playing ? null : children}
    </>
  );
}

// Resolve omitted results lazily, newest first. An omitted result can contain
// text only, so it must not hide a screenshot from an earlier action.
function ObservationImages({
  candidates,
  latest,
  environmentId,
  onImageExpand,
  index = 0,
  pending = false,
}: {
  candidates: readonly ThreadStructureVisibleTurnItem[];
  latest: ThreadStructureVisibleTurnItem;
  environmentId: EnvironmentId;
  onImageExpand: (image: ExpandedImagePreview) => void;
  index?: number;
  pending?: boolean;
}) {
  const gt = useGT();
  const candidate = candidates[index];
  const item = candidate?.item;
  const detail = useTurnItemDetail(
    candidate && item?.type === "dynamic_tool" && item.outputOmitted
      ? {
          environmentId,
          threadId: candidate.sourceThreadId,
          itemId: candidate.sourceItemId,
          revision: turnItemDetailRevision(item),
        }
      : null,
  );

  if (!candidate || !item) {
    return (
      <p className="text-xs text-muted-foreground">
        {pending ? <T>Loading a screenshot…</T> : <T>No screenshot captured in this run yet.</T>}
      </p>
    );
  }

  const images = turnItemOutputImages(detail.data?.item ?? item);
  if (images.length === 0) {
    return (
      <ObservationImages
        candidates={candidates}
        latest={latest}
        environmentId={environmentId}
        onImageExpand={onImageExpand}
        index={index + 1}
        pending={
          pending ||
          (item.type === "dynamic_tool" && item.outputOmitted === true && detail.isPending)
        }
      />
    );
  }

  const isLatest =
    candidate.sourceItemId === latest.sourceItemId &&
    candidate.sourceThreadId === latest.sourceThreadId;
  return (
    <>
      {isLatest ? null : (
        <p className="text-xs text-muted-foreground">
          <T>Last screenshot from this run</T>
        </p>
      )}
      {images.map((resource) => (
        <ChatMarkdownAssetImage
          key={resource.index}
          environmentId={environmentId}
          resource={resource}
          alt={isLatest ? gt`Screen viewed by the agent` : gt`Last screenshot`}
          maxHeightRem={11}
          onImageExpand={onImageExpand}
        />
      ))}
    </>
  );
}
