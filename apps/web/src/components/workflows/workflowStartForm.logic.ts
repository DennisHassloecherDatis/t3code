import { WORKFLOW_PROJECT_INPUT_FORMAT } from "@t3tools/contracts";

/**
 * A workflow's payload as a form: the JSON Schema its summary carries, read into fields a person
 * can fill. A payload the fields cannot say (nested objects, unions) is typed as JSON instead.
 */

type JsonObject = { readonly [key: string]: unknown };

/** `project` is a project of the environment, picked from a list and sent as its id. */
export type WorkflowStartFieldKind =
  | "text"
  | "number"
  | "integer"
  | "boolean"
  | "choice"
  | "lines"
  | "project";

export interface WorkflowStartField {
  readonly name: string;
  readonly kind: WorkflowStartFieldKind;
  readonly required: boolean;
  readonly description: string | null;
  /** The values a `choice` offers. */
  readonly choices: ReadonlyArray<string>;
}

/** What a field holds while it is edited: text for every kind but `boolean`. */
export type WorkflowStartValues = Readonly<Record<string, string | boolean>>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The schema itself, with a `$ref` into `$defs` followed and an optional's `null` dropped. */
function resolve(schema: unknown, defs: JsonObject): JsonObject | null {
  if (!isObject(schema)) return null;
  if (typeof schema.$ref === "string") {
    const name = schema.$ref.replace(/^#\/\$defs\//, "");
    return name === schema.$ref ? null : resolve(defs[name], defs);
  }
  if (Array.isArray(schema.anyOf)) {
    const rest = schema.anyOf.filter((member) => !(isObject(member) && member.type === "null"));
    return rest.length === 1 ? resolve(rest[0], defs) : null;
  }
  return schema;
}

function fieldKind(schema: JsonObject, defs: JsonObject): WorkflowStartField["kind"] | null {
  if (Array.isArray(schema.enum) && schema.enum.every((value) => typeof value === "string")) {
    return "choice";
  }
  switch (schema.type) {
    case "string":
      return schema.format === WORKFLOW_PROJECT_INPUT_FORMAT ? "project" : "text";
    case "number":
      return "number";
    case "integer":
      return "integer";
    case "boolean":
      return "boolean";
    case "array":
      return resolve(schema.items, defs)?.type === "string" ? "lines" : null;
    default:
      return null;
  }
}

/** The fields of a payload schema, or null when it is not a flat object of simple values. */
export function readWorkflowStartFields(
  payloadSchema: unknown,
): ReadonlyArray<WorkflowStartField> | null {
  if (!isObject(payloadSchema)) return null;
  const defs = isObject(payloadSchema.$defs) ? payloadSchema.$defs : {};
  const root = resolve(payloadSchema, defs);
  if (root === null || root.type !== "object") return null;
  const properties = isObject(root.properties) ? root.properties : {};
  const required = new Set(
    Array.isArray(root.required) ? root.required.filter((name) => typeof name === "string") : [],
  );
  const fields: WorkflowStartField[] = [];
  for (const [name, raw] of Object.entries(properties)) {
    const schema = resolve(raw, defs);
    const kind = schema === null ? null : fieldKind(schema, defs);
    if (schema === null || kind === null) return null;
    fields.push({
      name,
      kind,
      required: required.has(name),
      description: typeof schema.description === "string" ? schema.description : null,
      choices: kind === "choice" ? (schema.enum as ReadonlyArray<string>) : [],
    });
  }
  return fields;
}

/** Where a new form starts: a required choice on its first value, everything else empty. */
export function initialWorkflowStartValues(
  fields: ReadonlyArray<WorkflowStartField>,
): WorkflowStartValues {
  return Object.fromEntries(
    fields.map((field) => [
      field.name,
      field.kind === "boolean" ? false : field.required ? (field.choices[0] ?? "") : "",
    ]),
  );
}

/** The values a past input gives the form, so a run can be started again with changes. */
export function workflowStartValuesFrom(
  fields: ReadonlyArray<WorkflowStartField>,
  input: unknown,
): WorkflowStartValues {
  const initial = initialWorkflowStartValues(fields);
  if (!isObject(input)) return initial;
  return Object.fromEntries(
    fields.map((field) => {
      const value = input[field.name];
      if (value === undefined || value === null) return [field.name, initial[field.name]!];
      if (field.kind === "boolean") return [field.name, value === true];
      if (field.kind === "lines" && Array.isArray(value)) return [field.name, value.join("\n")];
      return [field.name, String(value)];
    }),
  );
}

export type WorkflowStartPayload =
  | { readonly ok: true; readonly payload: JsonObject }
  | { readonly ok: false; readonly field: string; readonly problem: "required" | "number" };

/** The payload the form says, or the first field that keeps it from being one. */
export function workflowStartPayload(
  fields: ReadonlyArray<WorkflowStartField>,
  values: WorkflowStartValues,
): WorkflowStartPayload {
  const payload: Record<string, unknown> = {};
  for (const field of fields) {
    const value = values[field.name];
    if (field.kind === "boolean") {
      // An optional flag left off is left out, so the workflow's own default applies.
      if (value === true || field.required) payload[field.name] = value === true;
      continue;
    }
    const text = typeof value === "string" ? value.trim() : "";
    if (text === "") {
      if (field.required && field.kind !== "lines") {
        return { ok: false, field: field.name, problem: "required" };
      }
      if (field.required) payload[field.name] = [];
      continue;
    }
    switch (field.kind) {
      case "number":
      case "integer": {
        const number = Number(text);
        if (!Number.isFinite(number) || (field.kind === "integer" && !Number.isInteger(number))) {
          return { ok: false, field: field.name, problem: "number" };
        }
        payload[field.name] = number;
        break;
      }
      case "lines":
        payload[field.name] = text
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line !== "");
        break;
      default:
        payload[field.name] = text;
    }
  }
  return { ok: true, payload };
}
