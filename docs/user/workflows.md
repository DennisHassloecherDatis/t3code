# Workflows

Workflows (Labs) are durable TypeScript scripts that chain agents, code steps, schedules, webhooks, issue/PR triggers, and human approvals into multi-stage runs that survive server restarts. Each completed step is checkpointed so restarts resume where they left off.

Use a **scheduled task** for a single prompt on a timer or webhook; use a **workflow** for multi-stage pipelines (e.g., triage → fix → approval → release).

## Enable workflows

Turn on **Settings → Labs → Workflows** on the server that will run them (or set `"workflowsEnabled": true` in `~/.t3/userdata/settings.json` on headless servers). Existing runs pause while disabled and resume when re-enabled.

## Create a workflow

Place `.ts` files in `~/.t3/workflows/` (or the path in `T3CODE_WORKFLOWS`). The server watches the folder and hot-reloads valid edits.

- **With an agent (recommended)**: Copy the [`t3-workflows` skill](https://github.com/pingdotgg/t3code/blob/main/skills/t3-workflows/SKILL.md) into your agent's skills folder (e.g. `~/.claude/skills/` or `~/.agents/skills/`) and describe what you want.
- **Directly**: Edit files in `~/.t3/workflows/` or use **Definitions** on the Workflows page (**Open workflows** in the command palette; saving/deleting in the app requires terminal access).

Example (`~/.t3/workflows/release.ts`):

```ts
const { workflow, step, ask, stop, title } = T3;

export default workflow(
  "release",
  { version: 1, payload: Schema.Struct({ name: Schema.String }) },
  Effect.fn(function* (payload) {
    yield* title(`Release ${payload.name}`);
    const notes = yield* step("notes", { returns: Schema.String }, Effect.succeed("3 fixes"));
    const answer = yield* ask("ship", {
      title: `Ship ${payload.name}? ${notes}`,
      choices: ["Ship", "Hold"],
    });
    if (Option.isNone(answer) || answer.value.choice !== "Ship") return yield* stop("held back");
    return { shipped: payload.name };
  }),
);
```

- `T3`, `Effect`, `Schema`, and `Option` are globals—no imports needed.
- Filenames may use letters, digits, `-`, `_`, and `.`. Dot-files and subfolders are ignored (put shared helpers in a subfolder; edits to them reload the workflows that import them).
- **Versioning**: Keep older workflow versions defined while they have unfinished runs; bump `version` to deploy new steps alongside active runs.

## Factory: pipelines in YAML, agents in Markdown

A factory describes workflows as files instead of code. Click **Add starter factory** under **Definitions** to get two agents and two pipelines, or write them yourself:

```
~/.t3/workflows/
  factory.ts              # export default T3.factory();
  factory/
    agents/implementer.md
    pipelines/ship.yaml
```

`T3.factory(folder = "factory")` loads the folder next to the file that calls it. Each pipeline becomes a workflow with its own runs, board cards and **New run** form. A change to any agent or pipeline, or a file added, is picked up without a restart; a file that does not fit says which file and step, and the last good version keeps running.

**Agent** (`agents/<name>.md`): a YAML header for how it runs, and below it what the agent is told before every task.

```md
---
provider: claudeAgent # with model; left out: the project's default, else the first signed-in provider
model: claude-opus-5-5
options: { effort: high }
runtime_mode: full-access # approval-required, auto-accept-edits, auto, full-access
interaction_mode: default # or plan
timeout: 2 hours
---

You are a careful software engineer…
```

**Pipeline** (`pipelines/<name>.yaml`):

```yaml
name: ship
description: Implement, review, then decide.
title: "Ship: {{inputs.task}}"
concurrency: 2 # optional
project: "{{inputs.project}}" # a project id or folder; default: the factory's, else this
inputs:
  task: string # required text
  project: project # picked from the environment's projects in New run
  base: { type: string, default: main }
steps:
  - id: implement
    agent: implementer
    workspace: worktree # or { worktree: <base> }; default: the project's checkout
    prompt: "{{inputs.task}}"
  - id: review
    agent: reviewer
    workspace: { after: implement } # a worktree from implement's branch
    prompt: "Review {{steps.implement.branch}}"
    returns: { verdict: [approve, changes], summary: string }
  - id: decide
    gate:
      title: "{{steps.review.output.verdict}}: {{steps.review.output.summary}}"
      choices: [Open pull request, Stop]
      proceed: [Open pull request] # default: the first choice; any other ends the run
      require_reason: [Stop]
  - id: publish
    continue: implement # the same thread, agent and branch
    prompt: Push the branch and open a pull request. Reply with its URL.
```

- Each worktree step works on a branch of its own, `factory/<run>-<step>`, and is told to commit what it changes there so later steps build on it. A step tried again, or resumed, goes on in the worktree its earlier try left on that branch.
- Templates refer to `inputs.<name>`, `steps.<id>.output` (or one of its `returns` fields), `steps.<id>.branch`, a gate's `steps.<id>.choice` and `.reason`, and `run.id`. Each one is checked when the pipeline loads.
- Quote text with a comma inside `{ … }`: `description: "The project, by id"`.

**Pull request steps.** After a step that opens a pull request, a pipeline can wait on it and merge it:

```yaml
- id: publish
  continue: implement
  prompt: Push the branch and open a pull request. Reply with its URL.
  returns: { url: string }
- id: checks
  pull_request: { url: "{{steps.publish.output.url}}", until: checks, require_passing: true }
  timeout: 4 hours # optional; the run stops when it runs out
- id: approve
  gate: { title: "Checks pass on {{steps.checks.output.url}}. Merge?", choices: [Merge, Stop] }
- id: merge
  merge: { url: "{{steps.checks.output.url}}", method: squash } # merge, squash, rebase, fast-forward
```

- `until` is `checks` (no check still running, the default), `merged` or `closed`. The host is asked about once a minute, and nothing is held while it waits.
- `require_passing: true` stops the run when a check failed. Later steps can use `steps.<id>.output.state`, `.checks`, `.mergeability` and `.url`.
- `merge` merges once, even when the run is resumed. Put a gate before it to keep the last word.

**A repository's own factory.** Keep agents and pipelines in the repository and load them from the workflows folder:

```ts
// ~/.t3/workflows/app.ts
export default T3.factory("/Users/me/code/app/.t3/factory", {
  project: "/Users/me/code/app",
  prefix: "app",
});
```

A relative folder is found from the workflows folder; `~` is not expanded. `project` is where its pipelines run when they name no `project:`, so their **New run** form does not ask for one. `prefix` comes before each pipeline's name (`app-ship`), so two factories' `ship` stay apart. A folder outside the workflows folder has no watch: a change there is picked up within about 15 seconds.

## CLI commands

```sh
t3 workflow start <name> --input '<json>' --key <key>
t3 workflow list [--status paused] [--tag <tag>] [--subject <url or id>]
t3 workflow show <run>
t3 workflow resume <run>
t3 workflow cancel <run> [--reason '<why>']
t3 workflow questions [--kind <kind>]
t3 workflow signal '{"choice":"yes"}' --run <run> --wait <name>
t3 workflow signal '<json>' --workflow <name> --channel <channel>
t3 workflow withdraw --run <run> --wait <name> [--reason '<why>']
t3 workflow hooks
t3 workflow store list
t3 workflow store set <key> '<json>'
```

- `--key` deduplicates starts across retries and version bumps.
- `signal` answers an open question or wakes a channel wait (signals sent before a channel wait are buffered for 7 days by default).
- `withdraw` cancels an open question so `ask` returns `None`.
- `store` reads/writes shared state persisted between runs.

## Questions, tags, and subjects

- **Question kinds & tags**: Declare `asks: { kindKey: "Label" }` in workflow options and pass `kind` to `ask(...)` to filter open questions under **Needs you** (and `t3 workflow questions --kind <kind>`). Use `tags([...])` to label runs for filtering.
- **Rich choices & links**: Pass `links: [{ label, url }]` and choice objects `{ value, description, requireReason }` to require an explanation before answering. Answers record `answeredAt` and `answeredBy`.
- **Subjects**: Call `subject(issueOrPrOrThreadOrUrl)` (or pass `{ subject }` to `start(...)`) to display and link the target item in run lists, issue/PR views, and `t3 workflow list --subject <url>`. An issue or pull request view, and `--subject`, also show the runs that opened or touched that item, not only the run it is the subject of.

## Concurrency limits

- **Whole-workflow cap**: Set `concurrency: 4` in workflow options.
- **Step pools**: Wrap a section in `within("builders", { limit: 4 }, ...)` (`limit: 1` acts as a lock). Waiting runs show as **Queued** in FIFO order; resumed runs re-acquire their pools first.
- Avoid nesting `within` on the same pool name (or a workflow's own concurrency pool), and avoid holding a lock across `invoke` if the child needs the same pool. Step names starting with `@pool:` are reserved.

## Triggers

- **Schedules**: `every` runs on an interval; `daily` runs at a local time of day (skipped if missed by >10 minutes while offline).
- **Webhooks**: Run `t3 workflow hooks` to get each hook's secret path (prepend your server URL). Deduplicates retries by delivery header (e.g. `X-GitHub-Delivery`), rejects bodies >1 MiB, and rate-limits to 60 runs/min (`429`). Blocked if managed policy disables webhooks.
- **Issues & PRs**: Triggers automatically on new issues or PRs via **Settings → Source control & issues** (polled ~every minute; only items opened after the workflow first loads).

The **Automations** view of the Workflows page lists every workflow with triggers, when each schedule fires next, and each webhook's URL to copy. **Pause** stops a workflow from starting by itself: schedules and issue/PR triggers skip what falls due while paused, and its webhooks answer `404`. **Resume** goes on from that moment; nothing missed is made up. **Run now** starts a run by hand, paused or not. The **Dashboard** view shows how runs went over the last 7, 30, or 90 days: success rate, median and p90 run time, how many runs with a pull request got it merged, and questions waiting on you.

## Follow runs, agent threads, and failures

Open **Open workflows** from the command palette (web/desktop) to filter **Needs you**, **Running**, or **All**, inspect agent threads, answer questions, resume, or cancel runs.

- **Agent steps**: Each `agent` step runs in a regular thread (hidden from sidebar lists) that you can open live from the run. Supports custom `workspace`, `runtimeMode`, `interactionMode`, `title`, typed `returns`, and [linked environments](./remote-access.md#link-another-environment).
- **Retries & pausing**: Failed code steps auto-retry after 5, 20, and 80 minutes (or immediately on **Resume**). Failed or timed-out agent steps pause for manual resume (offline-start failures auto-retry). Cancelling stops active agent turns and child runs permanently.
- **Skipped runs**: Up to 500 skipped top-level runs are kept per workflow (configurable via **Settings → Labs → Skipped runs kept** or `"workflowSkippedRunsKept"` in `settings.json`).
- **Always-on requirement**: Runs only advance while the server that started them is online.
