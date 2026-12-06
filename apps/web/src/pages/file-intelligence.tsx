import { useNavigate, useSearch } from "@tanstack/react-router";
import { useWorkspace } from "../workspace/context";
import { FileIntelligenceExplorer } from "../modules/file-intelligence";
export function FileIntelligencePage() {
  const { repos } = useWorkspace();
  const value = useSearch({ from: "/files" });
  const navigate = useNavigate({ from: "/files" });
  return (
    <FileIntelligenceExplorer
      repositories={repos}
      value={value}
      onChange={(search) => void navigate({ search, replace: true })}
    />
  );
}
