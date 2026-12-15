// T09: creates everything in Kibana from code, so it can be rebuilt on any machine with one command:
// index mappings, data views, the "MarketNest health" dashboard, and 6 alert rules that write
// fired alerts to the mn-alerts index (shown on the dashboard) and to Kibana's server log.
//   node db/evidence/t09/kibana-setup.mjs        (Kibana on http://localhost:5601; safe to run again)
const KIBANA = globalThis.process?.env?.KIBANA_URL ?? (globalThis.location ? '' : 'http://localhost:5601');

async function kb(method, path, body, okStatuses = []) {
  const res = await fetch(KIBANA + path, {
    method,
    headers: { 'kbn-xsrf': 'true', 'Content-Type': 'application/json', 'elastic-api-version': '2023-10-31' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok && !okStatuses.includes(res.status)) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 400)}`);
  try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: text }; }
}
// Elasticsearch through Kibana's console proxy (one URL to reach, no CORS). The proxy answers 200 and
// puts Elasticsearch's own error in the body, so errors are read from there.
async function es(method, path, body, okErrors = []) {
  const r = await kb('POST', `/api/console/proxy?path=${encodeURIComponent(path)}&method=${method}`, body);
  const type = r.body?.error?.type;
  if (type && !okErrors.includes(type)) throw new Error(`Elasticsearch ${method} ${path}: ${type} ${r.body.error.reason ?? ''}`);
  return r.body;
}

// ---------------- 1. index mappings ----------------
const num = (t = 'float') => ({ type: t });
const templates = {
  'mn-health': {
    '@timestamp': { type: 'date' }, db: { type: 'keyword' }, error: { type: 'keyword', ignore_above: 256 },
    up: num('integer'), api_up: num('integer'), api_ms: num(), mysql_ms: num(), uptime_s: num('long'),
    threads_connected: num('integer'), threads_running: num('integer'), qps: num(), slow_queries: num('long'),
    new_connections: num('long'), aborted_connects: num('long'), buffer_pool_hit_pct: num(), row_lock_waits: num('long'),
    row_lock_current_waits: num('long'), deadlocks: num('long'), commits: num('long'), rollbacks: num('long'),
    history_list_length: num('long'), new_orders: num('long'), replica_lag_s: num(),
  },
  'mn-slow': {
    '@timestamp': { type: 'date' }, db: { type: 'keyword' }, rank: num('integer'), digest: { type: 'keyword' },
    query: { type: 'keyword', ignore_above: 1024 }, calls: num('long'), avg_ms: num(), max_ms: num(), total_s: num(),
    rows_examined_avg: num('long'), no_index_used: num('long'),
  },
  'mn-audit': {
    '@timestamp': { type: 'date' }, audit_id: num('long'), action: { type: 'keyword' }, tenant_id: num('long'),
    actor_user_id: num('long'), target: { type: 'keyword' }, ip: { type: 'keyword' },
  },
  'mn-alerts': {
    '@timestamp': { type: 'date' }, rule: { type: 'keyword' }, severity: { type: 'keyword' },
    message: { type: 'text' }, value: { type: 'keyword' },
  },
};

// ---------------- 2. Lens panels (built from a few helpers) ----------------
let panelNo = 0;
const col = {
  time: () => ({ label: '@timestamp', dataType: 'date', operationType: 'date_histogram', sourceField: '@timestamp', isBucketed: true, scale: 'interval', params: { interval: 'auto', includeEmptyRows: true } }),
  avg: (f, label) => ({ label, customLabel: true, dataType: 'number', operationType: 'average', sourceField: f, isBucketed: false, scale: 'ratio' }),
  max: (f, label) => ({ label, customLabel: true, dataType: 'number', operationType: 'max', sourceField: f, isBucketed: false, scale: 'ratio' }),
  sum: (f, label) => ({ label, customLabel: true, dataType: 'number', operationType: 'sum', sourceField: f, isBucketed: false, scale: 'ratio' }),
  last: (f, label) => ({ label, customLabel: true, dataType: 'number', operationType: 'last_value', sourceField: f, isBucketed: false, scale: 'ratio', params: { sortField: '@timestamp' } }),
  count: (label) => ({ label, customLabel: true, dataType: 'number', operationType: 'count', sourceField: '___records___', isBucketed: false, scale: 'ratio' }),
  terms: (f, label, size, orderBy) => ({ label, customLabel: true, dataType: 'string', operationType: 'terms', sourceField: f, isBucketed: true, scale: 'ordinal', params: { size, orderBy: { type: 'column', columnId: orderBy }, orderDirection: 'desc', otherBucket: false, missingBucket: false } }),
  lastDate: (label) => ({ label, customLabel: true, dataType: 'date', operationType: 'max', sourceField: '@timestamp', isBucketed: false, scale: 'ratio' }),
};

function panel({ title, index, type, columns, viz, x, y, w, h }) {
  const i = `p${++panelNo}`;
  const refName = 'indexpattern-datasource-layer-L1';
  const attributes = {
    title, type: 'lens', visualizationType: type,
    references: [{ type: 'index-pattern', id: index, name: refName }],
    state: {
      visualization: viz,
      query: { query: '', language: 'kuery' },
      filters: [],
      datasourceStates: { formBased: { layers: { L1: { columns, columnOrder: Object.keys(columns), incompleteColumns: {} } } } },
      adHocDataViews: {}, internalReferences: [],
    },
  };
  return {
    panel: { type: 'lens', title, gridData: { x, y, w, h, i }, panelIndex: i, embeddableConfig: { attributes, enhancements: {} } },
    ref: { type: 'index-pattern', id: index, name: `${i}:${refName}` },
  };
}
const metric = (title, column, x, y, w = 8) =>
  panel({ title, index: 'mn-health', type: 'lnsMetric', columns: { m: column }, viz: { layerId: 'L1', layerType: 'data', metricAccessor: 'm' }, x, y, w, h: 6 });
const lines = (title, index, series, x, y, w = 24, h = 11, seriesType = 'line') => {
  const columns = { t: col.time() };
  series.forEach((c, k) => { columns[`s${k}`] = c; });
  return panel({
    title, index, type: 'lnsXY', columns, x, y, w, h,
    viz: { legend: { isVisible: true, position: 'bottom' }, valueLabels: 'hide', preferredSeriesType: seriesType,
      layers: [{ layerId: 'L1', layerType: 'data', seriesType, xAccessor: 't', accessors: series.map((_, k) => `s${k}`) }] },
  });
};
const table = (title, index, columns, x, y, w, h) =>
  panel({ title, index, type: 'lnsDatatable', columns, x, y, w, h,
    viz: { layerId: 'L1', layerType: 'data', columns: Object.keys(columns).map((columnId) => ({ columnId })) } });

const parts = [
  metric('MySQL up (1 = yes)', col.last('up', 'MySQL up'), 0, 0),
  metric('Store page (ms)', col.last('api_ms', 'Store page ms'), 8, 0),
  metric('Queries / s', col.last('qps', 'QPS'), 16, 0),
  metric('Threads running', col.last('threads_running', 'Running'), 24, 0),
  metric('Buffer pool hit %', col.last('buffer_pool_hit_pct', 'Hit %'), 32, 0),
  metric('Deadlocks (window)', col.sum('deadlocks', 'Deadlocks'), 40, 0),
  lines('Response time (ms): store page via the API, and SELECT 1', 'mn-health', [col.avg('api_ms', 'Store page ms'), col.avg('mysql_ms', 'MySQL ping ms')], 0, 6),
  lines('Load: queries per second and threads running', 'mn-health', [col.avg('qps', 'QPS'), col.max('threads_running', 'Threads running')], 24, 6),
  lines('Problems: slow queries, lock waits, deadlocks', 'mn-health', [col.sum('slow_queries', 'Slow queries'), col.sum('row_lock_waits', 'Row lock waits'), col.sum('deadlocks', 'Deadlocks')], 0, 17, 24, 11, 'bar_stacked'),
  lines('Business: new orders, commits and rollbacks', 'mn-health', [col.sum('new_orders', 'New orders'), col.sum('commits', 'Commits'), col.sum('rollbacks', 'Rollbacks')], 24, 17),
  table('Fired alerts (mn-alerts)', 'mn-alerts', { r: col.terms('rule', 'Rule', 10, 'n'), n: col.count('Times fired'), l: col.lastDate('Last fired') }, 0, 28, 24, 10),
  table('App activity from audit_log', 'mn-audit', { a: col.terms('action', 'Action', 10, 'n'), n: col.count('Events'), l: col.lastDate('Last') }, 24, 28, 24, 10),
  table('Slowest statements on our database (performance_schema)', 'mn-slow', {
    q: col.terms('query', 'Statement', 10, 't'), t: col.max('total_s', 'Total s'), a: col.max('avg_ms', 'Avg ms'),
    c: col.max('calls', 'Calls'), r: col.max('rows_examined_avg', 'Rows examined / call'),
  }, 0, 38, 48, 14),
];

// ---------------- 3. alert rules ----------------
// fixed ids: Kibana only accepts a chosen id for rules and connectors when it is a UUID
const ALERTS_INDEX = '6f1c2b8e-1a2b-4c3d-8e9f-00000000a001', SERVER_LOG = '6f1c2b8e-1a2b-4c3d-8e9f-00000000a002';
const rules = [
  { id: '6f1c2b8e-1a2b-4c3d-8e9f-00000000b001', name: 'MySQL down', severity: 'critical', query: { term: { up: 0 } }, agg: 'count', op: '>', value: 0, window: 1 },
  { id: '6f1c2b8e-1a2b-4c3d-8e9f-00000000b002', name: 'No health data (monitor or Elasticsearch stopped)', severity: 'critical', query: { match_all: {} }, agg: 'count', op: '<', value: 1, window: 2 },
  { id: '6f1c2b8e-1a2b-4c3d-8e9f-00000000b003', name: 'Store page slower than 1 s', severity: 'warning', query: { term: { up: 1 } }, agg: 'avg', field: 'api_ms', op: '>', value: 1000, window: 2 },
  { id: '6f1c2b8e-1a2b-4c3d-8e9f-00000000b004', name: 'Slow queries spike (> 20 in 2 min)', severity: 'warning', query: { match_all: {} }, agg: 'sum', field: 'slow_queries', op: '>', value: 20, window: 2 },
  { id: '6f1c2b8e-1a2b-4c3d-8e9f-00000000b005', name: 'Deadlock detected', severity: 'warning', query: { match_all: {} }, agg: 'sum', field: 'deadlocks', op: '>', value: 0, window: 5 },
  { id: '6f1c2b8e-1a2b-4c3d-8e9f-00000000b006', name: 'Too many queries running (> 20)', severity: 'warning', query: { match_all: {} }, agg: 'max', field: 'threads_running', op: '>', value: 20, window: 1 },
];

async function main() {
  console.log(`Kibana: ${KIBANA || location.origin}`);
  const st = await kb('GET', '/api/status');
  console.log(`  Kibana ${st.body?.version?.number ?? '?'} is ${st.body?.status?.overall?.level ?? 'up'}`);

  for (const [name, properties] of Object.entries(templates)) {
    await es('PUT', `/_index_template/${name}`, { index_patterns: [name], template: { settings: { number_of_replicas: 0 }, mappings: { properties } }, priority: 500 });
    const created = await es('PUT', `/${name}`, {}, ['resource_already_exists_exception']);
    console.log(`  index ${name}: mapping set, ${created?.acknowledged ? 'index created' : 'index already there'}`);
  }

  const views = { 'mn-health': 'MarketNest health', 'mn-slow': 'MarketNest slow statements', 'mn-audit': 'MarketNest audit log', 'mn-alerts': 'MarketNest fired alerts' };
  for (const [id, name] of Object.entries(views)) {
    await kb('POST', '/api/data_views/data_view', { data_view: { id, title: id, name, timeFieldName: '@timestamp' }, override: true });
  }
  console.log(`  data views: ${Object.keys(views).join(', ')}`);

  const connectors = [
    { id: ALERTS_INDEX, connector_type_id: '.index', name: 'Write fired alerts to mn-alerts', config: { index: 'mn-alerts', executionTimeField: '@timestamp', refresh: true } },
    { id: SERVER_LOG, connector_type_id: '.server-log', name: 'Kibana server log', config: {} },
  ];
  for (const c of connectors) {
    const r = await kb('POST', `/api/actions/connector/${c.id}`, { connector_type_id: c.connector_type_id, name: c.name, config: c.config, secrets: {} }, [409]);
    if (r.status === 409) await kb('PUT', `/api/actions/connector/${c.id}`, { name: c.name, config: c.config, secrets: {} });
  }
  console.log(`  connectors: ${connectors.map((c) => c.name).join(', ')}`);

  for (const r of rules) {
    await kb('DELETE', `/api/alerting/rule/${r.id}`, undefined, [404]);
    const freq = { summary: false, notify_when: 'onActiveAlert', throttle: null };
    await kb('POST', `/api/alerting/rule/${r.id}`, {
      name: r.name, rule_type_id: '.es-query', consumer: 'stackAlerts', schedule: { interval: '1m' }, tags: ['marketnest', 't09', r.severity],
      params: {
        searchType: 'esQuery', index: ['mn-health'], timeField: '@timestamp', esQuery: JSON.stringify({ query: r.query }),
        size: 0, timeWindowSize: r.window, timeWindowUnit: 'm', threshold: [r.value], thresholdComparator: r.op,
        aggType: r.agg, ...(r.field ? { aggField: r.field } : {}), groupBy: 'all', excludeHitsFromPreviousRun: false,
      },
      actions: [
        { id: ALERTS_INDEX, group: 'query matched', frequency: freq,
          params: { documents: [{ '@timestamp': '{{context.date}}', rule: '{{rule.name}}', severity: r.severity, value: '{{context.value}}', message: '{{context.message}}' }] } },
        { id: SERVER_LOG, group: 'query matched', frequency: freq, params: { level: r.severity === 'critical' ? 'error' : 'warn', message: 'MarketNest alert: {{rule.name}} (value {{context.value}})' } },
      ],
    });
  }
  console.log(`  alert rules: ${rules.map((r) => r.name).join('; ')}`);

  const dash = {
    attributes: {
      title: 'MarketNest health (T09)',
      description: 'MySQL health, app response time and fired alerts. Fed by npm run full:monitor every 10 s.',
      panelsJSON: JSON.stringify(parts.map((p) => p.panel)),
      optionsJSON: JSON.stringify({ useMargins: true, syncColors: false, syncCursor: true, syncTooltips: false, hidePanelTitles: false }),
      timeRestore: true, timeFrom: 'now-30m', timeTo: 'now', refreshInterval: { pause: false, value: 10000 },
      kibanaSavedObjectMeta: { searchSourceJSON: JSON.stringify({ query: { query: '', language: 'kuery' }, filter: [] }) },
    },
    references: parts.map((p) => p.ref),
  };
  await kb('POST', '/api/saved_objects/dashboard/marketnest-health?overwrite=true', dash);
  console.log(`  dashboard: ${KIBANA || location.origin}/app/dashboards#/view/marketnest-health`);
  console.log('done');
}

await main();
