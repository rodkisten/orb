# 🪐 ORBrowser

Persistent Google Chrome Stable in an isolated Docker container. Desktop: Xvfb + Openbox; remote UI: x11vnc + noVNC. No Chrome remote debugging port or Docker socket is published.

## Safety

- Chrome runs under UID 10001 without the `--no-sandbox` flag. A restrictive seccomp profile based on [Playwright's Docker profile](https://github.com/microsoft/playwright/blob/main/utils/docker/seccomp_profile.json) (Apache-2.0) permits Chrome's namespace creation syscalls without granting `SYS_ADMIN` or disabling Docker's default-deny syscall policy. Docker removes all capabilities except `SYS_CHROOT` for the Chrome namespace sandbox; the seccomp rule for `chroot` remains capability-scoped. Verify `chrome://sandbox` on the host before release.
- Ubuntu 23.10+ AppArmor or kernel settings can still prohibit unprivileged user namespaces. Do not disable those restrictions globally. Require a host-specific, reviewed userns allowance or keep the browser disabled. CI's container smoke test intentionally fails closed when Chrome cannot start sandboxed.
- Only `127.0.0.1:6080` is published on the VPS. Protect any Cloudflare Tunnel ingress with **Cloudflare Access** before adding a hostname.
- The VNC password must be generated locally, never stored in Git, and readable by container UID 10001. Avoid world-readable password files.
- Persistent profiles may contain passwords/cookies. Backups and logs must not export raw profiles, and no automation should interfere with manual authentication.
- The browser is not an arbitrary code execution gateway. Container management is restricted to trusted Host Agent recipes.
- No swap, firewall, Cloudflare zone or VPS services are modified by this PR.

## First installation after review

1. Confirm `docker compose version`, system architecture and free memory.
2. Install host `x11vnc` if needed and run `bash browser/scripts/prepare-vnc.sh` interactively.
3. Grant read access to container UID 10001 on `browser/secrets/vnc.pass` using the host's preferred restricted ACL mechanism.
4. From `browser/`, run `docker compose config --quiet`, then `docker compose build`.
5. Run `docker compose up -d`; inspect `docker compose ps`, `docker compose logs` and validate Chrome sandbox / processes.
6. Connect with an SSH local port forward for 6080, open `http://localhost:6080/vnc.html` and authenticate.
7. Only after Cloudflare Access is provisioned and verified, set up a private Tunnel ingress.

## Proteção do perfil durante upgrades

O container utiliza hostname fixo `orbrowser`, mesmo após novos deploys. O Supervisor aguarda até 35 segundos para o Chrome encerrar e o Docker concede 45 segundos antes de forçar o término. O script de saúde não remove arquivos `Singleton*` do perfil, nem altera cookies, extensões ou configurações. Ele confere o processo principal e sinaliza uma trava que aponta para outro hostname. A primeira recriação com o novo hostname poderá exigir um desbloqueio manual adicional do perfil associado ao hostname antigo; depois disso, o hostname constante evita repetir o problema nas próximas recriações.

Nunca limpe locks automaticamente durante o boot: uma instância viva deve ser diferenciada de uma trava órfã antes de qualquer intervenção. Não use `down --volumes` no host.

## Diagnóstico de inicialização

O Supervisor utiliza `/home/browser/orbrowser.conf` pertencente ao UID 10001, e gerencia comandos diretos sem interpolar `sh -c` no arquivo INI. O Dockerfile verifica que o arquivo pode ser lido antes de publicar a imagem. Após subir o container, `browser-health` precisa indicar `running` e `healthy`, não apenas o sucesso do comando Compose. Em caso de `restarting`, consulte `browser-logs` e não exponha o serviço pela internet.

A receita `browser-start` exige a conclusão do healthcheck, e `browser-health` retorna erro para containers `restarting`, `starting` ou `unhealthy`. O workflow `🧪 ORBrowser · Container smoke` constrói e inicializa a imagem em um runner descartável, gera uma senha VNC temporária e exige estado `running` + `healthy`. Os recursos, volumes e credenciais são eliminados ao final do teste. Não executa na VPS pessoal.

## ORBrowser desktop UI

The React mobile-first client is built during the multi-stage Docker image build and served at `/desktop/` by the same local websockify listener as legacy `/vnc.html`, on port 6080. The VNC WebSocket remains `/websockify`, same-origin behind the existing Cloudflare Access application. There is no second listener, no public CDP port, and no VNC password persistence.

The legacy `/vnc.html` route remains as a safe fallback. Deploy only after the smoke test validates both HTTP paths and confirms WebSocket authentication, while preserving named Docker volumes. Cloudflare Tunnel configuration is not modified.

## Browser automation follow-up

No CDP network endpoint is exposed. Playwright control requires a local authenticated broker in the same isolation boundary or a socket-based control channel, bounded commands, explicit manual takeover and redacted output. Do not attach Playwright directly to the public noVNC endpoint.
