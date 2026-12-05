# Disk Scheduling Simulator

An interactive web simulator that shows how disk I/O requests are ordered, and how the disk head moves, under three scheduling policies: **First Come, First Served (FCFS)**, **Shortest Job First (SJF)** and **Round Robin (RR)**.

Built for an Operating Systems group project with plain HTML, CSS and JavaScript. It has no frameworks, no build step, no backend and no external JavaScript libraries.

## Objectives

- Implement FCFS, SJF (non-preemptive) and RR on one consistent disk I/O model.
- Show the disk head moving between cylinders as the simulation plays.
- Calculate head movement, seek time, waiting, turnaround and response times correctly.
- Compare the three algorithms on the same dataset and explain the differences.
- Explain the concepts in plain language for students.

## Main features

- **Configuration:** initial head position, cylinder range (default 0–199), seek time per cylinder (default 1), time quantum, algorithm selection.
- **Editable request table:** add, edit and delete requests. IDs (P1, P2 …) are generated automatically. The page also includes three sample datasets and a random request generator.
- **Validation:** inline and summarised error messages for every invalid input.
- **Playback:** Run, Play/Resume, Pause, Step forward (to the next event), Restart, Reset, a speed slider and a draggable timeline.
- **Live status:** time, head position, current request, status (idle / seeking / executing / completed), ready queue in scheduling order, pending and completed requests, and the remaining burst of every request.
- **Disk head visualisation:** a cylinder number line showing each request's state, the initial head, the current head and the distance being travelled.
- **Head movement graph:** time on the x-axis and cylinder on the y-axis, showing seeks, I/O service and idle periods.
- **Gantt chart:** a disk lane plus one lane per request, with hatched seek, solid service and grey idle segments. It shows start and end times and has zoom and horizontal scrolling.
- **Metrics and results table:** all required metrics plus a per-request table. An automatic consistency check runs after every simulation.
- **Comparison:** runs FCFS, SJF and RR on identical input, then shows a side-by-side table, four bar charts, best-value highlighting with ties, and an explanation generated from the actual numbers.
- **Educational section:** concepts, algorithms, modelling assumptions and formulas.

## Technologies

HTML5, CSS3 (custom properties, grid, flexbox), JavaScript ES modules and inline SVG. The only external resource is the Montserrat font from Google Fonts. If it fails to load, the page falls back to system fonts.

## File structure

```
index.html        Page structure: navigation, setup, simulation, results, comparison, education, footer
style.css         All styling, colour variables and responsive layout
script.js         Main application: reads inputs, validation messages, playback, renders status/metrics/tables
algorithms.js     Scheduling engine, FCFS/SJF/RR policies, metrics, validation, comparison, consistency checks
visualization.js  SVG drawing: disk track, head movement graph, Gantt chart, comparison bar charts
README.md         This document
```

`algorithms.js` contains no DOM code, and `visualization.js` makes no scheduling decisions. Every view is drawn from the same result object returned by `runSimulation()`.

## Running the project

ES modules do **not** load from `file://`, so open the page through a local web server.

**VS Code Live Server**

1. Open the project folder in VS Code.
2. Install the *Live Server* extension (Ritwick Dey) if needed.
3. Right-click `index.html` and choose **Open with Live Server**.

**Alternatives:** `python -m http.server 8000` or `npx serve` in the project folder, then open `http://localhost:8000`.

## Deploying to GitHub Pages

1. Create a GitHub repository and push the six files to the root of the `main` branch.
2. In the repository, go to **Settings → Pages**.
3. Under *Build and deployment*, choose **Deploy from a branch**, then select `main` and `/ (root)`.
4. Save. The site appears at `https://<username>.github.io/<repository>/` after a minute or two.

All paths are relative (`style.css`, `./algorithms.js`), so no changes are needed.

---

## The algorithms

SJF and RR are CPU scheduling algorithms. The lecturer requires them here, so they are **adapted** to disk I/O: the "job length" is the I/O burst time, and the head must seek to a request's cylinder before serving it. They are not replaced by disk algorithms: SJF is not SSTF (shortest *seek* first) and RR is not SCAN.

All three share one simulation engine (`runSimulation` in `algorithms.js`). The engine repeats this loop:

1. If no request has arrived yet, stay **idle** until the next arrival.
2. Ask the policy to **select** a ready request.
3. **Seek** to its cylinder. The seek is never interrupted, and its time is attributed to that request.
4. **Serve** it: the whole burst for FCFS and SJF, or at most one quantum for RR.
5. Add any requests that arrived during steps 3–4 to the queue. If an RR request is unfinished, put it at the back.

| Policy               | Selection rule                                           | Ties                              |
| -------------------- | -------------------------------------------------------- | --------------------------------- |
| FCFS                 | Earliest arrival                                         | Input order                       |
| SJF (non-preemptive) | Shortest burst among arrived requests                    | Earlier arrival, then input order |
| RR                   | Front of a FIFO queue; serve `min(quantum, remaining)` | Arrival order, then input order   |

**FCFS.** It is simple, has no starvation and nothing gets overtaken. It ignores both cylinder position and burst length, so short requests can wait behind long ones (the convoy effect) and the head may zig-zag.

**SJF.** It minimises average waiting time when service time dominates. Its drawbacks: it needs burst times in advance, it can starve long requests, and it ignores cylinder position, so seek time can increase.

**RR.** The **time quantum** (also called a **time slice**) is the longest continuous I/O service a request gets per turn. A request that finishes early gives up the rest of its slice. One that needs more goes to the back of the queue with its remaining burst. RR shares the disk fairly, gives quick first responses and has no starvation. Switching between requests on different cylinders causes repeated seeks. A very large quantum makes RR behave exactly like FCFS.

## Modelling assumptions

1. Each request has an ID, arrival time, target cylinder and burst time (I/O service duration). All values are whole numbers. Seek time per cylinder may be a decimal ≥ 0.
2. One head serves one request at a time.
3. Seek time = `|target − current| × seek time per cylinder`. Seeking to the current cylinder takes 0.
4. Head movement is **non-preemptive**: a seek always finishes.
5. Only requests that have arrived can be selected. A request arriving at exactly the current time counts as arrived.
6. If nothing is waiting, the disk is **idle** at its current cylinder until the next arrival.
7. Requests arriving during a seek or service period join the queue and are considered at the next decision.
8. The RR quantum limits **I/O service only**, never seek time. Resuming a preempted request at another cylinder needs a new seek, attributed to that request.
9. In RR, requests that arrive during a slice, or exactly when it ends, join the queue **before** the preempted request.
10. Requests on the same cylinder are separate requests. If the head is already there, no seek is needed.
11. Times are abstract units. The animation speed changes playback only, never the results.

## Metric formulas

| Metric                | Formula                                                         |
| --------------------- | --------------------------------------------------------------- |
| Total head movement   | Σ \|next head position − previous head position\|             |
| Average head movement | Total head movement ÷ number of completed requests             |
| Total seek time       | Total head movement × seek time per cylinder                   |
| Turnaround time       | Completion time − Arrival time                                 |
| Response time         | Time of first I/O service − Arrival time                       |
| Waiting time          | Turnaround − Burst time − Seek time attributed to the request |
| Total completion time | Time the last request completes                                 |
| Averages              | Sum over all requests ÷ number of requests                     |

Waiting time is time spent in the system **without** receiving seek or I/O service. Time the head spends seeking for *another* request counts as waiting.

---

## Test cases and expected results

The cases below were calculated by hand and checked against the program's output. Unless stated otherwise: range 0–199, seek time 1 per cylinder.

### T1: Same arrival time (head 50)

| Req | Arrival | Cylinder | Burst |
| --- | ------- | -------- | ----- |
| P1  | 0       | 60       | 5     |
| P2  | 0       | 40       | 3     |
| P3  | 0       | 50       | 4     |

**FCFS:** seek 50→60 (0–10), P1 (10–15), seek 60→40 (15–35), P2 (35–38), seek 40→50 (38–48), P3 (48–52).

|            | P1 | P2 | P3 | Average |
| ---------- | -- | -- | -- | ------- |
| Completion | 15 | 38 | 52 |         |
| Turnaround | 15 | 38 | 52 | 35      |
| Seek time  | 10 | 20 | 10 |         |
| Waiting    | 0  | 15 | 38 | 17.67   |
| Response   | 10 | 35 | 48 | 31      |

Total head movement = 10 + 20 + 10 = **40**.

**SJF:** order P2 (3), P3 (4), P1 (5). Completions P2 = 13, P3 = 27, P1 = 42. Waiting P2 = 0, P3 = 13, P1 = 27, average **13.33**. Head movement **30** (50→40→50→60).

**RR, quantum 2:** P1 is served 10–12, P2 32–34, P3 44–46, P1 56–58, P2 finishes 78–79, P3 finishes 89–91 and P1 finishes 101–102. Completions P1 = 102, P2 = 79, P3 = 91. Head movement **90**. Seek time attributed: P1 = 30, P2 = 40, P3 = 20. Waiting P1 = 67, P2 = 36, P3 = 67.

**RR, quantum 10** (larger than every burst): identical to FCFS.

### T2: Single request and idle period (head 0)

P1: arrival 10, cylinder 5, burst 2. Expected: idle 0–10, seek 10–15, service 15–17. Turnaround 7, waiting 0, response 5.

### T3: Arrival during seek, same cylinder (RR, quantum 4, head 0)

P1 (0, cyl 100, burst 4), P2 (50, cyl 100, burst 2). P2 arrives while the head is moving for P1. P1 seeks 0–100 and is served 100–104, then P2 is served 104–106 with **no seek**. P2: turnaround 56, seek 0, waiting 54. At t = 60 the status is *seeking*, the head is at 60 and the ready queue is [P2].

### T4: Arrival exactly when a quantum expires; target equals the initial head (RR, quantum 3, head 10)

P1 (0, cyl 10, burst 5), P2 (3, cyl 10, burst 2). Expected: P1 0–3, P2 3–5, P1 5–7. P2 joins the queue before the preempted P1. Head movement 0. Waiting P1 = 2, P2 = 0.

### T5: SJF tie on burst time (head 0)

P1 (0, 20, 4), P2 (0, 30, 4), P3 (0, 10, 4). Expected order **P1 → P2 → P3** (same burst and same arrival, so input order decides).

### T6: Arrival during service (SJF, head 0)

P1 (0, cyl 0, burst 10), P2 (2, cyl 5, burst 8), P3 (4, cyl 5, burst 1). P1 is not preempted. When it finishes, P3 (shorter) runs before P2. Order **P1 → P3 → P2**. Completions 10, 24, 16.

### Default dataset ("Mixed workload"), head 53, quantum 10

| Req | Arrival | Cylinder | Burst |
| --- | ------- | -------- | ----- |
| P1  | 0       | 98       | 45    |
| P2  | 2       | 104      | 8     |
| P3  | 5       | 60       | 20    |
| P4  | 10      | 65       | 4     |
| P5  | 30      | 124      | 30    |
| P6  | 40      | 120      | 6     |
| P7  | 70      | 37       | 12    |
| P8  | 75      | 40       | 3     |

| Algorithm   | Head movement | Avg waiting     | Avg turnaround   | Avg response    | Total completion |
| ----------- | ------------- | --------------- | ---------------- | --------------- | ---------------- |
| FCFS        | **249** | **152.5** | **199.63** | 183.63          | **377**    |
| SJF         | 353           | 178.25          | 238.38           | 222.38          | 481              |
| RR (q = 10) | 533           | 249.13          | 331.75           | **141.5** | 661              |

SJF order: P1 → P8 → P4 → P6 → P2 → P7 → P3 → P5. This dataset shows that SJF is not always best. Seeking takes about 66% of the time, and SJF's order sends the head further. RR has the best response time but the most head movement.

### "Idle gaps, shared cylinders" sample, head 100, quantum 4

FCFS: P1 is served 0–6 with no seek (it is on the initial cylinder). Then seek to 120 (6–26), P2 (26–36), P3 (36–39, same cylinder so no seek), **idle 39–45**, seek to 80 (45–85), P4 (85–90), P5 (90–92, no seek). Head movement 60, total completion 92.

### Invalid input checks

| Input                               | Expected message                                                          |
| ----------------------------------- | ------------------------------------------------------------------------- |
| Arrival −1                         | Arrival time must be a whole number of 0 or more.                         |
| Burst 0 or negative                 | Burst time must be a whole number greater than 0.                         |
| Cylinder 300 (range 0–199)         | Cylinder must be between 0 and 199.                                       |
| Initial head 250 or empty           | Initial head position must be between 0 and 199 / must be a whole number. |
| Quantum 0 (RR selected, or Compare) | The time quantum must be a whole number greater than 0.                   |
| Seek time −1                       | Seek time per cylinder must be a number of 0 or more.                     |
| Last cylinder ≤ first cylinder     | The last cylinder must be greater than the first cylinder.                |
| No requests                         | Add at least one disk I/O request before running the simulation.          |

### Properties checked automatically

`checkResultConsistency()` runs after every simulation, and its result is shown under the metrics. It verifies that:

- every request completes exactly once (none lost or duplicated);
- no request is sought or served before its arrival;
- each request receives exactly its burst of service, and total service equals the sum of bursts;
- waiting, turnaround and response are non-negative;
- the timeline has no gaps or overlaps and the head never jumps without a seek;
- per-request head movement adds up to the total.

During development these checks also passed on 2,000 random datasets for each algorithm, with seek rates 0, 0.1, 0.5 and 1 and quanta 1–8. The original input array was confirmed unchanged after each run.

---

## Known limitations

- Burst times are assumed to be known in advance, which SJF requires but real disks do not provide.
- Seek time is linear in distance. Real disks also have rotational latency, acceleration and settling time.
- Only one head and one queue are modelled. There are no priorities, caching or request merging.
- Transfer time is folded into the burst time.
- Up to 50 requests can be entered. Very long timelines need the Gantt zoom to be readable.
- The page requires a web server (ES modules) and a modern browser.

## Possible future improvements

- Add SSTF, SCAN, C-SCAN and LOOK for comparison with the adapted CPU algorithms.
- Add preemptive SJF (Shortest Remaining Time First).
- Add rotational latency to the seek model.
- Export results as CSV and import datasets from a file.
- Add a quantum sweep chart showing how RR changes as the quantum grows.
