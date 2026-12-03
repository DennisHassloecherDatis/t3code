import {
  filterWorkflowBoard,
  groupWorkflowRuns,
  listedWorkflowRuns,
  WORKFLOW_BOARD_COLUMNS,
  workflowBoardColumns,
  workflowRunNow,
  type WorkflowBoardColumn,
  type WorkflowRunNode,
} from "@t3tools/client-runtime/workflows";
import type { EnvironmentId, WorkflowRunsSnapshot } from "@t3tools/contracts";
import { msg, T, useGT, useMessages, type Msg } from "gt-react";
import { SearchIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "../../lib/utils";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { ScrollArea } from "../ui/scroll-area";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { RelativeLabel, WorkflowChip, WorkflowStateWord } from "./WorkflowRunFeed";
import { WorkflowsEmpty } from "./WorkflowRunsView";

// Never a workflow's name: the empty pick is every workflow.
const EVERY_WORKFLOW = "";
const EMPTY_SNAPSHOT: WorkflowRunsSnapshot = { runs: [], workflows: [], questions: [] };

const COLUMN_TITLES: Record<WorkflowBoardColumn, string | Msg> = {
  queued: msg({ context: "board column: runs waiting for a free place" })`Queued`,
  running: msg({ context: "board column: runs under way" })`Running`,
  "needs-you": msg({ context: "board column: runs that wait on the user" })`Needs you`,
  done: msg({ context: "board column: finished runs" })`Done`,
};

const COLUMN_EMPTY: Record<WorkflowBoardColumn, string> = {
  queued: msg("Nothing waits for a place."),
  running: msg("Nothing is running."),
  "needs-you": msg("Nothing waits on you."),
  done: msg("Nothing has finished yet."),
};

/** Every run of one environment as cards in four columns, from waiting to finished. */
export function WorkflowBoard({
  environmentId,
  onOpenRun,
  onNewRun,
}: {
  readonly environmentId: EnvironmentId;
  readonly onOpenRun: (runId: string) => void;
  readonly onNewRun: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const live = useEnvironmentQuery(serverEnvironment.workflowsLive({ environmentId, input: {} }));
  const [workflow, setWorkflow] = useState(EVERY_WORKFLOW);
  const [query, setQuery] = useState("");
  if (live.error) {
    return <WorkflowsEmpty title={gt`Could not load workflow runs`} description={live.error} />;
  }
  if (!live.data) {
    return (
      <p className="p-6 text-sm text-muted-foreground" role="status">
        <T>Loading workflow runs…</T>
      </p>
    );
  }
  const snapshot = live.data ?? EMPTY_SNAPSHOT;
  if (snapshot.runs.length === 0 && snapshot.workflows.length === 0) {
    return (
      <WorkflowsEmpty
        title={gt`No workflows yet`}
        description={gt`Write a workflow under Definitions, then start it here.`}
      />
    );
  }
  const groups = groupWorkflowRuns(
    snapshot.workflows,
    listedWorkflowRuns(snapshot.runs, false).runs,
    snapshot.questions,
  );
  // A picked workflow no longer listed shows everything, rather than an empty board.
  const picked = groups.workflows.some((section) => section.name === workflow) ? workflow : null;
  const filtering = picked !== null || query.trim() !== "";
  const columns = filterWorkflowBoard(workflowBoardColumns(groups), { workflow: picked, query });
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-3 pt-3">
        <InputGroup className="w-full max-w-64">
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            size="sm"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            placeholder={gt`Search runs`}
            aria-label={gt`Search runs`}
          />
        </InputGroup>
        {groups.workflows.length > 1 ? (
          <Select
            value={picked ?? EVERY_WORKFLOW}
            onValueChange={(value) => setWorkflow(value ?? EVERY_WORKFLOW)}
          >
            <SelectTrigger
              size="sm"
              className="w-auto max-w-64"
              aria-label={gt({ context: "picker that filters runs by workflow" })`Workflow`}
            >
              <SelectValue>
                {picked === null ? gt`All ${{ count: groups.workflows.length }} workflows` : picked}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value={EVERY_WORKFLOW}>
                <T>All workflows</T>
              </SelectItem>
              {groups.workflows.map((candidate) => (
                <SelectItem key={candidate.name} value={candidate.name}>
                  <span className="flex items-center gap-2">
                    <WorkflowChip name={candidate.name} />
                    {candidate.name}
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        ) : null}
      </div>
      <ScrollArea className="min-h-0 min-w-0 flex-1">
        <div
          aria-label={gt`Workflow board`}
          role="group"
          className="grid min-h-full grid-cols-[repeat(4,minmax(15rem,1fr))] gap-3 p-3"
        >
          {WORKFLOW_BOARD_COLUMNS.map((column) => (
            <section
              key={column}
              aria-label={m(COLUMN_TITLES[column])}
              className={cn(
                "flex min-w-0 flex-col rounded-xl border bg-muted/40",
                column === "needs-you" && columns[column].length > 0 && "border-warning/40",
              )}
            >
              <header className="flex items-center gap-2 px-3 pt-2.5 pb-1.5">
                <h2 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  {m(COLUMN_TITLES[column])}
                </h2>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {columns[column].length}
                </span>
                {column === "queued" ? (
                  <button
                    type="button"
                    onClick={onNewRun}
                    className="ms-auto cursor-pointer rounded-sm px-1 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
                  >
                    <T context="button: start a workflow run">+ New run</T>
                  </button>
                ) : null}
              </header>
              <ul className="flex flex-col gap-1.5 px-2 pb-2">
                {columns[column].length === 0 ? (
                  <li className="px-1 py-4 text-center text-xs text-muted-foreground">
                    {filtering ? gt`No runs match.` : m(COLUMN_EMPTY[column])}
                  </li>
                ) : (
                  columns[column].map((node) => (
                    <WorkflowBoardCard
                      key={node.run.runId}
                      node={node}
                      now={workflowRunNow(node, m)}
                      onOpen={() => onOpenRun(node.run.runId)}
                    />
                  ))
                )}
              </ul>
            </section>
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}

function WorkflowBoardCard({
  node,
  now,
  onOpen,
}: {
  readonly node: WorkflowRunNode;
  readonly now: string;
  readonly onOpen: () => void;
}) {
  const { run } = node;
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full cursor-pointer flex-col gap-1 rounded-lg border bg-background px-2.5 py-2 text-left shadow-xs/5 transition-colors hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset focus-visible:outline-none"
      >
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <WorkflowChip name={run.workflow} />
          <span className="min-w-0 flex-1 truncate">{run.workflow}</span>
          <WorkflowStateWord node={node} />
        </span>
        <span className="line-clamp-2 text-sm text-foreground">{run.title}</span>
        <span className="flex min-w-0 gap-1.5 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">{now}</span>
          <span className="shrink-0">
            <RelativeLabel value={run.updatedAt} />
          </span>
        </span>
      </button>
    </li>
  );
}
