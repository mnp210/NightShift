import {
  getSanitizedCredentialStatus,
  isLocalOllamaUrl,
  loadConfig
} from "@reponight/shared";
import { probeGitCli, probeOllama, probeTirionCli } from "@reponight/integrations";
import { getOmegaCapabilitiesSummary } from "@reponight/orchestration";

async function main(): Promise<void> {
  const config = loadConfig();
  const omega = getOmegaCapabilitiesSummary();
  const git = probeGitCli();
  const tirion = probeTirionCli(config.TIRION_CLI_PATH);
  const credentials = getSanitizedCredentialStatus(config);
  const ollama = await probeOllama(config.OLLAMA_BASE_URL, config.OMEGA_MODEL_ID);

  console.log(
    JSON.stringify(
      {
        nodeVersion: process.version,
        omega,
        git,
        tirion,
        credentials,
        llm: {
          provider: config.OMEGA_MODEL_PROVIDER,
          model: config.OMEGA_MODEL_ID,
          baseUrl: config.OLLAMA_BASE_URL,
          localLoopbackOnly:
            config.OMEGA_MODEL_PROVIDER === "ollama"
              ? isLocalOllamaUrl(config.OLLAMA_BASE_URL)
              : false,
          configured: credentials.llmProviderConfigured
        },
        tirionRuntime: {
          home: config.TIRION_HOME.trim() || null,
          providerProfile: config.OMEGA_MODEL_PROVIDER === "ollama" ? "ollama" : null,
          offlineForOllama: config.OMEGA_MODEL_PROVIDER === "ollama"
        },
        ollama
      },
      null,
      2
    )
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
