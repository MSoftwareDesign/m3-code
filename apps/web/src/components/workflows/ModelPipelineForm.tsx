import type { EnvironmentId } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { T, useGT } from "gt-react";
import { useRef, useState } from "react";

import { useProjects } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";

const EFFORT_OPTIONS = new Set(["reasoningEffort", "thought_level", "thinkingLevel", "effort"]);
const FIELD_CLASS = "w-full rounded-md border bg-background px-2 py-1.5 text-sm";

function emptyStage() {
  return { id: crypto.randomUUID(), name: "", brief: "", primary: "", alternative: "", effort: "" };
}

export function ModelPipelineForm({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const canStart = useAtomValue(serverEnvironment.startWorkflowRun.permissionAtom(environmentId));
  const start = useAtomCommand(serverEnvironment.startWorkflowRun, { reportFailure: false });
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const choices = providers
    .filter((provider) => provider.enabled && provider.installed &&
      provider.auth.status !== "unauthenticated" && provider.availability !== "unavailable")
    .flatMap((provider) => provider.models.filter((model) => !model.isLegacy).map((model) => ({
      key: JSON.stringify([provider.instanceId, model.slug]),
      label: `${provider.displayName ?? provider.instanceId} · ${model.name}`,
      selection: { instanceId: provider.instanceId, model: model.slug },
      effort: model.capabilities?.optionDescriptors?.find(
        (option) => option.type === "select" &&
          (option.role === "reasoning" || EFFORT_OPTIONS.has(option.id)),
      ),
    })));
  const [project, setProject] = useState("");
  const [objective, setObjective] = useState("");
  const [router, setRouter] = useState("");
  const [stages, setStages] = useState(() => [emptyStage()]);
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const retry = useRef<{ payload: string; key: string } | null>(null);
  const selected = (key: string) => choices.find((entry) => entry.key === key);
  const update = (id: string, patch: Partial<(typeof stages)[number]>) =>
    setStages((current) => current.map((stage) => stage.id === id ? { ...stage, ...patch } : stage));
  const modelOptions = choices.map((choice) => (
    <option key={choice.key} value={choice.key}>{choice.label}</option>
  ));
  const valid = projects.some(({ id }) => id === project) && !!objective.trim() &&
    stages.every(({ name, brief, primary, alternative }) =>
      !!name.trim() && !!brief.trim() && !!selected(primary) &&
      (!alternative || (alternative !== primary && !!selected(alternative)))) &&
    (!stages.some(({ alternative }) => alternative) || !!selected(router));

  const launch = async () => {
    if (!canStart || pending || !valid) return;
    const routerModel = selected(router)?.selection;
    const input = {
      project,
      objective: objective.trim(),
      ...(routerModel ? { router: routerModel } : {}),
      stages: stages.map((stage) => {
        const primary = selected(stage.primary)!;
        const alternative = selected(stage.alternative);
        const descriptor = primary.effort;
        const useEffort = descriptor?.type === "select" &&
          descriptor.options.some(({ id }) => id === stage.effort);
        return {
          name: stage.name.trim(),
          brief: stage.brief.trim(),
          models: [
            {
              ...primary.selection,
              ...(useEffort ? { options: [{ id: descriptor.id, value: stage.effort }] } : {}),
            },
            ...(alternative ? [alternative.selection] : []),
          ],
        };
      }),
    };
    const payload = JSON.stringify(input);
    const key = retry.current?.payload === payload ? retry.current.key : crypto.randomUUID();
    retry.current = { payload, key };
    setPending(true);
    setStatus(null);
    try {
      const result = await start({
        environmentId,
        input: { workflow: "m3-model-pipeline", input, idempotencyKey: key },
      });
      if (result._tag === "Success") {
        retry.current = null;
        setStatus(gt`Pipeline started. Follow its stages in All runs.`);
      } else {
        setStatus(String(squashAtomCommandFailure(result)));
      }
    } finally {
      setPending(false);
    }
  };

  if (!canStart) return null;
  return (
    <details className="rounded-lg border p-3">
      <summary className="cursor-pointer text-sm font-medium"><T>Run model pipeline</T></summary>
      <form className="mt-3 space-y-3" onSubmit={(event) => {
        event.preventDefault();
        void launch();
      }}>
        <label className="block space-y-1 text-sm">
          <T>Project</T>
          <select className={FIELD_CLASS} value={project} onChange={(event) => setProject(event.target.value)}>
            <option value="">{gt`Choose a project`}</option>
            {projects.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
          </select>
        </label>
        <label className="block space-y-1 text-sm">
          <T>Objective</T>
          <Textarea value={objective} onChange={(event) => setObjective(event.target.value)} />
        </label>
        {stages.map((stage) => {
          const effort = selected(stage.primary)?.effort;
          return (
            <fieldset key={stage.id} className="space-y-2 rounded-md border p-3">
              <label className="block space-y-1 text-sm">
                <T>Stage name</T>
                <Input value={stage.name} onChange={(event) => update(stage.id, { name: event.target.value })} />
              </label>
              <label className="block space-y-1 text-sm">
                <T>Stage instructions</T>
                <Textarea value={stage.brief} onChange={(event) => update(stage.id, { brief: event.target.value })} />
              </label>
              <label className="block space-y-1 text-sm">
                <T>Preferred model</T>
                <select className={FIELD_CLASS} value={stage.primary} onChange={(event) => update(stage.id, { primary: event.target.value, effort: "" })}>
                  <option value="">{gt`Choose a model`}</option>
                  {modelOptions}
                </select>
              </label>
              {effort?.type === "select" ? (
                <label className="block space-y-1 text-sm">
                  <T>Thinking level</T>
                  <select className={FIELD_CLASS} value={stage.effort} onChange={(event) => update(stage.id, { effort: event.target.value })}>
                    <option value="">{gt`Provider default`}</option>
                    {effort.options.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                  </select>
                </label>
              ) : null}
              <label className="block space-y-1 text-sm">
                <T>Alternate model</T>
                <select className={FIELD_CLASS} value={stage.alternative} onChange={(event) => update(stage.id, { alternative: event.target.value })}>
                  <option value="">{gt`None`}</option>
                  {modelOptions}
                </select>
              </label>
              <Button type="button" size="xs" variant="outline" disabled={stages.length === 1} onClick={() => setStages((current) => current.filter(({ id }) => id !== stage.id))}>
                <T>Remove stage</T>
              </Button>
            </fieldset>
          );
        })}
        {stages.some(({ alternative }) => alternative) ? (
          <label className="block space-y-1 text-sm">
            <T>Model that chooses between stage options</T>
            <select className={FIELD_CLASS} value={router} onChange={(event) => setRouter(event.target.value)}>
              <option value="">{gt`Choose a model`}</option>
              {modelOptions}
            </select>
          </label>
        ) : null}
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" disabled={stages.length >= 8} onClick={() => setStages((current) => [...current, emptyStage()])}>
            <T>Add stage</T>
          </Button>
          <Button type="submit" size="sm" disabled={!valid || pending}><T>Start pipeline</T></Button>
        </div>
        {status ? <p className="text-sm text-muted-foreground" role="status">{status}</p> : null}
      </form>
    </details>
  );
}
