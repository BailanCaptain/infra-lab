import { CLI_PARAM_ENTRIES } from "./paramEntriesCli";
import { RUNTIME_ENV_AND_EXTRA_CFG_ENTRIES } from "./paramEntriesEnv";
import { SCHEMA_COMPLEMENT_PARAM_ENTRIES } from "./paramEntriesSchema";
import { WIKI_DOCUMENTED_PARAM_ENTRIES } from "./paramEntriesWiki";
import type { UnifiedAscendParamEntry, UnifiedParamDefaultValue, UnifiedParamVersionSupport } from "./types";

/**
 * Lightweight projection of the Ascend parameter catalog used by QuickSearch (`⌘K`).
 * Keeps QuickSearch decoupled from `sim/modelspec`, `sim/doctor`,
 * and full catalog coupling evaluators.
 */
export interface QuickSearchKnobEntry {
  readonly canonicalName: string;
  readonly name: string;
  readonly cliFlag?: string | undefined;
  readonly envVar?: string | undefined;
  readonly additionalConfigPath?: string | undefined;
  readonly cliAliases?: readonly string[] | undefined;
  readonly knobId?: string | undefined;
  readonly wikiParamPageId?: string | undefined;
  readonly wikiPageId: string;
  readonly summaryZh: string;
  readonly defaultV034: UnifiedParamDefaultValue;
  readonly defaultMain: UnifiedParamDefaultValue;
  readonly statusV034: UnifiedParamVersionSupport;
  readonly statusMain: UnifiedParamVersionSupport;
}

function toQuickSearchKnobEntry(entry: UnifiedAscendParamEntry): QuickSearchKnobEntry {
  return {
    canonicalName: entry.canonicalName,
    name: entry.name,
    cliFlag: entry.cliFlag,
    envVar: entry.envVar,
    additionalConfigPath: entry.additionalConfigPath,
    cliAliases: entry.cliAliases,
    knobId: entry.knobId,
    wikiParamPageId: entry.wikiParamPageId,
    wikiPageId: entry.wikiPageId,
    summaryZh: entry.summaryZh,
    defaultV034: entry.defaultByVersion["v0.34.0"],
    defaultMain: entry.defaultByVersion.main,
    statusV034: entry.statusByVersion["v0.34.0"],
    statusMain: entry.statusByVersion.main,
  };
}

export const QUICK_SEARCH_KNOB_CATALOG: readonly QuickSearchKnobEntry[] = [
  ...WIKI_DOCUMENTED_PARAM_ENTRIES,
  ...RUNTIME_ENV_AND_EXTRA_CFG_ENTRIES,
  ...CLI_PARAM_ENTRIES,
  ...SCHEMA_COMPLEMENT_PARAM_ENTRIES,
].map(toQuickSearchKnobEntry);
