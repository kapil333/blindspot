import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  Badge, Box, Button, DynamicTable, EmptyState, Heading, Inline, Link, Lozenge, SectionMessage,
  Select, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const SEVERITY = {
  high: { appearance: 'removed', label: 'High' },
  medium: { appearance: 'moved', label: 'Medium' },
  low: { appearance: 'default', label: 'Low' },
};

const cardStyle = xcss({
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'border.radius',
  padding: 'space.200',
  backgroundColor: 'elevation.surface',
});

// The basic layout has no page margin, so the app supplies its own.
const Page = ({ children }) => (
  <Box paddingInline="space.400" paddingBlock="space.300">{children}</Box>
);

const ago = (ms) => {
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
};

const FindingCard = ({ finding, checks, teamNames, baseUrl, onState }) => {
  const [open, setOpen] = useState(false);
  const sev = SEVERITY[finding.severity];
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          <Lozenge appearance={sev.appearance} isBold>{sev.label}</Lozenge>
          <Lozenge appearance="inprogress">{checks[finding.check]}</Lozenge>
          {finding.teams.map((t) => <Lozenge key={t}>{teamNames[t] || t}</Lozenge>)}
          {finding.state !== 'new' && <Lozenge appearance="success">{finding.state}</Lozenge>}
        </Inline>
        <Heading size="small">{finding.title}</Heading>
        <Text>{finding.explanation}</Text>
        {finding.owner && <Text>Suggested owner: {finding.owner.name}</Text>}
        {open && (
          <Stack space="space.050">
            <Text>Evidence:</Text>
            <Inline space="space.100" shouldWrap>
              {finding.evidence.map((k) => (
                <Link key={k} href={`${baseUrl}/browse/${k}`} openNewTab>{k}</Link>
              ))}
            </Inline>
          </Stack>
        )}
        <Inline space="space.100">
          <Button appearance="subtle" onClick={() => setOpen(!open)}>{open ? 'Hide evidence' : 'Show evidence'}</Button>
          {finding.state !== 'acknowledged' && (
            <Button appearance="subtle" onClick={() => onState(finding.id, 'acknowledged')}>Acknowledge</Button>
          )}
          {finding.state !== 'dismissed' && (
            <Button appearance="subtle" onClick={() => onState(finding.id, 'dismissed')}>Dismiss</Button>
          )}
          {finding.state !== 'new' && (
            <Button appearance="subtle" onClick={() => onState(finding.id, 'new')}>Reopen</Button>
          )}
        </Inline>
      </Stack>
    </Box>
  );
};

const App = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [checkFilter, setCheckFilter] = useState(null);
  const [teamFilter, setTeamFilter] = useState(null);
  const [stateFilter, setStateFilter] = useState({ label: 'Open', value: 'open' });

  const load = useCallback(async () => {
    try {
      setData(await invoke('getOverview'));
      setError(null);
    } catch (e) {
      setError(e.message || String(e));
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  // While a scan runs, poll its status and reload when it finishes.
  useEffect(() => {
    if (data?.status?.state !== 'running') return undefined;
    const timer = setInterval(async () => {
      const status = await invoke('getStatus');
      if (status.state !== 'running') load();
    }, 4000);
    return () => clearInterval(timer);
  }, [data?.status?.state, load]);

  const runScan = async () => {
    const status = await invoke('runScan');
    setData((d) => ({ ...d, status }));
  };

  const setState = async (id, state) => {
    await invoke('setFindingState', { id, state });
    setData((d) => ({ ...d, findings: d.findings.map((f) => (f.id === id ? { ...f, state } : f)) }));
  };

  const teamNames = useMemo(() => ({
    ...(data?.meta?.projectNames || {}),
    ...Object.fromEntries((data?.teams || []).map((t) => [t.key, t.name])),
  }), [data]);

  const filtered = useMemo(() => (data?.findings || [])
    .filter((f) => !checkFilter || f.check === checkFilter.value)
    .filter((f) => !teamFilter || f.teams.includes(teamFilter.value))
    .filter((f) => {
      if (stateFilter?.value === 'open') return f.state !== 'dismissed';
      return !stateFilter || f.state === stateFilter.value;
    }), [data, checkFilter, teamFilter, stateFilter]);

  if (error) return <Page><SectionMessage appearance="error" title="Blindspot could not load"><Text>{error}</Text></SectionMessage></Page>;
  if (!data) return <Page><Spinner size="large" label="Loading Blindspot" /></Page>;

  const running = data.status?.state === 'running';
  const header = (
    <Stack space="space.100">
      <Inline space="space.200" alignBlock="center">
        <Heading size="large">Blindspot</Heading>
        <Button appearance="primary" onClick={runScan} isDisabled={running}>
          {running ? 'Scanning…' : data.meta ? 'Scan now' : 'Run first scan'}
        </Button>
      </Inline>
      <Text>Problems that fall between teams, found in your Jira and Confluence activity.</Text>
    </Stack>
  );

  if (!data.meta) {
    return (
      <Page>
      <Stack space="space.300">
        {header}
        {running ? (
          <Inline space="space.100" alignBlock="center"><Spinner /><Text>Scanning recent Jira and Confluence activity. This usually takes under a minute.</Text></Inline>
        ) : (
          <EmptyState
            header="Find what nobody is watching"
            description="Blindspot reads recent work across your projects and flags overlapping work between teams, stalled work reported on track, cross-team blockers, single points of knowledge and work tied to no goal. You only ever see findings about work you can already open."
          />
        )}
        {data.status?.state === 'failed' && <SectionMessage appearance="error" title="The last scan failed"><Text>{data.status.error}</Text></SectionMessage>}
      </Stack>
      </Page>
    );
  }

  const bySeverity = (s) => filtered.filter((f) => f.severity === s).length;
  const checkOptions = Object.entries(data.checks).map(([value, label]) => ({ value, label }));
  const teamOptions = data.teams.map((t) => ({ value: t.key, label: t.name }));

  const teamRows = data.teams.map((t) => {
    const open = data.findings.filter((f) => f.teams.includes(t.key) && f.state !== 'dismissed');
    return {
      key: t.key,
      cells: [
        { key: 'name', content: <Text>{t.name}</Text> },
        { key: 'lead', content: <Text>{t.lead?.name || '—'}</Text> },
        { key: 'epics', content: <Text>{String(t.activeEpics)}</Text> },
        { key: 'recent', content: <Text>{String(t.recentIssues)}</Text> },
        { key: 'findings', content: open.length ? <Badge appearance="important">{open.length}</Badge> : <Text>0</Text> },
        { key: 'go', content: <Button appearance="link" onClick={() => setTeamFilter({ value: t.key, label: t.name })}>View findings</Button> },
      ],
    };
  });

  const countBy = (check) => data.findings.filter((f) => f.check === check && f.state !== 'dismissed').length;

  return (
    <Page>
    <Stack space="space.300">
      {header}
      <Inline space="space.200" alignBlock="center" shouldWrap>
        <Text>Last scan {ago(data.meta.finishedAt)}: scanned {data.meta.issues.toLocaleString('en-US')} issues{data.meta.pages != null ? ` and ${data.meta.pages.toLocaleString('en-US')} Confluence pages` : ''}</Text>
        <Lozenge appearance="removed">{bySeverity('high')} high</Lozenge>
        <Lozenge appearance="moved">{bySeverity('medium')} medium</Lozenge>
        <Lozenge>{bySeverity('low')} low</Lozenge>
        {running && <Inline space="space.050" alignBlock="center"><Spinner size="small" /><Text>Scanning…</Text></Inline>}
      </Inline>
      {data.hiddenCount > 0 && (
        <SectionMessage appearance="information">
          <Text>{data.hiddenCount} more findings involve work you don't have access to, so they are hidden.</Text>
        </SectionMessage>
      )}
      <Tabs id="blindspot-tabs">
        <TabList>
          <Tab>Findings</Tab>
          <Tab>Teams</Tab>
          {data.isLeader && <Tab>Leaders</Tab>}
        </TabList>
        <TabPanel>
          <Box paddingBlock="space.200">
            <Stack space="space.200">
              <Inline space="space.100" shouldWrap>
                <Box xcss={xcss({ width: '240px' })}><Select placeholder="All checks" options={checkOptions} value={checkFilter} onChange={setCheckFilter} isClearable /></Box>
                <Box xcss={xcss({ width: '240px' })}><Select placeholder="All teams" options={teamOptions} value={teamFilter} onChange={setTeamFilter} isClearable /></Box>
                <Box xcss={xcss({ width: '200px' })}>
                  <Select
                    options={[{ label: 'Open', value: 'open' }, { label: 'New', value: 'new' }, { label: 'Acknowledged', value: 'acknowledged' }, { label: 'Dismissed', value: 'dismissed' }]}
                    value={stateFilter}
                    onChange={setStateFilter}
                  />
                </Box>
              </Inline>
              {filtered.length === 0 ? (
                <EmptyState header="No blind spots match" description="Try clearing the filters, or run a new scan." />
              ) : filtered.map((f) => (
                <FindingCard key={f.id} finding={f} checks={data.checks} teamNames={teamNames} baseUrl={data.meta.baseUrl} onState={setState} />
              ))}
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.200">
            <DynamicTable
              head={{ cells: [
                { key: 'name', content: 'Team' }, { key: 'lead', content: 'Lead' }, { key: 'epics', content: 'Active epics' },
                { key: 'recent', content: 'Issues updated (30 days)' }, { key: 'findings', content: 'Open findings' }, { key: 'go', content: '' },
              ] }}
              rows={teamRows}
              rowsPerPage={20}
            />
          </Box>
        </TabPanel>
        {data.isLeader && (
          <TabPanel>
            <Box paddingBlock="space.200">
              <Stack space="space.200">
                <Text>Portfolio signals across every team you can see.</Text>
                <DynamicTable
                  head={{ cells: [{ key: 'check', content: 'Signal' }, { key: 'count', content: 'Open findings' }] }}
                  rows={Object.entries(data.checks).map(([k, label]) => ({
                    key: k,
                    cells: [
                      { key: 'check', content: <Button appearance="link" onClick={() => setCheckFilter({ value: k, label })}>{label}</Button> },
                      { key: 'count', content: <Text>{String(countBy(k))}</Text> },
                    ],
                  }))}
                />
                {data.meta.goals === 0 && (
                  <SectionMessage appearance="information" title="No goals found">
                    <Text>Create a Jira project with the key GOAL and link epics to its issues to enable the "Work tied to no goal" check.</Text>
                  </SectionMessage>
                )}
              </Stack>
            </Box>
          </TabPanel>
        )}
      </Tabs>
    </Stack>
    </Page>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
