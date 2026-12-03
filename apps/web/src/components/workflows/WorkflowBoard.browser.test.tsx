import { createMemoryHistory } from "@tanstack/react-router";
import { ProjectId, WS_METHODS } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { AppRoot } from "~/AppRoot";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import { answerRpc, installFakeEnvironment, type FakeDriver } from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";

// The socket is the only fake layer.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);

it("shows runs as a board and starts a new run from a form built from its payload", async () => {
  await page.viewport(1400, 900);
  using _environment = installFakeEnvironment([], {
    settings: { workflowsEnabled: true },
    extraProjects: [{ id: ProjectId.make("project-app"), title: "App" }],
  });
  const run = {
    runId: "run-1",
    workflow: "ship",
    version: 1,
    title: "Ship the login page",
    status: "running",
    detail: null,
    result: null,
    pauses: 0,
    retired: false,
    resumesAt: null,
    parentRunId: null,
    parentStep: null,
    startedAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:01:00.000Z",
    endedAt: null,
  };
  using _runs = answerRpc(WS_METHODS.workflowsSubscribe, () =>
    Stream.make({
      workflows: [
        {
          name: "ship",
          version: 1,
          description: "Implement, review and open a pull request.",
          payloadSchema: {
            type: "object",
            properties: {
              repo: { type: "string" },
              project: { type: "string", format: "t3-project" },
              dryRun: { anyOf: [{ type: "boolean" }, { type: "null" }] },
            },
            required: ["repo", "project"],
          },
          triggers: [],
        },
      ],
      runs: [
        run,
        {
          ...run,
          runId: "run-2",
          workflow: "report",
          title: "Weekly report",
          status: "completed",
          endedAt: "2026-11-01T00:02:00.000Z",
        },
      ],
      questions: [],
    }),
  );
  const started: Array<unknown> = [];
  using _start = answerRpc(WS_METHODS.workflowsStart, (input: unknown) => {
    started.push(input);
    return Effect.succeed({ runId: "run-1" });
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/workflows?view=board"] }));
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });

  await expect.element(page.getByText("Ship the login page")).toBeVisible();
  const running = screen.getByRole("region", { name: "Running" });
  await expect.element(running.getByText("Ship the login page")).toBeVisible();
  const done = screen.getByRole("region", { name: "Done" });
  await expect.element(done.getByText("Weekly report")).toBeVisible();

  // Searching narrows every column; what no longer matches says so.
  await userEvent.fill(screen.getByRole("searchbox", { name: "Search runs" }), "LOGIN");
  await expect.element(done.getByText("No runs match.")).toBeVisible();
  await expect.element(running.getByText("Ship the login page")).toBeVisible();
  await userEvent.clear(screen.getByRole("searchbox", { name: "Search runs" }));
  await expect.element(done.getByText("Weekly report")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "New run", exact: true }));
  await expect.element(page.getByText("Implement, review and open a pull request.")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "Start run" }));
  await expect.element(page.getByRole("alert").getByText("repo is required.")).toBeVisible();
  expect(started).toEqual([]);

  await userEvent.fill(page.getByLabelText("repo"), "acme/app");
  // The project is picked from the environment's projects, not typed.
  await userEvent.click(page.getByRole("combobox", { name: "project" }));
  await userEvent.click(page.getByRole("option", { name: /App/ }));
  await userEvent.click(page.getByRole("button", { name: "Start run" }));
  await vi.waitFor(() =>
    expect(started).toEqual([
      { workflow: "ship", input: { repo: "acme/app", project: "project-app" } },
    ]),
  );
  // The started run opens in place of the board.
  await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ run: "run-1" }));
});
