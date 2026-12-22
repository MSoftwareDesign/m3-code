import type { EnvironmentId } from "@t3tools/contracts";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import {
  turnItemDetailRevision,
  turnItemOutputImages,
} from "@t3tools/client-runtime/work-log/item-detail";
import { T, useGT } from "gt-react";
import { ChevronDownIcon, MonitorIcon } from "lucide-react";
import { useState } from "react";

import { useTurnItemDetail } from "../../state/queries";
import { ChatMarkdownAssetImage } from "./ChatMarkdownMedia";
import { computerObservationLabel } from "./computerObservation.logic";
import type { ExpandedImagePreview } from "./ExpandedImagePreview";

export function ComputerUsePreview({
  environmentId,
  observation,
  previousObservation,
  onImageExpand,
}: {
  environmentId: EnvironmentId;
  observation: ThreadStructureVisibleTurnItem;
  previousObservation?: ThreadStructureVisibleTurnItem | undefined;
  onImageExpand: (image: ExpandedImagePreview) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(true);
  const { item, sourceThreadId, sourceItemId } = observation;
  const needsDetail = item.type === "dynamic_tool" && item.outputOmitted === true;
  const detail = useTurnItemDetail(
    expanded && needsDetail
      ? {
          environmentId,
          threadId: sourceThreadId,
          itemId: sourceItemId,
          revision: turnItemDetailRevision(item),
        }
      : null,
  );
  const images =
    expanded && item.type === "dynamic_tool" ? turnItemOutputImages(detail.data?.item ?? item) : [];
  const previous = images.length === 0 ? previousObservation : undefined;
  const previousDetail = useTurnItemDetail(
    expanded && previous?.item.type === "dynamic_tool" && previous.item.outputOmitted === true
      ? {
          environmentId,
          threadId: previous.sourceThreadId,
          itemId: previous.sourceItemId,
          revision: turnItemDetailRevision(previous.item),
        }
      : null,
  );
  const previousImages =
    expanded && previous?.item.type === "dynamic_tool"
      ? turnItemOutputImages(previousDetail.data?.item ?? previous.item)
      : [];
  const displayedImages = images.length > 0 ? images : previousImages;
  const label = computerObservationLabel(item, gt`Computer Use`);

  return (
    <section
      aria-label={gt`Screen view`}
      className="mb-2 ml-auto w-full max-w-sm overflow-hidden rounded-2xl border border-border bg-card/90 shadow-lg shadow-black/10 motion-safe:transition-colors supports-[backdrop-filter]:bg-card/75 supports-[backdrop-filter]:backdrop-blur-xl [@media(prefers-reduced-transparency:reduce)]:bg-card"
    >
      <button
        type="button"
        className="group flex w-full items-center gap-2 px-3 py-2 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        <MonitorIcon aria-hidden className="size-4 shrink-0 text-primary" />
        <span className="font-medium">
          <T>Screen view</T>
        </span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{label}</span>
        <ChevronDownIcon
          aria-hidden
          className="size-3 shrink-0 group-aria-[expanded=false]:-rotate-90"
        />
      </button>
      {expanded ? (
        <div className="max-h-52 space-y-2 overflow-y-auto border-t border-border/60 px-3 py-2">
          {images.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {needsDetail && detail.isPending ? (
                <T>Loading the latest observation…</T>
              ) : previousImages.length > 0 ? (
                <T>Last screenshot. The latest tool call returned no image.</T>
              ) : (
                <T>No screenshot from the latest tool call.</T>
              )}
            </p>
          ) : null}
          {displayedImages.map((resource) => (
            <ChatMarkdownAssetImage
              key={resource.index}
              environmentId={environmentId}
              resource={resource}
              alt={images.length > 0 ? gt`Screen viewed by the agent` : gt`Last screenshot`}
              maxHeightRem={11}
              onImageExpand={onImageExpand}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
