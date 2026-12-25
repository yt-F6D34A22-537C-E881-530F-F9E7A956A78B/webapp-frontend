// ============================================================
// 相場ノート：描画（2026-11 追加）
// 定義（data/notes.json の entries）を DOM に変換するだけで、通信・保存は行わない。
// 2026-12：学びの棚との併合に伴い、一覧（<details>）＋絞り込みから、目次＋1件表示のリーダーへ変更した。
// ============================================================
import { createEl, toSafeHttpsUrl, toSafeNotesImagePath } from "./notes-dom.js";

// ---- ブロック（本文の部品）ごとの描画。type を増やす場合はここへ1関数足す ----
const BLOCK_RENDERERS = {
  p: (block) => createEl("p", { text: block.text }),

  list: (block) =>
    createEl("ul", {}, block.items.map((text) => createEl("li", { text }))),

  steps: (block) =>
    createEl("ol", {}, block.items.map((text) => createEl("li", { text }))),

  table: (block) => {
    const head = createEl("thead", {}, [
      createEl("tr", {}, block.head.map((text) => createEl("th", { text, attrs: { scope: "col" } }))),
    ]);
    const body = createEl("tbody", {}, block.rows.map((row) =>
      createEl("tr", {}, row.map((text, i) =>
        i === 0 ? createEl("th", { text, attrs: { scope: "row" } }) : createEl("td", { text })
      ))
    ));
    // 幅の広い表は枠の中だけ横スクロールさせる（ページ全体は横に伸ばさない）
    return createEl("div", { className: "notes-table-wrap" }, [
      createEl("table", { className: "notes-table" }, [head, body]),
    ]);
  },

  image: (block) => {
    const src = toSafeNotesImagePath(block.src);
    if (!src) {
      console.warn("[notes] 画像のパスが不正なためスキップしました:", block.src);
      return null;
    }
    const figure = createEl("figure", { className: "notes-figure" }, [
      createEl("img", { attrs: { src, alt: block.alt ?? "", loading: "lazy" } }),
    ]);
    if (block.caption) figure.append(createEl("figcaption", { text: block.caption }));
    return figure;
  },

  // tone: "info"（補足）| "caution"（未検証・注意）。data-tone は CSS 専用フック（値保持型）
  callout: (block) =>
    createEl("p", { className: "notes-callout", attrs: { "data-tone": block.tone ?? "info" }, text: block.text }),
};

function renderBlock(block, entryId) {
  const renderer = BLOCK_RENDERERS[block.type];
  if (!renderer) {
    console.warn(`[notes] 未知のブロック種別をスキップしました（entry: ${entryId}）:`, block.type);
    return null;
  }
  return renderer(block);
}

/** ブロック配列を DOM ノード配列にする（リーダーとエディタのプレビューで共用）。 */
export function renderBlocks(blocks, entryId) {
  return blocks.map((block) => renderBlock(block, entryId)).filter(Boolean);
}

// 開閉の向きを示すシェブロンアイコン。動的な値は属性にしか入らないため createElementNS で組み立てる
// （innerHTML は使わない）。
const SVG_NS = "http://www.w3.org/2000/svg";
function createNavChevron(sizePx) {
  const svg = document.createElementNS(SVG_NS, "svg");
  for (const [name, value] of Object.entries({
    width: sizePx, height: sizePx, viewBox: "0 0 24 24", fill: "none",
    stroke: "currentColor", "stroke-width": "3", "aria-hidden": "true",
  })) {
    svg.setAttribute(name, String(value));
  }
  const polyline = document.createElementNS(SVG_NS, "polyline");
  polyline.setAttribute("points", "9 6 15 12 9 18");
  svg.append(polyline);
  return createEl("span", { className: "notes-nav-chevron" }, [svg]);
}

/** 見出しボタン（大分類・中分類）。開閉状態は data-open（CSS 専用フック）で表す。 */
function createNavToggle({ className, label, sizePx, isOpen, onClick }) {
  const button = createEl("button", {
    className,
    attrs: { type: "button", "aria-expanded": isOpen ? "true" : "false" },
  }, [createNavChevron(sizePx), createEl("span", { text: label })]);
  if (isOpen) button.setAttribute("data-open", "");
  button.addEventListener("click", onClick);
  return button;
}

/**
 * 目次（大分類 → 中分類 → ノート）を描画する。アコーディオンの開閉状態は呼び出し側（notes-main.js）が
 * Set で持ち、再描画しても保持される。
 * @param {HTMLElement} navEl
 * @param {Map<string, Map<string, object[]>>} majors groupEntries() の結果
 * @param {{openMajors: Set<string>, openMinors: Set<string>, currentId: string|null, bookmarks: string[],
 *          minorKey: (major: string, minor: string) => string,
 *          onToggleMajor: (major: string) => void, onToggleMinor: (major: string, minor: string) => void,
 *          onSelect: (entryId: string) => void,
 *          reorder?: {onMove: (target: object, direction: "up"|"down") => void}|null}} options
 *        reorder を渡すと並び替えモードになり、各行に ↑ ↓ ボタンを付ける（同じ階層の中で入れ替える）。
 */
export function renderNav(navEl, majors, options) {
  const { openMajors, openMinors, currentId, bookmarks, minorKey, onToggleMajor, onToggleMinor, onSelect } = options;
  const reorder = options.reorder ?? null;
  const fragment = document.createDocumentFragment();

  // 並び替えモード用の ↑ ↓。端（先頭の↑・末尾の↓）は無効にする。クリックが行の選択・開閉に伝わらないようにする
  const createMoveButtons = (target, index, count) => {
    const make = (direction, label, disabled) => {
      const button = createEl("button", {
        className: "notes-nav-move-btn", text: label,
        attrs: { type: "button", "aria-label": direction === "up" ? "1つ前へ" : "1つ後ろへ" },
      });
      button.disabled = disabled;
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        reorder.onMove(target, direction);
      });
      return button;
    };
    return createEl("span", { className: "notes-nav-move" }, [
      make("up", "↑", index === 0), make("down", "↓", index === count - 1),
    ]);
  };
  // 見出しボタン＋↑↓を横並びの行にする（通常時は見出しボタンをそのまま返し、DOM を変えない）
  const withMoveButtons = (toggle, rowClassName, target, index, count) =>
    reorder
      ? createEl("div", { className: `notes-nav-row ${rowClassName}` }, [toggle, createMoveButtons(target, index, count)])
      : toggle;

  const majorList = [...majors];
  majorList.forEach(([major, minors], majorIndex) => {
    const majorOpen = openMajors.has(major);
    const majorBody = createEl("div", { className: "notes-nav-major-body" });
    if (majorOpen) majorBody.setAttribute("data-open", "");

    const minorList = [...minors];
    minorList.forEach(([minor, entries], minorIndex) => {
      const minorOpen = openMinors.has(minorKey(major, minor));
      // 中分類が空（任意。2026-12）のノートは、中分類の見出し・開閉を作らず、大分類の直下に置く
      const hasMinor = minor !== "";
      const minorBody = hasMinor ? createEl("div", { className: "notes-nav-minor-body" }) : majorBody;
      if (hasMinor && minorOpen) minorBody.setAttribute("data-open", "");

      entries.forEach((entry, entryIndex) => {
        const item = createEl("div", {
          className: "notes-nav-item",
          attrs: { "data-entry-id": entry.id },
        }, [
          createEl("span", { className: "notes-nav-item-bookmark" }),
          createEl("span", { text: entry.title }),
          ...(reorder ? [createMoveButtons({ level: "entry", id: entry.id }, entryIndex, entries.length)] : []),
        ]);
        if (entry.id === currentId) item.setAttribute("data-current", "");
        if (bookmarks.includes(entry.id)) item.setAttribute("data-bookmarked", "");
        item.addEventListener("click", () => onSelect(entry.id));
        minorBody.append(item);
      });

      if (hasMinor) {
        majorBody.append(createEl("div", { className: "notes-nav-minor" }, [
          withMoveButtons(createNavToggle({
            className: "notes-nav-minor-title", label: minor, sizePx: 11, isOpen: minorOpen,
            onClick: () => onToggleMinor(major, minor),
          }), "notes-nav-row-minor", { level: "minor", major, minor }, minorIndex, minorList.length),
          minorBody,
        ]));
      }
    });

    fragment.append(createEl("div", { className: "notes-nav-major" }, [
      withMoveButtons(createNavToggle({
        className: "notes-nav-major-title", label: major, sizePx: 13, isOpen: majorOpen,
        onClick: () => onToggleMajor(major),
      }), "notes-nav-row-major", { level: "major", major }, majorIndex, majorList.length),
      majorBody,
    ]));
  });
  navEl.replaceChildren(fragment);
}

/** 本文エリア（パンくず・タイトル・出典・本文）を描画する。source は任意（章由来のノートには無い）。 */
export function renderReader(els, entry) {
  els.breadcrumbEl.textContent = entry.minor ? `${entry.major} / ${entry.minor}` : entry.major;
  els.titleEl.textContent = entry.title;

  const meta = [];
  if (entry.source?.name) meta.push(document.createTextNode(`出典：${entry.source.name}`));
  const href = entry.source?.url ? toSafeHttpsUrl(entry.source.url) : null;
  if (href) {
    if (meta.length > 0) meta.push(document.createTextNode("　"));
    meta.push(createEl("a", {
      className: "notes-entry-link",
      text: "元の投稿を開く",
      attrs: { href, target: "_blank", rel: "noopener noreferrer" },
    }));
  }
  els.metaEl.replaceChildren(...meta);
  els.bodyEl.replaceChildren(...renderBlocks(entry.blocks, entry.id));
}

/** 本文エリアを空にする（ノートが1件も無いとき用）。 */
export function clearReader(els) {
  els.breadcrumbEl.textContent = "";
  els.titleEl.textContent = "";
  els.metaEl.replaceChildren();
  els.bodyEl.replaceChildren();
}

/**
 * しおり一覧・メモ一覧の項目を描画する。
 * @param {HTMLElement} listEl
 * @param {{entry: object, previewText?: string}[]} items
 * @param {(entryId: string) => void} onSelect
 */
export function renderEntryList(listEl, items, onSelect) {
  listEl.replaceChildren(...items.map(({ entry, previewText }) => {
    const item = createEl("div", {
      className: "notes-list-item",
      attrs: { "data-entry-id": entry.id },
    }, [
      createEl("div", { className: "notes-list-item-path", text: entry.minor ? `${entry.major} / ${entry.minor}` : entry.major }),
      createEl("div", { className: "notes-list-item-title", text: entry.title }),
      ...(previewText ? [createEl("div", { className: "notes-list-item-preview", text: previewText })] : []),
    ]);
    item.addEventListener("click", () => onSelect(entry.id));
    return item;
  }));
}
