import { fmtBytes } from "../../../sim/modelspec/analyze";
import type { PdDeployPlanReport } from "../../../sim/modelspec/pdDeployCalculator";
import { fixed, verdictText } from "./plan";

export function PdTransfer({ pd }: { pd: PdDeployPlanReport }) {
  const { kvHandoffAccounting: a, clusterTotals: t, crossPoolChecks: c } = pd;
  const push = a.transferDirection === "p-push";
  return (
    <section className="st-transfer-detail" data-testid="pd-transfer">
      <h3>跨池 KV 传输</h3>
      <p>
        {pd.connector} · {push ? "Prefill 逐层推送" : "Decode 拉取"} · {verdictText[c.verdict]}
      </p>
      <div className="mc-scroll">
        <table>
          <thead>
            <tr>
              <th>资源</th>
              <th>Prefill × {t.prefillInstances}</th>
              <th>Decode × {t.decodeInstances}</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>硬件</td>
              <td>{pd.prefillPlan.card.shortName}</td>
              <td>{pd.decodePlan.card.shortName}</td>
            </tr>
            <tr>
              <td>Rank / 实例</td>
              <td>{t.prefillRanksPerInstance}</td>
              <td>{t.decodeRanksPerInstance}</td>
            </tr>
            <tr>
              <td>节点 / 物理卡</td>
              <td>
                {t.prefillTotalNodes} / {t.prefillTotalPhysicalCards}
              </td>
              <td>
                {t.decodeTotalNodes} / {t.decodeTotalPhysicalCards}
              </td>
            </tr>
            <tr>
              <td>KV 精度</td>
              <td>{pd.prefillPlan.inputSummary.kvCacheDtype}</td>
              <td>{pd.decodePlan.inputSummary.kvCacheDtype}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p>
        每 token 唯一 KV {fmtBytes(a.kvBytesPerTokenGlobal)}
        {a.fixedLinearStateBytesGlobal > 0 &&
          `，每请求另有固定递推状态 ${fmtBytes(a.fixedLinearStateBytesGlobal)}`}
        。满长请求传输 {fixed(a.singleReqTransferMiBAtMaxLen)} MiB。
      </p>
      <p data-verdict={a.prefillPoolMarginAfterHoldGiB < 0 ? "blocked" : undefined}>
        Prefill 在途 KV 占用 {fixed(a.prefillHeldWindowGiB)} GiB / Rank，扣除后余量{" "}
        {fixed(a.prefillPoolMarginAfterHoldGiB)} GiB。
      </p>
      {pd.prefillPlan.wave4Arch.hasMla &&
        !pd.prefillPlan.wave4Arch.hasKda &&
        pd.connector !== "NixlConnector" && <p>MLA 按 1∶1 传输，无需 Prefill TP 能被 Decode TP 整除。</p>}
      <details>
        <summary>折算依据与跨池约束</summary>
        <p>{a.handoffMechanismNote}</p>
        {c.findings.map((item) => (
          <p key={item.id}>
            {item.title} · {item.message}
          </p>
        ))}
      </details>
    </section>
  );
}
