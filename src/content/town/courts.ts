import { ACT_ENCLAVES } from "../../sim/town/enclaves";
import { chapterAt } from "./course";

const names = [
  "源流递信台",
  "活字水车",
  "三棱镜槽",
  "行列织梁",
  "聚光镜台",
  "旋位星盘",
  "共享分水井",
  "残差合流槽",
  "叠瀑阶梯",
  "专家分水盘",
  "词表水位琴",
  "温控采样轮",
  "长筏起渡",
  "记忆蓄渠",
  "首响双钟",
  "回信快舟",
  "排班船闸",
  "晶格池",
  "块表工坊",
  "水轮台",
  "前缀莲池",
  "调度总闸",
  "权重拆箱台",
  "铜片轧台",
  "带宽坡道",
  "双核工台",
  "吊斗轨道",
  "冲压锻台",
  "分块冷却槽",
  "环流接力",
  "并列分轴",
  "分段船梯",
  "并行码头",
  "专家驿站",
  "跨溪摆渡",
  "启机船坞",
  "水位量仓",
  "复航闸",
  "压测航标",
  "首错灯塔",
];
export const actNames: readonly string[] = ACT_ENCLAVES.map((e) => e.name);
export function courtName(n: number) {
  return names[n - 1] ?? chapterAt(n).title;
}
