# Orb Flow — infraestrutura

Orquestração durável do Orb sobre **Hatchet OSS self-hosted** (licença MIT) +
**PostgreSQL**. A execução pesada fica na VPS; o Cloudflare Workers continua
apenas como camada de API/MCP/autenticação.

## Componentes

- `docker-compose.yml` — Postgres, migrate, setup-config, engine, dashboard.
  Postgres é também o message queue (`SERVER_MSGQUEUE_KIND=postgres`); sem
  RabbitMQ.
- `.env.example` — template de configuração (nunca commitar `.env`).
- `install.sh` — pull idempotente + migração + config + start.
- `install-tunnel.sh` — publica o dashboard em `flow.migos.club` atrás do
  Cloudflare Access.
- `scripts/issue-token.sh` — emite o token de worker (guardar no Infisical).
- `scripts/backup.sh` — backup/restore lógico do Postgres (zstd).

## Versões fixadas

| Componente                             | Versão     | Licença            |
| -------------------------------------- | ---------- | ------------------ |
| Hatchet engine/admin/dashboard/migrate | `v0.123.4` | MIT                |
| PostgreSQL                             | `15.6`     | PostgreSQL License |
| `@hatchet-dev/typescript-sdk`          | `1.52.0`   | MIT                |

Nunca use `latest`. Bump deliberado e testado.

## Segurança

- Postgres, gRPC do engine (`7077`) e dashboard (`8080`) escutam apenas em
  `127.0.0.1`. Exposição externa só via Cloudflare Tunnel + Access.
- Segredos vêm do Infisical; `.env` é local e nunca rastreado.
- `install.sh` recusa iniciar com placeholders (`CHANGE_ME_FROM_INFISICAL`).

## Runbook (VPS)

```sh
# 1. Preparar ambiente
cp deploy/flow/.env.example deploy/flow/.env
# preencher FLOW_DB_PASSWORD a partir do Infisical; nunca imprimir

# 2. Subir a stack
bash deploy/flow/install.sh

# 3. Emitir token de worker e guardar em Infisical como FLOW_WORKER_TOKEN
FLOW_TENANT_ID=<tenant> bash deploy/flow/scripts/issue-token.sh

# 4. Publicar dashboard
FLOW_TUNNEL_TOKEN=<token> bash deploy/flow/install-tunnel.sh

# 5. Backup diário (cron) e restore testado
bash deploy/flow/scripts/backup.sh
bash deploy/flow/scripts/backup.sh restore /var/backups/orb-flow/flow-*.sql.zst
```

## Recuperação

- Engine e dashboard têm `restart: unless-stopped`; Postgres idem.
- Após restaurar backup: `docker compose restart flow-engine`.
- Healthcheck do engine via `hatchet-engine healthcheck`.
- O restart de um serviço é durável: workflows retomam do checkpoint no
  Postgres (não do zero).

## Integração com o Orb

O worker do Orb (`apps/flow`) registra workflows tipados no engine via SDK TS e
expõe `flow_submit/status/wait/list/cancel/diagnose/health`
no MCP e no catálogo REST. Logs e retry direto da engine ainda não são
expostos; não repetir uma submissão incerta. O submit retorna o `workflowRunId` imediatamente; a continuidade não
depende do cliente.

### Bridge autenticado do commit journal

O worker Flow e a API usam credenciais separadas:

| Variável                                       | Local             | Finalidade                                                 |
| ---------------------------------------------- | ----------------- | ---------------------------------------------------------- |
| `HATCHET_CLIENT_TOKEN`                         | worker Flow       | autenticar o SDK no engine                                 |
| `ORB_FLOW_TOKEN`                               | worker Flow       | proteger o control plane local (32+ caracteres)            |
| `ORB_FLOW_API_URL`                             | worker Flow       | origin HTTPS da API Orb                                    |
| `ORB_FLOW_API_TOKEN`                           | worker Flow e API | segredo de bridge exclusivo (32+ caracteres)               |
| `ORB_FLOW_ACCESS_ID`, `ORB_FLOW_ACCESS_SECRET` | worker Flow       | service token do Access                                    |
| `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_FLOW_AUD`  | API               | validar assertion JWT para a audiência exclusiva do bridge |

Não reutilizar o token de MCP/ingest nem a audiência de Studio. A política
Access deve possibilitar que o service token obtenha uma assertion assinada
para a audiência do bridge. O worker não segue redirects da API.

- `POST /flow/commit/gate`: prepara/formata sem mover a ref, exige prova
  aprovada associada ao SHA imutável. Responde 503 para formatter/checks
  pendentes; o worker repete a mesma operação até o orçamento da etapa.
- `POST /flow/commit/publish`: recebe a intenção original e o gate,
  revalida o candidato registrado e as provas, publica sem force e confirma
  alcance na branch. Recusa dry-run, novo candidato e default branch.
- `POST /flow/commit/deploy`: observa entrega externa somente com política
  explícita e prova do SHA publicado. Sem política, deploy=true não-dry-run
  bloqueia antes do gate com FLOW_DEPLOY_POLICY_REQUIRED. Não aciona
  workflow, não faz rollback e não altera refs.

Pré-requisitos para ativação pelo agente de infraestrutura: migrações D1
existentes de journal e quality gate; Runner isolado funcional; GitHub App
com política de repositórios e identidades de autoria; acesso à audiência
dedicada. Validar com branch descartável: negar tokens/assertions inválidos,
gate e dry-run não movem HEAD, publicar somente candidato aprovado,
repetir publicação com a mesma operationId, rejeitar SHA/payload divergente
e branch concorrente. Não validar na main; ativar política apenas após revisão externa.

### Proxy do control plane

Aplicar `apps/api/migrations/0014_flow_runs.sql` antes de habilitar os tools.
Na API, configurar `ORB_FLOW_CONTROL_URL` (origin HTTPS do control plane
privado), `ORB_FLOW_CONTROL_TOKEN` (mesmo valor de `ORB_FLOW_TOKEN` no
worker), `ORB_FLOW_CONTROL_ACCESS_ID` e `ORB_FLOW_CONTROL_ACCESS_SECRET`.
Manter os tokens do proxy e bridge separados.

- `flow_submit` requer operationId explícito; dry-run por padrão.
- `flow_status`, `flow_wait`, `flow_cancel`, `flow_diagnose` usam
  repository + operationId; não aceitam runId arbitrário.
- `flow_list` lista apenas metadados journalados no repositório autorizado.
- `flow_health` verifica resposta mínima do serviço.
- Claim sem runId significa aceitação incerta. Repetir o operationId não
  submete novamente. Diagnóstico indica reconciliação requerida; não
  associar um runId sem prova independente de sua intenção original.

### Política opcional de entrega

`ORB_FLOW_DELIVERY_POLICY` na API aceita JSON estrito com repository
(`rodkisten/orb`), branch não-default, ciWorkflow, deployWorkflow e
requiredJobs. Não configurar em produção antes de uma política operacional
autorizada. Nenhum parâmetro de delivery vem da solicitação do usuário.

O digest da política integra a identidade journalada da publicação. O
bridge de deploy verifica apenas uma operação já publicada, alcançável e
com SHA exato; observa CI push, provenance do workflow_run, jobs do mesmo
attempt e health do runtime Orb. Retorna pending se qualquer prova não
estiver disponível, falha se um job obrigatório falhar, confirma somente
com releaseSha correspondente. A política não inicia ou altera deploy.

### REST do Prisma

A API existente publica cada ferramenta como POST
`/mcp/tools/<nome_da_ferramenta>`, usando exatamente o esquema MCP. O
catálogo autenticado fica em `GET /mcp/openapi.json`; não criar rota
paralela que contorne autorização ou sanitização. Para smoke externo:

| Endpoint                                      | Exemplo de argumentos           |
| --------------------------------------------- | ------------------------------- |
| `/mcp/tools/prisma_network_start`             | sessionId, operations, ttlMs    |
| `/mcp/tools/prisma_network_status`            | captureId                       |
| `/mcp/tools/prisma_network_get`               | captureId, index, offset, limit |
| `/mcp/tools/prisma_contract_registry_summary` | objeto vazio                    |
| `/mcp/tools/prisma_contract_registry_history` | operation, method, index        |
| `/mcp/tools/prisma_contract_registry_diff`    | operation, method, from, to     |

A integração automatizada usa MCP real + adapter REST com host transport
simulado. Captura GraphQL real, instalação e comparação de release ficam
com o agente de infraestrutura.
