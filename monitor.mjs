// GitHub Actions runner for the Tahoe I-80 change monitor.
import { readFile, writeFile } from 'node:fs/promises';
import { parseReport, parseFeed, snapshot, changes, ROADS, FEED } from './worker.mjs';

const STATE_FILE = 'state.json';
const CHP_DISPATCHES = [
  ['Truckee', 'https://m.chp.ca.gov/incident.aspx?DispatchId=TKCC'],
  ['Sacramento', 'https://m.chp.ca.gov/incident.aspx?DispatchId=SACC'],
];

async function fetchSource(url, asJson = false) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(15_000),
    headers: { 'User-Agent': 'TahoeRoadWatch/1.0 (personal travel condition monitor)', 'Cache-Control': 'no-cache' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${new URL(url).hostname}`);
  return asJson ? response.json() : response.text();
}

function stripHtml(value) {
  return value.replace(/<[^>]+>/g, ' ').replace(/&amp;/gi, '&').replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&#39;|&apos;/gi, "'").replace(/&quot;/gi, ' ').replace(/\s+/g, ' ').trim();
}

function parseChp(html, dispatch) {
  const anchors = [...html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].map((match) => stripHtml(match[1]));
  return anchors.filter((text) => {
    if (!/\bI[- ]?80\b/i.test(text) || /maintenance|construction|assist\s+ct/i.test(text)) return false;
    return /collision|sig\s*alert|spinout|blocked|closure|wrong\s+way|fire|flood|slide|debris|lane\s+(?:closed|blocked)|traffic\s+stopped|major\s+delay/i.test(text)
      || (/traffic\s+hazard/i.test(text) && /lane|blocked|spinout|closure|delay|stopped/i.test(text));
  }).map((text) => ({
    dispatch,
    text,
    key: text.replace(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}\s+\d{4}\s+\d{1,2}:\d{2}(?:AM|PM)\b/ig, '').replace(/\s+/g, ' ').trim().toLowerCase(),
  }));
}

function chpChanges(previous, current) {
  const oldKeys = new Set((previous || []).map((item) => item.key));
  return (current || []).filter((item) => !oldKeys.has(item.key));
}

function details(state) {
  return ['East', 'West'].map((direction) => {
    const value = state[direction];
    const blocks = [...value.textBlocks, ...value.pointBlocks.map((point) => `${point.place} (${point.status})`)];
    const chain = value.chains.length
      ? value.chains.join('; ')
      : value.restricted.length
        ? `Active controls/escort: ${value.restricted.map((point) => `${point.place} ${point.status}`).join(', ')}`
        : 'No active chain controls reported in checked sources';
    return `${direction}bound: ${value.blocked ? `CLOSED/HELD — ${blocks.join('; ')}` : 'No full closure or hold reported'}\n${chain}`;
  }).join('\n\n');
}

async function notify(title, message) {
  const configured = (process.env.NTFY_TOPIC || '').trim();
  // Accept the raw topic, ntfy.sh/topic, or https://ntfy.sh/topic.
  const match = configured.match(/(?:^|\/)([A-Za-z0-9_-]{1,64})\/?(?:[?#].*)?$/);
  const topic = match?.[1] || configured;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(topic)) throw new Error('NTFY_TOPIC is not a usable ntfy topic');
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.NTFY_TOKEN) headers.Authorization = `Bearer ${process.env.NTFY_TOKEN}`;
  const response = await fetch('https://ntfy.sh', {
    method: 'POST', signal: AbortSignal.timeout(15_000), headers,
    body: JSON.stringify({ topic, title, message: message.slice(0, 3900), priority: 4, tags: ['traffic_light'], click: ROADS }),
  });
  if (!response.ok) throw new Error(`ntfy HTTP ${response.status}`);
}

let previous = null;
try { previous = JSON.parse(await readFile(STATE_FILE, 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }

const now = new Date();
const [reportHtml, feedJson] = await Promise.all([fetchSource(ROADS), fetchSource(FEED, true)]);
const chpResults = await Promise.allSettled(CHP_DISPATCHES.map(([, url]) => fetchSource(url)));
const next = snapshot(parseReport(reportHtml, now), parseFeed(feedJson, now), previous);
const delta = changes(previous, next);
const chp = chpResults.flatMap((result, index) => {
  if (result.status === 'fulfilled') return parseChp(result.value, CHP_DISPATCHES[index][0]);
  console.warn(`CHP ${CHP_DISPATCHES[index][0]} unavailable; preserving prior CHP baseline`);
  return (previous?.chp || []).filter((item) => item.dispatch === CHP_DISPATCHES[index][0]);
});
const chpDelta = chpChanges(previous?.chp, chp);
next.chp = chp;
if (chpDelta.length) delta.push(...chpDelta.map((item) => `CHP ${item.dispatch}: ${item.text} (developing; incident report is not confirmation of a closure)`));

if (!previous || delta.length) {
  const reopening = previous && ['East', 'West'].some((direction) => previous[direction].blocked && !next[direction].blocked);
  const title = !previous ? 'I-80 monitor activated' : reopening ? 'I-80 reopening update' : 'I-80 road conditions changed';
  const body = `${previous ? delta.join('\n') : 'Initial official road status; not a reopening alert.'}\n\n${details(next)}${chp.length ? `\n\nCHP significant I-80 hazards (secondary):\n${chp.map((item) => `- ${item.dispatch}: ${item.text}`).join('\n')}` : ''}\n\nCaltrans report ${next.reportStamp} PT; point feed ${next.feedStamp} PT. Recheck live before travel. No closure does not mean safe conditions.\n${ROADS}`;
  await notify(title, body);
  console.log(previous ? `Alert sent: ${delta.join(' | ')}` : 'Initial baseline notification sent');
} else console.log('No material change; no notification sent');

await writeFile(STATE_FILE, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
// GitHub Actions runner for the Tahoe I-80 change monitor.
import { readFile, writeFile } from 'node:fs/promises';
import { parseReport, parseFeed, snapshot, changes, ROADS, FEED } from './worker.mjs';

const STATE_FILE = 'state.json';
const CHP_DISPATCHES = [
  ['Truckee', 'https://m.chp.ca.gov/incident.aspx?DispatchId=TKCC'],
  ['Sacramento', 'https://m.chp.ca.gov/incident.aspx?DispatchId=SACC'],
];

async function fetchSource(url, asJson = false) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(15_000),
    headers: { 'User-Agent': 'TahoeRoadWatch/1.0 (personal travel condition monitor)', 'Cache-Control': 'no-cache' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} for ${new URL(url).hostname}`);
  return asJson ? response.json() : response.text();
}

function stripHtml(value) {
  return value.replace(/<[^>]+>/g, ' ').replace(/&amp;/gi, '&').replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&#39;|&apos;/gi, "'").replace(/&quot;/gi, ' ').replace(/\s+/g, ' ').trim();
}

function parseChp(html, dispatch) {
  const anchors = [...html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].map((match) => stripHtml(match[1]));
  return anchors.filter((text) => {
    if (!/\bI[- ]?80\b/i.test(text) || /maintenance|construction|assist\s+ct/i.test(text)) return false;
    return /collision|sig\s*alert|spinout|blocked|closure|wrong\s+way|fire|flood|slide|debris|lane\s+(?:closed|blocked)|traffic\s+stopped|major\s+delay/i.test(text)
      || (/traffic\s+hazard/i.test(text) && /lane|blocked|spinout|closure|delay|stopped/i.test(text));
  }).map((text) => ({
    dispatch,
    text,
    key: text.replace(/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}\s+\d{4}\s+\d{1,2}:\d{2}(?:AM|PM)\b/ig, '').replace(/\s+/g, ' ').trim().toLowerCase(),
  }));
}

function chpChanges(previous, current) {
  const oldKeys = new Set((previous || []).map((item) => item.key));
  return (current || []).filter((item) => !oldKeys.has(item.key));
}

function details(state) {
  return ['East', 'West'].map((direction) => {
    const value = state[direction];
    const blocks = [...value.textBlocks, ...value.pointBlocks.map((point) => `${point.place} (${point.status})`)];
    const chain = value.chains.length
      ? value.chains.join('; ')
      : value.restricted.length
        ? `Active controls/escort: ${value.restricted.map((point) => `${point.place} ${point.status}`).join(', ')}`
        : 'No active chain controls reported in checked sources';
    return `${direction}bound: ${value.blocked ? `CLOSED/HELD — ${blocks.join('; ')}` : 'No full closure or hold reported'}\n${chain}`;
  }).join('\n\n');
}

async function notify(title, message) {
  const configured = (process.env.NTFY_TOPIC || '').trim();
  let topic = configured;
  // Accept either the raw topic name or a full https://ntfy.sh/<topic> URL.
  try {
    const parsed = new URL(configured);
    if (parsed.protocol === 'https:' && parsed.hostname === 'ntfy.sh') {
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length === 1) topic = parts[0];
    }
  } catch {}
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(topic)) {
    throw new Error('NTFY_TOPIC must be a raw topic name or an ntfy.sh topic URL');
  }
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.NTFY_TOKEN) headers.Authorization = `Bearer ${process.env.NTFY_TOKEN}`;
  const response = await fetch('https://ntfy.sh', {
    method: 'POST', signal: AbortSignal.timeout(15_000), headers,
    body: JSON.stringify({ topic, title, message: message.slice(0, 3900), priority: 4, tags: ['traffic_light'], click: ROADS }),
  });
  if (!response.ok) throw new Error(`ntfy HTTP ${response.status}`);
}

let previous = null;
try { previous = JSON.parse(await readFile(STATE_FILE, 'utf8')); }
catch (error) { if (error.code !== 'ENOENT') throw error; }

const now = new Date();
const [reportHtml, feedJson] = await Promise.all([fetchSource(ROADS), fetchSource(FEED, true)]);
const chpResults = await Promise.allSettled(CHP_DISPATCHES.map(([, url]) => fetchSource(url)));
const next = snapshot(parseReport(reportHtml, now), parseFeed(feedJson, now), previous);
const delta = changes(previous, next);
const chp = chpResults.flatMap((result, index) => {
  if (result.status === 'fulfilled') return parseChp(result.value, CHP_DISPATCHES[index][0]);
  console.warn(`CHP ${CHP_DISPATCHES[index][0]} unavailable; preserving prior CHP baseline`);
  return (previous?.chp || []).filter((item) => item.dispatch === CHP_DISPATCHES[index][0]);
});
const chpDelta = chpChanges(previous?.chp, chp);
next.chp = chp;
if (chpDelta.length) delta.push(...chpDelta.map((item) => `CHP ${item.dispatch}: ${item.text} (developing; incident report is not confirmation of a closure)`));

if (!previous || delta.length) {
  const reopening = previous && ['East', 'West'].some((direction) => previous[direction].blocked && !next[direction].blocked);
  const title = !previous ? 'I-80 monitor activated' : reopening ? 'I-80 reopening update' : 'I-80 road conditions changed';
  const body = `${previous ? delta.join('\n') : 'Initial official road status; not a reopening alert.'}\n\n${details(next)}${chp.length ? `\n\nCHP significant I-80 hazards (secondary):\n${chp.map((item) => `- ${item.dispatch}: ${item.text}`).join('\n')}` : ''}\n\nCaltrans report ${next.reportStamp} PT; point feed ${next.feedStamp} PT. Recheck live before travel. No closure does not mean safe conditions.\n${ROADS}`;
  await notify(title, body);
  console.log(previous ? `Alert sent: ${delta.join(' | ')}` : 'Initial baseline notification sent');
} else console.log('No material change; no notification sent');

await writeFile(STATE_FILE, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
