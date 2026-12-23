#!/usr/bin/env node
/**
 * Read-only verifier for a genuine RepoNight unattended run evidence directory.
 *
 * Default requirement: one uninterrupted daemon session of at least 6 hours
 * (21,600 seconds), with real workflow activity, checkpoints, daemon state,
 * and final reports. It never creates or modifies files.
 *
 * Usage:
 *   node verify-six-hour-run.mjs [--dir <path>] [--daemon-id <id>]
 *        [--min-hours 6] [--max-gap-seconds 2700]
 *        [--wait-tolerance-seconds 300] [--json]
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(
    "Usage: node verify-six-hour-run.mjs [--dir <path>] [--daemon-id <id>] " +
      "[--min-hours 6] [--max-gap-seconds 2700] [--wait-tolerance-seconds 300] [--json]"
  );
  process.exit(0);
}

const evidenceDir = path.resolve(typeof args.dir === "string" ? args.dir : SCRIPT_DIR);
const minHours = positiveNumber(args["min-hours"], 6, "--min-hours");
const minSeconds = minHours * 3600;
const maxGapSeconds = positiveNumber(args["max-gap-seconds"], 2700, "--max-gap-seconds");
const waitToleranceSeconds = positiveNumber(args["wait-tolerance-seconds"], 300, "--wait-tolerance-seconds");
const jsonOutput = Boolean(args.json);
const requestedDaemonId = typeof args["daemon-id"] === "string" ? args["daemon-id"] : null;
const EXPECTED_NODES = [
  "input",
  "start",
  "scout",
  "analyze",
  "coding",
  "testing",
  "quality",
  "publish",
  "report",
  "output"
];
const checks = [];

function parseArgs(argv) {
  const result = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    if (key === "json" || key === "help") {
      result[key] = true;
      continue;
    }
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      result[key] = next;
      i++;
    } else {
      result[key] = true;
    }
  }
  return result;
}

function positiveNumber(raw, fallback, name) {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) {
    console.error(`${name} must be a positive number.`);
    process.exit(2);
  }
  return value;
}

function addCheck(name, ok, detail) {
  checks.push({ name, ok: Boolean(ok), detail: detail ?? "" });
  if (!jsonOutput) {
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function sec(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(3);
}

function parseJsonlFile(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    return { events: [], errors: [`cannot read file: ${error instanceof Error ? error.message : String(error)}`] };
  }
  const rawLines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  const events = [];
  const errors = [];
  rawLines.forEach((line, index) => {
    const lineNo = index + 1;
    let obj;
    try {
      obj = JSON.parse(line);
    } catch {
      errors.push(`line ${lineNo}: invalid JSON`);
      return;
    }
    if (obj === null || typeof obj !== "object" || Array.isArray(obj)) {
      errors.push(`line ${lineNo}: not a JSON object`);
      return;
    }
    if (typeof obj.time !== "string" || Number.isNaN(Date.parse(obj.time))) {
      errors.push(`line ${lineNo}: missing/invalid ISO 'time'`);
      return;
    }
    if (typeof obj.event !== "string" || obj.event.length === 0) {
      errors.push(`line ${lineNo}: missing 'event'`);
      return;
    }
    events.push({ ...obj, _line: lineNo, _ts: Date.parse(obj.time) });
  });
  return { events, errors };
}

function checkMonotonic(events, label) {
  const bad = [];
  for (let i = 1; i < events.length; i++) {
    if (events[i]._ts < events[i - 1]._ts) {
      bad.push(`line ${events[i]._line} precedes line ${events[i - 1]._line}`);
    }
  }
  addCheck(`${label}: timestamps are ordered`, bad.length === 0, bad.length ? bad.slice(0, 3).join("; ") : `${events.length} events`);
}

function finishFail(reason, extra = {}) {
  const payload = {
    result: "FAIL",
    status: "PENDING — NOT YET QUALIFIED",
    directory: evidenceDir,
    requiredSeconds: minSeconds,
    ...extra,
    checks
  };
  if (jsonOutput) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log("");
    console.log(`RESULT: FAIL — PENDING — NOT YET QUALIFIED${reason ? ` (${reason})` : ""}`);
    console.log(`Directory: ${evidenceDir}`);
  }
  process.exit(1);
}

function loadFailure(name, detail) {
  addCheck(name, false, detail);
  finishFail(detail);
}

function listFiles(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function findDaemonLog() {
  if (requestedDaemonId) {
    return {
      daemonId: requestedDaemonId,
      file: path.join(evidenceDir, `${requestedDaemonId}.jsonl`)
    };
  }
  const candidates = listFiles(evidenceDir).filter((name) => name.endsWith(".jsonl") && !name.startsWith("wf-"));
  if (candidates.length === 1) {
    return {
      daemonId: candidates[0].replace(/\.jsonl$/, ""),
      file: path.join(evidenceDir, candidates[0])
    };
  }
  if (candidates.length === 0) {
    loadFailure("daemon log exists", `no daemon JSONL found in ${evidenceDir}`);
  }
  loadFailure(
    "daemon log is unambiguous",
    `multiple daemon JSONL files found (${candidates.join(", ")}); pass --daemon-id`
  );
}

function parseTimeField(event, field) {
  if (typeof event[field] !== "string") return null;
  const value = Date.parse(event[field]);
  return Number.isNaN(value) ? null : value;
}

// ---- Daemon log ----
if (!existsSync(evidenceDir)) {
  addCheck("evidence directory exists", false, evidenceDir);
  finishFail("evidence directory does not exist");
}
addCheck("evidence directory exists", true, evidenceDir);

const { daemonId, file: daemonLogPath } = findDaemonLog();
if (!existsSync(daemonLogPath)) {
  addCheck("daemon log exists", false, path.basename(daemonLogPath));
  finishFail("no daemon log yet");
}
addCheck("daemon log exists", true, path.basename(daemonLogPath));

const daemonParsed = parseJsonlFile(daemonLogPath);
addCheck(
  "daemon log: valid JSONL with ISO timestamps",
  daemonParsed.errors.length === 0 && daemonParsed.events.length > 0,
  daemonParsed.errors.length
    ? daemonParsed.errors.slice(0, 3).join("; ")
    : `${daemonParsed.events.length} events`
);
if (daemonParsed.events.length === 0) {
  finishFail("daemon log has no valid events");
}
const daemonEvents = daemonParsed.events;
checkMonotonic(daemonEvents, "daemon log");

const startedEvents = daemonEvents.filter((event) => event.event === "daemon_started");
const finishedEvents = daemonEvents.filter((event) => event.event === "daemon_finished");
const firstEvent = daemonEvents[0];
const lastEvent = daemonEvents[daemonEvents.length - 1];

addCheck(
  "daemon log: starts with daemon_started and ends with daemon_finished",
  firstEvent.event === "daemon_started" && lastEvent.event === "daemon_finished",
  `first=${firstEvent.event}, last=${lastEvent.event}`
);
addCheck(
  "daemon log: single uninterrupted session (no restarts)",
  startedEvents.length === 1 && finishedEvents.length === 1,
  `daemon_started=${startedEvents.length}, daemon_finished=${finishedEvents.length}`
);
if (firstEvent.event !== "daemon_started" || lastEvent.event !== "daemon_finished") {
  finishFail("daemon session is incomplete or malformed");
}

const startMs = firstEvent._ts;
const endMs = lastEvent._ts;
const elapsedSeconds = (endMs - startMs) / 1000;
const elapsedHours = elapsedSeconds / 3600;

if (startedEvents[0].startedAt !== undefined) {
  const fieldMs = parseTimeField(startedEvents[0], "startedAt");
  const diff = fieldMs === null ? Infinity : Math.abs(fieldMs - startMs) / 1000;
  addCheck("daemon log: startedAt matches first event time", diff <= 5, `delta=${Number.isFinite(diff) ? sec(diff) : "invalid"} s`);
}
if (lastEvent.finishedAt !== undefined) {
  const fieldMs = parseTimeField(lastEvent, "finishedAt");
  const diff = fieldMs === null ? Infinity : Math.abs(fieldMs - endMs) / 1000;
  addCheck("daemon log: finishedAt matches last event time", diff <= 5, `delta=${Number.isFinite(diff) ? sec(diff) : "invalid"} s`);
}
addCheck("daemon log: elapsed time is non-negative", elapsedSeconds >= 0, `elapsed=${sec(elapsedSeconds)} s`);
addCheck(
  `duration: elapsed time >= ${minHours} h (${minSeconds} s)`,
  elapsedSeconds >= minSeconds,
  `elapsed=${sec(elapsedSeconds)} s (${elapsedHours.toFixed(4)} h)`
);

const configuredMinutes = Number(startedEvents[0].durationMinutes);
const configuredHours = Number(startedEvents[0].hours);
const configuredOk =
  (Number.isFinite(configuredMinutes) && configuredMinutes >= minHours * 60) ||
  (Number.isFinite(configuredHours) && configuredHours >= minHours);
addCheck(
  `daemon configuration: configured duration >= ${minHours} h`,
  configuredOk,
  `hours=${startedEvents[0].hours ?? "n/a"}, durationMinutes=${startedEvents[0].durationMinutes ?? "n/a"}`
);

// ---- Continuity of daemon events ----
const daemonGaps = [];
for (let i = 1; i < daemonEvents.length; i++) {
  const prev = daemonEvents[i - 1];
  const cur = daemonEvents[i];
  const gapSeconds = (cur._ts - prev._ts) / 1000;
  let allowedSeconds = maxGapSeconds;
  let kind = "event";
  if (prev.event === "cycle_waiting") {
    const configuredWait = Number.isFinite(Number(prev.waitMs)) ? Number(prev.waitMs) / 1000 : Number(startedEvents[0].intervalSeconds) || maxGapSeconds;
    allowedSeconds = configuredWait + waitToleranceSeconds;
    kind = "wait";
  }
  daemonGaps.push({ from: prev.event, to: cur.event, gapSeconds, allowedSeconds, kind, line: cur._line });
}
const daemonGapViolations = daemonGaps.filter((gap) => gap.gapSeconds > gap.allowedSeconds);
const largestGap = daemonGaps.reduce((max, gap) => (gap.gapSeconds > max.gapSeconds ? gap : max), {
  gapSeconds: 0,
  from: firstEvent.event,
  to: firstEvent.event,
  allowedSeconds: maxGapSeconds
});
addCheck(
  "continuity: daemon event gaps within allowed bounds",
  daemonGapViolations.length === 0,
  daemonGapViolations.length
    ? `${daemonGapViolations.length} gap(s) exceed limit; first: ${daemonGapViolations[0].from} -> ${daemonGapViolations[0].to} (${sec(daemonGapViolations[0].gapSeconds)} s > ${sec(daemonGapViolations[0].allowedSeconds)} s)`
    : `largest gap=${sec(largestGap.gapSeconds)} s (${largestGap.from} -> ${largestGap.to})`
);

// ---- Cycle pairing ----
const cycleStartEvents = daemonEvents.filter((event) => event.event === "cycle_started");
const cycleFinishEvents = daemonEvents.filter((event) => event.event === "cycle_finished");
addCheck("workflow: at least one cycle was started", cycleStartEvents.length >= 1, `cycle_started=${cycleStartEvents.length}`);
if (cycleStartEvents.length === 0) {
  finishFail("no workflow cycle recorded");
}

const cycleStartByNumber = new Map();
for (const event of cycleStartEvents) {
  if (typeof event.cycle !== "number") continue;
  if (!cycleStartByNumber.has(event.cycle)) cycleStartByNumber.set(event.cycle, event);
}
const cycleFinishByNumber = new Map();
for (const event of cycleFinishEvents) {
  if (typeof event.cycle !== "number") continue;
  cycleFinishByNumber.set(event.cycle, event);
}
const pairProblems = [];
for (const [cycleNum, startEv] of cycleStartByNumber) {
  const finishEv = cycleFinishByNumber.get(cycleNum);
  if (!finishEv) {
    pairProblems.push(`cycle ${cycleNum} has no cycle_finished`);
    continue;
  }
  if (finishEv._ts < startEv._ts) pairProblems.push(`cycle ${cycleNum} finished before it started`);
}
addCheck(
  "workflow: every started cycle has a matching cycle_finished",
  pairProblems.length === 0,
  pairProblems.length ? pairProblems.slice(0, 3).join("; ") : `${cycleFinishEvents.length} finished cycle(s)`
);

const runIdByCycle = new Map();
for (const event of daemonEvents) {
  if (typeof event.cycle !== "number" || typeof event.runId !== "string") continue;
  if (event.runId === daemonId) continue;
  if (!event.runId.startsWith("wf-")) continue;
  if (!runIdByCycle.has(event.cycle)) runIdByCycle.set(event.cycle, event.runId);
}
const wfLogProblems = [];
const wfGapViolations = [];
const wfMonotonicProblems = [];
const completedRunIds = [];
const activeRunIds = [];
let totalWorkflowEvents = 0;
let totalAgentActivityEvents = 0;

for (const [cycleNum, startEv] of cycleStartByNumber) {
  const finishEv = cycleFinishByNumber.get(cycleNum);
  const runId = runIdByCycle.get(cycleNum) ?? finishEv?.runId;
  if (!runId) {
    if (finishEv?.status && !["failed", "error"].includes(String(finishEv.status))) {
      wfLogProblems.push(`cycle ${cycleNum} finished with status '${finishEv.status}' but has no workflow runId`);
    }
    continue;
  }
  const wfPath = path.join(evidenceDir, `${runId}.jsonl`);
  if (!existsSync(wfPath)) {
    wfLogProblems.push(`missing workflow log ${path.basename(wfPath)} for cycle ${cycleNum}`);
    continue;
  }
  const parsed = parseJsonlFile(wfPath);
  if (parsed.errors.length > 0 || parsed.events.length === 0) {
    wfLogProblems.push(`${path.basename(wfPath)}: ${parsed.errors.slice(0, 2).join("; ") || "no events"}`);
    continue;
  }
  totalWorkflowEvents += parsed.events.length;
  for (let i = 1; i < parsed.events.length; i++) {
    if (parsed.events[i]._ts < parsed.events[i - 1]._ts) {
      wfMonotonicProblems.push(`${runId}.jsonl line ${parsed.events[i]._line} precedes previous event`);
    }
    const gapSeconds = (parsed.events[i]._ts - parsed.events[i - 1]._ts) / 1000;
    if (gapSeconds > maxGapSeconds) {
      wfGapViolations.push(
        `${runId}.jsonl: ${parsed.events[i - 1].event} -> ${parsed.events[i].event} gap ${sec(gapSeconds)} s > ${maxGapSeconds} s`
      );
    }
  }
  const wfStart = parsed.events[0]._ts;
  const wfEnd = parsed.events[parsed.events.length - 1]._ts;
  const windowStart = startEv._ts - 10_000;
  const windowEnd = finishEv ? finishEv._ts + 10_000 : endMs + 10_000;
  if (wfStart < windowStart || wfEnd > windowEnd) {
    wfLogProblems.push(`${runId}.jsonl lies outside its daemon cycle window`);
  }
  const activityEvents = parsed.events.filter(
    (event) =>
      (typeof event.agent === "string" && event.agent !== "orchestrator") ||
      ["issues_fetched", "issues_classified", "tirion_started", "tirion_finished", "tests_executed", "morning_report_written", "run_completed"].includes(event.event)
  );
  totalAgentActivityEvents += activityEvents.length;
  if (activityEvents.length === 0) {
    wfLogProblems.push(`${runId}.jsonl has no agent activity`);
  }
  if (parsed.events.some((event) => event.event === "run_completed")) {
    completedRunIds.push(runId);
  }
  if (activityEvents.length > 0) activeRunIds.push(runId);
}

addCheck(
  "workflow: per-cycle JSONL logs exist with real agent activity",
  wfLogProblems.length === 0 && activeRunIds.length >= 1,
  wfLogProblems.length
    ? wfLogProblems.slice(0, 3).join("; ")
    : `${activeRunIds.length} active workflow log(s), ${totalWorkflowEvents} workflow event(s), ${totalAgentActivityEvents} agent activity event(s)`
);
addCheck(
  "workflow: timestamps are ordered",
  wfMonotonicProblems.length === 0,
  wfMonotonicProblems.length ? wfMonotonicProblems.slice(0, 3).join("; ") : "all workflow logs ordered"
);
addCheck(
  "continuity: workflow event gaps within allowed bounds",
  wfGapViolations.length === 0,
  wfGapViolations.length ? wfGapViolations.slice(0, 3).join("; ") : `all gaps <= ${maxGapSeconds} s`
);
addCheck(
  "workflow: at least one cycle completed run_completed",
  completedRunIds.length >= 1,
  `completed=${completedRunIds.length}`
);

// ---- Checkpoints ----
const checkpointDir = path.join(evidenceDir, "checkpoints");
const checkpointProblems = [];
let finishedCheckpoints = 0;
for (const runId of completedRunIds) {
  const checkpointPath = path.join(checkpointDir, `${runId}.checkpoint.json`);
  if (!existsSync(checkpointPath)) {
    checkpointProblems.push(`missing checkpoint for ${runId}`);
    continue;
  }
  let checkpoint;
  try {
    checkpoint = JSON.parse(readFileSync(checkpointPath, "utf8"));
  } catch {
    checkpointProblems.push(`invalid JSON in ${runId}.checkpoint.json`);
    continue;
  }
  if (checkpoint.workflowRunId !== runId) {
    checkpointProblems.push(`${runId}.checkpoint.json workflowRunId mismatch`);
  }
  if (checkpoint.phase !== "finished") {
    checkpointProblems.push(`${runId}.checkpoint.json phase='${checkpoint.phase}'`);
  }
  const nodes = Array.isArray(checkpoint.completedNodeIds) ? checkpoint.completedNodeIds : [];
  const missingNodes = EXPECTED_NODES.filter((node) => !nodes.includes(node));
  if (missingNodes.length > 0) {
    checkpointProblems.push(`${runId}.checkpoint.json missing nodes: ${missingNodes.join(",")}`);
  }
  const savedAtMs = typeof checkpoint.savedAt === "string" ? Date.parse(checkpoint.savedAt) : NaN;
  if (Number.isNaN(savedAtMs)) {
    checkpointProblems.push(`${runId}.checkpoint.json invalid savedAt`);
  } else if (savedAtMs < startMs - 10_000 || savedAtMs > endMs + 10_000) {
    checkpointProblems.push(`${runId}.checkpoint.json savedAt outside daemon window`);
  } else {
    finishedCheckpoints++;
  }
}
addCheck(
  "checkpoints: every completed cycle has a finished checkpoint",
  completedRunIds.length >= 1 && checkpointProblems.length === 0,
  checkpointProblems.length
    ? checkpointProblems.slice(0, 3).join("; ")
    : `${finishedCheckpoints}/${completedRunIds.length} finished checkpoint(s)`
);

// ---- Daemon state ----
const daemonStatePath = path.join(evidenceDir, `${daemonId}.daemon-state.json`);
if (!existsSync(daemonStatePath)) {
  addCheck("daemon state: state file exists", false, path.basename(daemonStatePath));
} else {
  let daemonState = null;
  try {
    daemonState = JSON.parse(readFileSync(daemonStatePath, "utf8"));
  } catch {
    addCheck("daemon state: valid JSON", false, path.basename(daemonStatePath));
  }
  if (daemonState) {
    const stateStarted = typeof daemonState.startedAt === "string" ? Date.parse(daemonState.startedAt) : NaN;
    const startedDelta = Number.isNaN(stateStarted) ? Infinity : Math.abs(stateStarted - startMs) / 1000;
    const stateUpdated = typeof daemonState.updatedAt === "string" ? Date.parse(daemonState.updatedAt) : NaN;
    const updatedDelta = Number.isNaN(stateUpdated) ? Infinity : Math.abs(endMs - stateUpdated) / 1000;
    const finishCycles = Number(lastEvent.cyclesCompleted);
    const stateCycles = Number(daemonState.cyclesCompleted);
    const finishDelta = Number.isFinite(finishCycles) && Number.isFinite(stateCycles) && finishCycles === stateCycles;
    const stateOk =
      daemonState.daemonId === daemonId &&
      daemonState.repositoryFullName === startedEvents[0].repository &&
      startedDelta <= 5 &&
      updatedDelta <= 60 &&
      stateCycles >= 1 &&
      finishDelta;
    addCheck(
      "daemon state: matches daemon lifecycle and cycle count",
      stateOk,
      `daemonId=${daemonState.daemonId ?? "n/a"}, startedDelta=${Number.isFinite(startedDelta) ? sec(startedDelta) + " s" : "invalid"}, updatedDelta=${Number.isFinite(updatedDelta) ? sec(updatedDelta) + " s" : "invalid"}, cyclesCompleted=${daemonState.cyclesCompleted ?? "n/a"}`
    );
  }
}

// ---- Reports ----
const reportsDir = path.join(evidenceDir, "reports");
const reportFiles = listFiles(reportsDir);
const reportProblems = [];
let validReportIds = 0;
for (const [cycleNum, finishEv] of cycleFinishByNumber) {
  if (!finishEv || typeof finishEv !== "object") continue;
  const runId = runIdByCycle.get(cycleNum) ?? finishEv.runId;
  if (!runId || !completedRunIds.includes(runId)) continue;
  const reportId = typeof finishEv.reportId === "string" && finishEv.reportId.length > 0 ? finishEv.reportId : null;
  if (!reportId) {
    reportProblems.push(`cycle ${cycleNum} completed without reportId`);
    continue;
  }
  if (!reportFiles.includes(`${reportId}.md`)) reportProblems.push(`missing reports/${reportId}.md`);
  if (!reportFiles.includes(`${reportId}.json`)) reportProblems.push(`missing reports/${reportId}.json`);
  if (reportFiles.includes(`${reportId}.md`) && reportFiles.includes(`${reportId}.json`)) validReportIds++;
}
addCheck(
  "reports: completed cycles have Markdown and JSON reports",
  completedRunIds.length >= 1 && reportProblems.length === 0 && validReportIds >= 1,
  reportProblems.length ? reportProblems.slice(0, 3).join("; ") : `${validReportIds} report pair(s)`
);

// ---- Summary ----
const failedChecks = checks.filter((check) => !check.ok);
const qualified = failedChecks.length === 0;
const payload = {
  result: qualified ? "PASS" : "FAIL",
  status: qualified ? "QUALIFIED" : "PENDING — NOT YET QUALIFIED",
  directory: evidenceDir,
  daemonId,
  startTime: new Date(startMs).toISOString(),
  endTime: new Date(endMs).toISOString(),
  elapsedSeconds,
  elapsedHours,
  requiredSeconds: minSeconds,
  cyclesStarted: cycleStartEvents.length,
  cyclesCompleted: daemonStateCycleCountSafe(lastEvent),
  workflowLogs: activeRunIds.length,
  workflowEvents: totalWorkflowEvents,
  agentActivityEvents: totalAgentActivityEvents,
  checks
};
if (jsonOutput) {
  console.log(JSON.stringify(payload, null, 2));
} else {
  console.log("");
  console.log(`Run ID:       ${daemonId}`);
  console.log(`Window (UTC): ${new Date(startMs).toISOString()} -> ${new Date(endMs).toISOString()}`);
  console.log(`Elapsed:      ${sec(elapsedSeconds)} s (${elapsedHours.toFixed(4)} h); required ${minSeconds} s`);
  console.log(`Checks:       ${checks.length - failedChecks.length}/${checks.length} passed`);
  console.log(
    qualified
      ? `RESULT: PASS — QUALIFIED (all evidence checks passed; required ${minHours} h / ${minSeconds} s)`
      : `RESULT: FAIL — PENDING — NOT YET QUALIFIED (${failedChecks.map((check) => check.name).join("; ")})`
  );
}
process.exit(qualified ? 0 : 1);

function daemonStateCycleCountSafe(event) {
  const value = Number(event.cyclesCompleted);
  return Number.isFinite(value) ? value : null;
}
