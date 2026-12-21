import fs from "node:fs";
import path from "node:path";
import type { LogEvent } from "../types/index.js";

const SECRET_KEY_PATTERN = /(token|secret|password|apikey|api_key|authorization|credential)/i;

export function redactSecrets(value: unknown, knownSecrets: readonly string[] = []): unknown {
  if (typeof value === "string") {
    let sanitized = value;
    for (const secret of knownSecrets) {
      if (secret && secret.length >= 4) {
        sanitized = sanitized.split(secret).join("[REDACTED]");
      }
    }
    sanitized = sanitized.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]");
    return sanitized;
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item, knownSecrets));
  }

  if (value && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      if (SECRET_KEY_PATTERN.test(key)) {
        output[key] = "[REDACTED]";
      } else {
        output[key] = redactSecrets(entry, knownSecrets);
      }
    }
    return output;
  }

  return value;
}

export function formatIsoTimestampWithOffset(date: Date = new Date()): string {
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absOffset = Math.abs(offsetMinutes);
  const hours = String(Math.floor(absOffset / 60)).padStart(2, "0");
  const mins = String(absOffset % 60).padStart(2, "0");

  const pad = (n: number) => String(n).padStart(2, "0");
  const year = date.getFullYear();
  const month = pad(date.getMonth() + 1);
  const day = pad(date.getDate());
  const hour = pad(date.getHours());
  const minute = pad(date.getMinutes());
  const second = pad(date.getSeconds());

  return `${year}-${month}-${day}T${hour}:${minute}:${second}${sign}${hours}:${mins}`;
}

export class JsonlLogger {
  readonly filePath: string;
  readonly runId: string;
  private readonly secrets: readonly string[];

  constructor(runsDir: string, runId: string, secrets: readonly string[] = []) {
    this.runId = runId;
    this.filePath = path.join(runsDir, `${runId}.jsonl`);
    this.secrets = secrets;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
  }

  log(
    agent: LogEvent["agent"],
    event: string,
    fields: Record<string, unknown> = {},
  ): LogEvent {
    const redactedFields = redactSecrets(fields, this.secrets) as Record<string, unknown>;
    const record: LogEvent = {
      time: formatIsoTimestampWithOffset(),
      runId: this.runId,
      agent,
      event,
      ...redactedFields,
    };
    fs.appendFileSync(this.filePath, `${JSON.stringify(record)}\n`, "utf8");
    return record;
  }

  readAll(): LogEvent[] {
    if (!fs.existsSync(this.filePath)) {
      return [];
    }
    const raw = fs.readFileSync(this.filePath, "utf8");
    return raw
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line) as LogEvent);
  }
}
