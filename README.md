# List Curator Agent

Describe the accounts or contacts you want in a CRM list. Review the scrape plan at Gate 1 and the collected list at Gate 2 before creating it.

Before showing a value, the agent removes characters that draw nothing of their own. It uses the cleaned value when you approve.

**Install and configure:** publish to your Cinatra marketplace and install from the Extensions hub. Child agents are resolved at run time — no extra credentials needed beyond a connected workspace. Required input: `intent` (plain-language description). Optional: `seedUrls`, `targetMemberType` (`"contact"` or `"account"`, default `"contact"`), `listName`. Passing `"mixed"` as `targetMemberType` returns an error envelope immediately.

**Usage example:** set `intent` to `"Series A AI startups in Europe — get founder contacts"`. At Gate 1 review the plan, seeds and schema; revise with a note. At Gate 2 review the member list; on approval the agent creates the list and tries to add each member. Outputs: `listId`, `memberCount`, `accountsCreated`, `contactsCreated`, `failures[]`, `summary`.

**Development:** run `node extension-kind-gate.mjs --package-root .` to validate the manifest and README. Orchestration logic: the declared `@cinatra-ai/list-curation-skill`; flow definition: `cinatra/oas.json`.

**Troubleshooting:** per-row errors go to `failures[]`; the run goes on. A reject ends the run and creates no list; a revise reruns `propose` at Gate 1, `collect` at Gate 2. `stage: "crm-list-create"` means list creation failed; `listId` is empty.

## Works with

- Cinatra platform (agent runtime, MCP tool injection, review forms)
- `@cinatra-ai/web-scrape-agent` — crawls seed URLs and extracts structured rows
- `@cinatra-ai/company-discovery-agent` — resolves rows into CRM account records
- `@cinatra-ai/contact-discovery-agent` — finds contacts for each discovered account

## Capabilities

- Derive seed URLs and a scrape plan from a plain-language intent, with operator review at Gate 1
- Run web scraping and company discovery end to end in best-effort mode
- Run contact discovery per account when `targetMemberType` is `"contact"`
- Present the assembled member list for operator approval at Gate 2 before list creation and member adds
- Create a typed CRM list (`"account"` or `"contact"`) and try to add each approved member
- Surface per-row failures in the response envelope; the run goes on
