import { createFileRoute } from "@tanstack/react-router";

import { RecentlyDeletedPanel } from "../components/settings/RecentlyDeletedPanel";

export const Route = createFileRoute("/_chat/settings/recently-deleted")({
  component: RecentlyDeletedPanel,
});
