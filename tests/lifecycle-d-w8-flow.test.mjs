// Lifecycle D W8 — the list curator's own steps (cinatra#3096 items 11, 12, 19).
//
// The two reviews this agent advertises were a PROMISE: the flow held one step
// and asked the model to "pause" mid-answer. A promise a run cannot keep is not
// a review. These tests hold the flow to real pauses, placed where they guard
// what they claim to guard — the list's creation and its membership.

import { test } from "vitest";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => JSON.parse(readFileSync(path.join(root, rel), "utf8"));
const oas = read("cinatra/oas.json");
const pkg = read("package.json");

const refs = oas.$referenced_components;
const nodesOfType = (type) => Object.values(refs).filter((n) => n.component_type === type);
const edges = (oas.control_flow_connections ?? []).map((e) => [e.from_node.$component_ref, e.to_node.$component_ref]);
const hasEdge = (from, to) => edges.some(([f, t]) => f === from && t === to);
const dataEdges = (oas.data_flow_connections ?? []).map((e) => [
  e.source_node.$component_ref + "." + e.source_output,
  e.destination_node.$component_ref + "." + e.destination_input,
]);
const hasDataEdge = (from, to) => dataEdges.some(([f, t]) => f === from && t === to);

/**
 * True when the approve branch of the step that routes on `gate`'s answer leads
 * to `to` (issue 65: a review's answer decides the next step, so no edge runs
 * from a review straight to the step it guards). The answer reaches that
 * BranchingNode over data edges through steps that read it without a model:
 * the wrap, parse and decision steps (template and parse nodes only).
 */
function approveLeads(gate, to) {
  const READS = new Set(["PluginTemplateNode", "PluginExtractNode"]);
  const flow = oas.data_flow_connections ?? [];
  let readers = flow
    .filter((e) => e.source_node.$component_ref === gate && e.source_output === "userResponse")
    .map((e) => e.destination_node.$component_ref)
    .filter((id) => READS.has(refs[id]?.component_type));
  const seen = new Set(readers);
  for (let frontier = readers; frontier.length > 0; ) {
    frontier = flow
      .filter((e) => frontier.includes(e.source_node.$component_ref))
      .map((e) => e.destination_node.$component_ref)
      .filter((id) => READS.has(refs[id]?.component_type) && !seen.has(id));
    frontier.forEach((id) => seen.add(id));
  }
  readers = [...seen];
  const branches = flow
    .filter((e) => readers.includes(e.source_node.$component_ref))
    .map((e) => e.destination_node.$component_ref)
    .filter((id) => refs[id]?.component_type === "BranchingNode");
  return (oas.control_flow_connections ?? []).some(
    (e) => branches.includes(e.from_node.$component_ref) && e.from_branch === "approve" && e.to_node.$component_ref === to,
  );
}

/** Every node id reachable from start, in the order the run walks them. */
function walk() {
  const order = [];
  const seen = new Set();
  let cursor = [oas.start_node.$component_ref];
  while (cursor.length) {
    const next = [];
    for (const id of cursor) {
      if (seen.has(id)) continue;
      seen.add(id);
      order.push(id);
      for (const [f, t] of edges) if (f === id) next.push(t);
    }
    cursor = next;
  }
  return order;
}

// ---------------------------------------------------------------------------
// (11) the two promised reviews made real pauses
// ---------------------------------------------------------------------------

test("(11) the two reviews are real pauses, not a promise inside one step", () => {
  const pauses = nodesOfType("InputMessageNode");
  assert.equal(pauses.length, 2, "the run does not stop twice");
  // Both pauses are forms Cinatra draws (cinatra#5851): no screen of this package's own.
  assert.deepEqual(pauses.map((p) => p.metadata.cinatra.renderer), [undefined, undefined]);
  assert.deepEqual(oas.metadata.cinatra.hitlScreens, []);
  for (const pause of pauses) {
    assert.equal(pause.metadata.cinatra.requiresApproval, true, `the "${pause.id}" pause asks for no approval`);
    const schema = pause.metadata.cinatra.inputMessageSchema;
    assert.equal(schema["x-renderer"], undefined);
    // The decision's declared form (cinatra#5851): `oneOf` of { const, title } answers, required by its own `x-required`.
    const decision = schema.properties.decision;
    assert.deepEqual(decision.oneOf.map((a) => a.const), ["approve", "revise", "reject"]);
    for (const answer of decision.oneOf) {
      assert.deepEqual(Object.keys(answer).sort(), ["const", "title"], "each answer is exactly its value and its label");
      assert.ok(typeof answer.title === "string" && answer.title.trim() !== "", "each answer of the decision has its label");
    }
    assert.equal(decision["x-required"], true);
    assert.equal(decision.enum, undefined, "the decision is not the generic form's select");
    assert.equal(Object.hasOwn(decision, "default"), false, "nothing is chosen in advance");
    assert.ok(schema.required.includes("decision"), "the decision is required");
  }
});

test("(11) the list approval guards the list's creation and its membership", () => {
  const order = walk();
  const gate = order.indexOf("list_gate");
  const create = order.indexOf("create");
  assert.ok(gate > -1, "the list approval is missing");
  assert.ok(create > gate, "the list is created before the person approves it");
  assert.ok(approveLeads("list_gate", "create"), "nothing connects the approval to the creation");
  const createNode = refs.create;
  const body = JSON.stringify(createNode.data);
  assert.match(body, /crm_list_create/, "the creation step does not create the list");
  assert.match(body, /crm_list_member_add/, "the creation step does not add the members");
  for (const other of Object.values(refs)) {
    if (other.component_type !== "ApiNode" || other.id === "create") continue;
    assert.ok(
      !/crm_list_create|crm_list_member_add/.test(JSON.stringify(other.data ?? {})),
      `the "${other.id}" step writes the list ahead of the approval`,
    );
  }
});

test("(11) the scrape schema is approved before anything is collected", () => {
  const order = walk();
  assert.ok(order.indexOf("schema_gate") < order.indexOf("collect"), "collection starts before the schema is approved");
  // propose's proposal reaches the review as the texts of its form (cinatra#5851).
  assert.ok(hasEdge("propose", "schema_texts_wrap") && hasEdge("schema_texts_wrap", "schema_texts") && hasEdge("schema_texts", "schema_gate"));
  assert.ok(approveLeads("schema_gate", "collect"));
  const gate = refs.schema_gate;
  assert.ok(gate.metadata.cinatra.inputMessageSchema.properties.outputSchemaText, "the schema review is not fed the schema");
  assert.ok(hasDataEdge("propose.outputSchema", "schema_texts_wrap.outputSchema"));
  assert.ok(hasDataEdge("schema_texts.outputSchemaText", "schema_gate.outputSchemaText"));
});

test("(11) the seeds, the member kind and the list name are fields the person may set", () => {
  const hidden = refs.start.metadata.cinatra.hidden ?? [];
  for (const field of ["seedUrls", "targetMemberType", "listName"]) {
    assert.ok(!hidden.includes(field), `${field} is still hidden from the person`);
    assert.ok(refs.start.inputs.some((i) => i.title === field), `the start form does not carry ${field}`);
  }
});

// ---------------------------------------------------------------------------
// (12) the dispatch primitives declared as consumed
// ---------------------------------------------------------------------------

test("(12) the primitives this agent dispatches with are declared as consumed", () => {
  const declared = new Set((pkg.cinatra.consumes ?? []).map((c) => c.primitive));
  for (const primitive of ["agent_list", "agent_run", "agent_run_get"]) {
    assert.ok(declared.has(primitive), `${primitive} is used but not declared as consumed`);
  }
});

test("(12) every primitive the flow reaches for is declared as consumed", () => {
  const declared = new Set((pkg.cinatra.consumes ?? []).map((c) => c.primitive));
  const body = JSON.stringify(oas);
  for (const primitive of ["crm_account_get", "crm_list_create", "crm_list_member_add", "agent_list", "agent_run", "agent_run_get"]) {
    if (body.includes(primitive)) assert.ok(declared.has(primitive), `${primitive} is reached for but not declared`);
  }
});

// The three CRM tools the agent requires are registered by the CRM connector
// pack. Without an install-blocking edge to it the agent installs and boots
// without its tools and fails at the step that needs them (cinatra#4874).
test("(12) the CRM connector that registers the required CRM tools is a required runtime dependency", () => {
  const crmTools = ["crm_account_get", "crm_list_create", "crm_list_member_add"];
  for (const tool of crmTools) {
    const use = (pkg.cinatra.consumes ?? []).find((c) => c.primitive === tool);
    assert.ok(use, `${tool} is no longer consumed; drop the CRM connector edge with it`);
    assert.equal(use.requirement, "required", tool);
  }
  const edges = (pkg.cinatra.dependencies ?? []).filter((d) => d.packageName === "@cinatra-ai/crm-connector");
  assert.equal(edges.length, 1, "the CRM connector must be declared exactly once");
  const [edge] = edges;
  assert.equal(edge.kind, "connector");
  assert.equal(edge.edgeType, "runtime");
  assert.equal(edge.requirement, "required");
  assert.equal(edge.versionConstraint.kind, "semver-range");
  assert.match(edge.versionConstraint.range, /^\^0\.1\.\d+$/);
});

// ---------------------------------------------------------------------------
// (19) a plain-language ending on an empty or failed curation
// ---------------------------------------------------------------------------

test("(19) an empty or failed curation ends in plain language", () => {
  const summary = refs.curation_summary;
  assert.ok(summary, "the run has no closing statement");
  assert.equal(summary.component_type, "OutputMessageNode");
  assert.ok(hasEdge("create", "curation_summary") && hasEdge("curation_summary", "end"));
  assert.match(summary.message, /nothing|no one|no members/i, "an empty curation has no plain-language ending");
  assert.match(summary.message, /could not|failed/i, "a failed curation has no plain-language ending");
});

// ---------------------------------------------------------------------------
// (cinatra#3736) the scrape dispatch hands the scraper every input it requires
// ---------------------------------------------------------------------------

// The scraper's own StartNode names these inputs as required. A child run
// dispatched without one of them stops at a setup question nobody answers.
const SCRAPER_REQUIRED_INPUTS = ["seedUrls", "outputSchemaSource", "instructions"];

test("(cinatra#3736) the scrape dispatch hands the scraper every input it requires", () => {
  const system = refs.collect.data.system;
  const missing = SCRAPER_REQUIRED_INPUTS.filter((key) => !system.includes(key));
  assert.deepEqual(missing, [], "the scrape dispatch leaves out an input the scraper requires");
  assert.match(system, /@cinatra-ai\/web-scrape-agent/, "the dispatch sentence does not name the scraper");
  assert.match(
    system,
    /outputSchemaSource as an empty object \{\} because the approved schema is handed over directly in outputSchema/,
    "the schema source is not handed over as an empty object beside the approved schema",
  );
  assert.ok(
    (pkg.cinatra.dependencies ?? []).some((d) => d.packageName === "@cinatra-ai/web-scrape-agent" && d.kind === "agent"),
    "the scraper is not declared as a dependency of this agent",
  );
});
