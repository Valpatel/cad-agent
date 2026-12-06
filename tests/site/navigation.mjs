/** Shared navigation diagnostics for the website, catalogue and Python-generated diagram browser suites.
 * The website suite also uses a per-part boundary that turns a failed navigation into a finding of its own part (#686).
 *
 * `navigate(page, url, options)` calls `page.goto(url, options)` with exactly the arguments given. On success it only
 * watched the page's own events: it writes nothing and asks the preview server nothing. On failure it keeps, within
 * about two seconds, what the browser and the preview server saw of that navigation, writes a receipt under
 * /tmp/cad-agent-navigation-* (the CI job uploads /tmp/cad-agent-*), prints one evidence line and rethrows the
 * original error unchanged. A fault in the evidence is recorded in it, never thrown over the navigation's error.
 * For the main frame's document requests the receipt says which of Playwright's events (request, response,
 * requestfinished, requestfailed) each got and when, which routes the page and its context had, and, for a request a
 * route handler took, when the handler ran and ended and how each fetch, fulfill or continue it made settled
 * (`watchRoutes`). Most of the suite's navigations pass through no route handler at all, and the receipt says so;
 * some do, such as the homepage viewer gate's planted control (layout/motion.mjs), whose handler fetches the
 * document through fetchThrough and fulfils it.
 *
 * `fetchThrough(route)` does the same for a test-side `route.fetch` (the preview server's record of the path and its
 * sockets), aborts the route and adds the failure to its part's findings; `partHandler` wraps a route handler so
 * such a failure belongs to the part that registered it instead of crashing the run as an unhandled rejection.
 *
 * `runPart(name, action)` runs one part of the suite. A part that ends on a failed navigation reports one finding,
 * which keeps the original message, and its own browser contexts are closed; any other error propagates as before.
 * One navigation is retried, once, only when its receipt shows the documented WebKit stall (#686): a page.goto timeout
 * at about:blank whose document request got no response, finish or failure event, with no route on the page, while
 * the preview server finished every same-path request with an HTTP 200. Each retry is printed with that evidence, and
 * a run allows only a few (`stallRetryLimit`); see retryClassifiedStall. Nothing else is retried, no timeout is
 * changed and no other failure becomes a pass: the finding fails the run.
 * The receipt says what each side recorded; it does not say why a navigation stalled. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const parts = new AsyncLocalStorage();
const failures = new WeakMap();   // the original error -> { error, evidence, receipt }
let sources = {};                 // { serverEvidence(pathname, since), generatedDocument(url), testLag: [{ at, lateMs }], fullEvidenceLimit, stallRetryLimit }
let fullEvidenceKept = 0;

/** The preview server's record and this process's lag, which only the suite's entry point can reach, and how many
 * failures in a run keep full evidence (DOM, screenshot and receipt): after that, only the evidence line, with the
 * browser's and the server's record. A part that goes on after each failed navigation (wide layouts catches each of
 * its 40) cannot then keep 40 screenshots. Planted controls and probes that bring their own folder do not count.
 * `stallRetryLimit` is how many classified stall retries the run allows in all (#686, default 2). Calling it starts a
 * new run: both counts begin again. */
export function configureNavigation({ serverEvidence, generatedDocument, testLag, fullEvidenceLimit = Infinity, stallRetryLimit = STALL_RETRY_LIMIT } = {}) {
  sources = { serverEvidence, generatedDocument, testLag, fullEvidenceLimit, stallRetryLimit };
  fullEvidenceKept = 0;
  stallRetries = []; stallRetriesUsed = 0;
}

/** URLs as the receipts keep them: origin and path, no credentials, query or fragment. */
export const cleanURL = value => {
  if (value === 'about:blank') return value;
  try { const u = new URL(value); return /^https?:$/.test(u.protocol) ? (u.origin + u.pathname).slice(0, 300) : u.protocol; }
  catch { return '[unavailable URL]'; }
};
/** Text as the receipts keep it: every URL in it cleaned, at most 300 characters. */
export const cleanText = value => String(value).replace(/https?:\/\/[^\s"'<>]+/g, cleanURL).slice(0, 300);

/** Bound a browser action from Node; clear the timer when the action finishes. */
export const bounded = async (action, ms, what, onTimeout) => {
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(action), new Promise((_, reject) => {
      timer = setTimeout(() => {
        const error = new Error(`${what} exceeded ${ms} ms`);
        onTimeout?.(error);
        reject(error);
      }, ms);
    })]);
  } finally { clearTimeout(timer); }
};

/** The page's own state when the navigation failed: which document, how far it got, its styles, fonts and images. */
function domSnapshot() {
  const nav = document.querySelector('cad-nav'), panel = document.querySelector('.cad-nav-panel');
  const css = node => node ? { display: getComputedStyle(node).display, position: getComputedStyle(node).position, overflowY: getComputedStyle(node).overflowY } : null;
  return { readyState: document.readyState, body: !!document.body, fontSet: document.fonts?.status || 'unavailable',
    fonts: [...(document.fonts || [])].slice(0, 12).map(f => ({ family: f.family, status: f.status })),
    styleCount: document.styleSheets.length,
    styles: [...document.querySelectorAll('link[rel=stylesheet]')].slice(0, 12).map(l => ({ href: l.href, sheet: !!l.sheet })),
    images: [...document.images].slice(0, 12).map(i => ({ href: i.src, complete: i.complete, width: i.naturalWidth })),
    navPresent: !!nav, navReady: nav?.hasAttribute('data-ready') || false, navStyle: css(nav), panelStyle: css(panel) };
}

/** `page.goto(url, options)`, and on failure the evidence of both sides before the original error is rethrown.
 * `diag`: `where` (which iteration, for people), `viewport` and `javaScriptEnabled` (as the caller set them),
 * `evidence` (a folder for the receipt instead of a new /tmp/cad-agent-navigation-*), `planted` (a planted control:
 * always full evidence, not counted against fullEvidenceLimit) and `plantEvidenceFault` (the planted control's fault
 * inside the evidence collection). */
export async function navigate(page, url, options, diag = {}) {
  try { return await navigateOnce(page, url, options, diag); }
  // the retry keeps a receipt of its own: a folder the caller gave holds the first attempt's
  catch (error) { return await retryClassifiedStall(error, () => navigateOnce(page, url, options, { ...diag, evidence: undefined }), url, diag); }
}

/** One `page.goto` with its failure evidence: what `navigate` did before the classified retry (#686). */
async function navigateOnce(page, url, options, diag) {
  const began = Date.now(), pending = new Map(), active = new WeakSet(), listeners = [];
  const events = { responses: [], failed: [], console: [], pageerror: [], lifecycle: [], committed: [], observerErrors: [] };
  const counts = Object.fromEntries(Object.keys(events).map(k => [k, 0]));
  let pendingCount = 0;
  const record = (kind, row) => { counts[kind]++; if (events[kind].length < 24) events[kind].push({ atMs: Date.now() - began, ...row() }); };
  const watch = (name, callback) => {
    const guarded = value => { try { callback(value); } catch (error) { record('observerErrors', () => ({ message: cleanText(error.message) })); } };
    listeners.push([name, guarded]); page.on(name, guarded);
  };
  const requestInfo = request => ({ url: cleanURL(request.url()), method: cleanText(request.method()), type: cleanText(request.resourceType()) });
  // The main frame's document requests (at most 8), and which of Playwright's events each one got: the record of the
  // hop between the browser's network stack and the test process (#686). Only times are kept on the way.
  const documents = new Map();
  const documentOf = request => documents.get(request);
  const finish = request => { if (active.delete(request)) pendingCount--; pending.delete(request); };
  watch('request', request => {
    if (!active.has(request)) { active.add(request); pendingCount++; }
    if (pending.size < 24) pending.set(request, { ...requestInfo(request), startedAt: Date.now() });
    let main = false;   // a service worker's request has no frame, and frame() throws for it
    try { main = documents.size < 8 && request.isNavigationRequest() && request.frame() === page.mainFrame(); } catch { /* not the main frame's */ }
    if (main) documents.set(request, { url: request.url(), requestAt: Date.now() });
  });
  watch('requestfinished', request => { finish(request); const d = documentOf(request); if (d) d.finishedAt = Date.now(); });
  watch('requestfailed', request => {
    finish(request);
    const d = documentOf(request);
    if (d) Object.assign(d, { failedAt: Date.now(), failure: request.failure()?.errorText ?? 'unknown' });
    record('failed', () => ({ ...requestInfo(request), error: cleanText(request.failure()?.errorText || 'unknown') }));
  });
  watch('response', response => {
    const d = documentOf(response.request());
    if (d) Object.assign(d, { respondedAt: Date.now(), status: response.status() });
    const entry = pending.get(response.request());
    if (entry) Object.assign(entry, { status: response.status(), respondedAt: Date.now() });
    record('responses', () => ({ url: cleanURL(response.url()), status: response.status(), navigation: response.request().isNavigationRequest() }));
  });
  watch('console', message => record('console', () => ({ type: cleanText(message.type()), text: cleanText(message.text()) })));
  watch('pageerror', error => record('pageerror', () => ({ message: cleanText(error.message) })));
  watch('framenavigated', frame => { if (frame === page.mainFrame()) record('committed', () => ({ url: cleanURL(frame.url()) })); });
  for (const name of ['domcontentloaded', 'load', 'crash', 'close']) watch(name, () => record('lifecycle', () => ({ name })));
  try {
    return await (options === undefined ? page.goto(url) : page.goto(url, options));
  } catch (error) {
    // Known as a failed navigation before any evidence is taken, so even broken evidence code leaves it a finding.
    const kept = { error, evidence: null, receipt: null };
    if (error && typeof error === 'object') failures.set(error, kept);
    try { await keepEvidence(error, kept, { page, url, options, diag, began, pending, documents, events, counts, pendingCount: () => pendingCount }); }
    catch (fault) {   // keepEvidence records its own faults; this is the fault it could not record
      kept.evidenceError = cleanText(fault?.stack || fault);
      try { console.log('Navigation failure evidence unavailable: ' + kept.evidenceError.split('\n')[0]); } catch { /* never over the error */ }
    }
    throw error;
  } finally {
    for (const [name, callback] of listeners) page.off(name, callback);
  }
}

/* The classified retry (#686; owner-approved 2026-12-06). Hosted WebKit occasionally leaves a navigation at about:blank:
 * the page sees the main-frame document request and then nothing (no response, finish or failure event, no commit),
 * while the preview server records the same path answered with an HTTP 200 it finished writing. The investigation on
 * #686 places the loss inside the browser; its cause is unknown. Exactly that signature, read from the failed
 * navigation's own receipt, gets one more page.goto with the same arguments on the same page. Everything else fails
 * at once, as before: a timeout after the document committed or got any response event, an HTTP error, an aborted or
 * unfinished server response, a page with routes, evidence that could not be collected, a planted control, an
 * assertion. Each retry, and each matching stall that is refused one, prints a `Navigation stall retry (#686):` line
 * (and a GitHub warning annotation in Actions) with the first attempt's evidence and receipt, so the rate stays
 * countable. A navigation gets at most one retry; a run gets at most `stallRetryLimit` (configureNavigation), and a
 * matching stall past that fails with its original error. The retry changes no timeout or assertion. It does not
 * show the stall's cause or that the retry would avoid it: a second stall fails the navigation. Only WebKit is retried.
 * Limit: the retry reuses the caller's page, so the caller's own listeners on it also see the first attempt's document
 * request, then its cancellation (`requestfailed`, "Load request cancelled" in WebKit), then the retry's request. A
 * caller that records every failed request (website-browser.mjs, "routes and copy buttons") still reports that
 * cancelled request after a passed retry: the stall stays visible, as a failure, there too. */
const STALL_RETRY_LIMIT = 2;
let stallRetries = [];   // this run's report rows: each retry's start and outcome, and each matching stall refused one
let stallRetriesUsed = 0;

/** Whether a failed navigation's receipt shows the documented stall signature: `{ matches, unmet }`, where `unmet` lists
 * each condition the receipt does not show (all of them must hold). Pure: it reads only the error and the evidence. */
export function stallSignature(error, evidence, url) {
  const unmet = [], need = (ok, what) => { if (!ok) unmet.push(what); };
  need(error?.name === 'TimeoutError' && /^page\.goto: Timeout \d+ms exceeded\./.test(String(error?.message)),
    'the error is not a page.goto timeout');
  if (!evidence) return { matches: false, unmet: [...unmet, 'no evidence was kept for the navigation'] };
  need(!evidence.evidenceError, 'the evidence collection failed');
  // the owner approved the retry for the documented WebKit stall only; every recorded occurrence is WebKit
  need(evidence.engine?.name === 'webkit', `the engine is ${cleanText(evidence.engine?.name ?? 'not known')}, not WebKit`);
  need(evidence.currentURL === 'about:blank', `the page is at ${evidence.currentURL}, not about:blank`);
  need(evidence.committed?.sinceBegan === false && evidence.counts?.committed === 0, 'the main frame committed a document');
  need(!evidence.events?.lifecycle?.some(e => e.name === 'crash' || e.name === 'close'), 'the page crashed or closed');
  need(!evidence.events?.responses?.some(r => r.navigation), 'a navigation response was observed');
  const routing = evidence.routing;
  need(routing?.watched === true && Array.isArray(routing.page) && !routing.page.length && Array.isArray(routing.context) && !routing.context.length
    && Array.isArray(evidence.routeHops) && !evidence.routeHops.length && (!Array.isArray(evidence.documents) || evidence.documents.every(d => typeof d.route === 'string')),
    'the page or its context has routes or route hops, or they are not known');
  const docs = evidence.documents;
  if (!Array.isArray(docs)) unmet.push('the main-frame document record is unavailable');
  else {
    need(docs.some(d => d.url === cleanURL(url) && d.events?.request === true), 'no main-frame request for the target document was observed');
    need(docs.every(d => d.events && !d.events.response && !d.events.requestfinished && !d.events.requestfailed),
      'a main-frame document got a response, finish or failure event');
  }
  const s = evidence.server;
  if (!s || s.unavailable) unmet.push('no preview server record');
  else {
    need(s.coversWindow === true, 'the preview server record does not cover the navigation');
    const rows = new Map([...(s.matchingFirst ?? []), ...(s.matching ?? [])].map(r => [r.id, r]));
    need(s.matchingCount >= 1, 'the preview server received no request for the path');
    need(rows.size === s.matchingCount, 'the preview server record lists fewer same-path requests than it counted');
    need([...rows.values()].every(r => r.status === 200 && r.finishedAt && !r.aborted),
      'a same-path server request was not a finished, unaborted HTTP 200');
  }
  return { matches: !unmet.length, unmet };
}

/** The rows `Navigation stall retry (#686):` lines have reported in this run (configureNavigation starts a new run):
 * the suites print them again in their closing summary. */
export const navigationRetries = () => stallRetries.map(row => ({ ...row }));

function reportRetry(row) {
  stallRetries.push(row);
  const line = JSON.stringify(row);
  console.log('Navigation stall retry (#686): ' + line);
  if (process.env.GITHUB_ACTIONS === 'true')
    console.log(`::warning title=Navigation stall retry (#686)::${row.outcome}: ${row.url} (${row.where ?? row.part ?? 'no part'}); first attempt evidence ${row.firstAttempt.receipt ?? 'in the evidence line above'}`);
}

/** After `navigateOnce` failed with `error`: one retry when its receipt shows the stall signature and the run's
 * limit allows it; otherwise the original error, unchanged. */
async function retryClassifiedStall(error, again, url, diag) {
  const first = navigationFailure(error);
  let verdict;
  try {
    verdict = diag.planted ? { matches: false, unmet: ['a planted control is never retried'] } : stallSignature(error, first?.evidence, url);
    if (verdict.matches && parts.getStore()?.deadline) verdict = { matches: false, unmet: ['the part\'s deadline has passed'] };
  } catch (fault) { verdict = { matches: false, unmet: ['the stall classification failed: ' + cleanText(fault?.message)] }; }
  if (!verdict.matches) {
    if (!diag.planted) try { console.log('Navigation not retried (#686 stall signature not shown): ' + verdict.unmet.join('; ')); } catch { /* never over the error */ }
    throw error;
  }
  const e = first.evidence, limit = sources.stallRetryLimit ?? STALL_RETRY_LIMIT;
  const used = stallRetriesUsed;
  const row = { part: e.part, where: e.where, url: e.url, waitUntil: e.waitUntil, engine: e.engine, retry: used + 1, limit,
    firstAttempt: { error: e.error.message.split('\n')[0], elapsedMs: e.elapsedMs, currentURL: e.currentURL,
      documents: e.documents.map(documentLine), serverMatching: e.server.matchingCount,
      serverStatuses: [...new Map([...(e.server.matchingFirst ?? []), ...(e.server.matching ?? [])].map(r => [r.id, r.status])).values()],
      receipt: first.receipt } };
  if (used >= limit) {
    first.retry = { outcome: 'not retried: run limit reached', limit };
    reportRetry({ ...row, retry: null, outcome: 'not retried: run limit reached' });
    throw error;
  }
  stallRetriesUsed++;   // counted before the retry awaits anything, so two lanes cannot both take the last one
  reportRetry({ ...row, outcome: 'retrying' });
  try {
    const response = await again();
    reportRetry({ ...row, outcome: 'passed on retry' });
    return response;
  } catch (second) {
    const kept = navigationFailure(second);
    if (kept) kept.retryOf = first;
    reportRetry({ ...row, outcome: 'failed again on retry', retryError: cleanText(String(second?.message).split('\n')[0]), retryReceipt: kept?.receipt ?? null });
    throw second;
  }
}

async function keepEvidence(error, kept, { page, url, options, diag, began, pending, documents, events, counts, pendingCount }) {
  const scope = parts.getStore(), failed = Date.now();
  const pendingNow = () => [...pending.values()].map(entry => ({ ...entry, ageMs: failed - entry.startedAt }));
  const evidence = { part: scope?.name ?? null, where: diag.where ?? null, url: cleanURL(url),
    waitUntil: options?.waitUntil ?? 'load', timeout: options?.timeout ?? 'the page default (30000 ms unless the context changed it)',
    began, elapsedMs: failed - began, error: { name: cleanText(error?.name), message: cleanText(error?.message) }, captureErrors: [] };
  if (diag.viewport !== undefined) evidence.viewport = diag.viewport;
  if (diag.javaScriptEnabled !== undefined) evidence.javaScriptEnabled = diag.javaScriptEnabled;
  let folder = diag.evidence;
  const full = diag.planted || diag.evidence !== undefined || ++fullEvidenceKept <= (sources.fullEvidenceLimit ?? Infinity);
  if (!full) evidence.fullEvidence = `skipped: the first ${sources.fullEvidenceLimit} failures in this run kept theirs`;
  try {
    if (diag.plantEvidenceFault) throw new Error('planted evidence-collection fault');
    evidence.currentURL = '[unavailable URL]';
    try { evidence.currentURL = cleanURL(page.url()); } catch (fault) { evidence.captureErrors.push('URL: ' + cleanText(fault.message)); }
    // whether the main frame committed any document since this navigation began, and whether the page is now on the
    // URL it was sent to (it can be, without a commit, when it was already there)
    evidence.committed = { sinceBegan: counts.committed > 0, pageOnTarget: evidence.currentURL === evidence.url };
    try {
      const browser = page.context().browser();
      evidence.viewport ??= page.viewportSize();
      evidence.engine = browser ? { name: browser.browserType().name(), version: browser.version() } : { unavailable: 'no browser behind this page' };
    } catch (fault) { evidence.engine = { unavailable: cleanText(fault.message) }; }
    try {
      const lag = sources.testLag ? sources.testLag.filter(l => l.at >= began) : null;
      evidence.testProcessLag = lag ? { maxMs: Math.max(0, ...lag.map(l => l.lateMs)), samplesOver20ms: lag.slice(-10) }
        : { unavailable: 'no test-process lag record configured' };
    } catch (fault) { evidence.testProcessLag = { unavailable: cleanText(fault.message) }; }
    if (full) {
      try { folder ??= await mkdtemp(path.join(tmpdir(), 'cad-agent-navigation-')); }
      catch (fault) { evidence.captureErrors.push('receipt folder: ' + cleanText(fault.message)); }
    }
    // The DOM, a screenshot and the server's record at once, each bounded, so the whole costs about two seconds.
    const server = sources.serverEvidence
      ? bounded(() => sources.serverEvidence(new URL(url).pathname, began - 1000), 2500, 'server record')
      : Promise.resolve({ unavailable: 'no preview server record configured' });
    const generated = sources.generatedDocument
      ? bounded(() => sources.generatedDocument(url), 2000, 'generated HTML inspection')
      : Promise.resolve({ unavailable: 'no generated site configured' });
    const skipped = Promise.reject(new Error('not taken: full evidence skipped'));
    skipped.catch(() => {});
    const hops = routeHopsOf(page, began);
    const [dom, png, record, artifact, , planted] = await Promise.allSettled([
      full ? bounded(() => page.evaluate(domSnapshot), 1000, 'diagnostic capture') : skipped,
      full ? bounded(() => page.screenshot({ type: 'png', fullPage: false, timeout: 1000 }), 1000, 'diagnostic capture') : skipped,
      server, generated,
      bounded(() => hopBodySizes(hops), 1000, 'route fetch body sizes'),
      // a planted control's action at the moment the navigation has failed (a late fulfil), before the record is read
      diag.planted && diag.afterFailure ? bounded(diag.afterFailure, 1000, 'planted after-failure action') : Promise.resolve()]);
    evidence.generatedDocument = artifact.status === 'fulfilled' ? artifact.value : { unavailable: 'generated HTML inspection failed or exceeded its deadline' };
    if (planted.status === 'rejected') evidence.captureErrors.push('planted after-failure action: ' + cleanText(planted.reason?.message));
    if (!full) { /* the DOM and screenshot were not taken */ }
    else if (dom.status === 'fulfilled') {
      evidence.dom = dom.value;
      try { evidence.dom.styles = evidence.dom.styles?.map(({ href, ...sheet }) => ({ ...sheet, href: href ? cleanURL(href) : null, path: href ? new URL(href).pathname : null })); }
      catch (fault) { evidence.captureErrors.push('DOM styles: ' + cleanText(fault.message)); }
      try { evidence.dom.images = evidence.dom.images?.map(({ href, ...image }) => ({ ...image, href: cleanURL(href) })); }
      catch (fault) { evidence.captureErrors.push('DOM images: ' + cleanText(fault.message)); }
    } else evidence.captureErrors.push('DOM: ' + cleanText(dom.reason?.message));
    if (!full) { /* no screenshot */ }
    else if (png.status === 'rejected') evidence.captureErrors.push('screenshot: ' + cleanText(png.reason?.message));
    else if (png.value.length > 2 * 1024 * 1024) evidence.captureErrors.push('screenshot exceeded 2 MiB; not retained');
    else if (folder) {
      try { await writeFile(path.join(folder, 'navigation-failure.png'), png.value); evidence.screenshot = 'navigation-failure.png'; }
      catch (fault) { evidence.captureErrors.push('screenshot: ' + cleanText(fault.message)); }
    }
    evidence.server = record.status === 'fulfilled' ? record.value : { unavailable: cleanText(record.reason?.message) };
    // said in words, so an empty `matching` is not read as "never received" when the record does not reach back
    if (evidence.server && 'coversWindow' in evidence.server) evidence.server.coverage = evidence.server.coversWindow
      ? 'the server record covers every request received since 1 s before this navigation began'
      : 'NOT COVERED: the server dropped requests received since 1 s before this navigation began, so a missing request proves nothing';
  } catch (fault) { evidence.evidenceError = cleanText(fault?.stack || fault); }
  // The browser's record as it stands after the captures (a late response still counts); elapsedMs stays the failure's.
  evidence.pendingCount = pendingCount(); evidence.pending = pendingNow(); evidence.counts = { ...counts }; evidence.events = events;
  try { Object.assign(evidence, documentRecord(page, began, documents)); }
  catch (fault) { evidence.documents = { unavailable: cleanText(fault?.message) }; }
  if (!full) evidence.receipt = null;
  else try {
    folder ??= await mkdtemp(path.join(tmpdir(), 'cad-agent-navigation-'));
    evidence.receipt = folder;
    await writeFile(path.join(folder, 'navigation-failure.json'), JSON.stringify(evidence, null, 2) + '\n');
  } catch (fault) { evidence.receipt = null; evidence.captureErrors.push('receipt: ' + cleanText(fault.message)); }
  Object.assign(kept, { evidence, receipt: evidence.receipt });
  try { console.log('Navigation failure evidence: ' + JSON.stringify(evidenceLine(evidence))); }
  catch (fault) { console.log('Navigation failure evidence unavailable: ' + cleanText(fault.message)); }
}

/** One line for the log: enough to tell which side stalled without opening the receipt. */
function evidenceLine(e) {
  const s = e.server ?? {}, at = r => ({ id: r.id, receivedMs: r.receivedAt - e.began, status: r.status ?? null,
    responseBody: r.responseBody, headersMs: r.headersAt ? r.headersAt - r.receivedAt : null, finishedMs: r.finishedAt ? r.finishedAt - r.receivedAt : null, socket: r.socket?.id ?? r.socket });
  return { part: e.part, where: e.where, url: e.url, error: e.error.message.split('\n')[0], waitUntil: e.waitUntil, elapsedMs: e.elapsedMs, engine: e.engine,
    currentURL: e.currentURL, generatedDocument: e.generatedDocument, committed: e.committed, pendingCount: e.pendingCount,
    pendingDocuments: e.pending.filter(r => r.type === 'document').map(r => ({ url: r.url, ageMs: r.ageMs, status: r.status ?? null })),
    routing: e.routing, documents: Array.isArray(e.documents) ? e.documents.map(documentLine) : e.documents,
    routeHops: e.routeHops?.length ? e.routeHops : undefined,
    failed: e.events.failed.length, testLagMaxMs: e.testProcessLag?.maxMs ?? null,
    server: s.unavailable ? { unavailable: s.unavailable } : { coversWindow: s.coversWindow, openSockets: s.openSockets,
      matchingCount: s.matchingCount, matchingBasis: s.matchingBasis, matchingFirst: s.matchingFirst?.map(at), matchingLast: s.matching?.slice(-3).map(at), requests: s.window?.requests,
      unanswered: s.window?.unanswered?.length, unfinished: s.window?.unfinished,
      socketsWithoutRequest: s.window?.socketsWithoutRequest?.length, lagMaxMs: s.lag?.maxMs },
    evidenceError: e.evidenceError, captureErrors: e.captureErrors.length ? e.captureErrors : undefined, fullEvidence: e.fullEvidence, receipt: e.receipt };
}

/** The failed navigation behind `error`, or behind its cause or the errors it aggregates: { error, evidence, receipt }. */
export function navigationFailure(error, seen = new Set()) {
  if (!error || typeof error !== 'object' || seen.has(error) || seen.size > 20) return null;
  seen.add(error);
  if (failures.has(error)) return failures.get(error);
  for (const inner of [error.cause, ...(Array.isArray(error.errors) ? error.errors : [])]) {
    const found = navigationFailure(inner, seen);
    if (found) return found;
  }
  return null;
}

/** Read the artifact from a planted standalone navigation. The caller checks the evidence specific to its server. */
export async function checkNavigationReceipt(attempt, { url, waitUntil, where, dir, file }) {
  let receipt;
  await assert.rejects(attempt, error => {
    const failure = navigationFailure(error);
    assert.equal(failure?.error, error, 'the original page.goto error must reach the suite');
    assert.match(error.message, /page\.goto:/);
    receipt = failure.receipt;
    assert.ok(receipt, 'the failed navigation must retain an artifact');
    return true;
  });
  assert.equal(path.dirname(receipt), tmpdir());
  assert.match(path.basename(receipt), /^cad-agent-navigation-/);
  const json = await readFile(path.join(receipt, 'navigation-failure.json'), 'utf8');
  assert.doesNotMatch(json, /private-navigation-control/);
  const record = JSON.parse(json);
  assert.equal(record.url, url);
  assert.equal(record.waitUntil, waitUntil);
  assert.equal(record.where, where);
  assert.equal(record.documents.find(doc => doc.url === url)?.events.requestfailed, true);
  const html = await readFile(path.join(dir, file));
  assert.equal(record.generatedDocument.file, file);
  assert.equal(record.generatedDocument.bytes, html.length);
  assert.equal(record.generatedDocument.sha256, createHash('sha256').update(html).digest('hex'));
  return record;
}

/** Count each browser context a part opens (browser.newPage opens one too) as that part's, so a part stopped by a
 * failed navigation can have exactly its own closed, never the other lane's. A context opened from a Playwright event
 * listener (page.on) or from a route handler not wrapped with partHandler runs outside any part: it belongs to no
 * part and stays open until the browser closes. Wrap such handlers with partHandler. */
export function ownContexts(browser) {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const scope = parts.getStore();
    if (scope?.deadline) throw scope.deadline;
    const context = await newContext(...args);
    // The browser may finish opening a context after its part's deadline and cleanup.
    if (scope?.deadline) {
      try { await closeContext(context); }
      catch (error) { console.error(`Closing a late browser context failed: ${cleanText(error.message)}`); }
      throw scope.deadline;
    }
    scope?.contexts.add(context);
    return context;
  };
}

/* Route hops (#686). Which hop loses a stalled document: the route handler never called, its fetch never returned,
 * its fulfil (or continue) resolved or threw while the page never committed, or no handler at all. watchRoutes(browser)
 * wraps route, unroute and unrouteAll on every context the browser opens and on every page those contexts open, so a
 * failed navigation's receipt can say which routes the page and its context had, and for each navigation request a
 * handler took: when each handler ran and ended, and each fetch, fulfill, continue, abort or fallback it made, when
 * it was called, and when and how it settled. A request that is not a navigation request passes straight through, so
 * on the success path the cost is one isNavigationRequest() per routed request. The record is bounded: weak maps
 * keyed by Playwright's own objects, at most 8 hops per page, 4 handlers and 8 calls per hop. Recording never throws
 * into a handler and never changes what a handler or a route method returns or throws.
 * Pages a watched context opens by other means (a popup, window.open) are watched from the context's 'page' event.
 * Limits: a route registered with `times` stays listed after Playwright drops it; Playwright itself continues a
 * request no pattern matches, inside its driver, a hop the test process cannot see; and a page or context opened
 * before watchRoutes, or not through browser.newContext (a persistent context), is not watched: its receipt says its
 * routes are not known rather than that it has none. */
const routeTables = new WeakMap();   // a page or context -> [{ url, pattern, handler, wrapped }]
const hopsByPage = new WeakMap();    // a page -> its last 8 route hops for navigation requests
const hopOf = new WeakMap();         // a Playwright Request -> its hop
const wrappedRoutes = new WeakSet(); // routes whose methods are already recorded
const ROUTE_METHODS = ['fetch', 'fulfill', 'continue', 'abort', 'fallback'];
const firstLine = error => cleanText(String(error?.message ?? error).split('\n')[0]);   // Playwright's call log follows
const describePattern = url => typeof url === 'string' ? cleanText(url) : url instanceof RegExp ? cleanText(String(url)).slice(0, 120) : typeof url === 'function' ? '[a URL predicate]' : cleanText(String(url));

/** Record the route hops of every context `browser` opens from now on, and of the pages those contexts open. */
export function watchRoutes(browser) {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (...args) => {
    const context = await newContext(...args);
    try {
      watchTarget(context);
      // a popup or window.open page: the 'page' event comes before the test's own listeners see it
      context.on('page', page => { try { watchTarget(page); } catch { /* unwatched: its receipt says not known */ } });
      const newPage = context.newPage.bind(context);
      context.newPage = async (...pageArgs) => { const page = await newPage(...pageArgs); try { watchTarget(page); } catch { /* unwatched */ } return page; };
    } catch { /* this context's routes stay unwatched; its receipts say so */ }
    return context;
  };
}

/** Wrap one page's or context's route, unroute and unrouteAll (exported for the unit tests). */
export function watchTarget(target) {
  if (routeTables.has(target)) return target;
  const table = [], route = target.route.bind(target), unroute = target.unroute.bind(target), unrouteAll = target.unrouteAll.bind(target);
  target.route = (url, handler, ...rest) => {
    const entry = { url, pattern: describePattern(url), handler, wrapped: hopHandler(handler, describePattern(url)) };
    table.push(entry);
    return route(url, entry.wrapped, ...rest);
  };
  target.unroute = (url, handler) => {
    // the same URL test as Playwright's unroute (urlMatchesEqual): regular expressions by source and flags
    const gone = table.filter(e => sameRouteURL(e.url, url) && (!handler || e.handler === handler));
    for (const e of gone) table.splice(table.indexOf(e), 1);
    if (!handler || !gone.length) return handler ? unroute(url, handler) : unroute(url);
    return Promise.all(gone.map(e => unroute(url, e.wrapped))).then(() => {});
  };
  target.unrouteAll = (...args) => { table.length = 0; return unrouteAll(...args); };
  routeTables.set(target, table);
  return target;
}

const sameRouteURL = (a, b) => a instanceof RegExp && b instanceof RegExp ? a.source === b.source && a.flags === b.flags : a === b;

/** `handler`, recording when it ran and ended for a navigation request; any other request goes straight to it. */
function hopHandler(handler, pattern) {
  return function (route, ...rest) {
    const row = startHop(route, pattern);
    if (!row) return handler.call(this, route, ...rest);
    const end = (outcome, error) => { try { Object.assign(row, { endedAt: Date.now(), outcome }, error && { error: firstLine(error) }); } catch { /* never over the handler */ } };
    let result;
    try { result = handler.call(this, route, ...rest); }
    catch (error) { end('threw', error); throw error; }
    return Promise.resolve(result).then(value => { end('returned'); return value; }, error => { end('threw', error); throw error; });
  };
}

function startHop(route, pattern) {
  try {
    const request = route.request();
    if (!request.isNavigationRequest()) return null;
    let hop = hopOf.get(request);
    if (!hop) {
      hop = { url: cleanURL(request.url()), at: Date.now(), handlers: [], calls: [], callsDropped: 0 };
      hopOf.set(request, hop);
      try {
        const page = request.frame().page();
        const ring = hopsByPage.get(page) ?? [];
        hopsByPage.set(page, ring);
        ring.push(hop);
        if (ring.length > 8) ring.shift();
      } catch { /* a request with no page: kept by its request only */ }
    }
    if (!wrappedRoutes.has(route)) { wrappedRoutes.add(route); recordRouteCalls(route, hop); }
    const row = { pattern, at: Date.now(), endedAt: null, outcome: 'running' };
    if (hop.handlers.length < 4) hop.handlers.push(row);
    return row;
  } catch { return null; }   // recording failed: the handler runs as if unwatched
}

/** Own-property wrappers over the route's fetch, fulfill, continue, abort and fallback, recording each call. */
function recordRouteCalls(route, hop) {
  for (const method of ROUTE_METHODS) {
    const original = route[method];
    if (typeof original !== 'function') continue;
    route[method] = function (...args) {
      let call = null;
      try { call = { method, at: Date.now(), settledAt: null, outcome: 'pending' }; if (hop.calls.length < 8) hop.calls.push(call); else hop.callsDropped++; }
      catch { /* unrecorded */ }
      const settle = (outcome, extra) => { try { if (call) Object.assign(call, { settledAt: Date.now(), outcome }, extra); } catch { /* never over the call */ } };
      let result;
      try { result = original.apply(route, args); }
      catch (error) { settle('threw', { error: firstLine(error) }); throw error; }
      return Promise.resolve(result).then(value => {
        if (method !== 'fetch') settle('resolved');
        else {
          let status = null; try { status = value.status(); } catch { /* not a response */ }
          settle('resolved', { status });
          try { if (call) Object.defineProperty(call, 'response', { value, enumerable: false }); } catch { /* no body size then */ }
        }
        return value;
      }, error => { settle('threw', { error: firstLine(error) }); throw error; });
    };
  }
}

/** The route hops of `page`'s navigation requests since `since`. */
const routeHopsOf = (page, since) => { try { return (hopsByPage.get(page) ?? []).filter(hop => hop.at >= since); } catch { return []; } };

/** Each fetched response's body size, read only once a navigation has failed (the success path never reads it). */
async function hopBodySizes(hops) {
  for (const hop of hops) for (const call of hop.calls) {
    if (!call.response || call.bodyBytes !== undefined) continue;
    try { call.bodyBytes = (await call.response.body()).length; } catch (fault) { call.bodyError = cleanText(fault?.message ?? fault); }
  }
}

const hopRow = (hop, began) => {
  const ms = t => (t ? t - began : null);
  return { url: hop.url,
    handlers: hop.handlers.map(h => ({ pattern: h.pattern, ranAtMs: ms(h.at), endedAtMs: ms(h.endedAt), outcome: h.outcome, ...(h.error && { error: h.error }) })),
    calls: hop.calls.map(c => ({ method: c.method, calledAtMs: ms(c.at), settledAtMs: ms(c.settledAt), outcome: c.outcome,
      ...(c.status !== undefined && { status: c.status }), ...(c.bodyBytes !== undefined && { bodyBytes: c.bodyBytes }),
      ...(c.bodyError && { bodyError: c.bodyError }), ...(c.error && { error: c.error }) })),
    ...(hop.callsDropped && { callsDropped: hop.callsDropped }) };
};

/** Which routes the page and its context had when the navigation failed. */
function routingOf(page) {
  let context = null;
  try { context = page.context(); } catch { /* none to read */ }
  const list = target => (target && routeTables.has(target) ? routeTables.get(target).slice(0, 16).map(e => e.pattern) : null);
  const onPage = list(page), onContext = list(context);
  if (onPage !== null && onContext !== null) return { watched: true, page: onPage, context: onContext };
  // one side unknown is not "none": a route there would be missing from the record
  return { watched: false, page: onPage ?? 'not known', context: onContext ?? 'not known',
    note: `routes are not watched for this ${onPage === null ? 'page' : 'context'} (watchRoutes), so whether its requests passed through a route handler is not known` };
}

/** The main frame's document requests: Playwright's events for each, and the route hop it took (or why it took none). */
function documentRecord(page, began, documents) {
  const ms = t => (t ? t - began : null), routing = routingOf(page), hops = routeHopsOf(page, began), shown = new Set();
  const count = list => (Array.isArray(list) ? list.length : 0), routed = count(routing.page) + count(routing.context) > 0;
  const rows = [...documents].map(([request, d]) => {
    const hop = hopOf.get(request);
    if (hop) shown.add(hop);
    let timing;
    try { const t = request.timing(); timing = Object.fromEntries(Object.entries(t).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v) : null])); }
    catch { timing = null; }
    return { url: cleanURL(d.url), requestAtMs: ms(d.requestAt), responseAtMs: ms(d.respondedAt), status: d.status ?? null,
      finishedAtMs: ms(d.finishedAt), failedAtMs: ms(d.failedAt), ...(d.failure && { failure: cleanText(d.failure) }),
      events: { request: true, response: !!d.respondedAt, requestfinished: !!d.finishedAt, requestfailed: !!d.failedAt }, timing,
      route: hop ? hopRow(hop, began) : !routing.watched ? 'not known: routes are not watched for this page or its context'
        : routed ? 'no handler of the test process ran for it, though the page or its context has routes: Playwright continues a request no pattern matches inside its driver, a hop the test process cannot see'
        : 'no route on the page or its context: it did not pass through a route handler' };
  });
  // hops whose request Playwright never reported to the page's 'request' listeners
  return { routing, documents: rows, routeHops: hops.filter(hop => !shown.has(hop)).map(hop => hopRow(hop, began)) };
}

/** A document's row for the evidence line: the receipt keeps its timing too. */
const documentLine = ({ timing, ...row }) => row;

/** A route handler (page.route, context.route) that runs as part of the part that registered it, so a test-side fetch
 * that fails inside it (fetchThrough) is reported by that part instead of crashing the run as an unhandled
 * rejection. The failed fetch has already been recorded and its route aborted; any other error propagates as before. */
export function partHandler(handler) {
  const scope = parts.getStore();
  return async (...args) => {
    try { return await (scope ? parts.run(scope, () => handler(...args)) : handler(...args)); }
    catch (error) { if (!scope?.failures.includes(error)) throw error; }   // only what its part has recorded
  };
}

/** `route.fetch(options)` from the test process to the preview server. On failure: the server's record of the path
 * and its sockets, and this process's lag, in a receipt under /tmp/cad-agent-navigation-*; one evidence line; the
 * failure added to the current part's findings; the route aborted, so the page sees a failed request instead of
 * one that never ends; then the original error rethrown unchanged. No second attempt is made. */
export async function fetchThrough(route, options) {
  const began = Date.now();
  try { return await (options === undefined ? route.fetch() : route.fetch(options)); }
  catch (error) {
    const kept = { error, evidence: null, receipt: null, kind: 'fetch' };
    if (error && typeof error === 'object') failures.set(error, kept);
    parts.getStore()?.failures.push(error);
    try {
      let url = '[unavailable URL]', method;
      try { url = route.request().url(); method = route.request().method(); } catch { /* recorded as unavailable */ }
      const evidence = kept.evidence = { kind: 'test-side fetch (route.fetch)', part: parts.getStore()?.name ?? null, url: cleanURL(url),
        method, began, elapsedMs: Date.now() - began, error: { name: cleanText(error?.name), message: cleanText(error?.message) }, captureErrors: [] };
      evidence.testProcessLag = sources.testLag ? { maxMs: Math.max(0, ...sources.testLag.filter(l => l.at >= began - 1000).map(l => l.lateMs)) } : { unavailable: 'no test-process lag record configured' };
      try {
        evidence.server = sources.serverEvidence ? await bounded(() => sources.serverEvidence(new URL(url).pathname, began - 1000), 2500, 'server record')
          : { unavailable: 'no preview server record configured' };
      } catch (fault) { evidence.server = { unavailable: cleanText(fault.message) }; }
      try {
        const folder = await mkdtemp(path.join(tmpdir(), 'cad-agent-navigation-'));
        await writeFile(path.join(folder, 'fetch-failure.json'), JSON.stringify(evidence, null, 2) + '\n');
        evidence.receipt = kept.receipt = folder;
      } catch (fault) { evidence.captureErrors.push('receipt: ' + cleanText(fault.message)); }
      const s = evidence.server ?? {};
      console.log('Fetch failure evidence: ' + JSON.stringify({ part: evidence.part, url: evidence.url, method, elapsedMs: evidence.elapsedMs,
        error: evidence.error.message.split('\n')[0], testLagMaxMs: evidence.testProcessLag.maxMs ?? null,
        server: s.unavailable ? { unavailable: s.unavailable } : { coversWindow: s.coversWindow, openSockets: s.openSockets,
          matching: s.matching?.slice(-3).map(r => ({ id: r.id, receivedMs: r.receivedAt - began, status: r.status ?? null, finished: !!r.finishedAt, aborted: !!r.aborted, socket: r.socket?.id ?? r.socket })),
          unanswered: s.window?.unanswered?.length, unfinished: s.window?.unfinished, socketsClosedIdle: s.window?.socketsClosedIdle,
          socketsWithoutRequest: s.window?.socketsWithoutRequest?.length, lagMaxMs: s.lag?.maxMs },
        receipt: evidence.receipt }));
    } catch (fault) { kept.evidenceError = cleanText(fault?.stack || fault); }
    try { await route.abort('failed'); } catch { /* the page or route may already be gone */ }
    throw error;
  }
}

/** The finding for a failed navigation or test-side fetch: the original message first, then where its evidence is. */
function failureFinding(name, error, failure, stopped) {
  const original = failure.error, what = failure.kind === 'fetch' ? 'a test-side fetch failed' : 'a navigation failed';
  return `${name}: ${what}${stopped ? ', so this part stopped there' : ' (the part went on)'}: ${String(original.message).trim()}` +
    (error !== original ? `\n  raised as ${error.name}: ${String(error.message).split('\n')[0].slice(0, 300)}` : '') +
    `\n  ${failure.kind === 'fetch' ? 'fetch' : 'navigation'} evidence: ${failure.receipt ?? `no receipt (${failure.evidenceError ? `evidence collection failed: ${failure.evidenceError.split('\n')[0]}` : failure.evidence?.fullEvidence ? `full evidence ${failure.evidence.fullEvidence}; see the evidence line above` : 'see the evidence line above'})`}` +
    (failure.retryOf ? `\n  this was the one classified stall retry (#686); the first attempt's evidence: ${failure.retryOf.receipt ?? 'see its evidence line above'}` : '') +
    (failure.retry ? `\n  it showed the #686 stall signature but was ${failure.retry.outcome} (${failure.retry.limit} per run)` : '');
}

function closeContext(context) {
  return bounded(() => context.close(), 10000, 'closing a context');
}

async function closePartContexts(scope) {
  const left = [...scope.contexts].filter(context => { try { return context.browser()?.contexts().includes(context) ?? true; } catch { return true; } });
  const closed = await Promise.allSettled(left.map(closeContext));
  const cleanup = closed.filter(result => result.status === 'rejected').map(result => cleanText(result.reason?.message));
  return (left.length ? `\n  closed ${left.length - cleanup.length} of ${left.length} browser context(s) the part left open` : '') +
    (cleanup.length ? `; cleanup failed: ${cleanup.join('; ')}` : '');
}

/** Run one part: its findings, plus one for each test-side fetch that failed in it (fetchThrough). A part that ends on
 * a failed navigation, or that throws after one of its fetches failed, reports that as its finding, keeping the
 * original message (and the error it was raised as, if a caller wrapped it), after closing the contexts the part left
 * open. Cleanup is bounded and its faults are added to the finding; they never replace it. Any other error
 * propagates. The per-part deadline fails a stalled action even when it has no pending browser call.
 * A deadline covers asynchronous work while Node can run timers. */
export async function runPart(name, action, { timeoutMs = 25 * 60_000, onTimeout } = {}) {
  const scope = { name, contexts: new Set(), failures: [] };
  const fetched = () => scope.failures.map(error => failureFinding(name, error, navigationFailure(error), false));
  try {
    const result = await bounded(() => parts.run(scope, action), timeoutMs, `browser part "${name}"`, error => {
      scope.deadline = error;
      onTimeout?.(error);  // stop dispatch immediately, including while this part's cleanup is running
    });
    return [...result, ...fetched()];
  }
  catch (error) {
    const failure = navigationFailure(error);
    const deadline = scope.deadline && error === scope.deadline;
    if (!deadline && !failure && !scope.failures.length) throw error;
    // Closing the context can settle route handlers and produce additional fetch receipts.
    const cleanup = await closePartContexts(scope);
    if (deadline) {
      const recorded = fetched();
      if (recorded.length) error.message += '\n' + recorded.join('\n');
      error.message += cleanup;
      console.log(error.message);  // retain the deadline even if another lane threw the first error
      throw error;
    }
    const findings = scope.failures.filter(fetchError => fetchError !== failure?.error).map(fetchError => failureFinding(name, fetchError, navigationFailure(fetchError), false));
    findings.push(failure ? failureFinding(name, error, failure, true)
      : `${name}: after a test-side fetch failed, this part stopped on: ${String(error?.stack || error).slice(0, 2000)}`);
    findings[findings.length - 1] += cleanup;
    return findings;
  }
}

/** Run `parts` ([name, async () => findings]) `lanes` at a time, in the order given, and return their findings in that
 * order, with which parts finished. The log gives each part's time, so a slow one is easy to find. A part that ends on
 * a failed navigation or fetch reports it as its finding and the run goes on (runPart); a part that throws anything
 * else fails the run once the parts already started have finished, so no page is closed under a part still using
 * it. Before that error is thrown, the findings gathered so far are printed: a stall in one part must not vanish
 * behind another part's error. */
export async function inLanes(parts, { lanes = 2, label = 'browser', timeoutMs } = {}) {
  const found = parts.map(() => []), took = parts.map(() => 0), finished = parts.map(() => false), errors = [], start = Date.now();
  const stop = error => { if (!errors.includes(error)) errors.push(error); };
  let next = 0;
  const lane = async () => {
    while (next < parts.length && !errors.length) {
      const i = next++, t = Date.now();
      console.log(`${label}: starting ${parts[i][0]}`);
      try {
        found[i] = await runPart(parts[i][0], parts[i][1], { timeoutMs, onTimeout: stop });
        finished[i] = true;
      } catch (error) { stop(error); }
      took[i] = Math.round((Date.now() - t) / 1000);
      console.log(`${label}: finished ${parts[i][0]} in ${took[i]} s; ${found[i].length} findings, ${errors.length} errors so far`);
    }
  };
  await Promise.all(Array.from({ length: lanes }, lane));
  console.log(`${label}: ${parts.length} parts, ${lanes} at a time, in ${Math.round((Date.now() - start) / 1000)} s: ${parts.map(([name], i) => `${name} ${took[i]} s`).join(', ')}`);
  if (errors.length) {
    const so = found.flat();
    console.log(`${label}: a part threw, so the run stops; ${so.length} finding(s) from the parts that finished first:` +
      (so.length ? '\n' + so.map(f => '- ' + f).join('\n') : ' none'));
    throw errors[0];
  }
  return { found, finished };
}
