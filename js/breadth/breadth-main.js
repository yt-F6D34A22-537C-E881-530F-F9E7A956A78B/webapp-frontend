// ============================================================
// 市場騰落ページ：エントリーポイント（type="module"。2026-12 追加）
// 通信（/market_breadth_dates・/market_breadth・/market_breadth_series）→ 描画 → 推移チャート起動。
// ローディングオーバーレイは通信関数（loadDates・loadDate）が try/finally で制御する
// （scripts.loadingOverlaySspec の規約。呼び出し元はオーバーレイを操作しない）。
// ============================================================
import { renderMarketRows, renderSectorRows, renderContributors } from "./breadth-render.js";
import { createBreadthChart } from "./breadth-chart.js";
import { setOverlay } from "./breadth-dom.js";

// screening.js・review.js・quiz.js と共通のバックエンド（別ページのため名前衝突はない）
const API_BASE_URL = "https://yfinance-api-fe86988c-d3b4-f1c6-640d.onrender.com";
const CONTRIB_TOP_N = 5; // 寄与度の表・要約で使う上位件数（アーカイブには10件ずつ入っている）

const byId = (id) => document.getElementById(id);

/** サーバーは失敗時も HTTP 200 で { error, detail } を返す設計のため、error キーの有無でも判定する */
async function getJson(path, params = {}) {
  const url = new URL(path, API_BASE_URL);
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") url.searchParams.set(k, v);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(json.detail ?? json.error);
  return json;
}

const fetchArchive = async (date) => (await getJson("/market_breadth", { target_date: date })).data;

function init() {
  const el = Object.fromEntries([
    "breadthLoadingOverlay", "breadthDateSelect", "breadthStatusEl", "breadthWarningEl", "breadthMarketBody",
    "breadthSectorMarketSelect", "breadthSectorBody",
    "breadthContribMarketSelect", "breadthContribSummaryEl", "breadthContribDownBody", "breadthContribUpBody",
    "breadthChartModal", "breadthChartBackdrop", "breadthChartCloseBtn", "breadthChartTitle",
    "breadthChartStatusEl", "breadthChartLoadingOverlay", "breadthChartContainer",
  ].map((id) => [id, byId(id)]));
  // html だけ古いままデプロイされた場合も例外で止めず、警告のみで終える
  if (Object.values(el).some((v) => !v)) {
    console.warn("[breadth] 必要な要素が見つかりません。pages/breadth.html が最新か確認してください。");
    return;
  }
  const periodInputs = document.querySelectorAll('input[name="breadthPeriod"]');
  const timeframeInputs = document.querySelectorAll('input[name="breadthTimeframe"]');
  const selectedPeriod = () => [...periodInputs].find((i) => i.checked)?.value ?? "1d";
  const contribEls = { summaryEl: el.breadthContribSummaryEl, downBody: el.breadthContribDownBody, upBody: el.breadthContribUpBody };

  let archive = null; // 表示中の日の market_breadth アーカイブ

  const chartView = createBreadthChart({
    modalEl: el.breadthChartModal, backdropEl: el.breadthChartBackdrop, closeBtnEl: el.breadthChartCloseBtn,
    titleEl: el.breadthChartTitle, statusEl: el.breadthChartStatusEl, containerEl: el.breadthChartContainer,
    loadingOverlayEl: el.breadthChartLoadingOverlay, timeframeInputs,
    loadSeries: async ({ kind, market, sector, timeframe }) =>
      (await getJson("/market_breadth_series", { timeframe, market, sector: kind === "sector" ? sector : null })).bars,
  });

  function renderAll() {
    const period = archive?.periods?.[selectedPeriod()];
    el.breadthWarningEl.textContent = (archive?.warnings ?? []).join(" ／ ");
    if (!period) {
      el.breadthStatusEl.textContent = "この期間は基準日が無いため表示できません（アーカイブの先頭付近）。";
      for (const id of ["breadthMarketBody", "breadthSectorBody"]) el[id].replaceChildren();
      renderContributors(contribEls, null, CONTRIB_TOP_N);
      return;
    }
    el.breadthStatusEl.textContent = `${archive.date} ／ 基準日 ${period.base_date}`;
    renderMarketRows(el.breadthMarketBody, period.markets);
    const sectorMarket = el.breadthSectorMarketSelect.value;
    renderSectorRows(el.breadthSectorBody, period.sectors?.[sectorMarket], sectorMarket);
    renderContributors(contribEls, period.contributors?.[el.breadthContribMarketSelect.value] ?? null, CONTRIB_TOP_N);
  }

  /** 通信失敗時：別の日付のデータを残さないよう表を空にして、失敗を表示する */
  function showLoadError() {
    archive = null;
    for (const id of ["breadthMarketBody", "breadthSectorBody"]) el[id].replaceChildren();
    renderContributors(contribEls, null, CONTRIB_TOP_N);
    el.breadthContribSummaryEl.textContent = "";
    el.breadthWarningEl.textContent = "";
    el.breadthStatusEl.textContent = "データの取得に失敗しました。";
  }

  /** 日付を切り替えたときの再取得 */
  async function loadDate(date) {
    setOverlay(el.breadthLoadingOverlay, true);
    try {
      archive = await fetchArchive(date);
      renderAll();
    } catch (e) {
      showLoadError();
    } finally {
      setOverlay(el.breadthLoadingOverlay, false);
    }
  }

  /** 初期表示：日付一覧 → 最新日のアーカイブ */
  async function loadDates() {
    setOverlay(el.breadthLoadingOverlay, true);
    try {
      const { dates } = await getJson("/market_breadth_dates");
      el.breadthDateSelect.replaceChildren(...dates.map((d) => new Option(`${d.slice(0, 4)}/${d.slice(4, 6)}/${d.slice(6)}`, d)));
      if (dates.length === 0) { el.breadthStatusEl.textContent = "アーカイブがまだありません。"; return; }
      archive = await fetchArchive(dates[0]);
      renderAll();
    } catch (e) {
      showLoadError();
    } finally {
      setOverlay(el.breadthLoadingOverlay, false);
    }
  }

  document.addEventListener("click", (event) => {
    const btn = event.target.closest('[data-role="breadth-chart-open"]');
    if (!btn) return;
    const { chartKind: kind } = btn.dataset;
    const defaultMarket = (kind === "contrib" ? el.breadthContribMarketSelect : el.breadthSectorMarketSelect).value;
    const { market = defaultMarket, sector = null } = btn.dataset;
    const label = { market: `${market} 騰落`, sector: `${market} ／ ${sector}`, contrib: `${market} 寄与度（上位${CONTRIB_TOP_N}社）` }[kind];
    chartView.open({ kind, market, sector, label });
  });
  el.breadthDateSelect.addEventListener("change", () => loadDate(el.breadthDateSelect.value));
  el.breadthSectorMarketSelect.addEventListener("change", renderAll);
  el.breadthContribMarketSelect.addEventListener("change", renderAll);
  periodInputs.forEach((i) => i.addEventListener("change", renderAll));

  loadDates();
}

init();
