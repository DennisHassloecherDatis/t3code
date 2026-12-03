// A factory folder: `agents/<name>.md` and `pipelines/<name>.yaml`, read into workflows. It is
// read while a workflow file loads, so it is read the way that file is: at once, from disk.
// @effect-diagnostics-next-line nodeBuiltinImport:off -- read inside a workflow file's synchronous top level, where no Effect runs.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- as above: paths are resolved while the file loads.
import * as NodePath from "node:path";

import type { WorkflowDefinition } from "../workflows/workflow.ts";
import { compilePipeline, type FactoryOptions } from "./factoryCompile.ts";
import { specError, readAgent, readPipeline, type AgentSpec } from "./factorySpec.ts";

const AGENT_FILE = /^([^.][^/]*)\.md$/;
const PIPELINE_FILE = /^[^.][^/]*\.ya?ml$/;

export interface LoadedFactory {
  readonly definitions: ReadonlyArray<WorkflowDefinition>;
  /** Every file and folder read, so a change to any of them loads the factory again. */
  readonly read: ReadonlyArray<string>;
}

const listing = (folder: string): ReadonlyArray<string> => {
  try {
    return NodeFS.readdirSync(folder).toSorted();
  } catch {
    return [];
  }
};

/**
 * The workflows of the factory in `folder`, relative to `from`. A file that does not fit fails the
 * whole load, naming it.
 */
export function loadFactory(
  from: string,
  folder: string,
  options: FactoryOptions = {},
): LoadedFactory {
  folder = NodePath.resolve(from, folder);
  const agentsFolder = NodePath.join(folder, "agents");
  const pipelinesFolder = NodePath.join(folder, "pipelines");
  const read: string[] = [folder, agentsFolder, pipelinesFolder];
  const relative = (file: string) => NodePath.relative(folder, file);
  const source = (file: string) => {
    read.push(file);
    return NodeFS.readFileSync(file, "utf8");
  };

  const agents = new Map<string, AgentSpec>();
  for (const entry of listing(agentsFolder)) {
    const name = AGENT_FILE.exec(entry)?.[1];
    if (name === undefined) continue;
    const file = NodePath.join(agentsFolder, entry);
    agents.set(name, readAgent(relative(file), name, source(file)));
  }

  const definitions: WorkflowDefinition[] = [];
  const named = new Map<string, string>();
  for (const entry of listing(pipelinesFolder)) {
    if (!PIPELINE_FILE.test(entry)) continue;
    const file = NodePath.join(pipelinesFolder, entry);
    const where = relative(file);
    const pipeline = readPipeline(where, source(file), new Set(agents.keys()));
    const other = named.get(pipeline.name);
    if (other !== undefined) {
      throw specError(where, `the name "${pipeline.name}" is taken by ${other}.`);
    }
    named.set(pipeline.name, where);
    definitions.push(compilePipeline(where, pipeline, agents, options));
  }
  return { definitions, read };
}
