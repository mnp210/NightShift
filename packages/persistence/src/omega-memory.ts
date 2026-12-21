import path from "node:path";
import { mkdirSync } from "node:fs";
import { SqliteMemoryStore } from "@future-agi/omega-core";

export interface RepoNightMemoryHandle {
  store: SqliteMemoryStore;
  filePath: string;
}

/**
 * Opens an Omega SqliteMemoryStore under the RepoNight data directory.
 * SQLite-backed persistence avoids POSIX symlink locks and provides ACID durability
 * on both Windows and Linux with writeGate secret protection enabled by default.
 */
export async function createRepoNightMemoryStore(
  dataDir: string,
  filename = "omega-memory.sqlite"
): Promise<RepoNightMemoryHandle> {
  mkdirSync(dataDir, { recursive: true });
  const filePath = path.join(dataDir, filename);
  const store = await SqliteMemoryStore.open(filePath);
  return { store, filePath };
}
