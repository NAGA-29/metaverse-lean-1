import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const AVATAR_TARGET_HEIGHT = 1.8;
const AVATAR_FOOT_Y = -0.85;
const AVATAR_PAYLOAD_VERSION = 1;

/**
 * Reads a File as an ArrayBuffer.
 * @param {File} file File to read.
 * @returns {Promise<ArrayBuffer | string | null>} FileReader result.
 */
function readFileAsArrayBuffer(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Reads a File as text.
 * @param {File} file File to read.
 * @returns {Promise<string | ArrayBuffer | null>} FileReader result.
 */
function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsText(file);
  });
}

/**
 * Reads a File as a Data URL for WebSocket transport.
 * @param {File} file File to read.
 * @returns {Promise<string | ArrayBuffer | null>} FileReader result.
 */
function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(reader.result));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsDataURL(file);
  });
}

/**
 * Wraps GLTFLoader.parse in a Promise.
 * @param {GLTFLoader} loader Loader instance.
 * @param {string | ArrayBuffer} data GLB binary or GLTF text.
 * @param {string} resourcePath Base path for external resources.
 * @returns {Promise<import("three/addons/loaders/GLTFLoader.js").GLTF>} Parsed GLTF result.
 */
function parseGltf(loader, data, resourcePath) {
  return new Promise((resolve, reject) => {
    loader.parse(data, resourcePath, resolve, reject);
  });
}

/**
 * Converts a Data URL back into a Blob.
 * @param {string} dataUrl Data URL to fetch.
 * @returns {Promise<Blob>} Decoded blob.
 */
async function dataUrlToBlob(dataUrl) {
  const response = await fetch(dataUrl);
  return response.blob();
}

/**
 * Scales and recenters an avatar model to match the player body.
 * @param {THREE.Object3D} model Avatar model root.
 * @returns {void}
 * @throws {Error} When the model has no measurable height.
 */
function normalizeAvatarModel(model) {
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());

  if (!Number.isFinite(size.y) || size.y <= 0) {
    throw new Error("モデルのサイズを読み取れませんでした。");
  }

  // モデルごとのスケール差を吸収し、プレイヤーの当たり判定と高さを合わせる。
  const scale = AVATAR_TARGET_HEIGHT / size.y;
  model.scale.multiplyScalar(scale);
  model.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(model);
  const center = scaledBox.getCenter(new THREE.Vector3());
  const minY = scaledBox.min.y;

  // 原点を足元付近に揃えることで、物理ボディの位置と表示位置を同期しやすくする。
  model.position.x -= center.x;
  model.position.z -= center.z;
  model.position.y += AVATAR_FOOT_Y - minY;
}

/**
 * Enables mesh rendering options and normalizes model placement.
 * @param {THREE.Object3D} model Avatar model root.
 * @returns {void}
 */
function prepareAvatarModel(model) {
  model.traverse((child) => {
    if (child.isMesh) {
      child.castShadow = true;
      child.receiveShadow = true;
      child.frustumCulled = false;
    }
  });

  normalizeAvatarModel(model);
}

/**
 * Loads an avatar model from a single file.
 * @param {File} file GLB or GLTF file.
 * @returns {Promise<{object: THREE.Object3D, animations: Array}>} Loaded avatar object and animations.
 */
export async function loadAvatarModelFromFile(file) {
  return loadAvatarModelFromFiles([file]);
}

/**
 * Loads an avatar model from a FileList or array of files.
 * @param {FileList | File[]} fileList Files selected by the user.
 * @returns {Promise<{object: THREE.Object3D, animations: Array}>} Loaded avatar object and animations.
 */
export async function loadAvatarModelFromFiles(fileList) {
  const files = Array.from(fileList);
  const rootFile = files.find((file) => {
    const extension = file.name.split(".").pop()?.toLowerCase();
    return extension === "glb" || extension === "gltf";
  });

  if (!rootFile) {
    throw new Error("GLBまたはGLTFファイルを選択してください。");
  }

  const extension = rootFile.name.split(".").pop()?.toLowerCase();

  if (extension !== "glb" && extension !== "gltf") {
    throw new Error("GLBまたはGLTFファイルを選択してください。");
  }

  return loadAvatarModelFromFileEntries(
    files.map((file) => ({
      name: file.name,
      relativePath: file.webkitRelativePath || file.name,
      type: file.type,
      file,
    }))
  );
}

/**
 * Loads an avatar model from normalized file entries.
 * @param {Array<{name: string, relativePath: string, type?: string, file?: File, dataUrl?: string}>} entries Model and resource entries.
 * @returns {Promise<{object: THREE.Object3D, animations: Array}>} Loaded avatar object and animations.
 */
async function loadAvatarModelFromFileEntries(entries) {
  const rootEntry = entries.find((entry) => {
    const extension = entry.name.split(".").pop()?.toLowerCase();
    return extension === "glb" || extension === "gltf";
  });

  if (!rootEntry) {
    throw new Error("GLBまたはGLTFファイルを選択してください。");
  }

  const extension = rootEntry.name.split(".").pop()?.toLowerCase();
  const objectUrls = new Map();
  const manager = new THREE.LoadingManager();
  const loader = new GLTFLoader(manager);

  // GLTFが参照するテクスチャやbinファイルを、選択されたFile/受信payloadから解決する。
  for (const entry of entries) {
    const blob = entry.file || await dataUrlToBlob(entry.dataUrl);
    const url = URL.createObjectURL(blob);
    objectUrls.set(entry.name, url);
    objectUrls.set(entry.relativePath || entry.name, url);
  }

  manager.setURLModifier((url) => {
    const cleanUrl = decodeURIComponent(url).split(/[?#]/)[0];
    const fileName = cleanUrl.split("/").pop();
    // 相対パスとファイル名の両方で引けるようにして、フォルダ選択と単体選択を両対応にする。
    return objectUrls.get(cleanUrl) || objectUrls.get(fileName) || url;
  });

  try {
    const data = extension === "glb"
      ? rootEntry.file
        ? await readFileAsArrayBuffer(rootEntry.file)
        : await (await dataUrlToBlob(rootEntry.dataUrl)).arrayBuffer()
      : rootEntry.file
        ? await readFileAsText(rootEntry.file)
        : await (await dataUrlToBlob(rootEntry.dataUrl)).text();
    const gltf = await parseGltf(loader, data, "");
    const model = gltf.scene || gltf.scenes?.[0];

    if (!model) {
      throw new Error("GLTF内にシーンが見つかりませんでした。");
    }

    prepareAvatarModel(model);

    return {
      object: model,
      animations: gltf.animations || [],
    };
  } finally {
    // 一時URLを残すとアバター差し替えのたびにメモリが増えるため必ず破棄する。
    for (const url of new Set(objectUrls.values())) {
      URL.revokeObjectURL(url);
    }
  }
}

/**
 * Creates a serializable avatar payload from selected files.
 * @param {FileList | File[]} fileList Files selected by the user.
 * @param {{flipForward?: boolean}} [settings={}] Avatar display settings.
 * @returns {Promise<{version: number, root: string, files: Array}>} Payload suitable for WebSocket transfer.
 */
export async function createAvatarPayloadFromFiles(fileList, settings = {}) {
  const files = Array.from(fileList);
  const rootFile = files.find((file) => {
    const extension = file.name.split(".").pop()?.toLowerCase();
    return extension === "glb" || extension === "gltf";
  });

  if (!rootFile) {
    throw new Error("GLBまたはGLTFファイルを選択してください。");
  }

  return {
    version: AVATAR_PAYLOAD_VERSION,
    root: rootFile.webkitRelativePath || rootFile.name,
    settings: {
      flipForward: Boolean(settings.flipForward),
    },
    // WebSocketで共有できるよう、モデル関連ファイルをData URLとしてまとめる。
    files: await Promise.all(files.map(async (file) => ({
      name: file.name,
      relativePath: file.webkitRelativePath || file.name,
      type: file.type,
      size: file.size,
      dataUrl: await readFileAsDataUrl(file),
    }))),
  };
}

/**
 * Loads an avatar model from a serialized payload received over the network.
 * @param {{version: number, files: Array}} payload Serialized avatar payload.
 * @returns {Promise<{object: THREE.Object3D, animations: Array}>} Loaded avatar object and animations.
 */
export async function loadAvatarModelFromPayload(payload) {
  if (!payload || payload.version !== AVATAR_PAYLOAD_VERSION || !Array.isArray(payload.files)) {
    throw new Error("アバターデータを読み込めませんでした。");
  }

  return loadAvatarModelFromFileEntries(payload.files);
}
