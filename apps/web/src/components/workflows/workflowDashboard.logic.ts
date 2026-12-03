import type { WorkflowStats, WorkflowStatsByWorkflow } from "@t3tools/contracts";

export const DASHBOARD_RANGES = [7, 30, 90] as const;
export type DashboardRange = (typeof DASHBOARD_RANGES)[number];

/** The start of the last `days` days, as the server compares run start times. */
export function dashboardSince(nowMs: number, days: DashboardRange): string {
  return new Date(nowMs - days * 86_400_000).toISOString();
}

/** Completed of the runs that ended, 0 to 1; null when none ended. */
export function successRate(
  row: Pick<WorkflowStatsByWorkflow, "completed" | "stopped" | "cancelled">,
) {
  const ended = row.completed + row.stopped + row.cancelled;
  return ended === 0 ? null : row.completed / ended;
}

/** Merged of the runs that touched a pull request, 0 to 1; null when none did. */
export function mergeRate(row: Pick<WorkflowStatsByWorkflow, "pullRequests" | "merged">) {
  return row.pullRequests === 0 ? null : row.merged / row.pullRequests;
}

/** Every workflow's counts added up. Durations do not add, so they are left out. */
export function statsTotals(stats: WorkflowStats) {
  const total = {
    runs: 0,
    active: 0,
    completed: 0,
    stopped: 0,
    cancelled: 0,
    pullRequests: 0,
    merged: 0,
  };
  for (const row of stats.workflows) {
    total.runs += row.runs;
    total.active += row.active;
    total.completed += row.completed;
    total.stopped += row.stopped;
    total.cancelled += row.cancelled;
    total.pullRequests += row.pullRequests;
    total.merged += row.merged;
  }
  return total;
}

/**
 * A payload of nothing but the `scheduledAt` a schedule sends: Run now can send that itself
 * instead of asking for it in a form.
 */
export function isTickPayload(schema: unknown): boolean {
  if (typeof schema !== "object" || schema === null) return false;
  const properties = (schema as { readonly properties?: unknown }).properties;
  if (typeof properties !== "object" || properties === null) return false;
  const keys = Object.keys(properties);
  return keys.length === 1 && keys[0] === "scheduledAt";
}
