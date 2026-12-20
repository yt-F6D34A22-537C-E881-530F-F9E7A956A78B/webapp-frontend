// ============================================================
// 市場騰落ページ：DOM 生成ヘルパー（2026-12 追加）
// 外部由来の文字列（銘柄名・業種名）は textContent でのみ描画する（innerHTML は使わない）。
// ============================================================

/**
 * @param {string} tag
 * @param {{ text?: string, attrs?: Object<string,string>, dataset?: Object<string,string> }} [options]
 * @param {Node[]} [children]
 */
export function createEl(tag, { text, attrs, dataset } = {}, children = []) {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  for (const [k, v] of Object.entries(attrs ?? {})) el.setAttribute(k, v);
  for (const [k, v] of Object.entries(dataset ?? {})) el.dataset[k] = v;
  for (const child of children) el.appendChild(child);
  return el;
}

/** ローディングオーバーレイの表示切替。style.css の .hidden ユーティリティを付け外しする（既存の通信関数と同じ方式） */
export function setOverlay(overlayEl, visible) {
  overlayEl.classList.toggle("hidden", !visible);
}
