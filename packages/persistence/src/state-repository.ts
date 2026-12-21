import path from "node:path";
import { existsSync, readdirSync } from "node:fs";
import type {
  DashboardSnapshot,
  MorningReport,
  NightShiftRun,
  RepositoryConnection
} from "@reponight/shared";
import { readJsonOrDefault, writeJsonAtomic } from "./json-store.js";

export class RepoNightStateStore {
  private readonly repositoriesFile: string;
  private readonly runsFile: string;
  private readonly reportsDir: string;

  constructor(
    private readonly dataDir: string,
    reportsDir: string
  ) {
    this.repositoriesFile = path.join(this.dataDir, "repositories.json");
    this.runsFile = path.join(this.dataDir, "night-shift-runs.json");
    this.reportsDir = reportsDir;
  }

  listRepositories(): RepositoryConnection[] {
    return readJsonOrDefault<RepositoryConnection[]>(this.repositoriesFile, []);
  }

  saveRepositories(repositories: RepositoryConnection[]): void {
    writeJsonAtomic(this.repositoriesFile, repositories);
  }

  getRepositoryById(id: string): RepositoryConnection | null {
    return this.listRepositories().find((repo) => repo.id === id) ?? null;
  }

  getRepositoryByFullName(fullName: string): RepositoryConnection | null {
    const normalized = fullName.trim().toLowerCase();
    return (
      this.listRepositories().find((repo) => repo.fullName.toLowerCase() === normalized) ?? null
    );
  }

  upsertRepository(repository: RepositoryConnection): RepositoryConnection {
    const current = this.listRepositories();
    const index = current.findIndex(
      (item) =>
        item.id === repository.id ||
        item.fullName.toLowerCase() === repository.fullName.toLowerCase()
    );
    const next = [...current];
    if (index >= 0) {
      next[index] = repository;
    } else {
      next.unshift(repository);
    }
    this.saveRepositories(next);
    return repository;
  }

  removeRepository(id: string): boolean {
    const current = this.listRepositories();
    const next = current.filter((item) => item.id !== id);
    if (next.length === current.length) {
      return false;
    }
    this.saveRepositories(next);
    return true;
  }

  listNightShiftRuns(): NightShiftRun[] {
    return readJsonOrDefault<NightShiftRun[]>(this.runsFile, []);
  }

  saveNightShiftRuns(runs: NightShiftRun[]): void {
    writeJsonAtomic(this.runsFile, runs);
  }

  listMorningReports(): MorningReport[] {
    if (!existsSync(this.reportsDir)) {
      return [];
    }
    const entries = readdirSync(this.reportsDir)
      .filter((name) => name.endsWith(".json"))
      .sort()
      .reverse();

    return entries.map((name) =>
      readJsonOrDefault<MorningReport>(path.join(this.reportsDir, name), null as unknown as MorningReport)
    ).filter((report): report is MorningReport => report !== null);
  }

  saveMorningReport(report: MorningReport): string {
    const filePath = path.join(this.reportsDir, `${report.id}.json`);
    writeJsonAtomic(filePath, report);
    return filePath;
  }

  getDashboardSnapshot(): DashboardSnapshot {
    const repositories = this.listRepositories();
    const runs = this.listNightShiftRuns();
    const reports = this.listMorningReports();
    const latestRun = runs[0] ?? null;
    const latestReport = reports[0] ?? null;

    const totals = runs.reduce(
      (acc, run) => ({
        connectedRepositories: repositories.length,
        issuesDiscovered: acc.issuesDiscovered + run.issuesDiscovered,
        fixesProposed: acc.fixesProposed + run.fixesProposed,
        testsPassed: acc.testsPassed + run.testsPassed,
        testsFailed: acc.testsFailed + run.testsFailed,
        pendingPullRequests: acc.pendingPullRequests + run.pendingPullRequests
      }),
      {
        connectedRepositories: repositories.length,
        issuesDiscovered: 0,
        fixesProposed: 0,
        testsPassed: 0,
        testsFailed: 0,
        pendingPullRequests: 0
      }
    );

    return {
      repositories,
      latestRun,
      recentRuns: runs.slice(0, 10),
      latestReport,
      totals
    };
  }
}
