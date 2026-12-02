// Shared between the MCP Worker and the VPS Host Agent.
export const LEGACY_EXECUTABLES = Object.freeze([
  "node",
  "python3",
  "bash",
  "zsh",
  "cargo",
  "rustc",
  "go",
  "npm",
  "pnpm",
]);

export const INSPECTION_EXECUTABLES = Object.freeze([
  "ls",
  "pwd",
  "tree",
  "cat",
  "head",
  "tail",
  "stat",
  "file",
  "wc",
  "rg",
  "grep",
  "sort",
  "uniq",
  "cut",
  "diff",
  "uname",
  "uptime",
  "df",
  "du",
  "free",
  "ps",
]);

export const HOST_EXECUTABLES = Object.freeze([
  ...LEGACY_EXECUTABLES,
  ...INSPECTION_EXECUTABLES,
]);

const legacy = new Set(LEGACY_EXECUTABLES);
const inspection = new Set(INSPECTION_EXECUTABLES);

// New inspection commands use a conservative, explicitly audited grammar.
// More complex commands such as find and jq need dedicated argument validation.
const flags = Object.freeze({
  ls: new Set([
    "-a",
    "-l",
    "-h",
    "-la",
    "-al",
    "-lah",
    "-lha",
    "-1",
    "--all",
    "--long",
    "--human-readable",
  ]),
  pwd: new Set(["-L", "-P"]),
  tree: new Set(["-a", "-d", "--dirsfirst", "--noreport"]),
  cat: new Set(["-n", "-b", "-s", "-A"]),
  head: new Set(["-q", "-v"]),
  tail: new Set(["-q", "-v"]),
  stat: new Set([]),
  file: new Set(["-b", "-i", "--mime-type"]),
  wc: new Set(["-l", "-w", "-c"]),
  rg: new Set([
    "-n",
    "-i",
    "-l",
    "-c",
    "-F",
    "-S",
    "--files",
    "--hidden",
    "--no-ignore",
  ]),
  grep: new Set(["-n", "-i", "-l", "-c", "-F", "-E"]),
  sort: new Set(["-r", "-n", "-u"]),
  uniq: new Set(["-c", "-d", "-u"]),
  cut: new Set([]),
  diff: new Set(["-u", "-q", "-w"]),
  uname: new Set(["-a", "-s", "-r", "-m"]),
  uptime: new Set(["-p", "-s"]),
  df: new Set(["-h", "-T"]),
  du: new Set(["-h", "-s", "-sh"]),
  free: new Set(["-h", "-m"]),
  ps: new Set(["-e", "-f", "-ef", "-u"]),
});

const noPositional = new Set(["pwd", "uname", "uptime", "free", "ps"]);
const noPattern = new Set(["rg", "grep", "cut", "stat", "tree"]);

// Positional arguments may only name relative paths inside the checkout.
function safePath(value) {
  return (
    !value.startsWith("/") &&
    !value.startsWith("~") &&
    !value.includes("\\") &&
    value.split("/").every((part) => part !== "..")
  );
}

export function validateHostExecArgv(argv) {
  if (!Array.isArray(argv) || argv.length === 0 || argv.length > 64)
    return false;
  if (
    argv.some(
      (a) =>
        typeof a !== "string" ||
        a.length === 0 ||
        new TextEncoder().encode(a).length > 2048 ||
        /[\x00-\x1f\x7f]/.test(a),
    )
  )
    return false;
  const [executable, ...args] = argv;
  if (legacy.has(executable)) return true;
  if (!inspection.has(executable)) return false;
  if (args.length > 2) return false;
  return args.every((arg) => {
    if (arg.startsWith("-")) return flags[executable].has(arg);
    return (
      !noPositional.has(executable) &&
      !noPattern.has(executable) &&
      safePath(arg)
    );
  });
}
