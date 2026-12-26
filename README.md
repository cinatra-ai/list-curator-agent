# List Curator Agent

Turn a natural-language ask like "Y Combinator W24 batch — get founder contacts" into a clean, reviewed CRM list. The agent proposes seed sources and a scrape plan, pauses for your approval (Gate 1), runs web scraping and company/contact discovery, then pauses again for a final review (Gate 2) before creating the list and adding members.

**Install and configure:** publish to your Cinatra marketplace and install from the Extensions hub. Child agents are resolved at run time — no extra credentials needed beyond a connected workspace. Required input: `intent` (plain-language description). Optional: `seedUrls`, `targetMemberType` (`"contact"` or `"account"`, default `"contact"`), `listName`. Passing `"mixed"` as `targetMemberType` returns an error envelope immediately.

**Review the plan**

Edit seed pages (one address per line, 1900 characters, line breaks included) and scrape instructions (2000 characters). The read-only plan and schema each allow 2000 characters. All limits count UTF-16 units. Send a cut proposal back for revision with a note.

**Review the list**

At both reviews, empty or whitespace-only edits keep the text shown. Check the members and edit the list name before approving creation. If the proposed name exceeds 2000 characters, enter a shorter one.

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
