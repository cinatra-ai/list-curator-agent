// An edit made at a review reaches the step that uses it (issue 70).
//
// The measured defect: the scrape-plan review lets the person edit the
// instructions, the output schema and the seed URLs, and the list review lets
// the person edit the list name. The answer carried the edits, but `collect`
// took its values from `propose` and `create` took the name from `start`, and
// the parse steps returned only the verdict. So an edit changed nothing, and
// nothing said so.
//
// tests/gate-answers-drive-the-run.test.mjs drives the edited approves through
// the flow (the fixture's "edits:" scenarios name the values that `collect` and
// `create` receive). These tests hold the shape that those runs rest on.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const oas = JSON.parse(readFileSync(path.join(packageRoot, "cinatra", "oas.json"), "utf8"));
const refs = oas.$referenced_components;
const edges = oas.data_flow_connections;

/** The sources of the data edges into an input of a step, as "node.output". */
const sourcesOf = (node, input) =>
  edges
    .filter((e) => e.destination_node.$component_ref === node && e.destination_input === input)
    .map((e) => `${e.source_node.$component_ref}.${e.source_output}`);

/** Every node reachable from the start over control-flow edges, without `removed`. */
function reachableWithout(removed) {
  const from = oas.start_node.$component_ref;
  const seen = new Set([from]);
  const queue = [from];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const e of oas.control_flow_connections) {
      if (e.from_node.$component_ref !== current) continue;
      const next = e.to_node.$component_ref;
      if (next !== removed && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

const WIRED = [
  {
    parse: "schema_decision_parse",
    step: "collect",
    inputs: ["seedUrls", "outputSchema", "instructions"],
    fallback: { seedUrls: [], outputSchema: {}, instructions: "" },
  },
  { parse: "list_decision_parse", step: "create", inputs: ["listName"], fallback: { listName: "" } },
];

describe("the step behind a review takes its values from the answer", () => {
  for (const { parse, step, inputs } of WIRED) {
    for (const input of inputs) {
      it(`${step}.${input} has the one source ${parse}.${input}`, () => {
        expect(sourcesOf(step, input)).toEqual([`${parse}.${input}`]);
      });
    }

    it(`${step} has no road that goes around ${parse}`, () => {
      expect(reachableWithout(parse).has(step)).toBe(false);
    });
  }

  it("names every value in the prompt of the step that uses it", () => {
    for (const { step, inputs } of WIRED) {
      for (const input of inputs) expect(refs[step].data.user).toContain(`{{ ${input} }}`);
    }
  });

  it("tells collect to use the instructions the person gave", () => {
    const input = refs.collect.inputs.find((i) => i.title === "instructions");
    expect(input?.type).toBe("string");
    expect(refs.collect.data.system).toMatch(/instructions the person gave/);
  });
});

describe("the parse step gives a value for every output on a text it reads", () => {
  // The pinned runtime fills an output that its jq program did not give with the
  // output's default, and refuses a step output with no default.
  for (const { parse, inputs, fallback } of WIRED) {
    const outputs = parse === "schema_decision_parse" ? [...inputs, "schemaError", "seedUrlsText", "outputSchemaText", "instructionsText"] : inputs;
    it(`${parse} declares ${inputs.join(", ")} beside the verdict, each with a default`, () => {
      const node = refs[parse];
      expect(Object.keys(node.output_values)).toEqual(["verdict", ...outputs]);
      expect(node.outputs.map((o) => o.title)).toEqual(["verdict", ...outputs]);
      for (const input of inputs) {
        expect(node.outputs.find((o) => o.title === input).default).toEqual(fallback[input]);
      }
    });
  }

  it("wraps exactly the texts shown on the initial review and on retry", () => {
    for (const field of ["seedUrls", "outputSchema", "instructions"]) {
      expect(sourcesOf("schema_texts_wrap", field)).toEqual([`propose.${field}`]);
      expect(sourcesOf("schema_answer_wrap", field)).toEqual([]);
      expect(sourcesOf("schema_answer_wrap", `${field}Text`)).toEqual(sourcesOf("schema_gate", `${field}Text`));
    }
    // Whether each review could show its values in full reaches its parse step, which refuses an approve otherwise.
    expect(sourcesOf("schema_answer_wrap", "cut")).toEqual(["schema_texts.cut"]);
    expect(sourcesOf("list_answer_wrap", "cut")).toEqual(["list_texts.cut"]);
    expect(sourcesOf("list_texts_wrap", "listName")).toEqual(["start.listName"]);
    expect(sourcesOf("list_texts_wrap", "proposedName")).toEqual(["collect.listName"]);
    expect(sourcesOf("collect", "proposedName")).toEqual(["propose.listName"]);
    expect(sourcesOf("list_answer_wrap", "listName")).toEqual(sourcesOf("list_gate", "listName"));
  });
});

describe("review form fields", () => {
  for (const [gate, editable, facts] of [
    ["schema_gate", ["seedUrlsText", "outputSchemaText", "instructionsText"], ["plan", "problem", "schemaError"]],
    ["list_gate", ["listName"], ["membersText", "failuresText", "dispatchedRunsText", "problem"]],
  ]) {
    it(`${gate} preloads optional edits and requires only the decision`, () => {
      const { properties, required } = refs[gate].metadata.cinatra.inputMessageSchema;
      expect(required).toEqual(["decision"]);
      expect(properties.decision["x-required"]).toBe(true);
      expect(properties.note["x-required"]).toBeUndefined();
      for (const key of facts) expect(properties[key].readOnly).toBe(true);
      for (const key of editable) {
        const field = properties[key];
        expect(field.type).toBe("string");
        expect(field.readOnly).toBeUndefined();
        expect(field["x-required"]).toBeUndefined();
        const prefix = gate === "schema_gate" ? "schema" : "list";
        expect(sourcesOf(gate, key)).toEqual([`${prefix}_texts.${key}`, `${prefix}_decision_parse.${key}`]);
        if (key === "listName") {
          expect(field["x-multiline"]).toBeUndefined();
          expect(field.description?.length ?? 0).toBeLessThanOrEqual(80);
        } else expect(field["x-multiline"]).toBe(true);
      }
    });
  }
});
