# Reality Check

> Your Jira board is lying to you. Reality Check finds the work that looks done but was never closed, explains it, and fixes it with an attributed signature.

A [Forge](https://developer.atlassian.com/platform/forge/) app for Jira, built for **Codegeist 2026**. It pairs a Rovo agent with a Jira dashboard to surface "phantom-done" work: issues sitting in a Done-category status that were never actually resolved, so they quietly skew every report.

## The problem

Someone finishes the work but forgets to close the ticket. The issue is marked *Purchased*, *Shipped*, or *Delivered*, but its resolution field is still empty, so Jira treats it as open. It does not look like a problem because it looks finished. It just throws off velocity, burndown, and every status report until someone notices.

## What it does

- **Detects drift.** Finds work items where `statusCategory = Done AND resolution IS EMPTY`, ranked by how long each has been stuck (high / medium / low severity). Keyed off the status *category*, so it works across any workflow regardless of column names.
- **Explains it.** A Rovo agent narrates the findings in plain language and flags what needs attention first.
- **Fixes it with a signature.** One click adds an attributed comment to the issue (who actioned it, when, and why) and resolves it through the workflow where possible.
- **Answers follow-ups.** A flexible JQL tool handles free-form questions like "what did I report?".
- **Adds context.** Traverses the Atlassian Teamwork Graph to connect each work item to the space it belongs to.
- **Shares its tools.** Exposes its actions as MCP tools for use in Rovo Studio.

## Architecture

| Piece | Module | Notes |
|-------|--------|-------|
| Agent | `rovo:agent` | Actions: `detect-drift`, `find-work-status`, `search-work`, `space-context` |
| MCP | `rovo:mcp` | Re-exposes the actions as MCP tools |
| Dashboard | `jira:globalPage` (UI Kit) | Sortable table of drift findings with a per-row "Fix & stamp" action |
| Detection / fix | Jira Cloud REST via `@forge/api` | JQL search, comment, workflow transition |
| Context | Teamwork Graph via `requestTeamworkGraph` | Persisted Cypher query |

The detection logic is deliberately deterministic code, not an LLM judgment call. The agent explains results the code has already found, so the findings are reliable and reproducible.

## Project layout

```
atapp/
  manifest.yml          Forge modules, actions, scopes
  src/
    index.js            Rovo action handlers + shared drift/graph logic
    resolvers.js        Backend resolver for the Jira global page
    frontend/index.jsx  UI Kit dashboard (DynamicTable + Fix & stamp)
```

## Running it locally

Requires the [Forge CLI](https://developer.atlassian.com/platform/forge/getting-started/) and a free Atlassian Cloud developer site.

```bash
npm install
forge deploy
forge install --upgrade --site <your-site>.atlassian.net --product Jira
```

Open **Apps → Reality Check** in Jira for the dashboard, or chat with the **Reality Check** agent in Rovo.

### Scopes

```
read:jira-work, write:jira-work, read:jira-user,
read:graph:project:jira, read:graph:issue:jira
```

### Teamwork Graph note

The space-context feature calls a persisted Cypher query registered in the [TWG Query Builder](https://teamwork-graph.atlassian.com/query-builder). The `queryKey` in `src/index.js` points at that saved query; re-register the query on your own site to get a key for your environment.

## Built with

Atlassian Forge, Rovo (agent + MCP), Jira Cloud REST, Teamwork Graph, UI Kit (`@forge/react`), JavaScript.
