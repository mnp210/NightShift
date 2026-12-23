import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../apps/api/src/app.js";
import { listOllamaModels, testOpenAiCompatibleProvider } from "@reponight/integrations";
import { RepoNightStateStore, RuntimeSettingsStore } from "@reponight/persistence";
import { DurableWorkflowEngine } from "@reponight/orchestration";
import {
  DEMO_DURATION_DEFAULT_MINUTES,
  DEMO_DURATION_MAX_MINUTES,
  DEMO_DURATION_MIN_MINUTES,
  buildRuntimeTirionProviderEnv,
  loadConfig,
  materializeRuntimeTirionEnv
} from "@reponight/shared";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Demo features: configurable run duration + AI provider settings", () => {
  it("persists non-secret settings (default 8m, clamped 5-10m) and keeps cloud API keys strictly in memory", () => {
    const dir = makeTempDir("rn-settings-");
    const store1 = new RuntimeSettingsStore(dir);
    expect(store1.toResponse().runDurationMinutes).toBe(DEMO_DURATION_DEFAULT_MINUTES);
    expect(DEMO_DURATION_MIN_MINUTES).toBe(5);
    expect(DEMO_DURATION_MAX_MINUTES).toBe(10);

    store1.updateSettings({
      runDurationMinutes: 10,
      aiProviderMode: "cloud",
      cloudProviderPreset: "openrouter",
      cloudProviderName: "OpenRouter",
      cloudBaseUrl: "https://openrouter.ai/api/v1",
      cloudModelId: "openai/gpt-4o-mini"
    });
    store1.setSessionCloudApiKey("sk-session-only-secret-value");

    // Raw file on disk MUST NOT contain the API key
    const rawFile = readFileSync(path.join(dir, "runtime-settings.json"), "utf8");
    expect(rawFile).not.toContain("sk-session-only-secret-value");
    expect(rawFile).not.toContain("cloudApiKey");

    // API response MUST NOT leak the API key
    const resp = store1.toResponse();
    expect(JSON.stringify(resp)).not.toContain("sk-session-only-secret-value");
    expect(resp.cloudApiKeyConfigured).toBe(true);
    expect(resp.cloudApiKeySource).toBe("session_memory");

    // Reloading from disk preserves non-secret settings, NOT the session key
    const store2 = new RuntimeSettingsStore(dir);
    expect(store2.getSettings().runDurationMinutes).toBe(10);
    expect(store2.getSettings().cloudModelId).toBe("openai/gpt-4o-mini");
    expect(store2.getSessionCloudApiKey()).toBe("");
    expect(store2.toResponse().cloudApiKeySource).not.toBe("session_memory");
  });

  it("validates 5/8/10 minute durations on /api/settings and rejects out-of-range (4m, 360m)", async () => {
    const dir = makeTempDir("rn-api-dur-");
    const config = loadConfig({ NODE_ENV: "test", REPONIGHT_REPO_ALLOWLIST: "acme/demo" }, process.cwd());
    const stateStore = new RepoNightStateStore(path.join(dir, "runs"), path.join(dir, "reports"));
    const runtimeSettingsStore = new RuntimeSettingsStore(path.join(dir, "runs"));
    const app = createApp({ config, stateStore, runtimeSettingsStore });

    await new Promise<void>((resolve, reject) => {
      const server = app.listen(0, "127.0.0.1", async () => {
        try {
          const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

          for (const valid of [5, 8, 10]) {
            const res = await fetch(`${url}/api/settings`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ runDurationMinutes: valid })
            });
            expect(res.status).toBe(200);
            const body = (await res.json()) as { runDurationMinutes: number };
            expect(body.runDurationMinutes).toBe(valid);
          }

          for (const invalid of [4, 11, 360]) {
            const res = await fetch(`${url}/api/settings`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ runDurationMinutes: invalid })
            });
            expect(res.status).toBe(400);
          }

          // Reject 360 min on /api/night-shifts/start too
          stateStore.upsertRepository({
            id: "r1",
            owner: "acme",
            name: "demo",
            fullName: "acme/demo",
            defaultBranch: "main",
            htmlUrl: "https://github.com/acme/demo",
            connectedAt: new Date().toISOString(),
            sonarQube: null,
            openIssuesCount: 0,
            sonarFindingsCount: 0
          });
          const badStart = await fetch(`${url}/api/night-shifts/start`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ repositoryId: "r1", maxDurationMinutes: 360 })
          });
          expect(badStart.status).toBe(400);

          resolve();
        } catch (err) {
          reject(err);
        } finally {
          server.close();
        }
      });
    });
  });

  it("discovers Ollama models dynamically and refuses non-loopback Ollama URLs", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const u = String(input);
      expect(u).toBe("http://127.0.0.1:11434/api/tags");
      return new Response(
        JSON.stringify({
          models: [{ name: "qwen3:4b-instruct" }, { name: "qwen2.5vl:3b" }]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    const ok = await listOllamaModels("http://127.0.0.1:11434", mockFetch);
    expect(ok.available).toBe(true);
    expect(ok.models).toEqual(["qwen2.5vl:3b", "qwen3:4b-instruct"]);

    const remote = await listOllamaModels("https://evil.example.com", mockFetch);
    expect(remote.available).toBe(false);
    expect(remote.details).toContain("loopback");
  });

  it("classifies cloud OpenAI-compatible test responses honestly and redacts keys", async () => {
    const secret = "sk-do-not-leak-in-errors-999";

    const invalidAuth = await testOpenAiCompatibleProvider({
      providerName: "TestCloud",
      baseUrl: "https://api.example.test/v1",
      apiKey: secret,
      modelId: "gpt-4o-mini",
      fetchFn: async () => new Response(`bad key ${secret}`, { status: 401 })
    });
    expect(invalidAuth.state).toBe("invalid_api_key");
    expect(JSON.stringify(invalidAuth)).not.toContain(secret);

    const modelMissing = await testOpenAiCompatibleProvider({
      providerName: "TestCloud",
      baseUrl: "https://api.example.test/v1",
      apiKey: secret,
      modelId: "nonexistent-model",
      fetchFn: async () =>
        new Response(JSON.stringify({ data: [{ id: "gpt-4o-mini" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        })
    });
    expect(modelMissing.state).toBe("model_unavailable");

    const badFormat = await testOpenAiCompatibleProvider({
      providerName: "TestCloud",
      baseUrl: "https://api.example.test/v1",
      apiKey: secret,
      modelId: "gpt-4o-mini",
      fetchFn: async () => new Response("<html>not json</html>", { status: 200 })
    });
    expect(badFormat.state).toBe("unsupported_format");

    const ok = await testOpenAiCompatibleProvider({
      providerName: "TestCloud",
      baseUrl: "https://api.example.test/v1",
      apiKey: secret,
      modelId: "gpt-4o-mini",
      fetchFn: async () =>
        new Response(JSON.stringify({ data: [{ id: "gpt-4o-mini" }] }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        })
    });
    expect(ok.state).toBe("connected");
    expect(JSON.stringify(ok)).not.toContain(secret);
  });

  it("routes selected Ollama and Cloud settings directly to Tirion provider env without leaking GitHub/Sonar tokens", () => {
    const config = loadConfig(
      {
        GITHUB_TOKEN: "ghp_secret_never_tirion",
        SONARQUBE_TOKEN: "squ_secret_never_tirion"
      },
      process.cwd()
    );

    const ollamaResolved = buildRuntimeTirionProviderEnv(config, {
      runDurationMinutes: 8,
      aiProviderMode: "ollama",
      ollamaBaseUrl: "http://127.0.0.1:11434",
      ollamaModel: "qwen3:4b-instruct",
      cloudProviderPreset: "openai",
      cloudProviderName: "OpenAI",
      cloudBaseUrl: "https://api.openai.com/v1",
      cloudModelId: ""
    });
    expect(ollamaResolved.env.TIRION_OFFLINE).toBe("1");
    expect(ollamaResolved.env.TIRION_BUILD_PROVIDER_PROFILE).toBe("ollama");
    expect(ollamaResolved.env.TIRION_BUILD_BASE_MODEL).toBe("qwen3:4b-instruct");
    expect(ollamaResolved.env.GITHUB_TOKEN).toBeUndefined();
    expect(ollamaResolved.env.SONARQUBE_TOKEN).toBeUndefined();

    const cloudResolved = buildRuntimeTirionProviderEnv(
      config,
      {
        runDurationMinutes: 8,
        aiProviderMode: "cloud",
        ollamaBaseUrl: "http://127.0.0.1:11434",
        ollamaModel: "qwen3:4b-instruct",
        cloudProviderPreset: "openrouter",
        cloudProviderName: "OpenRouter",
        cloudBaseUrl: "https://openrouter.ai/api/v1",
        cloudModelId: "openai/gpt-4o-mini"
      },
      "sk-or-test-key"
    );
    expect(cloudResolved.env.TIRION_OFFLINE).toBeUndefined();
    expect(cloudResolved.env.TIRION_BUILD_PROVIDER_PROFILE).toBe("openrouter");
    expect(cloudResolved.env.OPENROUTER_API_KEY).toBe("sk-or-test-key");
    expect(cloudResolved.env.TIRION_BUILD_BASE_MODEL).toBe("openai/gpt-4o-mini");
    expect(cloudResolved.env.GITHUB_TOKEN).toBeUndefined();
    expect(cloudResolved.env.SONARQUBE_TOKEN).toBeUndefined();
  });

  it("materializes managed Tirion config so the selected provider/model reaches the worker without secrets on disk", () => {
    const dir = makeTempDir("rn-tirion-home-");
    const config = loadConfig({ NODE_ENV: "test", OLLAMA_BASE_URL: "http://127.0.0.1:11434" }, process.cwd());
    const baseSettings = {
      runDurationMinutes: 8,
      aiProviderMode: "ollama" as const,
      ollamaBaseUrl: "http://127.0.0.1:11434",
      ollamaModel: "qwen3:4b-instruct",
      cloudProviderPreset: "openai",
      cloudProviderName: "OpenAI",
      cloudBaseUrl: "https://api.openai.com/v1",
      cloudModelId: ""
    };

    const ollama = materializeRuntimeTirionEnv(dir, config, baseSettings);
    expect(ollama.env.TIRION_OFFLINE).toBe("1");
    expect(ollama.env.TIRION_HOME).toBeTruthy();
    const ollamaToml = readFileSync(path.join(ollama.tirionHome, "config", "user-settings.toml"), "utf8");
    expect(ollamaToml).toContain("[provider_profiles.ollama]");
    expect(ollamaToml).toContain('source = "none"');
    expect(ollamaToml).toContain('base_url = "http://127.0.0.1:11434/api"');
    expect(ollamaToml).toContain("num_ctx = 16384");
    expect(ollamaToml).toContain('base_model = "qwen3:4b-instruct"');
    expect(ollamaToml).toContain('build = "reponight"');

    const secret = "sk-cloud-secret-never-on-disk-777";
    const openrouter = materializeRuntimeTirionEnv(
      dir,
      config,
      {
        ...baseSettings,
        aiProviderMode: "cloud",
        cloudProviderPreset: "openrouter",
        cloudProviderName: "OpenRouter",
        cloudBaseUrl: "https://openrouter.ai/api/v1",
        cloudModelId: "openai/gpt-4o-mini"
      },
      secret
    );
    expect(openrouter.env.TIRION_OFFLINE).toBeUndefined();
    expect(openrouter.env.TIRION_BUILD_PROVIDER_PROFILE).toBe("openrouter");
    expect(openrouter.env.TIRION_BUILD_BASE_MODEL).toBe("openai/gpt-4o-mini");
    expect(openrouter.env.REPONIGHT_LLM_API_KEY).toBe(secret);
    expect(openrouter.env.OPENROUTER_API_KEY).toBe(secret);
    expect(openrouter.env.TIRION_HOME).toBe(openrouter.tirionHome);
    const openrouterToml = readFileSync(
      path.join(openrouter.tirionHome, "config", "user-settings.toml"),
      "utf8"
    );
    expect(openrouterToml).toContain("[provider_profiles.openrouter]");
    expect(openrouterToml).toContain('source = "environment"');
    expect(openrouterToml).toContain('name = "REPONIGHT_LLM_API_KEY"');
    expect(openrouterToml).toContain('base_model = "openai/gpt-4o-mini"');
    expect(openrouterToml).not.toContain(secret);

    const custom = materializeRuntimeTirionEnv(
      dir,
      config,
      {
        ...baseSettings,
        aiProviderMode: "cloud",
        cloudProviderPreset: "custom",
        cloudProviderName: "My Gateway",
        cloudBaseUrl: "https://gateway.example.com/v1/",
        cloudModelId: "my-tool-model"
      },
      secret
    );
    expect(custom.env.TIRION_BUILD_PROVIDER_PROFILE).toBe("openai_compatible");
    const customToml = readFileSync(
      path.join(custom.tirionHome, "config", "user-settings.toml"),
      "utf8"
    );
    expect(customToml).toContain("[provider_profiles.openai_compatible]");
    expect(customToml).toContain('base_url = "https://gateway.example.com/v1"');
    expect(customToml).toContain('base_model = "my-tool-model"');
    expect(customToml).not.toContain(secret);
  });

  it("defaults every new run to 8 minutes (never 60m or 6h) and honors explicit 5/8/10 minute durations", () => {
    const dir = makeTempDir("rn-default-dur-");
    const dataDir = path.join(dir, "runs");
    const stateStore = new RepoNightStateStore(dataDir, path.join(dir, "reports"));
    const engine = new DurableWorkflowEngine(dataDir, path.join(dataDir, "checkpoints"), {
      stateStore
    });
    try {
      for (const [requested, expected] of [
        [undefined, 8],
        [5, 5],
        [8, 8],
        [10, 10]
      ] as Array<[number | undefined, number]>) {
        const input: { repositoryId: string; repositoryFullName: string; maxDurationMinutes?: number } = {
          repositoryId: `repo-${String(requested)}`,
          repositoryFullName: `demo/repo-${String(requested)}`
        };
        if (requested !== undefined) input.maxDurationMinutes = requested;
        const run = engine.createRun(input);
        expect(run.config.maxDurationMinutes).toBe(expected);
        const span = Date.parse(run.deadlineAt!) - Date.parse(run.startedAt);
        expect(span).toBe(expected * 60_000);
      }
    } finally {
      engine.close();
    }
  });

  it("never returns or persists a submitted cloud API key and redacts it from failed test errors", async () => {
    const dir = makeTempDir("rn-api-secret-");
    const secret = "sk-api-redaction-check-12345";
    const config = loadConfig({ NODE_ENV: "test", REPONIGHT_REPO_ALLOWLIST: "acme/demo" }, process.cwd());
    const stateStore = new RepoNightStateStore(path.join(dir, "runs"), path.join(dir, "reports"));
    const runtimeSettingsStore = new RuntimeSettingsStore(path.join(dir, "runs"));
    const failingFetch: typeof fetch = async () =>
      new Response(`{"error":"invalid key ${secret}"}`, {
        status: 401,
        headers: { "Content-Type": "application/json" }
      });
    const app = createApp({ config, stateStore, runtimeSettingsStore, fetchImpl: failingFetch });

    await new Promise<void>((resolve, reject) => {
      const server = app.listen(0, "127.0.0.1", async () => {
        try {
          const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
          const putRes = await fetch(`${url}/api/settings`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              aiProviderMode: "cloud",
              cloudProviderPreset: "openai",
              cloudProviderName: "OpenAI",
              cloudBaseUrl: "https://api.openai.com/v1",
              cloudModelId: "gpt-4o-mini",
              cloudApiKey: secret
            })
          });
          expect(putRes.status).toBe(200);
          const putText = await putRes.text();
          expect(putText).not.toContain(secret);
          expect(JSON.parse(putText)).toMatchObject({
            cloudApiKeyConfigured: true,
            cloudApiKeySource: "session_memory",
            cloudCredentialStorage: "session_memory"
          });

          const getRes = await fetch(`${url}/api/settings`);
          const getText = await getRes.text();
          expect(getRes.status).toBe(200);
          expect(getText).not.toContain(secret);
          expect(JSON.parse(getText).lastTestResult).toBeNull();

          const onDisk = readFileSync(path.join(dir, "runs", "runtime-settings.json"), "utf8");
          expect(onDisk).not.toContain(secret);

          const testRes = await fetch(`${url}/api/settings/test-provider`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ mode: "cloud", cloudApiKey: secret })
          });
          const testText = await testRes.text();
          expect(testRes.status).toBe(200);
          expect(testText).not.toContain(secret);
          expect(JSON.parse(testText).state).toBe("invalid_api_key");

          // Saving settings alone must not mark the provider connected.
          const afterSave = await fetch(`${url}/api/settings`);
          const afterSaveText = await afterSave.text();
          expect(afterSaveText).not.toContain(secret);
          resolve();
        } catch (err) {
          reject(err);
        } finally {
          server.close();
        }
      });
    });
  });

  it("enforces hard deadline in DurableWorkflowEngine, saves checkpoint, and marks status timed_out", async () => {
    const dir = makeTempDir("rn-deadline-");
    const dataDir = path.join(dir, "runs");
    const reportsDir = path.join(dir, "reports");
    const stateStore = new RepoNightStateStore(dataDir, reportsDir);
    stateStore.upsertRepository({
      id: "repo-deadline",
      owner: "demo",
      name: "deadline",
      fullName: "demo/deadline",
      defaultBranch: "main",
      htmlUrl: "https://example.invalid/demo/deadline",
      connectedAt: new Date().toISOString(),
      sonarQube: null,
      openIssuesCount: 0,
      sonarFindingsCount: 0
    });

    const engine = new DurableWorkflowEngine(dataDir, path.join(dataDir, "checkpoints"), {
      stateStore,
      repoAllowlist: ["demo/deadline"],
      reportsDir,
      logsDir: dataDir,
      deadlineMsOverride: 80, // accelerated test fixture (simulates 8m deadline without waiting!)
      github: {
        isConfigured: () => true,
        checkConnection: async () => ({ configured: true, connected: true }),
        discoverRepositories: async () => ({ items: [], page: 1, pageSize: 20, hasMore: false }),
        getRepository: async () => {
          throw new Error("unused");
        },
        listOpenIssues: async () => {
          await new Promise((r) => setTimeout(r, 400));
          return { items: [], page: 1, pageSize: 50, hasMore: false };
        }
      } as never
    });

    try {
      const run = engine.createRun({
        repositoryId: "repo-deadline",
        repositoryFullName: "demo/deadline",
        maxDurationMinutes: 8
      });
      expect(run.deadlineAt).toBeTruthy();

      await engine.startRun(run.id);
      const finished = await engine.waitForRun(run.id, 5000);
      expect(finished?.status).toBe("timed_out");
      expect(finished?.errorMessage).toContain("deadline");
      expect(finished?.errorMessage).toContain("8m");
      expect(existsSync(path.join(dataDir, "checkpoints", `${run.id}.state.json`))).toBe(true);
    } finally {
      engine.close();
    }
  });
});
