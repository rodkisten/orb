# Orb MCP na VPS

O serviço systemd `orb-mcp` roda como usuário dedicado e atende Streamable HTTP em `http://127.0.0.1:8788/mcp`. O Worker em `api.orb.migos.club` tem autenticação e deploy próprios. O runner Docker usa a porta 8789 e o Host Agent existente usa a 8790 como serviço de usuário de `rod`. O MCP nativo registra ferramentas de leitura GitHub. O Worker expõe as ferramentas do Host Agent e seu conjunto de receitas autorizadas. Consulte [o runbook do Host Agent](host-agent.md).

## Infisical e permissões

Use o projeto Orb (`29b995b4-85d7-4afc-9913-6480500f9a5a`), ambiente `prod`, pasta `/orb`. O runtime consulta `http://127.0.0.1:8093`. O painel continua em `https://secrets-kvm.migos.club` atrás do Access.

O endpoint público passa pelo Cloudflare Access e pode responder 302 para login antes de alcançar o Infisical. Não use o hostname público para automações hospedadas na mesma VPS. Um profile humano autenticado no hostname público também não deve ser reutilizado contra o loopback: profiles são vinculados à instância/origin onde foram criados. Serviços devem usar Universal Auth da Machine Identity.

- `orb-vps` precisa de leitura de secrets em `prod/orb`. Restrinja a política à pasta exata e verifique que uma consulta à raiz recebe 403. Prefira Universal Auth, com client secret rotacionado separadamente.
- `orb-bootstrap` precisa ler e criar secrets em `prod/orb` durante a janela de provisionamento. Revogue o acesso temporário após validar o MCP. Se a política do Access for compartilhada, retire a regra dedicada ao token temporário e preserve os demais seletores e o acesso humano. Evite app Access separado para `secrets-kvm.migos.club/api`.
- O GitHub App precisa de acesso aos repositórios explicitamente permitidos. As ferramentas de histórico usam leitura de conteúdo, metadados, PRs e issues. Mantenha a instalação e a allowlist restritas aos repositórios autorizados.

## Provisionamento

1. Prepare a pasta e cadastre `ORB_CI_REPOSITORIES` como lista de `owner/repo` separada por vírgulas, `ORB_VPS_PORT=8788` e `ORB_VPS_SECRET_PROVIDER=infisical`.
2. Configure o ambiente GitHub `infisical-bootstrap` com os quatro secrets de Universal Auth e Cloudflare Access e com as variáveis de URL e ID do projeto. Use a chave do GitHub App no secret de repositório `ORB_GITHUB_APP_PRIVATE_KEY` e os IDs nas variáveis `ORB_GITHUB_APP_ID` e `ORB_GITHUB_APP_INSTALLATION_ID`.
3. Execute o workflow abaixo. Ele cria os três secrets do App e gera `ORB_VPS_MCP_TOKEN` aleatório. Uma nova execução preserva secrets existentes. A execução [46477225686](https://github.com/rodkisten/orb/actions/runs/46477225686) criou os quatro secrets.
4. Configure `/etc/orb-mcp.env` com modo 0600 e dono root. Use `ORB_VPS_SECRET_PROVIDER=infisical`, `INFISICAL_PROJECT_ID`, `INFISICAL_ENV=prod`, `INFISICAL_SECRET_PATH=/orb` e `INFISICAL_API_URL=http://127.0.0.1:8093`. Forneça `INFISICAL_CLIENT_ID` e `INFISICAL_CLIENT_SECRET` de `orb-vps` por meio seguro. O modo de compatibilidade aceita `INFISICAL_TOKEN`. Um token fixo precisa ser substituído antes da expiração. O provedor carrega os valores em memória a cada inicialização, sem CLI, imports ou recursão. Após mudar valores no Infisical, reinicie o serviço e execute o smoke.
5. Instale Node >=22.13 confiável em `/opt/orb-mcp-runtime/bin/node` e tenha pnpm na versão do `packageManager` disponível ao usuário de deploy. Instale git, tar, Bash, curl e systemd. A instalação do pnpm e a verificação do código ocorrem como usuário de deploy.
6. Do checkout limpo e sincronizado, execute os comandos de instalação abaixo. Os releases pertencem a root em `/opt/orb-mcp/releases/<sha>`. O link `/opt/orb-mcp/current` seleciona o release. O checkout em `/opt/orb` pode continuar servindo ao runner.

```bash
# Cria exclusivamente as credenciais ausentes no Infisical.
gh workflow run infisical-bootstrap.yml --ref main -f provision=true
# Testa, publica o release e instala a unidade verificada.
bash vps/deploy/provision.sh
# Ativa a unidade e configura sua inicialização no boot.
sudo systemctl enable --now orb-mcp
# Verifica autenticação, descoberta e uma leitura real do GitHub.
sudo bash /opt/orb-mcp/current/vps/deploy/smoke.sh
```

O modo legado `environment` lê as variáveis GitHub, a allowlist e o bearer de `/etc/orb-mcp.env`. Ambos os modos aceitam `ORB_CI_READ_TOKEN` como fallback do GitHub App. O bearer MCP precisa ter pelo menos 32 bytes.

## Atualização, rollback e recuperação

```bash
# Avança a main sem reescrever histórico e testa o commit antes da publicação.
git pull --ff-only origin main
bash vps/deploy/update.sh
# Confirma o estado, a ativação no boot e o release publicado.
systemctl is-active orb-mcp
systemctl is-enabled orb-mcp
readlink /opt/orb-mcp/current
# Consulta apenas os registros deste serviço.
sudo journalctl -u orb-mcp -n 50 --no-pager
# Executa a validação autenticada completa.
sudo bash /opt/orb-mcp/current/vps/deploy/smoke.sh
```

O update serializa a troca do link e restaura o release anterior se o teste autenticado falhar. Para rollback manual, use `sudo bash /opt/orb-mcp/current/vps/deploy/switch-release.sh /opt/orb-mcp/releases/<sha> <sha>`. Para atualizar a unidade, rode `install.sh` do release corrente e reinicie `orb-mcp`. Use `ORB_VPS_HEALTH_PORT` no ambiente privilegiado do switch se mudar a porta. O smoke pressupõe que `rodkisten/orb` está na allowlist.

Depois de um reboot, confirme o Infisical local e o estado da unidade, depois rode o smoke. O cliente limita cada requisição ao Infisical a cinco segundos, com até três tentativas para falhas de conexão, 429 e 5xx. HTTP 401/403 exige verificar credencial, escopo e associação da identidade ao projeto. `GitHub credentials unavailable` no startup identifica variáveis ausentes. Se a ferramenta retornar esse erro após startup, confira o modo de autenticação nos logs, o PEM, os IDs e a instalação GitHub App. `/health` mede disponibilidade HTTP. Use o smoke para testar a cadeia completa.

## Incidente 2026-12-01

A investigação do conector confirmou que o container `rod-infisical` publica `8080/tcp` apenas em `127.0.0.1:8093`, com health local HTTP 200 e sem redirect. O Host Agent passou a expor somente metadados sanitizados dessa topologia em `/info`.

O mesmo incidente revelou uma mistura entre credenciais do GitHub App `ploocky` e o Installation ID do Orbot. O GitHub do Orb foi recuperado após sincronizar o trio completo do Orbot no environment `production` e redeployar a API.

Detalhes, evidências e comandos de recuperação: [runbook Orbot/Infisical](runbooks/orbot-infisical-recovery-2026-12-01.md).

## Sincronização automática com o Host Agent

Depois que o Host Agent com o endpoint de provisionamento estiver publicado, execute:

```bash
gh workflow run sync-host-infisical.yml --repo rodkisten/orb --ref main
```

O workflow não transporta os valores por outputs, artifacts ou logs. O job `infisical-bootstrap` lê os secrets em seu próprio escopo, usa o Orbot para gravar as duas credenciais de Machine Identity no environment `production`, e somente então o job `production` envia as credenciais ao Host Agent por Cloudflare Access + Bearer.

O Host Agent valida Universal Auth e leitura real de `prod/orb` antes de persistir. Em caso de falha, o arquivo atual permanece inalterado.

### Recovery de credenciais Universal Auth expiradas

Se `sync-host-infisical.yml` falhar com `Infisical authentication HTTP 401` antes do job de provisionamento, as credenciais armazenadas no environment `infisical-bootstrap` não são mais válidas.

A VPS mantém uma segunda cópia operacional para o MCP nativo em `/etc/orb-mcp.env`. Use a ponte root-safe versionada:

```bash
cd ~/code/orb
git pull --ff-only origin main
sudo bash deploy/host-agent/recover-infisical-identity.sh
```

Ela valida a identidade e a leitura de `prod/orb` antes de alterar o Host Agent, possui rollback e repara os secrets do GitHub quando o `gh` do usuário `rod` está autenticado. O script nunca imprime Client ID, Client Secret ou access token.


### O EnvironmentFile pode usar token em vez de Universal Auth

`/etc/orb-mcp.env` não precisa conter `INFISICAL_CLIENT_ID` e `INFISICAL_CLIENT_SECRET` quando o MCP nativo está usando o modo compatível `INFISICAL_TOKEN`.

O recovery detecta automaticamente os dois formatos. Se Universal Auth estiver completo e válido, ele é preferido. Se estiver ausente ou rejeitado e houver `INFISICAL_TOKEN`, o token é validado contra `http://127.0.0.1:8093` e usado como fallback.

O Host Agent persiste somente o modo validado. Ao trocar para token, remove Client ID/Secret antigos do env do Host Agent; ao trocar para Universal Auth, remove o token antigo. O arquivo continua 0600 e a troca continua atômica.
