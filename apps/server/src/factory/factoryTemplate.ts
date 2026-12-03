// `{{inputs.task}}`, `{{steps.review.output.summary}}`, `{{run.id}}`: what a pipeline's text says
// about the run it is in. Each reference is checked when the pipeline loads, not when it runs.

const REFERENCE = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** The dotted paths a template refers to, in order. */
export function templateReferences(template: string): ReadonlyArray<string> {
  return [...template.matchAll(REFERENCE)].map((match) => match[1] ?? "");
}

/**
 * Why `path` names nothing a template can see at that point, or undefined when it does. `inputs`
 * are the pipeline's, `steps` the agent steps before it with whether each returns fields, `gates`
 * the gates before it, and `branches` the steps before it that made a branch.
 */
export function referenceProblem(
  path: string,
  known: {
    readonly inputs: ReadonlyArray<string>;
    readonly steps: ReadonlyMap<string, { readonly fields: ReadonlyArray<string> | null }>;
    readonly gates: ReadonlyArray<string>;
    readonly branches: ReadonlyArray<string>;
  },
): string | undefined {
  const [root, name, part, field, ...rest] = path.split(".");
  if (root === "run" && name === "id" && part === undefined) return undefined;
  if (root === "inputs" && name !== undefined && part === undefined) {
    return known.inputs.includes(name) ? undefined : `{{${path}}}: there is no input ${name}.`;
  }
  if (root === "steps" && name !== undefined) {
    const step = known.steps.get(name);
    if (step === undefined && !known.gates.includes(name)) {
      return `{{${path}}}: there is no step ${name} before this one.`;
    }
    if (known.gates.includes(name)) {
      return part === "choice" || part === "reason"
        ? field === undefined
          ? undefined
          : `{{${path}}}: a gate gives only choice and reason.`
        : `{{${path}}}: a gate gives steps.${name}.choice and steps.${name}.reason.`;
    }
    if (part === "branch" && field === undefined) {
      return known.branches.includes(name)
        ? undefined
        : `{{${path}}}: step ${name} makes no branch.`;
    }
    if (part === "output" && rest.length === 0) {
      if (field === undefined) return undefined;
      if (step?.fields === null) return `{{${path}}}: step ${name} returns text, not fields.`;
      return step?.fields.includes(field)
        ? undefined
        : `{{${path}}}: step ${name} returns no ${field}.`;
    }
    return `{{${path}}}: a step gives steps.${name}.output, an output field, or steps.${name}.branch.`;
  }
  return `{{${path}}}: refer to inputs.<name>, steps.<step>.output or run.id.`;
}

const show = (value: unknown): string =>
  value === undefined || value === null
    ? ""
    : typeof value === "string"
      ? value
      : typeof value === "number" || typeof value === "boolean"
        ? String(value)
        : JSON.stringify(value, null, 2);

/** The template with each reference replaced by what it names in `scope`; nothing for a missing one. */
export function renderTemplate(template: string, scope: Readonly<Record<string, unknown>>): string {
  return template.replace(REFERENCE, (_whole, path: string) => {
    let value: unknown = scope;
    for (const key of path.split(".")) {
      value =
        typeof value === "object" && value !== null
          ? (value as Record<string, unknown>)[key]
          : undefined;
    }
    return show(value);
  });
}
