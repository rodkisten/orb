import { useNavigate, useSearch } from "@tanstack/react-router";
import { FileIntelligenceExplorer } from "../modules/file-intelligence";
export function FileIntelligencePage() {
  const value = useSearch({ from: "/files" });
  const navigate = useNavigate({ from: "/files" });
  return (
    <FileIntelligenceExplorer
      value={value}
      onChange={(search) => void navigate({ search, replace: true })}
    />
  );
}
