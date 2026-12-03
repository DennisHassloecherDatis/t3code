import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, WorkflowSummary } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { PlayIcon } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { useProjects } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Switch } from "../ui/switch";
import { Textarea } from "../ui/textarea";
import { WorkflowChip } from "./WorkflowRunFeed";
import {
  initialWorkflowStartValues,
  readWorkflowStartFields,
  workflowStartPayload,
  type WorkflowStartField,
  type WorkflowStartValues,
} from "./workflowStartForm.logic";

/** Start a run of any workflow the server has, with its payload filled in as a form. */
export function WorkflowStartDialog({
  environmentId,
  workflows,
  initialWorkflow = null,
  open,
  onOpenChange,
  onStarted,
}: {
  readonly environmentId: EnvironmentId;
  readonly workflows: ReadonlyArray<WorkflowSummary>;
  /** The workflow picked when it opens; the first one when null or not listed. */
  readonly initialWorkflow?: string | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onStarted: (runId: string) => void;
}) {
  const gt = useGT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T context="dialog title: start a workflow run">New run</T>
          </DialogTitle>
          <DialogDescription>
            {gt`Pick a workflow and what it should work on. The run shows on the board as it starts.`}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so each opening starts from a fresh form. */}
        {open ? (
          <WorkflowStartForm
            environmentId={environmentId}
            workflows={workflows}
            initialWorkflow={initialWorkflow}
            onCancel={() => onOpenChange(false)}
            onStarted={(runId) => {
              onOpenChange(false);
              onStarted(runId);
            }}
          />
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

function WorkflowStartForm({
  environmentId,
  workflows,
  initialWorkflow,
  onCancel,
  onStarted,
}: {
  readonly environmentId: EnvironmentId;
  readonly workflows: ReadonlyArray<WorkflowSummary>;
  readonly initialWorkflow: string | null;
  readonly onCancel: () => void;
  readonly onStarted: (runId: string) => void;
}) {
  const gt = useGT();
  const formId = useId();
  const [name, setName] = useState(
    workflows.find((workflow) => workflow.name === initialWorkflow)?.name ??
      workflows[0]?.name ??
      "",
  );
  const picked = workflows.find((workflow) => workflow.name === name) ?? null;
  const fields = picked === null ? null : readWorkflowStartFields(picked.payloadSchema);
  const [values, setValues] = useState<WorkflowStartValues>(() =>
    fields === null ? {} : initialWorkflowStartValues(fields),
  );
  const [json, setJson] = useState("{}");
  // A project field offers this environment's projects; scratch threads have no project to name.
  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && project.isScratch !== true,
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canStart = useAtomValue(serverEnvironment.startWorkflowRun.permissionAtom(environmentId));
  const start = useAtomCommand(serverEnvironment.startWorkflowRun, {
    label: "workflow start",
    reportFailure: false,
  });

  const pick = (next: string) => {
    setName(next);
    const nextFields = readWorkflowStartFields(
      workflows.find((workflow) => workflow.name === next)?.payloadSchema,
    );
    setValues(nextFields === null ? {} : initialWorkflowStartValues(nextFields));
    setJson("{}");
    setProblem(null);
  };

  const payload = (): { readonly payload: unknown } | null => {
    if (fields !== null) {
      const read = workflowStartPayload(fields, values);
      if (read.ok) return { payload: read.payload };
      setProblem(
        read.problem === "required"
          ? gt`${{ field: read.field }} is required.`
          : gt`${{ field: read.field }} must be a number.`,
      );
      return null;
    }
    try {
      return { payload: JSON.parse(json) as unknown };
    } catch {
      setProblem(gt`The input is not valid JSON.`);
      return null;
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || picked === null) return;
    const read = payload();
    if (read === null) return;
    setProblem(null);
    setBusy(true);
    const result = await start({
      environmentId,
      input: { workflow: picked.name, input: read.payload as never },
    });
    setBusy(false);
    if (result._tag === "Success") return onStarted(result.value.runId);
    if (!isAtomCommandInterrupted(result)) setProblem(String(squashAtomCommandFailure(result)));
  };

  if (workflows.length === 0) {
    return (
      <DialogPanel>
        <p className="text-sm text-muted-foreground">
          <T>This server has no workflows yet. Write one under Definitions first.</T>
        </p>
      </DialogPanel>
    );
  }

  return (
    <form id={formId} onSubmit={(event) => void submit(event)} className="contents">
      <DialogPanel>
        <div className="space-y-1.5">
          <p className="text-sm font-medium">
            <T context="label: which workflow to run">Workflow</T>
          </p>
          <Select value={name} onValueChange={(value) => value !== null && pick(value)}>
            <SelectTrigger aria-label={gt({ context: "picker of the workflow to run" })`Workflow`}>
              <SelectValue>
                {picked === null ? null : (
                  <span className="flex items-center gap-2">
                    <WorkflowChip name={picked.name} />
                    {picked.name}
                  </span>
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {workflows.map((workflow) => (
                <SelectItem key={workflow.name} value={workflow.name}>
                  <span className="flex items-center gap-2">
                    <WorkflowChip name={workflow.name} />
                    {workflow.name}
                  </span>
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          {picked?.description === undefined ? null : (
            <p className="text-xs text-muted-foreground">{picked.description}</p>
          )}
        </div>
        {fields === null ? (
          <div className="space-y-1.5">
            <p className="text-sm font-medium">
              <T context="label: the JSON a workflow run starts with">Input (JSON)</T>
            </p>
            <Textarea
              value={json}
              onChange={(event) => setJson(event.target.value)}
              aria-label={gt`Input as JSON`}
            />
          </div>
        ) : (
          fields.map((field) => (
            <WorkflowStartFieldInput
              key={`${name}:${field.name}`}
              field={field}
              projects={projects}
              value={values[field.name]}
              onChange={(value) => setValues((current) => ({ ...current, [field.name]: value }))}
            />
          ))
        )}
        {problem === null ? null : (
          <p role="alert" className="text-sm text-destructive-foreground">
            {problem}
          </p>
        )}
      </DialogPanel>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" form={formId} disabled={busy || !canStart || picked === null}>
          <PlayIcon />
          <T context="button: start a workflow run">Start run</T>
        </Button>
      </DialogFooter>
    </form>
  );
}

interface ProjectOption {
  readonly id: string;
  readonly title: string;
  readonly workspaceRoot: string;
}

function WorkflowStartFieldInput({
  field,
  projects,
  value,
  onChange,
}: {
  readonly field: WorkflowStartField;
  readonly projects: ReadonlyArray<ProjectOption>;
  readonly value: string | boolean | undefined;
  readonly onChange: (value: string | boolean) => void;
}) {
  const gt = useGT();
  const id = useId();
  const label = (
    <span className="text-sm font-medium">
      {field.name}
      {field.required ? null : (
        <span className="ms-1.5 font-normal text-muted-foreground">
          {gt({ context: "a form field that may be left empty" })`optional`}
        </span>
      )}
    </span>
  );
  const help =
    field.description === null ? null : (
      <p className="text-xs text-muted-foreground">{field.description}</p>
    );
  if (field.kind === "boolean") {
    return (
      <div className="space-y-1">
        <label htmlFor={id} className="flex items-center justify-between gap-3">
          {label}
          <Switch
            id={id}
            size="sm"
            checked={value === true}
            onCheckedChange={(checked) => onChange(Boolean(checked))}
          />
        </label>
        {help}
      </div>
    );
  }
  const text = typeof value === "string" ? value : "";
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block">
        {label}
      </label>
      {field.kind === "project" ? (
        <Select value={text} onValueChange={(next) => onChange(next ?? "")}>
          <SelectTrigger id={id} aria-label={field.name}>
            <SelectValue>
              {projects.find((project) => project.id === text)?.title ??
                (projects.length === 0 ? gt`No projects yet` : gt`Pick a project`)}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {projects.map((project) => (
              <SelectItem key={project.id} value={project.id}>
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{project.title}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {project.workspaceRoot}
                  </span>
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : field.kind === "choice" ? (
        <Select value={text} onValueChange={(next) => onChange(next ?? "")}>
          <SelectTrigger id={id} aria-label={field.name}>
            <SelectValue>{text === "" ? gt`None` : text}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {field.required ? null : (
              <SelectItem value="">
                <T>None</T>
              </SelectItem>
            )}
            {field.choices.map((choice) => (
              <SelectItem key={choice} value={choice}>
                {choice}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      ) : field.kind === "lines" ? (
        <Textarea
          id={id}
          value={text}
          placeholder={gt`One per line`}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <Input
          id={id}
          value={text}
          inputMode={field.kind === "text" ? undefined : "decimal"}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {help}
    </div>
  );
}
