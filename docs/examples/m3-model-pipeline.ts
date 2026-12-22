const { workflow, agent, stop, title } = T3;

const model = Schema.Struct({
  instanceId: Schema.String,
  model: Schema.String,
  options: Schema.optional(Schema.Array(Schema.Struct({
    id: Schema.String,
    value: Schema.Union([Schema.String, Schema.Boolean, Schema.Number]),
  }))),
});
const handoff = Schema.Struct({
  summary: Schema.String,
  files: Schema.Array(Schema.String),
  remaining: Schema.Array(Schema.String),
});

export default workflow(
  "m3-model-pipeline",
  {
    version: 1,
    payload: Schema.Struct({
      project: Schema.String,
      objective: Schema.String,
      router: Schema.optional(model),
      stages: Schema.Array(Schema.Struct({
        name: Schema.String,
        brief: Schema.String,
        models: Schema.Array(model),
      })),
    }),
  },
  Effect.fn(function* (input) {
    if (input.stages.length === 0 || input.stages.length > 8) {
      return yield* stop("Provide one to eight stages.");
    }
    if (input.stages.some(({ models }) => models.length === 0 || models.length > 5)) {
      return yield* stop("Provide one to five allowed models per stage.");
    }
    yield* title("M3 model pipeline");
    let previous: typeof handoff.Type | null = null;
    const completed = [];

    for (const [index, stage] of input.stages.entries()) {
      let selectedIndex = 0;
      if (input.router && stage.models.length > 1) {
        const route = yield* agent(`route-${index}`, {
          project: input.project,
          model: input.router,
          title: `Choose model: ${stage.name}`,
          brief: [
            "Choose from these user-approved models. They are in preference order.",
            "Use the first option when it can do the job. Choose a stronger or specialized option only when the stage needs it.",
            "Return the zero-based position and a short reason. Do not modify any files.",
            JSON.stringify({ stage: stage.brief, models: stage.models }),
          ].join("\n"),
          returns: Schema.Struct({ index: Schema.Int, reason: Schema.String }),
        });
        if (route.value.index < 0 || route.value.index >= stage.models.length) {
          return yield* stop(`The router returned a model outside the allowed list for ${stage.name}.`);
        }
        selectedIndex = route.value.index;
      }
      const selected = stage.models[selectedIndex]!;
      const result = yield* agent(`stage-${index}`, {
        project: input.project,
        model: selected,
        title: `${stage.name} · ${selected.model}`,
        brief: [
          input.objective,
          stage.brief,
          previous === null ? "" : `Prior stage handoff:\n${JSON.stringify(previous)}`,
          "Report what you completed, the changed or relevant file paths, and what still needs work.",
        ].filter(Boolean).join("\n\n"),
        returns: handoff,
      });
      previous = result.value;
      completed.push({ name: stage.name, model: selected, handoff: result.value });
    }
    return { completed };
  }),
);
