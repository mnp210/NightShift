import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  RepoNightStateStore,
  createRepoNightMemoryStore,
  readJsonOrDefault,
  writeJsonAtomic
} from "@reponight/persistence";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "reponight-persistence-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("@reponight/persistence", () => {
  it("atomically writes and reads JSON state", () => {
    const dir = makeTempDir();
    const target = path.join(dir, "nested", "state.json");

    writeJsonAtomic(target, { ok: true, count: 3 });
    const loaded = readJsonOrDefault<{ ok: boolean; count: number }>(target, {
      ok: false,
      count: 0
    });

    expect(loaded).toEqual({ ok: true, count: 3 });
  });

  it("returns empty genuine dashboard snapshot when no runs exist", () => {
    const dir = makeTempDir();
    const store = new RepoNightStateStore(path.join(dir, "runs"), path.join(dir, "reports"));
    const snapshot = store.getDashboardSnapshot();

    expect(snapshot.repositories).toEqual([]);
    expect(snapshot.latestRun).toBeNull();
    expect(snapshot.recentRuns).toEqual([]);
    expect(snapshot.latestReport).toBeNull();
    expect(snapshot.totals.connectedRepositories).toBe(0);
  });

  it("persists non-secret entries in Omega SqliteMemoryStore", async () => {
    const dir = makeTempDir();
    const { store } = await createRepoNightMemoryStore(dir);

    try {
      const saved = await store.put({
        scope: "workspace",
        workspaceId: "reponight",
        kind: "episodic",
        content: "Verified Phase 1 persistence store initialization.",
        importance: 0.7,
        tags: ["phase-1", "init"]
      });

      const results = await store.search({
        text: "persistence store",
        scopes: ["workspace"],
        workspaceId: "reponight",
        limit: 5
      });

      expect(results.some((r) => r.record.id === saved.id)).toBe(true);
    } finally {
      store.close();
    }
  });
});
