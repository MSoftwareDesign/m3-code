import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { HardDriveIcon } from "lucide-react";

import { isMacPlatform } from "../../lib/utils";
import { LmStudioSetupPanel } from "../chat/LmStudioSetupPanel";
import { SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function LmStudioSetupSection({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const setting = useSearchableSetting();

  if (!isMacPlatform(navigator.platform)) return null;

  return (
    <SettingsSection
      {...setting("lm-studio-setup")}
      title={gt`LM Studio (Local AI)`}
      icon={<HardDriveIcon aria-hidden className="size-4 text-primary" />}
      description={gt`Run private local models on this Mac with RAM-safe context sizing, automatic background server startup, and idle memory unload.`}
    >
      <div className="px-4 py-3.5 sm:px-5">
        <LmStudioSetupPanel environmentId={environmentId} />
      </div>
    </SettingsSection>
  );
}
