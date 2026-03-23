export interface ItgcAnalysisLauncherDefinition {
  clientFolderUrl?: string;

  selectedAnalyses?: string[];

  lastRunId?: string;
}

export const DEFAULT_ANALYSES: string[] = [
  "SA-Role",
  "SA-User",
  "SOD-Role",
  "SOD-User",
];
