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
const titlesAndTypes = (list) => Object.fromEntries(list.map((entry) => [entry.title, entry.type]));

// The connections as sorted text, so that their place in the file does not count.
const dataWires = oas.data_flow_connections
  .map((c) => `${c.source_node.$component_ref}.${c.source_output} > ${c.destination_node.$component_ref}.${c.destination_input}`)
  .sort();
const controlWires = oas.control_flow_connections
  .map((c) => c.from_node.$component_ref + (c.from_branch ? "." + c.from_branch : "") + " > " + c.to_node.$component_ref)
  .sort();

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
const givenTo = (flow, step) =>
  new Set(
    flow.data_flow_connections
      .filter((edge) => edge.destination_node.$component_ref === step)
      .map((edge) => edge.destination_input),
  );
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
    if (component.component_type === "MapNode" && component.subflow?.component_type === "Flow") {
      open.push(...openInputs(component.subflow, at + id + ".", [givenTo(flow, id)]));
    }
    if (component.component_type === "Flow") {
      const steps = Object.entries(flow.$referenced_components)
        .filter(([, c]) => c.component_type === "MapNode" && c.subflow?.$component_ref === id)
        .map(([step]) => givenTo(flow, step));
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
    assert.deepEqual(step.data.cinatra_llm, cinatra.llm);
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
  assert.equal(oas.start_node.$component_ref, "start");
  const { required, hidden } = refs.start.metadata.cinatra;
  // The run asks for these one after the other, so their order counts.
  assert.deepEqual(required, ["intent", "seedUrls", "targetMemberType", "listName"]);
  assert.deepEqual([...hidden].sort(), ["cinatra_run_id"]);
  assert.deepEqual([...required, ...hidden].sort(), refs.start.inputs.map((i) => i.title).sort());
  assert.deepEqual(oas.inputs.map((i) => i.title).sort(), refs.start.inputs.map((i) => i.title).sort());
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
  for (const outputs of [refs.end.outputs, oas.outputs]) {
    assert.deepEqual(titlesAndTypes(outputs), {
      listId: "string",
      memberCount: "integer",
      accountsCreated: "integer",
      contactsCreated: "integer",
      failures: "array",
      summary: "string",
      dispatchedRuns: "array",
    });
  }
});

test("the steps run in this order and hand on these values", () => {
  assert.deepEqual(controlWires, [
    "collect > list_texts_wrap",
    "create > curation_summary",
    "curation_summary > end",
    "list_answer_wrap > list_decision_parse",
    "list_branch.approve > create",
    "list_branch.default > list_not_understood",
    "list_branch.invalid > list_gate",
    "list_branch.reject > list_declined",
    "list_branch.revise > collect",
    "list_decision > list_branch",
    "list_decision_parse > list_decision",
    "list_declined > end",
    "list_gate > list_answer_wrap",
    "list_not_understood > end",
    "list_texts > list_gate",
    "list_texts_wrap > list_texts",
    "propose > schema_texts_wrap",
    "schema_answer_wrap > schema_decision_parse",
    "schema_branch.approve > collect",
    "schema_branch.default > schema_not_understood",
    "schema_branch.invalid > schema_gate",
    "schema_branch.reject > schema_declined",
    "schema_branch.revise > propose",
    "schema_decision > schema_branch",
    "schema_decision_parse > schema_decision",
    "schema_declined > end",
    "schema_gate > schema_answer_wrap",
    "schema_not_understood > end",
    "schema_texts > schema_gate",
    "schema_texts_wrap > schema_texts",
    "start > propose",
  ]);
  assert.deepEqual(dataWires, [
    "collect.candidateMembers > create.candidateMembers",
    "collect.candidateMembers > list_answer_wrap.candidateMembers",
    "collect.candidateMembers > list_texts_wrap.candidateMembers",
    "collect.dispatchedRuns > end.dispatchedRuns",
    "collect.dispatchedRuns > list_texts_wrap.dispatchedRuns",
    "collect.failures > list_texts_wrap.failures",
    "collect.listName > list_texts_wrap.proposedName",
    "create.accountsCreated > end.accountsCreated",
    "create.contactsCreated > end.contactsCreated",
    "create.failures > curation_summary.failures",
    "create.failures > end.failures",
    "create.listId > curation_summary.listId",
    "create.listId > end.listId",
    "create.memberCount > curation_summary.memberCount",
    "create.memberCount > end.memberCount",
    "create.summary > curation_summary.summary",
    "create.summary > end.summary",
    "list_answer_wrap.output > list_decision_parse.text",
    "list_decision.output > list_branch.decision",
    "list_decision_parse.listName > create.listName",
    "list_decision_parse.listName > list_answer_wrap.listName",
    "list_decision_parse.listName > list_gate.listName",
    "list_decision_parse.verdict > list_decision.verdict",
    "list_gate.userResponse > collect.reviewAnswer",
    "list_gate.userResponse > list_answer_wrap.answer",
    "list_texts.cut > list_answer_wrap.cut",
    "list_texts.dispatchedRunsText > list_gate.dispatchedRunsText",
    "list_texts.failuresText > list_gate.failuresText",
    "list_texts.listName > list_answer_wrap.listName",
    "list_texts.listName > list_gate.listName",
    "list_texts.membersText > list_gate.membersText",
    "list_texts.problem > list_gate.problem",
    "list_texts_wrap.output > list_texts.text",
    "propose.instructions > schema_texts_wrap.instructions",
    "propose.listName > collect.proposedName",
    "propose.outputSchema > schema_texts_wrap.outputSchema",
    "propose.plan > schema_texts_wrap.plan",
    "propose.seedUrls > schema_texts_wrap.seedUrls",
    "schema_answer_wrap.output > schema_decision_parse.text",
    "schema_decision.output > schema_branch.decision",
    "schema_decision_parse.instructions > collect.instructions",
    "schema_decision_parse.instructionsText > schema_answer_wrap.instructionsText",
    "schema_decision_parse.instructionsText > schema_gate.instructionsText",
    "schema_decision_parse.outputSchema > collect.outputSchema",
    "schema_decision_parse.outputSchemaText > schema_answer_wrap.outputSchemaText",
    "schema_decision_parse.outputSchemaText > schema_gate.outputSchemaText",
    "schema_decision_parse.schemaError > schema_gate.schemaError",
    "schema_decision_parse.seedUrls > collect.seedUrls",
    "schema_decision_parse.seedUrlsText > schema_answer_wrap.seedUrlsText",
    "schema_decision_parse.seedUrlsText > schema_gate.seedUrlsText",
    "schema_decision_parse.verdict > schema_decision.verdict",
    "schema_gate.userResponse > propose.reviewAnswer",
    "schema_gate.userResponse > schema_answer_wrap.answer",
    "schema_texts.cut > schema_answer_wrap.cut",
    "schema_texts.instructionsText > schema_answer_wrap.instructionsText",
    "schema_texts.instructionsText > schema_gate.instructionsText",
    "schema_texts.outputSchemaText > schema_answer_wrap.outputSchemaText",
    "schema_texts.outputSchemaText > schema_gate.outputSchemaText",
    "schema_texts.plan > schema_gate.plan",
    "schema_texts.problem > schema_gate.problem",
    "schema_texts.seedUrlsText > schema_answer_wrap.seedUrlsText",
    "schema_texts.seedUrlsText > schema_gate.seedUrlsText",
    "schema_texts_wrap.output > schema_texts.text",
    "start.cinatra_run_id > collect.agent_run_id",
    "start.cinatra_run_id > create.agent_run_id",
    "start.cinatra_run_id > propose.agent_run_id",
    "start.intent > collect.intent",
    "start.intent > propose.intent",
    "start.listName > list_texts_wrap.listName",
    "start.listName > propose.listName",
    "start.seedUrls > propose.seedUrls",
    "start.targetMemberType > collect.targetMemberType",
    "start.targetMemberType > create.targetMemberType",
    "start.targetMemberType > propose.targetMemberType",
  ]);
});
