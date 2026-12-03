import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, WorkflowDefinitionProblem } from "@t3tools/contracts";
import { T, useGT, Var } from "gt-react";
import { FactoryIcon } from "lucide-react";
import { useState } from "react";

import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";

/** The factory file the server loads pipelines and agents from. */
export const FACTORY_ENTRY = "factory.ts";

/**
 * Pipelines in YAML and agents in Markdown, under the folder's `factory`: what they are, and a
 * starter set to begin from when there is none yet.
 */
export function WorkflowFactoryCard({
  environmentId,
  directory,
  present,
  canChange,
  onAdded,
}: {
  readonly environmentId: EnvironmentId;
  readonly directory: string;
  /** The folder loads a factory already. */
  readonly present: boolean;
  readonly canChange: boolean;
  readonly onAdded: () => void;
}) {
  const gt = useGT();
  const add = useAtomCommand(serverEnvironment.addFactoryStarter, {
    label: "workflow factory starter",
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<ReadonlyArray<WorkflowDefinitionProblem>>([]);
  const folder = `${directory}/factory`;

  const addStarter = async () => {
    if (busy) return;
    setBusy(true);
    const result = await add({ environmentId, input: {} });
    setBusy(false);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        setProblems([{ message: String(squashAtomCommandFailure(result)) }]);
      }
      return;
    }
    setProblems(result.value.problems);
    onAdded();
  };

  return (
    <section
      aria-label={gt`Factory`}
      className="flex flex-col gap-3 rounded-lg border bg-muted/40 p-4 sm:flex-row sm:items-start"
    >
      <FactoryIcon aria-hidden className="size-4 shrink-0 text-muted-foreground sm:mt-0.5" />
      <div className="min-w-0 flex-1 space-y-1">
        <h2 className="text-sm font-medium">
          <T context="pipelines and agents written as files">Factory</T>
        </h2>
        <p className="text-xs text-muted-foreground">
          {present ? (
            <T>
              Pipelines in{" "}
              <code className="font-mono text-foreground">
                <Var>{folder}</Var>/pipelines
              </code>{" "}
              and agents in{" "}
              <code className="font-mono text-foreground">
                <Var>{folder}</Var>/agents
              </code>{" "}
              run as workflows. Edit them in any editor; a change is picked up without a restart.
            </T>
          ) : (
            <T>
              Write pipelines in YAML and agents in Markdown instead of code. The starter adds two
              agents and two pipelines to{" "}
              <code className="font-mono text-foreground">
                <Var>{folder}</Var>
              </code>{" "}
              to run and change.
            </T>
          )}
        </p>
        {problems.length === 0 ? null : (
          <ul role="alert" className="space-y-1 pt-1 text-xs text-destructive-foreground">
            {problems.map((problem) => (
              <li key={`${problem.file ?? ""}:${problem.message}`}>{problem.message}</li>
            ))}
          </ul>
        )}
      </div>
      {present || !canChange ? null : (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void addStarter()}>
          <T>Add starter factory</T>
        </Button>
      )}
    </section>
  );
}
