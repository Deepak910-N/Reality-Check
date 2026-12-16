// Frontend for the "Reality Check" Jira global page, built with Forge UI Kit.
//
// IMPORTANT: Only components from @forge/react may be used here. Standard HTML
// elements (div, span, strong, etc.) and the regular `react` package are NOT
// supported by UI Kit and would break rendering. Use DynamicTable, never Table.

import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Text,
  Heading,
  Box,
  Stack,
  Inline,
  Lozenge,
  Spinner,
  DynamicTable,
  SectionMessage,
  Button,
  LoadingButton,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// Map our severity strings to Lozenge "appearance" colours.
// removed = red (high), moved = yellow (medium), default = grey (low).
const SEVERITY_APPEARANCE = {
  high: 'removed',
  medium: 'moved',
  low: 'default',
};

// Column definitions for the DynamicTable. `key` links a head to each row cell.
// Kept deliberately lean so the Action column is always visible without
// horizontal scrolling. (Status is omitted — by definition every row here is in
// a Done-category status, so it carries no information.)
const head = {
  cells: [
    { key: 'key', content: 'Key', isSortable: true },
    { key: 'summary', content: 'Summary', isSortable: true },
    { key: 'assignee', content: 'Assignee', isSortable: true },
    { key: 'daysInLimbo', content: 'Days', isSortable: true },
    { key: 'severity', content: 'Severity' },
    { key: 'action', content: 'Action' },
  ],
};

const App = () => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [drift, setDrift] = useState([]);
  // Per-issue UI state: which rows are being fixed, and the outcome message.
  const [fixing, setFixing] = useState({}); // { [key]: true }
  const [fixed, setFixed] = useState({}); // { [key]: 'message' }

  // Load drift data from the backend resolver on mount (and on manual refresh).
  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await invoke('getDrift', { projectKey: 'ALL' });
      setDrift(result?.drift ?? []);
    } catch (e) {
      setError(e.message ?? 'Failed to load drift data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  // Fix one drifted issue: add attribution comment + attempt resolve.
  const fix = async (key) => {
    setFixing((f) => ({ ...f, [key]: true }));
    try {
      const res = await invoke('fixDrift', { issueKey: key });
      // Build a short human-readable outcome from the structured result.
      const parts = [];
      if (res?.commented) parts.push('comment added');
      if (res?.transitioned) parts.push(`resolved (${res.transitionName})`);
      const msg = parts.length ? `Done: ${parts.join(', ')}.` : 'No change applied.';
      setFixed((d) => ({ ...d, [key]: msg }));
    } catch (e) {
      setFixed((d) => ({ ...d, [key]: `Error: ${e.message}` }));
    } finally {
      setFixing((f) => ({ ...f, [key]: false }));
    }
  };

  // Turn one drift finding into a DynamicTable row (closure over fix/fixing/fixed).
  const toRow = (item) => ({
    key: item.key,
    cells: [
      { key: item.key, content: item.key },
      { content: item.summary },
      { content: item.assignee },
      { key: item.daysInLimbo ?? 0, content: String(item.daysInLimbo ?? '—') },
      {
        content: (
          <Lozenge appearance={SEVERITY_APPEARANCE[item.severity] ?? 'default'}>
            {item.severity}
          </Lozenge>
        ),
      },
      {
        content: fixed[item.key] ? (
          <Text>{fixed[item.key]}</Text>
        ) : (
          <LoadingButton
            appearance="primary"
            spacing="compact"
            isLoading={!!fixing[item.key]}
            onClick={() => fix(item.key)}
          >
            Fix &amp; stamp
          </LoadingButton>
        ),
      },
    ],
  });

  return (
    <Box padding="space.300">
      <Stack space="space.200">
        <Heading as="h1">Reality Check — status drift</Heading>
        <Text>
          Work items that look finished (a Done-category status) but were never
          resolved. These silently skew reporting until someone closes them.
          "Fix &amp; stamp" adds an attribution comment and resolves the item.
        </Text>

        <Inline space="space.100" alignBlock="center">
          <Button appearance="default" onClick={load} isDisabled={loading}>
            Refresh
          </Button>
          {!loading && !error ? (
            <Text>
              {drift.length} drifted {drift.length === 1 ? 'item' : 'items'} found
            </Text>
          ) : null}
        </Inline>

        {loading ? <Spinner size="large" label="Scanning for drift…" /> : null}

        {error ? (
          <SectionMessage appearance="error" title="Could not load drift">
            <Text>{error}</Text>
          </SectionMessage>
        ) : null}

        {!loading && !error && drift.length === 0 ? (
          <SectionMessage appearance="confirmation" title="No drift detected">
            <Text>Every done-looking item has a resolution set. Nice and tidy.</Text>
          </SectionMessage>
        ) : null}

        {!loading && !error && drift.length > 0 ? (
          <DynamicTable
            head={head}
            rows={drift.map(toRow)}
            rowsPerPage={10}
            defaultSortKey="daysInLimbo"
            defaultSortOrder="DESC"
          />
        ) : null}
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
