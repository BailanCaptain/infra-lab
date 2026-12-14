import { X } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { getCatalogModel } from "../../../sim/modelspec/catalog";
import { extractDoctorModelTraitsFromSpec } from "../../../sim/modelspec/deployCalculator";
import { sharedWorkbenchEnvStore } from "../workbenchContext";
import {
  cardIdToHardwareFamily,
  hasExplicitDoctorQueryParams,
  preserveWikiBackParams,
  workbenchHandoffStore,
} from "../workbenchHandoff";
import { hardwareDeployment } from "./hardware";
import type { Snapshot } from "./Review";
import type { Panel } from "./Settings";
import { StudioDialog } from "./StudioDialog";
import { studioSessionKey } from "./session";

const Doctor = lazy(async () => ({ default: (await import("../ConfigDoctorView")).ConfigDoctorView }));
const Logs = lazy(async () => ({
  default: (await import("../TroubleshootWorkbenchView")).TroubleshootWorkbenchView,
}));
const Cases = lazy(async () => ({ default: (await import("../IncidentWarGameView")).IncidentWarGameView }));

export function sendPlanForReview({ s, m, out }: Snapshot, commands = out.commands) {
  workbenchHandoffStore.sendToDoctor({
    commandText: commands[0]!,
    topology: out.pd ? "pd" : "single",
    decodeCommandText: commands[1],
    decodeHardwareFamily: cardIdToHardwareFamily(s.decode.cardId),
    hardwareFamily: cardIdToHardwareFamily(s.cardId),
    cardId: s.cardId,
    weightPrecision: s.weightPrecision,
    modelId: getCatalogModel(m.id)?.id,
    sourceLabel: "当前部署方案",
    version: s.version,
    modelTraitOverride: extractDoctorModelTraitsFromSpec(m.spec),
  });
}

export default function Diagnostics({
  detail,
  panel,
  title,
  current,
  pool,
  inspect,
}: {
  detail: Panel;
  panel: (p: Panel | null, scenario?: string) => void;
  title: string;
  current: Snapshot;
  pool: number;
  inspect: (n: number) => void;
}) {
  const [params] = useSearchParams();
  const location = useLocation();
  const { m, s, out } = current;
  const navigate = useNavigate();
  const deployment = useMemo(() => {
    if (detail !== "命令") return;
    const plan = hardwareDeployment(m, s, out, pool);
    if (!plan) return;
    const transport = new URLSearchParams(plan.href.split("?")[1]);
    transport.delete("studio");
    transport.set("fromTools", "doctor");
    preserveWikiBackParams(transport, params);
    return {
      commands: out.commands,
      href: "#/hardware?" + transport,
      version: s.version,
      hardware: cardIdToHardwareFamily(s.cardId),
      secondary: s.split ? cardIdToHardwareFamily(s.decode.cardId) : undefined,
    };
  }, [detail, m, s, out, pool, params]);
  const [query] = useState(() => {
    const q = params.has("tab") ? new URLSearchParams(params) : new URLSearchParams();
    preserveWikiBackParams(q, params);
    if (params.has("case")) q.set("case", params.get("case")!);
    return q;
  });
  const [ready, enable] = useState(false);
  const [env] = useState(() => ({ m, s, out, pool }));
  useEffect(() => {
    const { m, s, out, pool } = env;
    const side = pool ? s.decode : s;
    const hardwareFamily = cardIdToHardwareFamily(side.cardId);
    const plan = out.plans[pool]!;
    sharedWorkbenchEnvStore.update({
      modelPresetId: m.id,
      hardwareFamily,
      cardId: side.cardId,
      version: s.version,
      tpSize: side.tpSize,
      ppSize: side.ppSize,
      dpSize: side.dpSize,
      epSize: side.enableEp ? plan.inputSummary.epWorldSize : null,
      lastCommandText: out.commands[pool]!,
      lastCommandSource: "当前部署方案",
    });
    if (
      detail === "命令" &&
      query.get("resume") !== "hardware" &&
      !(query.get("tab") === "doctor" && hasExplicitDoctorQueryParams(query)) &&
      !workbenchHandoffStore.getState().doctorPayload
    )
      sendPlanForReview({ m, s, out, w: current.w });
    enable(true);
  }, [detail, query, env, current.w]);
  const props = { isActive: true, searchParams: query, locationKey: location.key, title };
  return (
    <StudioDialog key={detail} className="st-extra" panel={detail} title={title} dismiss={() => panel(null)}>
      <div className="st-extra-head">
        <strong>{title}</strong>
        <small>
          {m.name} · {s.version}
        </small>
        <button type="button" aria-label="关闭" onClick={() => panel(null)}>
          <X size={16} />
        </button>
      </div>
      <Suspense fallback={<p>正在加载…</p>}>
        {ready && detail === "命令" && (
          <Doctor
            {...props}
            mode="full"
            deployment={deployment}
            onOpenHardware={(href) =>
              void navigate(href.slice(1), {
                state: { studioSession: studioSessionKey(location) },
              })
            }
            onNavigateToCalculator={() => panel("脚本")}
            onNavigateToKnobs={() => panel("调优")}
          />
        )}
        {ready && detail === "排障" && (
          <Logs
            {...props}
            mode="full"
            onNavigateToDoctor={() => panel("命令")}
            onNavigateToReconcile={() => panel("对账")}
            onNavigateToKnobs={() => panel("调优")}
            onNavigateToWarGame={(id) => panel("案例", id)}
            onLocateRank={inspect}
            rankDevices={out.plans[pool]!.placement.order}
            rankCount={out.plans[pool]!.fourQuestions.q2Capacity.currentTotalCards}
          />
        )}
        {ready && detail === "案例" && <Cases {...props} />}
      </Suspense>
    </StudioDialog>
  );
}
