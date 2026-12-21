// ============================================================
// 市場騰落ページ：推移チャート（2026-12 追加）
// Lightweight Charts v5（libs/lightweight-charts.standalone.production.js のグローバル）を使い、
// 既存チャート（chart-main.js）と同じ配色・軸・足（日足 1d／週足 1wk／月足 1mo）で描く。
//   ・配色／時間軸ラベル／ペイン比率は chart-theme.js（getTheme・formatTickMark・PANE_STRETCH）を共有する
//   ・週足は金曜、月足は月末のラベル（バックエンドの /market_breadth_series が /chart と同じ規則で返す）
// 銘柄別ローソク足の chart-main.js は銘柄コード・インジケータに結び付いているため、本モジュールは別系統とする。
// ============================================================
import { getTheme, formatTickMark, PANE_STRETCH } from "../chart/chart-theme.js";
import { setOverlay } from "./breadth-dom.js";

const RATE_PRECISION = 1;       // 率（%）の価格軸の小数桁
const SMALL_PRECISION = 2;      // 加重騰落率・寄与度（%ポイント）。0.1 未満の値が主役のため、率より1桁細かくする
const MAIN_LINE_WIDTH = 2;      // 主役の系列（値上がり率・値下がり率など）。chart-theme.js の LINE_WIDTH は脇役用の 1px
const SUB_PANE_INDEX = 1;

/** 'YYYY-MM-DD' → UTC 0時の秒。既存チャートと同じ時刻表現にして、formatTickMark をそのまま使えるようにする */
const toUtcSeconds = (ymd) => Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / 1000;

const ratio = (count, bar) => {
  const total = bar.up + bar.down + bar.flat;
  return total === 0 ? null : Math.round((count / total) * 1000) / 10;
};

/** null を除いた {time, value} の配列にする（欠損の足は点を打たない） */
const points = (bars, valueOf, extra) =>
  bars.map((b) => ({ time: toUtcSeconds(b.time), value: valueOf(b), ...(extra ? extra(b) : {}) }))
      .filter((p) => p.value !== null && p.value !== undefined);

/** 描画内容の定義。kind ごとに「メインペインの系列」と任意の「サブペインの系列」を返す（色は引数のテーマから） */
export function buildChartSpec(kind, bars, theme) {
  const up = theme.candleUp;     // 日本式：上昇＝赤
  const down = theme.candleDown; // 下落＝青
  const signColor = (v) => ({ color: v >= 0 ? up : down });
  if (kind === "contrib") {
    return {
      unit: "%ポイント",
      main: [
        { type: "line", name: "上位5社 押し上げ", color: up, precision: SMALL_PRECISION, data: points(bars, (b) => b.contrib_top_up_sum) },
        { type: "line", name: "上位5社 押し下げ", color: down, precision: SMALL_PRECISION, data: points(bars, (b) => b.contrib_top_down_sum) },
      ],
      sub: [
        { type: "histogram", name: "市場全体の変化(加重)", precision: SMALL_PRECISION, data: points(bars, (b) => b.wret, (b) => signColor(b.wret)) },
      ],
    };
  }
  return {
    unit: "%",
    main: [
      { type: "line", name: "値上がり率", color: up, precision: RATE_PRECISION, data: points(bars, (b) => ratio(b.up, b)) },
      { type: "line", name: "値下がり率", color: down, precision: RATE_PRECISION, data: points(bars, (b) => ratio(b.down, b)) },
    ],
    sub: [
      { type: "histogram", name: "時価総額加重騰落率", precision: SMALL_PRECISION, data: points(bars, (b) => b.wret, (b) => signColor(b.wret)) },
    ],
  };
}

/**
 * @param {{ modalEl, backdropEl, closeBtnEl, titleEl, statusEl, containerEl, loadingOverlayEl, timeframeInputs: NodeList,
 *           loadSeries: (query:{kind,market,sector,timeframe}) => Promise<object[]> }} deps
 */
export function createBreadthChart(deps) {
  const { modalEl, backdropEl, closeBtnEl, titleEl, statusEl, containerEl, loadingOverlayEl, timeframeInputs, loadSeries } = deps;
  let chart = null;
  let current = null; // { kind, market, sector, label }
  let requestSeq = 0; // 足種を素早く切り替えたとき、古い応答で描き直さないための連番

  const selectedTimeframe = () => [...timeframeInputs].find((i) => i.checked)?.value ?? "1d";

  function destroyChart() {
    if (chart) { chart.remove(); chart = null; }
  }

  function draw(spec, theme) {
    destroyChart();
    const LW = window.LightweightCharts;
    // 設定は chart-main.js の createChart と同じ構成（ペイン区切り・軸の枠線・グリッド・ロケール）
    chart = LW.createChart(containerEl, {
      autoSize: true,
      layout: {
        background: { color: theme.background },
        textColor: theme.textColor,
        panes: { separatorColor: theme.paneSeparator, separatorHoverColor: theme.paneSeparator, enableResize: true },
      },
      rightPriceScale: { visible: true, borderVisible: true, borderColor: theme.border, minimumWidth: 64 },
      timeScale: { borderVisible: true, borderColor: theme.border, timeVisible: false, secondsVisible: false,
                   fixLeftEdge: true, fixRightEdge: true, tickMarkSpacing: 50 },
      grid: { vertLines: { color: theme.gridVert }, horzLines: { color: theme.gridHorz } },
      crosshair: { mode: LW.CrosshairMode.Normal },
      localization: { locale: "ja-JP", dateFormat: "yyyy/MM/dd" },
    });
    chart.timeScale().applyOptions({ tickMarkFormatter: formatTickMark });

    const add = (def, paneIndex) => {
      const precision = def.precision ?? RATE_PRECISION;
      const common = { title: def.name, priceFormat: { type: "price", precision, minMove: 10 ** -precision } };
      const series = def.type === "histogram"
        ? chart.addSeries(LW.HistogramSeries, common, paneIndex)
        : chart.addSeries(LW.LineSeries, { ...common, color: def.color, lineWidth: MAIN_LINE_WIDTH }, paneIndex);
      series.setData(def.data);
    };
    spec.main.forEach((d) => add(d, 0));
    spec.sub.forEach((d) => add(d, SUB_PANE_INDEX));
    // メイン:サブ = 既存チャートの価格ペイン:サブペインの比率に合わせる
    const panes = chart.panes();
    panes[0]?.setStretchFactor(PANE_STRETCH.price);
    panes[SUB_PANE_INDEX]?.setStretchFactor(PANE_STRETCH.macd);
    chart.timeScale().fitContent();
  }

  async function render() {
    const seq = ++requestSeq;
    setOverlay(loadingOverlayEl, true);
    statusEl.textContent = "";
    try {
      const bars = await loadSeries({ ...current, timeframe: selectedTimeframe() });
      if (seq !== requestSeq) return;
      if (bars.length === 0) { destroyChart(); statusEl.textContent = "表示できるデータがありません。"; return; }
      const theme = getTheme();
      const spec = buildChartSpec(current.kind, bars, theme);
      statusEl.textContent = `${bars.length} 本（単位: ${spec.unit}）`;
      draw(spec, theme);
    } catch (e) {
      if (seq === requestSeq) { destroyChart(); statusEl.textContent = "データの取得に失敗しました。"; }
    } finally {
      // 足種を素早く切り替えた場合、古い通信の完了で新しい通信のオーバーレイを消さない
      if (seq === requestSeq) setOverlay(loadingOverlayEl, false);
    }
  }

  function open(target) {
    current = target;
    titleEl.textContent = target.label;
    modalEl.hidden = false;
    render();
  }

  function close() {
    requestSeq++;
    setOverlay(loadingOverlayEl, false);
    modalEl.hidden = true;
    destroyChart();
  }

  timeframeInputs.forEach((input) => input.addEventListener("change", () => current && render()));
  closeBtnEl.addEventListener("click", close);
  backdropEl.addEventListener("click", close);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !modalEl.hidden) close(); });

  return { open, close };
}
