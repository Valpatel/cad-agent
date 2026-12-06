// The classified retry of the documented WebKit navigation stall (#686), with inert pages: no browser, site build or
// server is started. A navigation is retried once, and reported, only when its receipt shows the stall signature
// (a page.goto timeout at about:blank, the target document requested with no response, finish or failure event, no
// route, the preview server finished every same-path request with an HTTP 200); a second stall, any other failure
// and a stall past the run's limit fail with their own error.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { configureNavigation, navigate, navigationFailure, runPart, watchTarget } from './navigation.mjs';

const TARGET = 'http://localhost/docs/agent-workflow#install-windows';
const served = (over = {}) => ({ id: 1, status: 200, receivedAt: 1, headersAt: 2, finishedAt: 3, ...over });
const SERVER = { coversWindow: true, matchingCount: 1, matchingFirst: [served()], matching: [served()] };

const stalled = (message = 'page.goto: Timeout 30000ms exceeded.') => {
  const error = new Error(message + '\nCall log:\n  - navigating to "http://localhost/docs/agent-workflow#install-windows", waiting until "load"');
  error.name = 'TimeoutError';
  return error;
};

/** Playwright's route methods, keeping the (watched) handler they are given. */
const routable = target => Object.assign(target, { handlers: [], route: async (url, handler) => { target.handlers.push(handler); },
  unroute: async () => {}, unrouteAll: async () => {} });

/** A page in `engine` whose routes and its context's are watched (and empty), whose goto runs `attempts` in turn. */
function stallPage(attempts, engine = 'webkit') {
  const browser = { browserType: () => ({ name: () => engine }), version: () => '26.0' };
  const page = routable(new EventEmitter()), frame = { page: () => page }, context = watchTarget(routable({ browser: () => browser }));
  Object.assign(page, {
    at: 'about:blank', calls: [], attempts: [...attempts],
    url: () => page.at, context: () => context, mainFrame: () => frame, viewportSize: () => ({ width: 360, height: 800 }),
    evaluate: async () => ({ readyState: 'complete' }), screenshot: async () => Buffer.from('inert'),
    document: (url = 'http://localhost/docs/agent-workflow') => ({ url: () => url, method: () => 'GET', resourceType: () => 'document',
      isNavigationRequest: () => true, frame: () => frame, timing: () => ({}), failure: () => ({ errorText: 'net::ERR_FAILED' }) }),
    async goto(...args) { page.calls.push(args); return page.attempts.shift()(page); },
  });
  watchTarget(page);
  return page;
}
/** The documented stall: the document is requested, nothing else arrives, the page stays at about:blank. */
const stall = error => page => { page.emit('request', page.document()); throw error; };
/** A route handler on the page that ran for a navigation request, then was removed before the navigation failed. */
async function removedRoute(page) {
  const handler = async route => route.continue();
  await page.route('**/held', handler);
  const held = page.document('http://localhost/held');
  await page.handlers[0]({ request: () => held, continue: async () => {}, fulfill: async () => {}, fetch: async () => {}, abort: async () => {}, fallback: async () => {} });
  await page.unroute('**/held', handler);
}
const loads = response => page => {
  const doc = page.document();
  page.emit('request', doc); page.emit('response', { url: doc.url, status: () => 200, request: () => doc });
  page.at = TARGET; page.emit('framenavigated', page.mainFrame()); page.emit('requestfinished', doc);
  return response;
};

async function setUp(t, { server = SERVER, stallRetryLimit, onLine = () => {} } = {}) {
  const evidence = await mkdtemp(path.join(tmpdir(), 'cad-agent-navigation-retry-test-'));
  t.after(() => rm(evidence, { recursive: true, force: true }));
  configureNavigation({ serverEvidence: async () => (typeof server === 'function' ? server() : structuredClone(server)), stallRetryLimit });
  t.after(() => configureNavigation());
  const lines = [];
  t.mock.method(console, 'log', text => { lines.push(String(text)); onLine(String(text), lines); });
  const reports = () => lines.filter(l => l.startsWith('Navigation stall retry (#686): ')).map(l => JSON.parse(l.slice(31)));
  return { evidence, lines, reports };
}
const noListeners = page => assert.deepEqual(page.eventNames(), [], 'every navigation listener is detached');

test('the documented stall is retried once with the same arguments, reported with its evidence, and then passes', async t => {
  const { evidence, lines, reports } = await setUp(t);
  const previous = process.env.GITHUB_ACTIONS;
  process.env.GITHUB_ACTIONS = 'true';
  t.after(() => { if (previous === undefined) delete process.env.GITHUB_ACTIONS; else process.env.GITHUB_ACTIONS = previous; });
  const first = stalled(), response = {}, page = stallPage([stall(first), loads(response)]);
  const options = { waitUntil: 'load', timeout: 30000 };
  assert.equal(await navigate(page, TARGET, options, { where: 'install-windows', evidence }), response);
  assert.deepEqual(page.calls, [[TARGET, options], [TARGET, options]], 'one retry, with the call site\'s exact arguments');
  const [retrying, passed, ...rest] = reports();
  assert.deepEqual(rest, []);
  assert.equal(retrying.outcome, 'retrying'); assert.equal(passed.outcome, 'passed on retry');
  for (const row of [retrying, passed]) {
    assert.equal(row.url, 'http://localhost/docs/agent-workflow'); assert.equal(row.where, 'install-windows');
    assert.equal(row.retry, 1); assert.equal(row.limit, 2);
    assert.equal(row.firstAttempt.currentURL, 'about:blank'); assert.equal(row.firstAttempt.receipt, evidence);
    assert.match(row.firstAttempt.error, /^page\.goto: Timeout 30000ms exceeded\./);
    assert.deepEqual(row.firstAttempt.documents[0].events, { request: true, response: false, requestfinished: false, requestfailed: false });
    assert.equal(row.firstAttempt.serverMatching, 1); assert.deepEqual(row.firstAttempt.serverStatuses, [200]);
  }
  assert.equal(navigationFailure(first).receipt, evidence, 'the first attempt keeps its receipt');
  assert.equal(lines.filter(l => l.startsWith('Navigation failure evidence: ')).length, 1, 'the first attempt\'s evidence line is printed');
  assert.equal(lines.filter(l => l.startsWith('::warning title=Navigation stall retry (#686)::')).length, 2, 'visible as annotations in Actions');
  noListeners(page);
});

test('a second stall in the same navigation fails with its own error and both receipts, after exactly one retry', async t => {
  const { evidence, reports } = await setUp(t);
  const first = stalled(), second = stalled(), page = stallPage([stall(first), stall(second), loads({})]);
  const findings = await runPart('install links', () => navigate(page, TARGET, undefined, { evidence }));
  assert.equal(page.calls.length, 2, 'never a second retry');
  assert.deepEqual(reports().map(r => r.outcome), ['retrying', 'failed again on retry']);
  assert.equal(navigationFailure(second).error, second); assert.equal(navigationFailure(second).retryOf.error, first);
  const retryReceipt = navigationFailure(second).receipt;
  t.after(() => rm(retryReceipt, { recursive: true, force: true }));
  assert.equal(navigationFailure(first).receipt, evidence);
  assert.ok(retryReceipt && retryReceipt !== evidence, 'the retry keeps a receipt of its own; the first attempt\'s is not overwritten');
  assert.equal(reports()[1].retryReceipt, retryReceipt);
  assert.equal(findings.length, 1);
  assert.match(findings[0], /^install links: a navigation failed, so this part stopped there: page\.goto: Timeout 30000ms exceeded\./);
  assert.match(findings[0], /this was the one classified stall retry \(#686\); the first attempt's evidence: /);
  noListeners(page);
});

// Each case changes one thing about the documented stall; each must fail at once with its own error, never retried,
// and say which condition its receipt did not show.
const near = [
  ['a timeout after the document committed', { why: 'the main frame committed a document', act: page => { page.emit('request', page.document()); page.at = TARGET; page.emit('framenavigated', page.mainFrame()); } }],
  ['a timeout after the document got a response (an HTTP error included)', { why: 'a navigation response was observed', act: page => {
    const doc = page.document(); page.emit('request', doc); page.emit('response', { url: doc.url, status: () => 500, request: () => doc }); } }],
  ['a document request that failed', { why: 'got a response, finish or failure event', act: page => { const doc = page.document(); page.emit('request', doc); page.emit('requestfailed', doc); } }],
  ['a document request that finished', { why: 'got a response, finish or failure event', act: page => { const doc = page.document(); page.emit('request', doc); page.emit('requestfinished', doc); } }],
  ['no document request observed', { why: 'no main-frame request for the target document', act: () => {} }],
  ['a request for another document only', { why: 'no main-frame request for the target document', act: page => { page.emit('request', page.document('http://localhost/docs/other')); } }],
  ['a failure that is not a timeout', { why: 'the error is not a page.goto timeout', error: () => Object.assign(new Error('page.goto: net::ERR_CONNECTION_REFUSED at http://localhost/'), { name: 'Error' }) }],
  ['a timeout from another call', { why: 'the error is not a page.goto timeout', error: () => stalled('page.waitForSelector: Timeout 30000ms exceeded.') }],
  ['a goto timeout not raised as a TimeoutError', { why: 'the error is not a page.goto timeout', error: () => Object.assign(stalled(), { name: 'Error' }) }],
  ['a page with a route', { why: 'the page or its context has routes', route: true }],
  ['a context with a route', { why: 'the page or its context has routes', contextRoute: true }],
  ['a route hop left by a route removed before the failure', { why: 'the page or its context has routes or route hops', act: async page => {
    page.emit('request', page.document()); await removedRoute(page); } }],
  ['a page already on another document, with no commit', { why: 'not about:blank', act: page => { page.at = 'http://localhost/docs/other'; page.emit('request', page.document()); } }],
  ['a page that crashed', { why: 'the page crashed or closed', act: page => { page.emit('request', page.document()); page.emit('crash'); } }],
  ['a page that closed', { why: 'the page crashed or closed', act: page => { page.emit('request', page.document()); page.emit('close'); } }],
  ['the same stall in Chromium', { why: 'the engine is chromium, not WebKit', engine: 'chromium' }],
  ['a planted control', { diag: { planted: true } }],
  ['evidence that could not be collected', { why: 'the evidence collection failed', diag: { plantEvidenceFault: true } }],
  ['a server error for the path', { why: 'not a finished, unaborted HTTP 200', server: { ...SERVER, matchingFirst: [served({ status: 500 })], matching: [served({ status: 500 })] } }],
  ['a server response still unfinished', { why: 'not a finished, unaborted HTTP 200', server: { ...SERVER, matchingFirst: [served({ finishedAt: undefined })], matching: [served({ finishedAt: undefined })] } }],
  ['a server response aborted', { why: 'not a finished, unaborted HTTP 200', server: { ...SERVER, matchingFirst: [served({ aborted: true })], matching: [served({ aborted: true })] } }],
  ['one of two same-path server responses unfinished', { why: 'not a finished, unaborted HTTP 200', server: { ...SERVER, matchingCount: 2, matchingFirst: [served(), served({ id: 2, finishedAt: undefined })], matching: [served(), served({ id: 2, finishedAt: undefined })] } }],
  ['more same-path server requests than the record lists', { why: 'lists fewer same-path requests than it counted', server: { ...SERVER, matchingCount: 25 } }],
  ['no same-path request at the server', { why: 'received no request for the path', server: { ...SERVER, matchingCount: 0, matchingFirst: [], matching: [] } }],
  ['a server record that does not cover the window', { why: 'does not cover the navigation', server: { ...SERVER, coversWindow: false } }],
  ['no server record', { why: 'no preview server record', server: { unavailable: 'no preview server record configured' } }],
];
for (const [name, { why, act = page => page.emit('request', page.document()), error = stalled, route, contextRoute, engine, diag = {}, server }] of near) {
  test(`not retried: ${name}`, async t => {
    const { evidence, lines, reports } = await setUp(t, { server });
    const original = error(), page = stallPage([async page => { await act(page); throw original; }, loads({})], engine);
    if (route) await page.route('**/*.svg', async r => r.continue());
    if (contextRoute) await page.context().route('**/*.svg', async r => r.continue());
    await assert.rejects(navigate(page, TARGET, undefined, { evidence, ...diag }), e => e === original);
    assert.equal(page.calls.length, 1, 'failed at once');
    assert.deepEqual(reports(), []);
    // the one line saying which condition the receipt did not show; a planted control is never considered
    const reasons = lines.filter(l => l.startsWith('Navigation not retried (#686 stall signature not shown): '));
    if (diag.planted) assert.deepEqual(reasons, []);
    else { assert.equal(reasons.length, 1); assert.ok(reasons[0].includes(why), `${name}: ${reasons[0]}`); }
    noListeners(page);
  });
}

test('an assertion after a navigation that loaded is not retried', async t => {
  const { reports } = await setUp(t);
  const page = stallPage([loads({}), loads({})]), assertion = new assert.AssertionError({ message: 'the install tab is not selected' });
  await assert.rejects(runPart('install links', async () => { await navigate(page, TARGET); throw assertion; }), e => e === assertion);
  assert.equal(page.calls.length, 1); assert.deepEqual(reports(), []);
});

test('the run allows a fixed number of retries: a matching stall past it fails with its original error and says so', async t => {
  const { evidence, reports } = await setUp(t, { stallRetryLimit: 2 });
  for (let i = 0; i < 2; i++) {
    const page = stallPage([stall(stalled()), loads({ i })]);
    assert.deepEqual(await navigate(page, TARGET, undefined, { evidence }), { i });
    assert.equal(page.calls.length, 2);
  }
  const third = stalled(), page = stallPage([stall(third), loads({})]);
  const findings = await runPart('install links', () => navigate(page, TARGET, undefined, { evidence }));
  assert.equal(page.calls.length, 1, 'the stall past the limit is not retried');
  assert.equal(navigationFailure(third).error, third);
  assert.match(findings[0], /^install links: a navigation failed, so this part stopped there: page\.goto: Timeout 30000ms exceeded\./);
  assert.match(findings[0], /showed the #686 stall signature but was not retried: run limit reached \(2 per run\)/);
  const outcomes = reports().map(r => r.outcome);
  assert.deepEqual(outcomes, ['retrying', 'passed on retry', 'retrying', 'passed on retry', 'not retried: run limit reached']);
  // A new run (configureNavigation) starts the count again; the default limit is the same small number.
  configureNavigation({ serverEvidence: async () => structuredClone(SERVER) });
  const fresh = stallPage([stall(stalled()), loads({})]);
  await navigate(fresh, TARGET, undefined, { evidence });
  assert.equal(fresh.calls.length, 2);
  assert.equal(reports().at(-1).limit, 2);
});

test('two lanes stalling at once cannot both take the run\'s last retry', { timeout: 5000 }, async t => {
  // Every retry waits until both lanes have been classified, so the second lane decides while the first one's retry is
  // still running: the count must be taken before the retry starts, not when it ends.
  const classified = Promise.withResolvers();
  const decided = l => l.startsWith('Navigation stall retry (#686): ') && /"outcome":"(retrying|not retried: run limit reached)"/.test(l);
  const { evidence, reports } = await setUp(t, { stallRetryLimit: 1, onLine: (_, lines) => { if (lines.filter(decided).length >= 2) classified.resolve(); } });
  const gated = response => async page => { await classified.promise; return loads(response)(page); };
  const errors = [stalled(), stalled()], pages = errors.map(error => stallPage([stall(error), gated({})]));
  const results = await Promise.allSettled(pages.map(page => navigate(page, TARGET, undefined, { evidence })));
  assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected']);
  assert.ok(errors.includes(results.find(r => r.status === 'rejected').reason));
  assert.deepEqual(pages.map(page => page.calls.length).sort(), [1, 2]);
  assert.equal(reports().filter(r => r.outcome === 'retrying').length, 1);
});

test('a stall that ends after its part\'s deadline is not retried', { timeout: 5000 }, async t => {
  const { evidence, lines, reports } = await setUp(t);
  const original = stalled(), past = Promise.withResolvers();
  const page = stallPage([async page => { await past.promise; return stall(original)(page); }, loads({})]);
  let navigation;
  await assert.rejects(runPart('install links', () => { navigation = navigate(page, TARGET, undefined, { evidence }); return navigation; }, { timeoutMs: 20 }),
    /browser part "install links" exceeded 20 ms/);
  past.resolve();   // the stall the deadline cut short now ends, inside the part whose deadline has passed
  await assert.rejects(navigation, e => e === original);
  assert.equal(page.calls.length, 1); assert.deepEqual(reports(), []);
  assert.ok(lines.includes('Navigation not retried (#686 stall signature not shown): the part\'s deadline has passed'));
});
