import { useQuery } from "@tanstack/react-query";
export function FileBranches({
  repo,
  revision,
  onSelect,
}: {
  repo: string;
  revision: string;
  onSelect: (ref: string) => void;
}) {
  const query = useQuery({
    queryKey: ["ide-branches", repo],
    enabled: /^[\w.-]+\/[\w.-]+$/.test(repo),
    staleTime: 30000,
    queryFn: async ({ signal }) => {
      const names: string[] = [];
      for (let page = 1; page <= 20; page++) {
        const response = await fetch(
          "/v1/github/" + repo + "/branches?limit=100&page=" + page,
          {
            signal,
            credentials: "same-origin",
            redirect: "error",
          },
        );
        if (!response.ok) throw Error("Branches HTTP " + response.status);
        const body = await response.json();
        if (!Array.isArray(body.data)) throw Error("Invalid branches response");
        for (const row of body.data)
          if (typeof row.name === "string") names.push(row.name);
        if (!body.hasNext) return { names, partial: false };
      }
      return { names, partial: true };
    },
  });
  return (
    <div className="min-w-0 max-w-[40%]">
      <select
        aria-label="Working branch"
        className="max-w-full !border-0 !bg-transparent !p-1 text-base"
        value={revision}
        onChange={(e) => onSelect(e.target.value)}
      >
        {[...new Set([revision, ...(query.data?.names ?? [])])].map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      {query.isError && (
        <span className="text-xs text-destructive" title={query.error.message}>
          Branches unavailable
        </span>
      )}
      {query.data?.partial && <span className="text-xs">Partial list</span>}
    </div>
  );
}
