import { describe, expect, it } from "vite-plus/test";

import { reuseCheckedOutBranch } from "./WorkflowAgentThreads.ts";

describe("reuseCheckedOutBranch", () => {
  const checkedOut = [
    { path: "/repo", branch: "main" },
    { path: "/worktrees/a", branch: "factory/run1-review" },
    { path: "/worktrees/detached", branch: null },
  ];

  it("takes the worktree an earlier attempt left on the branch", () => {
    expect(
      reuseCheckedOutBranch(
        { type: "worktree", baseRef: "factory/run1-implement", branch: "factory/run1-review" },
        checkedOut,
      ),
    ).toEqual({
      type: "existing_worktree",
      worktreePath: "/worktrees/a",
      branch: "factory/run1-review",
    });
  });

  it("makes a new worktree for a branch nobody has checked out, or when none is named", () => {
    const fresh = { type: "worktree", baseRef: "main", branch: "factory/run2-review" } as const;
    expect(reuseCheckedOutBranch(fresh, checkedOut)).toBe(fresh);
    const unnamed = { type: "worktree", baseRef: "main" } as const;
    expect(reuseCheckedOutBranch(unnamed, checkedOut)).toBe(unnamed);
  });
});
