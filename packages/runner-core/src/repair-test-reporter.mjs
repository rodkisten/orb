/** Custom Node test reporter: newline-delimited diagnostic events. */
export default async function* repairTestReporter(events) {
  for await (const event of events) {
    if (event.type !== "test:fail") continue;

    const data = event.data;
    const error = data.details?.error;
    const cause = error?.cause;

    yield (
      JSON.stringify({
        engine: "node-test",
        rule: "test-failure",
        file: data.file ?? null,
        line: data.line ?? null,
        column: data.column ?? null,
        severity: "error",
        message: data.name,
        failureType: error?.failureType ?? null,
        assertion: cause?.message ?? error?.message ?? null,
        stack: (cause?.stack ?? error?.stack ?? "").slice(0, 8000),
        status: "pending",
      }) + "\n"
    );
  }
}
