import type { AscendFieldPrimitiveSpec } from "../doctor/ascendConfigSchemaKeys";
import type {
  AscendKnobSpec,
  KnobFindingSeverity,
  KnobFixAction,
  KnobSandboxContext,
  KnobSelectionMap,
  KnobVersionSupport,
} from "../knobs/types";
import type { AscendFamily, AscendTargetVersion } from "../rules/types";

/**
 * Production Ascend SoC profile taxonomy used across the unified parameter
 * catalog, Pareto solver, and hardware compatibility matrices.
 */
export type AscendSocProfile = "910B2/B3" | "A3" | "310P" | "950DT";

export const ALL_ASCEND_SOC_PROFILES: readonly AscendSocProfile[] = [
  "910B2/B3",
  "A3",
  "310P",
  "950DT",
] as const;

export const NPU_HIGH_END_SOCS: readonly AscendSocProfile[] = ["910B2/B3", "A3", "950DT"] as const;

export function socProfileToAscendFamily(soc: AscendSocProfile): AscendFamily {
  switch (soc) {
    case "910B2/B3":
      return "A2";
    case "A3":
      return "A3";
    case "310P":
      return "310P";
    case "950DT":
      return "A5";
  }
}

export function ascendFamilyToSocProfile(family: AscendFamily): AscendSocProfile {
  switch (family) {
    case "A2":
      return "910B2/B3";
    case "A3":
      return "A3";
    case "310P":
      return "310P";
    case "A5":
      return "950DT";
  }
}

export type UnifiedParamTargetVersion = AscendTargetVersion;

export const UNIFIED_PARAM_VERSIONS: readonly UnifiedParamTargetVersion[] = [
  "v0.30.0",
  "v0.32.0rc",
  "v0.34.0",
  "main",
] as const;

export type UnifiedParamOrigin =
  | "cli_flag"
  | "env_var"
  | "additional_config"
  | "kv_transfer_config"
  | "ec_transfer_config"
  | "derived_internal";

export type UnifiedParamVersionSupport = KnobVersionSupport;

export type UnifiedParamDefaultValue = string | number | boolean | null;

export interface UnifiedCouplingEvalContext {
  readonly version: UnifiedParamTargetVersion;
  readonly soc: AscendFamily;
  readonly modelKind: KnobSandboxContext["modelKind"];
  readonly graphMode: KnobSandboxContext["graphMode"];
  readonly tpSize: number;
  readonly dpSize: number;
  readonly ppSize: number;
  readonly epEnabled: boolean;
  readonly sleepMode: boolean;
  readonly rforkEnabled: boolean;
  readonly loraEnabled: boolean;
  readonly pdRole: KnobSandboxContext["pdRole"];
  readonly selections: KnobSelectionMap;
}

export interface UnifiedSilentRewriteRule {
  readonly id: string;
  readonly paramCanonicalName: string;
  readonly conditionSummary: string;
  readonly fromPattern: string;
  readonly toEffectiveValue: string | number | boolean;
  readonly appliesToVersions: readonly UnifiedParamTargetVersion[];
  readonly appliesToSocs: readonly AscendSocProfile[];
  readonly predicate?: (ctx: UnifiedCouplingEvalContext) => boolean;
  readonly source: string;
}

export interface UnifiedCouplingFinding {
  readonly predicateId: string;
  /** Optional canonical KnobConflictEngine finding ID when delegated directly in production */
  readonly knobRuleId?: string;
  readonly severity: KnobFindingSeverity;
  readonly title: string;
  readonly detail: string;
  readonly affectedCanonicalNames: readonly string[];
  readonly affectedKnobIds: readonly string[];
  readonly effectiveOverride?: {
    readonly knobId: string;
    readonly value: string | number | boolean;
  };
  readonly fixAction?: KnobFixAction;
  readonly sources: readonly string[];
}

export interface UnifiedCouplingPredicate {
  readonly id: string;
  readonly title: string;
  readonly severity: KnobFindingSeverity;
  readonly involvedCanonicalNames: readonly string[];
  readonly involvedKnobIds: readonly string[];
  readonly versions: readonly UnifiedParamTargetVersion[];
  readonly socs: readonly AscendSocProfile[];
  readonly evaluate: (ctx: UnifiedCouplingEvalContext) => UnifiedCouplingFinding | null;
}

export interface UnifiedAscendParamEntry {
  /** Globally unique canonical identifier, e.g. `additional_config.weight_nz_mode`, `env.HCCL_BUFFSIZE`, `cli.--kv-cache-dtype` */
  readonly canonicalName: string;
  /** Human/code parameter identifier (e.g. `weight_nz_mode`, `HCCL_BUFFSIZE`, `--kv-cache-dtype`) */
  readonly name: string;
  readonly origin: UnifiedParamOrigin;
  /** Bound KnobRadar knob ID when surfaced in `ASCEND_KNOB_CATALOG` */
  readonly knobId?: string;
  /** Bound `wiki/params/<id>.md` page ID when documented as a dedicated parameter reference page */
  readonly wikiParamPageId?: string;
  /** General wiki page ID (concept or param page) */
  readonly wikiPageId: string;
  /** CLI flag name when passed on `vllm serve` CLI */
  readonly cliFlag?: string;
  /** Negative/synonym CLI flags recognized by `cliParser.ts` */
  readonly cliAliases?: readonly string[];
  /** True when the CLI flag takes no value token (`KNOWN_NO_ARG_BOOL_FLAGS`) */
  readonly isNoArgBoolCliFlag?: boolean;
  /** Environment variable name when `origin === "env_var"` */
  readonly envVar?: string;
  /** Dotted path inside `--additional-config` (or `--kv-transfer-config` / `--ec-transfer-config`) */
  readonly additionalConfigPath?: string;
  /** Owning Python config dataclass in `vllm_ascend` */
  readonly ownerClass?: string;
  /** Internal framework-derived field stripped or overwritten if user supplies it directly */
  readonly isInternalDerived?: boolean;
  /** Value type aligned with KnobRadar and schema validator */
  readonly valueType: AscendKnobSpec["valueType"];
  readonly schemaFieldSpec?: AscendFieldPrimitiveSpec;
  /** Version availability matrix across `v0.30.0 | v0.32.0rc | v0.34.0 | main` */
  readonly statusByVersion: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamVersionSupport>>;
  /** Canonical default value/expression per version (`null` when absent/retired) */
  readonly defaultByVersion: Readonly<Record<UnifiedParamTargetVersion, UnifiedParamDefaultValue>>;
  /** Supported Ascend SoC profiles */
  readonly supportedSocs: readonly AscendSocProfile[];
  /** Optional versioned enum allowlists */
  readonly allowedValuesByVersion?: Partial<
    Record<UnifiedParamTargetVersion, readonly (string | number | boolean)[]>
  >;
  /** Silent rewrite rules that can mutate this parameter at runtime */
  readonly silentRewriteIds: readonly string[];
  /** Cross-knob coupling predicate IDs involving this parameter */
  readonly couplingPredicateIds: readonly string[];
  /** Canonical replacement when parameter is retired or superseded */
  readonly replacedByCanonicalName?: string;
  readonly summaryZh: string;
  readonly sources: readonly string[];
}

export interface UnifiedCatalogIntegrityReport {
  readonly ok: boolean;
  readonly totalEntries: number;
  readonly wikiParamEntries: number;
  readonly knobBoundEntries: number;
  readonly cliFlagEntries: number;
  readonly envVarEntries: number;
  readonly silentRewriteCount: number;
  readonly couplingPredicateCount: number;
  readonly errors: readonly string[];
}
