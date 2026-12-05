/**
 * script.js
 * ------------------------------------------------------------------
 * Main application logic: reads the inputs, runs the simulation,
 * controls the playback and fills in every part of the page.
 *
 * Scheduling calculations live in algorithms.js.
 * Drawing code lives in visualization.js.
 * ------------------------------------------------------------------
 */

import {
  ALGORITHMS,
  ALGORITHM_LABELS,
  COMPARISON_METRICS,
  runSimulation,
  compareAlgorithms,
  validateInputs,
  getStateAt,
  checkResultConsistency,
} from './algorithms.js';

import {
  renderDiskTrack,
  createMovementGraph,
  createGanttChart,
  renderComparisonCharts,
  requestColour,
  formatNumber,
  STATE_STYLES,
} from './visualization.js';

/* ------------------------------------------------------------------
 * Sample datasets
 * ------------------------------------------------------------------ */

const DEFAULT_CONFIG = {
  initialHead: 53,
  minCylinder: 0,
  maxCylinder: 199,
  seekTimePerCylinder: 1,
  timeQuantum: 10,
};

const SAMPLE_DATASETS = {
  mixed: {
    label: 'Mixed workload',
    description: '8 requests with long and short jobs spread across the disk. Shows that SJF is not always best: here FCFS moves the head least and waits least, while RR responds first but moves the most.',
    config: { ...DEFAULT_CONFIG },
    requests: [
      [0, 98, 45], [2, 104, 8], [5, 60, 20], [10, 65, 4],
      [30, 124, 30], [40, 120, 6], [70, 37, 12], [75, 40, 3],
    ],
  },
  classic: {
    label: 'Classic queue',
    description: 'The textbook cylinder queue (98, 183, 37, 122, 14, 124, 65, 67) with the head at 53. Shows the textbook result: SJF wins on every score.',
    config: { ...DEFAULT_CONFIG },
    requests: [
      [0, 98, 12], [0, 183, 30], [5, 37, 8], [20, 122, 20],
      [40, 14, 5], [60, 124, 15], [90, 65, 10], [120, 67, 6],
    ],
  },
  edge: {
    label: 'Idle gaps, shared cylinders',
    description: 'Edge cases: a request already under the head (no seek), two requests on the same cylinder, and a gap where the disk sits idle. The small quantum (4) makes RR seek far more.',
    config: { ...DEFAULT_CONFIG, initialHead: 100, timeQuantum: 4 },
    requests: [
      [0, 100, 6], [0, 120, 10], [3, 120, 3], [45, 80, 5], [47, 80, 2],
    ],
  },
};

/** Speed slider positions, in simulated time units per real second. */
const SPEED_STEPS = [2, 5, 10, 20, 30, 50, 80, 120, 200, 400];
const ZOOM_STEPS = [1, 2, 4, 8, 16];
const MAX_REQUESTS = 50;
const CONFIG_FIELDS = ['timeQuantum', 'minCylinder', 'maxCylinder', 'initialHead', 'seekTimePerCylinder'];
const ALGORITHM_HINTS = {
  FCFS: 'Serves requests in the order they arrive.',
  SJF: 'Serves the waiting request with the shortest burst time first. Non-preemptive.',
  RR: 'Gives each request at most one time quantum of service per turn, in a circular queue.',
};

/* ------------------------------------------------------------------
 * Application state
 * ------------------------------------------------------------------ */

const app = {
  // Request rows are kept as the text typed by the user, so a half-typed
  // value is never lost. They are converted to numbers when validating.
  rows: [],
  result: null, // the simulation result currently shown
  originalRequests: null, // the exact requests used for that result
  time: 0, // current playback time
  playing: false,
  frameId: null,
  lastFrameTime: null,
  graph: null,
  gantt: null,
  zoomIndex: 0,
  comparison: null,
};

/* ------------------------------------------------------------------
 * DOM references
 * ------------------------------------------------------------------ */

const $ = (id) => document.getElementById(id);

const dom = {
  form: $('config-form'),
  algorithmDescription: $('algorithm-description'),
  quantumField: $('quantum-field'),
  requestBody: $('request-body'),
  requestCount: $('request-count'),
  addRequest: $('add-request'),
  clearRequests: $('clear-requests'),
  sampleSelect: $('sample-select'),
  sampleDescription: $('sample-description'),
  loadSample: $('load-sample'),
  randomCount: $('random-count'),
  generateRandom: $('generate-random'),
  errorSummary: $('error-summary'),
  runBtn: $('run-btn'),
  runSummary: $('run-summary'),
  runLabel: $('run-label'),
  staleNotice: $('stale-notice'),
  diskTrack: $('disk-track'),
  playBtn: $('play-btn'),
  pauseBtn: $('pause-btn'),
  stepBtn: $('step-btn'),
  restartBtn: $('restart-btn'),
  resetBtn: $('reset-btn'),
  speed: $('speed'),
  speedValue: $('speed-value'),
  timeline: $('timeline'),
  statTime: $('stat-time'),
  statHead: $('stat-head'),
  statCurrent: $('stat-current'),
  statStatus: $('stat-status'),
  nowText: $('now-text'),
  readyQueue: $('ready-queue'),
  pendingList: $('pending-list'),
  completedList: $('completed-list'),
  stateBody: $('state-body'),
  movementGraph: $('movement-graph'),
  ganttChart: $('gantt-chart'),
  zoomIn: $('zoom-in'),
  zoomOut: $('zoom-out'),
  zoomValue: $('zoom-value'),
  metrics: $('metrics'),
  sequences: $('sequences'),
  consistency: $('consistency'),
  resultsBody: $('results-body'),
  resultsFoot: $('results-foot'),
  compareBtn: $('compare-btn'),
  compareContext: $('compare-context'),
  compareStale: $('compare-stale'),
  compareOutput: $('compare-output'),
  compareTable: $('compare-table'),
  compareCharts: $('compare-charts'),
  compareInsights: $('compare-insights'),
};

/* ------------------------------------------------------------------
 * Reading inputs
 * ------------------------------------------------------------------ */

/** Converts input text to a number. Empty text becomes NaN (Number('') would be 0). */
function toNumber(text) {
  const trimmed = String(text).trim();
  return trimmed === '' ? NaN : Number(trimmed);
}

function selectedAlgorithm() {
  return dom.form.querySelector('input[name="algorithm"]:checked').value;
}

function readConfig() {
  const config = {};
  for (const field of CONFIG_FIELDS) config[field] = toNumber($(field).value);
  return config;
}

/** Request IDs are generated from the row order: P1, P2, P3 ... */
function requestId(index) {
  return `P${index + 1}`;
}

function readRequests() {
  return app.rows.map((row, index) => ({
    id: requestId(index),
    arrival: toNumber(row.arrival),
    cylinder: toNumber(row.cylinder),
    burst: toNumber(row.burst),
  }));
}

/* ------------------------------------------------------------------
 * Request table
 * ------------------------------------------------------------------ */

function renderRequestTable() {
  if (!app.rows.length) {
    dom.requestBody.innerHTML = '<tr><td colspan="5" class="empty-cell">No requests. Add one, load a sample or generate random requests.</td></tr>';
  } else {
    dom.requestBody.innerHTML = app.rows
      .map((row, index) => {
        const id = requestId(index);
        const cell = (field, label) =>
          `<td><input type="number" step="1" inputmode="numeric" data-index="${index}" data-field="${field}" value="${row[field]}" aria-label="${label} for ${id}"></td>`;
        return (
          `<tr><th scope="row"><span class="swatch" style="background:${requestColour(index)}"></span>${id}</th>` +
          cell('arrival', 'Arrival time') +
          cell('cylinder', 'Cylinder') +
          cell('burst', 'Burst time') +
          `<td class="actions"><button type="button" class="btn-delete" data-delete="${index}" aria-label="Delete ${id}"><span class="long">Delete</span><span class="short" aria-hidden="true">×</span></button></td></tr>`
        );
      })
      .join('');
  }
  dom.requestCount.textContent = `(${app.rows.length})`;
  dom.addRequest.disabled = app.rows.length >= MAX_REQUESTS;
}

function setRows(requests) {
  app.rows = requests.map(([arrival, cylinder, burst]) => ({
    arrival: String(arrival),
    cylinder: String(cylinder),
    burst: String(burst),
  }));
  renderRequestTable();
}

function setConfig(config) {
  for (const field of CONFIG_FIELDS) $(field).value = config[field];
}

function loadSample(key) {
  const sample = SAMPLE_DATASETS[key];
  setConfig(sample.config);
  setRows(sample.requests);
  onInputsChanged();
}

/** Shows what the selected sample dataset demonstrates. */
function updateSampleDescription() {
  const sample = SAMPLE_DATASETS[dom.sampleSelect.value];
  dom.sampleDescription.textContent = sample ? sample.description : '';
}

function randomInt(min, max) {
  return min + Math.floor(Math.random() * (max - min + 1));
}

function generateRandomRequests() {
  const count = toNumber(dom.randomCount.value);
  if (!Number.isInteger(count) || count < 1 || count > 30) {
    showErrors(['Enter a whole number from 1 to 30 for the number of random requests.']);
    dom.randomCount.setAttribute('aria-invalid', 'true');
    return;
  }
  dom.randomCount.removeAttribute('aria-invalid');

  // Use the configured cylinder range if it is valid, otherwise the default.
  let { minCylinder, maxCylinder } = readConfig();
  if (!Number.isInteger(minCylinder) || !Number.isInteger(maxCylinder) || minCylinder < 0 || maxCylinder <= minCylinder) {
    ({ minCylinder, maxCylinder } = DEFAULT_CONFIG);
  }
  const arrivalSpread = Math.max(20, count * 8);
  const requests = Array.from({ length: count }, () => [
    randomInt(0, arrivalSpread),
    randomInt(minCylinder, maxCylinder),
    randomInt(1, 20),
  ]).sort((a, b) => a[0] - b[0]); // list them in arrival order for readability
  setRows(requests);
  onInputsChanged();
}

/* ------------------------------------------------------------------
 * Validation messages
 * ------------------------------------------------------------------ */

function clearErrors() {
  dom.errorSummary.hidden = true;
  dom.errorSummary.innerHTML = '';
  for (const field of CONFIG_FIELDS) {
    $(field).removeAttribute('aria-invalid');
    $(`error-${field}`).textContent = '';
  }
  dom.requestBody.querySelectorAll('input[aria-invalid]').forEach((input) => {
    input.removeAttribute('aria-invalid');
    input.removeAttribute('title');
  });
}

function showErrors(messages) {
  dom.errorSummary.innerHTML =
    `<p><strong>Please fix the following before running:</strong></p><ul>${messages.map((m) => `<li>${m}</li>`).join('')}</ul>`;
  dom.errorSummary.hidden = false;
  dom.errorSummary.focus();
}

/** Validates the inputs and marks invalid fields. Returns the parsed values, or null. */
function validateAndRead({ requireQuantum }) {
  clearErrors();
  const config = readConfig();
  const requests = readRequests();
  const validation = validateInputs(config, requests, { requireQuantum });
  if (validation.isValid) return { config, requests };

  const messages = [...validation.generalErrors];
  for (const [field, message] of Object.entries(validation.configErrors)) {
    $(field).setAttribute('aria-invalid', 'true');
    $(`error-${field}`).textContent = message;
    messages.push(message);
  }
  validation.requestErrors.forEach((errors, index) => {
    for (const [field, message] of Object.entries(errors)) {
      const input = dom.requestBody.querySelector(`input[data-index="${index}"][data-field="${field}"]`);
      if (input) {
        input.setAttribute('aria-invalid', 'true');
        input.setAttribute('title', message);
      }
      messages.push(`${requestId(index)}: ${message}`);
    }
  });
  showErrors(messages);
  return null;
}

/* ------------------------------------------------------------------
 * Running a simulation
 * ------------------------------------------------------------------ */

function runSelectedAlgorithm() {
  if (app.playing) return; // never start a second simulation while one is playing
  const algorithm = selectedAlgorithm();
  const input = validateAndRead({ requireQuantum: algorithm === 'RR' });
  if (!input) return;

  stopPlayback();
  app.result = runSimulation(algorithm, input.requests, input.config);
  app.originalRequests = input.requests;
  app.time = 0;

  const label = algorithm === 'RR' ? `${ALGORITHM_LABELS.RR}, quantum ${input.config.timeQuantum}` : ALGORITHM_LABELS[algorithm];
  dom.runLabel.textContent = `Showing: ${label}`;
  dom.staleNotice.hidden = true;

  dom.timeline.disabled = false;
  dom.timeline.max = app.result.makespan;

  drawResultCharts();
  renderMetrics();
  renderResultsTable();
  renderFrame();
  play();
}

function drawResultCharts() {
  app.graph = createMovementGraph(dom.movementGraph, app.result);
  app.gantt = createGanttChart(dom.ganttChart, app.result, ZOOM_STEPS[app.zoomIndex]);
  dom.zoomValue.textContent = app.zoomIndex === 0 ? 'Fit' : `${ZOOM_STEPS[app.zoomIndex]}×`;
  dom.zoomOut.disabled = !app.result || app.zoomIndex === 0;
  dom.zoomIn.disabled = !app.result || app.zoomIndex === ZOOM_STEPS.length - 1;
  if (app.result) {
    const state = getStateAt(app.result, app.time);
    app.graph.update(app.time, state.head);
    app.gantt.update(app.time);
  }
}

/* ------------------------------------------------------------------
 * Playback
 * ------------------------------------------------------------------ */

function playbackSpeed() {
  return SPEED_STEPS[Number(dom.speed.value)];
}

function play() {
  if (!app.result || app.playing) return;
  if (app.time >= app.result.makespan) app.time = 0; // replay from the start
  app.playing = true;
  app.lastFrameTime = null;
  app.frameId = requestAnimationFrame(tick);
  updateControls();
}

/** Called once per animation frame. Speed only changes how fast time advances. */
function tick(timestamp) {
  if (!app.playing) return;
  if (app.lastFrameTime !== null) {
    // Cap the step so that switching browser tabs does not skip ahead.
    const seconds = Math.min((timestamp - app.lastFrameTime) / 1000, 0.1);
    app.time = Math.min(app.result.makespan, app.time + seconds * playbackSpeed());
  }
  app.lastFrameTime = timestamp;
  renderFrame();

  if (app.time >= app.result.makespan) {
    stopPlayback();
    return;
  }
  app.frameId = requestAnimationFrame(tick);
}

function stopPlayback() {
  app.playing = false;
  if (app.frameId !== null) cancelAnimationFrame(app.frameId);
  app.frameId = null;
  updateControls();
}

/** Jumps to the next event: a segment boundary or a request arrival. */
function stepForward() {
  if (!app.result) return;
  stopPlayback();
  const events = [
    ...app.result.segments.map((s) => s.end),
    ...app.result.requests.map((r) => r.arrival),
  ].filter((t) => t > app.time + 1e-9);
  app.time = events.length ? Math.min(...events) : app.result.makespan;
  renderFrame();
}

function restart() {
  if (!app.result) return;
  stopPlayback();
  app.time = 0;
  renderFrame();
}

function resetSimulator() {
  stopPlayback();
  app.result = null;
  app.originalRequests = null;
  app.comparison = null;
  app.time = 0;
  app.zoomIndex = 0;
  dom.form.querySelector('input[name="algorithm"][value="FCFS"]').checked = true;
  dom.sampleSelect.value = 'mixed';
  updateSampleDescription();
  dom.speed.value = 4;
  dom.randomCount.value = 8;
  dom.randomCount.removeAttribute('aria-invalid');
  setConfig(SAMPLE_DATASETS.mixed.config);
  setRows(SAMPLE_DATASETS.mixed.requests);
  clearErrors();

  dom.runLabel.textContent = 'Not run yet';
  dom.staleNotice.hidden = true;
  dom.compareStale.hidden = true;
  dom.compareOutput.hidden = true;
  dom.compareContext.textContent = '';
  dom.timeline.disabled = true;
  dom.timeline.max = 1;
  dom.timeline.value = 0;
  dom.metrics.innerHTML = '<p class="chart-placeholder">Run the simulation to calculate the metrics.</p>';
  dom.sequences.innerHTML = '';
  dom.consistency.textContent = '';
  dom.resultsBody.innerHTML = '<tr><td colspan="10" class="empty-cell">No results yet.</td></tr>';
  dom.resultsFoot.innerHTML = '';
  updateAlgorithmHint();
  updateSpeedLabel();
  drawResultCharts();
  renderFrame();
}

function updateControls() {
  const hasResult = Boolean(app.result);
  const finished = hasResult && app.time >= app.result.makespan;
  dom.runBtn.disabled = app.playing;
  dom.playBtn.disabled = !hasResult || app.playing;
  dom.playBtn.textContent = finished ? 'Replay' : app.time > 0 ? 'Resume' : 'Play';
  dom.pauseBtn.disabled = !app.playing;
  dom.stepBtn.disabled = !hasResult || finished;
  dom.restartBtn.disabled = !hasResult || app.time === 0;
}

function updateSpeedLabel() {
  dom.speedValue.textContent = `${playbackSpeed()} time units / s`;
}

/* ------------------------------------------------------------------
 * Rendering the current moment of the playback
 * ------------------------------------------------------------------ */

function listOrDash(ids) {
  return ids.length ? ids.join(', ') : '–';
}

/** Draws the disk track before any simulation has run, using the table as it is. */
function renderPreview() {
  const config = readConfig();
  const rangeOk = Number.isInteger(config.minCylinder) && Number.isInteger(config.maxCylinder) && config.maxCylinder > config.minCylinder;
  const minCylinder = rangeOk ? config.minCylinder : DEFAULT_CONFIG.minCylinder;
  const maxCylinder = rangeOk ? config.maxCylinder : DEFAULT_CONFIG.maxCylinder;
  const inRange = (v) => Number.isInteger(v) && v >= minCylinder && v <= maxCylinder;
  const initialHead = inRange(config.initialHead) ? config.initialHead : minCylinder;

  const requests = readRequests()
    .map((r, index) => ({ ...r, index }))
    .filter((r) => inRange(r.cylinder));

  renderDiskTrack(dom.diskTrack, {
    config: { minCylinder, maxCylinder, initialHead },
    requests,
    states: {},
    head: initialHead,
  });

  dom.statTime.textContent = '0';
  dom.statHead.textContent = String(initialHead);
  dom.statCurrent.textContent = '–';
  dom.statStatus.textContent = 'Not started';
  dom.nowText.textContent = 'Press Run simulation in step 01 to start.';
  dom.readyQueue.textContent = '–';
  dom.pendingList.textContent = '–';
  dom.completedList.textContent = '–';
  dom.stateBody.innerHTML = '<tr><td colspan="4" class="empty-cell">Run the simulation to follow each request.</td></tr>';
}

/** Describes what the disk is doing at this moment, in one sentence. */
function describeMoment(state) {
  const result = app.result;
  const seg = state.segment;
  if (state.status === 'completed') {
    return `Done. All ${result.requests.length} requests finished at time ${formatNumber(result.makespan)}, and the head moved ${result.totalHeadMovement} cylinders in total.`;
  }
  if (seg.type === 'idle') {
    return `Nothing is waiting, so the disk sits idle at cylinder ${seg.fromCylinder} until the next request arrives at time ${formatNumber(seg.end)}.`;
  }
  if (seg.type === 'seek') {
    const distance = Math.abs(seg.toCylinder - seg.fromCylinder);
    return `The head is moving from cylinder ${seg.fromCylinder} to ${seg.toCylinder} to reach ${seg.requestId}. That is ${distance} cylinders × ${result.config.seekTimePerCylinder} = ${formatNumber(seg.end - seg.start)} time units (from time ${formatNumber(seg.start)} to ${formatNumber(seg.end)}).`;
  }
  const before = seg.remainingAtStart[seg.requestId];
  const after = formatNumber(before - (seg.end - seg.start));
  const sliceNote = result.algorithm === 'RR'
    ? Number(after) > 0
      ? ` Its time slice ends at time ${formatNumber(seg.end)} with ${after} units of work left, so it goes to the back of the queue.`
      : ` It finishes within this time slice.`
    : '';
  return `The head is at cylinder ${seg.fromCylinder}, reading or writing for ${seg.requestId} from time ${formatNumber(seg.start)} to ${formatNumber(seg.end)}.${sliceNote}`;
}

function renderFrame() {
  updateControls();
  if (!app.result) {
    renderPreview();
    return;
  }

  const result = app.result;
  const state = getStateAt(result, app.time);

  // State of every request at this moment.
  const states = {};
  for (const r of result.requests) {
    if (state.completedIds.includes(r.id)) states[r.id] = 'completed';
    else if (r.id === state.currentId) states[r.id] = 'executing';
    else if (state.readyIds.includes(r.id)) states[r.id] = 'ready';
    else states[r.id] = 'pending';
  }

  renderDiskTrack(dom.diskTrack, {
    config: result.config,
    requests: result.requests,
    states,
    head: state.head,
    seek: state.status === 'seeking' ? { from: state.segment.fromCylinder, to: state.segment.toCylinder } : null,
  });
  app.graph.update(app.time, state.head);
  app.gantt.update(app.time, { follow: app.playing });

  const statusLabels = { idle: 'Idle', seeking: 'Seeking', executing: 'Executing', completed: 'Completed' };
  dom.statTime.textContent = formatNumber(Math.round(state.time * 100) / 100);
  dom.statHead.textContent = formatNumber(Math.round(state.head * 10) / 10);
  dom.statCurrent.textContent = state.currentId || '–';
  dom.statStatus.textContent = statusLabels[state.status];
  dom.statStatus.dataset.status = state.status;
  dom.nowText.textContent = describeMoment(state);
  dom.readyQueue.textContent = state.readyIds.length ? state.readyIds.join(' → ') : '–';
  dom.pendingList.textContent = listOrDash(state.pendingIds);
  dom.completedList.textContent = listOrDash(state.completedIds);
  dom.timeline.value = app.time;

  dom.stateBody.innerHTML = result.requests
    .map((r) => {
      const key = states[r.id];
      let label = STATE_STYLES[key].label;
      if (key === 'executing' && state.status === 'seeking') label = 'Seeking';
      return (
        `<tr class="state-${key}"><th scope="row"><span class="swatch" style="background:${requestColour(r.index)}"></span>${r.id}</th>` +
        `<td>${r.cylinder}</td><td><span class="state-key state-key-${key}"></span>${label}</td>` +
        `<td>${formatNumber(Math.round(state.remaining[r.id] * 100) / 100)} / ${r.burst}</td></tr>`
      );
    })
    .join('');
}

/* ------------------------------------------------------------------
 * Metrics and results table
 * ------------------------------------------------------------------ */

function renderMetrics() {
  const r = app.result;
  const items = [
    ['Total head movement', r.totalHeadMovement, 'cylinders', 'Σ |next − previous position|'],
    ['Average head movement', r.averageHeadMovement, 'cylinders per request', 'Total movement ÷ completed requests'],
    ['Total seek time', r.totalSeekTime, 'time units', `Movement × ${r.config.seekTimePerCylinder}`],
    ['Average waiting time', r.averageWaiting, 'time units', 'Turnaround − burst − seek'],
    ['Average turnaround time', r.averageTurnaround, 'time units', 'Completion − arrival'],
    ['Average response time', r.averageResponse, 'time units', 'First service − arrival'],
    ['Total completion time', r.makespan, 'time units', 'When the last request completes'],
    ['Completed requests', r.completedCount, `of ${r.requests.length}`, `Idle time: ${formatNumber(r.totalIdleTime)}`],
  ];
  dom.metrics.innerHTML = items
    .map(([label, value, unit, formula]) =>
      `<div class="metric"><p class="metric-label">${label}</p><p class="metric-value">${formatNumber(value)}<span class="metric-unit"> ${unit}</span></p><p class="metric-formula">${formula}</p></div>`
    )
    .join('');

  dom.sequences.innerHTML =
    `<p><span class="sequence-label">Execution sequence</span><span class="sequence">${r.executionSequence.join(' → ')}</span></p>` +
    `<p><span class="sequence-label">Completion sequence</span><span class="sequence">${r.completionSequence.join(' → ')}</span></p>` +
    `<p><span class="sequence-label">Head path</span><span class="sequence">${r.headPath.join(' → ')}</span></p>`;

  const problems = checkResultConsistency(r, app.originalRequests);
  dom.consistency.className = `consistency ${problems.length ? 'has-problems' : 'is-ok'}`;
  dom.consistency.textContent = problems.length
    ? `Consistency check failed: ${problems.join(' ')}`
    : `Consistency checks passed: every request completed exactly once, none was served before arriving, and total I/O service (${formatNumber(r.totalServiceTime)}) equals the sum of burst times.`;
}

function renderResultsTable() {
  const r = app.result;
  dom.resultsBody.innerHTML = r.requests
    .map((q) =>
      `<tr><th scope="row"><span class="swatch" style="background:${requestColour(q.index)}"></span>${q.id}</th>` +
      [q.arrival, q.cylinder, q.burst, q.firstServiceStart, q.completion, q.turnaround, q.seekTime, q.waiting, q.response]
        .map((v) => `<td>${formatNumber(v)}</td>`)
        .join('') +
      '</tr>'
    )
    .join('');
  dom.resultsFoot.innerHTML =
    `<tr><th scope="row" colspan="6">Average</th>` +
    `<td>${formatNumber(r.averageTurnaround)}</td>` +
    `<td>${formatNumber(r.totalSeekTime / r.requests.length)}</td>` +
    `<td>${formatNumber(r.averageWaiting)}</td>` +
    `<td>${formatNumber(r.averageResponse)}</td></tr>`;
}

/* ------------------------------------------------------------------
 * Comparison
 * ------------------------------------------------------------------ */

function runComparison() {
  const input = validateAndRead({ requireQuantum: true });
  if (!input) return;
  app.comparison = compareAlgorithms(input.requests, input.config);
  dom.compareStale.hidden = true;
  dom.compareOutput.hidden = false;
  const c = input.config;
  dom.compareContext.textContent =
    `Compared using ${input.requests.length} requests, head at ${c.initialHead}, cylinders ${c.minCylinder}–${c.maxCylinder}, ` +
    `seek time ${c.seekTimePerCylinder} per cylinder, RR quantum ${c.timeQuantum}.`;
  renderComparison();
}

function renderComparison() {
  const { results, winners, insights } = app.comparison;

  const header = `<thead><tr><th scope="col">Metric</th>${ALGORITHMS.map((a) => `<th scope="col">${a}</th>`).join('')}</tr></thead>`;
  const metricRows = COMPARISON_METRICS.map((m) => {
    const cells = ALGORITHMS.map((a) => {
      const best = winners[m.key].includes(a);
      const tie = best && winners[m.key].length > 1;
      return `<td class="${best ? 'is-best' : ''}">${formatNumber(results[a][m.key])}${best ? `<span class="visually-hidden"> (${tie ? 'tied best' : 'best'})</span>` : ''}</td>`;
    }).join('');
    return `<tr><th scope="row">${m.label} <span class="muted">(${m.unit})</span></th>${cells}</tr>`;
  }).join('');
  const sequenceRow = `<tr class="sequence-row"><th scope="row">Execution sequence</th>${ALGORITHMS.map((a) => `<td>${results[a].executionSequence.join(' → ')}</td>`).join('')}</tr>`;
  dom.compareTable.innerHTML = `<caption class="visually-hidden">Performance of FCFS, SJF and Round Robin on the same dataset</caption>${header}<tbody>${metricRows}${sequenceRow}</tbody>`;

  renderComparisonCharts(dom.compareCharts, app.comparison, COMPARISON_METRICS.filter((m) => m.chart), ALGORITHMS);
  dom.compareInsights.innerHTML = insights.map((text) => `<li>${text}</li>`).join('');
}

/* ------------------------------------------------------------------
 * Input changes
 * ------------------------------------------------------------------ */

/** Called after any change to the inputs: results that no longer match are flagged. */
function onInputsChanged() {
  updateRunSummary();
  if (app.result) dom.staleNotice.hidden = false;
  if (app.comparison) dom.compareStale.hidden = false;
  if (!app.result) renderFrame(); // keep the preview of the number line up to date
}

function updateAlgorithmHint() {
  const algorithm = selectedAlgorithm();
  dom.algorithmDescription.textContent = ALGORITHM_HINTS[algorithm];
  dom.quantumField.classList.toggle('is-secondary', algorithm !== 'RR');
  updateRunSummary();
}

/** One line next to the Run button summarising what will be simulated. */
function updateRunSummary() {
  const algorithm = selectedAlgorithm();
  const config = readConfig();
  const count = app.rows.length;
  const show = (value) => (Number.isFinite(value) ? formatNumber(value) : '?');
  const name = algorithm === 'RR' ? `Round Robin (quantum ${show(config.timeQuantum)})` : ALGORITHM_LABELS[algorithm];
  dom.runSummary.innerHTML =
    `<strong>${name}</strong> on ${count} request${count === 1 ? '' : 's'}, ` +
    `head at ${show(config.initialHead)}, cylinders ${show(config.minCylinder)}–${show(config.maxCylinder)}, ` +
    `seek ${show(config.seekTimePerCylinder)} per cylinder.`;
}

/* ------------------------------------------------------------------
 * Event listeners
 * ------------------------------------------------------------------ */

function bindEvents() {
  dom.form.addEventListener('input', (event) => {
    if (event.target.name === 'algorithm') updateAlgorithmHint();
    if (event.target.id) {
      event.target.removeAttribute('aria-invalid');
      const error = $(`error-${event.target.id}`);
      if (error) error.textContent = '';
    }
    onInputsChanged();
  });
  dom.form.addEventListener('submit', (event) => event.preventDefault());

  // Editing a cell in the request table.
  dom.requestBody.addEventListener('input', (event) => {
    const { index, field } = event.target.dataset;
    if (index === undefined) return;
    app.rows[Number(index)][field] = event.target.value;
    event.target.removeAttribute('aria-invalid');
    event.target.removeAttribute('title');
    onInputsChanged();
  });

  // Deleting a row (IDs are renumbered so they stay P1, P2, P3 ...).
  dom.requestBody.addEventListener('click', (event) => {
    const button = event.target.closest('[data-delete]');
    if (!button) return;
    app.rows.splice(Number(button.dataset.delete), 1);
    renderRequestTable();
    onInputsChanged();
  });

  dom.addRequest.addEventListener('click', () => {
    if (app.rows.length >= MAX_REQUESTS) return;
    const last = app.rows[app.rows.length - 1];
    const head = toNumber($('initialHead').value);
    app.rows.push({
      arrival: last ? last.arrival : '0',
      cylinder: Number.isInteger(head) ? String(head) : '0',
      burst: '5',
    });
    renderRequestTable();
    onInputsChanged();
    // Move focus to the new row so it can be edited straight away.
    dom.requestBody.querySelector(`input[data-index="${app.rows.length - 1}"][data-field="cylinder"]`).focus();
  });

  dom.clearRequests.addEventListener('click', () => {
    app.rows = [];
    renderRequestTable();
    onInputsChanged();
  });

  dom.sampleSelect.addEventListener('change', updateSampleDescription);
  dom.loadSample.addEventListener('click', () => {
    clearErrors();
    loadSample(dom.sampleSelect.value);
  });
  dom.generateRandom.addEventListener('click', () => {
    clearErrors();
    generateRandomRequests();
  });

  dom.runBtn.addEventListener('click', runSelectedAlgorithm);
  dom.playBtn.addEventListener('click', play);
  dom.pauseBtn.addEventListener('click', stopPlayback);
  dom.stepBtn.addEventListener('click', stepForward);
  dom.restartBtn.addEventListener('click', restart);
  dom.resetBtn.addEventListener('click', resetSimulator);
  dom.speed.addEventListener('input', updateSpeedLabel);

  // Dragging the timeline pauses the playback and jumps to that time.
  dom.timeline.addEventListener('input', () => {
    if (!app.result) return;
    stopPlayback();
    app.time = Number(dom.timeline.value);
    renderFrame();
  });

  dom.zoomIn.addEventListener('click', () => {
    app.zoomIndex = Math.min(app.zoomIndex + 1, ZOOM_STEPS.length - 1);
    drawResultCharts();
  });
  dom.zoomOut.addEventListener('click', () => {
    app.zoomIndex = Math.max(app.zoomIndex - 1, 0);
    drawResultCharts();
  });

  dom.compareBtn.addEventListener('click', runComparison);

  // Redraw the charts to fit the new width when the window is resized.
  let resizeTimer = null;
  let lastWidth = window.innerWidth;
  window.addEventListener('resize', () => {
    if (window.innerWidth === lastWidth) return; // ignore height-only changes (mobile address bar)
    lastWidth = window.innerWidth;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      drawResultCharts();
      renderFrame();
    }, 150);
  });
}

/* ------------------------------------------------------------------
 * Start-up
 * ------------------------------------------------------------------ */

function init() {
  dom.sampleSelect.innerHTML = Object.entries(SAMPLE_DATASETS)
    .map(([key, sample]) => `<option value="${key}">${sample.label}</option>`)
    .join('');
  bindEvents();
  resetSimulator(); // loads the default sample dataset and draws the empty state
}

init();
