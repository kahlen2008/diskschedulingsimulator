/**
 * algorithms.js
 * ------------------------------------------------------------------
 * Scheduling logic for the Disk Scheduling Simulator.
 *
 * This file contains NO user-interface code. Every function here is a
 * plain function that takes data and returns data, which makes the
 * algorithms easy to test and explain.
 *
 * Simulation model (see README for the full explanation):
 *   - Each request has: id, arrival time, target cylinder, burst time
 *     (the I/O service duration).
 *   - One disk head serves one request at a time.
 *   - Before a request can be served, the head must SEEK to its cylinder.
 *     Seek duration = |distance in cylinders| x seek time per cylinder.
 *   - A seek is never interrupted (non-preemptive head movement).
 *   - FCFS and SJF serve each selected request to completion.
 *   - RR serves at most one time quantum of I/O service per turn.
 *     The quantum limits SERVICE time only, never seek time.
 *   - A request that arrives at exactly the moment a decision is made
 *     counts as having arrived (arrival <= current time).
 * ------------------------------------------------------------------
 */

export const ALGORITHMS = ['FCFS', 'SJF', 'RR'];

export const ALGORITHM_LABELS = {
  FCFS: 'First Come, First Served',
  SJF: 'Shortest Job First',
  RR: 'Round Robin',
};

/** Tiny tolerance used when comparing floating-point times. */
const EPSILON = 1e-9;

/**
 * Seek times may be fractional (e.g. 0.5 per cylinder), so repeated
 * additions can produce values such as 12.000000000001. Rounding every
 * time value to 6 decimal places keeps results clean and comparable.
 */
export function roundTime(value) {
  return Math.round(value * 1e6) / 1e6;
}

/* ------------------------------------------------------------------
 * Ordering rules (comparators)
 * ------------------------------------------------------------------ */

/** Earlier arrival first; if equal, the request entered first in the table. */
function byArrivalThenOrder(a, b) {
  return a.arrival - b.arrival || a.index - b.index;
}

/** Shorter burst first; ties -> earlier arrival -> original input order. */
function byBurstThenArrivalThenOrder(a, b) {
  return a.burst - b.burst || byArrivalThenOrder(a, b);
}

/** Removes and returns the "smallest" item of a list according to a comparator. */
function removeBest(list, comparator) {
  let bestIndex = 0;
  for (let i = 1; i < list.length; i++) {
    if (comparator(list[i], list[bestIndex]) < 0) bestIndex = i;
  }
  return list.splice(bestIndex, 1)[0];
}

/* ------------------------------------------------------------------
 * Scheduling policies
 *
 * The simulation engine below is shared by all three algorithms.
 * A policy only answers two questions:
 *   1. selectNext(ready): which ready request runs next?
 *   2. orderQueue(ready): in what order should the ready queue be shown?
 * The time quantum (RR only) is handled by the engine.
 * ------------------------------------------------------------------ */

const POLICIES = {
  // FCFS: always the request that arrived earliest.
  FCFS: {
    selectNext: (ready) => removeBest(ready, byArrivalThenOrder),
    orderQueue: (ready) => [...ready].sort(byArrivalThenOrder),
  },
  // SJF (non-preemptive): the ready request with the shortest burst time.
  SJF: {
    selectNext: (ready) => removeBest(ready, byBurstThenArrivalThenOrder),
    orderQueue: (ready) => [...ready].sort(byBurstThenArrivalThenOrder),
  },
  // RR: a FIFO queue. Take the front; unfinished requests go to the back.
  RR: {
    selectNext: (ready) => ready.shift(),
    orderQueue: (ready) => [...ready],
  },
};

/* ------------------------------------------------------------------
 * The shared simulation engine
 * ------------------------------------------------------------------ */

/**
 * Runs one scheduling algorithm on a list of requests.
 *
 * @param {'FCFS'|'SJF'|'RR'} algorithm
 * @param {Array<{id:string, arrival:number, cylinder:number, burst:number}>} requests
 * @param {{initialHead:number, minCylinder:number, maxCylinder:number,
 *          seekTimePerCylinder:number, timeQuantum:number}} config
 * @returns {object} a result object with the same structure for every algorithm
 */
export function runSimulation(algorithm, requests, config) {
  const policy = POLICIES[algorithm];
  if (!policy) throw new Error(`Unknown algorithm: ${algorithm}`);
  if (!requests.length) throw new Error('At least one request is required.');

  const seekRate = config.seekTimePerCylinder;
  // Only Round Robin limits how long a request may be served per turn.
  const quantum = algorithm === 'RR' ? config.timeQuantum : Infinity;

  // Work on COPIES so the caller's dataset is never modified.
  const jobs = requests.map((request, index) => ({
    id: request.id,
    arrival: request.arrival,
    cylinder: request.cylinder,
    burst: request.burst,
    index, // original input order, used for tie-breaking
    remaining: request.burst,
    firstServiceStart: null,
    completion: null,
    seekTime: 0, // total seek time attributed to this request
    headMovement: 0, // total cylinders moved on behalf of this request
    seekCount: 0,
    serviceSlices: 0,
  }));

  const arrivalOrder = [...jobs].sort(byArrivalThenOrder);
  const ready = []; // requests that have arrived and are waiting
  const completed = []; // requests in completion order
  const segments = []; // the timeline: idle / seek / service pieces

  let time = 0;
  let head = config.initialHead;
  let nextArrivalIndex = 0;

  /** Moves every request that has arrived by the current time into the ready queue. */
  function admitArrivals() {
    while (
      nextArrivalIndex < arrivalOrder.length &&
      arrivalOrder[nextArrivalIndex].arrival <= time + EPSILON
    ) {
      ready.push(arrivalOrder[nextArrivalIndex]);
      nextArrivalIndex++;
    }
  }

  /**
   * Records one piece of the timeline together with a snapshot of the
   * queue at the moment it starts. The snapshot lets the playback show
   * the ready queue, remaining burst and completed list at any time.
   */
  function addSegment(type, job, start, end, fromCylinder, toCylinder) {
    segments.push({
      type, // 'idle' | 'seek' | 'service'
      requestId: job ? job.id : null,
      start,
      end,
      fromCylinder,
      toCylinder,
      queueAtStart: policy.orderQueue(ready).map((j) => j.id),
      completedAtStart: completed.map((j) => j.id),
      remainingAtStart: Object.fromEntries(jobs.map((j) => [j.id, j.remaining])),
    });
  }

  admitArrivals();

  while (completed.length < jobs.length) {
    // 1. Nothing to do: the disk is idle until the next request arrives.
    if (ready.length === 0) {
      const nextTime = arrivalOrder[nextArrivalIndex].arrival;
      addSegment('idle', null, time, nextTime, head, head);
      time = nextTime;
      admitArrivals();
      continue;
    }

    // 2. Ask the policy which request goes next.
    const job = policy.selectNext(ready);

    // 3. Seek: move the head to the request's cylinder (never interrupted).
    const distance = Math.abs(job.cylinder - head);
    if (distance > 0) {
      const seekDuration = roundTime(distance * seekRate);
      addSegment('seek', job, time, roundTime(time + seekDuration), head, job.cylinder);
      job.seekTime = roundTime(job.seekTime + seekDuration);
      job.headMovement += distance;
      job.seekCount++;
      time = roundTime(time + seekDuration);
      head = job.cylinder;
      admitArrivals(); // requests that arrived while the head was moving
    }

    // 4. Service: a full burst (FCFS, SJF) or at most one quantum (RR).
    const slice = Math.min(quantum, job.remaining);
    if (job.firstServiceStart === null) job.firstServiceStart = time;
    addSegment('service', job, time, roundTime(time + slice), head, head);
    time = roundTime(time + slice);
    job.remaining = roundTime(job.remaining - slice);
    job.serviceSlices++;

    // Requests that arrived during the service (or exactly when the quantum
    // expired) join the queue BEFORE a preempted request is put back.
    admitArrivals();

    // 5. Finished, or back to the end of the queue (RR only).
    if (job.remaining > EPSILON) {
      ready.push(job);
    } else {
      job.remaining = 0;
      job.completion = time;
      completed.push(job);
    }
  }

  return buildResult(algorithm, config, jobs, segments, completed);
}

/* ------------------------------------------------------------------
 * Performance metrics
 * ------------------------------------------------------------------ */

function average(values) {
  return values.length ? roundTime(values.reduce((s, v) => s + v, 0) / values.length) : 0;
}

function sumOf(values) {
  return roundTime(values.reduce((s, v) => s + v, 0));
}

/** Turns the raw simulation data into the shared result structure. */
function buildResult(algorithm, config, jobs, segments, completed) {
  const requests = jobs.map((job) => {
    // Turnaround = completion - arrival
    const turnaround = roundTime(job.completion - job.arrival);
    // Waiting = turnaround - I/O service - seek time attributed to this request
    const waiting = roundTime(turnaround - job.burst - job.seekTime);
    // Response = first I/O service start - arrival
    const response = roundTime(job.firstServiceStart - job.arrival);
    return {
      id: job.id,
      index: job.index,
      arrival: job.arrival,
      cylinder: job.cylinder,
      burst: job.burst,
      firstServiceStart: job.firstServiceStart,
      completion: job.completion,
      turnaround,
      waiting,
      response,
      seekTime: job.seekTime,
      headMovement: job.headMovement,
      seekCount: job.seekCount,
      serviceSlices: job.serviceSlices,
    };
  });

  const seekSegments = segments.filter((s) => s.type === 'seek');
  const serviceSegments = segments.filter((s) => s.type === 'service');
  const idleSegments = segments.filter((s) => s.type === 'idle');

  // Total head movement = sum of |next position - previous position|.
  const totalHeadMovement = seekSegments.reduce(
    (sum, s) => sum + Math.abs(s.toCylinder - s.fromCylinder),
    0
  );

  // Execution sequence: the order in which requests received I/O service.
  // Consecutive slices of the same request are merged (P1, P1 -> P1).
  const executionSequence = [];
  for (const s of serviceSegments) {
    if (executionSequence[executionSequence.length - 1] !== s.requestId) {
      executionSequence.push(s.requestId);
    }
  }

  // Cylinders visited by the head, starting from the initial position.
  const headPath = [config.initialHead, ...seekSegments.map((s) => s.toCylinder)];

  const makespan = segments.length ? segments[segments.length - 1].end : 0;

  return {
    algorithm,
    config: { ...config },
    requests,
    segments,
    makespan, // total completion time
    finalHead: headPath[headPath.length - 1],
    headPath,
    totalHeadMovement,
    totalSeekTime: roundTime(totalHeadMovement * config.seekTimePerCylinder),
    totalServiceTime: sumOf(serviceSegments.map((s) => s.end - s.start)),
    totalIdleTime: sumOf(idleSegments.map((s) => s.end - s.start)),
    averageHeadMovement: roundTime(totalHeadMovement / requests.length),
    averageWaiting: average(requests.map((r) => r.waiting)),
    averageTurnaround: average(requests.map((r) => r.turnaround)),
    averageResponse: average(requests.map((r) => r.response)),
    maxWaiting: Math.max(...requests.map((r) => r.waiting)),
    completedCount: completed.length,
    executionSequence,
    completionSequence: completed.map((j) => j.id),
    seekOperations: seekSegments.length,
    serviceSliceCount: serviceSegments.length,
    preemptions: serviceSegments.length - requests.length,
  };
}

/* ------------------------------------------------------------------
 * Consistency checks
 * Used by the UI ("Consistency checks passed") and by the test cases.
 * ------------------------------------------------------------------ */

export function checkResultConsistency(result, originalRequests) {
  const problems = [];
  const ids = originalRequests.map((r) => r.id);

  // Every request completed exactly once.
  const completedIds = result.completionSequence;
  if (completedIds.length !== ids.length || new Set(completedIds).size !== ids.length) {
    problems.push('Some requests were lost or completed more than once.');
  }
  for (const id of ids) {
    if (!completedIds.includes(id)) problems.push(`${id} was never completed.`);
  }

  // No request is served or sought before it arrives.
  for (const seg of result.segments) {
    if (!seg.requestId) continue;
    const req = result.requests.find((r) => r.id === seg.requestId);
    if (seg.start < req.arrival - EPSILON) {
      problems.push(`${req.id} received ${seg.type} before its arrival time.`);
    }
  }

  // Each request receives exactly its burst time of service.
  for (const req of result.requests) {
    const served = sumOf(
      result.segments
        .filter((s) => s.type === 'service' && s.requestId === req.id)
        .map((s) => s.end - s.start)
    );
    if (Math.abs(served - req.burst) > 1e-6) {
      problems.push(`${req.id} received ${served} units of service instead of ${req.burst}.`);
    }
    if (req.waiting < -1e-6 || req.turnaround < -1e-6 || req.response < -1e-6) {
      problems.push(`${req.id} has a negative time metric.`);
    }
  }

  // Total service time = sum of all burst times.
  const totalBurst = sumOf(originalRequests.map((r) => r.burst));
  if (Math.abs(result.totalServiceTime - totalBurst) > 1e-6) {
    problems.push('Total I/O service time does not match the sum of burst times.');
  }

  // The timeline has no gaps or overlaps and the head path is continuous.
  let clock = 0;
  let head = result.config.initialHead;
  for (const seg of result.segments) {
    if (Math.abs(seg.start - clock) > 1e-6) problems.push('Timeline contains a gap or overlap.');
    if (seg.fromCylinder !== head) problems.push('Head position jumps without a seek.');
    clock = seg.end;
    head = seg.toCylinder;
  }

  // Head movement counted per request adds up to the total.
  const perRequestMovement = result.requests.reduce((s, r) => s + r.headMovement, 0);
  if (perRequestMovement !== result.totalHeadMovement) {
    problems.push('Per-request head movement does not add up to the total.');
  }

  return problems;
}

/* ------------------------------------------------------------------
 * State at a point in time (used by the playback)
 * ------------------------------------------------------------------ */

/**
 * Reconstructs what the simulator looked like at time t:
 * head position, status, current request, queues and remaining bursts.
 * Everything is derived from the recorded segments, so the playback can
 * never disagree with the calculated results.
 */
export function getStateAt(result, t) {
  const requestById = Object.fromEntries(result.requests.map((r) => [r.id, r]));
  const allIds = result.requests.map((r) => r.id);

  // Finished (or past the end): everything is completed.
  if (t >= result.makespan - EPSILON) {
    return {
      time: result.makespan,
      head: result.finalHead,
      status: 'completed',
      currentId: null,
      segment: null,
      readyIds: [],
      pendingIds: [],
      completedIds: [...result.completionSequence],
      remaining: Object.fromEntries(allIds.map((id) => [id, 0])),
    };
  }

  // The active segment is the first one that ends after t.
  const segment = result.segments.find((s) => s.end > t + EPSILON);

  // Head position: interpolated during a seek, fixed otherwise.
  let head = segment.fromCylinder;
  if (segment.type === 'seek' && segment.end > segment.start) {
    const progress = (t - segment.start) / (segment.end - segment.start);
    head = segment.fromCylinder + (segment.toCylinder - segment.fromCylinder) * progress;
  }

  // Remaining burst: snapshot at the segment start, minus service so far.
  const remaining = { ...segment.remainingAtStart };
  if (segment.type === 'service') {
    remaining[segment.requestId] = roundTime(
      remaining[segment.requestId] - (t - segment.start)
    );
  }

  // Ready queue: queue at segment start + requests that arrived since then.
  const inQueue = new Set(segment.queueAtStart);
  const newlyArrived = result.requests
    .filter(
      (r) =>
        !inQueue.has(r.id) &&
        r.id !== segment.requestId &&
        !segment.completedAtStart.includes(r.id) &&
        r.arrival > segment.start + EPSILON &&
        r.arrival <= t + EPSILON
    )
    .sort(byArrivalThenOrder);

  let readyRequests = [...segment.queueAtStart.map((id) => requestById[id]), ...newlyArrived];
  if (result.algorithm !== 'RR') {
    readyRequests = POLICIES[result.algorithm].orderQueue(readyRequests);
  }

  const statusByType = { idle: 'idle', seek: 'seeking', service: 'executing' };

  return {
    time: t,
    head,
    status: statusByType[segment.type],
    currentId: segment.requestId,
    segment,
    readyIds: readyRequests.map((r) => r.id),
    pendingIds: result.requests
      .filter((r) => r.arrival > t + EPSILON)
      .sort(byArrivalThenOrder)
      .map((r) => r.id),
    completedIds: [...segment.completedAtStart],
    remaining,
  };
}

/* ------------------------------------------------------------------
 * Input validation
 * ------------------------------------------------------------------ */

function isInteger(value) {
  return Number.isFinite(value) && Number.isInteger(value);
}

/**
 * Validates the configuration and the request list.
 * Values are expected to be numbers already (NaN for empty / invalid text).
 *
 * @returns {{configErrors: Object<string,string>, requestErrors: Array<Object<string,string>>, generalErrors: string[], isValid: boolean}}
 */
export function validateInputs(config, requests, { requireQuantum = true } = {}) {
  const configErrors = {};
  const generalErrors = [];
  const { minCylinder, maxCylinder, initialHead, seekTimePerCylinder, timeQuantum } = config;

  if (!isInteger(minCylinder) || minCylinder < 0) {
    configErrors.minCylinder = 'The first cylinder must be a whole number of 0 or more.';
  }
  if (!isInteger(maxCylinder)) {
    configErrors.maxCylinder = 'The last cylinder must be a whole number.';
  } else if (isInteger(minCylinder) && maxCylinder <= minCylinder) {
    configErrors.maxCylinder = 'The last cylinder must be greater than the first cylinder.';
  }
  const rangeIsValid = !configErrors.minCylinder && !configErrors.maxCylinder;

  if (!isInteger(initialHead)) {
    configErrors.initialHead = 'The initial head position must be a whole number.';
  } else if (rangeIsValid && (initialHead < minCylinder || initialHead > maxCylinder)) {
    configErrors.initialHead = `The initial head position must be between ${minCylinder} and ${maxCylinder}.`;
  }

  if (!Number.isFinite(seekTimePerCylinder) || seekTimePerCylinder < 0) {
    configErrors.seekTimePerCylinder = 'Seek time per cylinder must be a number of 0 or more.';
  }

  if (requireQuantum && (!isInteger(timeQuantum) || timeQuantum <= 0)) {
    configErrors.timeQuantum = 'The time quantum must be a whole number greater than 0.';
  }

  if (!requests.length) {
    generalErrors.push('Add at least one disk I/O request before running the simulation.');
  }

  const requestErrors = requests.map((r) => {
    const errors = {};
    if (!isInteger(r.arrival) || r.arrival < 0) {
      errors.arrival = 'Arrival time must be a whole number of 0 or more.';
    }
    if (!isInteger(r.cylinder)) {
      errors.cylinder = 'Cylinder must be a whole number.';
    } else if (rangeIsValid && (r.cylinder < minCylinder || r.cylinder > maxCylinder)) {
      errors.cylinder = `Cylinder must be between ${minCylinder} and ${maxCylinder}.`;
    }
    if (!isInteger(r.burst) || r.burst <= 0) {
      errors.burst = 'Burst time must be a whole number greater than 0.';
    }
    return errors;
  });

  const isValid =
    Object.keys(configErrors).length === 0 &&
    generalErrors.length === 0 &&
    requestErrors.every((e) => Object.keys(e).length === 0);

  return { configErrors, requestErrors, generalErrors, isValid };
}

/* ------------------------------------------------------------------
 * Algorithm comparison
 * ------------------------------------------------------------------ */

/** Metrics shown in the comparison. For all of them, lower is better. */
export const COMPARISON_METRICS = [
  { key: 'totalHeadMovement', label: 'Total head movement', unit: 'cylinders', chart: true },
  { key: 'totalSeekTime', label: 'Total seek time', unit: 'time units' },
  { key: 'averageWaiting', label: 'Average waiting time', unit: 'time units', chart: true },
  { key: 'averageTurnaround', label: 'Average turnaround time', unit: 'time units', chart: true },
  { key: 'averageResponse', label: 'Average response time', unit: 'time units' },
  { key: 'maxWaiting', label: 'Longest waiting time', unit: 'time units' },
  { key: 'makespan', label: 'Total completion time', unit: 'time units', chart: true },
];

/**
 * Runs FCFS, SJF and RR independently on the SAME requests and settings,
 * then finds the best algorithm(s) for each metric (ties are kept).
 */
export function compareAlgorithms(requests, config) {
  const results = {};
  for (const algorithm of ALGORITHMS) {
    results[algorithm] = runSimulation(algorithm, requests, config);
  }

  const winners = {};
  for (const metric of COMPARISON_METRICS) {
    const best = Math.min(...ALGORITHMS.map((a) => results[a][metric.key]));
    winners[metric.key] = ALGORITHMS.filter(
      (a) => Math.abs(results[a][metric.key] - best) < 1e-6
    );
  }

  return { results, winners, insights: buildComparisonInsights(results, winners, config) };
}

/* ------------------------------------------------------------------
 * Dynamic explanation of the comparison
 * Every sentence is built from the actual numbers of this dataset.
 * ------------------------------------------------------------------ */

function formatNumber(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

function joinNames(list) {
  if (list.length === 1) return list[0];
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;
}

function describeWinners(winners) {
  return winners.length === ALGORITHMS.length
    ? 'all three algorithms tied'
    : winners.length > 1
    ? `${joinNames(winners)} tied for the best result`
    : `${winners[0]} had the best result`;
}

function sameSequence(a, b) {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

function buildComparisonInsights(results, winners, config) {
  const { FCFS: fcfs, SJF: sjf, RR: rr } = results;
  const insights = [];
  const maxBurst = Math.max(...fcfs.requests.map((r) => r.burst));

  // 1. Head movement
  const movement = ALGORITHMS.map((a) => `${a} ${results[a].totalHeadMovement}`).join(', ');
  insights.push(
    `Head movement: ${describeWinners(winners.totalHeadMovement)} (${movement} cylinders). ` +
      'None of these algorithms chooses requests by cylinder position, so head movement is a side ' +
      'effect of the order each one produces, not something it tries to minimise.'
  );

  // 2. SJF versus FCFS ordering
  if (sameSequence(fcfs.executionSequence, sjf.executionSequence)) {
    insights.push(
      'SJF served the requests in the same order as FCFS for this dataset, so both produced identical results. ' +
        'This happens when requests arrive one at a time or already in order of burst time.'
    );
  } else {
    const diff = sjf.averageWaiting - fcfs.averageWaiting;
    insights.push(
      `SJF reordered the requests by burst time (${sjf.executionSequence.join(' → ')}). ` +
        (diff < 0
          ? `This lowered the average waiting time by ${formatNumber(roundTime(-diff))} units compared with FCFS, because short requests no longer waited behind long ones.`
          : diff > 0
          ? `Even so, its average waiting time was ${formatNumber(roundTime(diff))} units higher than FCFS, because the new order caused longer seeks and seek time also delays the requests behind it.`
          : 'Its average waiting time was the same as FCFS.')
    );
  }

  // 3. Round Robin behaviour
  if (config.timeQuantum >= maxBurst) {
    insights.push(
      `The time quantum (${config.timeQuantum}) is at least as long as every burst time (largest: ${maxBurst}), ` +
        'so Round Robin never preempted a request and behaved exactly like FCFS.'
    );
  } else {
    const extraSeeks = rr.seekOperations - fcfs.seekOperations;
    const extraMovement = rr.totalHeadMovement - fcfs.totalHeadMovement;
    insights.push(
      `Round Robin (quantum ${config.timeQuantum}) split the work into ${rr.serviceSliceCount} service slices ` +
        `with ${rr.preemptions} preemption${rr.preemptions === 1 ? '' : 's'}. ` +
        (extraSeeks > 0
          ? `Returning to unfinished requests needed ${extraSeeks} more seek${extraSeeks === 1 ? '' : 's'} than FCFS ` +
            `and ${extraMovement >= 0 ? `${extraMovement} more` : `${-extraMovement} fewer`} cylinders of head movement. `
          : 'It did not need more seeks than FCFS, because preempted requests often resumed without the head moving away. ') +
        `Its average response time was ${formatNumber(rr.averageResponse)}, compared with ${formatNumber(fcfs.averageResponse)} for FCFS and ${formatNumber(sjf.averageResponse)} for SJF.`
    );
  }

  // 4. Waiting and turnaround
  insights.push(
    `Average waiting time: ${describeWinners(winners.averageWaiting)}. ` +
      `Average turnaround time: ${describeWinners(winners.averageTurnaround)}. ` +
      `Total completion time: ${describeWinners(winners.makespan)}.`
  );

  // 5. How much of the time was spent seeking?
  const seekShare = Math.round((fcfs.totalSeekTime / fcfs.makespan) * 100);
  if (fcfs.totalSeekTime > 0) {
    insights.push(
      `Under FCFS, seeking took ${seekShare}% of the total completion time. ` +
        (seekShare >= 50
          ? 'Because seek time dominates in this dataset, the order in which cylinders are visited matters more than the order of burst times.'
          : 'Because I/O service dominates in this dataset, the order of burst times has a large effect on waiting time.')
    );
  } else {
    insights.push('Seek time is set to 0, so the results depend only on arrival and burst times.');
  }

  // 6. Fairness: the request that waited longest under each algorithm
  const longestWaits = ALGORITHMS.map((a) => {
    const worst = results[a].requests.reduce((w, r) => (r.waiting > w.waiting ? r : w));
    return `${a}: ${worst.id} waited ${formatNumber(worst.waiting)}`;
  });
  insights.push(
    `Fairness: the longest single wait was ${longestWaits.join('; ')}. ` +
      `${describeWinners(winners.maxWaiting)} on this measure. SJF can make long requests wait ` +
      'repeatedly (starvation), while Round Robin shares service time but adds extra seeks.'
  );

  insights.push(
    'These conclusions apply to this dataset only. A different set of requests, head position, ' +
      'seek time or quantum can change the ranking.'
  );

  return insights;
}
