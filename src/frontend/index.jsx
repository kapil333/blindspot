import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ForgeReconciler, {
  BarChart, Badge, Box, Button, DynamicTable, EmptyState, Heading, Inline, Link, Lozenge, Modal, ModalBody,
  ModalFooter, ModalHeader, ModalTitle, ModalTransition, SectionMessage, Select, Spinner, Stack, StackBarChart,
  Tab, TabList, TabPanel, Tabs, Text, Textfield, xcss,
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
        {finding.realTeams?.length > 0 && (
          <Inline space="space.075" alignBlock="center" shouldWrap>
            <Text>People involved are on:</Text>
            {finding.realTeams.map((t) => (t.url
              ? <Link key={t.id} href={t.url} openNewTab>{t.name}</Link>
              : <Text key={t.id}>{t.name}</Text>))}
          </Inline>
        )}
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

const GOAL_HEALTH = {
  'On track': 'success',
  'At risk': 'moved',
  'Off track': 'removed',
  'No work linked': 'default',
  Done: 'success',
};

const SHORT_CHECK = {
  overlap: 'Overlap',
  statusReality: 'Status',
  hiddenDependency: 'Blocked',
  noGoal: 'No goal',
  singlePoint: 'One expert',
  spreadThin: 'Spread thin',
  undocumented: 'No docs',
};

const LeadersPanel = ({ data, teamNames, onCheck }) => {
  const { leaders, findings, checks, meta, history } = data;
  const name = (k) => teamNames[k] || k;
  const goals = leaders?.goals || [];
  const mismatches = goals.filter((g) => g.reported === 'On track' && ['At risk', 'Off track'].includes(g.actual)).length;

  const effortRows = (leaders?.effort || []).slice(0, 8).flatMap((e) => [
    { team: name(e.team), kind: 'Tied to a goal', count: e.goal },
    { team: name(e.team), kind: 'Epic with no goal', count: e.noGoal },
    { team: name(e.team), kind: 'Not in any epic', count: e.noEpic },
  ]);

  const open = findings.filter((f) => f.state !== 'dismissed');
  const hotTeams = [...new Set(open.flatMap((f) => f.teams))]
    .filter((t) => t !== meta.goalProject)
    .map((t) => ({ t, n: open.filter((f) => f.teams.includes(t)).length }))
    .sort((a, b) => b.n - a.n);

  const trendRows = history.slice(-10).map((h) => {
    const d = new Date(h.at);
    return { scan: `${d.toLocaleString('en-US', { month: 'short', day: 'numeric' })} ${d.toTimeString().slice(0, 5)}`, count: h.high };
  });

  return (
    <Stack space="space.400">
      <Stack space="space.150">
        <Heading size="medium">Goals: reported vs. what the work shows</Heading>
        {goals.length ? (
          <>
            <Text>
              {mismatches
                ? `${mismatches} of ${goals.length} goals ${mismatches === 1 ? 'is' : 'are'} reported on track while the work behind ${mismatches === 1 ? 'it says' : 'them say'} otherwise.`
                : `The reported status of all ${goals.length} goals matches the work behind them.`}
            </Text>
            <DynamicTable
              head={{ cells: [
                { key: 'goal', content: 'Goal' }, { key: 'reported', content: 'Reported' }, { key: 'actual', content: 'Blindspot sees' },
                { key: 'work', content: 'Work behind it' }, { key: 'teams', content: 'Teams' },
              ] }}
              rows={goals.map((g) => ({
                key: g.key,
                cells: [
                  { key: 'goal', content: <Link href={`${meta.baseUrl}/browse/${g.key}`} openNewTab>{`${g.key} ${g.summary}`}</Link> },
                  { key: 'reported', content: <Lozenge appearance={g.reported === 'On track' ? 'success' : 'default'}>{g.reported}</Lozenge> },
                  { key: 'actual', content: <Lozenge appearance={GOAL_HEALTH[g.actual]} isBold>{g.actual}</Lozenge> },
                  { key: 'work', content: <Text>{g.epics.length ? `${g.open} open, ${g.stalled} stalled${g.blocked ? `, ${g.blocked} blocked by another team` : ''}` : 'No epics linked'}</Text> },
                  { key: 'teams', content: <Text>{g.teams.map(name).join(', ') || '—'}</Text> },
                ],
              }))}
            />
          </>
        ) : (
          <SectionMessage appearance="information" title="No goals found">
            <Text>Create a Jira project with the key {meta.goalProject || 'GOAL'}, add one issue per goal and link epics to it to compare reported and actual goal health.</Text>
          </SectionMessage>
        )}
      </Stack>

      {effortRows.length > 0 && goals.length === 0 && (
        <Stack space="space.150">
          <Heading size="medium">Where recent effort goes</Heading>
          <Text>Available once goals exist. Every other check works without them.</Text>
        </Stack>
      )}
      {effortRows.length > 0 && goals.length > 0 && (
        <Stack space="space.150">
          <Heading size="medium">Where recent effort goes</Heading>
          <Text>Issues updated in the last 30 days, by whether their epic supports a company goal.</Text>
          <StackBarChart data={effortRows} xAccessor="team" yAccessor="count" colorAccessor="kind" height={320} />
        </Stack>
      )}

      <Stack space="space.150">
        <Heading size="medium">Team hotspots</Heading>
        <Text>Open findings by team and type. Select a type to see those findings.</Text>
        <DynamicTable
          head={{ cells: [
            { key: 'team', content: 'Team' },
            ...Object.keys(checks).map((k) => ({ key: k, content: <Button appearance="subtle" spacing="compact" onClick={() => onCheck({ value: k, label: checks[k] })}>{SHORT_CHECK[k]}</Button> })),
            { key: 'total', content: 'Total' },
          ] }}
          rows={hotTeams.map(({ t, n }) => ({
            key: t,
            cells: [
              { key: 'team', content: <Text>{name(t)}</Text> },
              ...Object.keys(checks).map((k) => {
                const c = open.filter((f) => f.check === k && f.teams.includes(t)).length;
                return { key: k, content: c ? <Badge appearance={k === 'overlap' || k === 'statusReality' || k === 'hiddenDependency' ? 'important' : 'default'}>{c}</Badge> : <Text>–</Text> };
              }),
              { key: 'total', content: <Text>{String(n)}</Text> },
            ],
          }))}
          rowsPerPage={12}
        />
      </Stack>

      <Stack space="space.150">
        <Heading size="medium">Trend</Heading>
        <Text>High-severity findings in each of the last {trendRows.length} scans.</Text>
        {history.length >= 2
          ? <BarChart data={trendRows} xAccessor="scan" yAccessor="count" height={240} />
          : <Text>The trend appears after the second scan. Blindspot scans daily, or click Scan now.</Text>}
      </Stack>
    </Stack>
  );
};

// Shows a render error inside the app instead of a blank page.
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) {
      return <SectionMessage appearance="error" title="Something went wrong"><Text>{String(this.state.error?.message || this.state.error)}</Text></SectionMessage>;
    }
    return this.props.children;
  }
}

const WINDOW_HINT = { 30: 'fastest', 60: 'fast', 90: 'recommended', 180: 'slower on busy sites', 365: 'slowest; may hit the 5,000-issue cap' };
const PAGES_HINT = { 250: 'fastest', 500: 'recommended', 1000: 'slower', 2000: 'slower', 5000: 'slowest' };

// Admin-only dialog for what the scan covers. Changes apply from the next scan.
const SettingsModal = ({ onClose, onSaved }) => {
  const [form, setForm] = useState(null);
  const [options, setOptions] = useState(null);
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const [signals, setSignals] = useState(null);
  const [advanced, setAdvanced] = useState(false);
  useEffect(() => {
    // Options and signals are set before the form, which gates rendering: UI Kit
    // may render between separate state updates.
    invoke('getSettings').then(({ settings, options: o, signals: sig }) => {
      setOptions(o);
      setSignals(sig);
      setForm({ ...settings, onTrackText: settings.onTrackLabels.join(', '), atRiskText: settings.atRiskLabels.join(', ') });
    });
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await invoke('saveSettings', {
        windowDays: form.windowDays,
        maxPages: form.maxPages,
        goalProject: form.goalProject,
        onTrackLabels: form.onTrackText,
        atRiskLabels: form.atRiskText,
      });
      onSaved();
    } catch (e) {
      setError(e.message || String(e));
      setSaving(false);
    }
  };

  const opt = (key, hints, unit) => options[key].map((v) => ({ value: v, label: `${v.toLocaleString('en-US')} ${unit} (${hints[v]})` }));

  return (
    <Modal onClose={onClose}>
      <ModalHeader><ModalTitle>Scan settings</ModalTitle></ModalHeader>
      <ModalBody>
        <ErrorBoundary>
        {!form || !options ? <Spinner /> : (
          <Stack space="space.200">
            <Text>These settings apply to everyone and take effect from the next scan.</Text>
            <Stack space="space.050">
              <Text>Scan issues updated in the last</Text>
              <Select options={opt('windowDays', WINDOW_HINT, 'days')}
                value={opt('windowDays', WINDOW_HINT, 'days').find((o) => o.value === form.windowDays)}
                onChange={(o) => setForm({ ...form, windowDays: o.value })} />
            </Stack>
            <Stack space="space.050">
              <Text>Confluence pages to check for documentation</Text>
              <Select options={opt('maxPages', PAGES_HINT, 'pages')}
                value={opt('maxPages', PAGES_HINT, 'pages').find((o) => o.value === form.maxPages)}
                onChange={(o) => setForm({ ...form, maxPages: o.value })} />
            </Stack>
            <Stack space="space.050">
              <Text>Goals project key</Text>
              <Textfield value={form.goalProject} onChange={(e) => setForm({ ...form, goalProject: e.target.value })} />
              <Text>One issue per company goal. Link epics to the goal they support.</Text>
            </Stack>
            <Button appearance="subtle" onClick={() => setAdvanced(!advanced)}>
              {advanced ? 'Hide advanced: how teams report health' : 'Advanced: how teams report health'}
            </Button>
            {advanced && (
              <Stack space="space.200">
              <Text>Optional. Blindspot recognises common health labels and fields automatically.</Text>
              <Stack space="space.050">
                <Text>Labels or health-field values that mean on track (comma-separated)</Text>
                <Textfield value={form.onTrackText} onChange={(e) => setForm({ ...form, onTrackText: e.target.value })} />
              </Stack>
              <Stack space="space.050">
                <Text>Labels or health-field values that mean at risk or off track</Text>
                <Textfield value={form.atRiskText} onChange={(e) => setForm({ ...form, atRiskText: e.target.value })} />
                <Text>Case, spaces, hyphens and underscores are ignored, so On_Track matches on-track. Without any of these, Blindspot still uses due dates and in-progress status.</Text>
              </Stack>
              {signals && (
                <Stack space="space.100">
                  <Heading size="xsmall">Detected in the last scan</Heading>
                  {signals.recognisedLabels.length + signals.fieldValues.length === 0 && (
                    <Text>No health labels or health fields found on epics or goals.</Text>
                  )}
                  {signals.recognisedLabels.map((r) => (
                    <Text key={`l-${r.label}`}>{`Label "${r.label}" on ${r.count} items: ${r.meaning === 'onTrack' ? 'on track' : 'at risk'}`}</Text>
                  ))}
                  {signals.fieldValues.map((r) => (
                    <Text key={`f-${r.field}-${r.value}`}>{`${r.field} = "${r.value}" on ${r.count} items: ${r.meaning === 'onTrack' ? 'on track' : r.meaning === 'atRisk' ? 'at risk' : 'not recognised'}`}</Text>
                  ))}
                  {signals.otherLabels.length > 0 && (
                    <Text>{`Other labels on epics, not used for health: ${signals.otherLabels.map((r) => r.label).join(', ')}. Add any that mean on track or at risk above.`}</Text>
                  )}
                </Stack>
              )}
              </Stack>
            )}
            {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
          </Stack>
        )}
        </ErrorBoundary>
      </ModalBody>
      <ModalFooter>
        <Button appearance="subtle" onClick={onClose}>Cancel</Button>
        <Button appearance="primary" onClick={save} isDisabled={!form || saving}>{saving ? 'Saving…' : 'Save'}</Button>
      </ModalFooter>
    </Modal>
  );
};

const App = () => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [checkFilter, setCheckFilter] = useState(null);
  const [teamFilter, setTeamFilter] = useState(null);
  const [stateFilter, setStateFilter] = useState({ label: 'Open', value: 'open' });
  const [tab, setTab] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notice, setNotice] = useState(null);
  // Links in the Teams and Leaders tabs filter the findings and jump to them.
  const showFindings = (setter) => (value) => { setter(value); setTab(0); };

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
    setNotice(null);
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
        {data.isLeader && <Button appearance="subtle" onClick={() => setSettingsOpen(true)}>Scan settings</Button>}
      </Inline>
      <Text>Problems that fall between teams, found in your Jira and Confluence activity.</Text>
      {notice && <SectionMessage appearance="success"><Text>{notice}</Text></SectionMessage>}
      <ModalTransition>
        {settingsOpen && (
          <SettingsModal
            onClose={() => setSettingsOpen(false)}
            onSaved={() => { setSettingsOpen(false); setNotice('Settings saved. Click Scan now to apply them.'); }}
          />
        )}
      </ModalTransition>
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
        { key: 'go', content: <Button appearance="link" onClick={() => showFindings(setTeamFilter)({ value: t.key, label: t.name })}>View findings</Button> },
      ],
    };
  });

  return (
    <Page>
    <Stack space="space.300">
      {header}
      <Inline space="space.200" alignBlock="center" shouldWrap>
        <Text>Last scan {ago(data.meta.finishedAt)}: scanned {data.meta.issues.toLocaleString('en-US')} issues{data.meta.windowDays ? ` from the last ${data.meta.windowDays} days` : ''}{data.meta.pages != null ? ` and ${data.meta.pages.toLocaleString('en-US')} Confluence pages` : ''}</Text>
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
      <Tabs id="blindspot-tabs" selected={tab} onChange={setTab}>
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
                data.meta.issues < 20 ? (
                  <EmptyState
                    header="Not enough work to analyse yet"
                    description={`Blindspot found ${data.meta.issues} issues updated in the last ${data.meta.windowDays || 90} days. It looks for problems between teams, so it needs a few projects with active epics and issues. Add work in two or more projects, or try Blindspot on a site with more activity, then click Scan now.`}
                  />
                ) : data.findings.length === 0 ? (
                  <EmptyState header="No blind spots found" description="Blindspot checked recent work across every project you can see and found nothing that falls between teams. It scans again daily." />
                ) : (
                  <EmptyState header="No blind spots match these filters" description="Clear the filters to see all findings." />
                )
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
              <LeadersPanel data={data} teamNames={teamNames} onCheck={showFindings(setCheckFilter)} />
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
