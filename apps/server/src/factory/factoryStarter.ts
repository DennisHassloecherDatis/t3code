// The factory a person starts from: two agents and two pipelines to read, run and change. Only
// files that are not there yet are written, so adding it again never undoes an edit.

/** The file the workflows folder loads the factory from. */
export const FACTORY_ENTRY = "factory.ts";
export const FACTORY_ENTRY_SOURCE = `// Loads the agents and pipelines in ./factory as workflows.
export default T3.factory();
`;

/** Each starter file by its path in the factory folder. */
export const FACTORY_STARTER: ReadonlyArray<readonly [path: string, source: string]> = [
  [
    "agents/implementer.md",
    `---
# Which model builds, as the model picker names them, for example:
#   provider: claudeAgent
#   model: claude-opus-5-5
# Left out, the project's default model runs, or else the first provider you are signed in to.
runtime_mode: full-access
timeout: 2 hours
---
You are a careful software engineer working in this repository.

- Read the code around what you change and follow its conventions.
- Keep the change to what the task asks for.
- Run the project's checks and tests for what you touched, and fix what fails.
- End with a short summary of what you changed and how you verified it.
`,
  ],
  [
    "agents/reviewer.md",
    `---
# A reviewer on another model family than the implementer catches more. Name one your account
# can run, for example:
#   provider: codex
#   model: gpt-6.1-sol
# Left out, it runs on the same default as the implementer.
runtime_mode: full-access
timeout: 1 hour
---
You review a change before it is merged. You do not edit files.

Look for bugs, missing tests, security problems and changes the task did not ask for. Run the
project's checks if that helps you judge. Be concrete: name files and lines.
`,
  ],
  [
    "pipelines/ship.yaml",
    `# Build a task in its own worktree, have it reviewed, and open a pull request once you agree.
name: ship
description: Implement a task, review it on a second model, and open a pull request after your approval.
title: "Ship: {{inputs.task}}"
inputs:
  task: { type: string, description: "What to build or fix" }
  project: { type: project, description: "The project to work in" }
  base: { type: string, default: main, description: "The branch to start from" }
steps:
  - id: implement
    agent: implementer
    workspace: worktree
    prompt: "{{inputs.task}}"
  - id: review
    agent: reviewer
    workspace: { after: implement }
    prompt: |
      Review the changes on {{steps.implement.branch}} against {{inputs.base}} for this task:

      {{inputs.task}}

      The implementer said:

      {{steps.implement.output}}
    returns:
      verdict: [approve, changes]
      risk: [low, medium, high]
      summary: string
  - id: decide
    gate:
      title: "Review says {{steps.review.output.verdict}} ({{steps.review.output.risk}} risk): {{steps.review.output.summary}}"
      choices: [Open pull request, Stop]
      require_reason: [Stop]
  - id: publish
    continue: implement
    prompt: |
      Push {{steps.implement.branch}} and open a pull request against {{inputs.base}} that
      describes the change. Reply with its URL.
    returns:
      url: string
`,
  ],
  [
    "pipelines/review-and-revise.yaml",
    `# The implementer gets one round of review feedback before you decide.
name: review-and-revise
description: Implement, review, revise once with the review's findings, then decide.
title: "Revise: {{inputs.task}}"
inputs:
  task: { type: string, description: "What to build or fix" }
  project: { type: project, description: "The project to work in" }
  base: { type: string, default: main, description: "The branch to start from" }
steps:
  - id: implement
    agent: implementer
    workspace: worktree
    prompt: "{{inputs.task}}"
  - id: review
    agent: reviewer
    workspace: { after: implement }
    prompt: |
      Review the changes on {{steps.implement.branch}} against {{inputs.base}} for this task:

      {{inputs.task}}
    returns:
      findings: string
  - id: revise
    continue: implement
    prompt: |
      A reviewer looked at your change. Address what holds up and say why for what does not.
      Commit only what you change; when nothing needs changing, say so and commit nothing:

      {{steps.review.output.findings}}
  - id: decide
    gate:
      title: "Revised {{steps.implement.branch}}. Keep it?"
      choices: [Keep, Discard]
`,
  ],
];
