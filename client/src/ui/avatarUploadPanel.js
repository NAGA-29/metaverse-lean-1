/**
 * Wires the avatar upload panel UI and delegates selected files to the caller.
 * @param {{onFilesSelected: (files: FileList, settings: {flipForward: boolean}) => Promise<void>, onFlipForwardChanged?: (isFlipped: boolean) => void}} options Panel callbacks.
 * @returns {void}
 */
export function initAvatarUploadPanel({ onFilesSelected, onFlipForwardChanged }) {
  const toggle = document.getElementById("avatar-settings-toggle");
  const panel = document.getElementById("avatar-upload-panel");
  const form = document.getElementById("avatar-upload-form");
  const input = document.getElementById("avatar-file-input");
  const flipForwardInput = document.getElementById("avatar-flip-forward");
  const status = document.getElementById("avatar-upload-status");

  toggle.addEventListener("click", (event) => {
    event.stopPropagation();
    // 3D画面側のクリック処理に伝播させず、設定パネルだけを開閉する。
    const isOpen = panel.hidden;
    panel.hidden = !isOpen;
    toggle.setAttribute("aria-expanded", String(isOpen));
  });

  panel.addEventListener("click", (event) => {
    event.stopPropagation();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const files = input.files;
    if (!files || files.length === 0) {
      status.textContent = "ファイルを選択してください。";
      return;
    }

    // GLTFはテクスチャ等の関連ファイルを含むため、FileList全体を呼び出し元へ渡す。
    status.textContent = "読み込み中...";

    try {
      await onFilesSelected(files, { flipForward: flipForwardInput.checked });
      status.textContent = `${files[0].name} を適用しました。`;
      input.value = "";
    } catch (error) {
      console.error("Failed to load avatar model:", error);
      status.textContent = error instanceof Error
        ? error.message
        : "読み込みに失敗しました。";
    }
  });

  flipForwardInput.addEventListener("change", () => {
    onFlipForwardChanged?.(flipForwardInput.checked);
  });
}
