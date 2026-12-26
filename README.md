# List Curator Agent

Build a CRM list from a plain-language request. Review the scrape plan before collection and the members before list creation.

**Install and configure:** Publish to your Cinatra marketplace and install from the Extensions hub. Child agents need no extra credentials beyond a connected workspace. Provide `intent`. Optional inputs are `seedUrls`, `listName` and `targetMemberType` (`"contact"` by default or `"account"`). `"mixed"` returns an error.

**Usage example:** Set `intent` to `"Find founders of European Series A AI startups"`. At Gate 1, edit seed pages (one address per line), scrape schema (one JSON object with unique keys) and instructions. Invalid schemas reopen the review with an explanation and any edits the form can show. Approve to collect. At Gate 2, review members and edit the list name before approving.

Clearing a form field keeps the proposed value. Seed pages and members each have a 1900-character budget. Schema, instructions and list name each have 2000. Truncated reviews block approval. Revise to request shorter text or fewer members.

The run returns `listId`, `memberCount`, `accountsCreated`, `contactsCreated`, `failures[]`, `summary`.

**Development:** Run `node extension-kind-gate.mjs --package-root .` to validate the manifest and README. `@cinatra-ai/list-curation-skill` orchestrates the flow in `cinatra/oas.json`.

**Troubleshooting:** Rejection ends the run without a list. Revision reruns `propose` at Gate 1 or `collect` at Gate 2. `stage: "crm-list-create"` means creation failed and `listId` is empty.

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
- Surface per-row failures in the response and continue
