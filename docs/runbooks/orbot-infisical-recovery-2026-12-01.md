# 2026-12-01 · Orbot, Infisical e recuperação do conector Orb

## Resumo

O conector Orb apresentava falhas em duas camadas diferentes:

1. o CLI do Infisical na VPS não conseguia ler `prod/orb` de forma confiável;
2. as ferramentas GitHub do Worker `orb-api` falhavam com `github_installation_token_failed_404`.

Os dois sintomas pareciam relacionados, mas tinham causas independentes.

## Sintomas observados

### Infisical

A UI em `https://secrets-kvm.migos.club` mostrava os secrets de `Production → /orb`, mas o CLI retornava:

- `Injecting 0 Infisical secrets`;
- valores vazios em `infisical secrets get`;
- depois, ao forçar o loopback, `profile belongs to a different instance`.

### GitHub App

As ferramentas GitHub do Orb falhavam antes de qualquer leitura de repositório com:

`github_installation_token_failed_404`

O Host Agent continuava saudável e respondendo, demonstrando que o problema não era uma indisponibilidade geral do conector.

## Diagnóstico do Infisical

O endpoint público:

`https://secrets-kvm.migos.club/api/status`

respondia HTTP 302 para Cloudflare Access. O navegador funcionava porque carregava uma sessão humana do Access; o CLI não possuía essa sessão.

O container já estava publicado de forma segura somente em loopback:

`127.0.0.1:8093 → rod-infisical:8080`

O Host Agent confirmou:

- container `rod-infisical` em execução;
- `http://127.0.0.1:8093/api/status` respondendo HTTP 200;
- sem redirect pelo Access;
- Compose em `/srv/rodverse/services/infisical/compose.yaml`.

Conclusão: automações na própria VPS devem usar o endpoint local. O hostname público permanece para a UI humana atrás do Cloudflare Access.

O profile humano criado contra `https://secrets-kvm.migos.club` não pode ser reutilizado contra `http://127.0.0.1:8093`. Para serviços da VPS, a autenticação correta é Universal Auth de Machine Identity.

## Diagnóstico do GitHub App

Foi adicionada instrumentação sanitizada ao caminho de autenticação do Orb. Em caso de 404 na emissão do installation token, ela consulta apenas metadados do App e instalações, nunca JWT, token ou private key.

O diagnóstico revelou a combinação inconsistente:

- App autenticado: `ploocky`;
- App ID autenticado: `5784353`;
- Installation ID configurado: `187843132`;
- `187843132` não pertencia ao App `ploocky`.

As instalações visíveis para `ploocky` eram:

- `182571855` para `rodkisten`;
- `186106358` para `rodverse`.

O objetivo, porém, era usar o App dedicado Orbot, não voltar ao Ploocky.

## Correção aplicada

Foi criado `tooling/scripts/sync-orbot-production.sh`.

O helper:

1. recebe a PEM local do Orbot;
2. valida a chave sem imprimi-la;
3. autentica o App no GitHub;
4. exige App ID `6007721`;
5. exige Installation ID `187843132`;
6. confirma que a instalação pertence a `rodkisten`;
7. atualiza `ORB_GITHUB_APP_ID`, `ORB_GITHUB_APP_INSTALLATION_ID` e `ORB_GITHUB_APP_PRIVATE_KEY` no environment `production`;
8. dispara apenas o deploy da API.

O deploy manual de produção `46758259070` concluiu com sucesso.

O Worker publicado em seguida foi o deployment:

`483606f0-a85c-4748-9437-f9ca231dd6fb`

Depois do deploy, as seguintes operações do próprio Orb voltaram a funcionar:

- `github_repository_snapshot`;
- `github_workflow_runs_list`;
- `github_tree_list`.

O erro `github_installation_token_failed_404` deixou de ocorrer.

## Armadilhas encontradas durante a recuperação

### Cloudflare Access não era o Infisical

Receber HTTP 302 em `/api/status` público significava que a chamada parava no Access antes do Infisical. Isso explicava a diferença entre navegador e CLI.

### Profile humano é vinculado à instância

Trocar apenas `INFISICAL_DOMAIN` não torna um profile já autenticado reutilizável contra outro origin. O CLI rejeitou corretamente a sessão pública no loopback.

### `[deploy]` pode ser reformatado pela manutenção

O primeiro CI do diagnóstico foi cancelado porque o workflow de manutenção criou um novo commit formatado com `[deploy]`. O CI do commit formatado passou e então disparou o deploy correto.

### O environment importa

Os secrets `ORB_INFISICAL_*` estão no environment `infisical-bootstrap`, enquanto os secrets de runtime/deploy ficam em `production`. Um workflow temporário executado em `production` não enxergou os secrets de bootstrap e foi removido.

## Estado atual

### Resolvido

- GitHub App do Orb coerente em produção;
- Worker consegue emitir installation token;
- ferramentas GitHub do Orb operacionais;
- Host Agent saudável;
- loopback do Infisical identificado e validado;
- diagnóstico sanitizado de GitHub App disponível em falhas 404;
- helper de sincronização do Orbot versionado.

### Pendente na captura inicial

Na captura que motivou este runbook, o Host Agent ainda informava:

`machineIdentity.configured: false`

Isto não bloqueava o GitHub do Orb. A continuação da correção adicionou `POST /admin/infisical-machine-identity` e o workflow `sync-host-infisical.yml`, que validam e sincronizam a Machine Identity sem expor o secret. O estado final deve ser confirmado pelo workflow e por `host_info`.

A configuração persistida usa:

- `INFISICAL_API_URL=http://127.0.0.1:8093`;
- `INFISICAL_DOMAIN=http://127.0.0.1:8093`;
- `INFISICAL_CLIENT_ID`;
- `INFISICAL_CLIENT_SECRET`.

Não usar profile humano para o serviço.

## Verificações operacionais

GitHub via Orb:

```
github_repository_snapshot
github_workflow_runs_list
github_tree_list
```

Host Agent:

```bash
systemctl --user status orb-host-agent --no-pager
journalctl --user -u orb-host-agent -n 100 --no-pager
~/.local/bin/orb-host-agent info
```

Infisical local:

```bash
curl -fsS http://127.0.0.1:8093/api/status
```

Sincronização futura do Orbot:

```bash
bash tooling/scripts/sync-orbot-production.sh /caminho/para/orbot.pem
```

## Regras preventivas

- App ID, private key e Installation ID sempre devem pertencer ao mesmo GitHub App.
- Não corrigir um mismatch apontando para uma instalação de outro App apenas porque o número funciona.
- Validar o App e a instalação antes de qualquer deploy.
- UI do Infisical continua protegida por Access; serviços locais usam loopback.
- Machine Identity é o método de autenticação para serviços. Profiles humanos são apenas para uso interativo.
- Nenhum diagnóstico deve imprimir JWT, token, private key ou client secret.

## Continuação: Machine Identity do Host Agent

O workflow `sync-host-infisical.yml` foi executado no run `46760458819`. O job `copy-to-production` alcançou o Infisical pelo Cloudflare Access, porém o Universal Auth respondeu HTTP 401. Como o run histórico `46477225686` havia autenticado exatamente o mesmo fluxo com HTTP 200 e leitura de escopo HTTP 200, o diagnóstico é credencial `ORB_INFISICAL_CLIENT_ID/SECRET` do environment `infisical-bootstrap` expirada, rotacionada ou revogada, não falha de rede ou de Access.

O Host Agent não foi alterado pelo workflow que falhou: o segundo job ficou skipped.

Para recuperar sem copiar credenciais pela conversa, foi adicionado `deploy/host-agent/recover-infisical-identity.sh`. O script roda como root porque reutiliza a Machine Identity já armazenada em `/etc/orb-mcp.env`, que pertence ao MCP nativo da VPS. Ele:

- lê apenas `INFISICAL_CLIENT_ID` e `INFISICAL_CLIENT_SECRET`, sem executar o arquivo com `source`;
- valida Universal Auth diretamente em `http://127.0.0.1:8093`;
- exige leitura real de `prod/orb` antes de persistir;
- atualiza atomicamente `~/.config/orb-host-agent/env`, modo 0600;
- reinicia o systemd --user de `rod` e exige `machineIdentity.configured=true`, `localLogin=succeeded` e `canReadOrbSecrets=true`;
- restaura o env anterior em caso de falha;
- se o GitHub CLI de `rod` estiver autenticado, repara os dois environments `infisical-bootstrap` e `production` por stdin, sem imprimir os valores.

Comando de recuperação:

```bash
cd ~/code/orb
git pull --ff-only origin main
sudo bash deploy/host-agent/recover-infisical-identity.sh
```

Depois da recuperação, execute novamente `sync-host-infisical.yml` para provar que a automação voltou a funcionar sem o fallback root.

## Continuação: corrupção do workflow de produção

A inspeção do blob de `.github/workflows/deploy.yml` encontrou sete ocorrências literais de `[REDACTED]` versionadas em headers de Access/Bearer. Elas não eram apenas mascaramento visual do conector. O run de produção `46760334248` comprovou o impacto: a API foi publicada com sucesso, o frontend também foi publicado, mas o passo `Verify domain` terminou com `unexpected EOF while looking for matching '"'`.

As sete linhas foram restauradas em `deaaabb4fe70868afe1ea4e3d24b6b84abe81f48` usando reconstrução a partir do blob base64 e validação de contagem, sem regravar conteúdo mascarado. Após a escrita, a verificação do blob confirmou zero ocorrências de `[REDACTED]`. O recipe `bash-check` do Host Agent passou no checkout sincronizado desse SHA.

## Verificação final do bloco de hardening

O commit formatado `21b44d62054cc5ea251b37aad0e29b64c3259f5e` passou o CI completo. O production run automático `46761948965` terminou com `success`.

Provas do run final:

- `api`: success;
- `web`: success;
- `Deploy frontend`: success;
- `Verify domain`: success;
- `Verify federated module`: success.

Isso confirma que a restauração dos sete headers corrompidos em `deploy.yml` corrigiu o erro de shell e que o deploy web voltou a fechar completamente.

O Host Agent foi atualizado pelo job `a17860b2-5342-4c89-a9da-596a1340b21a` e reportou runtime `21b44d62054cc5ea251b37aad0e29b64c3259f5e` com self-update `healthy`.

A única etapa ainda dependente de acesso root local é a recuperação da Machine Identity a partir de `/etc/orb-mcp.env`. Nenhuma ferramenta remota do Host Agent pode ler esse arquivo por desenho de privilégio; o serviço usa `NoNewPrivileges=true`.

## Correção do recovery após ausência de INFISICAL_CLIENT_ID

A execução do recovery revelou que `/etc/orb-mcp.env` não contém necessariamente `INFISICAL_CLIENT_ID` e `INFISICAL_CLIENT_SECRET`. O runtime VPS já aceitava `INFISICAL_TOKEN` como modo de compatibilidade, mas o primeiro recovery assumia incorretamente que Universal Auth sempre estaria presente.

A correção tornou os dois modos explícitos:

- `universal-auth`: usa `INFISICAL_CLIENT_ID` + `INFISICAL_CLIENT_SECRET`;
- `token`: usa `INFISICAL_TOKEN`.

O recovery tenta Universal Auth quando o par completo existe. Se ele falhar e um token estiver disponível, cai automaticamente para `INFISICAL_TOKEN`. Em qualquer modo, exige leitura real de `prod/orb` antes de alterar o Host Agent.

O Host Agent agora publica `machineIdentity.authMode` com `universal-auth`, `token` ou `none`. A nomenclatura histórica `machineIdentity` foi preservada por compatibilidade, embora o objeto passe a representar credenciais Infisical em geral.

O endpoint genérico é `POST /admin/infisical-credentials`. O endpoint antigo `/admin/infisical-machine-identity` continua aceito como alias de compatibilidade.

O workflow `sync-host-infisical.yml` também suporta `ORB_INFISICAL_TOKEN`. Quando Universal Auth estiver vencido e o token existir, ele valida o token, copia o mesmo modo para `production` e provisiona o Host Agent sem expor valores.

Validação antes do deploy:

- Host Agent `bash-check`: success, job `84042956-d3bd-4f05-a526-4eb1c660bd25`;
- Host Agent `node-test`: success, job `2a762db3-c0de-4808-a4c9-27ddaeb2dc3c`.

## Causa do rollback após token validado

Uma nova execução do recovery chegou a:

`Autenticação Infisical validada em modo token.`

e depois fez rollback porque o Host Agent reportou falha de validação.

A causa foi identificada no código do próprio Host Agent: o recovery validava `INFISICAL_TOKEN` diretamente pela API local e conseguia ler `prod/orb`, mas o Host Agent fazia uma segunda validação chamando `infisical secrets get`. Essa segunda prova reintroduzia dependências desnecessárias de CLI, PATH e estado/profile do Infisical e podia falhar mesmo com a credencial já comprovadamente válida.

A correção em `7887ab2eb86341220e1ab4405571723066e3b408` removeu o CLI do probe do Host Agent. Tanto token quanto Universal Auth passam agora por chamadas HTTP diretas contra `http://127.0.0.1:8093` e leitura de `/api/v3/secrets/raw`.

Também foi adicionado diagnóstico sanitizado ao recovery. Em uma falha futura ele mostra apenas `runtimeSha`, health local, `authMode`, `authStatus`, `secretsStatus` e booleans de leitura antes do rollback, sem imprimir qualquer credencial.

Validação pré-publicação:

- `bash-check` job `2a48cd99-1d4e-4058-bc8c-268a67320cef`: success;
- `node-test` job `a0dd9edd-c2f1-4f02-96e4-fc65489f260f`: success;
- self-update `ffba2b57-7beb-44de-aaf2-549c3e21b86d`: success;
- runtime ativo: `7887ab2eb86341220e1ab4405571723066e3b408`, self-update healthy.

## Fechamento final

A recuperação local terminou com sucesso usando o modo `token`:

- autenticação Infisical validada;
- Host Agent validou token e leitura de `prod/orb`;
- `ORB_INFISICAL_TOKEN` foi sincronizado nos environments `infisical-bootstrap` e `production`;
- recovery concluiu sem expor credenciais.

O `host_info` após a recuperação confirmou:

- `machineIdentity.configured=true`;
- `authMode=token`;
- `localLogin=succeeded`;
- `secretsStatus=200`;
- `canReadOrbSecrets=true`;
- runtime `7887ab2eb86341220e1ab4405571723066e3b408`.

A primeira tentativa de provar o fluxo remoto ainda falhou porque `sync-host-infisical.yml` tentou validar o mesmo token pelo hostname público `secrets-kvm.migos.club`. O token funcionava no loopback, mas o caminho público retornou 401. Isso contrariava a arquitetura já estabelecida: serviços hospedados na VPS devem falar com o Infisical pelo loopback; o hostname público existe para UI humana atrás do Cloudflare Access.

O workflow foi simplificado em `5038b282374c312be7ac80ff5ed4c71d393dfcdf`:

`GitHub production secret → Host Agent autenticado → Infisical loopback`

Ele não faz mais round-trip pelo hostname público do Infisical.

A prova end-to-end final foi o workflow run `46775352656`, que terminou com `success`. O job `Provision Host Agent` concluiu com sucesso e o estado vivo permaneceu `configured=true`, `authMode=token`, `secretsStatus=200` e `canReadOrbSecrets=true`.

### Estado final

Resolvido:

- GitHub App Orbot em produção;
- installation token funcionando;
- GitHub tools do Orb funcionando;
- Infisical local acessível via loopback;
- Host Agent com credencial Infisical persistida;
- token validado por API HTTP direta, sem dependência do CLI Infisical;
- workflow de provisionamento remoto funcionando;
- CI e deploy web reparados;
- runbook e worklog atualizados.

Regra arquitetural definitiva:

- UI humana: `https://secrets-kvm.migos.club` atrás de Cloudflare Access;
- serviços na VPS: `http://127.0.0.1:8093`;
- GitHub Actions não usa o hostname público para validar a credencial do Host Agent;
- o Host Agent é o ponto que valida a credencial no loopback antes de persistir.
