import { describe, expect, it } from "vite-plus/test";

import {
  dashboardSince,
  isTickPayload,
  mergeRate,
  statsTotals,
  successRate,
} from "./workflowDashboard.logic";

const row = {
  workflow: "ship",
  runs: 5,
  active: 1,
  completed: 3,
  stopped: 1,
  cancelled: 0,
  durationMedianMs: 1000,
  durationP90Ms: 2000,
  pullRequests: 2,
  merged: 1,
};

describe("workflow dashboard", () => {
  it("counts the rate among runs that ended, and says nothing before any did", () => {
    expect(successRate(row)).toBe(0.75);
    expect(successRate({ completed: 0, stopped: 0, cancelled: 0 })).toBeNull();
    expect(mergeRate(row)).toBe(0.5);
    expect(mergeRate({ pullRequests: 0, merged: 0 })).toBeNull();
  });

  it("adds every workflow's counts", () => {
    const stats = {
      since: "2026-01-01T00:00:00.000Z",
      workflows: [row, { ...row, workflow: "report", runs: 2, completed: 2, stopped: 0 }],
      questions: { open: 0, oldestOpenAt: null, answered: 0, waitMedianMs: null },
    };
    expect(statsTotals(stats)).toEqual({
      runs: 7,
      active: 2,
      completed: 5,
      stopped: 1,
      cancelled: 0,
      pullRequests: 4,
      merged: 2,
    });
  });

  it("counts days back from a moment", () => {
    expect(dashboardSince(Date.parse("2026-01-08T12:00:00.000Z"), 7)).toBe(
      "2026-01-01T12:00:00.000Z",
    );
  });

  it("knows a schedule's payload, which Run now fills in itself", () => {
    const tick = {
      type: "object",
      properties: { scheduledAt: { type: "string" } },
      required: ["scheduledAt"],
    };
    expect(isTickPayload(tick)).toBe(true);
    expect(
      isTickPayload({ ...tick, properties: { ...tick.properties, repo: { type: "string" } } }),
    ).toBe(false);
    expect(isTickPayload(undefined)).toBe(false);
  });
});
