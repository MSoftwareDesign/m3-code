import { WS_METHODS } from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const agentSessionScan = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:agent-sessions:scan",
  tag: WS_METHODS.agentSessionsScan,
  staleTimeMs: 30_000,
  idleTtlMs: 5 * 60_000,
});

export const agentSessionImport = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:agent-sessions:import",
  tag: WS_METHODS.agentSessionsImport,
});

export const chatArchiveList = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:chat-archive:list",
  tag: WS_METHODS.chatArchiveList,
});

export const chatArchiveExport = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:chat-archive:export",
  tag: WS_METHODS.chatArchiveExport,
});

export const chatArchiveInspect = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:chat-archive:inspect",
  tag: WS_METHODS.chatArchiveInspect,
});

export const chatArchiveImport = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:chat-archive:import",
  tag: WS_METHODS.chatArchiveImport,
});
