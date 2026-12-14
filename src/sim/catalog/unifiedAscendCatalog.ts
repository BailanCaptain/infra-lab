import type { AscendFieldPrimitiveSpec } from "../doctor/ascendConfigSchemaKeys";
import type { AscendKnobSpec } from "../knobs/types";
import {
  ASCEND_IMPLEMENTED_KV_CACHE_DTYPES,
  BASE_KV_CACHE_DTYPES,
  evaluateUnifiedCouplingPredicates,
  evaluateUnifiedSilentRewrites,
  UNIFIED_COUPLING_PREDICATES,
  UNIFIED_SILENT_REWRITE_RULES,
  type UnifiedSilentRewriteMatch,
  UPSTREAM_KV_CACHE_DTYPES_BY_VERSION,
} from "./couplingPredicates";
import { CLI_PARAM_ENTRIES } from "./paramEntriesCli";
import { RUNTIME_ENV_AND_EXTRA_CFG_ENTRIES } from "./paramEntriesEnv";
import { SCHEMA_COMPLEMENT_PARAM_ENTRIES } from "./paramEntriesSchema";
import { WIKI_DOCUMENTED_PARAM_ENTRIES } from "./paramEntriesWiki";
import {
  ALL_ASCEND_SOC_PROFILES,
  type AscendSocProfile,
  ascendFamilyToSocProfile,
  NPU_HIGH_END_SOCS,
  socProfileToAscendFamily,
  UNIFIED_PARAM_VERSIONS,
  type UnifiedAscendParamEntry,
  type UnifiedCatalogIntegrityReport,
  type UnifiedCouplingEvalContext,
  type UnifiedCouplingFinding,
  type UnifiedCouplingPredicate,
  type UnifiedParamDefaultValue,
  type UnifiedParamOrigin,
  type UnifiedParamTargetVersion,
  type UnifiedParamVersionSupport,
  type UnifiedSilentRewriteRule,
} from "./types";

export {
  ALL_ASCEND_SOC_PROFILES,
  ASCEND_IMPLEMENTED_KV_CACHE_DTYPES,
  type AscendSocProfile,
  ascendFamilyToSocProfile,
  BASE_KV_CACHE_DTYPES,
  evaluateUnifiedCouplingPredicates,
  evaluateUnifiedSilentRewrites,
  NPU_HIGH_END_SOCS,
  socProfileToAscendFamily,
  UNIFIED_COUPLING_PREDICATES,
  UNIFIED_PARAM_VERSIONS,
  UNIFIED_SILENT_REWRITE_RULES,
  type UnifiedAscendParamEntry,
  type UnifiedCatalogIntegrityReport,
  type UnifiedCouplingEvalContext,
  type UnifiedCouplingFinding,
  type UnifiedCouplingPredicate,
  type UnifiedParamDefaultValue,
  type UnifiedParamOrigin,
  type UnifiedParamTargetVersion,
  type UnifiedParamVersionSupport,
  type UnifiedSilentRewriteMatch,
  type UnifiedSilentRewriteRule,
  UPSTREAM_KV_CACHE_DTYPES_BY_VERSION,
};

/**
 * Single-source canonical typed Ascend parameter & version-coupling registry.
 * Unifies all 45 `wiki/params/*.md` pages, all 95 KnobRadar interactive knobs,
 * core `vllm serve` CLI flags, and every `AscendConfig` Pydantic schema field.
 */
export const UNIFIED_ASCEND_CATALOG: readonly UnifiedAscendParamEntry[] = [
  ...WIKI_DOCUMENTED_PARAM_ENTRIES,
  ...RUNTIME_ENV_AND_EXTRA_CFG_ENTRIES,
  ...CLI_PARAM_ENTRIES,
  ...SCHEMA_COMPLEMENT_PARAM_ENTRIES,
];

/** Single-source projection of no-arg boolean CLI switches consumed by `cliParser.ts`. */
export const UNIFIED_KNOWN_NO_ARG_BOOL_FLAGS: ReadonlySet<string> = new Set(
  UNIFIED_ASCEND_CATALOG.flatMap((entry) => {
    if (!entry.isNoArgBoolCliFlag) return [];
    const flags: string[] = [];
    if (entry.cliFlag) flags.push(entry.cliFlag);
    if (entry.cliAliases) flags.push(...entry.cliAliases);
    return flags;
  }),
);

function isTopLevelAdditionalEntry(entry: UnifiedAscendParamEntry): boolean {
  return (
    (entry.origin === "additional_config" || entry.origin === "derived_internal") &&
    typeof entry.additionalConfigPath === "string" &&
    entry.additionalConfigPath.length > 0 &&
    !entry.additionalConfigPath.includes(".")
  );
}

/**
 * Genuinely derived from `UNIFIED_ASCEND_CATALOG` (zero pass-through re-export):
 * valid top-level `--additional-config` keys accepted per target version.
 */
export const UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET: Readonly<
  Record<UnifiedParamTargetVersion, ReadonlySet<string>>
> = {
  "v0.30.0": new Set(
    UNIFIED_ASCEND_CATALOG.filter(
      (e) => isTopLevelAdditionalEntry(e) && e.statusByVersion["v0.30.0"] === "supported",
    ).map((e) => e.additionalConfigPath!),
  ),
  "v0.32.0rc": new Set(
    UNIFIED_ASCEND_CATALOG.filter(
      (e) => isTopLevelAdditionalEntry(e) && e.statusByVersion["v0.32.0rc"] === "supported",
    ).map((e) => e.additionalConfigPath!),
  ),
  "v0.34.0": new Set(
    UNIFIED_ASCEND_CATALOG.filter(
      (e) => isTopLevelAdditionalEntry(e) && e.statusByVersion["v0.34.0"] === "supported",
    ).map((e) => e.additionalConfigPath!),
  ),
  main: new Set(
    UNIFIED_ASCEND_CATALOG.filter(
      (e) => isTopLevelAdditionalEntry(e) && e.statusByVersion.main === "supported",
    ).map((e) => e.additionalConfigPath!),
  ),
};

/**
 * Genuinely derived from `UNIFIED_ASCEND_CATALOG`: top-level `--additional-config`
 * keys absent in `v0.30.0` and present in `main`.
 */
export const UNIFIED_MAIN_ONLY_TOP_LEVEL_KEYS: readonly string[] = UNIFIED_ASCEND_CATALOG.filter(
  (e) =>
    isTopLevelAdditionalEntry(e) &&
    e.statusByVersion["v0.30.0"] !== "supported" &&
    e.statusByVersion.main === "supported",
).map((e) => e.additionalConfigPath!);

/**
 * Genuinely derived from `UNIFIED_ASCEND_CATALOG`: scalar/collection field type
 * specifications for `AscendConfig` top-level keys consumed by `cliParser.ts`.
 */
export const UNIFIED_TOP_LEVEL_FIELD_TYPES: Readonly<Record<string, AscendFieldPrimitiveSpec>> =
  Object.fromEntries(
    UNIFIED_ASCEND_CATALOG.filter((e) => isTopLevelAdditionalEntry(e) && e.schemaFieldSpec !== undefined).map(
      (e) => [e.additionalConfigPath!, e.schemaFieldSpec!],
    ),
  );

/**
 * Genuinely derived from `UNIFIED_ASCEND_CATALOG`: nested `@config` sub-config
 * field type specifications consumed by `cliParser.ts`.
 */
export const UNIFIED_SUBCONFIG_FIELD_TYPES: Readonly<
  Record<string, Readonly<Record<string, AscendFieldPrimitiveSpec>>>
> = (() => {
  const bySub: Record<string, Record<string, AscendFieldPrimitiveSpec>> = {};
  for (const entry of UNIFIED_ASCEND_CATALOG) {
    if (
      entry.origin !== "additional_config" ||
      !entry.additionalConfigPath ||
      entry.schemaFieldSpec === undefined
    ) {
      continue;
    }
    const parts = entry.additionalConfigPath.split(".");
    if (parts.length === 2) {
      const [sub, field] = parts;
      if (!sub || !field) continue;
      if (!bySub[sub]) bySub[sub] = {};
      bySub[sub]![field] = entry.schemaFieldSpec;
    } else if (parts.length === 3 && (parts[1] === "stair_config" || parts[1] === "dyntra_lb_config")) {
      const nestedSub = parts[1];
      const field = parts[2];
      if (!field) continue;
      if (!bySub[nestedSub]) bySub[nestedSub] = {};
      bySub[nestedSub]![field] = entry.schemaFieldSpec;
    }
  }
  return bySub;
})();

const BY_CANONICAL_NAME = new Map<string, UnifiedAscendParamEntry>();
const BY_KNOB_ID = new Map<string, UnifiedAscendParamEntry>();
const BY_WIKI_PARAM_ID = new Map<string, UnifiedAscendParamEntry>();
const BY_CLI_FLAG = new Map<string, UnifiedAscendParamEntry>();
const BY_ENV_VAR = new Map<string, UnifiedAscendParamEntry>();
const BY_ADDITIONAL_PATH = new Map<string, UnifiedAscendParamEntry>();
const SILENT_REWRITE_BY_ID = new Map<string, UnifiedSilentRewriteRule>(
  UNIFIED_SILENT_REWRITE_RULES.map((r) => [r.id, r]),
);
const COUPLING_PREDICATE_BY_ID = new Map<string, UnifiedCouplingPredicate>(
  UNIFIED_COUPLING_PREDICATES.map((p) => [p.id, p]),
);

for (const entry of UNIFIED_ASCEND_CATALOG) {
  BY_CANONICAL_NAME.set(entry.canonicalName, entry);
  if (entry.knobId) BY_KNOB_ID.set(entry.knobId, entry);
  if (entry.wikiParamPageId) BY_WIKI_PARAM_ID.set(entry.wikiParamPageId, entry);
  if (entry.envVar) BY_ENV_VAR.set(entry.envVar, entry);
  if (entry.additionalConfigPath) BY_ADDITIONAL_PATH.set(entry.additionalConfigPath, entry);
  if (entry.cliFlag && entry.origin === "cli_flag") {
    BY_CLI_FLAG.set(entry.cliFlag, entry);
    for (const alias of entry.cliAliases ?? []) {
      BY_CLI_FLAG.set(alias, entry);
    }
  }
}

export function getUnifiedParamByCanonicalName(canonicalName: string): UnifiedAscendParamEntry | null {
  return BY_CANONICAL_NAME.get(canonicalName) ?? null;
}

export function getUnifiedParamByKnobId(knobId: string): UnifiedAscendParamEntry | null {
  return BY_KNOB_ID.get(knobId) ?? null;
}

export function getUnifiedParamByWikiParamId(wikiParamPageId: string): UnifiedAscendParamEntry | null {
  return BY_WIKI_PARAM_ID.get(wikiParamPageId) ?? null;
}

export function getUnifiedParamByCliFlag(cliFlag: string): UnifiedAscendParamEntry | null {
  return BY_CLI_FLAG.get(cliFlag) ?? null;
}

export function getUnifiedParamByEnvVar(envVar: string): UnifiedAscendParamEntry | null {
  return BY_ENV_VAR.get(envVar) ?? null;
}

export function getUnifiedParamByAdditionalConfigPath(path: string): UnifiedAscendParamEntry | null {
  return BY_ADDITIONAL_PATH.get(path) ?? null;
}

export function getUnifiedParamsBySoc(soc: AscendSocProfile): readonly UnifiedAscendParamEntry[] {
  return UNIFIED_ASCEND_CATALOG.filter((e) => e.supportedSocs.includes(soc));
}

export function getUnifiedParamsByVersion(
  version: UnifiedParamTargetVersion,
  options?: { readonly includeRetired?: boolean },
): readonly UnifiedAscendParamEntry[] {
  const includeRetired = options?.includeRetired ?? false;
  return UNIFIED_ASCEND_CATALOG.filter((e) => {
    const st = e.statusByVersion[version];
    return st === "supported" || (includeRetired && st === "retired");
  });
}

export function getUnifiedSilentRewritesForParam(canonicalName: string): readonly UnifiedSilentRewriteRule[] {
  const entry = BY_CANONICAL_NAME.get(canonicalName);
  if (!entry) return [];
  return entry.silentRewriteIds
    .map((id) => SILENT_REWRITE_BY_ID.get(id))
    .filter((r): r is UnifiedSilentRewriteRule => r !== undefined);
}

export function resolveUnifiedDefault(
  canonicalName: string,
  version: UnifiedParamTargetVersion,
): UnifiedParamDefaultValue {
  return BY_CANONICAL_NAME.get(canonicalName)?.defaultByVersion[version] ?? null;
}

/**
 * Reconciles `ASCEND_KNOB_CATALOG` entries against `UNIFIED_ASCEND_CATALOG` so version
 * matrices (`statusByVersion`), `jsonPath`, and `cliFlag` flow strictly from one source of truth.
 */
export function reconcileAscendKnobCatalog(rawKnobs: readonly AscendKnobSpec[]): readonly AscendKnobSpec[] {
  return rawKnobs.map((knob) => {
    const unified = BY_KNOB_ID.get(knob.id);
    if (!unified) return knob;
    return {
      ...knob,
      statusByVersion: unified.statusByVersion,
      ...(unified.origin === "additional_config" && unified.additionalConfigPath
        ? { jsonPath: unified.additionalConfigPath }
        : {}),
      ...(unified.cliFlag ? { cliFlag: unified.cliFlag } : {}),
    };
  });
}

/**
 * Verifies internal referential integrity across catalog entries, silent rewrites,
 * coupling predicates, and derived `AscendConfig` Pydantic schema tables.
 */
export function auditUnifiedCatalogIntegrity(): UnifiedCatalogIntegrityReport {
  const errors: string[] = [];
  const seenCanonical = new Set<string>();
  const seenKnobIds = new Set<string>();
  const seenWikiParamIds = new Set<string>();
  const seenEnvVars = new Set<string>();

  for (const entry of UNIFIED_ASCEND_CATALOG) {
    if (seenCanonical.has(entry.canonicalName)) {
      errors.push(`Duplicate canonicalName: ${entry.canonicalName}`);
    }
    seenCanonical.add(entry.canonicalName);

    if (entry.knobId) {
      if (seenKnobIds.has(entry.knobId)) errors.push(`Duplicate knobId: ${entry.knobId}`);
      seenKnobIds.add(entry.knobId);
    }
    if (entry.wikiParamPageId) {
      if (seenWikiParamIds.has(entry.wikiParamPageId)) {
        errors.push(`Duplicate wikiParamPageId: ${entry.wikiParamPageId}`);
      }
      seenWikiParamIds.add(entry.wikiParamPageId);
    }
    if (entry.envVar) {
      if (seenEnvVars.has(entry.envVar)) errors.push(`Duplicate envVar: ${entry.envVar}`);
      seenEnvVars.add(entry.envVar);
    }
    if (entry.supportedSocs.length === 0) {
      errors.push(`Entry ${entry.canonicalName} has empty supportedSocs`);
    }
    for (const srId of entry.silentRewriteIds) {
      if (!SILENT_REWRITE_BY_ID.has(srId)) {
        errors.push(`Entry ${entry.canonicalName} references unknown silentRewriteId: ${srId}`);
      }
    }
    for (const cpId of entry.couplingPredicateIds) {
      if (!COUPLING_PREDICATE_BY_ID.has(cpId)) {
        errors.push(`Entry ${entry.canonicalName} references unknown couplingPredicateId: ${cpId}`);
      }
    }
    if (entry.replacedByCanonicalName && !BY_CANONICAL_NAME.has(entry.replacedByCanonicalName)) {
      errors.push(
        `Entry ${entry.canonicalName} references unknown replacedByCanonicalName: ${entry.replacedByCanonicalName}`,
      );
    }

    if (entry.origin === "additional_config" && entry.additionalConfigPath && !entry.isInternalDerived) {
      const topKey = entry.additionalConfigPath.split(".")[0]!;
      for (const ver of UNIFIED_PARAM_VERSIONS) {
        if (entry.statusByVersion[ver] === "supported") {
          const validTop = UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET[ver];
          if (!validTop.has(topKey)) {
            errors.push(
              `Schema drift: ${entry.canonicalName} is supported on ${ver} but top-level key "${topKey}" is absent from UNIFIED_VALID_TOP_LEVEL_KEYS_BY_TARGET[${ver}]`,
            );
          }
        }
      }
    }
  }

  for (const sr of UNIFIED_SILENT_REWRITE_RULES) {
    if (!BY_CANONICAL_NAME.has(sr.paramCanonicalName)) {
      errors.push(`Silent rewrite ${sr.id} references unknown paramCanonicalName: ${sr.paramCanonicalName}`);
    }
  }
  for (const cp of UNIFIED_COUPLING_PREDICATES) {
    for (const cn of cp.involvedCanonicalNames) {
      if (!BY_CANONICAL_NAME.has(cn)) {
        errors.push(`Coupling predicate ${cp.id} references unknown canonicalName: ${cn}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    totalEntries: UNIFIED_ASCEND_CATALOG.length,
    wikiParamEntries: seenWikiParamIds.size,
    knobBoundEntries: seenKnobIds.size,
    cliFlagEntries: UNIFIED_ASCEND_CATALOG.filter((e) => e.origin === "cli_flag").length,
    envVarEntries: seenEnvVars.size,
    silentRewriteCount: UNIFIED_SILENT_REWRITE_RULES.length,
    couplingPredicateCount: UNIFIED_COUPLING_PREDICATES.length,
    errors,
  };
}
