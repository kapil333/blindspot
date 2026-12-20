// Local stand-in for @forge/api so the scan can run against a real site from the terminal.
const fs = require('fs');
const os = require('os');
const SITE = process.env.SITE || 'https://one-atlas-k1b8r.atlassian.net';
const auth = 'Basic ' + Buffer.from(`${process.env.ATL_EMAIL}:${fs.readFileSync(os.homedir() + '/.atlassian-token', 'utf8').trim()}`).toString('base64');
const request = (path, options = {}) => fetch(SITE + path, { ...options, headers: { ...(options.headers || {}), Authorization: auth, Accept: 'application/json' } });
const client = { requestJira: request, requestConfluence: request };
const route = (strings, ...values) => strings.reduce((s, str, i) => s + str + (i < values.length ? encodeURIComponent(values[i]) : ''), '');
module.exports = { __esModule: true, default: { asApp: () => client, asUser: () => client }, route };
