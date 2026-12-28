import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useClientSettings } from "../../hooks/useSettings";
import { buildSidebarProjectSnapshots } from "../../sidebarProjectGrouping";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useProjects } from "../../state/entities";
import {
  DEFAULT_SPECIAL_FOLDER_PLACEMENT,
  dedupeScratchProjectGroups,
  EMPTY_STRING_ARRAY,
  FOLDER_ORDER_SCHEMA,
  FOLDER_ORDER_STORAGE_KEY,
  FOLDER_SORT_MODE_STORAGE_KEY,
  orderFoldersWithPinnedScratch,
  SidebarManualSortModeSchema,
  SPECIAL_FOLDER_PLACEMENT_SCHEMA,
  SPECIAL_FOLDER_PLACEMENT_STORAGE_KEY,
  type SidebarManualSortMode,
} from "../sidebar/sidebarFolderOrder";

export function useSettingsProjectGroups() {
  const projects = useProjects();
  // Avoid object selector identities that rebuild groups and every settings row on each write.
  const sidebarProjectGroupingMode = useClientSettings(
    (settings) => settings.sidebarProjectGroupingMode,
  );
  const sidebarProjectGroupingOverrides = useClientSettings(
    (settings) => settings.sidebarProjectGroupingOverrides,
  );
  const [folderOrder] = useLocalStorage(
    FOLDER_ORDER_STORAGE_KEY,
    EMPTY_STRING_ARRAY,
    FOLDER_ORDER_SCHEMA,
  );
  const [folderSortMode] = useLocalStorage(
    FOLDER_SORT_MODE_STORAGE_KEY,
    "az" as SidebarManualSortMode,
    SidebarManualSortModeSchema,
  );
  const [specialFolderPlacement] = useLocalStorage(
    SPECIAL_FOLDER_PLACEMENT_STORAGE_KEY,
    DEFAULT_SPECIAL_FOLDER_PLACEMENT,
    SPECIAL_FOLDER_PLACEMENT_SCHEMA,
  );
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const labels = new Map(environments.map((entry) => [entry.environmentId, entry.label]));
  const built = dedupeScratchProjectGroups(
    buildSidebarProjectSnapshots({
      projects,
      settings: { sidebarProjectGroupingMode, sidebarProjectGroupingOverrides },
      primaryEnvironmentId,
      resolveEnvironmentLabel: (id) => labels.get(id) ?? null,
    }),
  );
  const settingsSortMode: SidebarManualSortMode =
    folderSortMode === "newest" || folderSortMode === "oldest" ? "az" : folderSortMode;
  return orderFoldersWithPinnedScratch({
    groups: built,
    mode: settingsSortMode,
    preferredOrder: folderOrder,
    archivePlacement: specialFolderPlacement.archive,
    getLabel: (group) => group.displayName,
    getActivityMs: () => 0,
  });
}
