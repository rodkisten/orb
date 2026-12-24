#!/usr/bin/env bash

# ==============================================================================
# Sincroniza o GitHub App "Orbot" com o environment production do repositório Orb.
#
# Segurança:
# - nunca imprime a chave privada;
# - valida a chave contra a API oficial do GitHub antes de alterar configurações;
# - confirma que o Installation ID pertence à conta rodkisten;
# - envia a PEM diretamente ao `gh secret set` pela entrada padrão;
# - dispara somente o deploy da API depois que a configuração é atualizada.
# ==============================================================================

set -euo pipefail

# IDs conhecidos do Orbot. Mantemos esses valores fixos para impedir que uma
# chave de outro GitHub App seja sincronizada por engano.
readonly ORBOT_APP_ID="6007721"
readonly ORBOT_INSTALLATION_ID="187843132"

# O primeiro argumento deve apontar para a chave privada baixada do GitHub App.
# A variável permite automação futura sem alterar o contrato do script.
private_key_file="${1:-${ORBOT_PRIVATE_KEY_FILE:-}}"

# Falha cedo se a chave não foi informada ou não pode ser lida.
if [[ -z "$private_key_file" ]]; then
  printf 'Uso: %s /caminho/para/orbot.pem\n' "$0" >&2
  exit 2
fi

if [[ ! -r "$private_key_file" ]]; then
  printf 'Chave privada não encontrada ou sem permissão de leitura: %s\n' "$private_key_file" >&2
  exit 2
fi

# Garante que estamos autenticados no GitHub CLI antes de qualquer mutação.
gh auth status >/dev/null

# Valida a estrutura criptográfica da PEM sem imprimir seu conteúdo.
openssl pkey -in "$private_key_file" -noout >/dev/null 2>&1 || {
  printf 'A PEM informada não contém uma chave privada válida.\n' >&2
  exit 1
}

# Exporta apenas metadados não sensíveis e o caminho local da chave para o Node.
export ORBOT_APP_ID
export ORBOT_INSTALLATION_ID
export ORBOT_PRIVATE_KEY_FILE="$private_key_file"

# Cria um JWT de GitHub App somente em memória e valida:
# 1. a identidade do App;
# 2. o Installation ID;
# 3. a conta onde a instalação está ativa.
node --input-type=module <<'NODE'
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

const appId = process.env.ORBOT_APP_ID;
const installationId = process.env.ORBOT_INSTALLATION_ID;
const pem = readFileSync(process.env.ORBOT_PRIVATE_KEY_FILE, "utf8");

const now = Math.floor(Date.now() / 1000);

const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

const unsigned = [
  encode({ alg: "RS256", typ: "JWT" }),
  encode({ iss: appId, iat: now - 60, exp: now + 540 }),
].join(".");

const signature = createSign("RSA-SHA256")
  .update(unsigned)
  .sign(pem, "base64url");

const jwt = `${unsigned}.${signature}`;

const headers = {
  Authorization: `Bearer ${jwt}`,
  Accept: "application/vnd.github+json",
  "X-GitHub-Api-Version": "2022-11-28",
  "User-Agent": "orb-orbot-sync",
};

const appResponse = await fetch("https://api.github.com/app", { headers });

if (!appResponse.ok) {
  throw new Error(
    `Falha ao autenticar a PEM do Orbot: HTTP ${appResponse.status}`,
  );
}

const app = await appResponse.json();

if (String(app.id) !== appId) {
  throw new Error(
    `A PEM pertence ao App ${app.slug ?? app.name ?? app.id}, não ao Orbot esperado.`,
  );
}

const installationResponse = await fetch(
  `https://api.github.com/app/installations/${installationId}`,
  { headers },
);

if (!installationResponse.ok) {
  throw new Error(
    `Installation ID não pertence ao Orbot: HTTP ${installationResponse.status}`,
  );
}

const installation = await installationResponse.json();

if (installation.account?.login !== "rodkisten") {
  throw new Error(
    `A instalação pertence a ${installation.account?.login ?? "conta desconhecida"}, não a rodkisten.`,
  );
}

console.log(
  `✓ Orbot validado: app=${app.slug}, installation=${installationId}, account=rodkisten`,
);
NODE

# Atualiza as variáveis não sensíveis do environment de produção.
gh variable set ORB_GITHUB_APP_ID   --repo rodkisten/orb   --env production   --body "$ORBOT_APP_ID"

gh variable set ORB_GITHUB_APP_INSTALLATION_ID   --repo rodkisten/orb   --env production   --body "$ORBOT_INSTALLATION_ID"

# Atualiza a chave privada sem passá-la como argumento de linha de comando.
gh secret set ORB_GITHUB_APP_PRIVATE_KEY   --repo rodkisten/orb   --env production   < "$private_key_file"

printf '✓ Environment production atualizado para o Orbot.\n'

# Dispara somente a API. O workflow de produção reaplica os mesmos valores no
# Worker orb-api e executa as verificações normais antes/depois do deploy.
gh workflow run deploy.yml   --repo rodkisten/orb   --ref main   -f target=api

printf '✓ Deploy da API solicitado.\n'
printf 'Acompanhe com: gh run list --repo rodkisten/orb --workflow deploy.yml --limit 3\n'
