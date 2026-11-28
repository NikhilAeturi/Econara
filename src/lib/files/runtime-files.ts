import { runtimeService } from "../runtime-service";
import type { UnifiedFileService } from "./file-service";
import { LocalManagedCASProvider } from "./providers/local-cas-provider";
import { IsomorphicGitRepoProvider } from "./providers/git-repo-provider";
import { resolveFilesDataDir } from "./store";

const globalForFiles = globalThis as unknown as {
  __econaraCasProvider?: LocalManagedCASProvider;
  __econaraGitProvider?: IsomorphicGitRepoProvider;
  __econaraFilesBaseDir?: string;
};

function syncProvidersForDir(baseDir: string): {
  casProvider: LocalManagedCASProvider;
  gitProvider: IsomorphicGitRepoProvider;
} {
  if (
    !globalForFiles.__econaraCasProvider ||
    !globalForFiles.__econaraGitProvider ||
    globalForFiles.__econaraFilesBaseDir !== baseDir
  ) {
    globalForFiles.__econaraCasProvider = new LocalManagedCASProvider({ baseDir });
    globalForFiles.__econaraGitProvider = new IsomorphicGitRepoProvider({ baseDir });
    globalForFiles.__econaraFilesBaseDir = baseDir;
  }
  return {
    casProvider: globalForFiles.__econaraCasProvider,
    gitProvider: globalForFiles.__econaraGitProvider,
  };
}

export function resetFileServiceCache(): void {
  globalForFiles.__econaraCasProvider = undefined;
  globalForFiles.__econaraGitProvider = undefined;
  globalForFiles.__econaraFilesBaseDir = undefined;
}

/**
 * Returns the singleton UnifiedFileService for a given tenant companyId,
 * wired to live Econara runtime engines (Ontology, Capabilities, BYOC, Contracts, Ledger, Identity).
 * Honors `ECONARA_FILES_DATA_DIR` > `ECONARA_DATA_DIR` > `ECONARA_STORAGE_DIR` >
 * `ECONARA_RUNTIME_STORAGE_DIR` > `ECONARA_FILES_DIR` > `.econara-data/files`.
 */
export function getFileService(companyId?: string): UnifiedFileService {
  const targetCompanyId = companyId || runtimeService.companyId;
  const currentBaseDir = resolveFilesDataDir();
  const { casProvider, gitProvider } = syncProvidersForDir(currentBaseDir);

  const service = runtimeService.getFileService(targetCompanyId);
  if (service.getBaseDir() !== currentBaseDir) {
    const syncOk = service.configureProvidersSync({
      baseDir: currentBaseDir,
      casProvider,
      gitProvider,
    });
    if (!syncOk) {
      void service.configureProviders({
        baseDir: currentBaseDir,
        casProvider,
        gitProvider,
      });
    }
  }
  return service;
}
