import { getSanitizedCredentialStatus, loadConfig } from "@reponight/shared";
import { probeGitCli, probeTirionCli } from "@reponight/integrations";
import { getOmegaCapabilitiesSummary } from "@reponight/orchestration";

const config = loadConfig();
const omega = getOmegaCapabilitiesSummary();
const git = probeGitCli();
const tirion = probeTirionCli(config.TIRION_CLI_PATH);
const credentials = getSanitizedCredentialStatus(config);

console.log(
  JSON.stringify(
    {
      nodeVersion: process.version,
      omega,
      git,
      tirion,
      credentials
    },
    null,
    2
  )
);
