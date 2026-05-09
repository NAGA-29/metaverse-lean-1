const MAX_MESSAGES = 50;
const MESSAGE_FADE_AFTER_MS = 8000;
const MESSAGE_FADE_DURATION_MS = 600;
const MAX_TEXT_LENGTH = 200;

let logEl = null;
let formEl = null;
let inputEl = null;
let toggleEl = null;
let onSend = null;
let getLocalUserId = () => null;

/**
 * Returns true when the chat input is the focused element.
 * @returns {boolean} Whether keyboard input should be routed to chat instead of gameplay.
 */
export function isChatInputActive() {
  return inputEl != null && document.activeElement === inputEl;
}

/**
 * Initializes the chat UI, hooking up the toggle button, form, and global hotkey.
 * @param {object} options Setup callbacks.
 * @param {(text: string) => void} options.onSend Sends a chat message to the server.
 * @param {() => string | null} options.getLocalUserId Returns the local player's id for self-styling.
 * @param {boolean} [options.isMobile=false] Whether to show the on-screen toggle button.
 * @returns {void}
 */
export function initChat({ onSend: onSendCb, getLocalUserId: getLocalIdCb, isMobile = false }) {
  onSend = onSendCb;
  getLocalUserId = getLocalIdCb;
  logEl = document.getElementById("chat-log");
  formEl = document.getElementById("chat-form");
  inputEl = document.getElementById("chat-input");
  toggleEl = document.getElementById("chat-toggle");

  if (isMobile && toggleEl) {
    toggleEl.classList.add("is-visible");
  }

  formEl.addEventListener("submit", (e) => {
    e.preventDefault();
    submitInput();
  });

  inputEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      closeInput();
    }
  });

  toggleEl.addEventListener("click", (e) => {
    e.preventDefault();
    openInput();
  });

  window.addEventListener("keydown", (e) => {
    if (isChatInputActive()) return;
    if (e.repeat) return;
    if (!isOverlayHidden()) return;
    if (e.key !== "Enter" && e.key !== "t" && e.key !== "T") return;
    const focused = e.target instanceof Element ? e.target : document.activeElement;
    if (isInteractiveOrEditable(focused)) return;
    e.preventDefault();
    openInput();
  });
}

/**
 * Appends an incoming chat message to the log and schedules its fade-out.
 * @param {{userId: string, text: string, timestamp?: number}} msg Chat payload from the server.
 * @returns {void}
 */
export function appendChatMessage(msg) {
  if (!logEl) return;
  if (!msg || typeof msg.text !== "string" || typeof msg.userId !== "string") return;

  const text = msg.text.slice(0, MAX_TEXT_LENGTH);
  if (!text) return;

  const item = document.createElement("div");
  item.className = "chat-message";
  if (msg.userId === getLocalUserId()) {
    item.classList.add("is-self");
  }

  const name = document.createElement("span");
  name.className = "chat-name";
  name.textContent = msg.userId.slice(0, 4);

  const body = document.createElement("span");
  body.className = "chat-text";
  body.textContent = text;

  item.appendChild(name);
  item.appendChild(body);
  logEl.appendChild(item);

  // 履歴が増えすぎてDOMが肥大化しないよう、古いメッセージから捨てる。
  while (logEl.children.length > MAX_MESSAGES) {
    logEl.removeChild(logEl.firstChild);
  }

  setTimeout(() => {
    item.classList.add("is-fading");
  }, MESSAGE_FADE_AFTER_MS);
  setTimeout(() => {
    item.remove();
  }, MESSAGE_FADE_AFTER_MS + MESSAGE_FADE_DURATION_MS);
}

/**
 * Opens the chat input and releases pointer lock so the user can type.
 * @returns {void}
 */
function openInput() {
  if (!formEl || !inputEl) return;
  formEl.classList.add("is-open");
  if (document.exitPointerLock) {
    document.exitPointerLock();
  }
  inputEl.focus();
}

/**
 * Hides the chat input and clears its current text.
 * @returns {void}
 */
function closeInput() {
  if (!formEl || !inputEl) return;
  inputEl.value = "";
  formEl.classList.remove("is-open");
  inputEl.blur();
}

/**
 * Sends the current input text and closes the input.
 * @returns {void}
 */
function submitInput() {
  if (!inputEl) return;
  const text = inputEl.value.trim();
  if (text) {
    onSend?.(text.slice(0, MAX_TEXT_LENGTH));
  }
  closeInput();
}

/**
 * Returns true when the start overlay is dismissed and gameplay is active.
 * @returns {boolean} Whether chat hotkeys should respond.
 */
function isOverlayHidden() {
  const overlay = document.getElementById("overlay");
  return !!overlay && overlay.style.display === "none";
}

function isInteractiveOrEditable(el) {
  if (!(el instanceof Element)) return false;
  if (el.matches("input, textarea, select, button")) return true;
  if (el.isContentEditable) return true;
  const role = el.getAttribute("role");
  return /^(button|checkbox|combobox|listbox|menuitem|option|radio|searchbox|slider|spinbutton|switch|tab|textbox|treeitem)$/.test(role ?? "");
}
