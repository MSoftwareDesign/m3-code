import { ReadAloudButton, toastReadAloudError } from "./ReadAloudButton";
import { isLocalPrivateModelSlug } from "../../privateThreadsStore";
import { useLocalTokenSpeedStore } from "../../localTokenSpeedStore";
import {
  clearReadAloudHover,
  hoverReadAloudWord,
  jumpReadAloudOnClick,
  readAloudHighlightRoot,
} from "../../speech/readAloudHighlight";
import { useAtomValue } from "@effect/atom-react";
import { shouldPreserveAssistantLineBreaks } from "@t3tools/shared/assistantInsights";
import { MessageId, ProviderDriverKind, type RunId, type TurnItemId } from "@t3tools/contracts";
import { canForkProjectedAssistantItem } from "@t3tools/client-runtime/state/thread-workflows";
import { agentWorkingDirectories } from "@t3tools/client-runtime/workspace-basename-lookup";
import { T, useGT, useMessages } from "gt-react";
import { use, useEffect, useState } from "react";
import { type ChatMessage } from "../../types";
import ChatMarkdown from "../ChatMarkdown";
import { GitForkIcon, ReplyIcon } from "lucide-react";
import { captureAssistantMessageOpening } from "~/lib/assistantTextSelection";
import { APP_BASE_NAME } from "~/branding";
import { responseContextRecord } from "~/lib/composerContextRecords";
import {
  applyProviderInstanceSettings,
  deriveProviderInstanceEntries,
  shouldShowInstanceBadge,
} from "../../providerInstances";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { getTriggerDisplayModelName } from "./providerIconUtils";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { Button } from "../ui/button";
import { ProposedPlanCard } from "./ProposedPlanCard";
import { HtmlRenderFrame } from "./HtmlRenderFrame";
import { McpAppFrame } from "./McpAppFrame";
import { readResponseSubagents, useAssistantMessageText } from "../../state/entities";
import { MessageCopyButton } from "./MessageCopyButton";
import { AssistantCitationSource } from "./AssistantCitationSource";
import { resolveAssistantMessageCopyState } from "./MessagesTimeline.logic";
import { cn } from "~/lib/utils";
import { formatChatTimestampTooltip, formatDayAwareTimestamp } from "../../timestampFormat";
import { readThreadTurnItems } from "../../state/entities";
import { useV2ItemSupport } from "../../state/v2ItemSupport";
import { TimelineRowCtx, TimelineRowActivityCtx, type TimelineRow } from "./timelineRowContext";
import { MESSAGE_HEADING_LEVEL, MessageAuthorHeading } from "./TimelineRowParts";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { GroupMessageAttribution, useGroupMessageMeta } from "../rooms/groupChat";

export function AssistantTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "message" }> }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  // The timeline holds a streaming message's row while only its text grows.
  const liveText = useAssistantMessageText(
    row.message.streaming ? ctx.threadRef : null,
    row.projectedItem?.item.id,
  );
  const text = liveText ?? row.message.text;
  const runId = row.projectedItem?.item.runId ?? row.message.runId ?? null;
  const run = runId ? ctx.runs.find((candidate) => candidate.id === runId) : undefined;
  const groupMeta = useGroupMessageMeta(
    row.message.id,
    "assistant",
    run?.modelSelection.model ?? "",
  );
  const isLocalRun = isLocalLmStudioRun(run);
  const showSpeedForLocal = useLocalTokenSpeedStore((state) => state.showForLocalModels);
  const showSpeedForServer = useLocalTokenSpeedStore((state) => state.showForServerModels);
  const showSpeedBadge = run !== undefined && (isLocalRun ? showSpeedForLocal : showSpeedForServer);
  const readAloudId = `${ctx.routeThreadKey}:${row.message.id}`;
  const messageText =
    !row.message.streaming && !row.suppressEmptyResponse && text.trim().length === 0
      ? gt`(empty response)`
      : text;

  return (
    <>
      <div
        className={
          groupMeta
            ? "relative min-w-0 border-l-2 py-0.5 pr-1 pl-3"
            : "relative min-w-0 px-1 py-0.5"
        }
        style={
          groupMeta
            ? { borderLeftColor: `color-mix(in srgb, ${groupMeta.colorHex} 50%, transparent)` }
            : undefined
        }
      >
        <MessageAuthorHeading>{APP_BASE_NAME}</MessageAuthorHeading>
        <div
          data-thread-find-text="true"
          ref={readAloudHighlightRoot(readAloudId)}
          onMouseMove={(event) => hoverReadAloudWord(readAloudId, event.nativeEvent)}
          onMouseLeave={() => clearReadAloudHover(readAloudId)}
          onClick={(event) => {
            const reading = jumpReadAloudOnClick(readAloudId, text, event.nativeEvent);
            if (reading)
              void reading.then(() => toastReadAloudError(readAloudId, gt`Could not read aloud`));
          }}
        >
          <AssistantCitationSource
            messageId={row.message.id}
            {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
            itemKey={row.id}
            request={ctx.citationRequest}
            listRef={ctx.listRef}
          >
            <ChatMarkdown
              text={messageText}
              renderInsights
              previewMarkdownFences
              cwd={ctx.markdownCwd}
              agentDirectories={() =>
                ctx.threadRef && row.projectedItem
                  ? agentWorkingDirectories(readThreadTurnItems(ctx.threadRef), row.projectedItem)
                  : []
              }
              threadRef={ctx.threadRef ?? undefined}
              isStreaming={Boolean(row.message.streaming)}
              streamingId={row.message.id}
              lineBreaks={shouldPreserveAssistantLineBreaks(messageText)}
              skills={ctx.skills}
              headingLevelOffset={MESSAGE_HEADING_LEVEL}
              onUseArtifactTemplate={ctx.onUseArtifactTemplate}
              onRunShellCommand={ctx.onRunShellCommand}
              onImageExpand={ctx.onImageExpand}
            />
          </AssistantCitationSource>
        </div>
        {!row.showAssistantMeta &&
        !row.assistantMetaBelow &&
        row.projectedItem?.item.status === "interrupted" ? (
          <div className="mt-1.5 flex">
            <AssistantStatusBadge status="interrupted" />
          </div>
        ) : null}
        {!row.showAssistantMeta && runId && showSpeedBadge ? (
          <div className="mt-1.5 flex items-center">
            <LocalAssistantSpeedBadge
              runId={runId}
              messageId={row.message.id}
              textLength={text.length}
              streaming={Boolean(row.message.streaming)}
              createdAt={row.message.createdAt}
              updatedAt={row.message.updatedAt}
            />
          </div>
        ) : null}
        {groupMeta ? (
          <div className="mt-1.5 flex items-center">
            <GroupMessageAttribution meta={groupMeta} />
          </div>
        ) : null}
        {row.showAssistantMeta ? (
          <AssistantMessageMeta
            className="mt-1.5"
            projectedItem={row.projectedItem}
            message={row.message}
            liveTextLength={text.length}
            showCopyButton={row.showAssistantCopyButton}
            copyStreaming={row.assistantCopyStreaming}
            alwaysVisible={showSpeedBadge}
          />
        ) : null}
      </div>
    </>
  );
}

/** Text an agent sent with `send_to_user`, shown as its own words. */
export function SentMessageTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "sent-message" }>;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1 py-0.5">
      <MessageAuthorHeading>{APP_BASE_NAME}</MessageAuthorHeading>
      {/* Sent messages have no message id; citations name their turn item instead. */}
      <AssistantCitationSource
        messageId={MessageId.make(row.id)}
        {...(ctx.threadRef ? { threadRef: ctx.threadRef } : {})}
        itemKey={row.id}
        request={ctx.citationRequest}
        listRef={ctx.listRef}
      >
        <ChatMarkdown
          text={row.text}
          previewMarkdownFences
          cwd={ctx.markdownCwd}
          threadRef={ctx.threadRef ?? undefined}
          lineBreaks={shouldPreserveAssistantLineBreaks(row.text)}
          skills={ctx.skills}
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
          onUseArtifactTemplate={ctx.onUseArtifactTemplate}
          onRunShellCommand={ctx.onRunShellCommand}
          onImageExpand={ctx.onImageExpand}
        />
      </AssistantCitationSource>
    </div>
  );
}

function AssistantForkButton({
  projectedItem,
}: {
  readonly projectedItem: NonNullable<Extract<TimelineRow, { kind: "message" }>["projectedItem"]>;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const support = useV2ItemSupport({
    environmentId: ctx.activeThreadEnvironmentId,
    sourceThreadId: projectedItem.sourceThreadId,
    sourceItemId: projectedItem.sourceItemId,
  });
  const canFork = canForkProjectedAssistantItem({
    projectedItem,
    capabilities: support.providerSession?.capabilities,
  });

  const onForkFromRun = ctx.onForkFromRun;
  if (!canFork || onForkFromRun === undefined || projectedItem.item.runId === null) return null;
  const runId = projectedItem.item.runId;

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void onForkFromRun({ sourceThreadId: projectedItem.sourceThreadId, runId }).finally(
              () => setBusy(false),
            );
          }}
          aria-label={gt`Fork from this response`}
        />
      }
      label={
        <>
          <T>Fork from this response</T>
        </>
      }
    >
      <GitForkIcon className={cn("size-3", busy && "motion-safe:animate-pulse")} />
    </SharedTooltipTrigger>
  );
}

export function AssistantMetaTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "assistant-meta" }>;
}) {
  return (
    <div className="px-1">
      <AssistantMessageMeta
        className="mt-0.5"
        projectedItem={row.projectedItem}
        message={row.message}
        showCopyButton={row.showAssistantCopyButton}
        copyStreaming={row.assistantCopyStreaming}
        alwaysVisible
      />
    </div>
  );
}

function AssistantMessageMeta({
  className,
  projectedItem,
  message,
  liveTextLength,
  showCopyButton,
  copyStreaming,
  alwaysVisible = false,
}: {
  className?: string;
  projectedItem?: Extract<TimelineRow, { kind: "message" }>["projectedItem"];
  message: ChatMessage;
  liveTextLength?: number;
  showCopyButton: boolean;
  copyStreaming: boolean;
  alwaysVisible?: boolean;
}) {
  const ctx = use(TimelineRowCtx);
  const m = useMessages();
  const runId = projectedItem?.item.runId ?? message.runId ?? null;

  return (
    <div
      className={cn(
        "flex items-center gap-2 text-xs tabular-nums transition-opacity duration-200",
        alwaysVisible
          ? "opacity-100"
          : "opacity-0 pointer-coarse:opacity-100 focus-within:opacity-100 group-hover/assistant:opacity-100",
        className,
      )}
    >
      {projectedItem && projectedItem.item.status !== "completed" ? (
        <AssistantStatusBadge status={projectedItem.item.status} />
      ) : null}
      <AssistantCopyButton
        message={message}
        showCopyButton={showCopyButton}
        streaming={copyStreaming}
      />
      {projectedItem?.item.type === "assistant_message" ? (
        <AssistantForkButton projectedItem={projectedItem} />
      ) : null}
      {!message.streaming && projectedItem ? (
        <AssistantReplyButton message={message} itemId={projectedItem.sourceItemId} />
      ) : null}
      {!copyStreaming && message.text?.trim() && (
        <ReadAloudButton id={`${ctx.routeThreadKey}:${message.id}`} text={message.text} />
      )}
      {!message.streaming && (
        <SharedTooltipTrigger
          render={<p className="text-muted-foreground text-xs tabular-nums" />}
          label={formatChatTimestampTooltip(message.updatedAt, ctx.timestampFormat, m)}
        >
          {formatDayAwareTimestamp(message.updatedAt, ctx.timestampFormat, undefined, undefined, m)}
        </SharedTooltipTrigger>
      )}
      {!message.streaming && projectedItem?.item.runId ? (
        <AssistantRunModelAttribution runId={projectedItem.item.runId} />
      ) : null}
      {runId ? (
        <LocalAssistantSpeedBadge
          runId={runId}
          messageId={message.id}
          textLength={liveTextLength ?? message.text?.length ?? 0}
          streaming={Boolean(message.streaming)}
          createdAt={message.createdAt}
          updatedAt={message.updatedAt}
        />
      ) : null}
    </div>
  );
}

function isLocalLmStudioRun(
  run:
    | {
        readonly providerInstanceId?: string | null;
        readonly modelSelection: {
          readonly model?: string | null;
          readonly instanceId?: string | null;
        };
      }
    | undefined,
): boolean {
  if (!run) return false;
  return (
    isLocalPrivateModelSlug(run.modelSelection.model) ||
    run.providerInstanceId === "opencode_lm_studio" ||
    run.modelSelection.instanceId === "opencode_lm_studio"
  );
}

function LocalAssistantSpeedBadge({
  runId,
  messageId,
  textLength,
  streaming,
  createdAt,
  updatedAt,
}: {
  readonly runId: RunId;
  readonly messageId: string;
  readonly textLength: number;
  readonly streaming: boolean;
  readonly createdAt?: string | null | undefined;
  readonly updatedAt?: string | null | undefined;
}) {
  const ctx = use(TimelineRowCtx);
  const run = ctx.runs.find((candidate) => candidate.id === runId);
  const isLocal = isLocalLmStudioRun(run);
  const showForLocalModels = useLocalTokenSpeedStore((state) => state.showForLocalModels);
  const showForServerModels = useLocalTokenSpeedStore((state) => state.showForServerModels);
  const enabled = run !== undefined && (isLocal ? showForLocalModels : showForServerModels);
  const recordProgress = useLocalTokenSpeedStore((state) => state.recordProgress);
  const metrics = useLocalTokenSpeedStore((state) => state.metricsByMessageId[messageId]);

  const startedAtMs = createdAt ? Date.parse(createdAt) : null;
  const completedAtMs = updatedAt ? Date.parse(updatedAt) : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks live tok/s for enabled local and server models
  useEffect(() => {
    if (!enabled) return;
    recordProgress({
      messageId,
      isLocal,
      textLength,
      streaming,
      startedAtMs,
      completedAtMs,
    });
  }, [
    completedAtMs,
    enabled,
    isLocal,
    messageId,
    recordProgress,
    startedAtMs,
    streaming,
    textLength,
  ]);

  if (!enabled || !metrics || metrics.tokensPerSecond === null) return null;

  return (
    <span
      data-testid="local-reply-tps"
      className={cn(
        "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-2xs tabular-nums",
        metrics.streaming
          ? "border-[#3A98FB]/45 bg-[#3A98FB]/12 text-foreground"
          : "border-border/70 bg-background/55 text-muted-foreground",
      )}
    >
      {metrics.streaming ? (
        <span className="m3-soft-pulse size-1.5 shrink-0 rounded-full bg-[#3A98FB]" aria-hidden />
      ) : null}
      <span className="inline-block min-w-[9ch] text-right font-mono font-semibold text-foreground/90 tabular-nums">
        {metrics.tokensPerSecond.toFixed(1)} tok/s
      </span>
      {!metrics.streaming && metrics.ttftSeconds !== null ? (
        <span className="opacity-70">· {metrics.ttftSeconds.toFixed(1)}s first</span>
      ) : null}
      <span className="opacity-70">· {metrics.outputTokens} tok</span>
    </span>
  );
}

function AssistantRunModelAttribution({ runId }: { readonly runId: RunId }) {
  const ctx = use(TimelineRowCtx);
  const run = ctx.runs.find((candidate) => candidate.id === runId);
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(ctx.activeThreadEnvironmentId)) ??
    EMPTY_SERVER_PROVIDERS;
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(ctx.activeThreadEnvironmentId));
  if (!run) return null;

  const derived = deriveProviderInstanceEntries(providers);
  const entries = settings ? applyProviderInstanceSettings(derived, settings, null) : derived;
  const instanceId = run.modelSelection.instanceId ?? run.providerInstanceId;
  const entry = entries.find((candidate) => candidate.instanceId === instanceId);
  const showBadge = entry !== undefined && shouldShowInstanceBadge(entry, entries);
  const modelSlug = run.modelSelection.model.trim();
  const providerModel =
    modelSlug.length === 0
      ? undefined
      : entry?.models.find((candidate) => candidate.slug === modelSlug);
  const modelLabel =
    providerModel !== undefined
      ? getTriggerDisplayModelName(providerModel, entry?.driverKind)
      : modelSlug.length > 0
        ? modelSlug
        : (entry?.displayName ?? instanceId);
  const accountLabel = entry?.displayName ?? instanceId;
  const driverKind = entry?.driverKind ?? ProviderDriverKind.make(instanceId);

  return (
    <SharedTooltipTrigger
      render={
        <span
          data-assistant-model-attribution=""
          className="inline-flex min-w-0 items-center gap-1 text-2xs text-muted-foreground/80"
        >
          <span aria-hidden="true" className="opacity-60">
            ·
          </span>
          <ProviderInstanceIcon
            driverKind={driverKind}
            displayName={accountLabel}
            accentColor={entry?.accentColor}
            acpRegistryAgentId={entry?.acpRegistryAgentId}
            acpRegistryIconUrl={entry?.acpRegistryIconUrl}
            showBadge={showBadge}
            size="compact"
            iconClassName={cn("size-3", showBadge && "opacity-75")}
            indicatorBackground="var(--background)"
          />
          <span className="max-w-36 truncate">{modelLabel}</span>
          {showBadge ? (
            <span className="max-w-24 truncate text-muted-foreground/65">· {accountLabel}</span>
          ) : null}
        </span>
      }
      label={`${accountLabel} · ${modelLabel}`}
    />
  );
}

function AssistantReplyButton({ message, itemId }: { message: ChatMessage; itemId: TurnItemId }) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const { threadRef, onReplyToResponse } = ctx;
  if (!threadRef || !onReplyToResponse || !message.text.trim()) return null;

  const reply = () => {
    // The meta row can sit below trailing tool rows, so the message may be virtualized away.
    const source = [
      ...document.querySelectorAll<HTMLElement>("[data-assistant-citation-source]"),
    ].find(
      (element) =>
        element.dataset.assistantCitationSource === message.id &&
        element.dataset.assistantCitationThread === threadRef.threadId &&
        element.dataset.assistantCitationEnvironment === threadRef.environmentId,
    );
    const opening = captureAssistantMessageOpening(source ?? null, message.text);
    if (!opening) return;
    onReplyToResponse(
      responseContextRecord({
        citation: { version: 1, ...threadRef, messageId: message.id, ...opening },
        itemId,
        subagents: readResponseSubagents(threadRef, itemId),
      }),
    );
  };

  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          onClick={reply}
          aria-label={gt`Reply to this response`}
        />
      }
      label={
        <>
          <T>Reply to this response</T>
        </>
      }
    >
      <ReplyIcon className="size-3" />
    </SharedTooltipTrigger>
  );
}

function AssistantStatusBadge({ status }: { status: string }) {
  return (
    <span className="rounded-full border border-border/70 px-1.5 py-0.5 font-mono text-3xs text-muted-foreground">
      {status}
    </span>
  );
}

function AssistantCopyButton({
  message,
  showCopyButton,
  streaming,
}: {
  message: ChatMessage;
  showCopyButton: boolean;
  streaming: boolean;
}) {
  const assistantCopyState = resolveAssistantMessageCopyState({
    text: message.text ?? null,
    showCopyButton,
    streaming,
  });

  if (!assistantCopyState.visible) {
    return null;
  }

  return <MessageCopyButton text={assistantCopyState.text ?? ""} variant="ghost" />;
}

export function ProposedPlanTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "proposed-plan" }>;
}) {
  const ctx = use(TimelineRowCtx);

  return (
    <div className="min-w-0 px-1 py-0.5">
      <ProposedPlanCard
        planMarkdown={row.proposedPlan.planMarkdown}
        environmentId={ctx.activeThreadEnvironmentId}
        threadRef={ctx.threadRef ?? undefined}
        cwd={ctx.markdownCwd}
        workspaceRoot={ctx.workspaceRoot}
        findActive={ctx.findActive}
        citationSource={{
          messageId: MessageId.make(row.id),
          ...(ctx.threadRef ? { threadRef: ctx.threadRef } : {}),
          itemKey: row.id,
          request: ctx.citationRequest,
          listRef: ctx.listRef,
        }}
      />
    </div>
  );
}

export function HtmlRenderTimelineRow({
  row,
}: {
  row: Extract<TimelineRow, { kind: "html-render" }>;
}) {
  const ctx = use(TimelineRowCtx);
  const { onAppFullscreenChange } = ctx;
  const onFullscreenChange = (fullscreen: boolean) => onAppFullscreenChange(row.id, fullscreen);

  if (ctx.renderHtmlRender) {
    return <div className="min-w-0 px-1">{ctx.renderHtmlRender(row)}</div>;
  }
  return (
    <div className="html-preview-lane min-w-0 px-1">
      <HtmlRenderFrame
        key={row.htmlRender.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        htmlRender={row.htmlRender}
        threadRef={ctx.threadRef ?? undefined}
        onFullscreenChange={onFullscreenChange}
      />
    </div>
  );
}

export function McpAppTimelineRow({ row }: { row: Extract<TimelineRow, { kind: "mcp-app" }> }) {
  const ctx = use(TimelineRowCtx);
  const { awaitingUser } = use(TimelineRowActivityCtx);

  return (
    <div className="min-w-0 px-1">
      <McpAppFrame
        key={row.mcpApp.attachmentId}
        environmentId={ctx.activeThreadEnvironmentId}
        threadId={row.sourceThreadId}
        conversationThreadId={ctx.threadRef?.threadId ?? row.sourceThreadId}
        itemId={row.itemId}
        revision={row.revision}
        app={row.mcpApp}
        onSendMessage={ctx.onSendAppMessage}
        awaitingUser={awaitingUser}
        onFullscreenChange={(fullscreen) => ctx.onAppFullscreenChange(row.id, fullscreen)}
      />
    </div>
  );
}
