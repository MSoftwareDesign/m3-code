import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { mapAtomCommandResult, settlePromise } from "@t3tools/client-runtime/state/runtime";
import {
  scopeProjectRef,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { planProjectRemoval } from "@t3tools/client-runtime/state/projects";
import { useChatTabsStore } from "../../chatTabsStore";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { useRooms } from "../rooms/rooms";
import { releaseProjectDraftUploads } from "../../lib/composerDraftUploads";
import { readLocalApi } from "../../localApi";
import { readThreadShells, waitForProjectRemoval } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { readUnloadedThreadCount } from "../../state/olderSettledShelf";
import { useGT } from "gt-react";
import { m as resolveMessage } from "../../i18n/messages";
import { checkProjectAccess, reportProjectFailure } from "../../hooks/useProjectGroupUpdate";
import type {
  SidebarProjectSnapshot,
  SidebarProjectGroupMember,
} from "../../sidebarProjectGrouping";
export function useProjectRemoval() {
  const gt = useGT();

  const deleteProject = useOrchestrationCommand(projectEnvironment.delete, {
    reportFailure: false,
  });

  return async (
    group: SidebarProjectSnapshot,
    selected?: ReadonlyArray<SidebarProjectGroupMember>,
    available?: ReadonlyArray<SidebarProjectGroupMember>,
  ) => {
    const members = selected ?? group.memberProjects;
    const allMembers = available ?? group.memberProjects;
    const hasOtherMembers = group.memberProjects.length < allMembers.length;
    if (checkProjectAccess(members, gt`Failed to remove project`)) return;
    const api = readLocalApi();
    if (!api) return;

    const threads = readThreadShells();
    const { projectThreads, isWholeGroup, confirmationMessage } = planProjectRemoval(
      {
        members,
        groupMemberCount: group.memberProjects.length,
        hasOtherMembers,
        displayName: group.displayName,
        threads,
        unloadedThreadCount: readUnloadedThreadCount(members, threads),
      },
      resolveMessage,
    );
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(confirmationMessage, { variant: "destructive" }),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    if (checkProjectAccess(members, gt`Failed to remove project`)) return;

    const draftStore = useComposerDraftStore.getState();
    const remainingMember = allMembers.find(
      (candidate) =>
        !members.some(
          (member) =>
            member.environmentId === candidate.environmentId && member.id === candidate.id,
        ),
    );
    for (const member of members) {
      if (checkProjectAccess([member], gt`Failed to remove project`)) return;
      const memberThreads = projectThreads.filter(
        (thread) => thread.environmentId === member.environmentId && thread.projectId === member.id,
      );
      const result = mapAtomCommandResult(
        await deleteProject({
          environmentId: member.environmentId,
          input: {
            projectId: member.id,
            force: true,
          },
        }),
        () => undefined,
      );
      if (result._tag === "Failure") {
        reportProjectFailure(gt`Failed to remove "${{ title: member.title }}"`, result);
        return;
      }
      const projectRef = scopeProjectRef(member.environmentId, member.id);
      await waitForProjectRemoval(projectRef);
      const tabStore = useChatTabsStore.getState();
      for (const thread of memberThreads) {
        tabStore.closeTab(scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)), null);
      }
      for (const membership of Object.values(useRooms.getState().memberships)) {
        if (membership.project !== member.id) continue;
        for (const threadId of [
          ...Object.values(membership.groupThreads ?? {}),
          ...Object.values(membership.threads ?? {}),
          ...Object.values(membership.sources ?? {}),
        ]) {
          tabStore.closeTab(scopedThreadKey(scopeThreadRef(member.environmentId, threadId)), null);
        }
      }
      releaseProjectDraftUploads(
        projectRef,
        memberThreads.map((thread) => scopeThreadRef(thread.environmentId, thread.id)),
      );
      // A checkout holds its ordinary draft plus one draft per thread group; move them all.
      if (remainingMember) {
        const drafts = Object.entries(useComposerDraftStore.getState().draftThreadsByThreadKey);
        for (const [draftId, draft] of drafts) {
          if (draft.environmentId !== member.environmentId || draft.projectId !== member.id) {
            continue;
          }
          if (draft.promotedTo) continue;
          draftStore.setDraftThreadContext(DraftId.make(draftId), {
            projectRef: scopeProjectRef(remainingMember.environmentId, remainingMember.id),
            environmentSelection: "manual",
            loadBalancedEnvironmentId: null,
          });
        }
      }
      draftStore.clearProjectDraftThreadId(projectRef);
    }

    return isWholeGroup;
  };
}
