import { createMemoryHistory } from "@tanstack/react-router";
import { WS_METHODS } from "@t3tools/contracts";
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

const tick = {
  type: "object",
  properties: { scheduledAt: { type: "string" } },
  required: ["scheduledAt"],
};

function setup() {
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  return answerRpc(WS_METHODS.workflowsSubscribe, () =>
    Stream.make({
      workflows: [
        { name: "nightly", version: 1, payloadSchema: tick, triggers: ["daily at 02:00"] },
        {
          name: "inbound",
          version: 1,
          payloadSchema: { type: "object", properties: { body: { type: "string" } } },
          triggers: ["webhook push"],
        },
      ],
      runs: [],
      questions: [],
    }),
  );
}

it("lists automations, pauses one and runs a schedule now", async () => {
  await page.viewport(1200, 900);
  using _environment = installFakeEnvironment([], { settings: { workflowsEnabled: true } });
  using _runs = setup();
  let pausedAt: string | null = null;
  using _automations = answerRpc(WS_METHODS.workflowsAutomations, () =>
    Effect.succeed({
      automations: [
        {
          workflow: "nightly",
          pausedAt,
          triggers: [
            {
              kind: "schedule",
              text: "daily at 02:00",
              nextAt: "2099-01-01T02:00:00.000Z",
            },
          ],
        },
        {
          workflow: "inbound",
          pausedAt: null,
          triggers: [
            {
              kind: "webhook",
              text: "webhook push",
              nextAt: null,
              hook: { path: "/api/hooks/wf-inbound.push/secret", url: null },
            },
          ],
        },
      ],
    }),
  );
  const pauses: Array<unknown> = [];
  using _pause = answerRpc(WS_METHODS.workflowsSetPaused, (input: { paused: boolean }) => {
    pauses.push(input);
    pausedAt = input.paused ? "2026-11-01T00:00:00.000Z" : null;
    return Effect.void;
  });
  const started: Array<{ workflow: string; input: unknown }> = [];
  using _start = answerRpc(
    WS_METHODS.workflowsStart,
    (input: { workflow: string; input: unknown }) => {
      started.push(input);
      return Effect.succeed({ runId: "run-9" });
    },
  );
  const router = getRouter(
    createMemoryHistory({ initialEntries: ["/workflows?view=automations"] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });

  const list = screen.getByRole("list", { name: "Automations" });
  await expect.element(list.getByText("daily at 02:00")).toBeVisible();
  await expect.element(list.getByText(/wf-inbound\.push\/secret/)).toBeVisible();

  const nightly = list.getByRole("listitem").filter({ hasText: "nightly" }).first();
  await userEvent.click(nightly.getByRole("button", { name: "Pause" }));
  await vi.waitFor(() => expect(pauses).toEqual([{ workflow: "nightly", paused: true }]));
  await expect.element(nightly.getByRole("button", { name: "Resume" })).toBeVisible();

  // A schedule's payload is only its time, so Run now starts it without a form.
  await userEvent.click(nightly.getByRole("button", { name: "Run now" }));
  await vi.waitFor(() => expect(started.map((start) => start.workflow)).toEqual(["nightly"]));
  expect(started[0]?.input).toMatchObject({ scheduledAt: expect.any(String) });
  await vi.waitFor(() => expect(router.state.location.search).toMatchObject({ run: "run-9" }));
});

it("opens the start form for a workflow whose payload needs filling in", async () => {
  await page.viewport(1200, 900);
  using _environment = installFakeEnvironment([], { settings: { workflowsEnabled: true } });
  using _runs = setup();
  using _automations = answerRpc(WS_METHODS.workflowsAutomations, () =>
    Effect.succeed({
      automations: [
        {
          workflow: "inbound",
          pausedAt: null,
          triggers: [{ kind: "webhook", text: "webhook push", nextAt: null }],
        },
      ],
    }),
  );
  const router = getRouter(
    createMemoryHistory({ initialEntries: ["/workflows?view=automations"] }),
  );
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });

  const inbound = screen
    .getByRole("list", { name: "Automations" })
    .getByRole("listitem")
    .filter({ hasText: "inbound" })
    .first();
  await userEvent.click(inbound.getByRole("button", { name: "Run now" }));
  await expect.element(page.getByRole("dialog")).toBeVisible();
  // The form is the picked workflow's: inbound asks for a body, nightly for none.
  await expect.element(page.getByRole("textbox", { name: /body/ })).toBeVisible();
});

it("shows how the runs went on the dashboard", async () => {
  await page.viewport(1200, 900);
  using _environment = installFakeEnvironment([], { settings: { workflowsEnabled: true } });
  using _runs = setup();
  const asked: Array<{ since: string }> = [];
  using _stats = answerRpc(WS_METHODS.workflowsStats, (input: { since: string }) => {
    asked.push(input);
    return Effect.succeed({
      since: input.since,
      workflows: [
        {
          workflow: "ship",
          runs: 4,
          active: 0,
          completed: 3,
          stopped: 1,
          cancelled: 0,
          durationMedianMs: 90_000,
          durationP90Ms: 300_000,
          pullRequests: 4,
          merged: 3,
        },
      ],
      questions: {
        open: 2,
        oldestOpenAt: "2026-11-01T00:00:00.000Z",
        answered: 1,
        waitMedianMs: 60_000,
      },
    });
  });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/workflows?view=dashboard"] }));
  await router.load();
  await using screen = await render(<AppRoot router={router} />, { router: false });

  const table = screen.getByRole("table");
  await expect.element(table.getByText("ship")).toBeVisible();
  await expect.element(table.getByText("1m 30s")).toBeVisible();
  await expect.element(table.getByText("3/4")).toBeVisible();
  await expect.element(screen.getByText("75%").first()).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "7d" }));
  await vi.waitFor(() => expect(asked.length).toBeGreaterThan(1));
  // Both ranges count back from the moment the page opened.
  const first = Date.parse(asked[0]!.since);
  expect((Date.parse(asked.at(-1)!.since) - first) / 86_400_000).toBe(23);
});
