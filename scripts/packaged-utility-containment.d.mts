export interface PackagedUtilityContainmentSources {
  mainSource: string;
  workerSource: string;
}

export interface PackagedUtilityContainmentReport {
  assurance: 'inventory-and-executable-structure-admission';
  /** Recorded for reference only; admission does not depend on exact bytes. */
  identities: {
    main: { bytes: number; sha256: string };
    worker: { bytes: number; sha256: string };
  };
  analysisBoundary: {
    admission: 'fixed-inventory-plus-static-structure-and-reachability-of-the-main-supervisor-and-worker-listener';
    driftPolicy: 'changes-are-admitted-while-the-containment-structure-remains-present-and-reachable';
    semanticClaim: 'static-analysis-of-known-containment-paths-not-general-javascript-control-flow-or-runtime-behavior-proof';
    currentAsarRuntimeEvidence: 'unearned';
  };
}

export interface PackagedUtilityContainmentAdversarialReport {
  assurance: 'executable-structure-drift-controls';
  rejectionBoundary: 'unsafe-containment-mutations-rejected-by-structure-and-reachability-analysis';
  semanticClaim: 'static-analysis-of-known-containment-paths-not-general-javascript-interpretation';
  reachabilityNegativeCasesPerChunk: readonly string[];
  reachabilityNegativeMainCases: readonly string[];
  reachabilityNegativeWorkerCases: readonly string[];
  reachabilityChunks: readonly ['main', 'worker'];
  structuralNegativeCases: readonly string[];
  harmlessChangesAccepted: readonly string[];
  /** Harmful controls the static analysis accepted; always a subset of KNOWN_STATIC_ANALYSIS_GAPS. */
  knownStaticAnalysisGaps: readonly string[];
}

/** Harmful edits the static analysis is known not to detect. */
export const KNOWN_STATIC_ANALYSIS_GAPS: readonly string[];

export function findPackagedUtilityWorkerBundle(archiveFiles: string[]): string;

export function assertPackagedUtilityContainmentSources(
  input: PackagedUtilityContainmentSources,
): PackagedUtilityContainmentReport;

export function assertPackagedUtilityContainmentAdversarialControls(
  input: PackagedUtilityContainmentSources,
): PackagedUtilityContainmentAdversarialReport;
