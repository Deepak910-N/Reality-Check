// Backend resolver for the "Reality Check" Jira global page.
//
// A resolver exposes named functions that the UI Kit frontend can call via
// `invoke(...)` from @forge/bridge. Here we expose a single `getDrift` function
// that returns the drift findings for the page's table.

import Resolver from '@forge/resolver';
// Reuse the SAME drift logic the Rovo agent uses, so the page and the agent
// never disagree about what counts as drift.
import { getDriftItems, fixDriftItem, getSpaceWorkItems } from './index';

const resolver = new Resolver();

// The frontend calls invoke('getDrift', { projectKey }) to fetch the table data.
// `req.payload` carries any arguments the frontend passed.
resolver.define('getDrift', async (req) => {
  const projectKey = req?.payload?.projectKey ?? 'ALL';
  const drift = await getDriftItems(projectKey);
  console.log(`page getDrift: ${drift.length} items (project=${projectKey})`);
  return { count: drift.length, drift };
});

// The frontend calls invoke('fixDrift', { issueKey }) when the user clicks the
// per-row "Fix" button. This WRITES to Jira (comment + attempt resolve).
resolver.define('fixDrift', async (req) => {
  const issueKey = req?.payload?.issueKey;
  return fixDriftItem(issueKey);
});

// The frontend calls invoke('getSpaceWorkItems') to fetch the Teamwork Graph
// space -> work item relationships (cross-entity context from the graph).
resolver.define('getSpaceWorkItems', async () => {
  return getSpaceWorkItems();
});

// Forge needs the resolver's request handler as the function export.
export const handler = resolver.getDefinitions();
