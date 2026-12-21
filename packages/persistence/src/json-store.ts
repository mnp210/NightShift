import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Atomically writes JSON to disk using write-temp-then-rename so a mid-write crash
 * leaves the previous persisted file intact.
 */
export function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  mkdirSync(dir, { recursive: true });
  const tempPath = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  renameSync(tempPath, filePath);
}

/**
 * Reads a JSON file from disk, returning the provided fallback if the file does not exist yet.
 */
export function readJsonOrDefault<T>(filePath: string, fallback: T): T {
  if (!existsSync(filePath)) {
    return fallback;
  }
  const raw = readFileSync(filePath, "utf8");
  return JSON.parse(raw) as T;
}
