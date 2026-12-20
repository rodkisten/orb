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

| Componente | Versão | Licença |
| --- | --- | --- |
| Hatchet engine/admin/dashboard/migrate | `v0.123.4` | MIT |
| PostgreSQL | `15.6` | PostgreSQL License |
| `@hatchet-dev/typescript-sdk` | `1.52.0` | MIT |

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
expõe `flow_submit/status/wait/logs/list/cancel/retry/diagnose/events/health`
no MCP. O submit retorna o `workflowRunId` imediatamente; a continuidade não
depende do cliente.

### Bridge autenticado do commit journal

O worker Flow e a API usam credenciais separadas:

| Variável | Local | Finalidade |
| --- | --- | --- |
| `HATCHET_CLIENT_TOKEN` | worker Flow | autenticar o SDK no engine |
| `ORB_FLOW_TOKEN` | worker Flow | proteger o control plane local (32+ caracteres) |
| `ORB_FLOW_API_URL` | worker Flow | origin HTTPS da API Orb |
| `ORB_FLOW_API_TOKEN` | worker Flow e API | segredo de bridge exclusivo (32+ caracteres) |
| `ORB_FLOW_ACCESS_ID`, `ORB_FLOW_ACCESS_SECRET` | worker Flow | service token do Access |
| `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_FLOW_AUD` | API | validar assertion JWT para a audiência exclusiva do bridge |

Não reutilizar o token de MCP/ingest nem a audiência de Studio. A política
Access deve possibilitar que o service token obtenha uma assertion assinada
para a audiência do bridge. O worker não segue redirects da API.

- `POST /flow/commit/gate`: prepara/formata sem mover a ref, exige prova
  aprovada associada ao SHA imutável. Responde 503 para formatter/checks
  pendentes; o worker repete a mesma operação até o orçamento da etapa.
- `POST /flow/commit/publish`: recebe a intenção original e o gate,
  revalida o candidato registrado e as provas, publica sem force e confirma
  alcance na branch. Recusa dry-run, novo candidato e default branch.
- `POST /flow/commit/deploy`: bloqueado com
  `FLOW_DEPLOY_POLICY_REQUIRED` até existir política de entrega autorizada
  e confirmação do artefato. Intenção deploy=true não-dry-run também
  bloqueia antes do gate; não publicar parcialmente uma operação de deploy.

Pré-requisitos para ativação pelo agente de infraestrutura: migrações D1
existentes de journal e quality gate; Runner isolado funcional; GitHub App
com política de repositórios e identidades de autoria; acesso à audiência
dedicada. Validar com branch descartável: negar tokens/assertions inválidos,
gate e dry-run não movem HEAD, publicar somente candidato aprovado,
repetir publicação com a mesma operationId, rejeitar SHA/payload divergente
e branch concorrente. Não habilitar deploy nem validar na main.
