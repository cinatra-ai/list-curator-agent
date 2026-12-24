// The definition this agent ships: which flow it is, which model it asks for,
// what its start step asks a person, where its model step calls, and what the
// run ends on. A change of the flow changes this file in the same pull request.

import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const oas = JSON.parse(readFileSync(join(root, "cinatra/oas.json"), "utf8"));
const refs = oas.$referenced_components;
const cinatra = oas.metadata.cinatra;
const titlesAndTypes = (list) => list.map((entry) => [entry.title, entry.type]);

// Every call to the application's model bridge, also inside a flow that another step runs.
const modelCalls = (value) => {
  if (!value || typeof value !== "object") return [];
  const own = value.component_type === "ApiNode" && String(value.url).includes("/api/llm-bridge") ? [value] : [];
  return [...own, ...Object.values(value).flatMap(modelCalls)];
};

// The steps a run takes when both reviews are approved, walked along the control edges.
const approvedRun = (flow) => {
  const steps = [];
  let at = flow.start_node.$component_ref;
  while (at !== undefined && !steps.includes(at)) {
    steps.push(at);
    const branches = flow.$referenced_components[at].component_type === "BranchingNode";
    const next = flow.control_flow_connections.filter(
      (edge) => edge.from_node.$component_ref === at && (!branches || edge.from_branch === "approve"),
    );
    assert.ok(next.length < 2, at + " has more than one way on");
    at = next[0]?.to_node.$component_ref;
  }
  return steps;
};
const modelStepsInOrder = (flow) => {
  const ids = modelCalls(flow).map((step) => step.id);
  return approvedRun(flow).filter((id) => ids.includes(id));
};

// The start step's inputs that nothing accounts for. A person is asked for an
// input, or it is declared as plumbing; one in neither list is silently left to
// the caller. The flow that a map step runs for each entry asks nobody: there the
// lists do not count, and the map step has to be given every input.
const openInputs = (flow, at = "", runBy = []) => {
  const open = [];
  for (const [id, component] of Object.entries(flow.$referenced_components ?? {})) {
    if (component.component_type === "StartNode") {
      const lists = component.metadata?.cinatra ?? {};
      const listed = [...(lists.required ?? []), ...(lists.hidden ?? [])];
      for (const { title } of component.inputs ?? []) {
        const settled = runBy.length > 0 ? runBy.every((fed) => fed.has("iterated_" + title)) : listed.includes(title);
        if (!settled) open.push(at + id + ": " + title);
      }
    }
    if (component.component_type === "Flow") {
      const steps = Object.entries(flow.$referenced_components)
        .filter(([, c]) => c.component_type === "MapNode" && c.subflow?.$component_ref === id)
        .map(([step]) => new Set(flow.data_flow_connections
          .filter((edge) => edge.destination_node.$component_ref === step)
          .map((edge) => edge.destination_input)));
      open.push(...openInputs(component, at + id + ".", steps));
    }
  }
  return open;
};

test("the definition is an Agent Spec 26.1.0 flow that names this package", () => {
  assert.equal(oas.agentspec_version, "26.1.0");
  assert.equal(oas.component_type, "Flow");
  assert.equal(pkg.name, "@cinatra-ai/list-curator-agent");
  assert.equal(cinatra.packageName, pkg.name);
});

test("the flow asks for this model and nothing else", () => {
  assert.deepEqual(cinatra.llm, { preferredProvider: "openai", preferredModel: "gpt-5.5" });
});

test("the flow declares no toolboxes", () => {
  assert.ok(!Object.hasOwn(cinatra, "toolboxes"), "metadata.cinatra.toolboxes is declared");
});

test("each model step calls the application's model bridge under this agent's id and names no skill path", () => {
  const calls = modelCalls(oas);
  assert.deepEqual(calls.map((step) => step.id).sort(), ["collect", "create", "propose"]);
  for (const step of calls) {
    assert.equal(step, refs[step.id]);
    assert.equal(step.url, "{{CINATRA_BASE_URL}}/api/llm-bridge");
    assert.equal(step.http_method, "POST");
    assert.equal(step.data.agent_id, "list-curator-agent");
    // The bridge finds the skill from the agent id; a path here would bypass that.
    assert.equal(step.data.skill_source_path, undefined);
  }
});

test("an approved run proposes, then collects, then creates, and reaches the end", () => {
  assert.deepEqual(modelStepsInOrder(oas), ["propose", "collect", "create"]);
  assert.equal(approvedRun(oas).at(-1), "end");
});

test("the order is read from the control edges, not from the place in the file", () => {
  const moved = structuredClone(oas);
  const { collect, ...others } = moved.$referenced_components;
  moved.$referenced_components = { collect, ...others };
  assert.deepEqual(modelStepsInOrder(moved), ["propose", "collect", "create"]);

  const rewired = structuredClone(oas);
  const swap = { propose: "collect", collect: "propose" };
  for (const edge of rewired.control_flow_connections) {
    for (const node of [edge.from_node, edge.to_node]) {
      node.$component_ref = swap[node.$component_ref] ?? node.$component_ref;
    }
  }
  assert.deepEqual(modelStepsInOrder(rewired), ["collect", "propose", "create"]);
});

test("the start step asks for these inputs and declares the others as plumbing", () => {
  const { required, hidden } = refs.start.metadata.cinatra;
  assert.deepEqual(required, ["intent", "seedUrls", "targetMemberType", "listName"]);
  assert.deepEqual(hidden, ["cinatra_run_id"]);
  assert.deepEqual([...required, ...hidden].sort(), refs.start.inputs.map((i) => i.title).sort());
});

test("every start step input is asked for, declared as plumbing or given by the map step", () => {
  assert.deepEqual(openInputs(oas), []);
});

test("a second model call inside a flow that a step runs is counted", () => {
  const flow = structuredClone(oas);
  flow.$referenced_components.one_entry = {
    component_type: "Flow",
    $referenced_components: { second_call: { ...refs.propose, id: "second_call" } },
  };
  const ids = modelCalls(flow).map((step) => step.id);
  assert.equal(ids.length, modelCalls(oas).length + 1);
  assert.ok(ids.includes("second_call"));
});

test("an input that the map step does not give is reported, also when it is listed", () => {
  const flow = structuredClone(oas);
  const start = {
    component_type: "StartNode",
    inputs: [{ title: "extra", type: "string" }],
    metadata: { cinatra: { hidden: ["extra"] } },
  };
  flow.$referenced_components.one_entry = {
    component_type: "Flow",
    $referenced_components: { one_entry_start: start },
  };
  flow.$referenced_components.each_entry = {
    component_type: "MapNode",
    subflow: { $component_ref: "one_entry" },
  };
  assert.deepEqual(openInputs(flow), ["one_entry.one_entry_start: extra"]);
  const fed = { destination_node: { $component_ref: "each_entry" }, destination_input: "iterated_extra" };
  flow.data_flow_connections.push(fed);
  assert.deepEqual(openInputs(flow), []);
});

test("the run ends on these values", () => {
  assert.deepEqual(titlesAndTypes(refs.end.outputs), [
    ["listId", "string"],
    ["memberCount", "integer"],
    ["accountsCreated", "integer"],
    ["contactsCreated", "integer"],
    ["failures", "array"],
    ["summary", "string"],
    ["dispatchedRuns", "array"],
  ]);
});

test("the flow has 65 data connections and 31 control connections", () => {
  assert.equal(oas.data_flow_connections.length, 65);
  assert.equal(oas.control_flow_connections.length, 31);
});
