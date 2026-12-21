import api from '@forge/api';
import { kvs } from '@forge/kvs';

// Real Atlassian Teams from the Teamwork Graph. The graph only answers requests
// made as a user, so this runs when someone opens the page or asks the agent,
// never in the background scan. Any failure falls back to project-as-team.

const CACHE_MS = 24 * 60 * 60 * 1000;
const BATCH = 6; // the graph allows roughly 128 calls per 20 seconds

const USER_TEAMS = `query blindspot_userTeams($userId: ID!) {
  atlassianUserInTeams(userId: $userId, first: 25) {
    edges { node { __typename ... on AtlassianTeam { id displayName profileUrl } } }
  }
}`;

const fetchUserTeams = async (accountId) => {
  const res = await api.asUser().requestTeamworkGraph(USER_TEAMS, { userId: `ari:cloud:identity::user/${accountId}` });
  const body = await res.json();
  // The graph can return HTTP 200 with errors instead of data, so check both.
  if (!res.ok || body.errors?.length || !body.data) {
    throw new Error(`Teamwork Graph: ${res.status} ${JSON.stringify(body.errors || body).slice(0, 200)}`);
  }
  return (body.data.atlassianUserInTeams?.edges || [])
    .map((e) => e.node)
    .filter((n) => n?.__typename === 'AtlassianTeam' && n.displayName)
    .map((n) => ({ id: n.id, name: n.displayName, url: n.profileUrl || null }));
};

// Returns { accountId: [team, ...] } for the given people, using a 24-hour cache.
export const teamsForPeople = async (accountIds) => {
  const result = {};
  const missing = [];
  const unique = [...new Set(accountIds.filter(Boolean))].slice(0, 60);
  await Promise.all(unique.map(async (id) => {
    const cached = await kvs.get(`twg:user:${id}`);
    if (cached && Date.now() - cached.at < CACHE_MS) result[id] = cached.teams;
    else missing.push(id);
  }));
  for (let i = 0; i < missing.length; i += BATCH) {
    await Promise.all(missing.slice(i, i + BATCH).map(async (id) => {
      try {
        const teams = await fetchUserTeams(id);
        result[id] = teams;
        await kvs.set(`twg:user:${id}`, { teams, at: Date.now() });
      } catch (e) {
        console.warn('Teamwork Graph lookup failed', e.message);
        result[id] = [];
      }
    }));
  }
  return result;
};

// Words too generic to tie a team to a project ("Platform Dev" vs "Mobile Dev").
const GENERIC = new Set(['dev', 'development', 'team', 'teams', 'squad', 'group', 'the', 'and', 'all', 'core', 'services', 'service', 'ops']);
const words = (text) => (text || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !GENERIC.has(w));

// Adds `realTeams` to each finding: the Atlassian Teams most specific to the people
// involved. Teams that contain almost everyone (like "All Engineering") appear on
// most findings and say little, so they are down-weighted; teams named like one of
// the finding's projects are boosted. Findings without a specific team are unchanged.
export const withRealTeams = async (findings, projectNames = {}) => {
  try {
    const teamsOf = await teamsForPeople(findings.flatMap((f) => f.people || []));

    const perFinding = findings.map((f) => {
      const counts = new Map();
      for (const person of f.people || []) {
        for (const t of teamsOf[person] || []) {
          const entry = counts.get(t.id) || { ...t, people: 0 };
          entry.people++;
          counts.set(t.id, entry);
        }
      }
      return counts;
    });

    // How many findings, and how many different projects, each team turns up on.
    const findingsWithTeam = new Map();
    const projectsWithTeam = new Map();
    perFinding.forEach((counts, i) => {
      for (const id of counts.keys()) {
        findingsWithTeam.set(id, (findingsWithTeam.get(id) || 0) + 1);
        const set = projectsWithTeam.get(id) || new Set();
        for (const k of findings[i].teams) set.add(k);
        projectsWithTeam.set(id, set);
      }
    });
    const n = findings.length;

    return findings.map((f, i) => {
      const projectWords = new Set(f.teams.flatMap((k) => words(projectNames[k] || k)));
      const involved = (f.people || []).length || 1;
      // A team is shown only if its name matches one of the finding's projects, or it
      // holds at least half the people involved and appears on few other findings and
      // projects. A real team works in a handful of projects; a team that turns up across
      // many is a broad grouping (a department, a guild) and says nothing about this finding.
      const scored = [...perFinding[i].values()].map((t) => {
        const nameMatch = words(t.name).some((w) => projectWords.has(w));
        const share = t.people / involved;
        const spread = findingsWithTeam.get(t.id) / n;
        const relevant = nameMatch || (share >= 0.5 && spread <= 0.4 && projectsWithTeam.get(t.id).size <= 2);
        return { ...t, relevant, score: (nameMatch ? 2 : 0) + share - spread };
      });
      const realTeams = scored
        .filter((t) => t.relevant)
        .sort((a, b) => b.score - a.score)
        .slice(0, 3)
        .map(({ score, relevant, ...t }) => t);
      return realTeams.length ? { ...f, realTeams } : f;
    });
  } catch (e) {
    console.warn('Real teams unavailable, using projects', e.message);
    return findings;
  }
};
