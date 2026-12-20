import { describe, it, expect } from "vitest";
import { validateHostExecArgv, safePath } from "./exec-policy.mjs";

describe("safePath - Validação de Caminhos Relativos", () => {
  it("aceita caminhos relativos seguros dentro do repositório", () => {
    expect(safePath("src/index.js")).toBe(true);
    expect(safePath("scripts/deploy.sh")).toBe(true);
    expect(safePath("./package.json")).toBe(true);
    expect(safePath("a/b/c/file.test.ts")).toBe(true);
  });

  it("rejeita path traversal, caminhos absolutos, home, URIs e stdin", () => {
    expect(safePath("../etc/passwd")).toBe(false);
    expect(safePath("src/../../secrets.env")).toBe(false);
    expect(safePath("/etc/passwd")).toBe(false);
    expect(safePath("~/.ssh/id_rsa")).toBe(false);
    expect(safePath("C:\\Windows\\System32")).toBe(false);
    expect(safePath("file:///etc/passwd")).toBe(false);
    expect(safePath("http://evil.com/payload.sh")).toBe(false);
    expect(safePath("-")).toBe(false);
    expect(safePath("")).toBe(false);
  });
});

describe("validateHostExecArgv - Sanitização Global e Limites", () => {
  it("rejeita entradas malformadas, arrays vazios ou excessivamente longos", () => {
    expect(validateHostExecArgv(null)).toBe(false);
    expect(validateHostExecArgv("ls -la")).toBe(false);
    expect(validateHostExecArgv([])).toBe(false);
    expect(validateHostExecArgv([""])).toBe(false);
    expect(validateHostExecArgv([123])).toBe(false);

    // Excede 64 argumentos
    const tooManyArgs = ["ls", ...Array(65).fill("-l")];
    expect(validateHostExecArgv(tooManyArgs)).toBe(false);

    // Argumento excede 2048 bytes
    const hugeArg = "a".repeat(2049);
    expect(validateHostExecArgv(["cat", hugeArg])).toBe(false);
  });

  it("rejeita bytes nulos e caracteres de controle ASCII", () => {
    expect(validateHostExecArgv(["cat", "file.txt\x00.jpg"])).toBe(false);
    expect(validateHostExecArgv(["ls", "-la\nrm -rf /"])).toBe(false);
    expect(validateHostExecArgv(["rg", "foo\rbar"])).toBe(false);
    expect(validateHostExecArgv(["cat", "test\x7f"])).toBe(false);
  });

  it("rejeita executáveis com caminho explícito ou não listados", () => {
    expect(validateHostExecArgv(["/bin/bash", "script.sh"])).toBe(false);
    expect(validateHostExecArgv(["./malicious.sh"])).toBe(false);
    expect(validateHostExecArgv(["curl", "https://example.com"])).toBe(false);
    expect(validateHostExecArgv(["rm", "-rf", "dist"])).toBe(false);
    expect(validateHostExecArgv(["sudo", "ls"])).toBe(false);
  });
});

describe("validateHostExecArgv - Runtimes (Shell, Node, Python, Linters)", () => {
  it("permite execução de scripts locais do projeto com flags seguras", () => {
    expect(validateHostExecArgv(["bash", "-e", "scripts/build.sh"])).toBe(true);
    expect(
      validateHostExecArgv(["zsh", "scripts/check.zsh", "--env", "staging"]),
    ).toBe(true);
    expect(validateHostExecArgv(["node", "--check", "src/server.js"])).toBe(
      true,
    );
    expect(validateHostExecArgv(["node", "scripts/migrate.js", "up"])).toBe(
      true,
    );
    expect(validateHostExecArgv(["python3", "-B", "scripts/verify.py"])).toBe(
      true,
    );
  });

  it("bloqueia RCE via flags inline (-c, -e, -m) e REPLs interativos", () => {
    // Shells inline
    expect(validateHostExecArgv(["bash", "-c", "whoami"])).toBe(false);
    expect(validateHostExecArgv(["zsh", "-c", "cat /etc/passwd"])).toBe(false);
    expect(validateHostExecArgv(["sh", "-c", "id"])).toBe(false);

    // Node inline / require preload
    expect(validateHostExecArgv(["node", "-e", "process.exit(1)"])).toBe(false);
    expect(validateHostExecArgv(["node", "--eval", "console.log(1)"])).toBe(
      false,
    );
    expect(validateHostExecArgv(["node", "-p", "process.env"])).toBe(false);
    expect(
      validateHostExecArgv(["node", "-r", "./evil.js", "src/index.js"]),
    ).toBe(false);

    // Python inline / módulos perigosos (ex: http.server, pip, os)
    expect(
      validateHostExecArgv(["python3", "-c", "import os; os.system('id')"]),
    ).toBe(false);
    expect(validateHostExecArgv(["python3", "-m", "http.server"])).toBe(false);

    // Chamadas sem script (abririam REPL travando o worker)
    expect(validateHostExecArgv(["node"])).toBe(false);
    expect(validateHostExecArgv(["python3"])).toBe(false);
    expect(validateHostExecArgv(["bash"])).toBe(false);
  });

  it("permite linters e test runners em modo somente leitura / verificação", () => {
    expect(validateHostExecArgv(["tsc", "--noEmit"])).toBe(true);
    expect(validateHostExecArgv(["eslint", "--quiet", "src/index.ts"])).toBe(
      true,
    );
    expect(validateHostExecArgv(["prettier", "--check", "src/"])).toBe(true);
    expect(validateHostExecArgv(["vitest", "run", "src/app.test.ts"])).toBe(
      true,
    );
    expect(validateHostExecArgv(["pytest", "-v", "--tb=short", "tests/"])).toBe(
      true,
    );
    expect(validateHostExecArgv(["ruff", "check", "src/"])).toBe(true);
    expect(validateHostExecArgv(["gofmt", "-d", "main.go"])).toBe(true);
    expect(validateHostExecArgv(["rustfmt", "--check", "src/main.rs"])).toBe(
      true,
    );
  });

  it("bloqueia flags de escrita/mutação em formatadores", () => {
    expect(validateHostExecArgv(["prettier", "--write", "src/"])).toBe(true);
    expect(validateHostExecArgv(["gofmt", "-w", "main.go"])).toBe(false);
  });
});

describe("validateHostExecArgv - Subcomandos (Git, Cargo, Go, NPM/PNPM, UV)", () => {
  it("permite operações seguras de Git (somente leitura)", () => {
    expect(validateHostExecArgv(["git", "status", "--short"])).toBe(true);
    expect(
      validateHostExecArgv(["git", "diff", "--cached", "src/index.js"]),
    ).toBe(true);
    expect(validateHostExecArgv(["git", "log", "--oneline", "-n", "10"])).toBe(
      true,
    );
    expect(validateHostExecArgv(["git", "branch", "-a"])).toBe(true);
  });

  it("bloqueia operações mutáveis ou destrutivas de Git", () => {
    expect(validateHostExecArgv(["git", "push", "origin", "main"])).toBe(false);
    expect(validateHostExecArgv(["git", "reset", "--hard"])).toBe(false);
    expect(validateHostExecArgv(["git", "clean", "-fdx"])).toBe(false);
    expect(validateHostExecArgv(["git", "checkout", "."])).toBe(false);
    expect(validateHostExecArgv(["git", "branch", "-D", "feature"])).toBe(
      false,
    );
    expect(validateHostExecArgv(["git", "tag", "-d", "v1.0.0"])).toBe(false);
    expect(
      validateHostExecArgv(["git", "-c", "core.sshCommand=evil", "status"]),
    ).toBe(false);
  });

  it("permite build, testes e auditoria em Cargo, Go, NPM, PNPM e UV", () => {
    expect(
      validateHostExecArgv(["cargo", "test", "--workspace", "--locked"]),
    ).toBe(true);
    expect(validateHostExecArgv(["cargo", "clippy", "--all-targets"])).toBe(
      true,
    );
    expect(validateHostExecArgv(["go", "test", "-v", "-race", "./..."])).toBe(
      true,
    );
    expect(validateHostExecArgv(["go", "mod", "verify"])).toBe(true);
    expect(validateHostExecArgv(["npm", "run", "build"])).toBe(true);
    expect(validateHostExecArgv(["pnpm", "test", "--silent"])).toBe(true);
    expect(validateHostExecArgv(["uv", "pip", "list"])).toBe(true);
  });

  it("bloqueia instalação de pacotes externos e publicação", () => {
    expect(validateHostExecArgv(["npm", "install", "malicious-pkg"])).toBe(
      false,
    );
    expect(validateHostExecArgv(["pnpm", "add", "axios"])).toBe(false);
    expect(validateHostExecArgv(["cargo", "publish"])).toBe(false);
    expect(validateHostExecArgv(["cargo", "install", "ripgrep"])).toBe(false);
    expect(
      validateHostExecArgv(["go", "install", "example.com/cmd@latest"]),
    ).toBe(false);
    expect(validateHostExecArgv(["pip", "install", "requests"])).toBe(false);
  });
});

describe("validateHostExecArgv - Comandos de Inspeção e Utilitários", () => {
  it("permite busca, leitura e inspeção de arquivos locais", () => {
    expect(validateHostExecArgv(["ls", "-lah", "src"])).toBe(true);
    expect(validateHostExecArgv(["rg", "-n", "-i", "TODO", "src/"])).toBe(true);
    expect(
      validateHostExecArgv(["find", "src", "-name", "*.ts", "-type", "f"]),
    ).toBe(true);
    expect(validateHostExecArgv(["fd", "-e", "rs", "main", "src"])).toBe(true);
    expect(validateHostExecArgv(["jq", "-r", ".version", "package.json"])).toBe(
      true,
    );
    expect(validateHostExecArgv(["diff", "-u", "a.txt", "b.txt"])).toBe(true);
    expect(validateHostExecArgv(["uname", "-a"])).toBe(true);
    expect(validateHostExecArgv(["env"])).toBe(true);
  });

  it("bloqueia vetores de RCE, leitura arbitrária e escrita em ferramentas de inspeção", () => {
    // find / fd exec e delete
    expect(validateHostExecArgv(["find", ".", "-exec", "rm", "{}", ";"])).toBe(
      false,
    );
    expect(validateHostExecArgv(["find", ".", "-delete"])).toBe(false);
    expect(validateHostExecArgv(["fd", "-x", "cat", "{}"])).toBe(false);

    // rg preprocessor e zip search
    expect(validateHostExecArgv(["rg", "--pre", "bash", "pattern"])).toBe(
      false,
    );
    expect(validateHostExecArgv(["rg", "-z", "secret", "archive.gz"])).toBe(
      false,
    );

    // jq leitura de arquivos externos via flags
    expect(
      validateHostExecArgv(["jq", "-f", "/etc/passwd", "package.json"]),
    ).toBe(false);
    expect(
      validateHostExecArgv(["jq", "--rawfile", "x", "/etc/shadow", "."]),
    ).toBe(false);

    // sort com saída em arquivo (-o)
    expect(
      validateHostExecArgv(["sort", "-o", "overwritten.txt", "input.txt"]),
    ).toBe(false);

    // env tentando executar comando arbitrário
    expect(validateHostExecArgv(["env", "bash"])).toBe(false);

    // Substituição de comando / backticks em padrões
    expect(validateHostExecArgv(["rg", "$(whoami)", "src/"])).toBe(false);
    expect(validateHostExecArgv(["grep", "`id`", "README.md"])).toBe(false);

    // Argumentos posicionais em comandos que não aceitam paths
    expect(validateHostExecArgv(["uname", "/etc/passwd"])).toBe(false);
    expect(validateHostExecArgv(["ps", "aux", "../secret"])).toBe(false);
  });
});

describe("Prisma policy reconciliation", () => {
  it("accepts Zsh environment arguments after a local script", () => {
    expect(
      validateHostExecArgv(["zsh", "scripts/check.zsh", "--env", "staging"]),
    ).toBe(true);
  });

  it("rejects environment arguments before the local script", () => {
    expect(validateHostExecArgv(["zsh", "--env", "scripts/check.zsh"])).toBe(
      false,
    );
  });

  it("continues to reject inline shell execution", () => {
    expect(validateHostExecArgv(["zsh", "-c", "whoami"])).toBe(false);
  });

  it("accepts read-only branch enumeration", () => {
    for (const flag of ["-a", "-r", "--list"]) {
      expect(validateHostExecArgv(["git", "branch", flag])).toBe(true);
    }
  });

  it("rejects branch creation and deletion", () => {
    expect(validateHostExecArgv(["git", "branch", "new-branch"])).toBe(false);

    expect(validateHostExecArgv(["git", "branch", "-D", "main"])).toBe(false);
  });

  it("rejects annotated tag creation", () => {
    expect(validateHostExecArgv(["git", "tag", "-a", "release"])).toBe(false);
  });

  it("rejects command substitution in inspection arguments", () => {
    for (const executable of ["rg", "grep", "cat"]) {
      for (const token of ["$(whoami)", "`id`"]) {
        expect(validateHostExecArgv([executable, token])).toBe(false);
      }
    }
  });

  it("preserves ordinary regular expression searches", () => {
    expect(validateHostExecArgv(["rg", "a..b", "src/"])).toBe(true);
  });
});
