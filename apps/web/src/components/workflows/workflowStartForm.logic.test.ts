import { describe, expect, it } from "vite-plus/test";

import {
  initialWorkflowStartValues,
  readWorkflowStartFields,
  workflowStartPayload,
  workflowStartValuesFrom,
} from "./workflowStartForm.logic";

// As the server writes it for a Struct with optional, literal and array fields.
const schema = {
  type: "object",
  properties: {
    repo: { type: "string", description: "owner/name" },
    count: { type: "integer", minimum: -9007199254740991, maximum: 9007199254740991 },
    ratio: { anyOf: [{ type: "number" }, { type: "null" }] },
    dryRun: { anyOf: [{ type: "boolean" }, { type: "null" }] },
    mode: { type: "string", enum: ["fast", "safe"] },
    tags: { type: "array", items: { type: "string" } },
    note: { $ref: "#/$defs/Note" },
    where: { type: "string", format: "t3-project" },
  },
  required: ["repo", "count", "mode", "tags"],
  additionalProperties: true,
  $defs: { Note: { type: "string" } },
};

describe("readWorkflowStartFields", () => {
  it("reads a flat object of simple values as fields", () => {
    expect(
      readWorkflowStartFields(schema)?.map(({ name, kind, required }) => [name, kind, required]),
    ).toEqual([
      ["repo", "text", true],
      ["count", "integer", true],
      ["ratio", "number", false],
      ["dryRun", "boolean", false],
      ["mode", "choice", true],
      ["tags", "lines", true],
      ["note", "text", false],
      ["where", "project", false],
    ]);
    expect(readWorkflowStartFields(schema)?.[0]?.description).toBe("owner/name");
  });

  it("leaves a payload it cannot say as fields to JSON", () => {
    expect(readWorkflowStartFields(undefined)).toBeNull();
    expect(readWorkflowStartFields({ type: "string" })).toBeNull();
    expect(
      readWorkflowStartFields({
        type: "object",
        properties: { nested: { type: "object", properties: {} } },
      }),
    ).toBeNull();
  });
});

describe("workflowStartPayload", () => {
  const fields = readWorkflowStartFields(schema)!;

  it("starts a required choice on its first value", () => {
    expect(initialWorkflowStartValues(fields)).toMatchObject({ mode: "fast", dryRun: false });
  });

  it("builds the payload, leaving out what was left empty", () => {
    expect(
      workflowStartPayload(fields, {
        ...initialWorkflowStartValues(fields),
        repo: " acme/app ",
        count: "3",
        tags: "a\n\n b ",
      }),
    ).toEqual({
      ok: true,
      payload: { repo: "acme/app", count: 3, mode: "fast", tags: ["a", "b"] },
    });
  });

  it("names the first field that keeps it from being a payload", () => {
    const values = { ...initialWorkflowStartValues(fields), repo: "acme/app" };
    expect(workflowStartPayload(fields, values)).toEqual({
      ok: false,
      field: "count",
      problem: "required",
    });
    expect(workflowStartPayload(fields, { ...values, count: "1.5" })).toEqual({
      ok: false,
      field: "count",
      problem: "number",
    });
  });

  it("fills the form from a past run's input", () => {
    expect(
      workflowStartValuesFrom(fields, { repo: "acme/app", dryRun: true, tags: ["a", "b"] }),
    ).toMatchObject({ repo: "acme/app", dryRun: true, tags: "a\nb", count: "" });
  });
});
