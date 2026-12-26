# List Curator Agent

Build a CRM list from a plain-language request. Review the scrape plan before collection and the members before list creation.

**Install and configure:** Publish to your Cinatra marketplace and install from the Extensions hub. Child agents need no extra credentials beyond a connected workspace. Provide `intent`. Optional inputs are `seedUrls`, `listName` and `targetMemberType` (`"contact"` by default or `"account"`). `"mixed"` returns an error.

**Usage example:** Set `intent` to `"Find founders of European Series A AI startups"`. At Gate 1, edit seed pages (one address per line), scrape schema (one JSON object with unique keys) and instructions. Approve to collect. At Gate 2, review members and edit the collected name (or the run name if none was collected).

Clearing a field keeps the text shown, including edits after a refused approval. Limits count UTF-16 units. Revise if seed pages or members exceed 1900 units or schema or instructions exceed 2000. A name over 2000 leaves the field empty. Enter a shorter name to approve.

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
