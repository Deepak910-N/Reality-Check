# Privacy Policy — Reality Check

_Last updated: December 2026_

Reality Check is a Forge app built for the Codegeist 2026 hackathon. This policy explains what data it touches and what it does not.

## Data the app accesses

Reality Check runs entirely on Atlassian Forge and acts on your behalf:

- It reads Jira work items, statuses, and users through the Jira REST API, using **your own permissions** (`asUser`). It can only see what you can already see in Jira.
- It reads work item and space relationships from the Atlassian Teamwork Graph (read-only).
- When you explicitly click **Fix & stamp** on an item, it writes one comment to that Jira issue (an attribution note) and attempts a workflow transition. It never writes anything you did not trigger.

## Data the app stores

**None.** Reality Check does not store, cache, or transmit any personal data to any external system. It holds no database of its own. Every piece of information is fetched live from Atlassian when you use the app and is discarded once the request completes. All processing happens inside Atlassian's Forge platform.

## Third parties

Reality Check sends no data to any third party. It communicates only with Atlassian's own APIs (Jira, Rovo, and the Teamwork Graph) within the Forge environment.

## Your control

Uninstalling the app immediately removes its access to your site. Because the app stores nothing, there is no retained data to delete.

## Contact

Questions about this app or its handling of data: deepakrohit910@gmail.com
