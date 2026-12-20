import api, { route } from '@forge/api';

// Returns the subset of issue keys the current user can open, asking Jira as
// that user. A finding is shown only when every piece of its evidence is visible.
export const visibleIssueKeys = async (keys) => {
  const visible = new Set();
  const unique = [...new Set(keys)];
  for (let i = 0; i < unique.length; i += 100) {
    const res = await api.asUser().requestJira(route`/rest/api/3/issue/bulkfetch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ issueIdsOrKeys: unique.slice(i, i + 100), fields: ['summary'] }),
    });
    if (!res.ok) throw new Error(`Permission check failed: ${res.status}`);
    const data = await res.json();
    for (const issue of data.issues || []) visible.add(issue.key);
  }
  return visible;
};

export const filterVisible = async (findings) => {
  const visible = await visibleIssueKeys(findings.flatMap((f) => f.evidence));
  return findings.filter((f) => f.evidence.every((k) => visible.has(k)));
};

export const isJiraAdmin = async () => {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
  if (!res.ok) return false;
  const data = await res.json();
  return Boolean(data.permissions?.ADMINISTER?.havePermission);
};
