// Check the wiring for the approved proposal and the editable list name.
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
    fallback: { seedUrls: [], outputSchema: {}, instructions: "", refusal: "", listName: "" },
  },
  { parse: "list_decision_parse", step: "create", inputs: ["listName"], fallback: { listName: "", refusal: "" } },
];

describe("the step behind a review takes its values from the decision parser", () => {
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

  it("tells collect to use the approved instructions", () => {
    const input = refs.collect.inputs.find((i) => i.title === "instructions");
    expect(input?.type).toBe("string");
    expect(refs.collect.data.system).toMatch(/approved instructions/);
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

  it("routes the raw proposal and collected name only to their review extractors", () => {
    const consumers = (node, output) => edges
      .filter((e) => e.source_node.$component_ref === node && (!output || e.source_output === output))
      .map((e) => e.destination_node.$component_ref);
    expect(new Set(consumers("propose"))).toEqual(new Set(["schema_texts_wrap"]));
    expect(consumers("collect", "listName")).toEqual(["list_texts_wrap"]);
    expect(sourcesOf("list_answer_wrap", "listName")).toEqual(sourcesOf("list_gate", "listName"));
    expect(sourcesOf("schema_answer_wrap", "shown")).toEqual(["schema_texts.shown"]);
    expect(sourcesOf("propose", "previousProposal")).toEqual(["schema_texts.previousProposal"]);
    expect(sourcesOf("collect", "proposedName")).toEqual(["schema_decision_parse.listName"]);
  });
});

describe("review form fields", () => {
  it("explains how to request plan changes under the note field", () => {
    const { properties } = refs.schema_gate.metadata.cinatra.inputMessageSchema;
    expect(properties.note.description).toBe("To change the plan, send it back for revision and describe the change here.");
    expect(properties.outputSchemaText.description).toBeUndefined();
  });

  for (const [gate, editable, facts] of [
    ["schema_gate", [], ["listNameText", "seedUrlsText", "instructionsText", "plan", "problem", "outputSchemaText", "refusal"]],
    ["list_gate", ["listName"], ["membersText", "failuresText", "dispatchedRunsText", "problem", "refusal"]],
  ]) {
    it(`${gate} requires only the decision`, () => {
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
        expect(sourcesOf(gate, key)).toEqual(["list_texts.listName", "list_decision_parse.listName"]);
        expect(field["x-multiline"]).toBeUndefined();
      }
    });
  }
});
