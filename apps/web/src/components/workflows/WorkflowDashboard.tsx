import type { EnvironmentId } from "@t3tools/contracts";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { T, useGT, useMessages } from "gt-react";
import { useState, type ReactNode } from "react";

import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { ScrollArea } from "../ui/scroll-area";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { RelativeLabel, WorkflowChip } from "./WorkflowRunFeed";
import { WorkflowsEmpty } from "./WorkflowRunsView";
import {
  DASHBOARD_RANGES,
  dashboardSince,
  mergeRate,
  statsTotals,
  successRate,
  type DashboardRange,
} from "./workflowDashboard.logic";

const percent = (rate: number | null) => (rate === null ? "–" : `${Math.round(rate * 100)}%`);

/** How the workflows' runs went over the last days: overall, then per workflow. */
export function WorkflowDashboard({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const [range, setRange] = useState<DashboardRange>(30);
  // Counted from when the page opened, so the query keeps one key and refreshes in place.
  const [openedAt] = useState(() => Date.now());
  const query = useEnvironmentQuery(
    serverEnvironment.workflowStats({
      environmentId,
      input: { since: dashboardSince(openedAt, range) },
    }),
  );
  const duration = (ms: number | null) => (ms === null ? "–" : formatDuration(ms, m));
  if (query.error) {
    return <WorkflowsEmpty title={gt`Could not load the dashboard`} description={query.error} />;
  }
  const stats = query.data;
  const totals = stats === null ? null : statsTotals(stats);
  return (
    <ScrollArea className="min-h-0 min-w-0 flex-1">
      <div className="mx-auto flex max-w-4xl flex-col gap-4 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="flex-1 text-sm font-medium">
            {gt`Runs started in the last ${{ days: range }} days`}
          </h2>
          <ToggleGroup
            aria-label={gt`Time range`}
            size="sm"
            value={[String(range)]}
            onValueChange={(next) => {
              const days = DASHBOARD_RANGES.find((candidate) => String(candidate) === next[0]);
              if (days !== undefined) setRange(days);
            }}
          >
            {DASHBOARD_RANGES.map((days) => (
              <Toggle key={days} value={String(days)}>
                {gt({ context: "a number of days, short" })`${{ days }}d`}
              </Toggle>
            ))}
          </ToggleGroup>
        </div>
        {stats === null || totals === null ? (
          <p className="text-sm text-muted-foreground" role="status">
            <T>Loading the dashboard…</T>
          </p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Tile label={gt`Runs`} value={String(totals.runs)}>
                {gt`${{ count: totals.active }} still going`}
              </Tile>
              <Tile label={gt`Success rate`} value={percent(successRate(totals))}>
                {gt`${{ count: totals.stopped }} stopped, ${{ cancelled: totals.cancelled }} cancelled`}
              </Tile>
              <Tile label={gt`Merged`} value={percent(mergeRate(totals))}>
                {totals.pullRequests === 0
                  ? gt`No pull requests yet`
                  : gt`${{ merged: totals.merged }} of ${{ count: totals.pullRequests }} with a pull request`}
              </Tile>
              <Tile label={gt`Waiting on you`} value={String(stats.questions.open)}>
                {stats.questions.oldestOpenAt === null ? (
                  gt`No open questions`
                ) : (
                  <T>
                    oldest <RelativeLabel value={stats.questions.oldestOpenAt} />
                  </T>
                )}
              </Tile>
            </dl>
            <p className="text-xs text-muted-foreground">
              {stats.questions.answered === 0
                ? gt`No questions were answered in this time.`
                : gt`${{ count: stats.questions.answered }} questions answered; half within ${{
                    wait: duration(stats.questions.waitMedianMs),
                  }}.`}
            </p>
            {stats.workflows.length === 0 ? (
              <WorkflowsEmpty
                title={gt`No runs in this time`}
                description={gt`Start a run, or pick a longer time range.`}
              />
            ) : (
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full min-w-xl text-sm">
                  <thead className="bg-muted/40 text-xs text-muted-foreground">
                    <tr className="text-left">
                      <th className="px-3 py-2 font-medium">
                        <T>Workflow</T>
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        <T>Runs</T>
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        <T>Success</T>
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        <T context="median time a run took">Median</T>
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        <T context="90th percentile of the time a run took">p90</T>
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        <T>Merged</T>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.workflows.map((row) => (
                      <tr key={row.workflow} className="border-t">
                        <td className="max-w-64 px-3 py-2">
                          <span className="flex min-w-0 items-center gap-2">
                            <WorkflowChip name={row.workflow} />
                            <span className="truncate">{row.workflow}</span>
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {row.runs}
                          {row.active > 0 ? (
                            <span className="text-muted-foreground">
                              {gt` (${{ count: row.active }} going)`}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {percent(successRate(row))}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {duration(row.durationMedianMs)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {duration(row.durationP90Ms)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {row.pullRequests === 0 ? "–" : `${row.merged}/${row.pullRequests}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </ScrollArea>
  );
}

function Tile({
  label,
  value,
  children,
}: {
  readonly label: string;
  readonly value: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-xl border bg-card px-3 py-2.5 shadow-xs/5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
      <dd className="truncate text-xs text-muted-foreground">{children}</dd>
    </div>
  );
}
