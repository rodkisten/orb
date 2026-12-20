/** Framework-independent OPP completion handler for native Node CLIs. */
export interface CompletionRequest {
  protocol: 1;
  method: "complete";
  args: string[];
  cursor: number;
  prefix: string;
}
export interface CompletionItem {
  value: string;
  description?: string;
  kind?: string;
}
export async function handleCompletion(
  provider: (
    request: CompletionRequest,
  ) => CompletionItem[] | Promise<CompletionItem[]>,
  args = process.argv.slice(2),
): Promise<boolean> {
  if (args.length !== 2 || args[0] !== "__orb" || args[1] !== "complete")
    return false;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    const bytes = Buffer.from(chunk);
    size += bytes.length;
    if (size > 65536) throw new Error("Completion request too large");
    chunks.push(bytes);
  }
  const request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (
    request?.protocol !== 1 ||
    request.method !== "complete" ||
    !Array.isArray(request.args) ||
    !request.args.every((v: unknown) => typeof v === "string") ||
    !Number.isSafeInteger(request.cursor) ||
    request.cursor < 0 ||
    request.cursor > request.args.length ||
    typeof request.prefix !== "string"
  )
    throw new Error("Invalid completion request");
  const items = (await provider(request)).slice(0, 100);
  const output = JSON.stringify({ items }) + "\n";
  if (Buffer.byteLength(output) > 65536)
    throw new Error("Completion response too large");
  process.stdout.write(output);
  return true;
}
