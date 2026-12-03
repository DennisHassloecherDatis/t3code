import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { WorkflowFactoryCard } from "./WorkflowFactoryCard";

const state = vi.hoisted(() => ({
  calls: [] as Array<unknown>,
  answer: { changed: true, problems: [] } as {
    changed: boolean;
    problems: ReadonlyArray<{ message: string }>;
  },
}));

vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => (value: { readonly input: unknown }) => {
    state.calls.push(value.input);
    return Promise.resolve({ _tag: "Success", value: state.answer });
  }) as never,
}));

const environmentId = EnvironmentId.make("laptop");

describe("WorkflowFactoryCard", () => {
  it("adds the starter factory once asked, and says what kept it from loading", async () => {
    state.calls = [];
    state.answer = {
      changed: true,
      problems: [{ message: "pipelines/ship.yaml: name is missing." }],
    };
    const onAdded = vi.fn();
    await using screen = await render(
      <WorkflowFactoryCard
        environmentId={environmentId}
        directory="/home/me/.t3/workflows"
        present={false}
        canChange
        onAdded={onAdded}
      />,
    );

    await expect.element(screen.getByText("/home/me/.t3/workflows/factory")).toBeVisible();
    await screen.getByRole("button", { name: "Add starter factory" }).click();

    await vi.waitFor(() => expect(state.calls).toEqual([{}]));
    expect(onAdded).toHaveBeenCalledOnce();
    await expect
      .element(screen.getByRole("alert"))
      .toHaveTextContent("pipelines/ship.yaml: name is missing.");
  });

  it("points at the folder once there is a factory, and offers no starter", async () => {
    await using screen = await render(
      <WorkflowFactoryCard
        environmentId={environmentId}
        directory="/srv/workflows"
        present
        canChange
        onAdded={vi.fn()}
      />,
    );

    await expect.element(screen.getByText(/run as workflows/)).toBeVisible();
    await expect
      .element(screen.getByRole("button", { name: "Add starter factory" }))
      .not.toBeInTheDocument();
  });
});
