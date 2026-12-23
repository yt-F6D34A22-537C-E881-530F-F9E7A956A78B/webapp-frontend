// ============================================================
// 相場ノート：画像の前処理（2026-12 追加。学びの棚の js/review.js の processImageFile を移設）
// ・選択・貼り付けされた画像を、保存前にブラウザ内で軽量化する。
// ・保存先は assets/notes/（POST /notes/image）。base64 を JSON に埋め込む旧方式は廃止した。
// ============================================================

const IMAGE_MAX_DIMENSION = 1600; // 縮小後の最大の辺（px）
const IMAGE_JPEG_QUALITY = 0.85;
// main.py の NOTES_IMAGE_MAX_BYTES と同じ値（二重管理）。超える場合は保存前に弾く。
export const IMAGE_MAX_BYTES = 2 * 1024 * 1024;

// File/Blob → data:URL（無加工）
function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error("読み込みに失敗しました"));
    reader.readAsDataURL(file);
  });
}

// data:URL → HTMLImageElement（サイズ取得・Canvas描画用）
function loadImageFromDataUrl(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("画像の読み込みに失敗しました"));
    img.src = dataUrl;
  });
}

// 必要に応じて縮小・再エンコードした data:URL を返す。
// GIF はアニメーションが壊れるため無加工。PNG は透過保持のため縮小のみ（形式は変えない）。
// それ以外（主に写真）は JPEG へ再エンコードして軽量化する。
async function processImageFile(file) {
  const originalDataUrl = await readFileAsDataUrl(file);
  if (file.type === "image/gif") return originalDataUrl;

  const img = await loadImageFromDataUrl(originalDataUrl);
  const needsResize = img.width > IMAGE_MAX_DIMENSION || img.height > IMAGE_MAX_DIMENSION;
  if (file.type === "image/png" && !needsResize) return originalDataUrl;

  const scale = needsResize ? IMAGE_MAX_DIMENSION / Math.max(img.width, img.height) : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);

  return file.type === "image/png"
    ? canvas.toDataURL("image/png")
    : canvas.toDataURL("image/jpeg", IMAGE_JPEG_QUALITY);
}

/**
 * 画像ファイルを軽量化し、POST /notes/image に渡す形（{ mime, dataBase64, bytes }）にする。
 * 許可する形式は png / jpeg / gif のみ（webp 等は JPEG へ変換されるため通る）。
 */
export async function prepareImageForUpload(file) {
  const dataUrl = await processImageFile(file);
  const match = /^data:(image\/(?:png|jpeg|gif));base64,(.+)$/.exec(dataUrl);
  if (!match) throw new Error("この形式の画像は扱えません");
  const [, mime, dataBase64] = match;
  const bytes = Math.floor((dataBase64.length * 3) / 4);
  return { mime, dataBase64, bytes };
}
