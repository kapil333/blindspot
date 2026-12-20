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

// Adds `realTeams` to each finding: the Atlassian Teams of the people involved,
// most represented first. Findings without people or teams are left unchanged.
export const withRealTeams = async (findings) => {
  try {
    const teamsOf = await teamsForPeople(findings.flatMap((f) => f.people || []));
    return findings.map((f) => {
      const counts = new Map();
      for (const person of f.people || []) {
        for (const t of teamsOf[person] || []) {
          const entry = counts.get(t.id) || { ...t, people: 0 };
          entry.people++;
          counts.set(t.id, entry);
        }
      }
      const realTeams = [...counts.values()].sort((a, b) => b.people - a.people).slice(0, 4);
      return realTeams.length ? { ...f, realTeams } : f;
    });
  } catch (e) {
    console.warn('Real teams unavailable, using projects', e.message);
    return findings;
  }
};
