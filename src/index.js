// Forge resolver functions for the "Reality Check" Rovo agent.
//
// This file exports the functions that back the agent's ACTIONS (declared in
// manifest.yml). When the Rovo agent decides to run an action, Forge invokes
// the matching function here and passes it a `payload` object containing the
// action inputs.

// The Forge API client lets us call Atlassian product REST APIs (here, Jira).
// We use `api.asUser()` so the request runs with the permissions of the person
// talking to the agent — Forge then enforces their authorization automatically.
import api, { route } from '@forge/api';

/**
 * SHARED drift logic used by BOTH the Rovo action (detectDrift) and the Jira
 * global page resolver (getDrift). Keeping it in one place means the agent and
 * the UI always agree on what "drift" means and how severity is computed.
 *
 * "Drift" = an issue whose STATUS CATEGORY is Done (looks finished) but which
 * has NO RESOLUTION set (was never actually closed).
 *
 * @param {string} [projectKey='ALL'] - a project key to scope to, or ALL
 * @returns {Promise<Array>} drift findings, most-severe (longest limbo) first
 */
export async function getDriftItems(projectKey = 'ALL') {
  const key = String(projectKey ?? 'ALL').trim().toUpperCase();

  // statusCategory = Done AND resolution is empty, optionally scoped to a project.
  // ORDER BY updated ASC surfaces the longest-languishing items first.
  const projectClause = key && key !== 'ALL' ? `project = "${key}" AND ` : '';
  const driftJql = `${projectClause}statusCategory = Done AND resolution IS EMPTY ORDER BY updated ASC`;

  const response = await api.asUser().requestJira(
    route`/rest/api/3/search/jql?jql=${driftJql}&maxResults=25&fields=summary,status,assignee,updated,statuscategorychangedate`,
    { headers: { Accept: 'application/json' } }
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Drift search failed (${response.status}): ${body}`);
  }

  const data = await response.json();
  const now = Date.now();

  return (data.issues || []).map((issue) => {
    // How long has this issue sat "done but open"? Prefer the status-change date,
    // fall back to last updated.
    const since = issue.fields?.statuscategorychangedate || issue.fields?.updated;
    const daysInLimbo = since
      ? Math.floor((now - new Date(since).getTime()) / (1000 * 60 * 60 * 24))
      : null;

    // Explainable severity bands based on how long the drift has lasted.
    let severity = 'low';
    if (daysInLimbo !== null && daysInLimbo >= 30) severity = 'high';
    else if (daysInLimbo !== null && daysInLimbo >= 7) severity = 'medium';

    const statusName = issue.fields?.status?.name ?? 'Unknown';
    return {
      key: issue.key,
      summary: issue.fields?.summary ?? '(no summary)',
      status: statusName,
      reason: `Status "${statusName}" is in the Done category but the issue has no resolution set.`,
      assignee: issue.fields?.assignee?.displayName ?? 'Unassigned',
      daysInLimbo,
      severity,
    };
  });
}

/**
 * ACTION 1 (kept from the template): log a message to the Forge logs.
 * Handy for quick end-to-end tests of the agent → action → function loop.
 */
export function messageLogger(payload) {
  console.log(`Logging message: ${payload.message}`);
}

/**
 * ACTION 2 (new): find work items whose status may be "out of sync" — the raw
 * material for Reality Check's drift/staleness detection.
 *
 * It runs two JQL searches against Jira:
 *   - recently RESOLVED issues (candidates for "done but upstream not updated")
 *   - STALE open issues not touched in a while (candidates for "forgotten work")
 *
 * It returns a compact, structured summary. The AGENT (not this code) then
 * explains the results to the user in natural language using its prompt.
 *
 * @param {object} payload - action inputs from the agent
 * @param {number} [payload.staleDays=14] - how many days of no update counts as "stale"
 * @returns {Promise<object>} a summary object the agent can reason over
 */
export async function findWorkStatus(payload) {
  // Default to 14 days of inactivity = "stale" unless the user specifies otherwise.
  // Number(...) guards against the agent passing the value as a string.
  const staleDays = Number(payload?.staleDays) > 0 ? Number(payload.staleDays) : 14;

  // JQL = Jira Query Language. These two queries define our two signals.
  // We cap each with a small `maxResults` so the agent gets a digestible set,
  // and only ask for the fields we actually need (keeps the response small).
  const recentlyResolvedJql = 'resolution IS NOT EMPTY AND resolutiondate >= -7d ORDER BY resolutiondate DESC';
  const staleOpenJql = `resolution IS EMPTY AND updated <= -${staleDays}d ORDER BY updated ASC`;

  // Helper that runs one JQL search and returns a trimmed list of issues.
  // Declared inline so it closes over nothing surprising and stays easy to read.
  async function runSearch(jql) {
    // The modern Jira Cloud issue-search endpoint. We pass JQL + the fields we want.
    const response = await api.asUser().requestJira(
      route`/rest/api/3/search/jql?jql=${jql}&maxResults=10&fields=summary,status,assignee,updated,resolutiondate`,
      { headers: { Accept: 'application/json' } }
    );

    // Any non-2xx is worth surfacing clearly rather than failing silently.
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Jira search failed (${response.status}): ${body}`);
    }

    const data = await response.json();

    // Map Jira's verbose issue shape down to just what the agent needs to reason.
    return (data.issues || []).map((issue) => ({
      key: issue.key,
      summary: issue.fields?.summary ?? '(no summary)',
      status: issue.fields?.status?.name ?? 'Unknown',
      assignee: issue.fields?.assignee?.displayName ?? 'Unassigned',
      updated: issue.fields?.updated ?? null,
      resolutionDate: issue.fields?.resolutiondate ?? null,
    }));
  }

  // Run both searches. We catch errors per-query so one failing doesn't hide the other.
  const [recentlyResolved, staleOpen] = await Promise.all([
    runSearch(recentlyResolvedJql).catch((e) => ({ error: e.message })),
    runSearch(staleOpenJql).catch((e) => ({ error: e.message })),
  ]);

  // Log a one-line summary so we can confirm server-side that the action fired
  // (this is how we verify the probe in `forge logs`).
  const resolvedCount = Array.isArray(recentlyResolved) ? recentlyResolved.length : 'err';
  const staleCount = Array.isArray(staleOpen) ? staleOpen.length : 'err';
  console.log(`findWorkStatus: resolved(7d)=${resolvedCount}, stale(>${staleDays}d)=${staleCount}`);

  // Return structured data. The agent receives this and narrates it to the user.
  return {
    staleDays,
    recentlyResolved,
    staleOpen,
  };
}

/**
 * ACTION 3 (M3 — the heart of "Reality Check"): DETECT DRIFT deterministically.
 *
 * "Drift" = the reported status and the real state disagree. The clearest,
 * most robust signal is an issue whose STATUS CATEGORY is "Done" (so it *looks*
 * finished on the board) but which has NO RESOLUTION set (so it was never
 * actually closed out). This is the "Purchased but still open" case — work that
 * is done in spirit but someone forgot to formally resolve it, which is exactly
 * what frustrates managers.
 *
 * Why status CATEGORY and not status NAME? Every Jira status belongs to one of
 * three categories — To Do (new), In Progress (indeterminate), Done (done).
 * Checking the category is project-agnostic: it works whether the "done-like"
 * status is called Done, Closed, Purchased, Shipped, etc. Matching on names
 * would break the moment a project renames its workflow.
 *
 * Unlike the agent merely *guessing* this from a list, this action makes the
 * finding explicit and assigns a severity, so the result is reliable and ready
 * for a UI table later.
 *
 * @returns {Promise<object>} { count, drift: [...] } sorted most-severe first
 */
export async function detectDrift(payload) {
  // Delegate to the shared helper so the agent and the UI page stay in sync.
  const drift = await getDriftItems(payload?.projectKey);

  console.log(`detectDrift: driftItems=${drift.length}`);

  return {
    count: drift.length,
    drift,
  };
}

/**
 * ACTION 4 (flexible): run an arbitrary JQL query the agent constructs.
 *
 * This is the "ask me anything about your work" capability. The agent turns a
 * natural-language question ("issues reported by me", "bugs in PLAT assigned to
 * Alana") into a JQL string and passes it here. We run it read-only and return a
 * trimmed list.
 *
 * SAFETY NOTES:
 * - `read:jira-work` is a READ scope, so even a bad query can only read, never
 *   modify data.
 * - We never throw on a bad query; instead we return a friendly `error` string
 *   so the agent can tell the user "that query wasn't valid" and try again.
 * - We cap results with maxResults so a broad query can't flood the response.
 *
 * @param {object} payload
 * @param {string} payload.jql - the JQL query the agent built
 * @returns {Promise<object>} { jql, count, issues } or { jql, error }
 */
export async function searchWork(payload) {
  // Guard against an empty/garbage input from the agent.
  const jql = String(payload?.jql ?? '').trim();
  if (!jql) {
    return { jql, error: 'No JQL query was provided. Describe what you want to find.' };
  }

  const response = await api.asUser().requestJira(
    route`/rest/api/3/search/jql?jql=${jql}&maxResults=15&fields=summary,status,assignee,reporter,updated`,
    { headers: { Accept: 'application/json' } }
  );

  // Instead of throwing, surface a clear error the agent can relay and recover from.
  if (!response.ok) {
    const body = await response.text();
    console.log(`searchWork: failed (${response.status}) for jql="${jql}"`);
    return {
      jql,
      error: `Jira rejected that query (${response.status}). The JQL may be invalid: ${body.slice(0, 200)}`,
    };
  }

  const data = await response.json();

  const issues = (data.issues || []).map((issue) => ({
    key: issue.key,
    summary: issue.fields?.summary ?? '(no summary)',
    status: issue.fields?.status?.name ?? 'Unknown',
    assignee: issue.fields?.assignee?.displayName ?? 'Unassigned',
    reporter: issue.fields?.reporter?.displayName ?? 'Unknown',
    updated: issue.fields?.updated ?? null,
  }));

  console.log(`searchWork: jql="${jql}" -> ${issues.length} issues`);

  return {
    jql,
    count: issues.length,
    issues,
  };
}

/**
 * SHARED "fix" logic (M5): action a drifted issue and stamp attribution.
 *
 * Steps, each resilient so one failure does not abort the others:
 *   1. Find out WHO is doing this (the current user) for the attribution stamp.
 *   2. Add an attribution COMMENT to the issue — the visible "signature" that
 *      records who actioned it and when. This always works and is the core of
 *      the accountability idea.
 *   3. ATTEMPT to transition the issue to a resolved state, IF the project's
 *      workflow offers such a transition. Many workflows differ, so we look for
 *      a transition whose target status is in the Done category, and report
 *      honestly if none exists rather than failing.
 *
 * Requires the `write:jira-work` scope (comments + transitions are writes).
 *
 * @param {string} issueKey - e.g. "PROC-44"
 * @returns {Promise<object>} a structured result describing what happened
 */
export async function fixDriftItem(issueKey) {
  const key = String(issueKey ?? '').trim();
  if (!key) return { ok: false, error: 'No issue key provided.' };

  const result = { key, commented: false, transitioned: false, notes: [] };

  // --- Step 1: who is doing this? ---
  let actor = 'a Reality Check user';
  try {
    const meRes = await api.asUser().requestJira(route`/rest/api/3/myself`, {
      headers: { Accept: 'application/json' },
    });
    if (meRes.ok) {
      const me = await meRes.json();
      actor = me.displayName || actor;
    }
  } catch (e) {
    result.notes.push(`Could not read current user: ${e.message}`);
  }

  const stampDate = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  const stampText = `Actioned via Reality Check by ${actor} on ${stampDate}. This item was in a Done-category status but had no resolution set (status drift).`;

  // --- Step 2: add the attribution comment (ADF document body) ---
  try {
    const commentRes = await api.asUser().requestJira(route`/rest/api/3/issue/${key}/comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        body: {
          type: 'doc',
          version: 1,
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: stampText }] },
          ],
        },
      }),
    });
    if (commentRes.ok) {
      result.commented = true;
    } else {
      result.notes.push(`Comment failed (${commentRes.status}).`);
    }
  } catch (e) {
    result.notes.push(`Comment error: ${e.message}`);
  }

  // --- Step 3: attempt a resolving transition, if the workflow has one ---
  try {
    const transRes = await api.asUser().requestJira(route`/rest/api/3/issue/${key}/transitions`, {
      headers: { Accept: 'application/json' },
    });
    if (transRes.ok) {
      const { transitions = [] } = await transRes.json();
      // Prefer a transition whose destination status is in the Done category.
      const done = transitions.find((t) => t.to?.statusCategory?.key === 'done');
      if (done) {
        const doRes = await api.asUser().requestJira(route`/rest/api/3/issue/${key}/transitions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ transition: { id: done.id } }),
        });
        if (doRes.ok || doRes.status === 204) {
          result.transitioned = true;
          result.transitionName = done.name;
        } else {
          result.notes.push(`Transition "${done.name}" failed (${doRes.status}).`);
        }
      } else {
        result.notes.push('No Done-category transition available in this workflow.');
      }
    } else {
      result.notes.push(`Could not read transitions (${transRes.status}).`);
    }
  } catch (e) {
    result.notes.push(`Transition error: ${e.message}`);
  }

  result.ok = result.commented || result.transitioned;
  result.actor = actor;
  console.log(`fixDriftItem: ${key} commented=${result.commented} transitioned=${result.transitioned} notes=${result.notes.length}`);
  return result;
}

/**
 * TEAMWORK GRAPH integration: fetch space -> work item relationships.
 *
 * This uses Atlassian's Teamwork Graph (not the Jira REST API) to traverse a
 * GRAPH RELATIONSHIP — which space (project area) each work item belongs to.
 * This is cross-entity context the graph models natively.
 *
 * New Forge apps cannot send raw Cypher; instead we call a PERSISTED query
 * (registered in the TWG Query Builder) by its `queryKey`, via the GraphQL
 * `customQuery` wrapper. The persisted Cypher is:
 *   MATCH (space:JiraSpace)-[:jira_space_has_jira_work_item]->(issue:JiraWorkItem)
 *   RETURN space, issue LIMIT 25
 *
 * Requires scopes read:graph:space:jira and read:graph:issue:jira.
 */
// Paste the queryKey returned by "Save query" in the TWG Query Builder here:
const SPACE_WORKITEM_QUERY_KEY = 'fa8a4411-c70b-405b-aebc-ef9783382fc2';

export async function getSpaceWorkItems() {
  // The GraphQL wrapper that invokes a persisted Cypher query by key.
  // We request readable fields via typed fragments so the result is
  // human-friendly (work item key/summary, space name) instead of raw IDs.
  const graphqlQuery = `
    query realitycheck_spaceworkitems($queryKey: String!, $queryParams: CypherRequestParams) {
      customQuery(queryKey: $queryKey, queryParams: $queryParams, first: 25) {
        edges {
          node {
            columns {
              key
              value {
                ... on CypherQueryResultNode {
                  id
                  data {
                    __typename
                    ... on JiraWorkItem { key summary webUrl }
                    ... on JiraSpace { name }
                  }
                }
              }
            }
          }
        }
      }
    }
  `;

  try {
    const response = await api.asUser().requestTeamworkGraph(
      graphqlQuery,
      { queryKey: SPACE_WORKITEM_QUERY_KEY, queryParams: {} }
    );
    const json = await response.json();

    if (json?.errors) {
      console.log(`getSpaceWorkItems ERRORS: ${JSON.stringify(json.errors).slice(0, 500)}`);
    }

    const edges = json?.data?.customQuery?.edges ?? [];

    // Flatten each edge's columns into a tidy { workItem, space } pair.
    // The persisted Cypher returns two columns: "space" and "issue".
    const pairs = edges.map((edge) => {
      const result = { workItem: null, space: null };
      for (const col of edge?.node?.columns ?? []) {
        const data = col?.value?.data;
        if (!data) continue;
        if (data.__typename === 'JiraWorkItem') {
          result.workItem = { key: data.key, summary: data.summary, url: data.webUrl };
        } else if (data.__typename === 'JiraSpace') {
          result.space = { name: data.name };
        }
      }
      return result;
    });

    console.log(`getSpaceWorkItems: ${edges.length} rows (errors=${json?.errors ? 'yes' : 'no'})`);
    return { count: pairs.length, pairs, errors: json?.errors ?? null };
  } catch (e) {
    console.log(`getSpaceWorkItems error: ${e.message}`);
    return { count: 0, pairs: [], error: e.message };
  }
}

/**
 * Rovo action wrapper for getSpaceWorkItems (ignores the dummy input).
 */
export async function spaceContext() {
  return getSpaceWorkItems();
}




