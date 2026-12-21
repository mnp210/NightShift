import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { redactSecrets } from "@reponight/shared";

export interface RunLogRecord {
  time: string;
  runId: string;
  agent: string;
  event: string;
  [key: string]: unknown;
}

/**
 * Append-only structured JSONL logger. Each run writes to `<logsDir>/<runId>.jsonl`.
 * Every record carries a real ISO timestamp and secret values are redacted.
 */
export class RunLogger {
  readonly filePath: string;
  readonly runId: string;
  private readonly secrets: readonly string[];

  constructor(logsDir: string, runId: string, secrets: readonly string[] = []) {
    this.runId = runId;
    this.filePath = path.join(logsDir, `${runId}.jsonl`);
    this.secrets = secrets;
    mkdirSync(path.dirname(this.filePath), { recursive: true });
  }

  log(agent: string, event: string, fields: Record<string, unknown> = {}): RunLogRecord {
    const redacted = redactSecrets(fields, this.secrets) as Record<string, unknown>;
    const record: RunLogRecord = {
      time: new Date().toISOString(),
      runId: this.runId,
      agent,
      event,
      ...redacted
    };
    appendFileSync(this.filePath, `${JSON.stringify(record)}\n`, "utf8");
    return record;
  }

  readAll(): RunLogRecord[] {
    if (!existsSync(this.filePath)) {
      return [];
    }
    const raw = readFileSync(this.filePath, "utf8");
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line) as RunLogRecord);
  }
}
