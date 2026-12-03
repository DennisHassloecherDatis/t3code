// A pipeline read from YAML becomes an ordinary workflow: each agent step an `agent`, each gate an
// `ask`. Runs of it are journaled, resumed and shown like any other workflow's.
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { WORKFLOW_PROJECT_INPUT_FORMAT } from "@t3tools/contracts";

import { pullRequests } from "../workflows/forgeApi.ts";
import {
  step as journaled,
  stop,
  title,
  workflow,
  type WorkflowDefinition,
} from "../workflows/workflow.ts";
import { agent, ask, type AgentThread } from "../workflows/workflowAgent.ts";
import {
  specError,
  type AgentSpec,
  type AgentStepSpec,
  type InputSpec,
  type PipelineSpec,
  type ReturnField,
} from "./factorySpec.ts";
import { referenceProblem, renderTemplate, templateReferences } from "./factoryTemplate.ts";

const DEFAULT_BASE = "main";

const inputSchema = (input: InputSpec): Schema.Top => {
  const base =
    input.type === "number"
      ? Schema.Number
      : input.type === "boolean"
        ? Schema.Boolean
        : input.type === "project"
          ? Schema.String.annotate({ format: WORKFLOW_PROJECT_INPUT_FORMAT })
          : input.choices === undefined
            ? Schema.String
            : Schema.Literals(input.choices);
  const described =
    input.description === undefined ? base : base.annotate({ description: input.description });
  return input.required ? described : Schema.optional(described);
};

const returnSchema = (field: ReturnField): Schema.Top =>
  field === "number"
    ? Schema.Number
    : field === "boolean"
      ? Schema.Boolean
      : field === "string"
        ? Schema.String
        : Schema.Literals(field.choices);

const duration = (file: string, where: string, value: string | undefined) => {
  if (value === undefined) return undefined;
  try {
    Duration.fromInputUnsafe(value as Duration.Input);
    return value as Duration.Input;
  } catch {
    throw specError(file, `${where}: timeout "${value}" must read like "30 minutes" or "2 hours".`);
  }
};

/** Every template in the pipeline names something there at that point, or the file says which. */
/** What a pull request step gives its later steps, besides the rest of where the PR stands. */
const PULL_REQUEST_FIELDS = ["state", "checks", "mergeability", "url"];

/** Every template in the pipeline names something there at that point, or the file says which. */
const checkReferences = (file: string, pipeline: PipelineSpec, project: string) => {
  const inputs = Object.keys(pipeline.inputs);
  const steps = new Map<string, { readonly fields: ReadonlyArray<string> | null }>();
  const gates: string[] = [];
  const branches: string[] = [];
  const check = (where: string, template: string) => {
    for (const path of templateReferences(template)) {
      const problem = referenceProblem(path, { inputs, steps, gates, branches });
      if (problem !== undefined) throw specError(file, `${where}: ${problem}`);
    }
  };
  check("project", project);
  if (pipeline.title !== undefined) check("title", pipeline.title);
  for (const step of pipeline.steps) {
    const where = `step ${step.id}`;
    if (step.kind === "gate") {
      check(where, step.title);
      gates.push(step.id);
      continue;
    }
    if (step.kind === "pull_request" || step.kind === "merge") {
      check(where, step.url);
      steps.set(step.id, { fields: step.kind === "merge" ? ["url"] : PULL_REQUEST_FIELDS });
      continue;
    }
    check(where, step.prompt);
    if (step.workspace.type === "worktree") {
      // The default base is the `base` input; without one, the main branch.
      if (step.workspace.base !== "{{inputs.base}}" || inputs.includes("base")) {
        check(where, step.workspace.base);
      }
    }
    steps.set(step.id, {
      fields: step.returns === undefined ? null : Object.keys(step.returns),
    });
    if (step.workspace.type !== "checkout") branches.push(step.id);
    // A continued thread works on the branch of the step it continues.
    if (step.continues !== undefined && branches.includes(step.continues)) branches.push(step.id);
  }
};

/** The branch a step's worktree is made on: one per run and step, so runs never share one. */
export const factoryBranch = (runId: string, stepId: string) =>
  `factory/${runId
    .replace(/[^A-Za-z0-9]/g, "")
    .slice(0, 8)
    .toLowerCase()}-${stepId}`;

const brief = (agentSpec: AgentSpec, prompt: string, branch: string | undefined) =>
  [
    agentSpec.instructions,
    "",
    "## Your task",
    "",
    prompt.trim(),
    ...(branch === undefined
      ? []
      : [
          "",
          `You work on the branch \`${branch}\`. If you change files, commit them to it before you finish: the steps after you build on that branch. Make no commit when you changed nothing.`,
        ]),
  ].join("\n");

/** What a factory folder says for all its pipelines. */
export interface FactoryOptions {
  /** The project its pipelines run in when they name none: a repository's own factory. */
  readonly project?: string;
  /** Put before each pipeline's name, so two folders' `ship` stay apart. */
  readonly prefix?: string;
}

/**
 * The workflow a pipeline describes, run by the agents named in it. `file` is where it was read
 * from, for what is said about it.
 */
export function compilePipeline(
  file: string,
  pipeline: PipelineSpec,
  agents: ReadonlyMap<string, AgentSpec>,
  options: FactoryOptions = {},
): WorkflowDefinition {
  // A pipeline that names no project runs in its factory's, or in the one its run is given.
  const project = pipeline.project ?? options.project ?? "{{inputs.project}}";
  checkReferences(file, pipeline, project);
  for (const step of pipeline.steps) {
    if (step.kind === "agent" && !agents.has(step.agent)) {
      throw specError(
        file,
        `step ${step.id}: agent "${step.agent}" has no file agents/${step.agent}.md.`,
      );
    }
    if (step.kind !== "merge") duration(file, `step ${step.id}`, step.timeout);
    if (step.kind === "agent")
      duration(file, `agent ${step.agent}`, agents.get(step.agent)?.timeout);
  }
  const payload = Schema.Struct(
    Object.fromEntries(
      Object.entries(pipeline.inputs).map(([name, input]) => [name, inputSchema(input)]),
    ) as Schema.Struct.Fields,
  );
  const defaults = Object.fromEntries(
    Object.entries(pipeline.inputs).flatMap(([name, input]) =>
      input.default === undefined ? [] : [[name, input.default]],
    ),
  );

  return workflow(
    options.prefix === undefined ? pipeline.name : `${options.prefix}-${pipeline.name}`,
    {
      version: pipeline.version,
      payload: payload as unknown as Schema.Codec<Record<string, unknown>, Record<string, unknown>>,
      ...(pipeline.description === undefined ? {} : { description: pipeline.description }),
      ...(pipeline.concurrency === undefined ? {} : { concurrency: pipeline.concurrency }),
    },
    Effect.fn(function* (given, run) {
      const steps: Record<string, Record<string, unknown>> = {};
      const scope = { inputs: { ...defaults, ...given }, steps, run: { id: run.id } };
      const render = (template: string) => renderTemplate(template, scope);
      if (pipeline.title !== undefined) yield* title(render(pipeline.title));
      const threads = new Map<string, AgentThread>();
      const branches = new Map<string, string>();
      let last: unknown = null;
      for (const step of pipeline.steps) {
        if (step.kind === "gate") {
          const answer = yield* ask(step.id, {
            title: render(step.title),
            choices: step.choices.map((choice) =>
              step.requireReason.includes(choice) ? { value: choice, requireReason: true } : choice,
            ),
            ...(step.timeout === undefined ? {} : { timeout: step.timeout as Duration.Input }),
          });
          if (Option.isNone(answer)) return yield* stop(`${step.id}: nobody answered in time`);
          steps[step.id] = { choice: answer.value.choice, reason: answer.value.reason ?? "" };
          if (!step.proceed.includes(answer.value.choice)) {
            return yield* stop(`${step.id}: ${answer.value.choice}`);
          }
          continue;
        }
        if (step.kind === "pull_request") {
          const standing = yield* pullRequests.wait(
            step.id,
            { project: render(project), url: render(step.url).trim() },
            {
              until: step.until,
              ...(step.timeout === undefined ? {} : { timeout: step.timeout as Duration.Input }),
            },
          );
          if (Option.isNone(standing)) {
            return yield* stop(`${step.id}: the pull request did not get there in time`);
          }
          steps[step.id] = { output: standing.value };
          last = standing.value;
          const checks = standing.value.checks;
          if (step.requirePassing && checks !== "passing" && checks !== "none") {
            return yield* stop(`${step.id}: its checks are ${checks}`);
          }
          continue;
        }
        if (step.kind === "merge") {
          const url = render(step.url).trim();
          const address = { project: render(project), url };
          yield* journaled(
            step.id,
            { returns: Schema.Struct({ url: Schema.String }) },
            Effect.as(
              pullRequests.act(
                address,
                "merge",
                step.method === undefined ? undefined : { mergeMethod: step.method },
              ),
              { url },
            ),
          );
          steps[step.id] = { output: { url } };
          last = { merged: url };
          continue;
        }
        const result = yield* runAgentStep(step, agents.get(step.agent)!, {
          project: render(project),
          render,
          thread: step.continues === undefined ? undefined : threads.get(step.continues),
          branch:
            step.continues !== undefined
              ? branches.get(step.continues)
              : step.workspace.type === "checkout"
                ? undefined
                : factoryBranch(run.id, step.id),
          base:
            step.workspace.type === "worktree"
              ? render(step.workspace.base).trim() || DEFAULT_BASE
              : step.workspace.type === "after"
                ? branches.get(step.workspace.step)
                : undefined,
        });
        threads.set(step.id, result.thread);
        if (result.branch !== undefined) branches.set(step.id, result.branch);
        steps[step.id] = { output: result.value, branch: result.branch ?? "" };
        last = result.value;
      }
      return last;
    }),
  );
}

const runAgentStep = Effect.fnUntraced(function* (
  step: AgentStepSpec,
  agentSpec: AgentSpec,
  context: {
    readonly project: string;
    readonly render: (template: string) => string;
    readonly thread: AgentThread | undefined;
    readonly branch: string | undefined;
    readonly base: string | undefined;
  },
) {
  const timeout = (step.timeout ?? agentSpec.timeout) as Duration.Input | undefined;
  const returns =
    step.returns === undefined
      ? undefined
      : Schema.Struct(
          Object.fromEntries(
            Object.entries(step.returns).map(([field, type]) => [field, returnSchema(type)]),
          ) as Schema.Struct.Fields,
        );
  const shared = {
    // A continued thread was told who it is when it started.
    brief:
      context.thread === undefined
        ? brief(agentSpec, context.render(step.prompt), context.branch)
        : context.render(step.prompt).trim(),
    ...(returns === undefined
      ? {}
      : { returns: returns as unknown as Schema.Codec<unknown, unknown> }),
    ...(timeout === undefined ? {} : { timeout }),
  };
  // A continued thread keeps its project, model, modes and workspace.
  const done =
    context.thread !== undefined
      ? yield* agent(step.id, { ...shared, thread: context.thread })
      : yield* agent(step.id, {
          ...shared,
          project: context.project,
          ...(agentSpec.provider === undefined || agentSpec.model === undefined
            ? {}
            : {
                model: {
                  instanceId: agentSpec.provider,
                  model: agentSpec.model,
                  ...(agentSpec.options.length === 0 ? {} : { options: agentSpec.options }),
                },
              }),
          ...(agentSpec.runtimeMode === undefined ? {} : { runtimeMode: agentSpec.runtimeMode }),
          ...(agentSpec.interactionMode === undefined
            ? {}
            : { interactionMode: agentSpec.interactionMode }),
          ...(context.branch === undefined || context.base === undefined
            ? {}
            : {
                workspace: {
                  type: "worktree" as const,
                  baseRef: context.base,
                  branch: context.branch,
                },
              }),
        });
  return { value: done.value, thread: done.thread, branch: context.branch };
});
