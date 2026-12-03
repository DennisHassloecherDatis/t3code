import { useAtomValue } from "@effect/atom-react";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { webhookAddress } from "@t3tools/client-runtime/webhook-address";
import type {
  EnvironmentId,
  WorkflowAutomation,
  WorkflowAutomationTrigger,
  WorkflowSummary,
} from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { CopyIcon, PauseIcon, PlayIcon } from "lucide-react";
import { useState } from "react";

import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { useClientSettings } from "../../hooks/useSettings";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { useEnvironmentHttpBaseUrl } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { RelativeLabel, WorkflowChip } from "./WorkflowRunFeed";
import { WorkflowsEmpty } from "./WorkflowRunsView";
import { isTickPayload } from "./workflowDashboard.logic";

/** Every workflow that starts by itself, what starts it, and a switch to pause that. */
export function WorkflowAutomations({
  environmentId,
  workflows,
  onRunNow,
  onStarted,
}: {
  readonly environmentId: EnvironmentId;
  readonly workflows: ReadonlyArray<WorkflowSummary>;
  /** Open the start form for a workflow whose payload needs filling in. */
  readonly onRunNow: (workflow: string) => void;
  readonly onStarted: (runId: string) => void;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    serverEnvironment.workflowAutomations({ environmentId, input: {} }),
  );
  if (query.error) {
    return <WorkflowsEmpty title={gt`Could not load automations`} description={query.error} />;
  }
  if (!query.data) {
    return (
      <p className="p-6 text-sm text-muted-foreground" role="status">
        <T>Loading automations…</T>
      </p>
    );
  }
  if (query.data.automations.length === 0) {
    return (
      <WorkflowsEmpty
        title={gt`No automations yet`}
        description={gt`A workflow with a schedule, a webhook, or a watch on new issues or pull requests shows here.`}
      />
    );
  }
  return (
    <ScrollArea className="min-h-0 min-w-0 flex-1">
      <ul aria-label={gt`Automations`} className="mx-auto flex max-w-3xl flex-col gap-3 p-3 sm:p-4">
        {query.data.automations.map((automation) => (
          <AutomationCard
            key={automation.workflow}
            environmentId={environmentId}
            automation={automation}
            summary={workflows.find((workflow) => workflow.name === automation.workflow)}
            onChanged={query.refresh}
            onRunNow={onRunNow}
            onStarted={onStarted}
          />
        ))}
      </ul>
    </ScrollArea>
  );
}

function AutomationCard({
  environmentId,
  automation,
  summary,
  onChanged,
  onRunNow,
  onStarted,
}: {
  readonly environmentId: EnvironmentId;
  readonly automation: WorkflowAutomation;
  readonly summary: WorkflowSummary | undefined;
  readonly onChanged: () => void;
  readonly onRunNow: (workflow: string) => void;
  readonly onStarted: (runId: string) => void;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const canPause = useAtomValue(serverEnvironment.setWorkflowPaused.permissionAtom(environmentId));
  const canStart = useAtomValue(serverEnvironment.startWorkflowRun.permissionAtom(environmentId));
  const setPaused = useAtomCommand(serverEnvironment.setWorkflowPaused, {
    label: "workflow set paused",
    reportFailure: false,
  });
  const start = useAtomCommand(serverEnvironment.startWorkflowRun, {
    label: "workflow run now",
    reportFailure: false,
  });
  const paused = automation.pausedAt !== null;
  const failed = (title: string, result: AtomCommandResult<unknown, unknown>) => {
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: String(squashAtomCommandFailure(result)),
      }),
    );
  };
  const togglePaused = async () => {
    setBusy(true);
    const result = await setPaused({
      environmentId,
      input: { workflow: automation.workflow, paused: !paused },
    });
    setBusy(false);
    if (result._tag === "Failure") {
      failed(paused ? gt`Could not resume automation` : gt`Could not pause automation`, result);
      return;
    }
    onChanged();
  };
  // A schedule's own payload is only the time it fired; anything else is asked for in the form.
  const runNow = async () => {
    if (!isTickPayload(summary?.payloadSchema)) return onRunNow(automation.workflow);
    setBusy(true);
    const result = await start({
      environmentId,
      input: { workflow: automation.workflow, input: { scheduledAt: new Date().toISOString() } },
    });
    setBusy(false);
    if (result._tag === "Failure") return failed(gt`Could not start the run`, result);
    onStarted(result.value.runId);
  };
  return (
    <li className="flex flex-col gap-2 rounded-xl border bg-card px-3 py-2.5 shadow-xs/5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <WorkflowChip name={automation.workflow} />
        <h2 className="min-w-0 flex-1 truncate text-sm font-medium">{automation.workflow}</h2>
        {paused ? (
          <Badge variant="warning">
            <T context="state of an automation whose triggers do not fire">Paused</T>
          </Badge>
        ) : null}
        <Button
          size="compact"
          variant="outline"
          disabled={busy || !canStart}
          onClick={() => void runNow()}
        >
          <PlayIcon />
          <T context="button: start a run of this workflow right away">Run now</T>
        </Button>
        <Button
          size="compact"
          variant="outline"
          disabled={busy || !canPause}
          onClick={() => void togglePaused()}
        >
          {paused ? <PlayIcon /> : <PauseIcon />}
          {paused ? (
            <T context="button: let a paused automation fire again">Resume</T>
          ) : (
            <T context="button: stop an automation from firing">Pause</T>
          )}
        </Button>
      </div>
      {summary?.description === undefined ? null : (
        <p className="text-xs text-muted-foreground">{summary.description}</p>
      )}
      <ul className="flex flex-col gap-1.5">
        {automation.triggers.map((trigger) => (
          <TriggerRow
            key={`${trigger.kind}:${trigger.text}`}
            environmentId={environmentId}
            trigger={trigger}
            paused={paused}
          />
        ))}
      </ul>
      {paused ? (
        <p className="text-xs text-muted-foreground">
          <T>
            Paused <RelativeLabel value={automation.pausedAt ?? ""} />. Nothing starts by itself;
            what falls due meanwhile is skipped. Run now still works.
          </T>
        </p>
      ) : null}
    </li>
  );
}

const KIND_LABELS = {
  schedule: msg({ context: "kind of automation trigger" })`Schedule`,
  webhook: msg({ context: "kind of automation trigger" })`Webhook`,
  issues: msg({ context: "kind of automation trigger" })`Issues`,
  pullRequests: msg({ context: "kind of automation trigger" })`Pull requests`,
} as const;

function TriggerRow({
  environmentId,
  trigger,
  paused,
}: {
  readonly environmentId: EnvironmentId;
  readonly trigger: WorkflowAutomationTrigger;
  readonly paused: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return (
    <li className="flex min-w-0 flex-col gap-1 rounded-lg bg-muted/40 px-2.5 py-1.5 text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="font-medium text-muted-foreground uppercase tracking-wide">
          {m(KIND_LABELS[trigger.kind])}
        </span>
        <span className="min-w-0 flex-1 truncate text-foreground">{trigger.text}</span>
        {trigger.nextAt !== null && !paused ? (
          <span className="shrink-0 text-muted-foreground">
            {gt({ context: "when a schedule fires next, e.g. next 14:00" })`next ${{
              time: formatUpcomingTimestamp(
                trigger.nextAt,
                timestampFormat,
                undefined,
                undefined,
                m,
              ),
            }}`}
          </span>
        ) : null}
      </div>
      {trigger.hook === undefined ? null : (
        <HookAddress environmentId={environmentId} hook={trigger.hook} />
      )}
    </li>
  );
}

function HookAddress({
  environmentId,
  hook,
}: {
  readonly environmentId: EnvironmentId;
  readonly hook: NonNullable<WorkflowAutomationTrigger["hook"]>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const httpBaseUrl = useEnvironmentHttpBaseUrl(environmentId);
  const { copyToClipboard, isCopied } = useCopyToClipboard({
    target: {
      target: "webhook URL",
      unavailableMessage: msg("Clipboard API is unavailable while copying webhook URL."),
      failureMessage: msg("Failed to copy webhook URL to the clipboard."),
    },
  });
  const { address, copyable, note } = webhookAddress(
    { path: hook.path, url: hook.url, hasSecret: false },
    httpBaseUrl,
    messages,
  );
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <div className="flex min-w-0 items-center gap-2">
        <code className="min-w-0 flex-1 truncate font-mono text-muted-foreground">{address}</code>
        <Button
          size="compact"
          variant="ghost"
          disabled={!copyable}
          aria-label={gt`Copy webhook URL`}
          onClick={() => copyToClipboard(address, undefined)}
        >
          <CopyIcon />
          {isCopied ? gt`Copied` : gt`Copy`}
        </Button>
      </div>
      {note === null ? null : <p className="text-muted-foreground">{note}</p>}
    </div>
  );
}
