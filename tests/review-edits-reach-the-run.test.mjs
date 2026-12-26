// An edit made at a review reaches the step that uses it (issue 70).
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
    fallback: { seedUrls: [], outputSchema: {}, instructions: "", seedUrlsText: "", instructionsText: "", refusal: "" },
  },
  { parse: "list_decision_parse", step: "create", inputs: ["listName"], fallback: { listName: "", refusal: "" } },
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
    it(`${parse} declares ${inputs.join(", ")} beside the verdict, each with a default`, () => {
      const node = refs[parse];
      expect(Object.keys(node.output_values)).toEqual(["verdict", ...Object.keys(fallback)]);
      expect(node.outputs.map((o) => o.title)).toEqual(["verdict", ...Object.keys(fallback)]);
      for (const input of Object.keys(fallback)) {
        expect(node.outputs.find((o) => o.title === input).default).toEqual(fallback[input]);
      }
    });
  }

  it("feeds each answer wrap the same editable texts as its gate and checks the original plan", () => {
    for (const [review, field] of [["schema", "seedUrlsText"], ["schema", "instructionsText"], ["list", "listName"]]) {
      expect(sourcesOf(review + "_answer_wrap", field)).toEqual(sourcesOf(review + "_gate", field));
    }
    expect(sourcesOf("schema_answer_wrap", "cut")).toEqual(["schema_texts.cut"]);
    expect(sourcesOf("schema_answer_wrap", "plan")).toEqual(["propose.plan"]);
    expect(sourcesOf("schema_answer_wrap", "outputSchema")).toEqual(["propose.outputSchema"]);
  });
});

describe("review form fields", () => {
  for (const [gate, editable, facts] of [
    ["schema_gate", ["seedUrlsText", "instructionsText"], ["plan", "problem", "outputSchemaText", "refusal"]],
    ["list_gate", ["listName"], ["membersText", "failuresText", "dispatchedRunsText", "problem", "refusal"]],
  ]) {
    it(`${gate} preloads optional edits and requires only the decision`, () => {
      const { properties, required } = refs[gate].metadata.cinatra.inputMessageSchema;
      expect(required).toEqual(["decision"]);
      expect(properties.decision["x-required"]).toBe(true);
      expect(properties.note["x-required"]).toBeUndefined();
      expect(properties.refusal.title).toBe("Why the approval was refused");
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
        } else {
          expect(field["x-multiline"]).toBe(true);
          expect(field.description).toContain(key === "seedUrlsText" ? "1900" : "2000");
        }
      }
    });
  }
});
