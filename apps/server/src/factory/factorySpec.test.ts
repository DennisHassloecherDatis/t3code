import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { jsonSchemaOf } from "../workflows/workflow.ts";
import { compilePipeline, factoryBranch } from "./factoryCompile.ts";
import { FactorySpecError, readAgent, readPipeline } from "./factorySpec.ts";
import { renderTemplate } from "./factoryTemplate.ts";

const pipeline = `
name: ship
description: Implement, review and decide.
concurrency: 2
title: "Ship {{inputs.task}}"
inputs:
  task: string
  project: string
  base: { type: string, default: main }
  mode: { choices: [fast, safe], required: false }
steps:
  - id: implement
    agent: implementer
    workspace: worktree
    prompt: "Build {{inputs.task}}."
  - id: review
    agent: reviewer
    workspace: { after: implement }
    prompt: "Review {{steps.implement.branch}}."
    returns:
      verdict: [approve, changes]
      summary: string
  - id: decide
    gate:
      title: "{{steps.review.output.verdict}}: {{steps.review.output.summary}}"
      choices: [Merge, Stop]
      require_reason: [Stop]
`;

const isSpecError = Schema.is(FactorySpecError);

const problem = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    if (isSpecError(error)) return error.message;
    throw error;
  }
  return undefined;
};

describe("readPipeline", () => {
  it("reads inputs, steps, workspaces and gates", () => {
    const read = readPipeline(
      "pipelines/ship.yaml",
      pipeline,
      new Set(["implementer", "reviewer"]),
    );
    expect(read).toMatchObject({
      name: "ship",
      version: 1,
      concurrency: 2,
      inputs: {
        task: { type: "string", required: true },
        base: { type: "string", required: false, default: "main" },
        mode: { type: "string", required: false, choices: ["fast", "safe"] },
      },
    });
    expect(read.steps).toEqual([
      {
        kind: "agent",
        id: "implement",
        agent: "implementer",
        prompt: "Build {{inputs.task}}.",
        workspace: { type: "worktree", base: "{{inputs.base}}" },
      },
      {
        kind: "agent",
        id: "review",
        agent: "reviewer",
        prompt: "Review {{steps.implement.branch}}.",
        workspace: { type: "after", step: "implement" },
        returns: { verdict: { choices: ["approve", "changes"] }, summary: "string" },
      },
      {
        kind: "gate",
        id: "decide",
        title: "{{steps.review.output.verdict}}: {{steps.review.output.summary}}",
        choices: ["Merge", "Stop"],
        proceed: ["Merge"],
        requireReason: ["Stop"],
      },
    ]);
  });

  it("names the file and the step that does not fit", () => {
    expect(problem(() => readPipeline("p.yaml", "name: Ship\nsteps: []"))).toBe(
      'p.yaml: name "Ship" must be lowercase letters, digits and dashes, starting with a letter or digit.',
    );
    expect(problem(() => readPipeline("p.yaml", "name: ship\nsteps: []"))).toBe(
      "p.yaml: steps must be a list with at least one step.",
    );
    expect(
      problem(() =>
        readPipeline(
          "p.yaml",
          "name: ship\nsteps:\n  - id: a\n    agent: ghost\n    prompt: x",
          new Set(),
        ),
      ),
    ).toBe('p.yaml: step a: agent "ghost" has no file agents/ghost.md.');
    expect(
      problem(() =>
        readPipeline("p.yaml", "name: ship\nsteps:\n  - id: a\n    agent: x\n    promt: x"),
      ),
    ).toContain("p.yaml: step a: unknown field promt.");
    expect(
      problem(() =>
        readPipeline(
          "p.yaml",
          "name: ship\nsteps:\n  - id: a\n    agent: x\n    prompt: x\n    workspace: { after: a }",
        ),
      ),
    ).toContain("must name an earlier agent step that works in a worktree");
    expect(
      problem(() =>
        readPipeline(
          "p.yaml",
          "name: ship\nsteps:\n  - id: g\n    gate: { title: t, choices: [Yes], proceed: [No] }",
        ),
      ),
    ).toBe('p.yaml: step g, gate: "No" is not one of its choices.');
    expect(problem(() => readPipeline("p.yaml", "name: [unclosed"))).toContain(
      "p.yaml: not valid YAML",
    );
  });
});

describe("pull request and merge steps", () => {
  const prPipeline = `
name: land
inputs: { url: string }
steps:
  - id: checks
    pull_request: { url: "{{inputs.url}}", require_passing: true }
    timeout: 2 hours
  - id: merge
    merge: { url: "{{steps.checks.output.url}}", method: squash }
`;

  it("reads a wait on a pull request and a merge", () => {
    expect(readPipeline("p.yaml", prPipeline).steps).toEqual([
      {
        kind: "pull_request",
        id: "checks",
        url: "{{inputs.url}}",
        until: "checks",
        requirePassing: true,
        timeout: "2 hours",
      },
      { kind: "merge", id: "merge", url: "{{steps.checks.output.url}}", method: "squash" },
    ]);
  });

  it("says what does not fit", () => {
    expect(
      problem(() =>
        readPipeline(
          "p.yaml",
          "name: x\nsteps:\n  - id: a\n    pull_request: { url: u, until: soon }",
        ),
      ),
    ).toContain('until "soon" must be one of');
    expect(
      problem(() =>
        readPipeline("p.yaml", "name: x\nsteps:\n  - id: a\n    merge: { method: squash }"),
      ),
    ).toContain("url");
  });
});

describe("readAgent", () => {
  it("reads how the agent runs from its header and what it is told from its body", () => {
    expect(
      readAgent(
        "agents/reviewer.md",
        "reviewer",
        "---\nprovider: codex\nmodel: gpt-5\noptions: { reasoningEffort: high, fast: true }\nruntime_mode: full-access\n---\nYou review code.\n",
      ),
    ).toEqual({
      name: "reviewer",
      provider: "codex",
      model: "gpt-5",
      options: [
        { id: "reasoningEffort", value: "high" },
        { id: "fast", value: true },
      ],
      runtimeMode: "full-access",
      instructions: "You review code.",
    });
    expect(readAgent("agents/plain.md", "plain", "Just do it.")).toEqual({
      name: "plain",
      options: [],
      instructions: "Just do it.",
    });
  });

  it("says what is wrong with an agent file", () => {
    expect(problem(() => readAgent("a.md", "a", "---\nmodel: x\n---\nHi"))).toBe(
      "a.md: provider and model go together.",
    );
    expect(problem(() => readAgent("a.md", "a", "---\nruntime_mode: yolo\n---\nHi"))).toContain(
      'runtime_mode "yolo" must be one of',
    );
    expect(problem(() => readAgent("a.md", "a", "---\nmodel: x\nprovider: y\n---\n"))).toContain(
      "say below the header what the agent is",
    );
  });
});

describe("compilePipeline", () => {
  const agents = new Map([
    ["implementer", readAgent("agents/implementer.md", "implementer", "Build things.")],
    ["reviewer", readAgent("agents/reviewer.md", "reviewer", "Review things.")],
  ]);

  it("makes a workflow named and described as the pipeline, taking its inputs", () => {
    const definition = compilePipeline(
      "pipelines/ship.yaml",
      readPipeline("pipelines/ship.yaml", pipeline),
      agents,
    );
    expect(definition).toMatchObject({
      name: "ship",
      version: 1,
      description: "Implement, review and decide.",
      concurrency: 2,
    });
  });

  it("refuses a template that names nothing there at that point", () => {
    const compile = (prompt: string) =>
      problem(() =>
        compilePipeline(
          "p.yaml",
          readPipeline(
            "p.yaml",
            `name: ship\nproject: p\ninputs: { task: string }\nsteps:\n  - id: a\n    agent: implementer\n    prompt: "${prompt}"`,
          ),
          agents,
        ),
      );
    expect(compile("{{inputs.tsak}}")).toBe(
      "p.yaml: step a: {{inputs.tsak}}: there is no input tsak.",
    );
    expect(
      problem(() =>
        compilePipeline(
          "p.yaml",
          readPipeline(
            "p.yaml",
            `name: ship\nproject: p\nsteps:\n  - id: a\n    agent: implementer\n    prompt: "{{steps.b.output}}"`,
          ),
          agents,
        ),
      ),
    ).toBe("p.yaml: step a: {{steps.b.output}}: there is no step b before this one.");
    expect(
      problem(() =>
        compilePipeline(
          "p.yaml",
          readPipeline(
            "p.yaml",
            `name: ship\nproject: p\nsteps:\n  - id: a\n    agent: implementer\n    prompt: x\n    timeout: 2h`,
          ),
          agents,
        ),
      ),
    ).toBe('p.yaml: step a: timeout "2h" must read like "30 minutes" or "2 hours".');
  });

  it("offers a project input as a pick of projects in the start form's schema", () => {
    const definition = compilePipeline(
      "p.yaml",
      readPipeline(
        "p.yaml",
        "name: ship\ninputs:\n  project: project\nsteps:\n  - id: a\n    agent: implementer\n    prompt: x",
      ),
      agents,
    );
    expect(jsonSchemaOf(definition.payload)).toMatchObject({
      properties: { project: { type: "string", format: "t3-project" } },
      required: ["project"],
    });
  });

  it("lets later steps name what a pull request step found, and nothing else", () => {
    const compile = (url: string) =>
      problem(() =>
        compilePipeline(
          "p.yaml",
          readPipeline(
            "p.yaml",
            `name: land\nproject: p\nsteps:\n  - id: c\n    pull_request: { url: u }\n  - id: m\n    merge: { url: "${url}" }`,
          ),
          agents,
        ),
      );
    expect(compile("{{steps.c.output.url}}")).toBeUndefined();
    expect(compile("{{steps.c.output.nope}}")).toContain("{{steps.c.output.nope}}");
  });

  it("runs a pipeline that names no project in its factory's, under the factory's prefix", () => {
    const read = readPipeline(
      "p.yaml",
      "name: ship\nsteps:\n  - id: a\n    agent: implementer\n    prompt: x",
    );
    expect(read.project).toBeUndefined();
    const definition = compilePipeline("p.yaml", read, agents, { project: "app", prefix: "app" });
    expect(definition.name).toBe("app-ship");
    expect(jsonSchemaOf(definition.payload)).not.toHaveProperty("properties.project");
    // Without a factory project, the run is given one.
    expect(problem(() => compilePipeline("p.yaml", read, agents))).toBe(
      "p.yaml: project: {{inputs.project}}: there is no input project.",
    );
  });

  it("names a step's branch after the run and the step", () => {
    expect(factoryBranch("4f1c-9A2b-77e0", "implement")).toBe("factory/4f1c9a2b-implement");
  });
});

describe("renderTemplate", () => {
  it("fills in inputs and outputs, and lays out what is not text as JSON", () => {
    expect(
      renderTemplate("{{ inputs.task }} / {{steps.a.output.n}} / {{steps.a.output}} / {{gone}}", {
        inputs: { task: "Login" },
        steps: { a: { output: { n: 2 } } },
      }),
    ).toBe('Login / 2 / {\n  "n": 2\n} / ');
  });
});
