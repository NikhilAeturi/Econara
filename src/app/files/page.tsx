import React from "react";
import UnifiedFilesExplorer from "@/components/files/UnifiedFilesExplorer";

export const dynamic = "force-dynamic";

export default function FilesPage() {
  return <UnifiedFilesExplorer scopeLevel="company" />;
}
