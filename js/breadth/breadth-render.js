// ============================================================
// 市場騰落ページ：表の描画（2026-12 追加）。通信・チャートは持たない。
// アーカイブの配列列の並びは scripts/lib/market_breadth_calc.js の COLUMNS と一致させる。
// ============================================================
import { createEl } from "./breadth-dom.js";

const COL = { up: 0, down: 1, flat: 2, unknown: 3, wret: 4 };
export const MARKET_ORDER = ["プライム", "スタンダード", "グロース"];

/** 値の符号から CSS 専用フック data-direction の値を返す */
export function directionOf(value) {
  if (value === null || value === undefined || value === 0) return "flat";
  return value > 0 ? "up" : "down";
}

const fmtInt = (v) => (v === null || v === undefined ? "-" : v.toLocaleString("ja-JP"));
const fmtSigned = (v, digits) =>
  v === null || v === undefined ? "-" : `${v > 0 ? "+" : ""}${v.toLocaleString("ja-JP", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

/** 割合（%）。分母は「値上がり＋値下がり＋変わらず」（比較不能は含めない） */
export function ratioPct(count, row) {
  const total = row[COL.up] + row[COL.down] + row[COL.flat];
  return total === 0 ? null : (count / total) * 100;
}

const numCell = (text, direction) =>
  createEl("td", { text, dataset: direction ? { direction } : {} });

function chartButton(dataset) {
  return createEl("button", {
    text: "推移", attrs: { type: "button" },
    dataset: { role: "breadth-chart-open", ...dataset },
  });
}

/** 1行ぶん（市場・業種で共通）。labelCell は先頭セル、chartDataset は推移ボタンのデータ */
function breadthRow(labelText, row, chartDataset) {
  const upPct = ratioPct(row[COL.up], row);
  const downPct = ratioPct(row[COL.down], row);
  const wret = row[COL.wret];
  return createEl("tr", {}, [
    createEl("th", { text: labelText, attrs: { scope: "row" } }),
    numCell(fmtInt(row[COL.up]), "up"),
    numCell(fmtInt(row[COL.down]), "down"),
    numCell(fmtInt(row[COL.flat])),
    numCell(fmtInt(row[COL.unknown])),
    numCell(upPct === null ? "-" : `${upPct.toFixed(1)}%`),
    numCell(downPct === null ? "-" : `${downPct.toFixed(1)}%`),
    numCell(wret === null ? "-" : `${fmtSigned(wret, 2)}%`, directionOf(wret)),
    createEl("td", {}, [chartButton(chartDataset)]),
  ]);
}

export function renderMarketRows(tbody, markets) {
  tbody.replaceChildren(
    ...MARKET_ORDER.filter((m) => markets?.[m]).map((m) =>
      breadthRow(m, markets[m], { chartKind: "market", market: m })),
  );
}

/** 業種行は時価総額加重騰落率の降順（算出不能は末尾）。同率は業種名順 */
export function renderSectorRows(tbody, sectors, market) {
  const entries = Object.entries(sectors ?? {}).sort(([na, a], [nb, b]) => {
    const wa = a[COL.wret], wb = b[COL.wret];
    if (wa === null && wb !== null) return 1;
    if (wb === null && wa !== null) return -1;
    return (wb ?? 0) - (wa ?? 0) || na.localeCompare(nb, "ja");
  });
  tbody.replaceChildren(
    ...entries.map(([sector, row]) => breadthRow(sector, row, { chartKind: "sector", market, sector })),
  );
}

const sumTop = (rows, n) => rows.slice(0, n).reduce((sum, r) => sum + r[2], 0);

/**
 * 市場全体への寄与度（時価総額ベース）：押し下げ・押し上げ上位と要約文。topN は先頭から使う件数。
 * contrib は archive.periods[period].contributors[市場]（[コード, 銘柄名, 寄与度%pt] の top_up / top_down と total_pct）。
 */
export function renderContributors({ summaryEl, downBody, upBody }, contrib, topN) {
  const row = (r) => createEl("tr", {}, [
    createEl("th", { text: r[1] ?? r[0], attrs: { scope: "row" } }),
    createEl("td", { text: r[0] }),
    numCell(fmtSigned(r[2], 3), directionOf(r[2])),   // 寄与度は小数3桁（アーカイブの精度）
  ]);
  if (!contrib) {
    summaryEl.textContent = "寄与度はありません（発行済株式数が無い、または基準日が無い期間です）。";
    downBody.replaceChildren();
    upBody.replaceChildren();
    return;
  }
  const dominant = contrib.total_pct >= 0 ? contrib.top_up : contrib.top_down;
  const top = sumTop(dominant, topN);
  const share = contrib.total_pct !== 0 ? (top / contrib.total_pct) * 100 : null;
  const verb = contrib.total_pct >= 0 ? "押し上げ" : "押し下げ";
  summaryEl.textContent =
    `市場全体の変化（時価総額加重）は ${fmtSigned(contrib.total_pct, 2)}%。上位${topN}社で ${fmtSigned(top, 3)}%ポイントを${verb}` +
    (share === null ? "" : `（変化の ${share.toFixed(0)}%）`) + "。";
  downBody.replaceChildren(...contrib.top_down.slice(0, topN).map(row));
  upBody.replaceChildren(...contrib.top_up.slice(0, topN).map(row));
}
