# List Curator Agent

Turn a request like "Y Combinator W24 batch — get founder contacts" into a CRM list. Review the scrape plan before discovery, then review the members before list creation.

**Install and configure:** publish to your Cinatra marketplace and install from the Extensions hub. Child agents are resolved at run time — no extra credentials needed beyond a connected workspace. Required input: `intent` (plain-language description). Optional: `seedUrls`, `targetMemberType` (`"contact"` or `"account"`, default `"contact"`), `listName`. Passing `"mixed"` as `targetMemberType` returns an error envelope immediately.

**Review the plan**

Before review, characters that draw nothing of their own are removed from the proposal and list name. A joined emoji splits into its parts. The run uses what you approve as shown. To request changes, send the plan back with a note. If the proposal is too long to show in full, ask for a shorter version or reject the run.

**Review the list**

A blank or omitted list name keeps the last name shown, including edits after a refusal. Edits are cleaned the same way. Cleaned names over 2000 UTF-16 units are refused and leave the name unchanged. Check the members and edit the list name before approving creation. If the proposed name exceeds 2000 UTF-16 units, enter a shorter one.

**Development:** run `node extension-kind-gate.mjs --package-root .` to validate the manifest and README. Orchestration logic: the declared `@cinatra-ai/list-curation-skill`; flow definition: `cinatra/oas.json`.

**Troubleshooting:** per-row errors go to `failures[]`; the run goes on. A reject ends the run and creates no list; a revise reruns `propose` at Gate 1, `collect` at Gate 2. `stage: "crm-list-create"` means list creation failed; `listId` is empty.

## Works with

- Cinatra platform (agent runtime, MCP tool injection, review forms)
- `@cinatra-ai/web-scrape-agent` — crawls seed URLs and extracts structured rows
- `@cinatra-ai/company-discovery-agent` — resolves rows into CRM account records
- `@cinatra-ai/contact-discovery-agent` — finds contacts for each discovered account

## Capabilities

- Run web scraping and company discovery end to end in best-effort mode
- Run contact discovery per account when `targetMemberType` is `"contact"`
- Create a typed CRM list (`"account"` or `"contact"`) and try to add each approved member
- Surface per-row failures in the response envelope; the run goes on
