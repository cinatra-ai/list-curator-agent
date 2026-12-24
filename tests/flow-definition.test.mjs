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
  const calls = Object.entries(refs).filter(([, c]) => c.component_type === "ApiNode");
  assert.deepEqual(calls.map(([id]) => id), ["propose", "collect", "create"]);
  for (const id of ["propose", "collect", "create"]) {
    const step = refs[id];
    assert.equal(step.id, id);
    assert.equal(step.url, "{{CINATRA_BASE_URL}}/api/llm-bridge");
    assert.equal(step.http_method, "POST");
    assert.equal(step.data.agent_id, "list-curator-agent");
    // The bridge finds the skill from the agent id; a path here would bypass that.
    assert.equal(step.data.skill_source_path, undefined);
  }
});

test("the start step asks for these inputs and declares the others as plumbing", () => {
  const { required, hidden } = refs.start.metadata.cinatra;
  assert.deepEqual(required, ["intent", "seedUrls", "targetMemberType", "listName"]);
  assert.deepEqual(hidden, ["cinatra_run_id"]);
  assert.deepEqual([...required, ...hidden].sort(), refs.start.inputs.map((i) => i.title).sort());
});

// An input in neither list is never asked for: the run starts with whatever the
// caller passed. A flow among another flow's components is read the same way.
test("no start step leaves an input in neither list", () => {
  const forgotten = [];
  const visit = (components, at) => {
    for (const [id, component] of Object.entries(components ?? {})) {
      if (component.component_type === "StartNode") {
        const lists = component.metadata?.cinatra ?? {};
        const named = new Set([...(lists.required ?? []), ...(lists.hidden ?? [])]);
        for (const input of component.inputs ?? []) {
          if (!named.has(input.title)) forgotten.push(at + id + ": " + input.title);
        }
      }
      if (component.component_type === "Flow") visit(component.$referenced_components, at + id + ".");
    }
  };
  visit(refs, "");
  assert.deepEqual(forgotten, []);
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
