import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../apps/api/src/app.js";
import { RepoNightStateStore } from "@reponight/persistence";
import { loadConfig, type EnvironmentHealthStatus } from "@reponight/shared";

describe("@reponight/api", () => {
  let tempDir: string;
  let baseUrl: string;
  let closeServer: () => Promise<void>;

  beforeAll(async () => {
    tempDir = mkdtempSync(path.join(tmpdir(), "reponight-api-"));
    const config = loadConfig(
      {
        NODE_ENV: "test",
        GITHUB_TOKEN: "ghp_do_not_leak_in_health_response",
        SONARQUBE_TOKEN: "squ_do_not_leak_in_health_response"
      },
      process.cwd()
    );
    const stateStore = new RepoNightStateStore(
      path.join(tempDir, "runs"),
      path.join(tempDir, "reports")
    );
    const app = createApp({ config, stateStore });

    await new Promise<void>((resolve) => {
      const server = app.listen(0, "127.0.0.1", () => {
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        closeServer = () =>
          new Promise<void>((res, rej) => {
            server.close((err) => (err ? rej(err) : res()));
          });
        resolve();
      });
    });
  });

  afterAll(async () => {
    await closeServer();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("GET /api/health returns Omega/Git status without leaking secrets", async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    expect(response.status).toBe(200);

    const text = await response.text();
    expect(text).not.toContain("ghp_do_not_leak_in_health_response");
    expect(text).not.toContain("squ_do_not_leak_in_health_response");

    const body = JSON.parse(text) as EnvironmentHealthStatus;
    expect(body.service).toBe("reponight-api");
    expect(body.omega.coreLoaded).toBe(true);
    expect(body.omega.sdkLoaded).toBe(true);
    expect(body.omega.memoryLoaded).toBe(true);
    expect(body.credentials.githubConfigured).toBe(true);
    expect(body.credentials.sonarQubeConfigured).toBe(true);
    expect(body.safetyPolicy.autoMergeDisabled).toBe(true);
  });

  it("GET /api/dashboard, /api/repositories, /api/night-shifts, and /api/reports return empty initial state", async () => {
    const [dashRes, repoRes, shiftRes, reportRes] = await Promise.all([
      fetch(`${baseUrl}/api/dashboard`),
      fetch(`${baseUrl}/api/repositories`),
      fetch(`${baseUrl}/api/night-shifts`),
      fetch(`${baseUrl}/api/reports`)
    ]);

    expect(dashRes.status).toBe(200);
    expect(repoRes.status).toBe(200);
    expect(shiftRes.status).toBe(200);
    expect(reportRes.status).toBe(200);

    const dash = (await dashRes.json()) as { repositories: unknown[]; latestRun: unknown };
    expect(dash.repositories).toEqual([]);
    expect(dash.latestRun).toBeNull();
  });

  it("rejects Night Shift start for unknown repository with 404 instead of fake success", async () => {
    const startRes = await fetch(`${baseUrl}/api/night-shifts/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ repositoryId: "does-not-exist" })
    });
    expect(startRes.status).toBe(404);
  });

  it("rejects Night Shift stop for unknown run with 404", async () => {
    const stopRes = await fetch(`${baseUrl}/api/night-shifts/does-not-exist/stop`, {
      method: "POST"
    });
    expect(stopRes.status).toBe(404);
  });

  it("returns 400 for Night Shift start with missing repositoryId", async () => {
    const startRes = await fetch(`${baseUrl}/api/night-shifts/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({})
    });
    expect(startRes.status).toBe(400);
  });
});
