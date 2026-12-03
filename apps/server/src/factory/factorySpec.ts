// A factory is workflows written as data: agents as Markdown with a YAML header, pipelines as YAML.
// This reads both and says, in a person's words, what is wrong with one that does not fit.
import * as Schema from "effect/Schema";
import { parse as parseYaml } from "yaml";

/** `project` is text naming a project, which a start form offers as a pick of projects. */
const INPUT_TYPES = ["string", "number", "boolean", "project"] as const;
export type InputType = (typeof INPUT_TYPES)[number];

export interface InputSpec {
  readonly type: InputType;
  readonly required: boolean;
  readonly description?: string;
  readonly default?: string | number | boolean;
  /** For a string: the values it may take. */
  readonly choices?: ReadonlyArray<string>;
}

/** What an agent step returns: a field's type, or the values a text field may take. */
export type ReturnField =
  | "string"
  | "number"
  | "boolean"
  | { readonly choices: ReadonlyArray<string> };

/** Where an agent works: the project's checkout, a new worktree, or a worktree of an earlier step's branch. */
export type WorkspaceSpec =
  | { readonly type: "checkout" }
  | { readonly type: "worktree"; readonly base: string }
  | { readonly type: "after"; readonly step: string };

export interface AgentStepSpec {
  readonly kind: "agent";
  readonly id: string;
  readonly agent: string;
  readonly prompt: string;
  readonly workspace: WorkspaceSpec;
  /** Continue the thread an earlier agent step ran in, with its model and workspace. */
  readonly continues?: string;
  readonly returns?: Readonly<Record<string, ReturnField>>;
  readonly timeout?: string;
}

export interface GateStepSpec {
  readonly kind: "gate";
  readonly id: string;
  readonly title: string;
  readonly choices: ReadonlyArray<string>;
  /** The choices that let the run go on; any other ends it. */
  readonly proceed: ReadonlyArray<string>;
  /** Choices that are only taken with a reason. */
  readonly requireReason: ReadonlyArray<string>;
  readonly timeout?: string;
}

/** Waits on a pull request: until its checks are done, or until it is merged or closed. */
export interface PullRequestStepSpec {
  readonly kind: "pull_request";
  readonly id: string;
  /** The pull request's URL, as a template. */
  readonly url: string;
  readonly until: (typeof PULL_REQUEST_WAITS)[number];
  /** End the run unless its checks pass, or pass with none listed. */
  readonly requirePassing: boolean;
  readonly timeout?: string;
}

/** Merges a pull request. */
export interface MergeStepSpec {
  readonly kind: "merge";
  readonly id: string;
  readonly url: string;
  readonly method?: (typeof MERGE_METHODS)[number];
}

export type StepSpec = AgentStepSpec | GateStepSpec | PullRequestStepSpec | MergeStepSpec;

const PULL_REQUEST_WAITS = ["checks", "merged", "closed"] as const;
const MERGE_METHODS = ["merge", "squash", "rebase", "fast-forward"] as const;

export interface PipelineSpec {
  readonly name: string;
  readonly version: number;
  readonly description?: string;
  readonly concurrency?: number;
  /**
   * The project new threads start in: its id or folder, as a template. Absent when the pipeline
   * does not say, so a factory can name its repository's project for it.
   */
  readonly project?: string;
  readonly title?: string;
  readonly inputs: Readonly<Record<string, InputSpec>>;
  readonly steps: ReadonlyArray<StepSpec>;
}

const RUNTIME_MODES = ["approval-required", "auto-accept-edits", "auto", "full-access"] as const;
const INTERACTION_MODES = ["default", "plan"] as const;

export interface AgentSpec {
  readonly name: string;
  /** The provider instance to run on, as the model picker names it: `claudeAgent`, `codex`, … */
  readonly provider?: string;
  readonly model?: string;
  readonly options: ReadonlyArray<{ readonly id: string; readonly value: string | boolean }>;
  readonly runtimeMode?: (typeof RUNTIME_MODES)[number];
  readonly interactionMode?: (typeof INTERACTION_MODES)[number];
  readonly timeout?: string;
  /** What the agent is told before every job it gets: its role and how it works. */
  readonly instructions: string;
}

/** A file that does not describe a pipeline or an agent, and where. */
export class FactorySpecError extends Schema.TaggedError<FactorySpecError>()("FactorySpecError", {
  file: Schema.String,
  problem: Schema.String,
}) {
  override get message(): string {
    return `${this.file}: ${this.problem}`;
  }
}

/** The error for `problem` in `file`. */
export const specError = (file: string, problem: string) => new FactorySpecError({ file, problem });

// Names end up in workflow names, step names and branch names, so they stay plain.
const NAME = /^[a-z0-9][a-z0-9-]*$/;
const NAME_RULE = "lowercase letters, digits and dashes, starting with a letter or digit";

type Fields = Readonly<Record<string, unknown>>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Reads one file's fields, failing with the file's name on anything it does not know. */
class Reader {
  readonly file: string;
  readonly where: string;
  readonly fields: Fields;
  constructor(file: string, where: string, fields: Fields) {
    this.file = file;
    this.where = where;
    this.fields = fields;
  }

  fail(problem: string): never {
    throw specError(this.file, this.where === "" ? problem : `${this.where}: ${problem}`);
  }

  only(known: ReadonlyArray<string>) {
    const unknown = Object.keys(this.fields).filter((key) => !known.includes(key));
    if (unknown.length > 0) {
      this.fail(
        `unknown ${unknown.length === 1 ? "field" : "fields"} ${unknown.join(", ")}. Known: ${known.join(", ")}.`,
      );
    }
  }

  text(key: string): string | undefined {
    const value = this.fields[key];
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "string" || value.trim() === "") this.fail(`${key} must be text.`);
    return value;
  }

  requiredText(key: string): string {
    return this.text(key) ?? this.fail(`${key} is missing.`);
  }

  name(key: string): string | undefined {
    const value = this.text(key);
    if (value !== undefined && !NAME.test(value))
      this.fail(`${key} "${value}" must be ${NAME_RULE}.`);
    return value;
  }

  positiveInteger(key: string): number | undefined {
    const value = this.fields[key];
    if (value === undefined) return undefined;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
      this.fail(`${key} must be a whole number of 1 or more.`);
    }
    return value;
  }

  texts(key: string): ReadonlyArray<string> | undefined {
    const value = this.fields[key];
    if (value === undefined) return undefined;
    if (
      !Array.isArray(value) ||
      value.length === 0 ||
      !value.every((item) => typeof item === "string" && item.trim() !== "")
    ) {
      this.fail(`${key} must be a list of text.`);
    }
    return value as ReadonlyArray<string>;
  }

  oneOf<const T extends string>(key: string, allowed: ReadonlyArray<T>): T | undefined {
    const value = this.text(key);
    if (value !== undefined && !allowed.includes(value as T)) {
      this.fail(`${key} "${value}" must be one of ${allowed.join(", ")}.`);
    }
    return value as T | undefined;
  }

  nested(key: string, where = key): Reader | undefined {
    const value = this.fields[key];
    if (value === undefined) return undefined;
    if (!isFields(value)) this.fail(`${key} must be a map of fields.`);
    return new Reader(this.file, this.where === "" ? where : `${this.where}, ${where}`, value);
  }
}

const parseDocument = (file: string, source: string): unknown => {
  try {
    return parseYaml(source);
  } catch (cause) {
    throw specError(
      file,
      `not valid YAML: ${cause instanceof Error ? cause.message : String(cause)}`,
    );
  }
};

const readInput = (reader: Reader, name: string, raw: unknown): InputSpec => {
  // `task: string` is short for `task: { type: string, required: true }`.
  if (raw === "string" || raw === "number" || raw === "boolean" || raw === "project") {
    return { type: raw, required: true };
  }
  if (!isFields(raw)) reader.fail(`input ${name} must be a type or a map of fields.`);
  const input = new Reader(reader.file, `input ${name}`, raw);
  input.only(["type", "required", "description", "default", "choices"]);
  const type = input.oneOf("type", INPUT_TYPES) ?? "string";
  const fallback = raw.default;
  // A project is named by text: its id or its folder.
  const valueType = type === "project" ? "string" : type;
  if (fallback !== undefined && typeof fallback !== valueType) {
    input.fail(`default must be a ${valueType}.`);
  }
  const choices = input.texts("choices");
  if (choices !== undefined && type !== "string") input.fail("choices are only for a string.");
  if (raw.required !== undefined && typeof raw.required !== "boolean")
    input.fail("required must be true or false.");
  const description = input.text("description");
  return {
    type,
    // An input with a default is never missing.
    required: fallback === undefined && raw.required !== false,
    ...(description === undefined ? {} : { description }),
    ...(fallback === undefined ? {} : { default: fallback as string | number | boolean }),
    ...(choices === undefined ? {} : { choices }),
  };
};

const readReturns = (reader: Reader, raw: unknown): Readonly<Record<string, ReturnField>> => {
  if (!isFields(raw) || Object.keys(raw).length === 0)
    reader.fail("returns must be a map of fields.");
  return Object.fromEntries(
    Object.entries(raw).map(([field, type]): [string, ReturnField] => {
      if (type === "string" || type === "number" || type === "boolean") return [field, type];
      if (
        Array.isArray(type) &&
        type.length > 0 &&
        type.every((value) => typeof value === "string")
      ) {
        return [field, { choices: type }];
      }
      return reader.fail(
        `returns field ${field} must be string, number, boolean or a list of values.`,
      );
    }),
  );
};

const readWorkspace = (
  reader: Reader,
  raw: unknown,
  earlier: ReadonlyArray<StepSpec>,
): WorkspaceSpec => {
  if (raw === undefined || raw === "checkout") return { type: "checkout" };
  if (raw === "worktree") return { type: "worktree", base: "{{inputs.base}}" };
  if (!isFields(raw))
    reader.fail(
      'workspace must be "checkout", "worktree", or { worktree: <base> } or { after: <step> }.',
    );
  const workspace = new Reader(reader.file, reader.where, raw);
  workspace.only(["worktree", "after"]);
  const base = workspace.text("worktree");
  const after = workspace.text("after");
  if ((base === undefined) === (after === undefined))
    reader.fail("workspace takes one of worktree or after.");
  if (base !== undefined) return { type: "worktree", base };
  const before = earlier.find((step) => step.id === after);
  if (before === undefined || before.kind !== "agent" || before.workspace.type === "checkout") {
    reader.fail(
      `workspace after "${after}" must name an earlier agent step that works in a worktree.`,
    );
  }
  return { type: "after", step: after! };
};

const readStep = (
  file: string,
  raw: unknown,
  index: number,
  earlier: ReadonlyArray<StepSpec>,
  agents: ReadonlySet<string> | null,
): StepSpec => {
  if (!isFields(raw)) throw specError(file, `step ${index + 1} must be a map of fields.`);
  const id = typeof raw.id === "string" ? raw.id : `step ${index + 1}`;
  const reader = new Reader(file, `step ${id}`, raw);
  const stepId = reader.name("id") ?? reader.fail("id is missing.");
  if (earlier.some((step) => step.id === stepId)) reader.fail("id is used by an earlier step.");
  const timeout = reader.text("timeout");
  if ("pull_request" in raw) {
    reader.only(["id", "pull_request", "timeout"]);
    const pull = reader.nested("pull_request")!;
    pull.only(["url", "until", "require_passing"]);
    const requirePassing = pull.fields.require_passing;
    if (requirePassing !== undefined && typeof requirePassing !== "boolean") {
      pull.fail("require_passing must be true or false.");
    }
    return {
      kind: "pull_request",
      id: stepId,
      url: pull.requiredText("url"),
      until: pull.oneOf("until", PULL_REQUEST_WAITS) ?? "checks",
      requirePassing: requirePassing === true,
      ...(timeout === undefined ? {} : { timeout }),
    };
  }
  if ("merge" in raw) {
    reader.only(["id", "merge"]);
    const merge = reader.nested("merge")!;
    merge.only(["url", "method"]);
    const method = merge.oneOf("method", MERGE_METHODS);
    return {
      kind: "merge",
      id: stepId,
      url: merge.requiredText("url"),
      ...(method === undefined ? {} : { method }),
    };
  }
  if ("gate" in raw) {
    reader.only(["id", "gate", "timeout"]);
    const gate = reader.nested("gate")!;
    gate.only(["title", "choices", "proceed", "require_reason"]);
    const choices = gate.texts("choices") ?? gate.fail("choices are missing.");
    const proceed = gate.texts("proceed") ?? [choices[0]!];
    const requireReason = gate.texts("require_reason") ?? [];
    for (const choice of [...proceed, ...requireReason]) {
      if (!choices.includes(choice)) gate.fail(`"${choice}" is not one of its choices.`);
    }
    return {
      kind: "gate",
      id: stepId,
      title: gate.requiredText("title"),
      choices,
      proceed,
      requireReason,
      ...(timeout === undefined ? {} : { timeout }),
    };
  }
  reader.only(["id", "agent", "prompt", "workspace", "continue", "returns", "timeout"]);
  const continues = reader.text("continue");
  const continued =
    continues === undefined
      ? undefined
      : earlier.find(
          (step): step is AgentStepSpec => step.id === continues && step.kind === "agent",
        );
  if (continues !== undefined) {
    if (continued === undefined)
      reader.fail(`continue "${continues}" must name an earlier agent step.`);
    // A continued thread keeps where it works, and who works in it.
    if (raw.workspace !== undefined)
      reader.fail("a step that continues a thread keeps its workspace.");
    if (raw.agent !== undefined && raw.agent !== continued?.agent) {
      reader.fail(`a step that continues ${continues} keeps its agent, ${continued?.agent}.`);
    }
  }
  const agent =
    continued?.agent ??
    reader.name("agent") ??
    reader.fail("needs agent (an agent's name) or gate.");
  if (agents !== null && !agents.has(agent)) {
    reader.fail(`agent "${agent}" has no file agents/${agent}.md.`);
  }
  return {
    kind: "agent",
    id: stepId,
    agent,
    prompt: reader.requiredText("prompt"),
    workspace:
      continues === undefined
        ? readWorkspace(reader, raw.workspace, earlier)
        : { type: "checkout" },
    ...(continues === undefined ? {} : { continues }),
    ...(raw.returns === undefined ? {} : { returns: readReturns(reader, raw.returns) }),
    ...(timeout === undefined ? {} : { timeout }),
  };
};

/**
 * A pipeline file: what it takes and the steps it runs. With `agents`, every agent a step names
 * must be one of them.
 */
export function readPipeline(
  file: string,
  source: string,
  agents: ReadonlySet<string> | null = null,
): PipelineSpec {
  const raw = parseDocument(file, source);
  if (!isFields(raw)) throw specError(file, "a pipeline is a map of fields.");
  const reader = new Reader(file, "", raw);
  reader.only([
    "name",
    "version",
    "description",
    "concurrency",
    "project",
    "title",
    "inputs",
    "steps",
  ]);
  const name = reader.name("name") ?? reader.fail("name is missing.");
  const version = reader.positiveInteger("version") ?? 1;
  const inputs = reader.nested("inputs", "inputs");
  const steps: ReadonlyArray<unknown> =
    Array.isArray(raw.steps) && raw.steps.length > 0
      ? raw.steps
      : reader.fail("steps must be a list with at least one step.");
  const read: StepSpec[] = [];
  for (const [index, step] of steps.entries()) read.push(readStep(file, step, index, read, agents));
  const projectTemplate = reader.text("project");
  const description = reader.text("description");
  const concurrency = reader.positiveInteger("concurrency");
  const title = reader.text("title");
  return {
    name,
    version,
    ...(projectTemplate === undefined ? {} : { project: projectTemplate }),
    inputs: Object.fromEntries(
      Object.entries(inputs?.fields ?? {}).map(([key, value]) => {
        if (!NAME.test(key) && !/^[a-z][a-z0-9_]*$/.test(key)) {
          reader.fail(`input ${key} must be lowercase letters, digits and underscores.`);
        }
        return [key, readInput(reader, key, value)];
      }),
    ),
    steps: read,
    ...(description === undefined ? {} : { description }),
    ...(concurrency === undefined ? {} : { concurrency }),
    ...(title === undefined ? {} : { title }),
  };
}

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/;

/** An agent file: a YAML header saying how it runs, and the instructions it is given below it. */
export function readAgent(file: string, name: string, source: string): AgentSpec {
  const match = FRONTMATTER.exec(source);
  const header = match === null ? {} : parseDocument(file, match[1] ?? "");
  const instructions = (match === null ? source : (match[2] ?? "")).trim();
  if (!NAME.test(name)) throw specError(file, `the file name must be ${NAME_RULE}, ending in .md.`);
  if (!isFields(header ?? {}))
    throw specError(file, "the header between --- lines must be a map of fields.");
  const reader = new Reader(file, "", (header ?? {}) as Fields);
  reader.only([
    "provider",
    "model",
    "options",
    "runtime_mode",
    "interaction_mode",
    "timeout",
    "description",
  ]);
  if (instructions === "") reader.fail("say below the header what the agent is and how it works.");
  const options = reader.nested("options");
  const provider = reader.text("provider");
  const model = reader.text("model");
  if ((provider === undefined) !== (model === undefined))
    reader.fail("provider and model go together.");
  const runtimeMode = reader.oneOf("runtime_mode", RUNTIME_MODES);
  const interactionMode = reader.oneOf("interaction_mode", INTERACTION_MODES);
  const timeout = reader.text("timeout");
  return {
    name,
    options: Object.entries(options?.fields ?? {}).map(([id, value]) => {
      if (typeof value === "boolean") return { id, value };
      if (typeof value === "string" || typeof value === "number")
        return { id, value: String(value) };
      return reader.fail(`option ${id} must be text, a number or true/false.`);
    }),
    instructions,
    ...(provider === undefined ? {} : { provider }),
    ...(model === undefined ? {} : { model }),
    ...(runtimeMode === undefined ? {} : { runtimeMode }),
    ...(interactionMode === undefined ? {} : { interactionMode }),
    ...(timeout === undefined ? {} : { timeout }),
  };
}
