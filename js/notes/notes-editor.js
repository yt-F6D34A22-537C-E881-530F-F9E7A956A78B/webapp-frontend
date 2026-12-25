// ============================================================
// 相場ノート：追加・編集モーダル（2026-12 追加。学びの棚の章エディタを移設・再構成）
// ・本文は簡易記法（notes-markup.js）で書き、保存時に blocks[] へ変換する。
// ・通信は行わない。保存・削除・画像の保存は notes-main.js から渡されるコールバックが担う。
// ・DOM は id で特定する（class は見た目専用）。
// ============================================================
import { createEl, toSafeHttpsUrl } from "./notes-dom.js";
import { parseMarkup, serializeMarkup } from "./notes-markup.js";
import { renderBlocks } from "./notes-render.js";

const ELEMENT_IDS = [
  "notesEditorModal", "notesEditorBackdrop", "notesEditorHeadingEl", "notesEditorCloseBtn",
  "notesEditorMajorInput", "notesEditorMinorInput", "notesEditorTitleInput",
  "notesEditorSourceNameInput", "notesEditorSourceUrlInput",
  "notesMajorOptions", "notesMinorOptions",
  "notesEditorImageDropzone", "notesEditorImageFileInput", "notesEditorImageStatusEl",
  "notesEditorBodyInput", "notesEditorPreviewEl",
  "notesEditorDeleteBtn", "notesEditorCancelBtn", "notesEditorSaveBtn",
];

/**
 * @param {{getEntries: () => object[],
 *          onSave: (entry: object) => Promise<boolean>,
 *          onDelete: (entry: object) => Promise<boolean>,
 *          onImage: (file: File) => Promise<{path?: string, error?: string}>}} handlers
 *        onSave / onDelete は成功したら true（失敗時の通知は呼び出し側が行う）。
 * @returns {{open: (entry: object|null, defaults?: {major?: string, minor?: string}) => void}|null}
 *          必要な要素が見つからない場合は null。
 */
export function initEditor(handlers) {
  const els = Object.fromEntries(ELEMENT_IDS.map((id) => [id, document.getElementById(id)]));
  if (Object.values(els).some((el) => !el)) return null;

  // null のときは新規追加、ノートが入っているときは編集（id は変更しない。しおり・メモが id で紐付くため）
  let editing = null;

  const setImageStatus = (message) => { els.notesEditorImageStatusEl.textContent = message; };

  const updatePreview = () => {
    els.notesEditorPreviewEl.replaceChildren(
      ...renderBlocks(parseMarkup(els.notesEditorBodyInput.value), "preview")
    );
  };

  // 大分類・中分類の入力候補。中分類は、入力済みの大分類に属するものだけに絞る
  const populateDatalists = () => {
    const entries = handlers.getEntries();
    const majors = [...new Set(entries.map((e) => e.major))];
    const selectedMajor = els.notesEditorMajorInput.value.trim();
    const minors = [...new Set(
      entries.filter((e) => !selectedMajor || e.major === selectedMajor).map((e) => e.minor).filter(Boolean)
    )];
    const toOption = (value) => createEl("option", { attrs: { value } });
    els.notesMajorOptions.replaceChildren(...majors.map(toOption));
    els.notesMinorOptions.replaceChildren(...minors.map(toOption));
  };

  const open = (entry, defaults = {}) => {
    editing = entry ?? null;
    els.notesEditorHeadingEl.textContent = editing ? "ノートを編集" : "新規ノートを追加";
    // 新規追加時は、今開いているノートと同じ大分類・中分類を初期値にして、続けて追加しやすくする
    els.notesEditorMajorInput.value = editing?.major ?? defaults.major ?? "";
    els.notesEditorMinorInput.value = editing?.minor ?? defaults.minor ?? "";
    els.notesEditorTitleInput.value = editing?.title ?? "";
    els.notesEditorSourceNameInput.value = editing?.source?.name ?? "";
    els.notesEditorSourceUrlInput.value = editing?.source?.url ?? "";
    els.notesEditorBodyInput.value = serializeMarkup(editing?.blocks ?? []);
    els.notesEditorDeleteBtn.classList.toggle("hidden", !editing);
    setImageStatus("");
    populateDatalists();
    updatePreview();
    els.notesEditorModal.classList.remove("hidden");
  };

  const close = () => {
    els.notesEditorModal.classList.add("hidden");
    editing = null;
    setImageStatus("");
  };

  const buildEntryFromForm = () => {
    const major = els.notesEditorMajorInput.value.trim();
    const minor = els.notesEditorMinorInput.value.trim();
    const title = els.notesEditorTitleInput.value.trim();
    const sourceName = els.notesEditorSourceNameInput.value.trim();
    const sourceUrl = els.notesEditorSourceUrlInput.value.trim();
    const blocks = parseMarkup(els.notesEditorBodyInput.value);

    // 中分類は任意（空なら、目次では大分類の直下に表示される）
    if (!major || !title || blocks.length === 0) {
      return { error: "大分類・小分類（タイトル）・本文は必須です。" };
    }
    if (sourceUrl && !toSafeHttpsUrl(sourceUrl)) {
      return { error: "出典URLは https:// で始まるURLにしてください。" };
    }
    if (sourceUrl && !sourceName) {
      return { error: "出典URLを入れる場合は、発信者名も入力してください。" };
    }

    const entry = {
      // 新規のIDは自動採番する（利用者にIDを意識させない）。一意性だけを重視し、時刻ベースの文字列にする
      id: editing?.id ?? `n-${Date.now().toString(36)}`,
      major, minor, title, blocks,
    };
    if (sourceName) entry.source = { name: sourceName, ...(sourceUrl ? { url: toSafeHttpsUrl(sourceUrl) } : {}) };
    return { entry };
  };

  const save = async () => {
    const { entry, error } = buildEntryFromForm();
    if (error) {
      alert(error);
      return;
    }
    if (await handlers.onSave(entry)) close();
  };

  const remove = async () => {
    if (!editing) return;
    const confirmed = window.confirm(
      `「${editing.title}」を削除します。よろしいですか？\n（このノートに付けたしおり・メモも一緒に削除されます）`
    );
    if (!confirmed) return;
    if (await handlers.onDelete(editing)) close();
  };

  // ---- 画像：選択・ドロップ・貼り付けのいずれも、保存して本文末尾に画像行を足す ----
  const handleImageFile = async (file) => {
    if (!file || !file.type.startsWith("image/")) {
      setImageStatus("画像ファイルを選択してください。");
      return;
    }
    setImageStatus("保存中…");
    const result = await handlers.onImage(file);
    if (result.error) {
      setImageStatus(`画像の保存に失敗しました：${result.error}`);
      return;
    }
    const alt = (file.name || "").replace(/\.[^.]+$/, "").replace(/[[\]"]/g, "");
    const body = els.notesEditorBodyInput;
    body.value = `${body.value.trimEnd()}${body.value.trim() ? "\n\n" : ""}![${alt}](${result.path})`;
    updatePreview();
    // 画像は GitHub へコミットされ、GitHub Pages への反映後に表示される（プレビューは反映まで空の場合がある）
    setImageStatus("画像を保存し、本文の末尾に挿入しました（表示はサイトへの反映後）。");
  };

  const dropzone = els.notesEditorImageDropzone;
  dropzone.addEventListener("click", () => els.notesEditorImageFileInput.click());
  els.notesEditorImageFileInput.addEventListener("click", (e) => e.stopPropagation()); // dropzone 内の input の click が二重に伝わらないように
  els.notesEditorImageFileInput.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) handleImageFile(file);
    e.target.value = ""; // 同じファイルを連続選択した場合も change が発火するようにする
  });
  dropzone.addEventListener("dragover", (e) => {
    e.preventDefault();
    dropzone.classList.add("is-dragover");
  });
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("is-dragover"));
  dropzone.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("is-dragover");
    const file = e.dataTransfer?.files && e.dataTransfer.files[0];
    if (file) handleImageFile(file);
  });
  // クリップボードからの貼り付け（枠をクリックしてフォーカスした状態で Ctrl+V / ⌘+V）
  dropzone.addEventListener("paste", (e) => {
    for (const item of e.clipboardData?.items ?? []) {
      if (item.type && item.type.startsWith("image/")) {
        e.preventDefault();
        const file = item.getAsFile();
        if (file) handleImageFile(file);
        break;
      }
    }
  });

  els.notesEditorBodyInput.addEventListener("input", updatePreview);
  els.notesEditorMajorInput.addEventListener("input", populateDatalists);
  els.notesEditorCloseBtn.addEventListener("click", close);
  els.notesEditorCancelBtn.addEventListener("click", close);
  els.notesEditorBackdrop.addEventListener("click", close);
  els.notesEditorSaveBtn.addEventListener("click", save);
  els.notesEditorDeleteBtn.addEventListener("click", remove);

  return { open };
}
