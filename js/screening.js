const startBtn = document.getElementById("startBtn");
const cancelBtn = document.getElementById("cancelBtn");
const elapsedTimeEl = document.getElementById("elapsedTime");
const tbody = document.querySelector("#resultTable tbody"); 

const dateSelect = document.getElementById("dateSelect");                     // date_ranking 用
const ratioDateSelect = document.getElementById("ratioDateSelect");           // ratio 用
const heuristicsDateSelect = document.getElementById("heuristicsDateSelect"); // heuristics 用
const blockDateSelect = document.getElementById("blockDateSelect");           // block（超大口検出）用
const dateDownSelect = document.getElementById("dateDownSelect");             // 値下がり率ランキング用
const marginBbDateSelect = document.getElementById("marginBbDateSelect");     // 信用倍率×ボリンジャー用
const shortEntryDateSelect = document.getElementById("shortEntryDateSelect"); // 空売りエントリー検出用
const bottomEntryDateSelect = document.getElementById("bottomEntryDateSelect"); // 下げ止まり（買い）検出用
const distributionDateSelect = document.getElementById("distributionDateSelect"); // 売り抜け検出（日足）用

// お気に入りモードで実行できるモードの一覧（表示順もこの並びに従う）。
// compare・symbolSearch は対象外（理由は main.py の ALLOWED_FAVORITE_MODES を参照）。
const FAVORITE_MODES = [
  "ratio", "date", "dateDown", "block", "marginBb",
  "shortEntry", "bottomEntry", "distribution", "heuristics",
];

const FAVORITE_MODE_LABELS = {
  ratio: "出来高×上髭",
  date: "値上がり率ランキング",
  dateDown: "値下がり率ランキング",
  block: "超大口検出",
  marginBb: "信用倍率×ボリンジャー",
  shortEntry: "空売りエントリー",
  bottomEntry: "下げ止まり買い",
  distribution: "売り抜け検出（日足）",
  heuristics: "経験則判定（heuristics）",
};

// select の値をそのまま API パラメータとして送るモードの「パラメータ名 → 要素 id」。
// collectFavoriteParams()（保存時に読む）と buildFavoriteQueryParams()（実行時に
// 送るキーの許可リスト）の両方がこの定義を参照する。startScreening() 側の同等の
// 対応表とは意図的に別管理（favorite 側の独立性を保つ。仕様書の favorite.execution を参照）。
const FAVORITE_SELECT_PARAM_IDS = {
  bottomEntry: {
    bottom: "bottomEntryBottomSelect",
    min_drop: "bottomEntryMinDropSelect",
    min_climax_ratio: "bottomEntryMinClimaxRatioSelect",
    min_climax_drop: "bottomEntryMinClimaxDropSelect",
    max_retest_vol: "bottomEntryMaxRetestVolSelect",
  },
  distribution: {
    min_market_cap: "distributionMinMarketCapSelect",
    min_vol_ratio: "distributionMinVolRatioSelect",
    min_body_drop: "distributionMinBodyDropSelect",
    max_high_gap: "distributionMaxHighGapSelect",
    min_rise: "distributionMinRiseSelect",
  },
};

// お気に入り実行時、モードごとに「最新の日付」を取得する日付セレクタ。
// 各セレクタは日付降順（新しい日付が先頭）で構築されるため、options[0]（先頭の
// option。ユーザーがそのパネルで選択を変えていても影響されない）を「最新日付」
// として用いる（.value ではなく options[0].value を使う点に注意）。
const FAVORITE_MODE_DATE_SELECT = {
  ratio: ratioDateSelect,
  date: dateSelect,
  dateDown: dateDownSelect,
  block: blockDateSelect,
  marginBb: marginBbDateSelect,
  shortEntry: shortEntryDateSelect,
  bottomEntry: bottomEntryDateSelect,
  distribution: distributionDateSelect,
  heuristics: heuristicsDateSelect,
};

const loadingOverlay = document.getElementById("loadingOverlay");

let abortController = null;
let currentResults = [];
let sortState = {};
// compare モードで直近に描画した比較先日付一覧（YYYYMMDD昇順）。
// showResults() の再描画（ソート等）時に updateTableHeader と同じ列構成を
// 再現するため、startScreening() が設定する（2026-07 追加）。
let currentCompareDateList = [];
let elapsedSeconds = 0;

// お気に入り（モード → 保存済みパラメータ）。{} は「1件も登録されていない」を表す。
// data/favorites.json（webapp-frontend リポジトリ）の内容をそのまま保持する。
let favoritesState = {};
let timerId = null;

const API_BASE_URL = "https://yfinance-api-fe86988c-d3b4-f1c6-640d.onrender.com";

// ------------------------------------------------------------------
// お気に入りモード（2026-09 追加）
//
// review.js の「復習ページ」機能（しおり・メモ）が確立した「読み取りは
// GitHub Raw に直接、書き込みは合言葉付きで Render 経由」というパターンを
// そのまま踏襲する。書き込みトークン（REVIEW_GITHUB_TOKEN）・合言葉
// （REVIEW_API_SECRET）はいずれも review 機能と共用（バックエンドの
// main.py 側で共用していることに対応。新規のトークン・環境変数は発行していない）。
// REVIEW_REPO_OWNER / REVIEW_REPO_NAME / REVIEW_REPO_BRANCH・
// REVIEW_SECRET_STORAGE_KEY・getReviewSecret()/clearReviewSecret() は
// review.js に定義されているものと同じ値・同じロジックだが、review.html と
// index.html は別ページ（別スクリプトファイル）であるため、review.js の
// コメントに合わせてここでも二重管理する（リポジトリ名やブランチ・合言葉の
// 保存キーを変更する場合は両ファイルを修正すること）。
// ------------------------------------------------------------------
const REVIEW_REPO_OWNER = "yt-f6d34a22-537c-e881-530f-f9e7a956a78b";
const REVIEW_REPO_NAME = "webapp-frontend";
const REVIEW_REPO_BRANCH = "main";

const FAVORITES_RAW_URL =
  `https://raw.githubusercontent.com/${REVIEW_REPO_OWNER}/${REVIEW_REPO_NAME}` +
  `/refs/heads/${REVIEW_REPO_BRANCH}/data/favorites.json`;

// review.js の getReviewSecret() と同じ localStorage キー。同じ合言葉を
// 使い回す（review.html で一度入力済みなら index.html 側での再入力は不要）。
const REVIEW_SECRET_STORAGE_KEY = "reviewApiSecret";

function getReviewSecret() {
  let secret = localStorage.getItem(REVIEW_SECRET_STORAGE_KEY);
  if (!secret) {
    secret = window.prompt(
      "お気に入りの保存には合言葉が必要です。合言葉を入力してください（この端末に保存され、次回以降は不要です）。"
    );
    if (secret) {
      localStorage.setItem(REVIEW_SECRET_STORAGE_KEY, secret);
    }
  }
  return secret || null;
}

function clearReviewSecret() {
  localStorage.removeItem(REVIEW_SECRET_STORAGE_KEY);
}

// heuristicsの種別
const HEURISTICS_TYPES = [
  {
    group_label: "移動平均線の傾き",
    trend_direction_css: "th-bg-trend-either",
    items: [
      { key: "TECH_MA_SLOPE_DAILY",   label: "日足" },
      { key: "TECH_MA_SLOPE_WEEKLY",  label: "週足" },
      { key: "TECH_MA_SLOPE_MONTHLY", label: "月足" }
    ]
  },
  {
    group_label: "移動平均線の位置",
    trend_direction_css: "th-bg-trend-either",
    items: [
      { key: "TECH_MA_POSITION_DAILY",   label: "日足" },
      { key: "TECH_MA_POSITION_WEEKLY",  label: "週足" },
      { key: "TECH_MA_POSITION_MONTHLY", label: "月足" }
    ]
  },
  {
    group_label: "パーフェクトオーダー",
    trend_direction_css: "th-bg-trend-up",
    items: [
      { key: "TECH_PERFECT_ORDER_DAILY",   label: "日足" },
      { key: "TECH_PERFECT_ORDER_WEEKLY",  label: "週足" },
      { key: "TECH_PERFECT_ORDER_MONTHLY", label: "月足" }
    ]
  },
  {
    group_label: "逆パーフェクトオーダー",
    trend_direction_css: "th-bg-trend-down",
    items: [
      { key: "TECH_REVERSE_PERFECT_ORDER_DAILY",   label: "日足" },
      { key: "TECH_REVERSE_PERFECT_ORDER_WEEKLY",  label: "週足" },
      { key: "TECH_REVERSE_PERFECT_ORDER_MONTHLY", label: "月足" }
    ]
  },
  {
    group_label: "パーフェクトオーダー前夜",
    trend_direction_css: "th-bg-trend-up",
    items: [
      { key: "TECH_PRE_PERFECT_ORDER_DAILY",   label: "日足" },
      { key: "TECH_PRE_PERFECT_ORDER_WEEKLY",  label: "週足" },
      { key: "TECH_PRE_PERFECT_ORDER_MONTHLY", label: "月足" }
    ]
  },
  {
    group_label: "逆パーフェクトオーダー前夜",
    trend_direction_css: "th-bg-trend-down",
    items: [
      { key: "TECH_PRE_REVERSE_PERFECT_ORDER_DAILY",   label: "日足" },
      { key: "TECH_PRE_REVERSE_PERFECT_ORDER_WEEKLY",  label: "週足" },
      { key: "TECH_PRE_REVERSE_PERFECT_ORDER_MONTHLY", label: "月足" }
    ]
  },
  {
    group_label: "移動平均線の収束",
    trend_direction_css: "th-bg-trend-up",
    items: [
      { key: "TECH_MA_CONGESTION", label: "移動平均線の収束" }
    ]
  },
  {
    group_label: "移動平均線の拡散",
    trend_direction_css: "th-bg-trend-either",
    items: [
      { key: "TECH_MA_SPREAD",     label: "移動平均線の拡散" }
    ]
  },
  {
    group_label: "100MAトレンド",
    trend_direction_css: "th-bg-trend-either",
    items: [
      { key: "TECH_MA100_TREND", label: "100MAトレンド" }
    ]
  },
  {
    group_label: "下半身・逆下半身",
    trend_direction_css: "th-bg-trend-either",
    items: [
      { key: "TECH_KAHANSHIN",       label: "下半身",     trend_direction_css: "th-bg-trend-up" },
      { key: "TECH_GYAKU_KAHANSHIN", label: "逆下半身",   trend_direction_css: "th-bg-trend-down" }
    ]
  },
  {
    group_label: "5MA更新",
    trend_direction_css: "th-bg-trend-either",
    items: [
      { key: "TECH_5MA_UPDATE", label: "5MA更新" }
    ]
  },
  {
    group_label: "酒田五法",
    trend_direction_css: "th-bg-trend-either",
    items: [
      { key: "TECH_SAKATA_TRIPLE_TOP",    label: "三尊天井",   trend_direction_css: "th-bg-trend-down" },
      { key: "TECH_SAKATA_TRIPLE_BOTTOM", label: "逆三尊",     trend_direction_css: "th-bg-trend-up" },
      { key: "TECH_SAKATA_SANKU_UP",      label: "三空（上）", trend_direction_css: "th-bg-trend-up" },
      { key: "TECH_SAKATA_SANKU_DOWN",    label: "三空（下）", trend_direction_css: "th-bg-trend-down" },
      { key: "TECH_SAKATA_SANPEI_UP",     label: "三兵（上）", trend_direction_css: "th-bg-trend-up" },
      { key: "TECH_SAKATA_SANPEI_DOWN",   label: "三兵（下）", trend_direction_css: "th-bg-trend-down" },
      { key: "TECH_SAKATA_SANPO_UP",      label: "三法（上）", trend_direction_css: "th-bg-trend-up" },
      { key: "TECH_SAKATA_SANPO_DOWN",    label: "三法（下）", trend_direction_css: "th-bg-trend-down" }
    ]
  },
  {
    group_label: "パターン",
    trend_direction_css: "th-bg-trend-either",
    items: [
      { key: "TECH_HEAD_AND_SHOULDERS", label: "ヘッド＆ショルダー",  trend_direction_css: "th-bg-trend-down" },
      { key: "TECH_DOUBLE_BOTTOM",      label: "ダブルボトム",        trend_direction_css: "th-bg-trend-up" },
      { key: "TECH_NICHI_DAI",          label: "N大",                trend_direction_css: "th-bg-trend-up" },
      { key: "TECH_GYAKU_NICHI_DAI",    label: "逆N大",              trend_direction_css: "th-bg-trend-down" },
      { key: "TECH_IN_IN_HARAMI",       label: "陰の陰はらみ",        trend_direction_css: "th-bg-trend-up" },
      { key: "TECH_RED_BLUE_CROSS",     label: "赤と青の交差",        trend_direction_css: "th-bg-trend-up" },
      { key: "TECH_RETURN_SELL_END",    label: "戻り待ち売り後",      trend_direction_css: "th-bg-trend-up" },
      { key: "TECH_DOWN_TREND_END",     label: "下降相場の終わり",    trend_direction_css: "th-bg-trend-up" },
      { key: "TECH_MOMIAI",             label: "揉み合い",           trend_direction_css: "th-bg-trend-up" }
    ]
  },
  {
    group_label: "物別れ",
    trend_direction_css: "th-bg-trend-either",
    items: [
      { key: "TECH_MONOWAKARE",              label: "物別れ" },
      { key: "TECH_MONOWAKARE_RED_BLUE_CROSS", label: "物別れ（赤青クロス）" }
    ]
  },
  {
    group_label: "9の法則",
    trend_direction_css: "th-bg-trend-either",
    items: [
      { key: "TECH_RULE9_DAILY",  label: "日足" },
      { key: "TECH_RULE9_WEEKLY", label: "週足" }
    ]
  },
  {
    group_label: "BBゾーンブレイク",
    trend_direction_css: "th-bg-trend-up",
    items: [
      { key: "TECH_BB_ZONE_BREAK_DAILY",   label: "日足" },
      { key: "TECH_BB_ZONE_BREAK_WEEKLY",  label: "週足" },
      { key: "TECH_BB_ZONE_BREAK_MONTHLY", label: "月足" }
    ]
  },
  {
    group_label: "ボックスレンジ",
    items: [
      { key: "TECH_BOX_RANGE", label: "ボックスレンジ" }
    ]
  },
  {
    group_label: "過熱",
    trend_direction_css: "th-bg-trend-down",
    items: [
      { key: "TECH_OVERHEAT", label: "過熱" }
    ]
  },
  {
    group_label: "グランビル",
    trend_direction_css: "th-bg-trend-either",
    items: [
      { key: "TECH_GRANVILLE", label: "グランビル" }
    ]
  },
  {
    group_label: "トレンドサイクル進行度",
    trend_direction_css: "th-bg-trend-either",
    items: [
      { key: "TECH_CYCLE_PROGRESS", label: "トレンドサイクル進行度", trend_direction_css: "th-bg-trend-up" }
    ]
  },
  {
    group_label: "節目",
    trend_direction_css: "th-bg-trend-either",
    items: [
      { key: "TECH_FUSHIME_UP",   label: "レジスタンス", trend_direction_css: "th-bg-trend-up" },
      { key: "TECH_FUSHIME_DOWN", label: "サポート", trend_direction_css: "th-bg-trend-down" }
    ]
  }
];

/* ============================================================
   表示用ユーティリティ
============================================================ */
function boolMark(v) {
  return v === true ? "○" : v === false ? "×" : "";
}

function formatDirectionMark(direction) {
  return direction === "up" ? "↗" :
         direction === "down" ? "↘" :
         direction === "flat" ? "－" : "";
}

/**
 * 時価総額（円）を億円単位の文字列に整形する。
 * 発行済株式数が market_cap.json に存在しない銘柄は null が返る想定のため、
 * その場合は "-" を表示する（全モード共通の時価総額列で使用）。
 */
function formatMarketCap(yen) {
  if (yen == null) return "-";
  return `${(yen / 1e8).toLocaleString(undefined, { maximumFractionDigits: 1, minimumFractionDigits: 1 })}億円`;
}

/**
 * 市場区分（API の r.市場区分 ＝ data_j.xlsx「市場・商品区分」の元の区分名）の表示用ラベル。
 * プライム／スタンダード／グロースのみを対象とし（内国株式・外国株式は同一ラベル）、
 * ETF・REIT 等の対象外区分および欠損は formatMarketSegment() が "-" を返す。
 * 表示対象の区分を増やす場合は、この Map へ1行追加する。
 */
const MARKET_SEGMENT_LABELS = new Map([
  ["プライム（内国株式）",     "プライム"],
  ["プライム（外国株式）",     "プライム"],
  ["スタンダード（内国株式）", "スタンダード"],
  ["スタンダード（外国株式）", "スタンダード"],
  ["グロース（内国株式）",     "グロース"],
  ["グロース（外国株式）",     "グロース"],
]);

/** 市場区分の画面表示用文字列。対象外・欠損は "-"（時価総額列と同じ表記）。 */
function formatMarketSegment(segment) {
  return MARKET_SEGMENT_LABELS.get(segment) ?? "-";
}

/**
 * 空売りエントリー検出（shortEntry）の「局面」（API の r.局面）の表示用ラベル。
 * 値は scripts/lib/short_entry_conditions.js の phase と一致させる。
 * 局面を増やす場合は、この Map へ1行追加する。
 */
const SHORT_ENTRY_PHASE_LABELS = new Map([
  ["entry",    "エントリー"],
  ["rebound",  "監視（反発中）"],
  ["approach", "監視（接近）"],
]);

/**
 * 下げ止まり買い（bottomEntry）の「局面」（API の r.局面）の表示用ラベル。
 * 値は scripts/lib/bottom_entry_conditions.js の phase と一致させる。
 * 局面を増やす場合は、この Map へ1行追加する。
 */
const BOTTOM_ENTRY_PHASE_LABELS = new Map([
  ["entry",    "エントリー（底確認）"],
  ["retest",   "監視（底確認中）"],
  ["approach", "監視（底へ接近）"],
]);

/**
 * 増減を表す数値・パーセント値の符号付き文字列を生成する。
 * 正の値には "+" を付与し、0・負の値はそのまま表示する（負の値は数値自体に "-" を含むため）。
 * 2026-07追加: 従来 compare モードの増減（円/％）列にのみ符号を付与しており、
 * date モードの値上がり率には符号が付いていなかった（block モード・ratio モードの
 * 前日比は既に符号付きだった）。表記をモード間で統一するため、符号付与ロジックを
 * ここへ集約し、該当する全モードの画面表示・CSV出力の双方から共通で呼び出す。
 */
function formatSignedNumber(value) {
  return `${value > 0 ? "+" : ""}${value}`;
}

function formatSignedPercent(value) {
  return `${formatSignedNumber(value)}%`;
}

/**
 * 増減額（円）のように、桁数が大きくなり得る符号付き整数を画面表示用に整形する。
 * 2026-07追加: compareモードの「増減（円）」列は数千円〜数万円規模になることがあり、
 * 桁が読み取りづらかったためカンマ区切りを追加する。formatSignedNumber（符号付与のみ）
 * とは別関数にしているのは、CSV出力（buildCsvRow）側は他の数値列同様カンマなしの
 * 素の数値のまま保つ方針のため（CSVはExcel等での再計算・別ツールへの取り込みを
 * 想定しており、カンマ区切りにすると数値としてそのまま扱えなくなるおそれがある。
 * 一方、符号のみの付与（+/-）は Number() でも解釈できる形式のためCSV側にも適用済み）。
 * 画面表示専用の用途にのみ使用すること。
 */
function formatSignedInteger(value) {
  return `${value > 0 ? "+" : ""}${value.toLocaleString()}`;
}

/**
 * innerHTML へ埋め込む外部由来の文字列（規制内容＝楽天証券ページのスクレイピング結果等）を
 * HTML エスケープする。信用倍率×ボリンジャーモードの規制内容列で使用する。
 */
function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

/**
 * 銘柄検索（symbolSearch）は結果の列構成が信用倍率×ボリンジャー（marginBb）と同一。
 * 列構成を複製せず同じ分岐で扱うための判定関数。
 * marginBb と同じ列を使うモードが増えた場合は、ここへ追加する。
 */
function usesMarginBbColumns(mode) {
  return mode === "marginBb" || mode === "symbolSearch";
}

/** 値が欠損（null/undefined）の場合は "-"、そうでなければ fn(value) の結果を返す。 */
function formatOrDash(value, fn) {
  return value == null ? "-" : fn(value);
}

/**
 * 銘柄検索の基準日（常に最新日）を返す。
 * #marginBbDateSelect は BB 算出に必要な履歴（MARGIN_BB_PERIOD 営業日）を確保できる日付のみを
 * 降順で保持しているため、options[0] が「BB を算出できる最新日」になる
 * （favorite モードの resolveLatestDate と同じ考え方。.value ではなく options[0] を使う）。
 * 日付一覧の読み込み前・失敗時は "" を返す。
 */
function resolveSymbolSearchDate() {
  return marginBbDateSelect.options[0]?.value ?? "";
}

/* ============================================================
   CSV ダウンロード
============================================================ */

/**
 * CSV セル値をエスケープする（RFC 4180 準拠）
 * ダブルクォート・カンマ・改行を含む場合はダブルクォートで囲む
 * @param {*} value
 * @returns {string}
 */
function escapeCsvCell(value) {
  const str = (value === null || value === undefined) ? "" : String(value);
  if (str.includes('"') || str.includes(',') || str.includes('\n') || str.includes('\r')) {
    return '"' + str.replaceAll('"', '""') + '"';
  }
  return str;
}

/**
 * heuristics モードの TECH_* 値を画面表示と同等のテキストに変換する
 * specifications.json の cellRendering 定義に準拠
 * @param {string} key   TECH_* キー名
 * @param {*}      val   セル値
 * @returns {string}
 */
function techValueToText(key, val) {
  switch (key) {
    // --- 酒田五法（数値 or null） ---
    case "TECH_SAKATA_TRIPLE_TOP":
    case "TECH_SAKATA_TRIPLE_BOTTOM":
    case "TECH_SAKATA_SANKU_UP":
    case "TECH_SAKATA_SANKU_DOWN":
    case "TECH_SAKATA_SANPEI_UP":
    case "TECH_SAKATA_SANPEI_DOWN":
    case "TECH_SAKATA_SANPO_UP":
    case "TECH_SAKATA_SANPO_DOWN":
      return val ? "○" : "";

    // --- 9の法則（オブジェクト） ---
    case "TECH_RULE9_DAILY":
    case "TECH_RULE9_WEEKLY":
      if (!val || !val.direction) return "";
      return `${formatDirectionMark(val.direction)}（${val.count} 本目）`;

    // --- グランビル（オブジェクト） ---
    case "TECH_GRANVILLE":
      if (!val || !val.direction) return "";
      return `${formatDirectionMark(val.direction)}（${val.count}）`;

    // --- 節目（オブジェクト） ---
    case "TECH_FUSHIME_UP":
    case "TECH_FUSHIME_DOWN":
      if (!val || !val.price) return "";
      return `${val.price}（${val.tryCount}回）`;

    // --- トレンドサイクル進行度（オブジェクト or null） ---
    case "TECH_CYCLE_PROGRESS":
      if (!val || !val.direction) return "";
      return `${formatDirectionMark(val.direction)}（${val.count}日）`;

    // 上記以外
    default:
      switch (typeof val) {
        case "string":  return formatDirectionMark(val);
        case "boolean": return boolMark(val);
        default:        return "";
      }
  }
}

/* ============================================================
   結果テーブル 列定義（2026-07追加）

   各モードの列（ラベル・寄せ・値の整形方法）を1箇所（COLUMNS）にまとめ、
   ヘッダー生成（updateTableHeader）・データ行生成（showResults）の両方が
   同じ定義を参照する。従来はモードごとに <th>/<td> のマークアップを個別に
   ベタ書きしており、
   　・寄せクラス（cell-num/cell-text）の付け忘れ
   　・ヘッダーとデータ行で表記（符号の有無等）が食い違う
   といった不整合が起きやすかった。列定義を一元化することでこれらを
   構造的に防ぐ。

   align: "num"（右寄せ・cell-num） | "text"（左寄せ・cell-text）
          | undefined（既定の中央寄せ、記号・短い分類ラベル用）

   ratio/date/block（1行ヘッダー・1行データの単純な表）は renderHeaderRow() /
   renderDataCells() で列定義から直接HTML化する。heuristics/compare
   （2行ヘッダー・rowspan/colspanあり）は表の構造自体が複雑なため、
   従来通り個別にHTMLを組み立てるが、コード・銘柄名・時価総額・スコアなど
   モード間で共通する列は COLUMNS の定義（align・format）をそのまま参照し、
   表示は重複させない。
   ============================================================ */
const COLUMNS = {
  // --- 複数モード共通の固定列 ---
  code:      { label: "コード",   format: r => r.コード },
  name:      { label: "銘柄名",   align: "text", format: r => r.銘柄名 },
  marketSegment: { label: "市場区分", align: "text", format: r => formatMarketSegment(r.市場区分) },
  marketCap: { label: "時価総額", align: "num",  format: r => formatMarketCap(r.時価総額) },
  score:     { label: "スコア",   align: "num",  format: r => r.スコア },

  // --- ratio モード ---
  ratioClose: { label: "終値", align: "num", format: r => r.終値.toLocaleString() },
  // 2026-07修正：従来「出来高（前日出来高 / 前日比%）」の1列に3つの数値をまとめて
  // 表示していたが、括弧内の桁数が行によって異なり、数値の位置が縦に揃わず
  // 読みにくかった。CSV出力（buildCsvHeaders/buildCsvRow）は元々3列に分かれて
  // いたため、それに合わせて画面表示側も列を分割する。
  ratioVolume:       { label: "出来高", align: "num", format: r => r.出来高.toLocaleString() },
  ratioVolumePrev:   { label: "前日出来高", align: "num", format: r => r.前日出来高.toLocaleString() },
  ratioVolumeChange: { label: "出来高前日比", align: "num", format: r => formatSignedPercent(r.出来高前日比) },
  ratioTradingValue: { label: "売買代金", align: "num", format: r => r.売買代金.toLocaleString() },
  // 2026-07修正：「上髭実体比%（上髭 / 実体）」も同様の理由で3列に分割する。
  ratioShadowRatio: { label: "上髭実体比%", align: "num", format: r => `${(r.上髭実体比 * 100).toFixed(1)}%` },
  ratioShadowUpper: { label: "上髭", align: "num", format: r => r.上髭.toLocaleString() },
  ratioShadowBody:  { label: "実体", align: "num", format: r => r.実体.toLocaleString() },

  // --- date モード ---
  dateChangeRate: { label: "値上がり率", align: "num", format: r => formatSignedPercent(r.値上がり率) },
  dateTodayClose: { label: "終値", align: "num", format: r => r.当日終値.toLocaleString() },   // ヘッダーラベルは呼び出し側で当日日付ラベルに差し替える
  datePrevClose:  { label: "前日終値", align: "num", format: r => r.前日終値.toLocaleString() },
  // 2026-12 追加：出来高・売買代金（ratio モードの同名列と同じ表示〔toLocaleString()によるカンマ区切り〕）。
  // ただし date_ranking は出来高が欠損した銘柄もランキングに含める（null になり得る）ため、
  // ratio モードの列定義（ratioVolume・ratioTradingValue）は流用せず、欠損時に「-」を表示する専用の定義にしている。
  dateVolume:       { label: "出来高", align: "num", format: r => formatOrDash(r.出来高, v => v.toLocaleString()) },
  dateTradingValue: { label: "売買代金", align: "num", format: r => formatOrDash(r.売買代金, v => v.toLocaleString()) },

  // --- block モード（超大口検出） ---
  blockDetectCount: { label: "検出件数", align: "num", format: r => r.検出件数 },
  blockMaxValue:    { label: "最大売買代金", align: "num",
    format: r => `${(r.最大売買代金 / 1e8).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}億円` },
  blockDetectTime:  { label: "検出時刻", format: r => r.検出時刻 },
  blockPriceChange: { label: "価格変化率", align: "num", format: r => formatSignedPercent(r.価格変化率) },
  blockType:        { label: "タイプ", format: r => r.タイプ },
  // 2026-07修正：日次売買代金（億円換算後の値）が大きい銘柄で桁が読み取りづらかったため、
  // toFixed() から toLocaleString()（カンマ区切り）へ変更。小数点以下2桁を維持するため
  // minimumFractionDigits/maximumFractionDigits を明示する。
  blockDailyValue:  { label: "日次売買代金", align: "num",
    format: r => `${(r.日次売買代金 / 1e8).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}億円` },

  // --- marginBb モード（信用倍率 × ボリンジャーバンド） ---
  // 2026-10 変更：銘柄検索（symbolSearch）は信用データ・日足が無い銘柄も結果に含めるため、
  // 欠損（null）を「-」表示にする。marginBb は絞り込み条件で欠損が除外済みのため従来と同一の表示。
  marginBbClose:    { label: "終値", align: "num", format: r => formatOrDash(r.終値, v => v.toLocaleString()) },   // ヘッダーは呼び出し側で検索日付ラベルへ差し替える
  marginBbPosition: { label: "BB位置（σ）", align: "num",
    format: r => formatOrDash(r.BB位置, v => `${v > 0 ? "+" : ""}${v.toFixed(2)}σ`) },
  // 信用倍率 null は「売残0」（倍率∞）を表す（バックエンドは JSON で∞を表現できないため null で返す）。
  // ただし売残自体が null の場合は信用データなし（銘柄検索でのみ発生）のため「-」とする。
  marginBbRatio:    { label: "信用倍率", align: "num",
    format: r => r.信用売残 == null ? "-"
      : r.信用倍率 == null ? "∞（売残0）"
      : `${r.信用倍率.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}倍` },
  marginBbBuyBalance:  { label: "買残（株）", align: "num", format: r => formatOrDash(r.信用買残, v => v.toLocaleString()) },
  marginBbSellBalance: { label: "売残（株）", align: "num", format: r => formatOrDash(r.信用売残, v => v.toLocaleString()) },
  marginBbBuy:      { label: "制度信用（買い建て）", format: r => boolMark(r.制度信用買い建て) },
  marginBbSell:     { label: "制度信用（売り建て）", format: r => boolMark(r.制度信用売り建て) },
  marginBbRegulation: { label: "規制内容", align: "text", format: r => escapeHtml((r.規制 ?? []).join("、")) },

  // --- shortEntry モード（空売りエントリー検出） ---
  shortEntryPhase:       { label: "局面", align: "text", format: r => SHORT_ENTRY_PHASE_LABELS.get(r.局面) ?? "-" },
  shortEntryRebound:     { label: "反発回数", align: "num", format: r => `${r.反発回数}回` },
  shortEntryClose:       { label: "終値", align: "num", format: r => r.終値.toLocaleString() },   // ヘッダーは呼び出し側で検索日付ラベルへ差し替える
  shortEntryMaGap:       { label: "50日線乖離率", align: "num", format: r => formatSignedPercent(r.MA50乖離率) },
  shortEntryNeckline:    { label: "ネックライン", align: "num", format: r => r.ネックライン.toLocaleString() },
  shortEntryNecklineGap: { label: "ネックライン乖離率", align: "num", format: r => formatSignedPercent(r.ネックライン乖離率) },
  shortEntryHeadPrice:   { label: "天井高値", align: "num", format: r => r.天井高値.toLocaleString() },
  shortEntryHeadDate:    { label: "天井日", format: r => makeDateLabel(r.天井日) },
  shortEntryDropRate:    { label: "急落率", align: "num", format: r => formatSignedPercent(r.急落率) },
  shortEntryDropVolume:  { label: "急落時出来高倍率", align: "num", format: r => `${r.急落時出来高倍率.toFixed(1)}倍` },

  // --- bottomEntry モード（下げ止まり買い：投げ売り後の2番底・3番底の確認） ---
  bottomEntryPhase:         { label: "局面", align: "text", format: r => BOTTOM_ENTRY_PHASE_LABELS.get(r.局面) ?? "-" },
  bottomEntryNo:            { label: "番底", align: "num", format: r => `${r.番底}番底` },
  bottomEntryClose:         { label: "終値", align: "num", format: r => r.終値.toLocaleString() },   // ヘッダーは呼び出し側で検索日付ラベルへ差し替える
  bottomEntryFirstLow:      { label: "第1底（投げ売り安値）", align: "num", format: r => r.第1底.toLocaleString() },
  bottomEntryFirstLowGap:   { label: "第1底乖離率", align: "num", format: r => formatSignedPercent(r.第1底乖離率) },
  bottomEntryRetestLow:     { label: "確認安値", align: "num", format: r => formatOrDash(r.確認安値, v => v.toLocaleString()) },
  bottomEntryDropRate:      { label: "高値からの下落率", align: "num", format: r => formatSignedPercent(r.高値からの下落率) },
  bottomEntryClimaxDate:    { label: "投げ売り日", format: r => makeDateLabel(r.投げ売り日) },
  bottomEntryClimaxVolume:  { label: "投げ売り時出来高倍率", align: "num", format: r => `${r.投げ売り時出来高倍率.toFixed(1)}倍` },
  bottomEntryRetestVolume:  { label: "再テスト出来高（投げ売り日比）", align: "num", format: r => formatOrDash(r.再テスト時出来高比, v => `${Math.round(v * 100)}%`) },
  bottomEntryNecklineGap:   { label: "ネックライン乖離率", align: "num", format: r => formatSignedPercent(r.ネックライン乖離率) },

  // --- distribution モード（売り抜け検出：高値圏で出来高を伴う大陰線） ---
  distributionClose:        { label: "終値", align: "num", format: r => r.終値.toLocaleString() },   // ヘッダーは呼び出し側で検索日付ラベルへ差し替える
  distributionChange:       { label: "前日比", align: "num", format: r => formatSignedPercent(r.前日比) },
  distributionBody:         { label: "実体下落率", align: "num", format: r => formatSignedPercent(-r.実体下落率) },
  distributionVolume:       { label: "出来高倍率", align: "num", format: r => `${r.出来高倍率.toFixed(1)}倍` },
  distributionTurnover:     { label: "売買代金", align: "num", format: r => `${(r.売買代金 / 1e8).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}億円` },
  distributionHighPrice:    { label: "直近高値", align: "num", format: r => r.直近高値.toLocaleString() },
  distributionHighDate:     { label: "高値日", format: r => makeDateLabel(r.高値日) },
  distributionHighGap:      { label: "前日終値の高値乖離率", align: "num", format: r => formatSignedPercent(r.高値からの乖離率) },
  distributionRise:         { label: "直前上昇率", align: "num", format: r => formatSignedPercent(r.直前上昇率) },
};

/** COLUMNS の定義に fixed（固定列）等の表示用オーバーライドを重ねた列オブジェクトを返す。 */
function col(base, overrides = {}) {
  return { ...base, ...overrides };
}

/** 列定義（col）の align から寄せ用クラス名を求める。 */
function alignClass(column) {
  return column.align === "num" ? "cell-num" : column.align === "text" ? "cell-text" : "";
}

/** 列定義（col）1件ぶんの <td>（データ行）用 class・data-* 属性文字列を組み立てる。 */
function cellAttrs(column) {
  const classes = [column.fixed ? "fixed-col" : "", alignClass(column)].filter(Boolean).join(" ");
  const classAttr = classes ? ` class="${classes}"` : "";
  const fixedAttr = column.fixed ? " data-fixed-col" : "";
  const lastAttr  = column.fixedLast ? " data-fixed-col-last" : "";
  return `${classAttr}${fixedAttr}${lastAttr}`;
}

/**
 * 列定義（col）1件ぶんの <th>（ヘッダー行）用 class・data-* 属性文字列を組み立てる。
 * 2026-07修正：ヘッダーは列の種類（数値/文字列）によらず常に中央寄せとする方針のため、
 * cellAttrs() と異なり alignClass（cell-num/cell-text）は付与しない。
 */
function headerCellAttrs(column) {
  const classAttr = column.fixed ? ` class="fixed-col"` : "";
  const fixedAttr = column.fixed ? " data-fixed-col" : "";
  const lastAttr  = column.fixedLast ? " data-fixed-col-last" : "";
  return `${classAttr}${fixedAttr}${lastAttr}`;
}

/** 列定義配列から、1行ヘッダー（1行=1<tr>）のHTMLを生成する（ratio/date/blockモード用）。 */
function renderHeaderRow(columns) {
  return "<tr>" + columns.map(c => `<th${headerCellAttrs(c)}>${c.label}</th>`).join("") + "</tr>";
}

/** 列定義配列 + レコード r から、1行ぶんの <td> 群のHTMLを生成する（ratio/date/blockモード用）。 */
function renderDataCells(columns, r) {
  return columns.map(c => `<td${cellAttrs(c)}>${c.format(r)}</td>`).join("");
}


/**
 * 現在の表示モードに応じた CSV ヘッダ行（1行）を生成する
 * 2行ヘッダ（heuristics / compare）は「1行目（2行目）」相当を1セルへ連結してまとめる
 * @param {string} mode              ratio | date | heuristics | compare
 * @param {string} label             date モードの日付ラベル（例: 2025/06/27（金））
 * @param {string[]} compareDateList compare モード用：比較先日付一覧（YYYYMMDD昇順）
 * @returns {string[]}    ヘッダセルの配列
 */
function buildCsvHeaders(mode, label, compareDateList = []) {
  if (mode === "ratio") {
    return ["コード", "銘柄名", "市場区分", "時価総額（円）", "終値", "出来高", "前日出来高", "出来高前日比（％）", "売買代金", "上髭実体比（％）", "上髭", "実体"];
  }

  if (mode === "date" || mode === "dateDown") {
    // dateDown は同一データキー r.値上がり率（符号付き騰落率）を使い、列名のみ差し替える
    return ["コード", "銘柄名", "市場区分", "時価総額（円）", mode === "dateDown" ? "値下がり率" : "値上がり率", `${label}終値`, "前日終値", "出来高", "売買代金"];
  }

  if (mode === "block") {
    return ["コード", "銘柄名", "市場区分", "時価総額（円）", "検出件数", "最大売買代金（円）", "検出時刻", "価格変化率", "タイプ", "日次売買代金（円）"];
  }

  if (usesMarginBbColumns(mode)) {
    return ["コード", "銘柄名", "市場区分", "時価総額（円）", `${label}終値`, "BB位置（σ）", "信用倍率", "買残（株）", "売残（株）",
            "制度信用（買い建て）", "制度信用（売り建て）", "規制内容"];
  }

  if (mode === "shortEntry") {
    return ["コード", "銘柄名", "市場区分", "時価総額（円）", "局面", "反発回数", `${label}終値`, "50日線乖離率", "ネックライン",
            "ネックライン乖離率", "天井高値", "天井日", "急落率", "急落時出来高倍率（倍）"];
  }

  if (mode === "bottomEntry") {
    return ["コード", "銘柄名", "市場区分", "時価総額（円）", "局面", "番底", `${label}終値`, "第1底（投げ売り安値）", "第1底乖離率",
            "確認安値", "高値からの下落率", "投げ売り日", "投げ売り時出来高倍率（倍）", "再テスト出来高（投げ売り日比）", "ネックライン乖離率"];
  }

  if (mode === "distribution") {
    return ["コード", "銘柄名", "市場区分", "時価総額（円）", `${label}終値`, "前日比", "実体下落率", "出来高倍率（倍）", "売買代金（円）",
            "直近高値", "高値日", "前日終値の高値乖離率", "直前上昇率"];
  }

  if (mode === "heuristics") {
    // 固定列（rowspan=2 なので 1行目のみ）
    const headers = ["コード", "銘柄名", "市場区分", "時価総額（円）", "トレンド", "スコア"];

    for (const typeObj of HEURISTICS_TYPES) {
      const itemCount = typeObj.items.length;

      if (itemCount > 1) {
        // グループ複数 → 「グループ名（item.label）」
        for (const item of typeObj.items) {
          headers.push(`${typeObj.group_label}（${item.label}）`);
        }
      } else {
        const item = typeObj.items[0];
        if (typeObj.group_label === item.label) {
          // rowspan=2 の単独列 → グループ名のみ
          headers.push(typeObj.group_label);
        } else {
          // グループ名と item.label が異なる → 「グループ名（item.label）」
          headers.push(`${typeObj.group_label}（${item.label}）`);
        }
      }
    }

    return headers;
  }

  if (mode === "compare") {
    // 画面表示（横持ち）と同一の列構成に合わせる。
    // 固定列（コード・銘柄名・市場区分・時価総額・スコア・上昇/下降の予測・比較元終値）＋
    // 比較先日付ごとに「YYYY/MM/DD（曜）終値」「YYYY/MM/DD（曜）増減（円）」
    // 「YYYY/MM/DD（曜）増減（％）」の3列を横展開する（heuristics の
    // 「グループ名（item.label）」と同様、2行ヘッダ相当を1セルへ連結する方式）。
    const headers = ["コード", "銘柄名", "市場区分", "時価総額（円）", "スコア", "上昇/下降の予測", "比較元終値"];
    for (const targetDate of compareDateList) {
      const dateLabel = makeDateLabel(targetDate);
      headers.push(`${dateLabel}終値`, `${dateLabel}増減（円）`, `${dateLabel}増減（％）`);
    }
    return headers;
  }

  return [];
}

/**
 * 結果1行分のセル値配列を返す
 * @param {object} r                 結果オブジェクト（compare モードは buildCompareWideRows() が
 *                                    生成したピボット済みの横持ち行オブジェクトを渡す）
 * @param {string} mode              ratio | date | heuristics | compare
 * @param {string[]} compareDateList compare モード用：比較先日付一覧（YYYYMMDD昇順）
 * @returns {string[]}
 */
function buildCsvRow(r, mode, compareDateList = []) {
  if (mode === "ratio") {
    return [
      r.コード,
      r.銘柄名,
      r.市場区分 ?? "",
      r.時価総額 ?? "",
      r.終値,
      r.出来高,
      r.前日出来高,
      r.出来高前日比,
      r.売買代金,
      (r.上髭実体比 * 100).toFixed(2),
      r.上髭,
      r.実体
    ].map(String);
  }

  if (mode === "date" || mode === "dateDown") {
    return [
      r.コード,
      r.銘柄名,
      r.市場区分 ?? "",
      r.時価総額 ?? "",
      formatSignedPercent(r.値上がり率),
      r.当日終値,
      r.前日終値,
      r.出来高 ?? "",       // 2026-12 追加。欠損（null）は空欄。カンマ区切りにしない生数値（他モードと同じ方針）
      r.売買代金 ?? ""
    ].map(String);
  }

  if (mode === "block") {
    return [
      r.コード,
      r.銘柄名,
      r.市場区分 ?? "",
      r.時価総額 ?? "",
      r.検出件数,
      r.最大売買代金,
      r.検出時刻,
      formatSignedPercent(r.価格変化率),
      r.タイプ,
      r.日次売買代金
    ].map(String);
  }

  if (usesMarginBbColumns(mode)) {
    return [
      r.コード,
      r.銘柄名,
      r.市場区分 ?? "",
      r.時価総額 ?? "",
      r.終値 ?? "",
      r.BB位置 ?? "",
      r.信用売残 == null ? "" : (r.信用倍率 ?? "∞"),   // 売残0（倍率∞）は null で返る。売残自体が null は信用データなし（銘柄検索のみ）
      r.信用買残 ?? "",
      r.信用売残 ?? "",
      boolMark(r.制度信用買い建て),
      boolMark(r.制度信用売り建て),
      (r.規制 ?? []).join("、")
    ].map(String);
  }

  if (mode === "shortEntry") {
    return [
      r.コード,
      r.銘柄名,
      r.市場区分 ?? "",
      r.時価総額 ?? "",
      SHORT_ENTRY_PHASE_LABELS.get(r.局面) ?? "",
      r.反発回数,
      r.終値,
      formatSignedPercent(r.MA50乖離率),
      r.ネックライン,
      formatSignedPercent(r.ネックライン乖離率),
      r.天井高値,
      r.天井日,
      formatSignedPercent(r.急落率),
      r.急落時出来高倍率
    ].map(String);
  }

  if (mode === "bottomEntry") {
    return [
      r.コード,
      r.銘柄名,
      r.市場区分 ?? "",
      r.時価総額 ?? "",
      BOTTOM_ENTRY_PHASE_LABELS.get(r.局面) ?? "",
      r.番底,
      r.終値,
      r.第1底,
      formatSignedPercent(r.第1底乖離率),
      r.確認安値 ?? "",
      formatSignedPercent(r.高値からの下落率),
      r.投げ売り日,
      r.投げ売り時出来高倍率,
      r.再テスト時出来高比 ?? "",
      formatSignedPercent(r.ネックライン乖離率)
    ].map(String);
  }

  if (mode === "distribution") {
    return [
      r.コード,
      r.銘柄名,
      r.市場区分 ?? "",
      r.時価総額 ?? "",
      r.終値,
      formatSignedPercent(r.前日比),
      formatSignedPercent(-r.実体下落率),
      r.出来高倍率,
      r.売買代金,
      r.直近高値,
      r.高値日,
      formatSignedPercent(r.高値からの乖離率),
      formatSignedPercent(r.直前上昇率)
    ].map(String);
  }

  if (mode === "heuristics") {
    const cells = [
      r.コード,
      r.銘柄名,
      r.市場区分 ?? "",
      r.時価総額 ?? "",
      formatDirectionMark(r.トレンド),
      r.スコア
    ].map(String);

    for (const typeObj of HEURISTICS_TYPES) {
      for (const item of typeObj.items) {
        cells.push(techValueToText(item.key, r[item.key]));
      }
    }

    return cells;
  }

  if (mode === "compare") {
    // r は buildCompareWideRows() が生成した1銘柄1行のオブジェクト（画面表示と同一データ）。
    // 「上昇/下降の結果」は2026-07 の横持ち表示への変更で列自体を廃止しているため出力しない。
    const score = uploadedCsvScoreMap[r.コード] ?? "-";
    const cells = [
      r.コード,
      r.銘柄名,
      r.市場区分 ?? "",
      r.時価総額 ?? "",
      score,
      formatDirectionMark(r.予測) || "-",
      r.比較元終値 ?? "",
    ];

    for (const targetDate of compareDateList) {
      const cell = r.dates[targetDate];
      const toClose = cell?.比較先終値 ?? null;
      const diffYen = cell?.増減円 ?? null;
      const diffPct = cell?.増減率 ?? null;
      cells.push(
        toClose ?? "",
        diffYen != null ? formatSignedNumber(diffYen) : "",
        diffPct != null ? formatSignedPercent(diffPct) : ""
      );
    }

    return cells.map(String);
  }

  return [];
}

/**
 * 現在の currentResults を CSV ファイルとしてダウンロードする
 * ファイル名: screening_<mode>_<YYYYMMDD>.csv（compare モードのみ <比較元日付>-<比較先日付>）
 */
function downloadCsv() {
  const mode = document.querySelector('input[name="searchMode"]:checked').value;

  if (!currentResults || currentResults.length === 0) return;

  // date モードのラベル（ヘッダに使用）
  let label = "";
  if (mode === "date") {
    const d = dateSelect.value;
    const y = d.substring(0, 4);
    const m = d.substring(4, 6);
    const day = d.substring(6, 8);
    const w = ["日","月","火","水","木","金","土"][new Date(`${y}-${m}-${day}`).getDay()];
    label = `${y}/${m}/${day}（${w}）`;
  }

  // dateDown / marginBb / symbolSearch も「検索日付の終値」列のヘッダにラベルを使用する
  if (mode === "dateDown") label = makeDateLabel(dateDownSelect.value);
  if (mode === "marginBb") label = makeDateLabel(marginBbDateSelect.value);
  if (mode === "symbolSearch") label = makeDateLabel(resolveSymbolSearchDate());
  if (mode === "shortEntry") label = makeDateLabel(shortEntryDateSelect ? shortEntryDateSelect.value : "");
  if (mode === "bottomEntry") label = makeDateLabel(bottomEntryDateSelect ? bottomEntryDateSelect.value : "");
  if (mode === "distribution") label = makeDateLabel(distributionDateSelect ? distributionDateSelect.value : "");

  // compare モードは currentResults（縦持ち）を画面表示と同一の横持ちへ変換してから出力する。
  // currentCompareDateList は showResults() と同じ比較先日付一覧（列構成）を保持している。
  const csvRows = mode === "compare"
    ? buildCompareWideRows(currentResults, currentCompareDateList)
    : currentResults;

  const headers = buildCsvHeaders(mode, label, currentCompareDateList);
  const rows = csvRows.map(r => buildCsvRow(r, mode, currentCompareDateList));

  // CSV 文字列を組み立てる（RFC 4180 準拠）
  const csvLines = [headers, ...rows]
    .map(cells => cells.map(escapeCsvCell).join(","))
    .join("\r\n");

  // BOM 付き UTF-8（Excel での文字化け防止）
  const bom = "\uFEFF";
  const blob = new Blob([bom + csvLines], { type: "text/csv;charset=utf-8;" });

  // ファイル名: screening_<mode>_<YYYYMMDD>.csv
  // YYYYMMDD はスクリーニングへ指定した日付（モードごとの日付セレクタ値）。
  // compare モードは単一の対象日を持たないため、比較元日付-比較先日付とする。
  const targetDateMap = {
    ratio:      ratioDateSelect.value,
    date:       dateSelect.value,
    heuristics: heuristicsDateSelect.value,
    block:      blockDateSelect ? blockDateSelect.value : "",
    dateDown:   dateDownSelect.value,
    marginBb:   marginBbDateSelect.value,
    symbolSearch: resolveSymbolSearchDate(),
    shortEntry: shortEntryDateSelect ? shortEntryDateSelect.value : "",
    bottomEntry: bottomEntryDateSelect ? bottomEntryDateSelect.value : "",
    distribution: distributionDateSelect ? distributionDateSelect.value : "",
    compare:    (compareFromDateInput.value && document.getElementById("compareToDateSelect").value)
      ? `${compareFromDateInput.value}-${document.getElementById("compareToDateSelect").value}`
      : "",
  };
  const dateStr = targetDateMap[mode] || "";
  const fileName = dateStr
    ? `screening_${mode}_${dateStr}.csv`
    : `screening_${mode}.csv`;

  // <a> 要素でダウンロードをトリガー
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * compare モードの予測合致率を算出する
 * 予測が null の行（date / 証券コード直接入力）は集計対象外
 * @param {object[]} results - currentResults
 * @returns {{ up: {matched,total}, down: {matched,total}, all: {matched,total} } | null}
 *          予測あり行が0件の場合は null
 */
function calcMatchRate(results) {
  const predictable = results.filter(
    r => !r.error && r.予測 != null && r.比較元終値 != null && r.比較先終値 != null
  );
  if (predictable.length === 0) return null;

  let upMatched = 0, upTotal = 0;
  let downMatched = 0, downTotal = 0;

  predictable.forEach(r => {
    const actual = calcCompareResult(r.比較元終値, r.比較先終値);
    const predicted = formatDirectionMark(r.予測); // "↗" | "↘"

    if (predicted === "↗") {
      upTotal++;
      if (actual === "↗") upMatched++;
    } else if (predicted === "↘") {
      downTotal++;
      if (actual === "↘") downMatched++;
    }
  });

  const allMatched = upMatched + downMatched;
  const allTotal   = upTotal  + downTotal;

  return {
    up:   { matched: upMatched,   total: upTotal },
    down: { matched: downMatched, total: downTotal },
    all:  { matched: allMatched,  total: allTotal,
            rate: Math.round(allMatched / allTotal * 100) }
  };
}

/* ============================================================
   初期化処理
============================================================ */
/* ----------------------------------------------------------
   除外市場・商品区分：共通定義（ratio / heuristics で共有）
   選択肢・デフォルト値の変更はここ1箇所を編集すれば
   両モードに反映される。
---------------------------------------------------------- */
const EXCLUDE_MARKET_OPTIONS = [
  "ETF・ETN",
  "PRO Market",
  "REIT・ベンチャーファンド・カントリーファンド・インフラファンド",
  "出資証券",
  "グロース（内国株式）",
  "グロース（外国株式）",
  "スタンダード（内国株式）",
  "スタンダード（外国株式）",
  "プライム（内国株式）",
  "プライム（外国株式）",
];

const EXCLUDE_MARKET_DEFAULT_CHECKED = ["ETF・ETN"];

/**
 * 除外市場・商品区分のチェックボックス fieldset を EXCLUDE_MARKET_OPTIONS から
 * 動的生成し、指定コンテナ（containerId）内の [data-exclude-markets-slot] へ挿入する。
 * 生成直後は disabled（モード切替時に initSearchMode() が有効・無効を制御する）。
 */
function renderExcludeMarketsFieldset(containerId) {
  const slot = document.querySelector(`#${containerId} [data-exclude-markets-slot]`);
  if (!slot) return;

  const fieldset = document.createElement("fieldset");
  fieldset.className = "exclude-markets-fieldset";
  fieldset.disabled = true;

  // fieldset のアクセシブルな名前として legend を設定する
  // （<label> でチェックボックス群をまとめて囲むと「単一のフォームフィールドに
  //   紐付かない label」としてアクセシビリティ監査で警告されるため、
  //   フィールドセットの見出しには legend を用いる）
  const legend = document.createElement("legend");
  legend.textContent = "除外する市場・商品区分";
  fieldset.appendChild(legend);

  EXCLUDE_MARKET_OPTIONS.forEach((value, index) => {
    // 元の静的マークアップと同じ位置（4件目の後）で改行する
    if (index === 4) {
      fieldset.appendChild(document.createElement("br"));
    }

    const label = document.createElement("label");
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.dataset.role = "exclude-market-checkbox";
    checkbox.value = value;
    checkbox.checked = EXCLUDE_MARKET_DEFAULT_CHECKED.includes(value);

    label.appendChild(checkbox);
    label.appendChild(document.createTextNode(` ${value}`));
    fieldset.appendChild(label);
  });

  slot.appendChild(fieldset);
}

/**
 * ratio / heuristics 両モードの除外市場フィールドセットをまとめて生成する。
 * initSearchMode() が fieldset の有効/無効を切り替える前に、
 * 必ず window.onload の先頭で呼び出すこと。
 */
function renderExcludeMarketsFieldsets() {
  renderExcludeMarketsFieldset("ratioConditions");
  renderExcludeMarketsFieldset("heuristicsConditions");
  renderExcludeMarketsFieldset("blockConditions");
  renderExcludeMarketsFieldset("marginBbConditions");
  renderExcludeMarketsFieldset("shortEntryConditions");
  renderExcludeMarketsFieldset("bottomEntryConditions");
  renderExcludeMarketsFieldset("distributionConditions");
}

window.onload = () => {
  renderExcludeMarketsFieldsets();
  initSearchMode();
  loadDates();
  loadTradingDates();
  loadHeuristicsDates();
  loadShortEntryDates();
  loadBottomEntryDates();
  loadDistributionDates();
  initFavorites();
};

/**
 * お気に入り機能の初期化。data/favorites.json の読み込みと、
 * 各モードの条件パネルにある ☆ボタンへのイベント登録を行う。
 * ☆ボタン自体は index.html に静的に配置済み（screening.js からは
 * 生成しない。conventions に合わせ data-role/data-favorite-mode で特定する）。
 */
async function initFavorites() {
  document.querySelectorAll('[data-role="favorite-toggle-btn"]').forEach(btn => {
    btn.addEventListener("click", () => toggleFavorite(btn.dataset.favoriteMode));
  });
  await loadFavoritesRaw();
  renderFavoriteToggleButtons();
  renderFavoritePanel();
}

/**
 * favorite モードの結果表示と、他モード共通の単一テーブル表示を切り替える。
 * #favoriteResultsContainer は favorite モード専用、既存の
 * #singleResultWell（従来からある単一テーブル一式）はそれ以外のモード用。
 * 単一テーブル用の #csvDownloadBtn は favorite モードでは意味を持たない
 * （セクションごとに個別のCSVボタンを持つため）ため、あわせて隠す。
 */
function toggleResultDisplayMode(isFavorite) {
  document.getElementById("singleResultWell")?.classList.toggle("hidden", isFavorite);
  document.getElementById("favoriteResultsContainer")?.classList.toggle("hidden", !isFavorite);
  csvDownloadBtn?.classList.toggle("hidden", isFavorite);
}

/* ============================
   モード切替
============================ */
function initSearchMode() {
  const radios = document.querySelectorAll('input[name="searchMode"]');
  const ratioInputs = document.querySelectorAll("#ratioConditions input:not([type='checkbox']), #ratioConditions select");
  const ratioFieldset = document.querySelectorAll("#ratioConditions fieldset");
  const dateInputs = document.querySelectorAll("#dateConditions select");
  const heuristicsInputs = document.querySelectorAll("#heuristicsConditions select, #heuristicsConditions input[type='text']");
  const heuristicsFieldset = document.querySelectorAll("#heuristicsConditions fieldset");
  const compareFieldsets = document.querySelectorAll("#compareConditions fieldset");
  const blockInputs = document.querySelectorAll("#blockConditions input:not([type='checkbox']), #blockConditions select");
  const blockFieldset = document.querySelectorAll("#blockConditions fieldset");
  const dateDownInputs = document.querySelectorAll("#dateDownConditions select");
  const marginBbInputs = document.querySelectorAll("#marginBbConditions input:not([type='checkbox']), #marginBbConditions select");
  const marginBbFieldset = document.querySelectorAll("#marginBbConditions fieldset");
  const symbolSearchInputs = document.querySelectorAll("#symbolSearchConditions input");
  const shortEntryInputs = document.querySelectorAll("#shortEntryConditions select");
  const shortEntryFieldset = document.querySelectorAll("#shortEntryConditions fieldset");
  const bottomEntryInputs = document.querySelectorAll("#bottomEntryConditions select");
  const bottomEntryFieldset = document.querySelectorAll("#bottomEntryConditions fieldset");
  const distributionInputs = document.querySelectorAll("#distributionConditions select");
  const distributionFieldset = document.querySelectorAll("#distributionConditions fieldset");

  function updateMode() {
    const mode = document.querySelector('input[name="searchMode"]:checked').value;

    // 2026-07追加: 現在の検索モードを body の data 属性として公開する。
    // スマホ表示時、compare/heuristicsモードのみ結果グリッドのフォントサイズを
    // さらに下げる（style.css側の body[data-search-mode="..."] 参照）ために追加。
    // class ではなく data-* 属性を用いるのは、DOM要素特定用の属性は
    // id・name・data-* を使うという規約（class はスタイル調整専用）に沿うため。
    document.body.dataset.searchMode = mode;

    ratioInputs.forEach(i => i.disabled = (mode !== "ratio"));
    ratioFieldset.forEach(i => i.disabled = (mode !== "ratio"));
    dateInputs.forEach(i => i.disabled = (mode !== "date"));
    heuristicsInputs.forEach(i => i.disabled = (mode !== "heuristics"));
    heuristicsFieldset.forEach(i => i.disabled = (mode !== "heuristics"));
    compareFieldsets.forEach(i => i.disabled = (mode !== "compare"));
    blockInputs.forEach(i => i.disabled = (mode !== "block"));
    blockFieldset.forEach(i => i.disabled = (mode !== "block"));
    dateDownInputs.forEach(i => i.disabled = (mode !== "dateDown"));
    marginBbInputs.forEach(i => i.disabled = (mode !== "marginBb"));
    marginBbFieldset.forEach(i => i.disabled = (mode !== "marginBb"));
    symbolSearchInputs.forEach(i => i.disabled = (mode !== "symbolSearch"));
    shortEntryInputs.forEach(i => i.disabled = (mode !== "shortEntry"));
    shortEntryFieldset.forEach(i => i.disabled = (mode !== "shortEntry"));
    bottomEntryInputs.forEach(i => i.disabled = (mode !== "bottomEntry"));
    bottomEntryFieldset.forEach(i => i.disabled = (mode !== "bottomEntry"));
    distributionInputs.forEach(i => i.disabled = (mode !== "distribution"));
    distributionFieldset.forEach(i => i.disabled = (mode !== "distribution"));

    updateCompareSourceInputs();
  }

  radios.forEach(r => r.addEventListener("change", updateMode));
  updateMode();

  // compare モード内の入力方法（CSV/証券コード）切替
  document.querySelectorAll('input[name="compareSource"]').forEach(r => {
    r.addEventListener("change", updateCompareSourceInputs);
  });
}

/**
 * compare モードの入力方法（CSV/証券コード）に応じて
 * #compareCsvFile / #compareCodes の有効・無効を切り替える
 */
function updateCompareSourceInputs() {
  const mode = document.querySelector('input[name="searchMode"]:checked').value;
  const source = document.querySelector('input[name="compareSource"]:checked')?.value;

  const csvFileInput = document.getElementById("compareCsvFile");
  const codesInput = document.getElementById("compareCodes");
  if (!csvFileInput || !codesInput) return;

  csvFileInput.disabled = (mode !== "compare" || source !== "csv");
  codesInput.disabled   = (mode !== "compare" || source !== "code");
}

/* ============================
   compare モード：CSVアップロード処理
============================ */
const compareCsvFileInput = document.getElementById("compareCsvFile");
const compareFromDateInput = document.getElementById("compareFromDate");

// CSVファイル名（screening_<mode>_<YYYYMMDD>.csv）から日付と元モードを抽出する
// 元モード（出来高×上髭／値上がり率ランキング／heuristics）は
// アップロードcsvの予測列（上昇/下降の予測）切り替えに使用する
let uploadedCsvSourceMode = null;
let uploadedCsvCodes = [];
let uploadedCsvScoreMap = {}; // コード→スコアのマップ（CSVアップロード時のみ使用）

if (compareCsvFileInput) {
  compareCsvFileInput.addEventListener("change", async () => {
    const file = compareCsvFileInput.files[0];
    if (!file) return;

    // ファイル名: screening_<mode>_<YYYYMMDD>.csv からモードと日付を抽出
    const m = file.name.match(/^screening_(ratio|date|heuristics)_(\d{8})\.csv$/);
    if (!m) {
      alert("ファイル名がスクリーニング結果のCSV形式（screening_<mode>_<YYYYMMDD>.csv）と一致しません。");
      compareCsvFileInput.value = "";
      uploadedCsvScoreMap = {};  // スコアマップをリセット
      return;
    }

    uploadedCsvSourceMode = m[1];
    // 比較元日付の自動設定（ラジオ切替時の再設定はしない仕様のため、ここで一度だけ設定）
    // 選択肢に存在しない日付（3か月超）の場合は option を動的追加してから選択する
    setCompareFromDate(m[2]);

    uploadedCsvCodes = await extractCodesFromCsv(file);
  });
}

/**
 * アップロードされたCSVファイルからコード列の値一覧を抽出する
 * @param {File} file
 * @returns {Promise<string[]>}
 */
async function extractCodesFromCsv(file) {
  const text = await file.text();
  // BOM除去
  const cleaned = text.replace(/^\uFEFF/, "");
  const lines = cleaned.split(/\r\n|\n/).filter(l => l.length > 0);
  if (lines.length < 2) return [];

  // 1行目（ヘッダ）の「コード」列・「スコア」列インデックスを特定
  const headerCells = parseCsvLine(lines[0]);
  const codeIdx  = headerCells.indexOf("コード");
  if (codeIdx === -1) return [];

  const scoreIdx = headerCells.indexOf("スコア");  // heuristics CSV のみ存在

  // スコアマップを初期化（前回の CSV アップロード内容をクリア）
  uploadedCsvScoreMap = {};

  const codes = [];
  lines.slice(1).forEach(line => {
    const cells = parseCsvLine(line);
    const code  = cells[codeIdx];
    if (!code) return;
    codes.push(code);
    if (scoreIdx !== -1 && cells[scoreIdx] != null) {
      uploadedCsvScoreMap[code] = cells[scoreIdx];
    }
  });

  return codes;
}

/**
 * RFC 4180 準拠の簡易CSV1行パーサ（ダブルクォート対応）
 * @param {string} line
 * @returns {string[]}
 */
function parseCsvLine(line) {
  const cells = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') { inQuotes = false; }
      else { cur += ch; }
    } else {
      if (ch === '"') inQuotes = true;
      else if (ch === ',') { cells.push(cur); cur = ""; }
      else cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

/* ============================
   /dates のロード
============================ */
async function loadDates() {
  const controlsOverlay = document.getElementById("controlsLoadingOverlay");

  // サーバ通信前にオーバーレイを表示する（共通仕様）
  controlsOverlay.classList.remove("hidden");

  try {
    dateSelect.innerHTML = "";
    dateSelect.appendChild(new Option("読み込み中...", ""));

    ratioDateSelect.innerHTML = "";
    ratioDateSelect.appendChild(new Option("読み込み中...", ""));

    [dateDownSelect, marginBbDateSelect].forEach(sel => {
      sel.innerHTML = "";
      sel.appendChild(new Option("読み込み中...", ""));
    });

    const res = await fetch(`${API_BASE_URL}/dates`);
    const data = await res.json();

    if (!data.status || data.status !== "ok") {
      console.error("dates API error:", { httpStatus: res.status, body: data });
      dateSelect.innerHTML = `<option value="">取得失敗</option>`;
      ratioDateSelect.innerHTML = `<option value="">取得失敗</option>`;
      dateDownSelect.innerHTML = `<option value="">取得失敗</option>`;
      marginBbDateSelect.innerHTML = `<option value="">取得失敗</option>`;
      return;
    }

    const dates = data.dates;

    // date_ranking 用
    dateSelect.innerHTML = "";
    dates.forEach(d => dateSelect.appendChild(makeOption(d)));

    // ratio 用（最古日除外）
    ratioDateSelect.innerHTML = "";
    if (dates.length >= 2) {
      const ratioDates = dates.slice(0, dates.length - 1); // 最古日を除外
      ratioDates.forEach(d => ratioDateSelect.appendChild(makeOption(d)));
    }

    // 値下がり率ランキング用（値上がり率ランキングと同じ日付一覧）
    dateDownSelect.innerHTML = "";
    dates.forEach(d => dateDownSelect.appendChild(makeOption(d)));

    // 信用倍率×ボリンジャー用：BB算出に直近 MARGIN_BB_PERIOD 営業日ぶんの終値が必要なため、
    // 最古側の (MARGIN_BB_PERIOD - 1) 日を除外する
    // （バックエンドの BB_PERIOD〔app/bollinger.py〕と同じ値。変更する場合は両方揃えること）
    const MARGIN_BB_PERIOD = 20;
    marginBbDateSelect.innerHTML = "";
    dates.slice(0, Math.max(0, dates.length - (MARGIN_BB_PERIOD - 1)))
         .forEach(d => marginBbDateSelect.appendChild(makeOption(d)));

  } catch (e) {
    console.error("日付取得エラー:", e);
  } finally {
    // 必ずオーバーレイを非表示にする（共通仕様）
    controlsOverlay.classList.add("hidden");
  }
}

/* ============================
   /trading_dates のロード
   （compare モード：比較元日付・比較先日付の共通データソース）
============================ */
async function loadTradingDates() {
  const compareFromDateSelect = document.getElementById("compareFromDate");
  const compareToDateSelect = document.getElementById("compareToDateSelect");
  if (!compareFromDateSelect || !compareToDateSelect) return;

  const controlsOverlay = document.getElementById("controlsLoadingOverlay");

  // サーバ通信前にオーバーレイを表示する（共通仕様）
  controlsOverlay.classList.remove("hidden");

  try {
    compareFromDateSelect.innerHTML = "";
    compareFromDateSelect.appendChild(new Option("読み込み中...", ""));

    compareToDateSelect.innerHTML = "";
    compareToDateSelect.appendChild(new Option("読み込み中...", ""));

    if (blockDateSelect) {
      blockDateSelect.innerHTML = "";
      blockDateSelect.appendChild(new Option("読み込み中...", ""));
    }

    const res = await fetch(`${API_BASE_URL}/trading_dates`);
    const data = await res.json();

    if (!data.status || data.status !== "ok") {
      console.error("trading_dates API error:", { httpStatus: res.status, body: data });
      compareFromDateSelect.innerHTML = `<option value="">取得失敗</option>`;
      compareToDateSelect.innerHTML = `<option value="">取得失敗</option>`;
      if (blockDateSelect) {
        blockDateSelect.innerHTML = `<option value="">取得失敗</option>`;
      }
      return;
    }

    const dates = data.dates; // 直近3か月の市場開場日（降順）

    // 比較元日付（デフォルト＝先頭＝最新の市場開場日）
    compareFromDateSelect.innerHTML = "";
    dates.forEach(d => compareFromDateSelect.appendChild(makeOption(d)));

    // 比較先日付（デフォルト＝先頭＝最新の市場開場日）
    compareToDateSelect.innerHTML = "";
    dates.forEach(d => compareToDateSelect.appendChild(makeOption(d)));

    // block（超大口検出）モードの日付：1分足は直近7日程度しか取得できない
    // （Yahoo Finance 側の制約）ため、選択肢自体を直近6営業日に絞り込む
    // （バックエンドの BLOCK_RECENT_TRADABLE_DAYS と同じ値。件数はここでのみ定義し、
    // バックエンド側の定数と合わせて変更すること）。
    if (blockDateSelect) {
      const BLOCK_RECENT_TRADABLE_DAYS = 6;
      blockDateSelect.innerHTML = "";
      dates.slice(0, BLOCK_RECENT_TRADABLE_DAYS).forEach(d => blockDateSelect.appendChild(makeOption(d)));
    }

  } catch (e) {
    console.error("trading_dates 取得エラー:", e);
  } finally {
    // 必ずオーバーレイを非表示にする（共通仕様）
    controlsOverlay.classList.add("hidden");
  }
}

/* ============================
   /heuristics_dates のロード
============================ */
async function loadHeuristicsDates() {
  const select = heuristicsDateSelect;
  if (!select) return;

  const controlsOverlay = document.getElementById("controlsLoadingOverlay");

  select.innerHTML = `<option>読み込み中...</option>`;

  // サーバ通信前にオーバーレイを表示する（共通仕様）
  controlsOverlay.classList.remove("hidden");

  try {
    const res = await fetch(`${API_BASE_URL}/heuristics_dates`);
    const data = await res.json();

    if (!data || data.status !== "ok") {
      console.error("heuristics_dates API error:", {
        httpStatus: res.status,
        body: data
      });
      select.innerHTML = `<option value="">取得失敗</option>`;
      return;
    }

    const dates = data.dates;

    select.innerHTML = "";
    dates.forEach(d => select.appendChild(makeOption(d)));

  } catch (e) {
    console.error("heuristics 日付取得エラー:", e);
    select.innerHTML = `<option value="">取得失敗</option>`;
  } finally {
    // 必ずオーバーレイを非表示にする（共通仕様）
    controlsOverlay.classList.add("hidden");
  }
}

/* ============================
   /short_entry_dates のロード
============================ */
async function loadShortEntryDates() {
  const select = shortEntryDateSelect;
  if (!select) return;

  const controlsOverlay = document.getElementById("controlsLoadingOverlay");

  select.innerHTML = `<option>読み込み中...</option>`;

  // サーバ通信前にオーバーレイを表示する（共通仕様）
  controlsOverlay.classList.remove("hidden");

  try {
    const res = await fetch(`${API_BASE_URL}/short_entry_dates`);
    const data = await res.json();

    if (!data || data.status !== "ok") {
      console.error("short_entry_dates API error:", {
        httpStatus: res.status,
        body: data
      });
      select.innerHTML = `<option value="">取得失敗</option>`;
      return;
    }

    select.innerHTML = "";
    data.dates.forEach(d => select.appendChild(makeOption(d)));

  } catch (e) {
    console.error("short_entry 日付取得エラー:", e);
    select.innerHTML = `<option value="">取得失敗</option>`;
  } finally {
    // 必ずオーバーレイを非表示にする（共通仕様）
    controlsOverlay.classList.add("hidden");
  }
}

/* ============================
   /bottom_entry_dates のロード
============================ */
async function loadBottomEntryDates() {
  const select = bottomEntryDateSelect;
  if (!select) return;

  const controlsOverlay = document.getElementById("controlsLoadingOverlay");

  select.innerHTML = `<option>読み込み中...</option>`;

  // サーバ通信前にオーバーレイを表示する（共通仕様）
  controlsOverlay.classList.remove("hidden");

  try {
    const res = await fetch(`${API_BASE_URL}/bottom_entry_dates`);
    const data = await res.json();

    if (!data || data.status !== "ok") {
      console.error("bottom_entry_dates API error:", {
        httpStatus: res.status,
        body: data
      });
      select.innerHTML = `<option value="">取得失敗</option>`;
      return;
    }

    select.innerHTML = "";
    data.dates.forEach(d => select.appendChild(makeOption(d)));

  } catch (e) {
    console.error("bottom_entry 日付取得エラー:", e);
    select.innerHTML = `<option value="">取得失敗</option>`;
  } finally {
    // 必ずオーバーレイを非表示にする（共通仕様）
    controlsOverlay.classList.add("hidden");
  }
}

/* ============================
   /distribution_dates のロード
============================ */
async function loadDistributionDates() {
  const select = distributionDateSelect;
  if (!select) return;

  const controlsOverlay = document.getElementById("controlsLoadingOverlay");

  select.innerHTML = `<option>読み込み中...</option>`;

  // サーバ通信前にオーバーレイを表示する（共通仕様）
  controlsOverlay.classList.remove("hidden");

  try {
    const res = await fetch(`${API_BASE_URL}/distribution_dates`);
    const data = await res.json();

    if (!data || data.status !== "ok") {
      console.error("distribution_dates API error:", {
        httpStatus: res.status,
        body: data
      });
      select.innerHTML = `<option value="">取得失敗</option>`;
      return;
    }

    select.innerHTML = "";
    data.dates.forEach(d => select.appendChild(makeOption(d)));

  } catch (e) {
    console.error("distribution 日付取得エラー:", e);
    select.innerHTML = `<option value="">取得失敗</option>`;
  } finally {
    // 必ずオーバーレイを非表示にする（共通仕様）
    controlsOverlay.classList.add("hidden");
  }
}

/* ============================
   日付 option 生成
============================ */
function makeOption(d) {
  const y = d.substring(0,4);
  const m = d.substring(4,6);
  const day = d.substring(6,8);
  const w = ["日","月","火","水","木","金","土"][new Date(`${y}-${m}-${day}`).getDay()];
  return new Option(`${y}/${m}/${day}（${w}）`, d);
}

/**
 * YYYYMMDD 形式の日付文字列を「YYYY/MM/DD（曜）」形式に変換する
 * compare モードのテーブルヘッダ日付表示に使用する
 * @param {string} d - YYYYMMDD
 * @returns {string}
 */
function makeDateLabel(d) {
  if (!d) return "";
  const y   = d.substring(0, 4);
  const m   = d.substring(4, 6);
  const day = d.substring(6, 8);
  const w   = ["日","月","火","水","木","金","土"][new Date(`${y}-${m}-${day}`).getDay()];
  return `${y}/${m}/${day}（${w}）`;
}

/* ============================
   お気に入り（2026-09 追加）
============================ */

/**
 * data/favorites.json を GitHub Raw から直接取得する（review.js の
 * loadNotes() と同じ方針。Render を経由しない読み取り専用アクセス）。
 * ファイルが未作成（一度も保存されていない）の場合は 404 になるため、
 * 空のお気に入り状態のまま続行する。
 */
async function loadFavoritesRaw() {
  try {
    const res = await fetch(FAVORITES_RAW_URL);
    if (res.status === 404) {
      favoritesState = {};
      return;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    favoritesState = await res.json();
  } catch (e) {
    console.error("お気に入りの読み込みに失敗しました:", e);
  }
}

/**
 * 合言葉付きで /favorites へ書き込みリクエストを送る。
 * review.js の requestWithSecret() と同じロジック（合言葉の入力・401時の
 * 再入力誘導・ローディング表示）をこちらでも独立して持つ（二重管理。
 * review.js 側のコメントを参照）。
 */
async function favoritesRequestWithSecret(method, path, body) {
  const secret = getReviewSecret();
  if (!secret) {
    return { error: "合言葉が入力されなかったため、保存を中止しました。" };
  }
  loadingOverlay.classList.remove("hidden");
  try {
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Review-Secret": secret,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) {
      clearReviewSecret();
      return { error: "合言葉が違うようです。もう一度お試しください。" };
    }
    const data = await res.json();
    if (data.error) {
      return { error: data.detail || data.error };
    }
    return data;
  } catch (e) {
    return { error: String(e) };
  } finally {
    loadingOverlay.classList.add("hidden");
  }
}

/**
 * 指定モードの条件パネルから、お気に入り保存用のパラメータを読み取る。
 * target_date は含めない（実行のたびに最新日付を使うため）。
 * startScreening() の URL 組み立てと対になっている（キー名は
 * buildFavoriteQueryParams() が対応する query パラメータ名へ変換する）。
 */
function collectFavoriteParams(mode) {
  if (mode === "ratio") {
    return {
      volume_ratio: parseFloat(document.getElementById("volumeRatio").value),
      shadow_ratio: parseFloat(document.getElementById("shadowRatio").value),
      min_volume: parseFloat(document.getElementById("minVolume").value),
      exclude_markets: getExcludeMarkets("ratioConditions"),
    };
  }
  if (mode === "date" || mode === "dateDown") {
    return {};  // 日付以外に条件を持たないモード
  }
  if (mode === "block") {
    return {
      threshold_yen: Math.round(parseFloat(document.getElementById("blockThresholdYen").value) * 1e8),
      candidate_limit: parseInt(document.getElementById("blockCandidateLimit").value, 10),
      exclude_markets: getExcludeMarkets("blockConditions"),
    };
  }
  if (mode === "marginBb") {
    return {
      margin_ratio: parseFloat(document.getElementById("marginBbRatio").value),
      min_buy_balance: parseFloat(document.getElementById("marginBbMinBuyBalance").value),
      bb_zone: document.getElementById("marginBbZoneSelect").value,
      exclude_markets: getExcludeMarkets("marginBbConditions"),
    };
  }
  if (mode === "shortEntry") {
    return {
      stage: document.getElementById("shortEntryStageSelect")?.value ?? "all",
      exclude_markets: getExcludeMarkets("shortEntryConditions"),
    };
  }
  if (mode === "bottomEntry" || mode === "distribution") {
    // 画面のスクリーニング条件（各 select の値。要素は id で特定する）も保存対象にする
    // （通常実行と favorite 実行の結果を一致させるため）。
    const params = {};
    if (mode === "bottomEntry") {
      params.stage = document.getElementById("bottomEntryStageSelect")?.value ?? "all";
    }
    for (const [param, elementId] of Object.entries(FAVORITE_SELECT_PARAM_IDS[mode])) {
      params[param] = document.getElementById(elementId)?.value ?? "";
    }
    params.exclude_markets = getExcludeMarkets(`${mode}Conditions`);
    return params;
  }
  if (mode === "heuristics") {
    return {
      codes: document.getElementById("heuristicsCodes").value.trim(),
      exclude_markets: getExcludeMarkets("heuristicsConditions"),
    };
  }
  return {};
}

/**
 * collectFavoriteParams() の値を検証する。startScreening() 側の各モードの
 * 検証と同じ内容（意図的な重複。理由は README 相当のコメントを参照）。
 * @returns {string|null} エラーメッセージ（問題なければ null）
 */
function validateFavoriteParams(mode, p) {
  if (mode === "block") {
    if (isNaN(p.threshold_yen) || p.threshold_yen <= 0) return "検出しきい値は0より大きい数値で入力してください。";
    if (isNaN(p.candidate_limit) || p.candidate_limit <= 0) return "事前絞り込み候補数は1以上の整数で入力してください。";
  }
  if (mode === "marginBb") {
    if (isNaN(p.margin_ratio) || p.margin_ratio <= 0) return "信用倍率は0より大きい数値で入力してください。";
    if (isNaN(p.min_buy_balance) || p.min_buy_balance < 0) return "買残は0以上の数値で入力してください。";
  }
  if (mode === "ratio") {
    if (isNaN(p.volume_ratio) || isNaN(p.shadow_ratio) || isNaN(p.min_volume)) return "条件の数値が正しく入力されていません。";
  }
  return null;
}

/**
 * ☆ボタンの押下時：未登録なら現在の入力値で保存、登録済みなら解除する。
 */
async function toggleFavorite(mode) {
  const alreadySaved = Object.prototype.hasOwnProperty.call(favoritesState, mode);

  let result;
  if (alreadySaved) {
    result = await favoritesRequestWithSecret("DELETE", `/favorites?mode=${encodeURIComponent(mode)}`);
  } else {
    const params = collectFavoriteParams(mode);
    const validationError = validateFavoriteParams(mode, params);
    if (validationError) {
      alert(validationError);
      return;
    }
    result = await favoritesRequestWithSecret("POST", "/favorites", { mode, params });
  }

  if (result.error) {
    alert((alreadySaved ? "お気に入りの解除に失敗しました：" : "お気に入りの登録に失敗しました：") + result.error);
    return;
  }

  favoritesState = result.favorites;
  renderFavoriteToggleButtons();
  renderFavoritePanel();
}

/**
 * 各モードの条件パネルにある ☆/★ボタンと、対応するタブラベル末尾の★マークを、
 * 現在の登録状況（favoritesState）に合わせて更新する。
 */
function renderFavoriteToggleButtons() {
  document.querySelectorAll('[data-role="favorite-toggle-btn"]').forEach(btn => {
    const mode = btn.dataset.favoriteMode;
    const saved = Object.prototype.hasOwnProperty.call(favoritesState, mode);
    btn.classList.toggle("is-favorited", saved);
    btn.textContent = saved ? "★" : "☆";
    btn.title = saved ? "お気に入り登録済み（クリックで解除）" : "お気に入りに登録";
  });

  document.querySelectorAll('[data-role="favorite-tab-mark"]').forEach(mark => {
    const mode = mark.dataset.favoriteMode;
    const saved = Object.prototype.hasOwnProperty.call(favoritesState, mode);
    mark.textContent = saved ? "★" : "";
  });
}

/**
 * favorite モードの条件パネル（#favoriteConditions）に、現在登録されている
 * お気に入りの一覧を表示する。ここからも解除できる（toggleFavorite を再利用）。
 */
function renderFavoritePanel() {
  const listEl = document.getElementById("favoriteList");
  const emptyEl = document.getElementById("favoriteEmpty");
  if (!listEl || !emptyEl) return;

  const savedModes = FAVORITE_MODES.filter(m => Object.prototype.hasOwnProperty.call(favoritesState, m));
  emptyEl.classList.toggle("hidden", savedModes.length > 0);
  listEl.innerHTML = "";

  savedModes.forEach(mode => {
    const item = document.createElement("div");
    item.className = "favorite-list-item";

    const labelEl = document.createElement("span");
    labelEl.textContent = FAVORITE_MODE_LABELS[mode];
    item.appendChild(labelEl);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn ghost";
    removeBtn.textContent = "解除";
    removeBtn.addEventListener("click", () => toggleFavorite(mode));
    item.appendChild(removeBtn);

    listEl.appendChild(item);
  });
}

/**
 * 保存済みパラメータ（collectFavoriteParams() と同じキー）から /screening 用の
 * URLSearchParams を組み立てる。startScreening() の該当モードの分岐と対になる
 * ロジックだが、お気に入り実行専用に独立して持つ（意図的な重複。startScreening()
 * 側は生の DOM 入力値を直接読むのに対し、こちらは保存済みオブジェクトを読むため、
 * 両者を無理に1本化すると DOM 読み取りと純粋なパラメータ変換が混在し、
 * かえって読みにくくなると判断した）。
 */
function buildFavoriteQueryParams(mode, targetDate, p) {
  const params = new URLSearchParams();

  if (mode === "ratio") {
    params.set("mode", "ratio");
    params.set("volume_ratio", p.volume_ratio);
    params.set("shadow_ratio", p.shadow_ratio);
    params.set("min_volume", p.min_volume);
    params.set("target_date", targetDate);
    if (p.exclude_markets) params.set("exclude_markets", p.exclude_markets);

  } else if (mode === "date") {
    params.set("mode", "date_ranking");
    params.set("target_date", targetDate);

  } else if (mode === "dateDown") {
    params.set("mode", "date_ranking");
    params.set("ranking_direction", "down");
    params.set("target_date", targetDate);

  } else if (mode === "block") {
    params.set("mode", "block");
    params.set("target_date", targetDate);
    params.set("threshold_yen", p.threshold_yen);
    params.set("candidate_limit", p.candidate_limit);
    if (p.exclude_markets) params.set("exclude_markets", p.exclude_markets);

  } else if (mode === "marginBb") {
    params.set("mode", "margin_bb");
    params.set("target_date", targetDate);
    params.set("margin_ratio", p.margin_ratio);
    params.set("min_buy_balance", p.min_buy_balance);
    params.set("bb_zone", p.bb_zone);
    if (p.exclude_markets) params.set("exclude_markets", p.exclude_markets);

  } else if (mode === "shortEntry") {
    params.set("mode", "short_entry");
    params.set("target_date", targetDate);
    params.set("stage", p.stage || "all");
    if (p.exclude_markets) params.set("exclude_markets", p.exclude_markets);

  } else if (mode === "bottomEntry" || mode === "distribution") {
    params.set("mode", mode === "bottomEntry" ? "bottom_entry" : "distribution");
    params.set("target_date", targetDate);
    if (mode === "bottomEntry") params.set("stage", p.stage || "all");
    // 送るキーは FAVORITE_SELECT_PARAM_IDS の許可リストに限る（保存データの任意キーは送らない）。
    // 未保存・空の項目は省略し、バックエンドの既定値に任せる。
    for (const param of Object.keys(FAVORITE_SELECT_PARAM_IDS[mode])) {
      const v = p[param];
      if (v !== undefined && v !== null && v !== "") params.set(param, v);
    }
    if (p.exclude_markets) params.set("exclude_markets", p.exclude_markets);

  } else if (mode === "heuristics") {
    params.set("mode", "heuristics");
    params.set("target_date", targetDate);
    if (p.codes) params.set("codes", p.codes);
    if (p.exclude_markets) params.set("exclude_markets", p.exclude_markets);
  }

  return params;
}

/**
 * 1モードぶんのお気に入り条件を実行し、抽出済みの results 配列を返す。
 * 例外・APIエラーはここで吸収し、呼び出し元（renderFavoriteResults）が
 * セクションごとのエラー表示に変換する。
 */
async function runFavoriteQuery(mode, params) {
  const dateSelectEl = FAVORITE_MODE_DATE_SELECT[mode];
  const targetDate = dateSelectEl?.options[0]?.value;
  // 日付セレクタは読み込み中・取得失敗時に「読み込み中...」等の非日付値を持つため、
  // YYYYMMDD 形式かどうかまで確認する（heuristics・shortEntry 等は日付一覧を
  // GitHub API から取得するため、/dates より読み込み完了が遅れやすい）。
  if (!/^\d{8}$/.test(targetDate ?? "")) {
    return { error: "日付を取得できませんでした（日付一覧の読み込みが完了していない可能性があります）。" };
  }

  const url = new URL("/screening", API_BASE_URL);
  for (const [k, v] of buildFavoriteQueryParams(mode, targetDate, params)) {
    url.searchParams.set(k, v);
  }

  try {
    const res = await fetch(url.toString());
    const data = await res.json();
    if (!data.status || data.status !== "ok") {
      return { error: data.detail || data.error || `HTTP ${res.status}` };
    }
    // heuristics のみ data が { up, down } のため、startScreening() と同じ形
    // （トレンド・スコアを付与して up → down の順に連結）へ変換する。
    const results = mode === "heuristics"
      ? [
          ...(data.data.up ?? []).map(r => ({ ...r, トレンド: "up", スコア: r["アップスコア"] })),
          ...(data.data.down ?? []).map(r => ({ ...r, トレンド: "down", スコア: r["ダウンスコア"] })),
        ]
      : data.data;
    return { results, targetDate, marginDate: data.margin_date, truncated: data.truncated };
  } catch (e) {
    return { error: String(e) };
  }
}

/**
 * favorite モードの実行本体。保存済みの全モードを並列実行し、モードごとに
 * 見出し付きの表を #favoriteResultsContainer へ縦に並べる。
 */
async function runFavoriteScreening() {
  const savedModes = FAVORITE_MODES.filter(m => Object.prototype.hasOwnProperty.call(favoritesState, m));
  const countLabel = document.getElementById("resultCount");

  if (savedModes.length === 0) {
    if (countLabel) countLabel.textContent = "検索結果：0 件（お気に入り登録された条件がありません）";
    renderFavoriteResults([]);
    return;
  }

  elapsedSeconds = 0;
  elapsedTimeEl.textContent = "スクリーニング時間：0秒";
  timerId = setInterval(() => {
    elapsedSeconds++;
    elapsedTimeEl.textContent = `スクリーニング時間：${elapsedSeconds}秒`;
  }, 1000);

  startBtn.disabled = true;
  cancelBtn.disabled = true;  // favorite モードは1リクエストずつのキャンセルに対応していないため無効化する
  loadingOverlay.classList.remove("hidden");

  try {
    const sections = await Promise.all(savedModes.map(async mode => {
      const outcome = await runFavoriteQuery(mode, favoritesState[mode]);
      return { mode, ...outcome };
    }));

    renderFavoriteResults(sections);

    const totalCount = sections.reduce((sum, s) => sum + (s.results?.length ?? 0), 0);
    if (countLabel) {
      countLabel.textContent = `検索結果：${totalCount} 件（${sections.length} 条件）`;
    }

    const target = document.getElementById("resultSection");
    const offset = -10;
    window.scrollTo({
      top: target.getBoundingClientRect().top + window.pageYOffset + offset,
      behavior: "smooth",
    });
  } finally {
    clearInterval(timerId);
    loadingOverlay.classList.add("hidden");
    startBtn.disabled = false;
    cancelBtn.disabled = true;
  }
}

/**
 * favorite モード専用の描画。モードごとに列構成が異なる（ratio と marginBb は
 * 列がまったく別）ため、既存の単一テーブル（#resultTable 等）には統合せず、
 * 独立したテーブルをモード数ぶん #favoriteResultsContainer へ積み上げる。
 *
 * 各セクションは、単一テーブル（他モード共通）とまったく同じ DOM 構造
 * （.table-well > .table-header-sticky + .table-scroll-outer の2テーブル構成）を
 * id だけ変えて複製し、updateTableHeader()/showResults()/syncColumnWidths()/
 * syncFixedColumns()/setupScrollSync() をそのまま呼び出す（2026-09、単一テーブル用
 * 関数を target id 引数付きで汎用化した）。これにより、固定列（横スクロール中の
 * コード・銘柄名の固定表示）・行ホバー・行クリックでのチャート表示・縦スクロール時の
 * ヘッダ固定（position: sticky を用いた独立した仕組みで、ブラウザ標準の動作により
 * 「そのセクションが画面内にある間だけヘッダーが上部に張り付き、次のセクションに
 * 入ると自然に入れ替わる」動きになる）のすべてが、他モードの結果グリッドと同一の
 * 挙動になる（2026-09、要望を受けて単純化した独自実装から差し替えた）。
 *
 * なお window.setScreeningResults(results)（チャートモーダルの前後移動用グローバル
 * 状態）は showResults() 呼び出しのたびに上書きされるため、描画完了時点では最後に
 * 描画したセクションの一覧が入っている。ただし showResults() は行クリックの直前にも
 * setScreeningResults() を呼び直すため、前後移動・「（現在位置/全件数）」表示の対象は
 * 常に「クリックした行が属するセクション（モード）」の一覧になる（2026-10 修正。
 * 前後移動はモードをまたがない）。
 */
function renderFavoriteResults(sections) {
  const container = document.getElementById("favoriteResultsContainer");
  if (!container) return;
  container.innerHTML = "";

  if (sections.length === 0) {
    const emptyEl = document.createElement("p");
    emptyEl.className = "hint";
    emptyEl.textContent = "お気に入り登録された条件がありません。各モードの条件パネルにある☆ボタンから登録してください。";
    container.appendChild(emptyEl);
    return;
  }

  sections.forEach((section, i) => {
    const { sectionEl, populate } = buildFavoriteSectionEl(section, i);
    // getElementById で内部要素を参照する updateTableHeader()/showResults() 等を
    // 呼び出す前に、必ず sectionEl を DOM ツリーへ接続しておく必要がある
    // （接続前は getElementById が id 付き要素を見つけられないため）。
    container.appendChild(sectionEl);
    populate();
  });
}

/**
 * favorite モードの1セクション（1モードぶん）のDOM要素を組み立てる。
 * @param {object} section - { mode, results, error, targetDate, marginDate, truncated }
 * @param {number} index - #favoriteResultsContainer 内での通し番号（id の一意化に使用）
 * @returns {{ sectionEl: HTMLElement, populate: () => void }}
 *   sectionEl：DOM へ接続するための骨組み（見出し・空のテーブル構造）。
 *   populate：sectionEl を DOM へ接続した後に呼び出す、ヘッダ・行の描画関数
 *   （updateTableHeader()/showResults() 等が内部で document.getElementById() を
 *   使うため、呼び出し時点で sectionEl が DOM に接続されている必要がある）。
 */
function buildFavoriteSectionEl({ mode, results, error, targetDate, marginDate, truncated }, index) {
  const label = targetDate ? makeDateLabel(targetDate) : "";

  // 単一テーブルの id 命名規則（resultXxx）に合わせつつ、セクションごとに一意にする
  const stickyWrapId = `favStickyWrap-${index}`;
  const stickyTableId = `favSticky-${index}`;
  const stickyTheadId = `favHeaderSticky-${index}`;
  const scrollOuterId = `favScrollOuter-${index}`;
  const bodyTableId = `favTable-${index}`;
  const bodyTheadId = `favHeaderBody-${index}`;

  const wrapEl = document.createElement("section");
  wrapEl.className = "favorite-section";

  const headingEl = document.createElement("div");
  headingEl.className = "favorite-section-heading";

  const titleEl = document.createElement("h3");
  titleEl.textContent = FAVORITE_MODE_LABELS[mode] + (label ? `（${label}）` : "");
  headingEl.appendChild(titleEl);

  if (!error) {
    const countEl = document.createElement("span");
    countEl.className = "result-count";
    countEl.textContent = `${results.length} 件`;
    if (mode === "marginBb" && marginDate) {
      countEl.textContent += `（信用取引データ：${makeDateLabel(marginDate)}分）`;
    }
    // 通常実行（startScreening）の件数ラベルと同じ補足を付ける（textContent のみ使用）
    if (mode === "shortEntry" || mode === "bottomEntry") {
      const entryCount = results.filter(r => r.ステージ === "entry").length;
      countEl.textContent += `（エントリー：${entryCount}件／監視：${results.length - entryCount}件）`;
    }
    if (mode === "distribution" && truncated) {
      countEl.textContent += `（上限${results.length}件で打ち切り）`;
    }
    headingEl.appendChild(countEl);

    // 単一テーブルの #csvDownloadBtn と同じ見た目（アイコン・class）のボタンを複製する
    const csvBtn = document.createElement("button");
    csvBtn.type = "button";
    csvBtn.className = "btn ghost csv-download-btn";
    csvBtn.title = "CSVダウンロード";
    csvBtn.disabled = results.length === 0;
    csvBtn.innerHTML = csvDownloadBtn.querySelector("svg").outerHTML;
    csvBtn.addEventListener("click", () => downloadFavoriteSectionCsv(mode, label, results));
    headingEl.appendChild(csvBtn);
  }
  wrapEl.appendChild(headingEl);

  if (error) {
    const errEl = document.createElement("p");
    errEl.className = "hint";
    errEl.textContent = `このモードの実行に失敗しました：${error}`;
    wrapEl.appendChild(errEl);
    return { sectionEl: wrapEl, populate: () => {} };
  }

  // 単一テーブルと同じ二重テーブル構成（.table-well > .table-header-sticky + .table-scroll-outer）
  const tableWellEl = document.createElement("div");
  tableWellEl.className = "table-well";

  tableWellEl.innerHTML = `
    <div class="table-header-sticky" id="${stickyWrapId}">
      <table id="${stickyTableId}" class="result-table">
        <thead id="${stickyTheadId}"></thead>
      </table>
    </div>
    <div class="table-scroll-outer" id="${scrollOuterId}">
      <table id="${bodyTableId}" class="result-table">
        <thead id="${bodyTheadId}" aria-hidden="true"></thead>
        <tbody></tbody>
      </table>
    </div>
  `;
  wrapEl.appendChild(tableWellEl);

  if (results.length === 0) {
    const emptyEl = document.createElement("p");
    emptyEl.className = "hint";
    emptyEl.textContent = "条件に一致する銘柄はありませんでした。";
    wrapEl.appendChild(emptyEl);
    return { sectionEl: wrapEl, populate: () => {} };
  }

  // ヘッダ・行の描画は sectionEl が DOM に接続された後（呼び出し元の
  // renderFavoriteResults() を参照）に実行する必要があるため、
  // ここでは関数として返すだけにとどめる。
  const populate = () => {
    updateTableHeader(mode, label, "", [], stickyTheadId, bodyTheadId);
    showResults(results, mode, [], document.getElementById(bodyTableId).querySelector("tbody"));
    setupScrollSync(stickyWrapId, scrollOuterId);
    // 単一テーブルと同様、幅・固定列オフセットの実測が必要なため描画完了後に同期する
    requestAnimationFrame(() => afterTableRendered(stickyTableId, bodyTableId));
  };

  return { sectionEl: wrapEl, populate };
}

/**
 * favorite セクション単体のCSVダウンロード。既存の downloadCsv() と同じ
 * 組み立て方（buildCsvHeaders/buildCsvRow・RFC 4180・BOM付きUTF-8）を用いる
 * が、対象が currentResults（シングルトンの検索結果）ではなくセクション
 * ごとの results 配列であるため、downloadCsv() 本体は呼ばずに同じ手順を
 * ここで再現する（意図的な重複。理由は updateTableHeader() 側のコメントに準じる）。
 */
function downloadFavoriteSectionCsv(mode, label, results) {
  const headers = buildCsvHeaders(mode, label);
  const rows = results.map(r => buildCsvRow(r, mode));
  const csvLines = [headers, ...rows]
    .map(cells => cells.map(escapeCsvCell).join(","))
    .join("\r\n");

  const blob = new Blob(["\uFEFF" + csvLines], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `screening_favorite_${mode}_${label ? label.replace(/[^\d]/g, "").slice(0, 8) : "latest"}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * 比較元・比較先終値から上昇/下降の結果を算出する
 * @param {number} fromClose - 比較元終値
 * @param {number} toClose   - 比較先終値
 * @returns {string} "↗" | "横ばい" | "↘"
 */
function calcCompareResult(fromClose, toClose) {
  if (toClose === fromClose) return "横ばい";
  return toClose > fromClose ? "↗" : "↘";
}

/**
 * compare モードの結果（1銘柄×比較先日付の組ごとに1要素、縦持ち）を
 * 1銘柄1行の横持ち（比較先日付ごとに列展開）へ変換する。
 * @param {object[]} results - /screening?mode=compare のレスポンス data（縦持ち）
 * @param {string[]} dateList - 比較先日付一覧（YYYYMMDD昇順。all_market_days=false 時は [to_date] の1件）
 * @returns {{コード, 銘柄名, 予測, 比較元終値, dates: Object<string, {比較先終値, 増減円, 増減率}>}[]}
 *          コードの初出順を維持した配列
 */
function buildCompareWideRows(results, dateList) {
  // all_market_days=false 時、結果要素は比較先日付を持たないため、
  // dateList の唯一の要素（to_date）へ紐付ける
  const fallbackDate = dateList.length === 1 ? dateList[0] : null;

  const rows = [];
  const rowByCode = new Map();

  for (const r of results) {
    let row = rowByCode.get(r.コード);
    if (!row) {
      row = { コード: r.コード, 銘柄名: r.銘柄名, 市場区分: r.市場区分 ?? null, 時価総額: r.時価総額 ?? null, 予測: null, 比較元終値: null, dates: {} };
      rowByCode.set(r.コード, row);
      rows.push(row);
    }

    // 比較元終値・予測はコードごとに一定のため、取得できている要素から一度だけ反映する
    if (r.比較元終値 != null) {
      row.比較元終値 = r.比較元終値;
      row.予測 = r.予測;
    }

    const dateKey = r.比較先日付 ?? fallbackDate;
    if (dateKey != null) {
      row.dates[dateKey] = {
        比較先終値: r.比較先終値 ?? null,
        増減円: r.増減円 ?? null,
        増減率: r.増減率 ?? null,
      };
    }
  }

  return rows;
}

/**
 * 比較元日付セレクタ（#compareFromDate）に指定日付を選択状態にする。
 * 選択肢一覧（/trading_dates＝直近3か月）に存在しない日付の場合は、
 * option を動的追加してから選択する（3か月超のCSVアップロード対応）。
 * @param {string} dateStr - YYYYMMDD
 */
function setCompareFromDate(dateStr) {
  const select = document.getElementById("compareFromDate");
  if (!select || !dateStr) return;

  const exists = Array.from(select.options).some(opt => opt.value === dateStr);
  if (!exists) {
    select.appendChild(makeOption(dateStr));
  }

  select.value = dateStr;
}

/* ============================
   テーブルヘッダ更新
============================ */
function updateTableHeader(mode, label = "", compareFromLabel = "", compareDateList = [], stickyId = "resultHeaderSticky", bodyId = "resultHeaderBody") {
  const stickyThead = document.getElementById(stickyId);
  const bodyThead   = document.getElementById(bodyId);

  // ratio
  if (mode === "ratio") {
    const html = renderHeaderRow([
      col(COLUMNS.code, { fixed: true }),
      col(COLUMNS.name, { fixed: true }),
      COLUMNS.marketSegment,
      COLUMNS.marketCap,
      COLUMNS.ratioClose,
      COLUMNS.ratioVolume,
      COLUMNS.ratioVolumePrev,
      COLUMNS.ratioVolumeChange,
      COLUMNS.ratioTradingValue,
      COLUMNS.ratioShadowRatio,
      COLUMNS.ratioShadowUpper,
      COLUMNS.ratioShadowBody,
    ]);
    stickyThead.innerHTML = html;
    bodyThead.innerHTML   = html;
    return;
  }

  // date / dateDown（列構成は同一。dateDown は見出しのみ「値下がり率」へ差し替える）
  if (mode === "date" || mode === "dateDown") {
    const html = renderHeaderRow([
      col(COLUMNS.code, { fixed: true }),
      col(COLUMNS.name, { fixed: true }),
      COLUMNS.marketSegment,
      COLUMNS.marketCap,
      col(COLUMNS.dateChangeRate, { label: mode === "dateDown" ? "値下がり率" : COLUMNS.dateChangeRate.label }),
      col(COLUMNS.dateTodayClose, { label: `${label}終値` }),   // ヘッダーのみ当日日付ラベルへ差し替え
      COLUMNS.datePrevClose,
      COLUMNS.dateVolume,
      COLUMNS.dateTradingValue,
    ]);
    stickyThead.innerHTML = html;
    bodyThead.innerHTML   = html;
    return;
  }

  // block（超大口検出）
  if (mode === "block") {
    const html = renderHeaderRow([
      col(COLUMNS.code, { fixed: true }),
      col(COLUMNS.name, { fixed: true }),
      COLUMNS.marketSegment,
      COLUMNS.marketCap,
      COLUMNS.blockDetectCount,
      COLUMNS.blockMaxValue,
      COLUMNS.blockDetectTime,
      COLUMNS.blockPriceChange,
      COLUMNS.blockType,
      COLUMNS.blockDailyValue,
    ]);
    stickyThead.innerHTML = html;
    bodyThead.innerHTML   = html;
    return;
  }

  // marginBb（信用倍率 × ボリンジャーバンド）／symbolSearch（銘柄検索。列構成は marginBb と同一）
  if (usesMarginBbColumns(mode)) {
    const html = renderHeaderRow([
      col(COLUMNS.code, { fixed: true }),
      col(COLUMNS.name, { fixed: true }),
      COLUMNS.marketSegment,
      COLUMNS.marketCap,
      col(COLUMNS.marginBbClose, { label: `${label}終値` }),   // ヘッダーのみ検索日付ラベルへ差し替え
      COLUMNS.marginBbPosition,
      COLUMNS.marginBbRatio,
      COLUMNS.marginBbBuyBalance,
      COLUMNS.marginBbSellBalance,
      COLUMNS.marginBbBuy,
      COLUMNS.marginBbSell,
      COLUMNS.marginBbRegulation,
    ]);
    stickyThead.innerHTML = html;
    bodyThead.innerHTML   = html;
    return;
  }

  // shortEntry（空売りエントリー検出）
  if (mode === "shortEntry") {
    const html = renderHeaderRow([
      col(COLUMNS.code, { fixed: true }),
      col(COLUMNS.name, { fixed: true }),
      COLUMNS.marketSegment,
      COLUMNS.marketCap,
      COLUMNS.shortEntryPhase,
      COLUMNS.shortEntryRebound,
      col(COLUMNS.shortEntryClose, { label: `${label}終値` }),   // ヘッダーのみ検索日付ラベルへ差し替え
      COLUMNS.shortEntryMaGap,
      COLUMNS.shortEntryNeckline,
      COLUMNS.shortEntryNecklineGap,
      COLUMNS.shortEntryHeadPrice,
      COLUMNS.shortEntryHeadDate,
      COLUMNS.shortEntryDropRate,
      COLUMNS.shortEntryDropVolume,
    ]);
    stickyThead.innerHTML = html;
    bodyThead.innerHTML   = html;
    return;
  }

  // bottomEntry（下げ止まり買い）
  if (mode === "bottomEntry") {
    const html = renderHeaderRow([
      col(COLUMNS.code, { fixed: true }),
      col(COLUMNS.name, { fixed: true }),
      COLUMNS.marketSegment,
      COLUMNS.marketCap,
      COLUMNS.bottomEntryPhase,
      COLUMNS.bottomEntryNo,
      col(COLUMNS.bottomEntryClose, { label: `${label}終値` }),   // ヘッダーのみ検索日付ラベルへ差し替え
      COLUMNS.bottomEntryFirstLow,
      COLUMNS.bottomEntryFirstLowGap,
      COLUMNS.bottomEntryRetestLow,
      COLUMNS.bottomEntryDropRate,
      COLUMNS.bottomEntryClimaxDate,
      COLUMNS.bottomEntryClimaxVolume,
      COLUMNS.bottomEntryRetestVolume,
      COLUMNS.bottomEntryNecklineGap,
    ]);
    stickyThead.innerHTML = html;
    bodyThead.innerHTML   = html;
    return;
  }

  // distribution（売り抜け検出）
  if (mode === "distribution") {
    const html = renderHeaderRow([
      col(COLUMNS.code, { fixed: true }),
      col(COLUMNS.name, { fixed: true }),
      COLUMNS.marketSegment,
      COLUMNS.marketCap,
      col(COLUMNS.distributionClose, { label: `${label}終値` }),   // ヘッダーのみ検索日付ラベルへ差し替え
      COLUMNS.distributionChange,
      COLUMNS.distributionBody,
      COLUMNS.distributionVolume,
      COLUMNS.distributionTurnover,
      COLUMNS.distributionHighPrice,
      COLUMNS.distributionHighDate,
      COLUMNS.distributionHighGap,
      COLUMNS.distributionRise,
    ]);
    stickyThead.innerHTML = html;
    bodyThead.innerHTML   = html;
    return;
  }

  // heuristics
  if (mode === "heuristics") {
    // 固定列のうちコード・銘柄名・時価総額・スコアは他モードと共通の列定義（COLUMNS）を
    // そのままラベルとして参照する。ヘッダーは列の種類によらず常に中央寄せとする方針
    // （2026-07）のため、データ行と異なりalignClass（cell-num/cell-text）は付与しない。
    // トレンド列はheuristics専用（ヘッダー文言に強制改行が入る等、共有しにくい表示のため個別に定義する）。
    let row1 = `
      <tr>
        <th class="fixed-col" data-fixed-col rowspan="2">${COLUMNS.code.label}</th>
        <th class="fixed-col" data-fixed-col rowspan="2">${COLUMNS.name.label}</th>
        <th class="fixed-col" data-fixed-col rowspan="2">${COLUMNS.marketSegment.label}</th>
        <th class="fixed-col" data-fixed-col rowspan="2">${COLUMNS.marketCap.label}</th>
        <th class="fixed-col" data-fixed-col data-heuristics-trend-col rowspan="2">トレ<br class="mobile-line-break">ンド</th>
        <th class="fixed-col" data-fixed-col data-fixed-col-last data-heuristics-score-col rowspan="2">${COLUMNS.score.label}</th>
    `;
    let row2 = `<tr>`;

    for (const typeObj of HEURISTICS_TYPES) {
      const itemCount = typeObj.items.length;

      if (itemCount > 1) {
        row1 += `<th colspan="${itemCount}" class="${typeObj.trend_direction_css ?? ''}">${typeObj.group_label}</th>`;
        for (const item of typeObj.items) {
          row2 += `<th class="${item.trend_direction_css ?? ''}">${item.label}</th>`;
        }
      } else {
        const item = typeObj.items[0];
        if (typeObj.group_label === item.label) {
          row1 += `<th rowspan="2" class="${typeObj.trend_direction_css ?? ''}">${typeObj.group_label}</th>`;
        } else {
          row1 += `<th class="${typeObj.trend_direction_css ?? ''}">${typeObj.group_label}</th>`;
          row2 += `<th class="${item.trend_direction_css ?? ''}">${item.label}</th>`;
        }
      }
    }

    row1 += `</tr>`;
    row2 += `</tr>`;

    stickyThead.innerHTML = row1 + row2;
    bodyThead.innerHTML   = row1 + row2;
  }

  // compare（CSV/証券コード比較）
  // compare（CSV/証券コード比較）：横持ち表示。
  // 固定列（コード・銘柄名・時価総額・スコア・上昇/下降の予測・比較元終値）＋
  // 比較先日付ごとに横展開した列グループ（終値・増減（円）・増減（％））の2行ヘッダ。
  if (mode === "compare") {
    const fromHeaderLine1 = compareFromLabel ? `比較元 ${compareFromLabel}` : "比較元";

    let dateGroupHeaders = "";   // 1行目：比較先日付（3列分の colspan）
    let dateSubHeaders   = "";   // 2行目：終値・増減（円）・増減（％）
    for (const targetDate of compareDateList) {
      // 2026-07追加：「比較先日付までの全営業日と比較する」チェック時、比較先日付が
      // 複数出現し、日付グループ（終値・増減（円）・増減（％）の3列ひと組）が横に並ぶ。
      // どこまでが同じ日付の3列かを一目で判別できるよう、グループの左右の境界線
      // だけ太くする（.date-group-start/.date-group-end。実際の線幅・色はCSS側で定義）。
      // 1行目は3列分のcolspanセル自体が1グループぶんの幅を持つため、開始・終了
      // 両方のクラスを同じセルへ付与する。
      dateGroupHeaders += `<th colspan="3" class="date-group-start date-group-end">${makeDateLabel(targetDate)}</th>`;
      dateSubHeaders   += `<th class="date-group-start">終値</th><th>増減（円）</th><th class="date-group-end">増減（％）</th>`;
    }

    // 比較元終値は固定列群の最右に配置し、2行ヘッダ（1行目に日付、2行目に「終値」）にする。
    // rowspan では表現できない（1行目のテキストが他の固定列（rowspan=2）と異なり
    // 空ではないため）ため、比較先日付の列グループと同じ「1行目・2行目に分割」する
    // パターンで統一する。1つの固定列がヘッダ側で2セルに分かれるため、
    // [data-fixed-col] の出現順による本体列との対応付け（syncFixedColumns）が
    // 崩れないよう、1行目セルには data-fixed-col ではなく data-fixed-col-group="5"
    // （本体側の7番目＝インデックス6の固定列であることの明示。時価総額列の追加により
    // 4→5へ、市場区分列の追加により5→6へ変更。2026-10）を用いる（詳細は screening.js の syncFixedColumns を参照）。
    // ヘッダーは列の種類によらず常に中央寄せとする方針（2026-07）のため、固定列も
    // データ行と異なりalignClass（cell-num/cell-text）は付与しない。
    const row1 = `
      <tr>
        <th class="fixed-col" data-fixed-col rowspan="2">${COLUMNS.code.label}</th>
        <th class="fixed-col" data-fixed-col rowspan="2">${COLUMNS.name.label}</th>
        <th class="fixed-col" data-fixed-col rowspan="2">${COLUMNS.marketSegment.label}</th>
        <th class="fixed-col" data-fixed-col rowspan="2">${COLUMNS.marketCap.label}</th>
        <th class="fixed-col" data-fixed-col rowspan="2">${COLUMNS.score.label}</th>
        <th class="fixed-col" data-fixed-col rowspan="2">上昇/下降の予測</th>
        <th class="fixed-col" data-fixed-col-group="6">${fromHeaderLine1}</th>
        ${dateGroupHeaders}
      </tr>
    `;
    const row2 = `
      <tr>
        <th class="fixed-col" data-fixed-col data-fixed-col-last>終値</th>
        ${dateSubHeaders}
      </tr>
    `;

    stickyThead.innerHTML = row1 + row2;
    bodyThead.innerHTML   = row1 + row2;
    return;
  }
}

/* ============================
   スクリーニング開始
============================ */
async function startScreening() {
  const mode = document.querySelector('input[name="searchMode"]:checked').value;

  // favorite モードは他モードと入出力の形（1リクエストではなく複数モードの
  // 並列実行・多段テーブル表示）が大きく異なるため、以降の共通処理（各モードの
  // 入力値読み取り・検証・URL組み立て・showResults）には合流させず、
  // 専用の runFavoriteScreening() へ委譲する。
  if (mode === "favorite") {
    toggleResultDisplayMode(true);
    await runFavoriteScreening();
    return;
  }
  toggleResultDisplayMode(false);

  const volumeRatio = parseFloat(document.getElementById("volumeRatio").value);
  const shadowRatio = parseFloat(document.getElementById("shadowRatio").value);
  const minVolume = parseFloat(document.getElementById("minVolume").value);
  const targetDateRanking = dateSelect.value;
  const targetDateRatio = ratioDateSelect.value;
  const targetDateHeuristics = heuristicsDateSelect.value;
  const targetDateRankingDown = dateDownSelect.value;
  const targetDateMarginBb = marginBbDateSelect.value;
  const marginBbRatio = parseFloat(document.getElementById("marginBbRatio").value);
  const marginBbMinBuyBalance = parseFloat(document.getElementById("marginBbMinBuyBalance").value);
  const marginBbZone = document.getElementById("marginBbZoneSelect").value;
  const source = document.querySelector('input[name="compareSource"]:checked').value;
  const fromDate = compareFromDateInput.value;
  const toDate = document.getElementById("compareToDateSelect").value;
  const codes = document.getElementById("compareCodes").value.trim();
  const allMarketDays = document.getElementById("compareAllMarketDays")?.checked ?? false;
  const targetDateBlock = blockDateSelect ? blockDateSelect.value : "";
  const blockThresholdYen = parseFloat(document.getElementById("blockThresholdYen").value);
  const blockCandidateLimit = parseInt(document.getElementById("blockCandidateLimit").value, 10);
  const symbolSearchCodes = document.getElementById("symbolSearchCodes").value.trim();
  const symbolSearchName = document.getElementById("symbolSearchName").value.trim();
  const targetDateSymbolSearch = resolveSymbolSearchDate();
  const targetDateShortEntry = shortEntryDateSelect ? shortEntryDateSelect.value : "";
  const shortEntryStage = document.getElementById("shortEntryStageSelect")?.value ?? "all";
  const targetDateBottomEntry = bottomEntryDateSelect ? bottomEntryDateSelect.value : "";
  const bottomEntryStage = document.getElementById("bottomEntryStageSelect")?.value ?? "all";
  const targetDateDistribution = distributionDateSelect ? distributionDateSelect.value : "";

  if (mode === "ratio" && !targetDateRatio) {
    alert("日付を選択してください。");
    return;
  }

  if (mode === "date" && !targetDateRanking) {
    alert("日付が選択されていません。");
    return;
  }

  if (mode === "dateDown" && !targetDateRankingDown) {
    alert("日付が選択されていません。");
    return;
  }

  if (mode === "heuristics" && !targetDateHeuristics) {
    alert("日付を選択してください。");
    return;
  }

  if (mode === "shortEntry" && !targetDateShortEntry) {
    alert("日付を選択してください。");
    return;
  }

  if (mode === "bottomEntry" && !targetDateBottomEntry) {
    alert("日付を選択してください。");
    return;
  }

  if (mode === "distribution" && !targetDateDistribution) {
    alert("日付を選択してください。");
    return;
  }

  if (mode === "marginBb") {
    if (!targetDateMarginBb) {
      alert("日付を選択してください。");
      return;
    }
    if (isNaN(marginBbRatio) || marginBbRatio <= 0) {
      alert("信用倍率は0より大きい数値で入力してください。");
      return;
    }
    if (isNaN(marginBbMinBuyBalance) || marginBbMinBuyBalance < 0) {
      alert("買残は0以上の数値で入力してください。");
      return;
    }
  }

  if (mode === "symbolSearch") {
    if (!symbolSearchCodes && !symbolSearchName) {
      alert("証券コードまたは銘柄名のいずれかを入力してください。");
      return;
    }
    if (!targetDateSymbolSearch) {
      alert("日付データを取得できていません。ページを再読み込みしてください。");
      return;
    }
  }

  if (mode === "block") {
    if (!targetDateBlock) {
      alert("日付を選択してください。");
      return;
    }
    if (isNaN(blockThresholdYen) || blockThresholdYen <= 0) {
      alert("検出しきい値は0より大きい数値で入力してください。");
      return;
    }
    if (isNaN(blockCandidateLimit) || blockCandidateLimit <= 0) {
      alert("事前絞り込み候補数は1以上の整数で入力してください。");
      return;
    }
  }

  if (mode === "compare") {

    if (!fromDate || !toDate) {
      alert("比較元日付・比較先日付を確認してください。");
      return;
    }

    if (source === "csv") {
      if (uploadedCsvCodes.length === 0) {
        alert("CSVファイルをアップロードしてください。");
        return;
      }
    } else {
      if (!codes) {
        alert("証券コードを入力してください。");
        return;
      }
    }
  }

  let label = "";
  if (mode === "date") {
    const d = targetDateRanking;
    const y = d.substring(0,4);
    const m = d.substring(4,6);
    const day = d.substring(6,8);
    const w = ["日","月","火","水","木","金","土"][new Date(`${y}-${m}-${day}`).getDay()];
    label = `${y}/${m}/${day}（${w}）`;
  }

  // dateDown / marginBb / symbolSearch：「検索日付の終値」列ヘッダ用の日付ラベル
  if (mode === "dateDown") label = makeDateLabel(targetDateRankingDown);
  if (mode === "marginBb") label = makeDateLabel(targetDateMarginBb);
  if (mode === "symbolSearch") label = makeDateLabel(targetDateSymbolSearch);
  if (mode === "shortEntry") label = makeDateLabel(targetDateShortEntry);
  if (mode === "bottomEntry") label = makeDateLabel(targetDateBottomEntry);
  if (mode === "distribution") label = makeDateLabel(targetDateDistribution);

  // compare モード：ヘッダ用日付ラベル・横持ち列展開用の比較先日付一覧を組み立て、
  // 証券コード直接入力時はスコアマップをリセット
  let compareFromLabel = "";
  let compareDateList  = [];
  if (mode === "compare") {
    compareFromLabel = makeDateLabel(fromDate);

    if (allMarketDays) {
      // #compareFromDate・#compareToDateSelect は共通データソース（/trading_dates・
      // 直近3か月の市場開場日）から構築されているため、選択肢（option）の値を
      // そのままフィルタすれば、API応答を待たずにバックエンド（trading_dates_cache）と
      // 同じ対象日一覧を算出できる（値は文字列 YYYYMMDD のため文字列比較で時系列順）。
      compareDateList = Array.from(document.getElementById("compareToDateSelect").options)
        .map(opt => opt.value)
        .filter(d => d > fromDate && d <= toDate)
        .sort();
    } else {
      compareDateList = [toDate];
    }

    if (source !== "csv") {
      uploadedCsvScoreMap = {};  // 証券コード直接入力時はスコアマップをクリア
    }
  }
  currentCompareDateList = compareDateList;

  updateTableHeader(mode, label, compareFromLabel, compareDateList);

  startBtn.disabled = true;
  cancelBtn.disabled = false;

  elapsedSeconds = 0;
  elapsedTimeEl.textContent = "スクリーニング時間：0秒";

  timerId = setInterval(() => {
    elapsedSeconds++;
    elapsedTimeEl.textContent = `スクリーニング時間：${elapsedSeconds}秒`;
  }, 1000);

  abortController = new AbortController();
  loadingOverlay.classList.remove("hidden");

  try {
    const url = new URL("/screening", API_BASE_URL);

    if (mode === "ratio") {
      url.searchParams.set("mode", "ratio");
      url.searchParams.set("volume_ratio", volumeRatio);
      url.searchParams.set("shadow_ratio", shadowRatio);
      url.searchParams.set("min_volume", minVolume);
      url.searchParams.set("target_date", targetDateRatio);

      // 除外市場をパラメータに追加（1件以上チェックされている場合のみ）
      const excludeMarkets = getExcludeMarkets("ratioConditions");
      if (excludeMarkets) {
        url.searchParams.set("exclude_markets", excludeMarkets);
      }

    } else if (mode === "date") {
      url.searchParams.set("mode", "date_ranking");
      url.searchParams.set("target_date", targetDateRanking);

    } else if (mode === "dateDown") {
      // 値下がり率ランキング：値上がり率ランキングと同じ mode を ranking_direction=down で呼ぶ
      url.searchParams.set("mode", "date_ranking");
      url.searchParams.set("ranking_direction", "down");
      url.searchParams.set("target_date", targetDateRankingDown);

    } else if (mode === "heuristics") {
      url.searchParams.set("mode", "heuristics");
      url.searchParams.set("target_date", targetDateHeuristics);

      // 除外市場をパラメータに追加（1件以上チェックされている場合のみ）
      const excludeMarkets = getExcludeMarkets("heuristicsConditions");
      if (excludeMarkets) {
        url.searchParams.set("exclude_markets", excludeMarkets);
      }

      // 証券コードによる絞り込み（未入力時は従来通り全件対象）
      const heuristicsCodes = document.getElementById("heuristicsCodes").value.trim();
      if (heuristicsCodes) {
        url.searchParams.set("codes", heuristicsCodes);
      }
    } else if (mode === "block") {
      url.searchParams.set("mode", "block");
      url.searchParams.set("target_date", targetDateBlock);
      // 億円単位の入力値を円へ変換して送信する
      url.searchParams.set("threshold_yen", Math.round(blockThresholdYen * 1e8));
      url.searchParams.set("candidate_limit", blockCandidateLimit);

      // 除外市場をパラメータに追加（1件以上チェックされている場合のみ）
      const excludeMarkets = getExcludeMarkets("blockConditions");
      if (excludeMarkets) {
        url.searchParams.set("exclude_markets", excludeMarkets);
      }
    } else if (mode === "marginBb") {
      url.searchParams.set("mode", "margin_bb");
      url.searchParams.set("target_date", targetDateMarginBb);
      url.searchParams.set("margin_ratio", marginBbRatio);
      url.searchParams.set("min_buy_balance", marginBbMinBuyBalance);
      url.searchParams.set("bb_zone", marginBbZone);

      // 除外市場をパラメータに追加（1件以上チェックされている場合のみ）
      const excludeMarkets = getExcludeMarkets("marginBbConditions");
      if (excludeMarkets) {
        url.searchParams.set("exclude_markets", excludeMarkets);
      }
    } else if (mode === "symbolSearch") {
      url.searchParams.set("mode", "symbol_search");
      url.searchParams.set("target_date", targetDateSymbolSearch);

      // 入力されたものだけ送信する（両方入力時はバックエンドが OR 条件で判定する）
      if (symbolSearchCodes) url.searchParams.set("codes", symbolSearchCodes);
      if (symbolSearchName)  url.searchParams.set("name", symbolSearchName);
    } else if (mode === "shortEntry") {
      url.searchParams.set("mode", "short_entry");
      url.searchParams.set("target_date", targetDateShortEntry);
      url.searchParams.set("stage", shortEntryStage);

      // 除外市場をパラメータに追加（1件以上チェックされている場合のみ）
      const excludeMarkets = getExcludeMarkets("shortEntryConditions");
      if (excludeMarkets) {
        url.searchParams.set("exclude_markets", excludeMarkets);
      }
    } else if (mode === "bottomEntry") {
      url.searchParams.set("mode", "bottom_entry");
      url.searchParams.set("target_date", targetDateBottomEntry);
      url.searchParams.set("stage", bottomEntryStage);

      // 画面のスクリーニング条件（アーカイブの指標値での絞り込み。値は各 select の option value。要素は id で特定する）
      const bottomEntryConditionIds = {
        bottom: "bottomEntryBottomSelect",
        min_drop: "bottomEntryMinDropSelect",
        min_climax_ratio: "bottomEntryMinClimaxRatioSelect",
        min_climax_drop: "bottomEntryMinClimaxDropSelect",
        max_retest_vol: "bottomEntryMaxRetestVolSelect",
      };
      for (const [param, elementId] of Object.entries(bottomEntryConditionIds)) {
        const value = document.getElementById(elementId)?.value;
        if (value) url.searchParams.set(param, value);
      }

      // 除外市場をパラメータに追加（1件以上チェックされている場合のみ）
      const excludeMarkets = getExcludeMarkets("bottomEntryConditions");
      if (excludeMarkets) {
        url.searchParams.set("exclude_markets", excludeMarkets);
      }
    } else if (mode === "distribution") {
      url.searchParams.set("mode", "distribution");
      url.searchParams.set("target_date", targetDateDistribution);

      // 画面のスクリーニング条件（アーカイブの指標値での絞り込み。値は各 select の option value。要素は id で特定する）
      const distributionConditionIds = {
        min_market_cap: "distributionMinMarketCapSelect",
        min_vol_ratio: "distributionMinVolRatioSelect",
        min_body_drop: "distributionMinBodyDropSelect",
        max_high_gap: "distributionMaxHighGapSelect",
        min_rise: "distributionMinRiseSelect",
      };
      for (const [param, elementId] of Object.entries(distributionConditionIds)) {
        const value = document.getElementById(elementId)?.value;
        if (value) url.searchParams.set(param, value);
      }

      // 除外市場をパラメータに追加（1件以上チェックされている場合のみ）
      const excludeMarkets = getExcludeMarkets("distributionConditions");
      if (excludeMarkets) {
        url.searchParams.set("exclude_markets", excludeMarkets);
      }
    } else if (mode === "compare") {
      url.searchParams.set("mode", "compare");
      url.searchParams.set("from_date", fromDate);
      url.searchParams.set("to_date", toDate);
      url.searchParams.set("source_mode", source === "csv" ? (uploadedCsvSourceMode || "") : "");

      if (source === "csv") {
        url.searchParams.set("codes", uploadedCsvCodes.join(","));
      } else {
        url.searchParams.set("codes", codes);
      }

      // 全営業日比較（未チェック時は送信しない＝従来の2点比較のまま）
      if (allMarketDays) {
        url.searchParams.set("all_market_days", "1");
      }
    }

    const res = await fetch(url.toString(), { signal: abortController.signal });
    const data = await res.json();

    if (!data.status || data.status !== "ok") {
      console.error("screening API error:", {
        httpStatus: res.status,
        body: data
      });
      alert("スクリーニング中にエラーが発生しました（詳細はコンソールを確認）");
      return;
    }

    let results = null;
    if (mode === "heuristics") {
      const dataUp = data.data.up.map(up => ({
        ...up,
        トレンド: "up",
        スコア: up["アップスコア"]
      }));
      const dataDown = data.data.down.map(down => ({
        ...down,
        トレンド: "down",
        スコア: down["ダウンスコア"]
      }));
      results = [...dataUp, ...dataDown];
    } else {
      results = data.data;
    }

    currentResults = results;
    showResults(results, mode, compareDateList);

    const countLabel = document.getElementById("resultCount");
    if (countLabel) {
      countLabel.textContent = `検索結果：${results.length} 件`;
      // marginBb / symbolSearch：参照した信用取引データ（最新アーカイブ）の日付を明示する
      if (usesMarginBbColumns(mode) && data.margin_date) {
        countLabel.textContent += `（信用取引データ：${makeDateLabel(data.margin_date)}分）`;
      }
      // shortEntry：エントリー（反発失敗の当日）と監視の内訳を明示する
      if (mode === "shortEntry") {
        const entryCount = results.filter(r => r.ステージ === "entry").length;
        countLabel.textContent += `（エントリー：${entryCount}件／監視：${results.length - entryCount}件）`;
      }
      // bottomEntry：エントリー（底の確認完了）と監視の内訳を明示する
      if (mode === "bottomEntry") {
        const entryCount = results.filter(r => r.ステージ === "entry").length;
        countLabel.textContent += `（エントリー：${entryCount}件／監視：${results.length - entryCount}件）`;
      }
      // distribution：件数上限による打ち切りを明示する（textContent のみ使用）
      if (mode === "distribution" && data.truncated) {
        countLabel.textContent += `（上限${results.length}件で打ち切り）`;
      }
      // symbolSearch：件数上限による打ち切り・該当なしのコードを明示する（textContent のみ使用）
      if (mode === "symbolSearch") {
        if (data.truncated) countLabel.textContent += `（上限${results.length}件で打ち切り）`;
        if (data.not_found_codes?.length) countLabel.textContent += `（該当なし：${data.not_found_codes.join(",")}）`;
      }
    }

    const target = document.getElementById("resultSection");
    const offset = -10;
    window.scrollTo({
      top: target.getBoundingClientRect().top + window.pageYOffset + offset,
      behavior: "smooth"
    });

  } catch (e) {
    if (!abortController.signal.aborted) {
      console.error("screening fetch error:", e);
      alert("エラーが発生しました（詳細はコンソールを確認）");
    }
  } finally {
    clearInterval(timerId);
    // サーバ通信後に必ずオーバーレイを非表示にする（共通仕様）
    loadingOverlay.classList.add("hidden");
    startBtn.disabled = false;
    cancelBtn.disabled = true;
    cancelBtn.textContent = "キャンセル";  // "キャンセル中…" からリセット
  }
}

/* ============================
   除外市場の収集
============================ */
/**
 * 指定した条件設定コンテナ（scopeId）配下でチェックされている
 * 除外市場チェックボックスの値をカンマ区切りで返す。
 * ratio / heuristics で同じ data-role（exclude-market-checkbox）を共有しているため、
 * DOM 全体ではなくコンテナ単位でスコープして集計する。
 */
function getExcludeMarkets(scopeId) {
  const checked = document.querySelectorAll(`#${scopeId} [data-role="exclude-market-checkbox"]:checked`);
  return Array.from(checked).map(cb => cb.value).join(",");
}

/* ============================
   キャンセル
============================ */
function cancelScreening() {
  if (abortController) abortController.abort();
  cancelBtn.disabled = true;
  cancelBtn.textContent = "キャンセル中…";
}

/* ============================
   結果表示
============================ */
/**
 * @param {Array} results
 * @param {string} mode
 * @param {Array} compareDateList
 * @param {HTMLTableSectionElement} tbodyEl 描画先の <tbody>。既定は単一テーブル（他モード共通）の
 *   #resultTable の tbody。favorite モードは、セクションごとに生成した独自の tbody を渡す
 *   （2026-09 追加。同名の外側 const tbody を関数内で意図的にシャドーイングし、内部の実装
 *   （行クリック・CSVボタン有効化等）はそのまま tbody を参照し続けられるようにしている）
 */
function showResults(results, mode, compareDateList = currentCompareDateList, tbodyEl = tbody) {
  const tbody = tbodyEl;
  tbody.innerHTML = "";

  // compare モードのみ、縦持ちの results を1銘柄1行の横持ちへ変換してから描画する。
  // それ以外のモードは従来通り results をそのまま1要素=1行として描画する。
  const renderRows = mode === "compare"
    ? buildCompareWideRows(results, compareDateList)
    : results;

  renderRows.forEach((r, index) => {
    const tr = document.createElement("tr");

    /* ------------------------------
       ratio モード
    ------------------------------ */
    if (mode === "ratio") {
      tr.innerHTML = renderDataCells([
        col(COLUMNS.code, { fixed: true }),
        col(COLUMNS.name, { fixed: true }),
        COLUMNS.marketSegment,
        COLUMNS.marketCap,
        COLUMNS.ratioClose,
        COLUMNS.ratioVolume,
        COLUMNS.ratioVolumePrev,
        COLUMNS.ratioVolumeChange,
        COLUMNS.ratioTradingValue,
        COLUMNS.ratioShadowRatio,
        COLUMNS.ratioShadowUpper,
        COLUMNS.ratioShadowBody,
      ], r);
    }

    /* ------------------------------
       date モード
    ------------------------------ */
    else if (mode === "date" || mode === "dateDown") {
      tr.innerHTML = renderDataCells([
        col(COLUMNS.code, { fixed: true }),
        col(COLUMNS.name, { fixed: true }),
        COLUMNS.marketSegment,
        COLUMNS.marketCap,
        COLUMNS.dateChangeRate,
        COLUMNS.dateTodayClose,
        COLUMNS.datePrevClose,
        COLUMNS.dateVolume,
        COLUMNS.dateTradingValue,
      ], r);
    }

    /* ------------------------------
       block モード（超大口検出）
    ------------------------------ */
    else if (mode === "block") {
      tr.innerHTML = renderDataCells([
        col(COLUMNS.code, { fixed: true }),
        col(COLUMNS.name, { fixed: true }),
        COLUMNS.marketSegment,
        COLUMNS.marketCap,
        COLUMNS.blockDetectCount,
        COLUMNS.blockMaxValue,
        COLUMNS.blockDetectTime,
        COLUMNS.blockPriceChange,
        COLUMNS.blockType,
        COLUMNS.blockDailyValue,
      ], r);
    }

    /* ------------------------------
       marginBb モード（信用倍率 × ボリンジャーバンド）／symbolSearch モード（列構成は同一）
    ------------------------------ */
    else if (usesMarginBbColumns(mode)) {
      tr.innerHTML = renderDataCells([
        col(COLUMNS.code, { fixed: true }),
        col(COLUMNS.name, { fixed: true }),
        COLUMNS.marketSegment,
        COLUMNS.marketCap,
        COLUMNS.marginBbClose,
        COLUMNS.marginBbPosition,
        COLUMNS.marginBbRatio,
        COLUMNS.marginBbBuyBalance,
        COLUMNS.marginBbSellBalance,
        COLUMNS.marginBbBuy,
        COLUMNS.marginBbSell,
        COLUMNS.marginBbRegulation,
      ], r);
    }

    /* ------------------------------
       shortEntry モード（空売りエントリー検出）
    ------------------------------ */
    else if (mode === "shortEntry") {
      // エントリー日の行は下降トレンド色（heuristics と同じ既存クラス）で強調する
      if (r.局面 === "entry") tr.classList.add("tr-trend-down");

      tr.innerHTML = renderDataCells([
        col(COLUMNS.code, { fixed: true }),
        col(COLUMNS.name, { fixed: true }),
        COLUMNS.marketSegment,
        COLUMNS.marketCap,
        COLUMNS.shortEntryPhase,
        COLUMNS.shortEntryRebound,
        COLUMNS.shortEntryClose,
        COLUMNS.shortEntryMaGap,
        COLUMNS.shortEntryNeckline,
        COLUMNS.shortEntryNecklineGap,
        COLUMNS.shortEntryHeadPrice,
        COLUMNS.shortEntryHeadDate,
        COLUMNS.shortEntryDropRate,
        COLUMNS.shortEntryDropVolume,
      ], r);
    }

    /* ------------------------------
       bottomEntry モード（下げ止まり買い）
    ------------------------------ */
    else if (mode === "bottomEntry") {
      // エントリー（底の確認完了）の行は上昇トレンド色（heuristics と同じ既存クラス）で強調する
      if (r.局面 === "entry") tr.classList.add("tr-trend-up");

      tr.innerHTML = renderDataCells([
        col(COLUMNS.code, { fixed: true }),
        col(COLUMNS.name, { fixed: true }),
        COLUMNS.marketSegment,
        COLUMNS.marketCap,
        COLUMNS.bottomEntryPhase,
        COLUMNS.bottomEntryNo,
        COLUMNS.bottomEntryClose,
        COLUMNS.bottomEntryFirstLow,
        COLUMNS.bottomEntryFirstLowGap,
        COLUMNS.bottomEntryRetestLow,
        COLUMNS.bottomEntryDropRate,
        COLUMNS.bottomEntryClimaxDate,
        COLUMNS.bottomEntryClimaxVolume,
        COLUMNS.bottomEntryRetestVolume,
        COLUMNS.bottomEntryNecklineGap,
      ], r);
    }

    /* ------------------------------
       distribution モード（売り抜け検出）
    ------------------------------ */
    else if (mode === "distribution") {
      // 売り抜け（下落サイン）の行は下降トレンド色（heuristics・shortEntry と同じ既存クラス）で強調する
      tr.classList.add("tr-trend-down");

      tr.innerHTML = renderDataCells([
        col(COLUMNS.code, { fixed: true }),
        col(COLUMNS.name, { fixed: true }),
        COLUMNS.marketSegment,
        COLUMNS.marketCap,
        COLUMNS.distributionClose,
        COLUMNS.distributionChange,
        COLUMNS.distributionBody,
        COLUMNS.distributionVolume,
        COLUMNS.distributionTurnover,
        COLUMNS.distributionHighPrice,
        COLUMNS.distributionHighDate,
        COLUMNS.distributionHighGap,
        COLUMNS.distributionRise,
      ], r);
    }

    /* ------------------------------
       heuristics モード
    ------------------------------ */
    else if (mode === "heuristics") {

      if (r.error) {
        tr.classList.add("tr-error");
      } else {
        const trendBg = (r.トレンド === "up") ? "tr-trend-up" : "tr-trend-down";
        tr.classList.add(trendBg);
      }
        
      let html = `
        <td class="fixed-col" data-fixed-col>${COLUMNS.code.format(r)}</td>
        <td class="fixed-col ${alignClass(COLUMNS.name)}" data-fixed-col>${COLUMNS.name.format(r)}</td>
        <td class="fixed-col ${alignClass(COLUMNS.marketSegment)}" data-fixed-col>${COLUMNS.marketSegment.format(r)}</td>
        <td class="fixed-col ${alignClass(COLUMNS.marketCap)}" data-fixed-col>${COLUMNS.marketCap.format(r)}</td>
        <td class="fixed-col" data-fixed-col data-heuristics-trend-col>${formatDirectionMark(r.トレンド)}</td>
        <td class="fixed-col ${alignClass(COLUMNS.score)}" data-fixed-col data-fixed-col-last data-heuristics-score-col>${COLUMNS.score.format(r)}</td>
      `;

      for (const typeObj of HEURISTICS_TYPES) {
        for (const item of typeObj.items) {
          const key = item.key;
          const val = r[key];
          
          html += `<td data-rule-key="${key}">`;

          switch (key) {
            // --- 酒田五法（数値 or null） ---
            case "TECH_SAKATA_TRIPLE_TOP":
            case "TECH_SAKATA_TRIPLE_BOTTOM":
            case "TECH_SAKATA_SANKU_UP":
            case "TECH_SAKATA_SANKU_DOWN":
            case "TECH_SAKATA_SANPEI_UP":
            case "TECH_SAKATA_SANPEI_DOWN":
            case "TECH_SAKATA_SANPO_UP":
            case "TECH_SAKATA_SANPO_DOWN":
              html += val ? `<span class="tech-true">○</span></td>` : `</td>`;
              continue;
              
            // --- 9の法則（オブジェクト） ---
            case "TECH_RULE9_DAILY":
            case "TECH_RULE9_WEEKLY":
              if (!val || !val.direction) {
                html += `</td>`;
              } else {
                const arrow = formatDirectionMark(val.direction);
                html += `${arrow}（${val.count} 本目）</td>`;
              }
              continue;

            // --- グランビル（オブジェクト） ---
            case "TECH_GRANVILLE":
              if (!val || !val.direction) {
                html += `</td>`;
              } else {
                const arrow = formatDirectionMark(val.direction);
                html += `${arrow}（${val.count}）</td>`;
              }
              continue;

            // --- 節目（オブジェクト） ---
            case "TECH_FUSHIME_UP":
            case "TECH_FUSHIME_DOWN":
              if (!val || !val.price) {
                html += `</td>`;
              } else {
                html += `${val.price.toLocaleString()}（${val.tryCount}回）</td>`;
              }
              continue;

            // --- トレンドサイクル進行度（{direction, count, startDate, lastDate} or null） ---
            case "TECH_CYCLE_PROGRESS":
              if (!val || !val.direction) {
                html += `</td>`;
              } else {
                const arrow = formatDirectionMark(val.direction);
                html += `${arrow}（${val.count}日）</td>`;
              }
              continue;

            // 上記以外
            default:
              switch (typeof val) {
                // --- 文字列（up/down/flat） ---
                case "string":
                  const arrow = formatDirectionMark(val);
                  html += `${arrow}</td>`;
                  continue;

                // --- boolean（○/×） ---
                case "boolean":
                  html += `${boolMark(val)}</td>`;
                  continue;

                // --- 上記以外（null or undefined） ---
                default:
                  html += `</td>`;
                  continue;
              }
          }
        }
      }

      tr.innerHTML = html;

      // ハイライト処理
      const applied = (r.トレンド === "up")
          ? r.applied_up_rules
          : r.applied_down_rules;
  
      tr.querySelectorAll("td[data-rule-key]").forEach(td => {
          const ruleKey = td.dataset.ruleKey;
          if (applied.includes(ruleKey)) {
              td.classList.add("td-heuristics-applied");
          }
      });
    }

    /* ------------------------------
       compare モード（横持ち：r は buildCompareWideRows() が生成した
       1銘柄1行のオブジェクト。r.dates が比較先日付ごとの終値等を保持する）
    ------------------------------ */
    else if (mode === "compare") {
      // 行全体の背景色（固定列群）は予測（r.予測）に基づき tr-trend-up/down クラスで
      // 付与する。CSS側で .tr-trend-up .fixed-col が固定列（コード・銘柄名・スコア・
      // 上昇/下降の予測・比較元終値）すべてに背景色を適用し、ホバー時は
      // #resultTable tr:hover .fixed-col が同じ !important・より後方の定義により
      // 上書きされる（heuristics/ratio モードと共通の既存の仕組みをそのまま流用）。
      if (r.予測 === "up") {
        tr.classList.add("tr-trend-up");
      } else if (r.予測 === "down") {
        tr.classList.add("tr-trend-down");
      }

      // スコア：CSVアップロード時に抽出したマップから取得（存在しない場合は "-"）
      const score = uploadedCsvScoreMap[r.コード] ?? "-";

      // 比較先日付ごとの列グループ（終値・増減（円）・増減（％））を
      // compareDateList の順（1行目ヘッダの日付順）にそのまま展開する。
      let dateCellsHtml = "";
      for (const targetDate of compareDateList) {
        const cell = r.dates[targetDate];
        const toClose = cell?.比較先終値 ?? null;
        const diffYen = cell?.増減円 ?? null;
        const diffPct = cell?.増減率 ?? null;

        // 背景色：比較元終値との比較結果に基づく。増減無し（横ばい）は設定しない。
        // inline style ではなく class（.td-trend-up-bg/.td-trend-down-bg）を用いるのは、
        // #resultTable tr:hover によるホバー時の上書きを成立させるため。
        let bgClass = "";
        if (toClose != null && r.比較元終値 != null) {
          const result = calcCompareResult(r.比較元終値, toClose);
          bgClass = result === "↗" ? "td-trend-up-bg"
                  : result === "↘" ? "td-trend-down-bg"
                  : "";
        }
        // cell-num（数値の右寄せ）は常に付与し、背景色クラス（bgClass）があれば併記する。
        // 2026-07追加：全営業日比較時に日付グループの区切りを分かりやすくするため、
        // グループ（終値・増減円・増減％の3列）の先頭セルに .date-group-start、
        // 末尾セルに .date-group-end を付与し、左右のborderを太くする（CSS側で定義）。
        const cellClass = (extra) => ["cell-num", bgClass, extra].filter(Boolean).join(" ");

        dateCellsHtml += `
          <td class="${cellClass("date-group-start")}">${toClose != null ? toClose.toLocaleString() : ""}</td>
          <td class="${cellClass("")}">${diffYen != null ? formatSignedInteger(diffYen) : ""}</td>
          <td class="${cellClass("date-group-end")}">${diffPct != null ? formatSignedPercent(diffPct) : ""}</td>
        `;
      }

      tr.innerHTML = `
        <td class="fixed-col" data-fixed-col>${COLUMNS.code.format(r)}</td>
        <td class="fixed-col ${alignClass(COLUMNS.name)}" data-fixed-col>${COLUMNS.name.format(r)}</td>
        <td class="fixed-col ${alignClass(COLUMNS.marketSegment)}" data-fixed-col>${COLUMNS.marketSegment.format(r)}</td>
        <td class="fixed-col ${alignClass(COLUMNS.marketCap)}" data-fixed-col>${COLUMNS.marketCap.format(r)}</td>
        <td class="fixed-col ${alignClass(COLUMNS.score)}" data-fixed-col>${score}</td>
        <td class="fixed-col" data-fixed-col>${formatDirectionMark(r.予測) || "-"}</td>
        <td class="fixed-col cell-num" data-fixed-col data-fixed-col-last>${r.比較元終値 != null ? r.比較元終値.toLocaleString() : ""}</td>
        ${dateCellsHtml}
      `;
    }

    tr.addEventListener("click", () => {
      // チャートモーダルの前後移動の対象リストを、クリックされた表（モード）の
      // 結果へ切り替えてから開く（2026-10 修正）。favorite モードは複数の表を
      // 同時に描画するため、描画時の setScreeningResults() だけでは「最後に描画した
      // 表」のリストが残り、index（行番号）と食い違っていた。
      // results・index はこの showResults() 呼び出し（＝1つの表）のクロージャで
      // 束縛されているため、クリック時点で常にその表のものになる。
      if (typeof window.setScreeningResults === "function") {
        window.setScreeningResults(results);
      }
      openChartModal(r.コード, r.銘柄名, index);
    });

    tbody.appendChild(tr);
  });

  if (typeof window.setScreeningResults === "function") {
    window.setScreeningResults(results);
  }
  
  // CSV ダウンロードボタンを有効化（結果が存在する場合のみ）
  const csvBtn = document.getElementById("csvDownloadBtn");
  if (csvBtn) {
    csvBtn.disabled = results.length === 0;
  }

  const matchRateEl = document.getElementById("compareMatchRate");
  if (matchRateEl) {
    if (mode === "compare") {
      const mr = calcMatchRate(results);
      if (mr) {
        const upText   = mr.up.total   > 0 ? `↗ ${mr.up.matched}/${mr.up.total}件` : null;
        const downText = mr.down.total > 0 ? `↘ ${mr.down.matched}/${mr.down.total}件` : null;
        const detail   = [upText, downText].filter(Boolean).join("　");
        matchRateEl.textContent =
          `合致率：${mr.all.matched}/${mr.all.total}件（${mr.all.rate}%）　${detail}`;
        matchRateEl.classList.remove("hidden");
      } else {
        // 予測なし（date / 証券コード直接入力）
        matchRateEl.textContent = "";
        matchRateEl.classList.add("hidden");
      }
    } else {
      matchRateEl.textContent = "";
      matchRateEl.classList.add("hidden");
    }
  }

  // テーブル描画後に列幅＋固定列を同期（2段階遅延）
  afterTableRendered();
}

/* ============================
   ソート
============================ */
document.addEventListener("click", e => {
  const th = e.target.closest("#resultTableSticky th[data-sort-key]");
  if (!th) return;

  const key = th.dataset.sortKey;
  const order = sortState[key] === "asc" ? "desc" : "asc";
  sortState[key] = order;

  currentResults.sort((a, b) => {
    const A = a[key];
    const B = b[key];

    return !isNaN(A) && !isNaN(B)
      ? (order === "asc" ? A - B : B - A)
      : (order === "asc"
          ? String(A).localeCompare(String(B))
          : String(B).localeCompare(String(A)));
  });

  const mode = document.querySelector('input[name="searchMode"]:checked').value;
  showResults(currentResults, mode);
});

/* ============================
   固定ヘッダと本体テーブルの列幅同期
============================ */
function syncColumnWidths(headerTableId = "resultTableSticky", bodyTableId = "resultTable") {
  const headerTable = document.getElementById(headerTableId);
  const bodyTable   = document.getElementById(bodyTableId);
  if (!headerTable || !bodyTable) return;

  // querySelectorAll("tbody tr") は本体テーブル全行を走査してからその件数を数えるため、
  // 空判定のためだけに使うと無駄なDOM走査が発生する。
  // tBodies[0].rows はライブコレクションで件数取得が O(1) のため、空判定はこちらを使う。
  const bodyRows = bodyTable.tBodies[0]?.rows;
  if (!bodyRows || bodyRows.length === 0) return;

  // thead 行・セルの取得も querySelectorAll ではなく tHead.rows / row.cells
  // （どちらもライブコレクションで CSS セレクタ照合を伴わない）に統一する。
  // thead の行数・列数は数行～数十列程度なので、この時点でのコストは元々小さいが、
  // syncFixedColumns() と方針を揃えるため同様に軽量な取得方法へ統一する。
  const headerTheadRows = headerTable.tHead?.rows;
  const bodyTheadRows   = bodyTable.tHead?.rows;
  if (!headerTheadRows || !bodyTheadRows) return;

  for (let i = 0; i < bodyTheadRows.length; i++) {
    const hCells = headerTheadRows[i].cells;
    const bCells = bodyTheadRows[i].cells;

    for (let j = 0; j < bCells.length; j++) {
      const bCell = bCells[j];

      // colspanを持つセル（グループヘッダ）は、自身の幅を個別に測定して
      // 設定しない。配下の列（例：日足/週足/月足）の幅は別途個別に設定
      // されるため、グループヘッダ側も独立して丸めた値を設定すると、
      // 「グループヘッダの幅」と「配下列の幅の合計」が丸め誤差により
      // 1px単位で食い違うことがあり、これがヘッダ・ボディのズレの原因に
      // なっていた（2026-07 修正）。colspanセルには幅を設定せず、
      // HTMLテーブルの標準機能（colspanセルの幅は自動的に配下列幅の
      // 合計になる）に任せることで、この種の丸め誤差を構造的に排除する。
      if (bCell.colSpan > 1) continue;

      // 2026-07 再修正：Math.round() による整数px丸めを廃止し、実測値を
      // 小数のままコピーする。以前は「2つの独立したテーブルでの
      // ブラウザ内部の丸め処理の違い」を懸念して整数化していたが、
      // 実機のDevTools実測により、真因は #resultTable th:not(.fixed-col)
      // の min-width 適用漏れ（別途修正済み）であったと判明した。
      // この状態でなお Math.round() を使うと、colspanセル（行0）は
      // 「配下の行1サブ列（丸め済み整数）の合計」になる一方、body側は
      // 丸めていない小数のままの自然な合計であるため、丸め処理自体が
      // 新たな数px単位のズレの原因になっていた（例："酒田五法"列で2px）。
      // 小数のままコピーすることで、sticky側とbody側の実測値が
      // 完全に一致し、colspanセルの合計値も自然に一致する。
      hCells[j].style.width = bCell.getBoundingClientRect().width + "px";
    }
  }
}

/* ============================
   固定列同期
============================ */
function syncFixedColumns(bodyTableId = "resultTable", headerTableId = "resultTableSticky") {
  const bodyTable = document.getElementById(bodyTableId);
  if (!bodyTable) return;

  // tBodies[0].rows はライブコレクション。querySelectorAll("tbody tr") と異なり
  // CSS セレクタ照合を伴わずに全行へアクセスできる。
  const rows = bodyTable.tBodies[0]?.rows;
  if (!rows || rows.length === 0) return;

  const firstRow = rows[0];
  const fixedCols = firstRow.querySelectorAll("[data-fixed-col]");
  if (fixedCols.length === 0) return;

  // ① 読み取りフェーズ：先頭行だけを見て「固定列の列インデックスと left オフセット」を
  //    1回だけ算出する（固定列は2〜4個程度のため、ここでの getBoundingClientRect 呼び出しコストは小さい）
  const offsets = [];
  let left = 0;
  fixedCols.forEach(col => {
    offsets.push({ colIndex: col.cellIndex, left });
    // 2026-07 再修正：syncColumnWidths と同様の理由で Math.round() による
    // 整数px丸めを廃止し、実測値を小数のまま累積する。
    left += col.getBoundingClientRect().width;
  });

  // ② 書き込みフェーズ：本体テーブルは行を1回だけ走査し、
  //    各行の固定列セルへ colIndex で直接アクセスして left を設定する。
  //    従来は「固定列の数 × 全行」ぶん document.querySelectorAll(":nth-child(...)") を
  //    テーブル全体に対して呼び出しており、行数が多い場合にコストが線形以上に増加していた。
  //    row.cells[colIndex] はライブコレクションへの添字アクセスのため、
  //    行数のぶんだけの O(rows数) で完結する。
  for (const row of rows) {
    for (const { colIndex, left } of offsets) {
      const cell = row.cells[colIndex];
      if (cell) cell.style.left = `${left}px`;
    }
  }

  // ③ 固定ヘッダテーブル側：heuristics モードは rowspan="2" により
  //    2行目のセル位置が本体テーブルの列インデックスとずれるため、
  //    nth-child（DOM上の位置）ではなく [data-fixed-col] の出現順
  //    （本体と同じ左→右の並び）で対応付ける。固定列は少数のため走査コストも小さい。
  const headerFixedCols = document.querySelectorAll(`#${headerTableId} [data-fixed-col]`);
  headerFixedCols.forEach((th, i) => {
    if (offsets[i]) th.style.left = `${offsets[i].left}px`;
  });

  // ④ compare モードの比較元終値のように、1つの固定列がヘッダ側で2行に分割される
  //    （1行目「比較元 YYYY/MM/DD（曜）」・2行目「終値」）場合、本体側は1つの td
  //    （data-fixed-col 1個）である一方、ヘッダ側に data-fixed-col を2個（両方の行）
  //    付与すると③の出現順ベースの対応付けが崩れてしまう。そのため2行目のみ
  //    data-fixed-col を持たせて③で対応付け、1行目には代わりに
  //    [data-fixed-col-group="<本体側offsetsのインデックス>"] を付与し、
  //    同じ left オフセットを明示的に適用する（2026-07 追加）。
  document.querySelectorAll(`#${headerTableId} [data-fixed-col-group]`).forEach(th => {
    const offset = offsets[Number(th.dataset.fixedColGroup)];
    if (offset) th.style.left = `${offset.left}px`;
  });
}

/* ============================
   スクロール同期
============================ */
/**
 * ヘッダ側（横スクロール）と本体側（横スクロール）の scrollLeft を双方向に同期する。
 * 単一テーブル（他モード共通）は #resultTableStickyWrap / #resultTableScrollOuter に
 * 対して1回だけ呼び出す（後述、従来通りの動作）。favorite モードはセクションごとに
 * 生成した専用の id ペアに対して呼び出す（2026-09、関数化して汎用化）。
 */
function setupScrollSync(stickyWrapId, scrollOuterId) {
  const stickyHeader = document.getElementById(stickyWrapId);
  const scrollOuter = document.getElementById(scrollOuterId);
  if (!stickyHeader || !scrollOuter) return;

  stickyHeader.addEventListener("scroll", () => {
    scrollOuter.scrollLeft = stickyHeader.scrollLeft;
  });

  scrollOuter.addEventListener("scroll", () => {
    stickyHeader.scrollLeft = scrollOuter.scrollLeft;
  });
}

setupScrollSync("resultTableStickyWrap", "resultTableScrollOuter");

/* ============================
   afterTableRendered
============================ */
function afterTableRendered(headerTableId = "resultTableSticky", bodyTableId = "resultTable") {
  setTimeout(() => {
    syncColumnWidths(headerTableId, bodyTableId);
    setTimeout(() => {
      syncFixedColumns(bodyTableId, headerTableId);
    }, 0);
  }, 0);
}

/* ------------------------------
   イベント登録
------------------------------ */
startBtn.addEventListener("click", startScreening);
cancelBtn.addEventListener("click", cancelScreening);

const csvDownloadBtn = document.getElementById("csvDownloadBtn");
if (csvDownloadBtn) {
  csvDownloadBtn.addEventListener("click", downloadCsv);
}

/* ------------------------------
   リサイズ時にも同期
------------------------------ */
window.addEventListener("resize", () => {
  syncColumnWidths();
  syncFixedColumns();
});

/* ------------------------------
   Webフォント読み込み完了時にも同期
   afterTableRendered() の同期は setTimeout(0) 二段構えで実行されるため、
   自前ホストの Webフォント（assets/fonts/fonts.css）の読み込みがそれより
   遅れて完了した場合、フォントスワップ後の文字幅変化で
   ヘッダー列とデータ列の幅がズレて残ることがあった。
   document.fonts.ready 解決後に再同期することで、フォント読み込み
   タイミングに依存せず最終的な列幅を一致させる。
------------------------------ */
if (document.fonts && document.fonts.ready) {
  document.fonts.ready.then(() => {
    syncColumnWidths();
    syncFixedColumns();
  });
}

/* ------------------------------
   結果テーブルの想定外レイアウト変化に対する保険的な再同期
   Webフォントの遅延読込・ページのスクロールバー出現など、原因を問わず
   #resultTable のボックスサイズが変化した場合に列幅同期をやり直す。
   afterTableRendered() / document.fonts.ready による既存の同期処理は
   変更せず、あくまで追加の安全網として動作する。
   syncColumnWidths / syncFixedColumns は style.width・style.left の
   設定のみで #resultTable 自体の border-box サイズを変えないため、
   ResizeObserver の無限ループは発生しない。
------------------------------ */
const resultTableEl = document.getElementById("resultTable");
if (resultTableEl && typeof ResizeObserver !== "undefined") {
  const resultTableResizeObserver = new ResizeObserver(() => {
    syncColumnWidths();
    syncFixedColumns();
  });
  resultTableResizeObserver.observe(resultTableEl);
}

/* ------------------------------
   showResults パッチ（同期保証）
------------------------------ */
(function patchShowResults() {
  const original = showResults;
  // 2026-09 修正：showResults(results, mode) の2引数のみを転送していたため、
  // favorite モード対応で追加した第3引数（compareDateList）・第4引数
  // （tbodyEl。描画先の <tbody> を明示指定するためのもの）が、このパッチを
  // 経由すると常に既定値（compareDateList=currentCompareDateList・
  // tbodyEl=単一テーブルの tbody）へ差し替わってしまい、favorite モードの
  // 各セクションが単一テーブル側へ誤って描画される不具合があった。
  // 呼び出し元が渡した引数をそのまま透過させるよう、レスト構文へ変更した。
  showResults = function(...args) {
    original(...args);
    // afterTableRendered() 内で 2段階遅延同期するため、ここでは呼ばない
  };
})();
