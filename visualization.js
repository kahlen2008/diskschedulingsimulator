/**
 * visualization.js
 * ------------------------------------------------------------------
 * Drawing code for the simulator. Everything is drawn as inline SVG.
 *
 *   renderDiskTrack()        - the horizontal cylinder number line
 *   createMovementGraph()    - head position (y) over time (x)
 *   createGanttChart()       - execution timeline with seek / service / idle
 *   renderComparisonCharts() - bar charts for the algorithm comparison
 *
 * Every chart is drawn from a simulation result object produced by
 * algorithms.js. Nothing here calculates scheduling decisions.
 * ------------------------------------------------------------------
 */

/* ------------------------------------------------------------------
 * Shared helpers
 * ------------------------------------------------------------------ */

/** Muted colours used to tell requests apart (cycled if there are more requests). */
const REQUEST_COLOURS = [
  '#4E6E81', // slate
  '#A0674B', // terracotta
  '#5E7D6A', // sage
  '#8A7A4E', // olive
  '#6E5A7E', // plum
  '#B08A3E', // ochre
  '#A07C9C', // mauve
  '#8C6D5A', // umber
  '#6B6B6B', // graphite
  '#7D8B5A', // moss
];

export function requestColour(index) {
  return REQUEST_COLOURS[index % REQUEST_COLOURS.length];
}

/** Colours of the request states, matched by the legend in index.html. */
export const STATE_STYLES = {
  pending: { fill: '#FFFFFF', stroke: '#9A9A9A', text: '#666666', label: 'Pending' },
  ready: { fill: '#EBDDE0', stroke: '#803B46', text: '#292929', label: 'Ready' },
  executing: { fill: '#803B46', stroke: '#803B46', text: '#803B46', label: 'Executing' },
  completed: { fill: '#B5B5B5', stroke: '#B5B5B5', text: '#9A9A9A', label: 'Completed' },
};

/** Shows whole numbers as-is and other numbers with at most two decimals. */
export function formatNumber(value) {
  if (value === null || value === undefined || Number.isNaN(value)) return '–';
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toFixed(2)));
}

/** Picks a "nice" tick spacing (1, 2, 5, 10, 20, 25, 50 ...) for an axis. */
function niceStep(range, targetTickCount) {
  const rough = Math.max(range, 1) / targetTickCount;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const candidates = [1, 2, 2.5, 5, 10].map((m) => m * magnitude);
  return candidates.find((c) => c >= rough) || 10 * magnitude;
}

function buildTicks(min, max, targetTickCount) {
  const step = niceStep(max - min, targetTickCount);
  const ticks = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) {
    ticks.push(Number(v.toFixed(6)));
  }
  return ticks;
}

function widthOf(container, fallback = 640) {
  return Math.max(container.clientWidth || fallback, 280);
}

function placeholder(container, message) {
  container.innerHTML = `<p class="chart-placeholder">${message}</p>`;
}

/* ------------------------------------------------------------------
 * A. Disk head visualisation (cylinder number line)
 * ------------------------------------------------------------------ */

/**
 * @param {HTMLElement} container
 * @param {object} options
 *   config      - {minCylinder, maxCylinder, initialHead}
 *   requests    - [{id, cylinder, index}]
 *   states      - {id: 'pending'|'ready'|'executing'|'completed'}
 *   head        - current head position (may be fractional while seeking)
 *   seek        - optional {from, to} while the head is moving
 */
export function renderDiskTrack(container, { config, requests, states, head, seek }) {
  const width = widthOf(container);
  const margin = { left: 24, right: 24 };
  const { minCylinder, maxCylinder, initialHead } = config;
  const span = maxCylinder - minCylinder || 1;
  const x = (cyl) => margin.left + ((cyl - minCylinder) / span) * (width - margin.left - margin.right);

  // Put markers into rows so that close or identical cylinders do not overlap.
  const rowLastX = [];
  const placed = [...requests]
    .sort((a, b) => a.cylinder - b.cylinder || a.index - b.index)
    .map((req) => {
      const px = x(req.cylinder);
      let row = rowLastX.findIndex((lastX) => px - lastX >= 40);
      if (row === -1) {
        row = rowLastX.length;
        rowLastX.push(px);
      } else {
        rowLastX[row] = px;
      }
      return { ...req, px, row };
    });

  const rowHeight = 24;
  const rows = Math.max(rowLastX.length, 1);
  const markerTop = 40;
  const axisY = markerTop + rows * rowHeight + 6;
  const height = axisY + 58;

  const parts = [];

  // Axis line and tick labels.
  parts.push(`<line x1="${x(minCylinder)}" y1="${axisY}" x2="${x(maxCylinder)}" y2="${axisY}" stroke="#292929" stroke-width="1.5"/>`);
  for (const t of buildTicks(minCylinder, maxCylinder, Math.max(4, Math.floor(width / 70)))) {
    parts.push(`<line x1="${x(t)}" y1="${axisY}" x2="${x(t)}" y2="${axisY + 5}" stroke="#292929"/>`);
    parts.push(`<text x="${x(t)}" y="${axisY + 18}" class="svg-tick" text-anchor="middle">${t}</text>`);
  }

  // Initial head position (dashed grey line).
  const ix = x(initialHead);
  parts.push(`<line x1="${ix}" y1="18" x2="${ix}" y2="${axisY}" stroke="#9A9A9A" stroke-dasharray="3 3"/>`);
  parts.push(`<text x="${ix}" y="12" class="svg-note" text-anchor="middle">start ${initialHead}</text>`);

  // While seeking, highlight the distance being travelled.
  if (seek) {
    const sx = x(seek.from);
    const tx = x(seek.to);
    parts.push(`<line x1="${sx}" y1="${axisY}" x2="${tx}" y2="${axisY}" stroke="#EBDDE0" stroke-width="7"/>`);
    parts.push(`<circle cx="${tx}" cy="${axisY}" r="3.5" fill="#803B46"/>`);
  }

  // Request markers, coloured by state, each with its ID.
  for (const req of placed) {
    const state = STATE_STYLES[states[req.id] || 'pending'];
    const cy = axisY - 14 - req.row * rowHeight;
    const dashed = states[req.id] === 'pending' ? ' stroke-dasharray="2 2"' : '';
    parts.push(
      `<g><title>${req.id}: cylinder ${req.cylinder} (${state.label.toLowerCase()})</title>` +
        `<line x1="${req.px}" y1="${cy}" x2="${req.px}" y2="${axisY}" stroke="#EAEAEA"/>` +
        `<circle cx="${req.px}" cy="${cy}" r="6" fill="${state.fill}" stroke="${state.stroke}" stroke-width="1.5"${dashed}/>` +
        `<text x="${req.px + 9}" y="${cy + 4}" class="svg-label" fill="${state.text}">${req.id}</text></g>`
    );
  }

  // Current head: burgundy line and pointer below the axis.
  const hx = x(head);
  parts.push(`<line x1="${hx}" y1="${markerTop - 10}" x2="${hx}" y2="${axisY}" stroke="#803B46" stroke-width="2"/>`);
  parts.push(`<path d="M ${hx} ${axisY + 24} l -7 11 h 14 z" fill="#803B46"/>`);
  parts.push(`<text x="${hx}" y="${axisY + 50}" class="svg-head-label" text-anchor="middle">head ${formatNumber(head)}</text>`);

  container.innerHTML = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Disk head at cylinder ${formatNumber(head)}">${parts.join('')}</svg>`;
}

/* ------------------------------------------------------------------
 * B. Disk head movement graph (time on x, cylinder on y)
 * ------------------------------------------------------------------ */

/**
 * Draws the complete head movement for a result once, and returns an
 * update(time) function that moves the time cursor during playback.
 */
export function createMovementGraph(container, result) {
  if (!result) {
    placeholder(container, 'Run the simulation to draw the head movement graph.');
    return { update() {} };
  }

  const width = widthOf(container);
  const height = Math.min(380, Math.max(260, width * 0.42));
  const m = { top: 20, right: 20, bottom: 44, left: 56 };
  const plotW = width - m.left - m.right;
  const plotH = height - m.top - m.bottom;
  const { minCylinder, maxCylinder, initialHead } = result.config;
  const makespan = result.makespan || 1;

  const x = (t) => m.left + (t / makespan) * plotW;
  // Lower cylinder numbers at the bottom of the graph.
  const y = (c) => m.top + (1 - (c - minCylinder) / (maxCylinder - minCylinder || 1)) * plotH;
  const colourOf = Object.fromEntries(result.requests.map((r) => [r.id, requestColour(r.index)]));

  const parts = [];

  // Grid and axes.
  for (const c of buildTicks(minCylinder, maxCylinder, 6)) {
    parts.push(`<line x1="${m.left}" y1="${y(c)}" x2="${width - m.right}" y2="${y(c)}" stroke="#EAEAEA"/>`);
    parts.push(`<text x="${m.left - 8}" y="${y(c) + 4}" class="svg-tick" text-anchor="end">${c}</text>`);
  }
  for (const t of buildTicks(0, makespan, Math.max(4, Math.floor(plotW / 80)))) {
    parts.push(`<line x1="${x(t)}" y1="${m.top + plotH}" x2="${x(t)}" y2="${m.top + plotH + 5}" stroke="#292929"/>`);
    parts.push(`<text x="${x(t)}" y="${m.top + plotH + 18}" class="svg-tick" text-anchor="middle">${t}</text>`);
  }
  parts.push(`<line x1="${m.left}" y1="${m.top + plotH}" x2="${width - m.right}" y2="${m.top + plotH}" stroke="#292929"/>`);
  parts.push(`<line x1="${m.left}" y1="${m.top}" x2="${m.left}" y2="${m.top + plotH}" stroke="#292929"/>`);
  parts.push(`<text x="${m.left + plotW / 2}" y="${height - 6}" class="svg-axis-title" text-anchor="middle">Simulation time</text>`);
  parts.push(`<text transform="translate(14 ${m.top + plotH / 2}) rotate(-90)" class="svg-axis-title" text-anchor="middle">Cylinder</text>`);

  // Head path: seeks (thin diagonal), service (thick flat), idle (dashed flat).
  for (const s of result.segments) {
    const x1 = x(s.start), x2 = x(s.end), y1 = y(s.fromCylinder), y2 = y(s.toCylinder);
    if (s.type === 'seek') {
      parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#292929" stroke-width="1.5"><title>Seek for ${s.requestId}: ${s.fromCylinder} → ${s.toCylinder} (t ${formatNumber(s.start)}–${formatNumber(s.end)})</title></line>`);
    } else if (s.type === 'service') {
      parts.push(`<line x1="${x1}" y1="${y1}" x2="${Math.max(x2, x1 + 1)}" y2="${y2}" stroke="${colourOf[s.requestId]}" stroke-width="6"><title>${s.requestId} I/O service at cylinder ${s.fromCylinder} (t ${formatNumber(s.start)}–${formatNumber(s.end)})</title></line>`);
    } else {
      parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#9A9A9A" stroke-width="1.5" stroke-dasharray="4 3"><title>Idle at cylinder ${s.fromCylinder} (t ${formatNumber(s.start)}–${formatNumber(s.end)})</title></line>`);
    }
  }

  // Start point.
  parts.push(`<circle cx="${x(0)}" cy="${y(initialHead)}" r="4" fill="#FFFFFF" stroke="#292929" stroke-width="1.5"/>`);

  // Request labels at the start of each service period (skipped if they would overlap).
  const placedLabels = [];
  for (const s of result.segments.filter((seg) => seg.type === 'service')) {
    const lx = x(s.start);
    const ly = y(s.fromCylinder) - 9;
    const overlaps = placedLabels.some((p) => Math.abs(p.x - lx) < 24 && Math.abs(p.y - ly) < 12);
    if (overlaps) continue;
    placedLabels.push({ x: lx, y: ly });
    parts.push(`<text x="${lx}" y="${ly}" class="svg-label" fill="${colourOf[s.requestId]}">${s.requestId}</text>`);
  }

  // Completion markers.
  for (const r of result.requests) {
    parts.push(`<circle cx="${x(r.completion)}" cy="${y(r.cylinder)}" r="3.5" fill="${colourOf[r.id]}"><title>${r.id} completed at t = ${formatNumber(r.completion)}</title></circle>`);
  }

  // Playback overlay: dims the future and draws a time cursor.
  parts.push(`<rect class="graph-future" x="${m.left}" y="${m.top}" width="${plotW}" height="${plotH}" fill="#FFFFFF" opacity="0.75"/>`);
  parts.push(`<line class="graph-cursor" x1="${m.left}" y1="${m.top}" x2="${m.left}" y2="${m.top + plotH}" stroke="#803B46" stroke-width="1.5"/>`);
  parts.push(`<circle class="graph-head" cx="${x(0)}" cy="${y(initialHead)}" r="5" fill="#803B46"/>`);

  container.innerHTML = `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Graph of disk head position over time">${parts.join('')}</svg>`;

  const future = container.querySelector('.graph-future');
  const cursor = container.querySelector('.graph-cursor');
  const headDot = container.querySelector('.graph-head');

  return {
    /** Moves the cursor to time t with the head at the given cylinder. */
    update(time, head) {
      const cx = x(Math.min(time, makespan));
      future.setAttribute('x', cx);
      future.setAttribute('width', Math.max(0, m.left + plotW - cx));
      cursor.setAttribute('x1', cx);
      cursor.setAttribute('x2', cx);
      headDot.setAttribute('cx', cx);
      headDot.setAttribute('cy', y(head));
    },
  };
}

/* ------------------------------------------------------------------
 * C. Gantt chart
 * ------------------------------------------------------------------ */

/**
 * Draws a "Disk" lane with every idle / seek / service segment in order,
 * plus one lane per request showing when it was waiting, seeking and served.
 * Segment widths are exactly proportional to their durations.
 *
 * @param {number} zoom 1 = fit to the available width; 2, 4, 8 = wider (scrolls)
 */
export function createGanttChart(container, result, zoom = 1) {
  if (!result) {
    placeholder(container, 'Run the simulation to draw the Gantt chart.');
    return { update() {} };
  }

  const labelWidth = 64;
  const available = Math.max(widthOf(container) - labelWidth - 48, 200);
  const makespan = result.makespan || 1;
  const pxPerUnit = (available / makespan) * zoom;
  const plotW = makespan * pxPerUnit;
  const pad = 12;
  const width = plotW + pad * 3; // extra room on the right for the last tick label
  const x = (t) => pad + t * pxPerUnit;

  const diskLane = { top: 8, height: 34 };
  const boundaryRowY = diskLane.top + diskLane.height + 14;
  const requestTop = boundaryRowY + 14;
  const laneHeight = 26;
  const axisY = requestTop + result.requests.length * laneHeight + 6;
  const height = axisY + 26;

  const colourOf = Object.fromEntries(result.requests.map((r) => [r.id, requestColour(r.index)]));
  const parts = [];

  // One diagonal-stripe pattern per request colour, used for seek time.
  parts.push('<defs>');
  for (const r of result.requests) {
    parts.push(
      `<pattern id="seek-${r.id}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">` +
        `<rect width="6" height="6" fill="#FFFFFF"/><rect width="2.5" height="6" fill="${colourOf[r.id]}"/></pattern>`
    );
  }
  parts.push('</defs>');

  const timed = result.segments.filter((s) => s.end > s.start); // zero-length segments are invisible

  // Lane backgrounds.
  parts.push(`<rect x="${x(0)}" y="${diskLane.top}" width="${plotW}" height="${diskLane.height}" fill="#FAFAFA" stroke="#EAEAEA"/>`);
  result.requests.forEach((r, i) => {
    const laneY = requestTop + i * laneHeight;
    parts.push(`<line x1="${x(0)}" y1="${laneY + laneHeight}" x2="${x(makespan)}" y2="${laneY + laneHeight}" stroke="#F0F0F0"/>`);
    // Thin line from arrival to completion = the request's lifetime.
    parts.push(`<line x1="${x(r.arrival)}" y1="${laneY + laneHeight / 2}" x2="${x(r.completion)}" y2="${laneY + laneHeight / 2}" stroke="#D4D4D4" stroke-width="2"><title>${r.id} in the system from t = ${r.arrival} to t = ${formatNumber(r.completion)}</title></line>`);
    parts.push(`<path d="M ${x(r.arrival)} ${laneY + 4} v ${laneHeight - 8}" stroke="#292929" stroke-width="1.5"><title>${r.id} arrives at t = ${r.arrival}</title></path>`);
  });

  for (const s of timed) {
    const sx = x(s.start);
    const sw = Math.max((s.end - s.start) * pxPerUnit, 0.5);
    const tooltip = `${s.type === 'idle' ? 'Idle' : `${s.requestId} ${s.type === 'seek' ? `seek ${s.fromCylinder} → ${s.toCylinder}` : 'I/O service'}`}: t ${formatNumber(s.start)}–${formatNumber(s.end)} (${formatNumber(s.end - s.start)} units)`;
    let fill = '#EAEAEA';
    let label = '';
    let labelColour = '#292929';
    if (s.type === 'service') {
      fill = colourOf[s.requestId];
      label = s.requestId;
      labelColour = '#FFFFFF';
    } else if (s.type === 'seek') {
      fill = `url(#seek-${s.requestId})`;
      label = sw > 40 ? 'seek' : '';
    } else {
      label = sw > 30 ? 'idle' : '';
      labelColour = '#666666';
    }

    // Disk lane.
    parts.push(`<rect x="${sx}" y="${diskLane.top}" width="${sw}" height="${diskLane.height}" fill="${fill}" stroke="#FFFFFF" stroke-width="1"><title>${tooltip}</title></rect>`);
    if (label && sw >= label.length * 7 + 6) {
      const bg = s.type === 'seek' ? `<rect x="${sx + sw / 2 - 16}" y="${diskLane.top + diskLane.height / 2 - 8}" width="32" height="15" fill="#FFFFFF"/>` : '';
      parts.push(`${bg}<text x="${sx + sw / 2}" y="${diskLane.top + diskLane.height / 2 + 4}" class="svg-label" text-anchor="middle" fill="${labelColour}" pointer-events="none">${label}</text>`);
    }

    // Request lane.
    if (s.requestId) {
      const laneIndex = result.requests.findIndex((r) => r.id === s.requestId);
      const laneY = requestTop + laneIndex * laneHeight;
      parts.push(`<rect x="${sx}" y="${laneY + 5}" width="${sw}" height="${laneHeight - 10}" fill="${fill}"${s.type === 'seek' ? ` stroke="${colourOf[s.requestId]}" stroke-width="0.75"` : ''}><title>${tooltip}</title></rect>`);
    }
  }

  // Start / end times of every segment under the disk lane (skipping overlaps).
  const boundaries = [...new Set([0, ...timed.map((s) => s.end)])];
  let lastLabelX = -Infinity;
  for (const t of boundaries) {
    const bx = x(t);
    parts.push(`<line x1="${bx}" y1="${diskLane.top + diskLane.height}" x2="${bx}" y2="${diskLane.top + diskLane.height + 4}" stroke="#292929"/>`);
    if (bx - lastLabelX >= 28 || t === makespan) {
      if (t === makespan && bx - lastLabelX < 28) continue;
      parts.push(`<text x="${bx}" y="${boundaryRowY}" class="svg-tick" text-anchor="middle">${formatNumber(t)}</text>`);
      lastLabelX = bx;
    }
  }

  // Time axis at the bottom.
  parts.push(`<line x1="${x(0)}" y1="${axisY}" x2="${x(makespan)}" y2="${axisY}" stroke="#292929"/>`);
  for (const t of buildTicks(0, makespan, Math.max(4, Math.floor(plotW / 70)))) {
    parts.push(`<line x1="${x(t)}" y1="${axisY}" x2="${x(t)}" y2="${axisY + 4}" stroke="#292929"/>`);
    parts.push(`<text x="${x(t)}" y="${axisY + 16}" class="svg-tick" text-anchor="middle">${t}</text>`);
  }

  // Playback cursor.
  parts.push(`<line class="gantt-cursor" x1="${x(0)}" y1="${diskLane.top - 4}" x2="${x(0)}" y2="${axisY}" stroke="#803B46" stroke-width="1.5"/>`);

  // Labels live outside the scrolling area so they stay visible.
  const labelRows = [
    `<div class="gantt-label" style="top:${diskLane.top}px;height:${diskLane.height}px">Disk</div>`,
    ...result.requests.map(
      (r, i) => `<div class="gantt-label" style="top:${requestTop + i * laneHeight}px;height:${laneHeight}px"><span class="swatch" style="background:${colourOf[r.id]}"></span>${r.id}</div>`
    ),
  ];

  container.innerHTML =
    `<div class="gantt" style="height:${height}px">` +
    `<div class="gantt-labels" style="width:${labelWidth}px">${labelRows.join('')}</div>` +
    `<div class="gantt-scroll" tabindex="0" aria-label="Gantt chart timeline, scrollable">` +
    `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Gantt chart of the execution timeline">${parts.join('')}</svg>` +
    `</div></div>`;

  const cursor = container.querySelector('.gantt-cursor');
  const scroller = container.querySelector('.gantt-scroll');

  return {
    update(time, { follow = false } = {}) {
      const cx = x(Math.min(time, makespan));
      cursor.setAttribute('x1', cx);
      cursor.setAttribute('x2', cx);
      // While playing a zoomed chart, keep the cursor in view.
      if (follow && (cx < scroller.scrollLeft || cx > scroller.scrollLeft + scroller.clientWidth - 40)) {
        scroller.scrollLeft = Math.max(0, cx - scroller.clientWidth / 3);
      }
    },
  };
}

/* ------------------------------------------------------------------
 * Comparison bar charts
 * ------------------------------------------------------------------ */

/**
 * @param {HTMLElement} container
 * @param {object} comparison - result of compareAlgorithms()
 * @param {Array} metrics     - metric definitions to chart
 * @param {string[]} algorithms
 */
export function renderComparisonCharts(container, comparison, metrics, algorithms) {
  const charts = metrics.map((metric) => {
    const values = algorithms.map((a) => comparison.results[a][metric.key]);
    const maxValue = Math.max(...values, 1);
    const width = 420;
    const rowH = 30;
    const labelW = 44;
    const valueW = 64;
    const barMax = width - labelW - valueW;
    const height = algorithms.length * rowH + 4;
    const winners = comparison.winners[metric.key];

    const bars = algorithms
      .map((a, i) => {
        const v = comparison.results[a][metric.key];
        const isBest = winners.includes(a);
        const w = Math.max((v / maxValue) * barMax, v > 0 ? 2 : 0);
        const y = i * rowH + 4;
        return (
          `<text x="0" y="${y + 15}" class="svg-label">${a}</text>` +
          `<rect x="${labelW}" y="${y + 2}" width="${w}" height="18" fill="${isBest ? '#803B46' : '#C9C9C9'}"><title>${a}: ${formatNumber(v)} ${metric.unit}</title></rect>` +
          `<text x="${labelW + w + 6}" y="${y + 15}" class="svg-value${isBest ? ' is-best' : ''}">${formatNumber(v)}</text>`
        );
      })
      .join('');

    const tieNote = winners.length > 1 ? ` <span class="tie-note">(tie: ${winners.join(', ')})</span>` : '';
    return (
      `<figure class="bar-chart"><figcaption>${metric.label}${tieNote}</figcaption>` +
      `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${metric.label} by algorithm">${bars}</svg></figure>`
    );
  });

  container.innerHTML = charts.join('');
}
