/** The catalogue: cad-agent.valpatel.com/catalog, /catalog.json (schema cad-agent-catalog/2), /catalog/index.json and
 * one /catalog/<area>.json per domain, area and bucket, and the covers under /catalog/covers/. Schema 2 has lost a
 * field without a new schema value (CATALOG_FIELDS.removed says which), so a reader that checks for /2 still runs. Built by
 * tools/site/build-site.mjs from committed files only:
 * - our commands (cli.py), pages (docs, lessons, research, skills, agents) and demos and tool pictures (docs/catalog.yaml);
 * - outside projects (software/vendor/upstreams/registry.yaml), libraries and benchmarks (docs/research/landscape.json);
 * - the topic tree (docs/areas.yaml), which places pages, commands, skills, agents and lesson folders in areas. Outside
 *   entries take an `areas:` list of their own; until they have one they are listed as not yet placed.
 * Agents first: an agent reads catalog/index.json (areas with counts and links), then one area file, then the entry.
 * The page is plain semantic HTML that shows every entry, grouped by kind, without script; the kit's <cad-gallery>
 * adds the kind tabs, the area tree, filters, sorting and the URL state (kit/ui/gallery.js).
 */
import { GLYPHS, DOMAIN_GLYPH, TINT, STATUS_STYLE, FAMILIES, glyphSprite, outsideCover, pageCover, toolCover, chartCover, familyFor, shortNumber, stillFrame, isAnimated } from './catalog-art.mjs';
import { stored, tally, rulesByArea } from './site-confidence.mjs';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const slugify = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const plainText = s => String(s ?? '').replace(/`/g, '').replace(/\s+/g, ' ').trim();
const AUDIT_REPORT = '/research/security-report';
// These are observations, not adoption decisions. In particular, age does not prove abandonment.
const AUDIT_CHECKS = {
  'repo-gone': ['Unavailable', true], 'repo-disabled': ['Disabled', true],
  'repo-moved': ['Moved', true], 'repo-archived': ['Archived', true],
  'link-dead': ['Unavailable', false], 'link-redirect-domain': ['Destination changed', false],
  'licence-changed': ['Licence needs review', true], 'licence-none': ['Licence needs review', true],
  'catalogue-records-disagree': ['Records disagree', false],
  'link-https-downgrade': ['Connection needs review', false], 'link-not-https': ['Connection needs review', false],
  'repo-stale': ['Activity needs review', true], 'scorecard-low': ['Review recommended', true],
  'repo-unverified': ['Check incomplete', true], 'link-unverified': ['Check incomplete', false],
};
const auditURL = value => {
  try {
    const u = new URL(value);
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) return null;
    u.hash = '';
    return u;
  } catch { return null; }
};
const auditRepo = u => {
  if (!u || u.hostname !== 'github.com' || u.port) return null;
  const m = u.pathname.match(/^\/([a-z0-9-]+)\/([a-z0-9_.-]+)(?:\/|$)/i);
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
};

/** Read the committed report once. No network, name guesses, status rewrites or implicit "safe" verdicts.
 * Repository observations apply to that exact GitHub owner/repository; page observations require the same URL
 * (including query and path case, excluding fragment). Unknown checks on a matching URL require an explicit
 * mapping; valid findings outside the catalogue and non-URL subjects are not card signals. */
export function catalogueAudit(report, markdown) {
  const fail = reason => { throw new Error(`docs/research/security-report.json: ${reason}`); };
  if (report?.schema !== 'cad-agent-supply-chain/1' || report.mode !== 'online') fail('expected an online cad-agent-supply-chain/1 report');
  const date = new Date(`${report.as_of}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(report.as_of || '') || !Number.isFinite(date.valueOf()) ||
      date.toISOString().slice(0, 10) !== report.as_of) fail('invalid observation date');
  if (typeof report.revision !== 'string' || !/^[a-f0-9]{40}$/.test(report.revision) || !Array.isArray(report.findings)) fail('missing revision or findings');
  const header = typeof markdown === 'string' && markdown.match(/^What cad-agent depends on, vendors and links to, checked on (\d{4}-\d{2}-\d{2}) at revision `([a-f0-9]{12})` \(online checks\)\./m);
  if (!header || header[1] !== report.as_of || header[2] !== report.revision.slice(0, 12)) fail('published Markdown date/revision differs from JSON');
  const findings = [];
  const seen = new Set();
  for (const f of report.findings) {
    if (!f || typeof f.check !== 'string' || typeof f.subject !== 'string' || typeof f.fp !== 'string' || !/^[a-f0-9]{16}$/.test(f.fp) ||
        !['info', 'low', 'medium', 'high', 'critical'].includes(f.severity) ||
        typeof f.title !== 'string' || typeof f.evidence !== 'string' ||
        (f.accepted !== undefined && typeof f.accepted !== 'string')) fail('malformed finding');
    if (seen.has(f.fp)) fail('duplicate finding fingerprint');
    seen.add(f.fp);
    if (!f.subject.startsWith('url:')) continue;
    const rule = Object.hasOwn(AUDIT_CHECKS, f.check) ? AUDIT_CHECKS[f.check] : null;
    const url = auditURL(f.subject.slice(4));
    if (!url) fail('malformed URL observation');
    const [label, repository] = rule || [null, f.check.startsWith('repo-')];
    const key = repository ? auditRepo(url) : url.href;
    if (key) findings.push({ key, repository, observation: { check: f.check, label, severity: f.severity,
      subject: f.subject, fingerprint: f.fp, title: f.title, evidence: f.evidence, accepted: f.accepted || null } });
  }
  return item => {
    if (!['project', 'library', 'benchmark'].includes(item.kind)) return null;
    const url = auditURL(item.url);
    if (!url) return null;
    const observations = findings.filter(f => f.key === (f.repository ? auditRepo(url) : url.href)).map(f => f.observation);
    if (observations.some(f => !f.label)) fail(`unmapped check on ${item.url}`);
    if (!observations.length) return null;
    return { as_of: report.as_of, revision: report.revision, report: AUDIT_REPORT, observations };
  };
}

/** Native details keep the warning and date visible without turning every card into a report. */
export function catalogueAuditHTML(audit, notes = '', policy = '') {
  if (!audit && !notes && !policy) return '';
  const labels = [...new Set(audit?.observations.map(f => f.label) || [])];
  const summary = audit ? `<span class="pill pill-unverified">${esc(labels[0])}${labels.length > 1 ? ` +${labels.length - 1}` : ''}</span> · <time datetime="${esc(audit.as_of)}">${esc(audit.as_of)}</time>` : 'Our notes';
  return `<details class="card-notes${audit ? ' card-audit' : ''}"><summary>${summary}</summary>` +
    (audit ? audit.observations.map(f => `<p><strong>${esc(f.title)}</strong> ${esc(f.evidence)}${f.accepted ? ` <span>Recorded disposition: ${esc(f.accepted)}</span>` : ''}</p>`).join('') +
    `<p><a href="${AUDIT_REPORT}">Report of ${esc(audit.as_of)}</a>, revision <code>${esc(audit.revision.slice(0, 12))}</code>. An observation, not a current safety verdict.</p>` : '') +
    (notes ? `<p>${esc(notes)}</p>` : '') + (policy ? `<p class="policy">Licence policy: ${esc(policy)}.</p>` : '') + '</details>';
}
const LIMIT = 6;                                // entries per kind in the overview (two rows of three, three of two)

/** Kinds, in page order: the tab value (also the URL's kind= and the section id), labels and a one-line blurb.
 * `anchor` keeps the section ids of the schema-1 page (/catalog#tool, #upstream, #docs, …) working. */
export const KINDS = [
  { kind: 'demo', tab: 'demos', label: 'Demos', one: 'demo', many: 'demos', type: 'demo',
    blurb: 'Interactive and animated demos, and renders, made with our own tools.' },
  { kind: 'tool', tab: 'tools', label: 'Tools', one: 'tool', many: 'tools', type: 'tool', anchor: 'tool',
    blurb: 'cad-agent commands. Each one ran on a real project first and says what it cannot see.' },
  { kind: 'project', tab: 'projects', label: 'Open-source projects', one: 'open-source project', many: 'open-source projects', type: 'upstream', anchor: 'upstream',
    blurb: 'Agentic-CAD projects by other people, checked for licence, activity and what they really do.' },
  { kind: 'library', tab: 'libraries', label: 'Libraries', one: 'library', many: 'libraries', type: 'library', anchor: 'library',
    blurb: 'The CAD, mesh and simulation libraries agents build on, and the ones we use.' },
  { kind: 'benchmark', tab: 'benchmarks', label: 'Benchmarks', one: 'benchmark', many: 'benchmarks', type: 'benchmark', anchor: 'benchmark',
    blurb: 'Published datasets and benchmarks for CAD generation and editing.' },
  { kind: 'guide', tab: 'guides', label: 'Guides', one: 'guide', many: 'guides', type: 'doc', anchor: 'docs',
    blurb: 'How to use the toolkit, and the method behind each check, with its limits.' },
  { kind: 'lesson', tab: 'lessons', label: 'Lessons', one: 'lesson page', many: 'lesson pages', type: 'lesson',
    blurb: 'Rules learned on real builds, each with the incident behind it and how to check it.' },
  { kind: 'research', tab: 'research', label: 'Research', one: 'research page', many: 'research pages', type: 'research',
    blurb: 'Surveys of tools, papers and data sheets, with what we adopt and why.' },
  { kind: 'skill', tab: 'skills', label: 'Skills and agents', one: 'skill or agent', many: 'skills and agents', type: 'skill', anchor: 'agents',
    blurb: 'Agent skills and subagents for Claude Code and Codex: cad-agent agents install.' },
];
const KIND = Object.fromEntries(KINDS.map(k => [k.kind, k]));
const tabOf = kind => (KIND[kind] || KIND.skill).tab;                       // subagents share the skills tab
const KIND_LABEL = { demo: 'Demo', tool: 'Tool', project: 'Project', library: 'Library', benchmark: 'Benchmark', guide: 'Guide',
  lesson: 'Lessons', research: 'Research', skill: 'Skill', agent: 'Subagent' };
/** The maturity levels, lowest first, from docs/areas.yaml: the bars, the key and the filters follow it. */
const levelsOf = areas => areas.maturity.map(m => m.level);
const STATUS_ORDER = ['ours', 'adopted', 'used', 'trial', 'candidate', 'reference', 'unverified', 'rejected'];
const LICENCES = { permissive: 'Permissive', copyleft: 'Copyleft', other: 'None or restricted' };
const MODE_LABEL = { interactive: 'Interactive', animated: 'Animated', render: 'Render' };
const SORTS = [['featured', 'Featured'], ['recent', 'Recently active'], ['stars', 'Most stars'], ['maturity', 'Maturity'], ['az', 'A–Z']];
const BUCKETS = { 'cross-cutting': { title: 'Across all areas', scope: 'Pages about the whole project: the toolkit, the vision, the landscape and how to contribute.' },
  unplaced: { title: 'Not yet placed', scope: 'Outside projects, libraries and benchmarks waiting for an areas: field in their registry.' } };

export function licenceFamily(spdx) {
  const s = String(spdx || '').trim();
  if (!s || /^(none|noassertion|unknown|other)$/i.test(s)) return 'other';
  if (/^(MIT|MIT-0|Apache-2\.0|BSD-[0-4]-Clause|0BSD|ISC|Zlib|Unlicense|CC0-1\.0|CC-BY-[34]\.0|BSL-1\.0|PSF-2\.0|Python-2\.0)$/i.test(s)) return 'permissive';
  if (/^(A?GPL|LGPL|MPL|EPL|EUPL|OSL|CC-BY-SA|CDDL)/i.test(s)) return 'copyleft';
  return 'other';                              // non-commercial, source-available and custom licences: ideas only
}

/** A plain "what it is" for a landscape project without a `what`: its clients, kernel and processes, never our notes. */
const CLIENT = { 'claude-code-plugin': 'Claude Code plugin', 'codex-plugin': 'Codex plugin', 'cursor-plugin': 'Cursor plugin',
  'gemini-extension': 'Gemini extension', mcp: 'MCP server', 'skills.sh': 'skills.sh skills', 'web-app': 'web app', 'desktop-app': 'desktop app',
  cli: 'CLI', 'claude-code-skill': 'Claude Code skill', 'claude-code-skills': 'Claude Code skills', 'claude-code-template': 'Claude Code template',
  'kicad-plugin': 'KiCad plugin', 'github-action': 'GitHub Action', vscode: 'VS Code' };
function composeWhat(p) {
  if (!p?.kernel && !p?.clients?.length) return '';
  const clients = (p.clients || []).map(c => CLIENT[c] || c.replace(/\s*\(.*$/, '').replace(/-/g, ' ')).filter(Boolean);
  const head = clients.length > 2 ? `${clients.slice(0, 2).join(', ')} and ${clients.length - 2} more` : clients.join(' and ');
  const kernel = String(p.kernel || '').split(/ \(|, | on /)[0].trim();
  const procs = (p.processes || []).map(s => s.replace(/\s*\((?:u|review|unverified)\)/g, '').trim()).filter(s => s && !/^(general|visual only)$/i.test(s));
  const parts = [head && head[0].toUpperCase() + head.slice(1), kernel && `on ${kernel}`].filter(Boolean).join(' ');
  return plainText(`${parts}${procs.length ? ` · ${procs.slice(0, 3).join(', ')}${procs.length > 3 ? ' and more' : ''}` : ''}`);
}
/** One line: the first sentence, cut at a word before `max` characters. */
const oneLine = (s, max = 200) => {
  s = plainText(s);
  const end = s.search(/[.!?](?:\s|$)/);
  if (end > 30 && end < max) return s.slice(0, end + 1);
  return s.length <= max ? s : s.slice(0, max).replace(/\s+\S*$/, '') + '…';
};

/** Sections of a page's Markdown: words, and whether each has a picture or diagram, or code (the page cover). */
function sectionsOf(md) {
  const out = [];
  let cur = { words: 0 }, fence = false, fenceLang = '';
  for (const line of md.split('\n')) {
    const f = line.match(/^\s*(```|~~~)\s*(\w*)/);
    if (f) { if (!fence) { fence = true; fenceLang = f[2]; if (fenceLang === 'mermaid') cur.figure = true; else cur.code = true; } else fence = false; continue; }
    if (fence) continue;
    if (/^##\s/.test(line)) { out.push(cur); cur = { words: 0 }; continue; }
    if (/!\[|<img\b/.test(line)) cur.figure = true;
    cur.words += (line.match(/[\p{L}\p{N}]+/gu) || []).length;
  }
  out.push(cur);
  return out.filter((s, i) => i || s.words > 20).filter(s => s.words || s.figure || s.code);
}

/**
 * Build everything. ctx: { ORIGIN, REPO, revision, built, commands [{name, help}], cli (cli.py source), upstreams,
 * landscape, pages [{file, section, title, summary, body, html, updated}], areas (docs/areas.yaml), data
 * (docs/catalog.yaml), profiles (docs/research/process-profiles.yaml), tracked (paths), read (async path → Buffer), pageURL, safeUrl, snap ({svg, css}) }.
 * Returns { catalog, files: Map(path → string), body (the page's HTML), counts (schema-1 type → count) }.
 */
/** What each file's fields mean: written into the files, so an agent can code against them (llms.txt points here). */
const CATALOG_FIELDS = {
  schema_1: 'Kept from cad-agent-catalog/1 with the same values: type (upstream, tool, doc, lesson, research, skill, agent, library, ' +
    'benchmark; new: demo), status, name, url (tools: the toolkit page, as before), summary (outside entries: our notes first, as before), ' +
    'how (tools: the call), policy, license (null when not recorded), stars, last_push, markdown (the Markdown twin), source (the file on GitHub). ' +
    'A field schema 1 left out is still left out, with three additions: tools have markdown, benchmarks have stars where recorded, ' +
    'and our own entries (tools, guides, lessons, research, skills and agents; demos too) have license "MIT" by default. Explicit per-demo or source-prefix licence records retain separate package terms. A null is still null.',
  id: 'stable slug, unique: tool-<command>, project-<owner-repo>, library-…, benchmark-…, guide-…, lesson-…, research-…, skill-…, agent-…, demo-…',
  kind: 'demo, tool, project, library, benchmark, guide, lesson, research, skill or agent (the page\'s tabs)',
  areas: 'slugs from docs/areas.yaml (areas or domains; cross-cutting for pages about the whole project; unplaced for an outside entry without areas yet)',
  maturity: 'the most mature of its areas: idea, surveyed, tooling, validated or proven (index.json maturity says what each means)',
  what: 'one plain line saying what it is',
  notes: 'our assessment (outside entries), or null',
  confidence: 'tools: how far to trust its answer inside its stated limits (#143): level (high, medium, low, or unknown: not assessed), estimate (the level\'s round number, not a measured rate; null for unknown), sources (ids of catalog/references), tests (that reproduce a source\'s example or a planted defect), and once assessed basis (why this level), assessed (the date) and measured (the record of a physical result, needed for high)',
  doc: 'tools: the page that documents the command, with its anchor (markdown is that page\'s twin)',
  cover: 'our own picture: a figure from docs/img, or one the build draws from this entry\'s data; never an outside image',
  cover_animated: 'demos and figures that move: the moving version (cover is its still frame)',
  demo: 'where to try or watch it, if anywhere; a tool always has one: a demo that shows it, else its recorded run',
  run: 'tools: the recorded run, the exact command and what it printed (tools/figures/command_runs.py; machine-specific parts are replaced)',
  mode: 'demos: interactive, animated or render',
  related: 'ids of up to six entries that share an area (another kind first), else the domain',
  licence_family: 'permissive, copyleft or other (other: none recorded, non-commercial, source-available or custom)',
  updated: 'the last change: last push (outside entries) or last commit (ours), as YYYY-MM-DD, or null',
  audit: 'optional dated URL/repository observations from the committed supply-chain report: as_of, revision, report and observations (check, label, severity, subject, fingerprint, title, evidence, accepted disposition or null). Status remains our adoption decision. Absence is not a safety verdict; package findings and unknown checks are not joined by name.',
  removed: 'not a field: the fields taken out of entries within schema 2, which kept its schema value (cad-agent-catalog/2) so readers that check it still run. ' +
    'gyropup: removed in v0.10.0. Do not rely on it; the real projects that used an area are its projects list (catalog/index.json and the area files).',
};
const INDEX_FIELDS = {
  count: 'entries in catalog.json', kinds: 'the page\'s tabs: tab, the kinds it holds, label, count, page',
  maturity: 'the maturity levels, lowest first, and what each means',
  domains: 'slug, title, scope, maturity, count, json (its file), page; areas: the same per area plus priority (demo: a good demo), projects (keys of areas_source projects: real projects that used it), kinds (count per kind), confidence (as in the area files), issues',
  buckets: 'entries outside the areas: cross-cutting (about the whole project) and unplaced (outside entries without areas yet; 0 when all are placed)',
};
const AREA_FIELDS = {
  level: 'domain, area or bucket', domain: 'areas: the domain it belongs to', priority: 'demo (a good demo)', projects: 'areas: keys of the projects in docs/areas.yaml (areas_source) that used it',
  issues: 'GitHub issues for work in this area', topics: 'areas: its topics, with scope, maturity and issues', areas: 'domains: its areas',
  count: 'entries here', kinds: 'count per kind',
  confidence: 'how many tools here have each level, and how many manufacturing rules (docs/research/process-profiles.yaml) where the area has some',
  items: 'every entry placed here (a domain holds its areas\' entries): the fields of catalog.json without summary and related',
};

/** Every command's recorded run (#104): command → { file, anchor } (the page, and the heading above the run).
 * tools/figures/command_runs.py writes them after a `<!-- run <command>: ... -->` marker, and its --check runs them
 * again; here a missing, empty, repeated or mismatched one stops the build, so no command is on the site undemonstrated. */
export function commandRuns(pages, commands) {
  const runs = new Map(), names = new Set(commands.map(c => c.name));
  for (const { file, body, html } of pages) {
    for (const m of body.matchAll(/^<!-- run ([^\s:]+).*-->\n/gm)) {
      const name = m[1], rest = body.slice(m.index + m[0].length);
      const fail = why => { throw new Error(`${file}: the recorded run of ${name} ${why} (tools/figures/command_runs.py)`); };
      if (!names.has(name)) fail('names no cad-agent command: remove it');
      if (runs.has(name)) fail(`is also on ${runs.get(name).file}: keep one`);
      const [, call, output] = rest.match(/^```bash\n([^\n]+)\n```\n\n```text\n([\s\S]*?)```/) || fail('has no ```bash command and ```text output under its marker');
      if (!`${call} `.startsWith(`cad-agent ${name} `)) fail(`runs "${call}"`);
      if (!output.trim()) fail('has no output: run the script');
      const at = html.indexOf(`>${esc(call).replace(/&#39;|&quot;/g, m => (m === '&quot;' ? '"' : "'"))}\n`);
      const anchor = at < 0 ? null : [...html.slice(0, at).matchAll(/<h[1-6] id="([^"]+)"/g)].at(-1)?.[1];
      if (!anchor) fail('is not on the built page under a heading');
      runs.set(name, { file, anchor });
    }
  }
  const missing = commands.filter(c => !runs.has(c.name)).map(c => c.name);
  if (missing.length) throw new Error(`no recorded run of cad-agent ${missing.join(', cad-agent ')}. Every command needs a demo: on docs/command-runs.md (or ` +
    `the page that documents it) add a heading, a marker such as \`<!-- run ${missing[0]}: box -->\`, the command and an empty output block, then run ` +
    '`python3 tools/figures/command_runs.py`, which fills in the output');
  return runs;
}

/** Package terms are source-owned; transfer does not silently apply the repository's default. */
export function sourceLicenseResolver(records = []) {
  if (!Array.isArray(records)) throw new Error('docs/catalog.yaml: license_overrides must be a list');
  const seen = new Set();
  const overrides = records.map(record => {
    const prefix = record?.prefix;
    if (typeof prefix !== 'string' || !/^(?:\.?[a-zA-Z0-9_-]+\/)+$/.test(prefix) || seen.has(prefix) ||
        typeof record.license !== 'string' || !record.license.trim()) throw new Error('docs/catalog.yaml: invalid or duplicate source licence override');
    seen.add(prefix);
    return {prefix, license:record.license};
  }).sort((a,b)=>b.prefix.length-a.prefix.length);
  return file => overrides.find(record=>file.startsWith(record.prefix))?.license || 'MIT';
}

export async function buildCatalog(ctx) {
  const { ORIGIN, REPO, pageURL, tracked } = ctx;
  const publicPath = ctx.publicPath || (file => file);
  const sourceLicense = sourceLicenseResolver(ctx.data.license_overrides);
  const LEVELS = levelsOf(ctx.areas);
  const has = new Set(tracked);
  const files = new Map();
  const abs = u => (u && u.startsWith('/') ? ORIGIN + u : u);
  const auditOf = catalogueAudit(ctx.securityReport, ctx.pages.find(p => p.file === 'docs/research/security-report.md')?.body);

  // --------------------------------------------------------------------------- the topic tree
  const nodes = new Map();                       // slug → node (domain, area or topic), with its domain and area
  for (const d of ctx.areas.domains) {
    nodes.set(d.slug, { ...d, level: 'domain', domain: d.slug });
    for (const a of d.areas || []) {
      nodes.set(a.slug, { ...a, level: 'area', domain: d.slug });
      for (const t of a.topics || []) nodes.set(t.slug, { ...t, level: 'topic', domain: d.slug, area: a.slug });
    }
  }
  for (const b of Object.keys(BUCKETS)) if (nodes.has(b)) throw new Error(`docs/areas.yaml: "${b}" is reserved for the catalogue`);
  const placed = { pages: new Map(), cli: new Map(), skills: new Map(), agents: new Map(), lessons: new Map() };
  const put = (key, value, slug) => { const m = placed[key]; if (!m.has(value)) m.set(value, []); m.get(value).push(slug); };
  for (const n of nodes.values()) for (const key of ['pages', 'cli', 'skills', 'agents']) for (const v of n[key] || []) put(key, v, n.slug);
  for (const n of nodes.values()) if (n.lessons) put('lessons', n.lessons, n.slug);
  for (const v of ctx.areas.cross_cutting?.pages || []) put('pages', v, 'cross-cutting');
  // Pages about the whole repository (README, CONTRIBUTING, licence notices, the lessons index) are cross-cutting too.
  for (const f of ['README.md', '.github/CONTRIBUTING.md', 'software/vendor/THIRD_PARTY_NOTICES.md', 'docs/lessons/README.md']) if (!placed.pages.has(f)) put('pages', f, 'cross-cutting');
  /** Area and domain slugs for a list of node slugs (a topic counts for its area), with maturity and domains. */
  const place = (slugs, where) => {
    const areas = [], domains = [];
    let level = -1;
    for (const s of slugs || []) {
      if (BUCKETS[s]) { if (!areas.includes(s)) areas.push(s); continue; }
      const n = nodes.get(s);
      if (!n) throw new Error(`${where}: unknown area "${s}" (see docs/areas.yaml)`);
      const at = n.level === 'topic' ? nodes.get(n.area) : n;
      if (!areas.includes(at.slug)) areas.push(at.slug);
      if (!domains.includes(n.domain)) domains.push(n.domain);
      level = Math.max(level, LEVELS.indexOf(at.maturity));
    }
    return { areas, domains, maturity: level >= 0 ? LEVELS[level] : null };
  };

  // --------------------------------------------------------------------------- covers
  const covers = new Map();                      // cover path on the site → { src, anim, fit }
  const stills = new Set();                      // still-frame files written so far
  const coverFile = (name, svg) => { files.set(`catalog/covers/${name}`, svg); return `/catalog/covers/${name}`; };
  /** A figure from docs/img as a cover: animated SVGs get a still frame and keep the moving original for hover. */
  async function figureCover(file, still = 0.5) {
    if (!has.has(file)) return null;
    const key = `${file}@${still}`;
    if (covers.has(key)) return covers.get(key);
    const figureURL = file.startsWith('software/cadagent/webkit/') ? '/kit/'+file.slice('software/cadagent/webkit/'.length) : '/'+file;
    let c = { src: figureURL, anim: null, fit: /\.svg$/i.test(file) ? 'contain' : 'cover', figure: true };
    if (/\.svg$/i.test(file)) {
      const svg = (await ctx.read(file)).toString('utf8');
      // The first still of a figure keeps the plain name; another moment of it (a tool's result) gets its own file.
      const plain = `still/${file.replace(/^docs\/img\//, '').replace(/\//g, '-')}`;
      const name = stills.has(plain) ? plain.replace(/\.svg$/, `-at-${Math.round(still * 100)}.svg`) : plain;
      stills.add(name);
      if (isAnimated(svg)) c = { ...c, src: coverFile(name, stillFrame(svg, still)), anim: figureURL };
    }
    covers.set(key, c);
    return c;
  }
  // `figure`: the cover is a picture of a result (a figure, or a chart of a tool's output), which ranks it up in the
  // overview; covers drawn from an entry's call, outline or metadata are not.
  const generated = (id, svg, figure = false) => ({ src: coverFile(`${id}.svg`, svg), anim: null, fit: 'cover', figure });
  /** A tool's chart: `file#key` names a JSON file that a generator wrote from the tool's own output, and its entry. */
  const chartData = async (ref, where) => {
    const [file, key] = String(ref).split('#');
    if (!has.has(file)) return null;                                   // not on this commit yet: the tool keeps its other cover
    const data = JSON.parse((await ctx.read(file)).toString('utf8'))[key];
    if (!data?.points?.length || !data.x?.metric || !data.y?.metric) throw new Error(`${where}: ${ref} has no chart (title, x, y, points)`);
    return data;
  };
  const tone = it => it.domains?.[0] || (it.areas?.[0] === 'cross-cutting' ? 'cross-cutting' : 'unplaced');
  // An outside entry not placed in an area yet still gets a picture of its subject, guessed from its own words. The
  // guess only picks the cover's glyph: the entry stays in "not yet placed" until software/vendor/upstreams/registry.yaml gives areas.
  const SUBJECT = [[/\b(kicad|pcb|gerber|schematic|circuit|eda)\b/, 'circuit-boards'], [/(slicer|slicing|\b3mf|\bfdm\b|g-?code|\bprint(?:ing|er)?\b)/, '3d-printing'],
    [/\b(cfd|openfoam|airflow|fluid)\b/, 'cfd'], [/\b(fea|fem|calculix|stress|elmer|finite.element)\b/, 'structural-fea'],
    [/\btopology\b/, 'topology-optimisation'], [/\b(render|blender|visuali[sz]|mesh)/, 'results-and-visuals'],
    [/\b(cnc|cam|toolpath|machining)\b/, 'cnc-machining'], [/\b(sheet.metal|laser)\b/, 'sheet-metal'], [/\b(gear|mechanism|linkage|kinematic)/, 'mechanisms'],
    [/\b(benchmark|eval|dataset|leaderboard)/, 'evaluation'], [/\b(mcp|agent|plugin|llm|copilot|skill)/, 'agent-workflow']];
  const subjectOf = it => SUBJECT.find(([re]) => re.test(`${it.name} ${it.what || ''} ${it.summary || ''}`.toLowerCase()))?.[1];
  const glyphOf = it => (it.areas?.length && !BUCKETS[it.areas[0]] ? it.areas[0] : it.areas?.[0] === 'cross-cutting' ? 'cross-cutting'
    : ['project', 'library', 'benchmark'].includes(it.kind) ? subjectOf(it) || it.kind : it.kind);

  // --------------------------------------------------------------------------- pages
  const pageBy = new Map(ctx.pages.map(p => [p.file, p]));
  const headingIds = html => new Set([...html.matchAll(/<h[1-6] id="([^"]+)"/g)].map(m => m[1]));
  /** A repo path with an optional #anchor → a site URL, checked: the page exists and so does the anchor. */
  const pageLink = (ref, where) => {
    if (String(ref).startsWith('/')) {
      if (!(ctx.generatedRoutes || []).includes(ref)) throw new Error(`${where}: unknown generated route ${ref}`);
      return ref;
    }
    const [file, hash] = String(ref).split('#');
    const p = pageBy.get(file);
    if (!p) return null;
    if (hash && !headingIds(p.html).has(hash)) {
      // A published build fails on a stale anchor; a local draft (--worktree) may be mid-edit, so it links the page.
      if (!ctx.draft) throw new Error(`${where}: ${file} has no heading #${hash}`);
      console.warn(`draft: ${where}: ${file} has no heading #${hash}; linking the page`);
      return pageURL(file);
    }
    return pageURL(file) + (hash ? '#' + hash : '');
  };
  /** Figures a page shows, in order: { src (repo path), alt, anchor (the heading above it) }. */
  // The doc template's copies under a page's title (section cards and band tiles, tools/site/compiler/site-pages.mjs) repeat pictures
  // shown in a section: a figure is where its section shows it, so a demo opens at that section, not the page's top.
  const figuresOf = p => {
    const out = [];
    let anchor = '';
    const html = p.html.replace(/<nav class="section-cards"[^>]*>[\s\S]*?<\/nav>|<ul class="band-tiles">[\s\S]*?<\/ul>/g, '');
    for (const m of html.matchAll(/<h[1-6] id="([^"]+)"|<img\b[^>]*>/g)) {
      if (m[1]) { anchor = m[1]; continue; }
      const src = m[0].match(/\ssrc="\/([^"#?]+)"/)?.[1];
      if (src && has.has(src) && src.startsWith('docs/img/')) out.push({ src, alt: (m[0].match(/\salt="([^"]*)"/)?.[1] || '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'), anchor });
    }
    return out;
  };
  const kindOfSection = { docs: 'guide', lessons: 'lesson', research: 'research', skills: 'skill', agents: 'agent' };
  const pageItemId = (p, kind) => {
    // The root README already owns guide-index. A docs folder map needs its own stable id.
    const file = publicPath(p.file);
    const rest = (file === 'docs/README.md' ? 'docs/README.md' : file.replace(/^(docs|lessons|research|skills|agents)\//, '')).replace(/\/SKILL\.md$|\.md$/, '').replace(/(^|\/)README$/, '$1index');
    return `${kind}-${slugify(rest)}`;
  };
  const items = [];
  const pageItems = new Map();
  for (const p of ctx.pages) {
    const kind = kindOfSection[p.section];
    const lessonFolder = publicPath(p.file).match(/^lessons\/([^/]+)\//)?.[1];
    const skill = publicPath(p.file).match(/^skills\/([^/]+)\/SKILL\.md$/)?.[1], agent = publicPath(p.file).match(/^agents\/([^/]+)\.md$/)?.[1];
    const slugs = [...(placed.pages.get(p.file) || []), ...(lessonFolder ? placed.lessons.get(lessonFolder) || [] : []),
      ...(skill ? placed.skills.get(skill) || [] : []), ...(agent ? placed.agents.get(agent) || [] : [])];
    const where = place(slugs, p.file);
    const it = { type: p.section === 'docs' ? 'doc' : p.section.replace(/s$/, ''), status: 'ours', name: p.title, summary: p.summary,
      url: ORIGIN + pageURL(p.file), markdown: `${ORIGIN}/${publicPath(p.file)}`, source: `${REPO}/blob/dev/${p.file}`,
      id: pageItemId(p, kind), kind, ...where, what: oneLine(p.summary), notes: null, license: sourceLicense(p.file), updated: p.updated?.slice(0, 10) || null,
      page: p };
    const figs = figuresOf(p);
    const demoEl = p.html.match(/<cad-(?!copy|nav)[a-z][a-z0-9-]*[\s>]/);
    const animFig = [];
    for (const f of figs) if (/\.svg$/i.test(f.src) && isAnimated((await ctx.read(f.src)).toString('utf8'))) animFig.push(f);
    if (demoEl || animFig.length) {
      const before = demoEl ? [...p.html.slice(0, demoEl.index).matchAll(/<h[1-6] id="([^"]+)"/g)].at(-1)?.[1] : animFig[0].anchor;
      it.demo = ORIGIN + pageURL(p.file) + (before ? '#' + before : '');
    }
    it.cover = null;                                // chosen below, after the demos and tools (no figure shows twice)
    it.figures = figs;
    items.push(it);
    pageItems.set(p.file, it);
  }

  // --------------------------------------------------------------------------- demos (docs/catalog.yaml, then any other animated figure)
  const demos = [];
  const shownFigures = new Map();                 // figure → the first page that shows it, and where
  for (const it of pageItems.values()) for (const f of it.figures) if (!shownFigures.has(f.src)) shownFigures.set(f.src, { it, ...f });
  const addDemo = async (d, where) => {
    if (!d.id || !d.title || !d.cover || !MODE_LABEL[d.mode]) throw new Error(`${where}: a demo needs id, title, cover and mode (${Object.keys(MODE_LABEL).join(', ')})`);
    if (d.license !== undefined && (typeof d.license !== 'string' || !d.license.trim())) throw new Error(`${where}: invalid explicit demo licence`);
    let cover;
    if (d.cover === 'snap-demo') {
      const svg = ctx.snap.svg.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" ').replace(/<\/svg>\s*$/, `<style>${ctx.snap.css}</style></svg>\n`);
      cover = { src: coverFile('still/snap-fit.svg', stillFrame(svg, d.still ?? 0.5)), anim: coverFile('snap-fit.svg', svg), fit: 'contain', figure: true };
    } else cover = await figureCover(d.cover, d.still ?? 0.5);
    if (!cover) return;                                              // its figure is not on this commit yet
    const shown = shownFigures.get(d.cover);
    const url = d.url ? pageLink(d.url, `docs/catalog.yaml demo ${d.id}`) : shown ? pageURL(shown.it.page.file) + (shown.anchor ? '#' + shown.anchor : '') : null;
    if (!url) return;                                                // no page shows it yet
    const pageFile = d.url ? d.url.split('#')[0] : shown.it.page.file;
    const where2 = d.areas ? place(d.areas, `docs/catalog.yaml demo ${d.id}`) : { ...pick(pageItems.get(pageFile)) };
    const what = d.what || oneLine(shown?.alt || '');
    demos.push({ type: 'demo', status: 'ours', name: d.title, summary: what, url: ORIGIN + url, markdown: pageItems.has(pageFile) ? `${ORIGIN}/${publicPath(pageFile)}` : undefined,
      id: `demo-${slugify(d.id)}`, kind: 'demo', mode: d.mode, ...where2, what, notes: null, license: d.license || sourceLicense(d.cover), cover, demo: ORIGIN + url,
      updated: pageItems.get(pageFile)?.updated || null, tools: d.tools || [], figure: d.cover, still: d.still ?? 0.5 });
  };
  const pick = it => ({ areas: it?.areas || [], domains: it?.domains || [], maturity: it?.maturity || null });
  for (const d of ctx.data.demos || []) await addDemo(d, 'docs/catalog.yaml');
  const listed = new Set((ctx.data.demos || []).map(d => d.cover));
  for (const [src, s] of shownFigures) {
    if (listed.has(src) || !/\.svg$/i.test(src) || !isAnimated((await ctx.read(src)).toString('utf8'))) continue;
    const base = src.split('/').pop().replace(/\.svg$/, '');
    await addDemo({ id: base, title: base.replace(/-/g, ' ').replace(/^./, c => c.toUpperCase()), cover: src, mode: 'animated' }, src);
  }
  // The strip keeps the data file's order (curated: a mix of kinds up front), then any figure found by itself.

  // --------------------------------------------------------------------------- commands
  const flagsOf = name => {                    // the subcommand's own options, read from cli.py
    const v = ctx.cli.match(new RegExp(`(\\w+)\\s*=\\s*sub\\.add_parser\\(\\s*"${name}"`))?.[1];
    if (!v) return [];
    return [...ctx.cli.matchAll(new RegExp(`\\b${v}\\.add_argument\\(\\s*"([^"]+)"(?:\\s*,\\s*"([^"]+)")?([^)]*)`, 'g'))]
      .map(m => { const flag = m[2]?.startsWith('--') ? m[2] : m[1]; const meta = m[3].match(/metavar="([^"]+)"/)?.[1];
        return flag.startsWith('-') ? flag + (meta ? ` ${meta}` : /action="store_true"/.test(m[3]) ? '' : ' …') : `<${flag}>`; });
  };
  const toolData = ctx.data.tools || {};
  const strayTools = Object.keys(toolData).filter(n => !ctx.commands.some(c => c.name === n));
  if (strayTools.length) throw new Error(`docs/catalog.yaml: tools ${strayTools.join(', ')}: no such cad-agent command`);
  // Each figure is a cover once on the page: the demos have theirs, then the tools, then the pages in featured order.
  // Figures listed under `dense` (a whole report page, say) are never covers: they read as a grey box at card size.
  const dense = new Set(ctx.data.dense || []);
  const usedFigures = new Set(demos.map(d => d.figure));
  // A tool may also show the animated figure of a demo that names it in `tools`, at another moment (`still` in
  // docs/catalog.yaml: the tool's result, where the demo shows the process), so it is not a second copy of the demo.
  const takeFigure = async (files, still = 0.5, cmd = null) => {
    for (const f of files) {
      if (dense.has(f)) continue;
      if (usedFigures.has(f)) {
        const demo = cmd && demos.find(d => d.figure === f && d.tools.includes(cmd));
        if (!demo || still === demo.still || !/\.svg$/i.test(f) || !isAnimated((await ctx.read(f)).toString('utf8'))) continue;
      }
      const cover = await figureCover(f, still);
      if (cover) { usedFigures.add(f); return [cover, f]; }
    }
    return [null, null];
  };
  const runs = commandRuns(ctx.pages, ctx.commands);
  const cliChanged = ctx.cliUpdated?.slice(0, 10) || null;
  for (const c of ctx.commands) {
    const t = toolData[c.name] || {};
    const where = place(placed.cli.get(c.name) || [], `cad-agent ${c.name}`);
    const href = (t.page && pageLink(t.page, `docs/catalog.yaml tools.${c.name}`)) || '/docs/toolkit#commands';
    const docFile = (t.page || 'docs/toolkit.md').split('#')[0];
    // Schema 1's url (the toolkit page) is kept; `doc` is the page that documents this command, `markdown` its twin.
    const it = { type: 'tool', status: 'ours', name: `cad-agent ${c.name}`, summary: c.help, url: `${ORIGIN}/docs/toolkit`, how: `cad-agent ${c.name} --help`,
      id: `tool-${c.name}`, kind: 'tool', ...where, what: oneLine(c.help), notes: null, license: 'MIT', updated: cliChanged, command: c.name,
      confidence: stored(t.confidence, `docs/catalog.yaml: tools.${c.name}`),
      href, doc: ORIGIN + href, markdown: pageItems.has(docFile) ? `${ORIGIN}/${publicPath(docFile)}` : undefined };
    const chart = t.chart && await chartData(t.chart, `docs/catalog.yaml tools.${c.name}.chart`);
    if (chart) it.cover = generated(it.id, chartCover({ ...chart, tint: TINT[tone(it)] || TINT.unplaced, name: it.name }), true);
    else [it.cover, it.figure] = await takeFigure(t.figures || [], t.still ?? 0.5, t.still != null ? c.name : null);
    if (!it.cover) it.cover = generated(it.id, toolCover({ name: c.name, flags: flagsOf(c.name), glyphSlug: glyphOf(it), title: it.name }));
    const d = demos.find(d => d.tools.includes(c.name) || (it.figure && d.figure === it.figure));
    const run = runs.get(c.name);
    it.run = `${ORIGIN}${pageURL(run.file)}#${run.anchor}`;
    if (d) it.demo = d.demo;                                         // else its recorded run (asJson): featured order still puts demos first
    items.push(it);
  }

  // --------------------------------------------------------------------------- outside entries
  const asOf = ctx.landscape.refreshed_on || ctx.landscape.verified_on || ctx.built.slice(0, 10);
  const projectData = new Map(ctx.landscape.projects.map(p => [p.name, p]));
  // Schema 1's fields keep their schema-1 values (summary is our notes first, as before); `what` is the plain line.
  for (const u of ctx.upstreams) {
    const p = projectData.get(u.name);
    const where = place(u.areas || [], `software/vendor/upstreams/registry.yaml ${u.name}`);
    const what = plainText(u.what) || composeWhat(p) || null;
    const notes = [p?.notes, p?.license_note].filter(Boolean).map(plainText).join(' ') || null;
    items.push({ type: 'upstream', status: u.status, name: u.name, url: u.url, summary: p?.notes || u.what || u.policy, policy: u.policy,
      license: u.license, stars: u.stars, last_push: u.last_push, id: `project-${slugify(u.name)}`, kind: 'project', ...where,
      what, notes, updated: u.last_push || null, raw: { ...p, ...u } });
  }
  // A library is 'used' only when landscape.json says so (a real dependency); otherwise it is tracked for reference.
  for (const l of ctx.landscape.libraries) {
    const where = place(l.areas || [], `docs/research/landscape.json library ${l.name}`);
    const what = plainText(l.what || l.use || l.role) || null, notes = [l.notes, l.license_note].filter(Boolean).map(plainText).join(' ') || null;
    items.push({ type: 'library', status: l.status || 'reference', name: l.name, url: l.url || `https://github.com/${l.name}`,
      license: l.license_spdx, stars: l.stars, last_push: l.last_push, summary: l.use || l.role || l.notes || '', id: `library-${slugify(l.name)}`, kind: 'library',
      ...where, what, notes, updated: l.last_push || l.released || null, raw: l });
  }
  for (const b of ctx.landscape.benchmarks) {
    const where = place(b.areas || [], `docs/research/landscape.json benchmark ${b.name}`);
    const unverified = b.status === 'unverified';
    const what = plainText(b.what || [b.tasks, b.size, b.venue || b.paper].filter(Boolean).join(' · ')) || null;
    const notes = [b.notes, b.ground_truth && `Ground truth: ${b.ground_truth}.`, b.data_license && `Data licence: ${b.data_license}.`,
      b.license_note && `Licence: ${b.license_note}.`,
      unverified && `Listed from its paper or site; tasks${b.license_note ? ' and data' : ', data and licence'} not yet checked.`].filter(Boolean).map(plainText).join(' ') || null;
    items.push({ type: 'benchmark', status: unverified ? 'unverified' : 'reference', name: b.name, url: b.url, license: b.license_spdx || b.license,
      stars: b.stars, summary: [b.tasks || b.notes, b.size, b.venue || b.paper].filter(Boolean).join(' · ') || (unverified ? 'Listed from its paper or site; tasks, data and licence not yet checked.' : ''),
      id: `benchmark-${slugify(b.name)}`, kind: 'benchmark', ...where, what, notes, updated: b.last_push || null, raw: b });
  }
  items.unshift(...demos);

  // --------------------------------------------------------------------------- outside covers: the data they draw
  const areaName = slug => nodes.get(slug)?.title || BUCKETS[slug]?.title || slug;
  /** The one number (or fact) a cover shows in large type. */
  const headlineOf = it => {
    const src = it.raw || {};
    if (it.stars != null && Number.isFinite(Number(it.stars))) return { number: shortNumber(Number(it.stars)), unit: '★ GitHub stars' };
    const size = String(src.size || '').match(/^([\d,.]+)\s+([^,;(]+)/);
    if (size) return { number: size[1], unit: size[2].trim().slice(0, 24) };
    if (src.venue) return { text: src.venue, unit: 'paper' };
    const arxiv = String(src.paper || '').match(/arxiv\s+(\S+)/i) || String(it.url || '').match(/arxiv\.org\/abs\/(\S+)/);
    if (arxiv) return { text: 'arXiv', unit: arxiv[1] };
    if (src.version) return { text: `v${src.version}`, unit: src.released ? `released ${src.released}` : 'version' };
    if (it.status === 'unverified') return { text: 'Unverified', unit: 'listed from its site' };
    if (it.status === 'adopted' || it.status === 'used') return { text: 'In use', unit: 'cad-agent builds on it' };
    const host = String(it.url || '').match(/^https?:\/\/(?:www\.)?([^/]+)/)?.[1];
    if (host && host !== 'github.com') return { text: host, unit: 'its home' };
    return host ? { text: 'On GitHub', unit: 'stars not recorded yet' } : null;
  };
  const CLIENT = [[/claude/, 'Claude Code'], [/codex/, 'Codex'], [/cursor/, 'Cursor'], [/gemini|antigravity/, 'Gemini'], [/grok/, 'Grok'],
    [/copilot/, 'Copilot'], [/vscode/, 'VS Code'], [/^mcp/, 'MCP'], [/skills\.sh/, 'skills.sh'], [/kicad-plugin/, 'KiCad plugin'],
    [/github-action/, 'GitHub Action'], [/^cli$/, 'CLI'], [/web/, 'Web app'], [/desktop/, 'Desktop app'], [/standalone/, 'Standalone app']];
  const human = s => s.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/[-_]/g, ' ').trim();
  /** What it makes (processes) or where it runs (clients), else its areas: the band along the cover's foot. */
  const bandOf = it => {
    const src = it.raw || {};
    const procs = [...new Set((src.processes || []).map(human).filter(p => p && !/^general$|only$/i.test(p)))];
    if (procs.length) return { label: 'makes', items: procs };
    const clients = [...new Set((src.clients || []).map(c => CLIENT.find(([re]) => re.test(c.toLowerCase()))?.[1] || human(c)))];
    if (clients.length) return { label: 'runs in', items: clients };
    const areas = it.areas.filter(a => !BUCKETS[a]).map(areaName);
    return areas.length ? { label: it.kind === 'library' ? 'used for' : it.kind === 'benchmark' ? 'scores' : 'areas', items: areas } : null;
  };

  // --------------------------------------------------------------------------- derived fields
  const ids = new Set();
  for (const it of items) {
    if (ids.has(it.id)) throw new Error(`catalogue: two entries have the id ${it.id}`);
    ids.add(it.id);
    if (!it.areas.length) it.areas = ['unplaced'];
    it.family = licenceFamily(it.license);
    it.audit = auditOf(it);
  }
  // Our pages take the first of their figures that no demo, tool or earlier page shows (README and the main guides
  // first), else a cover drawn from their outline.
  const PAGE_ORDER = ['guide', 'research', 'lesson', 'skill', 'agent'];
  const BOOST = new Set(['README.md', 'docs/toolkit.md', 'docs/mechanical/compliant.md', 'docs/practice/common-issues.md', 'docs/research/agent-workflow/landscape.md', 'docs/lessons/README.md']);
  const pagesFirst = items.filter(it => it.page && !it.cover)
    .sort((a, b) => (BOOST.has(b.page.file) - BOOST.has(a.page.file)) || PAGE_ORDER.indexOf(a.kind) - PAGE_ORDER.indexOf(b.kind));
  for (const it of pagesFirst) {
    let f;
    [it.cover, f] = await takeFigure(it.figures.map(x => x.src));
    if (it.cover) continue;
    const lessons = it.kind === 'lesson' && !/README\.md$/.test(it.page.file) ? (it.page.body.replace(/```[\s\S]*?```/g, '').match(/^### /gm) || []).length : 0;
    it.cover = generated(it.id, pageCover({ kind: KIND_LABEL[it.kind], glyphSlug: glyphOf(it), tint: TINT[tone(it)] || TINT.unplaced, sections: sectionsOf(it.page.body), lessons, title: it.name }));
  }
  // Outside entries: drawn from their own data (catalog-art.mjs outsideCover).
  for (const it of items.filter(it => !it.cover)) {
    const src = it.raw || {};
    let family = familyFor({ kernel: src.kernel, name: it.name, areas: it.areas, text: [it.what, src.use, src.role].filter(Boolean).join(' ') });
    // A benchmark's glyph is what it scores (KiCad boards, CadQuery code, meshes), else the benchmark's own bars.
    if (it.kind === 'benchmark' && (!family || ['parts', 'agent'].includes(family.key))) family = FAMILIES.find(f => f.key === 'benchmark');
    it.cover = generated(it.id, outsideCover({ kind: it.kind, family, glyphSlug: glyphOf(it), tint: TINT[tone(it)] || TINT.unplaced,
      headline: headlineOf(it), license: it.license, licFamily: it.family, status: it.status, band: bandOf(it), name: it.name }));
  }
  // Featured: a fixed score, so the order is the same on every build and agents can rely on it.
  const STATUS_SCORE = { adopted: 12, used: 12, trial: 8, ours: 6, candidate: 2, reference: 1, unverified: -4, rejected: -12 };
  for (const it of items) {
    it.score = (it.cover.figure ? 20 : 0) + (it.demo ? 14 : 0) + 5 * (LEVELS.indexOf(it.maturity) + 1) +
      (STATUS_SCORE[it.status] || 0) + 3 * Math.log10((it.stars || 0) + 1) + (it.page && BOOST.has(it.page.file) ? 30 : 0);
  }
  const kindIndex = Object.fromEntries(KINDS.map((k, i) => [k.kind, i]));
  const order = it => kindIndex[it.kind] ?? kindIndex.skill;
  items.sort((a, b) => order(a) - order(b) || (a.kind === 'demo' ? 0 : b.score - a.score));
  // Related: entries that share an area (another kind first), else the domain.
  for (const it of items) {
    const real = it.areas.filter(a => !BUCKETS[a]);
    if (!real.length) { it.related = []; continue; }
    const near = items.filter(o => o !== it && o.areas.some(a => real.includes(a)));
    const wide = items.filter(o => o !== it && !near.includes(o) && o.domains.some(d => it.domains.includes(d)));
    it.related = [...near.filter(o => o.kind !== it.kind), ...near.filter(o => o.kind === it.kind), ...wide].slice(0, 6).map(o => o.id);
  }

  // --------------------------------------------------------------------------- catalog.json
  const asJson = it => {
    const o = { type: it.type, status: it.status, name: it.name, url: it.url };
    // Schema-1 fields as schema 1 wrote them: a null stays null, an absent one stays absent.
    for (const k of ['summary', 'how', 'policy', 'license', 'stars', 'last_push', 'markdown', 'source']) if (it[k] !== undefined) o[k] = it[k];
    if (it.doc) o.doc = it.doc;
    if (it.run) o.run = it.run;
    if (it.confidence) o.confidence = it.confidence;
    Object.assign(o, { id: it.id, kind: it.kind, areas: it.areas, maturity: it.maturity, what: it.what || null, notes: it.notes || null,
      cover: abs(it.cover.src), demo: it.demo || it.run || null, related: it.related, licence_family: it.family, updated: it.updated || null });
    if (it.mode) o.mode = it.mode;
    if (it.audit) o.audit = { ...it.audit, report: abs(it.audit.report) };
    if (it.cover.anim) o.cover_animated = abs(it.cover.anim);
    return o;
  };
  const catalog = {
    schema: 'cad-agent-catalog/2', origin: ORIGIN, repo: REPO, revision: ctx.revision, built: ctx.built, tagline: ctx.tagline, description: ctx.description,
    index: `${ORIGIN}/catalog/index.json`, page: `${ORIGIN}/catalog`,
    fields: CATALOG_FIELDS,
    items: items.map(asJson),
  };
  files.set('catalog.json', JSON.stringify(catalog, null, 2) + '\n');

  // --------------------------------------------------------------------------- catalog/index.json and one file per node
  const inNode = slug => items.filter(it => it.areas.includes(slug) || it.domains.includes(slug));
  const countKinds = list => list.reduce((a, it) => (a[it.kind] = (a[it.kind] || 0) + 1, a), {});
  const brief = it => { const o = asJson(it); delete o.summary; delete o.related; return o; };
  const nodeUrl = slug => `${ORIGIN}/catalog?area=${slug}`, nodeJson = slug => `${ORIGIN}/catalog/${slug}.json`;
  const areaRules = rulesByArea(ctx.profiles, new Set([...nodes.values()].filter(n => n.level === 'area').map(n => n.slug)));
  /** Counts by level: a domain counts the rules of its areas. */
  const confidenceIn = slug => {
    const rules = [...areaRules].filter(([a]) => a === slug || nodes.get(a).domain === slug).flatMap(([, list]) => list);
    return { tools: tally(inNode(slug).filter(it => it.kind === 'tool')), ...(rules.length ? { rules: tally(rules) } : {}) };
  };
  const issueLinks = n => (n.issues || []).map(i => `${REPO}/issues/${i}`);
  const writeNode = (slug, extra) => {
    const list = inNode(slug);
    files.set(`catalog/${slug}.json`, JSON.stringify({ schema: 'cad-agent-catalog-area/1', origin: ORIGIN, revision: ctx.revision, fields: AREA_FIELDS, item_fields: `${ORIGIN}/catalog.json (fields)`, ...extra,
      count: list.length, kinds: countKinds(list), confidence: confidenceIn(slug), page: nodeUrl(slug), index: `${ORIGIN}/catalog/index.json`, items: list.map(brief) }, null, 2) + '\n');
    return list.length;
  };
  const index = {
    schema: 'cad-agent-catalog-index/1', origin: ORIGIN, revision: ctx.revision, built: ctx.built, fields: INDEX_FIELDS,
    how: 'Pick a domain or area, fetch its json (every entry placed there, with its url, its Markdown twin for our pages and tools, the call for tools, and its cover), then open the entry. ' +
      'catalog.json has every entry. The page takes the same filters as URL parameters: kind, area, q, status, licence, maturity, demo, sort.',
    catalog: `${ORIGIN}/catalog.json`, page: `${ORIGIN}/catalog`, areas_source: `${REPO}/blob/dev/docs/areas.yaml`,
    count: items.length, kinds: KINDS.map(k => ({ tab: k.tab, kinds: k.kind === 'skill' ? ['skill', 'agent'] : [k.kind], label: k.label,
      count: items.filter(it => tabOf(it.kind) === k.tab).length, page: `${ORIGIN}/catalog?kind=${k.tab}` })),
    maturity: ctx.areas.maturity,
    domains: ctx.areas.domains.map(d => ({ slug: d.slug, title: d.title, scope: d.scope, maturity: d.maturity,
      count: writeNode(d.slug, { slug: d.slug, title: d.title, scope: d.scope, maturity: d.maturity, level: 'domain',
        areas: (d.areas || []).map(a => ({ slug: a.slug, title: a.title, maturity: a.maturity, json: nodeJson(a.slug) })) }),
      json: nodeJson(d.slug), page: nodeUrl(d.slug),
      areas: (d.areas || []).map(a => ({ slug: a.slug, title: a.title, scope: a.scope, maturity: a.maturity, priority: a.priority || [], projects: a.projects || [],
        count: writeNode(a.slug, { slug: a.slug, title: a.title, scope: a.scope, maturity: a.maturity, level: 'area', domain: d.slug,
          priority: a.priority || [], projects: a.projects || [], issues: issueLinks(a), topics: (a.topics || []).map(t => ({ slug: t.slug, title: t.title, scope: t.scope, maturity: t.maturity, issues: issueLinks(t) })) }),
        kinds: countKinds(inNode(a.slug)), confidence: confidenceIn(a.slug), json: nodeJson(a.slug), page: nodeUrl(a.slug), issues: issueLinks(a) })),
    })),
    buckets: Object.entries(BUCKETS).map(([slug, b]) => ({ slug, ...b, count: writeNode(slug, { slug, ...b, level: 'bucket' }), json: nodeJson(slug), page: nodeUrl(slug) })),
  };
  files.set('catalog/index.json', JSON.stringify(index, null, 2) + '\n');

  // --------------------------------------------------------------------------- the page
  // The rail's maturity key links to the page that explains the levels.
  const levelsHref = pageLink('docs/vision.md#maturity-how-an-area-grows', 'the catalogue\'s maturity key');
  if (!levelsHref) throw new Error('the catalogue\'s maturity key links to docs/vision.md, which is not on the site');
  const body = catalogPage({ ...ctx, items, demos, nodes, index, levelsHref });
  const counts = items.reduce((a, it) => (a[it.type] = (a[it.type] || 0) + 1, a), {});
  return { catalog, files, body, counts, items };
}

// ----------------------------------------------------------------------------- HTML
const fmtMonth = iso => iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
const fmtDay = iso => iso ? new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
const plural = (n, one, many) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

function catalogPage({ ORIGIN, items, demos, nodes, index, areas, safeUrl, levelsHref }) {
  const LEVELS = levelsOf(areas), levelNo = m => LEVELS.indexOf(m) + 1;
  const site = u => (u?.startsWith(ORIGIN) ? u.slice(ORIGIN.length) || '/' : u);
  const title = it => it.kind === 'tool' ? `<span class="cmd-prefix">cad-agent </span>${esc(it.command)}`
    : it.kind === 'project' || it.kind === 'library' ? (it.name.includes('/') ? `<span class="owner">${esc(it.name.split('/')[0])}/</span>${esc(it.name.split('/').slice(1).join('/'))}` : esc(it.name))
      : esc(it.name);
  const areaTitle = s => BUCKETS[s]?.title || nodes.get(s)?.title || s;
  const statusText = s => (STATUS_STYLE[s] || STATUS_STYLE.reference)[2];
  /** A maturity bar: a segment per level, the first `level` of them filled, so a reader can count the steps. `sr`: its
   * words for screen readers; left out (and the bar hidden from them) where the level's word is printed beside it. */
  const bar = (m, sr = true) => `<span class="mat-dots" data-level="${levelNo(m)}"${sr ? ` title="Maturity ${levelNo(m)} of ${LEVELS.length}: ${esc(m)}"` : ' aria-hidden="true"'}>${
    LEVELS.map((_, i) => `<i${i < levelNo(m) ? ' class="on"' : ''}></i>`).join('')}${sr ? `<span class="sr">maturity ${levelNo(m)} of ${LEVELS.length}, ${esc(m)}</span>` : ''}</span>`;
  const maturity = m => m ? `<span class="mat" data-level="${levelNo(m)}" title="Maturity ${levelNo(m)} of ${LEVELS.length}: ${esc(m)}">${bar(m, false)}${esc(m)}</span>` : '';
  const img = (c, w = 400, h = 300, load = 'lazy') => `<img src="${esc(c.src)}"${c.anim ? ` data-anim="${esc(c.anim)}"` : ''} width="${w}" height="${h}" alt="" loading="${load}" decoding="async">`;
  const tokens = it => [...it.areas, ...it.domains].join(' ');

  const card = (it, i) => {
    const k = KIND[it.kind] || KIND.skill;
    const azKey = (it.kind === 'project' || it.kind === 'library' ? it.name.split('/').pop() : it.kind === 'tool' ? it.command : it.name).toLowerCase();
    const text = [it.name, it.what, it.notes, it.policy, it.license, KIND_LABEL[it.kind], statusText(it.status), it.mode,
      ...it.areas.map(areaTitle), ...it.domains.map(areaTitle), ...(it.audit?.observations.map(f => f.label) || [])].filter(Boolean).join(' ').toLowerCase();
    const realAreas = it.areas.filter(a => !BUCKETS[a]);
    const area = realAreas.length
      ? `<a class="card-area" href="/catalog?area=${esc(realAreas[0])}" data-gallery-link>${esc(areaTitle(realAreas[0]))}</a>${realAreas.length > 1 ? `<span class="more" title="${esc(realAreas.slice(1).map(areaTitle).join(', '))}">+${realAreas.length - 1}</span>` : ''}`
      : it.areas[0] === 'cross-cutting' ? `<a class="card-area" href="/catalog?area=cross-cutting" data-gallery-link>Across all areas</a>` : '';
    const outside = ['project', 'library', 'benchmark'].includes(it.kind);
    const facts = outside ? `<p class="card-facts"><span class="lic lic-${it.family}" title="Licence">${esc(it.license || 'no licence')}</span>` +
      (it.stars != null ? `<span class="stars" title="GitHub stars">★ ${Number(it.stars).toLocaleString('en-US')}</span>` : '') +
      (it.last_push ? `<span title="Last push ${esc(fmtDay(it.last_push))}">pushed <time datetime="${esc(it.last_push)}">${esc(fmtMonth(it.last_push))}</time></span>` : '') + '</p>' : '';
    const meta = area || it.maturity ? `<p class="card-meta">${area}${maturity(it.maturity)}</p>` : '';
    const call = it.how ? `<cad-copy class="card-call" text="${esc(it.how)}" label="Copy call"><code>${esc(it.how)}</code></cad-copy>` : '';
    const notes = catalogueAuditHTML(it.audit, it.notes, outside ? it.policy : '');
    const badge = it.mode ? `<span class="pill pill-mode pill-${esc(it.mode)}">${esc(MODE_LABEL[it.mode])}</span>` : '';
    return `<li class="card cat-card" id="${esc(it.id)}" data-item data-type="${esc(it.type)}" data-kind="${esc(k.tab)}" data-tone="${esc(it.domains[0] || it.areas[0])}" data-area="${esc(tokens(it))}" data-status="${esc(it.status)}" data-licence="${esc(it.family)}" data-maturity="${esc(it.maturity || 'none')}"${it.demo ? ' data-demo="1"' : ''} data-sort-recent="${esc(it.updated || '')}" data-sort-stars="${esc(it.stars ?? '')}" data-sort-maturity="${it.maturity ? LEVELS.indexOf(it.maturity) + 1 : ''}" data-sort-az="${esc(azKey)}" data-text="${esc(text)}"${i >= LIMIT ? ' data-over' : ''}>
<h3 class="card-name"><a href="${esc(site(safeUrl(it.doc || it.url)))}">${title(it)}</a></h3>
<p class="card-kicker"><span class="pill pill-kind">${esc(KIND_LABEL[it.kind])}</span>${badge}<span class="pill pill-${esc(it.status)}">${esc(statusText(it.status))}</span></p>
${it.what ? `<p class="card-what">${esc(it.what)}</p>` : ''}${facts}${meta}${call}${notes}
<div class="card-cover" data-fit="${it.cover.fit}">${img(it.cover)}</div></li>`;
  };

  // The "Play with it" strip: every demo in the data file's order; animated covers play while in view.
  const play = demos.length ? `<section class="play" aria-labelledby="play-title"><div class="play-head"><h2 id="play-title">Play with it</h2>
<p>Demos you can drive or watch, and renders from our own tools. Every picture comes from the code that does the work.</p>${demos.length > 4 ? `<a class="play-all" href="/catalog?kind=demos#demos" data-gallery-link>All ${demos.length} demos <span aria-hidden="true">→</span></a>` : ''}</div>
<ul class="play-strip" data-n="${demos.length}">${demos.map((d, i) => `<li class="play-tile" data-tone="${esc(d.domains[0] || 'unplaced')}"><a href="${esc(site(d.url))}">
<span class="play-cover" data-fit="${d.cover.fit}">${img(d.cover, 640, 400, i < 4 ? 'eager' : 'lazy').replace('<img ', '<img data-anim-view ')}</span>
<span class="play-text"><span class="pill pill-mode pill-${esc(d.mode)}">${esc(MODE_LABEL[d.mode])}</span><span class="play-name">${esc(d.name)}</span><span class="play-what">${esc(d.what)}</span></span></a></li>`).join('')}</ul></section>` : '';

  // Kind tabs: plain links to the sections without script; the gallery makes them tabs. Their nouns name the status
  // line's count ("3 of 25 tools", "1 of 8 research pages").
  const byTab = t => items.filter(it => tabOf(it.kind) === t);
  const tabs = `<nav class="cat-tabs" aria-label="Kinds" data-gallery-tabs><a href="#cat-results" data-tab="">All <span class="count" data-count>${items.length}</span></a>${KINDS.map(k =>
    `<a href="#${k.tab}" data-tab="${k.tab}" data-item-noun="${esc(k.one)}" data-items-noun="${esc(k.many)}">${esc(k.label)} <span class="count" data-count>${byTab(k.tab).length}</span></a>`).join('')}</nav>`;

  // Area tree: domains fold; each area shows its glyph, maturity and count. data-tone gives each panel and row its
  // domain's tints and ink (web/catalog.css).
  const areaLink = (slug, label, n, extra = '', cls = '') => `<a class="area-link${cls ? ' ' + cls : ''}" href="/catalog?area=${esc(slug)}" data-gallery-link data-facet="area" data-value="${esc(slug)}"${extra}>${label}<span class="count" data-count>${n}</span></a>`;
  const glyphUse = slug => `<svg class="glyph" viewBox="0 0 100 100" aria-hidden="true" focusable="false"><use href="#g-${esc(GLYPHS[slug] ? slug : DOMAIN_GLYPH[slug] || 'unplaced')}"/></svg>`;
  const count = slug => items.filter(it => it.areas.includes(slug) || it.domains.includes(slug)).length;
  // Domains with entries start open: on a wide screen the tree is the page's map. (The sheet on small screens folds
  // them again, except the chosen one: kit/ui/gallery.js.)
  // The key: each level's bar and word, lowest first; hovering or focusing a word shows what the level means.
  const key = `<div class="tree-key"><p class="key-head"><span id="key-title">Maturity</span> <a href="${esc(levelsHref)}">What the levels mean</a></p>
<ol class="key-scale" aria-labelledby="key-title">${areas.maturity.map(({ level, means }) => `<li tabindex="0">${bar(level, false)}<span class="key-word">${esc(level)}</span><span class="key-means"><span class="sr">: </span>${esc(means)}</span></li>`).join('')}</ol></div>`;
  const tree = `<nav class="cat-areas" aria-labelledby="areas-title"><h2 class="side-title" id="areas-title">Areas</h2>
${key}<ul class="area-tree">
<li data-tone="cross-cutting">${areaLink('', `${glyphUse('cross-cutting')}<span class="area-name">All areas</span>`, items.length, ' aria-current="true"')}</li>
${areas.domains.map(d => `<li><details class="dom" data-domain="${esc(d.slug)}" data-tone="${esc(d.slug)}"${count(d.slug) ? ' open' : ''}><summary>${glyphUse(d.slug)}<span class="area-name">${esc(d.title)}</span><span class="count" data-count-of="area:${esc(d.slug)}">${count(d.slug)}</span></summary><ul>
<li>${areaLink(d.slug, `<span class="area-name">All<span class="sr"> in ${esc(d.title.replace(/^./, c => c.toLowerCase()))}</span></span>`, count(d.slug), ` data-label="${esc(d.title)}"`, 'dom-all')}</li>
${(d.areas || []).map(a => `<li>${areaLink(a.slug, `${glyphUse(a.slug)}<span class="area-name">${esc(a.title)}</span>${bar(a.maturity)}`, count(a.slug), ` data-maturity="${esc(a.maturity)}"`)}</li>`).join('')}</ul></details></li>`).join('')}
${Object.entries(BUCKETS).filter(([slug]) => count(slug)).map(([slug, b]) => `<li class="bucket" data-tone="${esc(slug)}">${areaLink(slug, `${glyphUse(slug)}<span class="area-name">${esc(b.title)}</span>`, count(slug))}</li>`).join('')}
</ul></nav>`;

  const option = (name, value, label, n) => `<label class="opt"><input type="checkbox" name="${name}" value="${esc(value)}"><span>${label}</span><span class="count" data-count>${n}</span></label>`;
  const statuses = STATUS_ORDER.filter(s => items.some(it => it.status === s));
  const filters = `<form class="cat-filters" data-gallery-filters aria-labelledby="filters-title"><h2 class="side-title" id="filters-title">Filters</h2>
<fieldset><legend>Status</legend>${statuses.map(s => option('status', s, esc(statusText(s).replace(/^./, c => c.toUpperCase())), items.filter(it => it.status === s).length)).join('')}</fieldset>
<fieldset><legend>Licence</legend>${Object.entries(LICENCES).map(([f, l]) => option('licence', f, l, items.filter(it => it.family === f).length)).join('')}</fieldset>
<fieldset><legend>Maturity of its area</legend>${LEVELS.map(m => option('maturity', m, `${bar(m, false)}${esc(m.replace(/^./, c => c.toUpperCase()))}`, items.filter(it => it.maturity === m).length)).join('')}</fieldset>
<fieldset><legend>Only</legend>${option('demo', '1', 'Has a demo', items.filter(it => it.demo).length)}</fieldset>
<button type="button" class="button clear-all" data-gallery-clear>Clear all filters</button></form>`;

  // One panel per domain, area and bucket, shown above the results when it is the chosen area: what it covers, how
  // mature it is and where to help. An area with nothing yet says so.
  const nodePanel = (slug, n, level) => {
    const issues = (n.issues || []).map(i => `<a href="https://github.com/Valpatel/cad-agent/issues/${esc(i)}">#${esc(i)}</a>`).join(', ');
    const priority = (n.priority || []).includes('demo') ? '<span class="pill pill-mode">Good demo</span>' : '';
    return `<div class="area-panel" data-gallery-when="area:${esc(slug)}" data-tone="${esc(n.domain || slug)}" hidden>${glyphUse(slug)}<div><p class="eyebrow">${esc(level)}${n.maturity ? ` · ${esc(n.maturity)}` : ''}</p>
<h2>${esc(n.title)} ${priority}</h2><p>${esc(n.scope)}</p>${n.maturity ? `<p class="area-maturity">${maturity(n.maturity)} ${esc(areas.maturity.find(m => m.level === n.maturity)?.means || '')}.</p>` : ''}
${issues ? `<p class="area-issues">Work on it: ${issues}.</p>` : ''}<p class="area-json">For agents: <a href="/catalog/${esc(slug)}.json">catalog/${esc(slug)}.json</a></p></div></div>`;
  };
  const panels = [...areas.domains.flatMap(d => [nodePanel(d.slug, { ...d, domain: d.slug }, 'Domain'),
    ...(d.areas || []).map(a => nodePanel(a.slug, { ...a, domain: d.slug }, `Area in ${d.title}`))]),
    ...Object.entries(BUCKETS).map(([slug, b]) => nodePanel(slug, { ...b, domain: slug }, 'Bucket'))].join('');

  const sections = KINDS.map(k => {
    const list = byTab(k.tab);
    if (!list.length) return '';
    return `<section class="group cat-section" id="${k.tab}" data-group="${k.tab}"${list.length > LIMIT ? ' data-more' : ''}>${k.anchor ? `<span class="anchor" id="${k.anchor}"></span>` : ''}
<header class="cat-section-head"><h2>${esc(k.label)} <span class="count" data-group-count>${list.length}</span></h2><p>${esc(k.blurb)}</p></header>
<ul class="cards cat-grid">${list.map(card).join('')}</ul>
<a class="see-all" href="/catalog?kind=${k.tab}" data-gallery-link data-gallery-more data-gallery-js>See all <span data-group-count>${list.length}</span> ${esc(k.many)} <span aria-hidden="true">→</span></a></section>`;
  }).join('');

  const domains = areas.domains.length, areaCount = areas.domains.reduce((n, d) => n + (d.areas || []).length, 0);
  const quick = ['snap fit', 'FEA', 'KiCad', 'build123d', 'MCP', 'OpenSCAD', 'slicer'];
  const placedOut = items.filter(it => ['project', 'library', 'benchmark'].includes(it.kind) && it.areas[0] !== 'unplaced').length;
  return `${glyphSprite([...new Set([...Object.keys(GLYPHS)])])}
<cad-gallery class="catalog" tab-param="kind" limit="${LIMIT}" item-noun="entry" items-noun="entries" data-overview>
<section class="cat-hero"><p class="eyebrow"><span class="status-dot"></span>Catalogue · ${items.length} entries · ${domains} domains, ${areaCount} areas</p>
<h1>Everything we map, <span>demonstrate</span> or build.</h1>
<p class="hero-description">Other people's open-source projects, libraries and benchmarks come first; our own tools, guides and lessons fill the gaps. All of it sorted into the areas of hardware design it serves.</p>
<div class="cat-search" role="search" data-gallery-js><label class="sr" for="q">Search the catalogue</label><svg class="search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>
<input id="q" name="q" type="search" placeholder="Search ${items.length} entries: snap fit, FEA, KiCad, MIT…" aria-label="Search the catalogue" autocomplete="off" data-gallery-search><kbd class="search-key" aria-hidden="true">/</kbd></div>
<p class="quick" data-gallery-js><span>Try</span>${quick.map(q => `<a href="/catalog?q=${encodeURIComponent(q)}" data-gallery-link>${esc(q)}</a>`).join('')}</p>
<p class="agent-line"><b>Agents:</b> start at <a href="/catalog/index.json">catalog/index.json</a> (areas, counts, links), then one area's file, such as <a href="/catalog/compliant-mechanisms.json">catalog/compliant-mechanisms.json</a>. Everything: <a href="/catalog.json">catalog.json</a>.${placedOut ? '' : ' Outside entries are not placed in areas yet.'}</p></section>
${play}
<div class="cat-bar">${tabs}</div>
<div class="cat-body"><aside class="cat-side" id="cat-side" aria-label="Areas and filters" data-gallery-sheet data-gallery-js><div class="sheet-panel">
<div class="sheet-head"><p class="sheet-title">Areas and filters</p><button type="button" class="button primary" data-gallery-sheet-close>Show results</button></div>
${tree}${filters}</div></aside>
<div class="cat-main" id="cat-results" data-gallery-results>
<div class="cat-toolbar"><button type="button" class="button sheet-open" aria-controls="cat-side" aria-expanded="false" data-gallery-sheet-open data-gallery-js>Areas and filters <span class="count" data-gallery-active></span></button>
<p id="filter-status" class="filter-status" role="status" aria-live="polite" data-gallery-status>${items.length} entries</p>
<label class="sort" data-gallery-js><span class="sort-label">Sort</span><select id="sort" name="sort" aria-label="Sort" data-gallery-sort>${SORTS.map(([v, l]) => `<option value="${v}"${v === 'recent' || v === 'stars' || v === 'maturity' ? ' data-dir="desc"' : ''}>${l}</option>`).join('')}</select></label></div>
<div class="cat-chips" role="group" data-gallery-chips aria-label="Active filters"></div>
${panels}
<p class="cat-empty" data-gallery-empty hidden>No entries match. Try fewer words or clear the filters.</p>
<p class="cat-empty" data-gallery-empty-scope hidden>Nothing in <b data-gallery-scope-name></b> yet. No tool, guide or outside project is placed here so far; the panel above says what it covers and how far it has come.</p>
<p class="cat-empty" data-gallery-empty-kind hidden>No <span data-gallery-kind-name></span> in <b data-gallery-scope-name></b> yet. <a href="/catalog?kind=" data-gallery-link>Show every kind in it</a></p>
${sections}</div></div>
</cad-gallery><script type="module" src="/kit/ui/gallery.js"></script>`;
}
