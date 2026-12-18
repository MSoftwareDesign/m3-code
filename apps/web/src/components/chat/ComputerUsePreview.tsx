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
import type { ExpandedImagePreview } from "./ExpandedImagePreview";

export function ComputerUsePreview({
  environmentId,
  observation,
  onImageExpand,
}: {
  environmentId: EnvironmentId;
  observation: ThreadStructureVisibleTurnItem;
  onImageExpand: (image: ExpandedImagePreview) => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(true);
  const { item, sourceThreadId, sourceItemId } = observation;
  const detail = useTurnItemDetail(
    expanded && item.type === "dynamic_tool" && item.outputOmitted === true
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
  const label = item.toolSource?.name ?? gt`Computer Use`;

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
        <div className="max-h-52 overflow-y-auto border-t border-border/60 px-3 py-2">
          {images.length > 0 ? (
            images.map((resource) => (
              <ChatMarkdownAssetImage
                key={resource.index}
                environmentId={environmentId}
                resource={resource}
                alt={gt`Screen viewed by the agent`}
                maxHeightRem={11}
                onImageExpand={onImageExpand}
              />
            ))
          ) : (
            <p className="text-xs text-muted-foreground">
              {detail.isPending || item.status === "running" ? (
                <T>Waiting for the observation…</T>
              ) : (
                <T>This observation did not include a screenshot.</T>
              )}
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}
