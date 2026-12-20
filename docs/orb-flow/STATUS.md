# Orb Flow — Checkpoint persistente

> Leia este arquivo primeiro. Confronte com o Git remoto e os serviços reais
> antes de agir. Continue de onde parou; não reinicie etapas concluídas.
> Faça commits e pushes frequentes. Nunca force push.

## Convenção

- Formato de status: `[PROJETO] [ETAPA] [STATUS] [SHA] [PRÓXIMA AÇÃO]`
- Commits de desenvolvimento: `[skip ci]` na `feat/orb-flow`. Deploy e
  integração real somente pelo agente de infraestrutura.
- Checkpoint remoto a cada unidade funcional concluída.

## Branches e PRs

| Item               | Valor                                                         |
| ------------------ | ------------------------------------------------------------- |
| Repositório        | `rodkisten/orb`                                               |
| main (base)        | `70090736f4b29c2ebb313155e233f2a4c4514f3a`                    |
| Branch de trabalho | `feat/orb-flow`                                               |
| PRs abertos        | #62 `feat/media-asr-service`, #61 `docs/telemetry-foundation` |

## Etapas

### Lote A — Auditoria e checkpoint

- [x] Repo, workspace e scripts mapeados (`pnpm@12.22.0`, Node >= 22).
- [x] `docs/orb-flow` criado (este checkpoint).
- [x] Auditoria Runner (fila, worker, admission, recovery).
- [x] Auditoria Prisma persistente (subagente).
- [x] Auditoria commit journal (subagente).
- [ ] Auditoria deploy supervisor.

### Lote B — Execution reliability

- [x] Observabilidade da fila (`diagnostics()` + `GET /admission`).
- [x] Heartbeat e leases (`claimed_at/executor_id/stage/heartbeat_at`,
      `heartbeat()`, `expireLeases()`).
- [x] Watchdog e timeouts por fase (`phase-timeout.mjs`, `PHASE_TIMEOUT`).
- [x] Recuperação conservadora preservada (`worker_interrupted`,
      `lease_expired`; mutações nunca replicadas às cegas).
- [x] 391 testes runner-core verdes. Commits `b795e5f`, `9a92aff`.

### Lote C — Orb Flow (Hatchet)

- [x] Provisionamento Hatchet OSS + PostgreSQL (`deploy/flow/`).
- [x] Worker durável `@orb/flow` (SDK 1.52.0) + commit-journal workflow.
- [x] 13 testes + typecheck verdes. Commits `9791cbe`, `29ba1f5`.
- [ ] Live provisioning na VPS (depende de acesso SSH / aprovação externa).
- [x] Endpoints internos `/flow/commit/gate` e `/flow/commit/publish`.
- [x] Proxy MCP/control plane: submit, status, wait, cancel, list, diagnose e health.
- [x] Política opt-in de observação de delivery com prova do SHA.

### Estado do remoto

- Branch de trabalho: `feat/orb-flow`.
- Últimos SHAs: `1e876e4` → `9791cbe` → `29ba1f5` → `df8f0a2` → `dd89f27` →
  `4555a79`.
- `deploy/flow/docker-compose.yml` valida com env de teste.

### Lote D — Commit journal autônomo

- [x] Workflow durável do commit journal, com gate/publish em fases.
- [x] Bridge autenticado e provas do candidato exato (testes isolados).
- [x] Política de entrega observacional com CI, provenance, jobs e health.
- [x] Proxy MCP com claim durável, diagnóstico e escopo por repositório.
- [x] CAS de recuperação de gate pending sem SHA; testes isolados PASS.
- [ ] Reconciliação de aceite incerto do engine mediante prova independente.

### Lote E — Prisma persistente

- [x] Taxonomia de erro de transporte (ProtocolError; SESSION_UNAVAILABLE→404,
      SESSION_BUSY/MANUAL/STALE→409, UNSUPPORTED_*→400, REMOTE_ERROR→503;
      fim do 422 genérico para lookups). `df8f0a2`.
- [x] Identidade de aba em `describe()`: url sanitizada, state, ttlMs,
      ownership, lastActivityAt, tabId; e código de erro estável por sessão.
- [x] Network Inspector por `sessionId`: resolvedor de CDP target id real
      (`Target.getTargetInfo`, cacheado), captura por sessão em
      start/stop/status/get/list/clear, MCP `prisma_network_start` aceita
      `sessionId` (tabId legado), protocolo valida a identidade. `dd89f27`.
- [x] Batches limitados: `session.batch` (máx 32) de
      navigate/wait/scroll/activate/snapshot sob um único lock, `wait`
      abortável, fail-fast, refs semânticas invalidadas; clique/fill seguem
      single-step. MCP `prisma_session_batch`. `4555a79`.
- [x] Testes de contrato na API (scroll ±4096, wait 0..10000ms, navigate,
      batch). `413bfac`.
- [ ] Validação live na VPS (depende de acesso SSH).

### Lote F — Network Inspector

- [x] Captura por `sessionId` (binding CDP target id), response body bounded
      (`maxBodyBytes`), registry de contratos GraphQL sanitizado. `dd89f27`.
- [ ] Validação live na VPS (depende de acesso SSH).

### Lote G — Validação real no X

- [ ] Captura real de curtidas e validação de contrato para X3/Mosaico (externo).
- [x] REST por /mcp/tools/ para Network Inspector e Contract Registry, com
      teste de integração MCP + adapter e catálogo OpenAPI.

### Lote H — Observabilidade

- [x] Pulse nos MCP tools e eventos JSON sanitizados do control plane Flow.
- [ ] Coleta Rodlog/OpenTelemetry e roteamento de alertas reais (ativação externa).

## Achados da auditoria (Runner)

- `packages/runner-core/src/worker-pool.mjs`: o pool já chama `admission.tryRun`
  por slot. Cada slot tenta reivindicar capacidade antes de acionar
  `worker.tick()`. `worker.tick()` reivindica o job via `queue.claim()` (SQL
  `UPDATE ... WHERE state='queued' ORDER BY created_at`).
- `execution-admission.mjs`: `capacity` (1..4), `maxPending` (1..128), fila
  `pending` com abort por `AbortSignal`, `status()` retorna
  `{capacity, active, pending, available, stopping}`.
- `queue.mjs`: `jobs` com `created_at/started_at/finished_at/result`, índice
  `(state, created_at)`, idempotência por chave `sha256` hex, admissão
  `draining` em `runner_admission`. `claim()` não registra estágio nem
  heartbeat.
- `worker.mjs`: emite estágios via `logs.append` (`resolving_image`,
  `execution_finished`) e `queueDurationMs`. Cancelamento cooperativo por
  `AbortController`; `stop()` aborta o job ativo.
- `recovery-transaction.mjs`: exige `draining=1`; marca `running` como
  `failed/worker_interrupted`. Não distingue execução órfã real.
- `http.mjs` `GET /admission`: retorna `draining/queued/running` mais `slots`
  (`total/active/available/activeIds`).
- Ausência de estágio de job, heartbeat e idade do job mais antigo em
  `/admission` — ponto de partida da observabilidade (Lote B).

## Bloqueios reais

- Sem acesso SSH configurado neste ambiente; operações na VPS dependem de
  aprovação externa. Código, testes e docs são preservados no remoto.
- Ausência de um `AGENTS.md` no repositório; seguir convenções de
  `.orb.yml` (`orb:typescript/pnpm`) e dos scripts do `package.json`.

## Próxima ação concreta

Handoff externo: revisar e integrar branch, aplicar migração e validar no ambiente real.
Não executar operações reais de infraestrutura neste fluxo.

## Handoff de desenvolvimento — 2026-12-19

- **Escopo:** Orb Flow, Execution Reliability e Prisma novo, exclusivamente
  código, arquitetura, testes, docs e scripts em `feat/orb-flow`.
- **Responsável externo:** infraestrutura, provisionamento VPS/Cloudflare,
  integração na main, deploy e validação real. Não aguardar SSH, acesso
  administrativo ou aprovação de infraestrutura durante o desenvolvimento.
- Cada entrega registra SHA, testes, dependências e instruções para ativação.
  Ler este checkpoint remoto e verificar o HEAD antes de editar; usar commits
  frequentes e nunca sobrescrever o trabalho concorrente.
- HEAD observado: `7ebde184b0029b3f954c6ad5bf0365cdcbd3b3fb` (template de
  senha URL-safe). O workflow Hatchet, servidor HTTP e cliente bridge já
  existem em `apps/flow`; os handlers da API para gate/publish/deploy e a
  integração ponta a ponta ainda requerem implementação/testes.
- Lotes E/F: código de scroll, batch e captura por sessionId já existe na
  branch; validação real é responsabilidade externa. Não duplicar recursos.
- Na main havia Contract Registry e Contract Drift publicados em
  `e8487ed` / `a23db86`. Confirmar a integração desses SHAs com a branch
  durante a revisão externa, sem merge automático. A produção ainda usava
  o sidecar anterior na última inspeção; a atualização não foi executada.
- Próximo lote independente: bridge do commit journal (D), depois testes e
  observabilidade (H). Lote G live e API REST permanecem requisitos do
  projeto, com a REST ao final da fila.

### Lote D — Invariantes do workflow (entrega de desenvolvimento)

[ORB FLOW] [D] [VALIDADO EM TESTES ISOLADOS] [`6ab136eecdf1aaf1f73039a176fef5aac0bcf9ec`]
[Validar testes isolados; implementar handlers autenticados do bridge]

- `faf3e745412af49e17aac22ac234d3beec24da48`: identidade estável de operação derivada da intenção
  normalizada quando ausente; chave explícita preservada; dry-run não chama
  publish/deploy; publicação precisa estar alcançável e deploy precisa confirmar
  o SHA publicado. A divergência falha fechada.
- `91e4ec404fbd2e7af9a0e64007590fd17aec1355`: regressões de idempotência, dry-run, gate reprovado,
  publicação inalcançável e confirmação de SHA.
- `2eb0bb61317a7b1144fed515d60eb5e12771b0b4`: submit HTTP devolve `operationId` e envia a mesma
  identidade à engine.
- `6ab136eecdf1aaf1f73039a176fef5aac0bcf9ec`: regressão da resposta de submit.
- Testes: verificação sintática local dos quatro arquivos com Node 24 passou.
  Zod não está no cache local; testes e typecheck do workspace solicitados no
  Runner isolado: `237efcae-ad04-47d9-b62f-26ed544ee9cc`, `c16b4cc6-dfe9-40e5-a956-ac3688318e0a` (ambos PASS: 18 testes aprovados, typecheck aprovado).
- Dependências: nenhuma nova. Mantém SDK Hatchet 1.52.0 e Zod 3.25.76.
- Ativação externa: integrar a branch, validar o bridge antes de iniciar o
  worker, confirmar cobertura de idempotência ponta a ponta e versionamento
  do artefato. Não houve merge, deploy nem alteração de infraestrutura nesta
  entrega. A REST do Prisma continua no fim da fila.

### Lotes E/F — Paridade do transporte Prisma (correção)

[PRISMA] [E/F] [VALIDADO LOCALMENTE, PUBLICADO] [`8534e356b9995234ced10d0010390836d8b4f71a`]
[Agente de infraestrutura: repetir suíte completa na branch atual]

- Validação independente informada do SHA `7ebde18`: typecheck PASS;
  618 testes aprovados, 1 falhou, 2 skipped. Falha em
  `packages/host-agent/tests/prisma-packaging.test.mjs:20` (paridade dos
  módulos canônicos e empacotados).
- No HEAD posterior `65ef813`, o erro ainda existia: `session-client.mjs`
  já era idêntico, mas `session-protocol.mjs` e `session-host-bridge.mjs`
  divergiam. Não havia correção posterior para esses dois arquivos.
- `b6a9d19936b4c876e7e6094076ac874064765212`: protocolo empacotado sincronizado.
- `8534e356b9995234ced10d0010390836d8b4f71a`: bridge empacotado sincronizado.
- Em uma cópia local dos blobs exatos do HEAD, executado
  `bash deploy/prisma/sync-transport.sh`, seguido de
  `bash deploy/prisma/sync-transport.sh --check` (PASS) e
  `node --test packages/host-agent/tests/prisma-packaging.test.mjs`
  (2/2 PASS, incluindo resolução do release standalone). Paridade revalidada
  no remoto: os três pares têm os mesmos Git blob SHAs.
- Dependências: nenhuma nova; somente cópias geradas foram alteradas.
- Ativação externa: repetir testes completos/typecheck no SHA publicado,
  empacotar Host Agent a partir do código validado, fazer atualização e smoke
  de Prisma apenas pelo agente de infraestrutura. Não foi executado deploy.

### Lote D — Bridge de commit em fases (implementação)

[ORB FLOW] [D] [VALIDADO EM RUNNER ISOLADO; GATE/PUBLISH CONCLUÍDOS] [`4bdba001b6cfc57e88f99ff3bd3cce93382e16f5`]
[Completar política de deploy e proxy MCP]

- `0653fa8`, `f80772a`, `85dcbe5`, `8ab4f00`: divisão interna do
  commit journal em gate (prepara objeto, formata e verifica sem mover ref)
  e publish (somente candidato journalado, prova do SHA, CAS e alcance
  confirmado). Digest separado do MCP convencional e vinculado ao dry-run.
  Gate exige proof PASS; políticas ausentes ou integralmente skipped não
  autorizam publicação automatizada.
- `f812958`, `78d5332`: POST /flow/commit/gate e /flow/commit/publish no
  Worker, protegidos por token exclusivo de 32+ caracteres e assertion
  assinada do Access com audiência exclusiva. Sem cookie, sem opt-in para
  default branch, limite de JSON 128 KiB e erros estáveis sanitizados.
- `746aa12`: bridge Flow repete exclusivamente estados pendentes/aplicação
  do formatter dentro do orçamento da etapa, com cancelamento cooperativo.
- `9a43128`, `7c3b15b`: testes do bridge REST e polling/cancelamento.
- Dependências: nenhuma nova; reutiliza Zod, D1 commit_operations,
  commit_quality_gate e Runner existente.
- Runner isolado no SHA `9a43128`: API `c1151d34-c579-42dd-9da5-4e69ed9dc7d1`,
  Flow `2ee9a43e-4b9a-49f9-89ec-779ccf617922`, formatação
  `1d5dd472-4ed4-462d-aa15-9f3f9bf6efbe`, typecheck
  `3467ed3e-f723-4704-9250-5db36bde8a00`. Resultados ainda pendentes.
- Ativação externa: configurar `ORB_FLOW_API_TOKEN` (mesmo valor secreto na
  API e no worker Flow), `CF_ACCESS_FLOW_AUD` e
  `CF_ACCESS_TEAM_DOMAIN` na API; definir credenciais Access do worker
  conforme deploy/flow. Garantir que o Access gera a assertion JWT da
  audiência exclusiva. Aplicar migrações existentes de journal e quality
  gate e validar em branch descartável antes de habilitar o workflow.
- Deploy: /flow/commit/deploy e intenção deploy=true não-dry-run rejeitam
  com FLOW_DEPLOY_POLICY_REQUIRED antes de modificar refs: falta política
  autorizada de entrega, identidade do artefato, verificação e rollback.
  Não houve merge, provisionamento nem deploy.

#### Validação do bridge

- Primeira rodada: API 331/332; regressão estática na expressão de parent
  guard do worktree, corrigida em `c3bb831`. Typecheck apontou a opção
  `ignoreBOM` obrigatória da tipagem Worker, corrigida em `82a81e5`
  junto à validação strict dos arquivos.
- API no SHA `c3bb831`, job `e1c1c197-1ced-45d8-a068-62530482e3cc`:
  **332/332 PASS**.
- Typecheck recursivo no mesmo SHA, job
  `764b6839-5db5-4688-87a0-9b879ee4e522`: **PASS**.
- Flow no SHA `7c3b15b`, job `45c77a05-354c-4262-ab39-485a73c4699d`:
  **21/21 PASS**, incluindo polling e abort; nenhum arquivo de Flow mudou
  nos dois fixes posteriores.
- O executável oxfmt não estava disponível diretamente na imagem do Runner.
  Formatação solicitada com Prettier do workspace e opções single quote,
  print width 100, trailing comma all; patch revisável
  `6ed93555-131c-4098-9aee-0136c39ff43a` pendente.
- Limitações conhecidas: testes do HTTP bridge usam dependências simuladas;
  integração real com Access/D1/GitHub/Runner depende de validação externa.
  Uma operação interrompida entre claim e gravação do SHA continua exigindo
  reconciliação conservadora; não tentar publicar às cegas.

#### Formatação e handoff

- Patch do Prettier gerado com sucesso (`6ed93555-131c-4098-9aee-0136c39ff43a`),
  SHA-256 `1e27b5ab985caa2d5cf81d98c2f0a5c12e6ed9f1ac5de4aa1d2163bf66b22e29`.
  Aplicado localmente sobre blobs exatos de `c3bb831`, revisão do diff
  somente de formatação e `git diff --check` PASS. Blobs publicados foram
  conferidos byte a byte. SHAs `11395f1`, `5c5253f`, `d947488`,
  `fa2c8fd`, `4bdba00`.
- Validação final no SHA `4bdba00`: testes API + Flow
  `29d42b60-110d-4333-8c81-222ba5f38634`, typecheck recursivo
  `963b9d9d-d8a8-40e5-85fe-e37b1c0cca91`, prettier check
  `3389cbd6-d781-42a5-b426-c935846f155e`; todos PASS.
- `9e12e52`: runbook `deploy/flow/README.md` documenta as variáveis
  reais do worker/API, endpoints, pré-requisitos e testes externos.
- Próxima ação: implementar política de entrega do Flow
  baseada em prova de artefato e confirmação do SHA, seguida do proxy MCP
  de controle do workflow. Desenvolvimento e testes apenas na branch;
  ativação e smoke em produção pelo agente de infraestrutura.

#### Resultado final

SHA de código validado: `4bdba001b6cfc57e88f99ff3bd3cce93382e16f5`.

- Runner isolado: **353/353 testes PASS** (332 API + 21 Flow), zero
  falhas/skipped; **typecheck recursivo PASS**; **Prettier check PASS**.
- Pós-formatação local: seis arquivos passaram na verificação sintática,
  dez contratos de quality gate/worktree passaram e diff check PASS.
- As alterações posteriores ao SHA de código são exclusivamente documentação.
  Sem dependências novas. Gate/publish prontos para revisão externa e smoke
  em branch descartável, não habilitar o deploy até completar sua política.
- Não houve merge na main, deploy, SSH, alteração real de infraestrutura ou
  captura live neste lote; validar credenciais e integrações reais pelo
  agente responsável.

### Lote D/H e REST Prisma — conclusão de código em andamento

[ORB FLOW / PRISMA] [D/H/REST] [VALIDADO EM RUNNER ISOLADO] [`6c48439d17b0fdb58575a59db1d5e175d832d909`]

- `8889b43` → `674a8d7`: proxy MCP Flow submit/status/wait/cancel/list/health, com D1
  `flow_runs` (migração `0014_flow_runs.sql`), autorização por repositório e
  claim exclusivo do operationId. Resposta de submit ambígua não autoriza
  nova submissão. Somente IDs/digest/timestamps persistidos, sem payload.
- `fa50934` → `bd03df3`: política opt-in `ORB_FLOW_DELIVERY_POLICY` para
  observar CI, provenance do artefato, jobs obrigatórios e SHA runtime.
  Digest da política vinculado ao staged journal. Deploy não executa
  dispatch/rollback; observa entrega externa. Default branch não permitida.
  Ausência de política permanece fail-closed antes da publicação.
- `ea02fa1`: polling de gate e deploy com deadlines canceláveis.
- `8864ff5`: teste de integração do catálogo MCP e adapter REST de
  Network Inspector/Contract Registry (transporte simulado).
- `61a139f` → `347e125`: shutdown antes de worker.start, telemetria JSON
  sanitizada da API Flow, limites normalizados e regressões de controle/polling.
- Validação inicial em `db1bb49`: API + Flow
  `7de219da-8dde-4aa8-ad99-26c25a360944`, typecheck
  `9df9838b-894a-4486-82d4-af70bfd58a41`, patch de formatação
  `d0cb3ae2-b566-412d-a16f-f6422fb04033`. Aguardando resultados.
- Dependências: nenhuma nova. Ativação externa: aplicar migração D1
  0014; configurar ORB_FLOW_CONTROL_URL/TOKEN e credenciais Access do
  proxy; manter instância e token do engine isolados. Política de entrega é
  opcional e não deve ser habilitada até existir workflow externo autorizado
  para a branch e health com releaseSha confirmado. Não houve deploy.

#### Fechamento de entregas e rodada consolidada

- Validação inicial em `db1bb49`: testes API + Flow e typecheck PASS.
- `70ceab0`, `a35fd39`: flow_diagnose identifica claim sem runId e
  reconciliação necessária; nunca autoriza retry automático incerto.
- `1ed769a`, `375d15d`: teste do endpoint deploy configurado confirma
  fase verify (somente leitura), candidato exato e pending de prova.
- `772519d`: runbook atualizado com política, control plane, migração,
  riscos de aceitação incerta e endpoints REST Prisma já existentes.
- Rodada consolidada no SHA `375d15d`: formatação
  `9848c7f2-1fd0-4c30-85b9-db8ff5984aaa`, testes
  `4b304cd7-76cb-4cf0-8256-e7474499a83f`, typecheck
  `c3a7c105-e9c8-4a61-933e-9afd44978eaa`. Aguardando resultados.
- Limites: o observer de release suporta o runtime Orb existente e
  workflow com provenance; não inicia entrega. Reconciliação de submissão
  incerta exige evidência externa (engine não fornece confirmação de
  intenção via status). Não expor logs brutos da engine nem retry cego.
  Pulse MCP e eventos JSON de serviço estão disponíveis; exportação,
  alertas e coleta em produção são requisitos de ativação externa.

#### Fechamento de confiabilidade do gate

- Rodada `375d15d`: testes conjuntos e typecheck PASS.
- Formatação revisada por checksum
  `5ae1db4872eb5a26fdbb23636d9d2265557f8b7a16a4aa6ab38afcf3fe992f91`,
  aplicada sobre blobs exatos e publicada em `1218589` (13 arquivos).
- `06fb8b3`, `5a4a379`, `ac5fee9`, `bcd9c54`, `c905a98`:
  CAS de recuperação de claim pending sem SHA após 60s, exclusivo do
  gate Flow. Preparação nunca move ref; concorrência continua vinculada
  ao CAS de commit_sha. Estado ativo retorna FLOW_PREPARATION_PENDING
  para polling. Publish/verify nunca criam novo candidato. Teste em SQLite
  cobre lease ativo, digest divergente, claim concorrente e SHA preparado.
- Root tests e typecheck em `1218589`: jobs
  `556b4e75-4173-4b0e-85b3-f28c0d776cba`,
  `995941d2-f855-47b5-8ccc-e272d68e5573`.
  Jobs redundantes pós-formatação foram cancelados para validar o SHA
  que inclui recuperação. Patch de formatação da recuperação:
  `8e23c190-6cb0-45c8-aba2-52ca56b7ae23`.
- O gap de aceitação do engine (claim do proxy sem runId) permanece
  conservador: não é o mesmo gap de preparação do Git. A reconciliação
  depende de prova externa da identidade do run e não dispara retry.

#### Validação geral

- SHA `375d15d`: API 339/339 + Flow 23/23 (362 PASS), typecheck PASS.
- SHA `1218589`: root test PASS (619 runner/host/file-intelligence/supervisor,
  5 error-catcher, 16 media gateway, 26 media API: 666 aprovados, 2 skipped,
  zero falhas); typecheck PASS. A suíte root não inclui testes API/Flow.

#### SHA definitivo da recuperação

- Formatação da recuperação: patch de 3837 bytes, SHA-256
  `59cddbc3bccf8791a6b64fc3ec8aed494a8a29567238169595b7d8f08eb0d9ff`.
  Aplicado somente em git.ts e commit-journal-retry.test.mjs; diff check
  PASS e hashes de blobs iguais ao patch revisado. SHAs `4cab05f`,
  `6c48439d17b0fdb58575a59db1d5e175d832d909`.
- Validação definitiva em `6c48439`: API + Flow
  `9efad166-4185-4841-ad94-6b049609a52f`, typecheck
  `4b59c347-0174-42fd-9118-e0919a48e2c1`, check de formatação dos
  arquivos alterados `71d0957d-fd8e-4809-8d6f-bfef3425658a`.
  Aguardando resultados. A suíte root verde de `1218589` não exercita os
  arquivos API/Flow modificados na recuperação.

## Handoff final — validações verdes

`6c48439d17b0fdb58575a59db1d5e175d832d909` é o SHA final de código.
**340 API + 23 Flow = 363/363 PASS**, typecheck recursivo PASS, formatação
Prettier check PASS, no Runner isolado. Teste SQLite de reclaim CAS passou.
Na suíte geral anterior (`1218589`), **666 PASS, 2 skipped, 0 falhas**;
não houve mudanças em pacotes exercitados pela suíte root depois desse SHA.
Nenhuma dependência nova.

### Entrega e fronteiras

- Flow: control plane durável via MCP/REST, gate/publish/verify
  separados, política opt-in de confirmação de entrega, deadlines e
  cancelamento, diagnóstico, recuperação segura da preparação e logs
  estruturados sem conteúdo do commit.
- Execution Reliability: leases/heartbeat, timeout, recuperação
  conservadora e testes existentes preservados.
- Prisma: paridade do Host Agent, captura/registry/drift por sessão,
  batches, catálogo REST e integração simulada verificadas.
- Pendências que não são certificadas por testes isolados: aceite incerto
  do Hatchet sem runId exige comprovação externa, logs/retry da engine não
  são expostos sem contrato seguro, coleta de telemetria/alertas real
  requer configuração externa, capture real e smoke de runtime pendentes.
- Agente de infraestrutura: revisar `deploy/flow/README.md`, migrar D1
  0014, configurar tokens/audiências e verificar o release no ambiente
  descartável. Não ativar política de entrega enquanto não houver
  workflow de branch autorizado e prova real. Integração na main,
  deploy, provisionamento e captura real não foram executados.
