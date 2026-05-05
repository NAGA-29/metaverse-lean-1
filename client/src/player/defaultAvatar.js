import * as THREE from "three";

const HEAD_SIZE = 0.5;

/**
 * Creates the built-in translucent avatar used before a custom model is selected.
 * @returns {THREE.Group} Avatar group containing body, head, and face meshes.
 */
export function createDefaultLocalAvatar() {
  const group = new THREE.Group();

  // カスタムアバター未設定時の代替表示。半透明にして一人称視点でも邪魔になりにくくする。
  const bodyGeo = new THREE.BoxGeometry(0.6, 1.8, 0.6);
  const bodyMat = new THREE.MeshLambertMaterial({
    color: 0x6699ff,
    transparent: true,
    opacity: 0.5,
  });
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  group.add(body);

  const headGeo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
  const headMat = new THREE.MeshLambertMaterial({
    color: 0x88aaff,
    transparent: true,
    opacity: 0.5,
  });
  const head = new THREE.Mesh(headGeo, headMat);
  head.position.y = 1.15;
  group.add(head);

  const faceGeo = new THREE.PlaneGeometry(0.26, 0.18);
  const faceMat = new THREE.MeshBasicMaterial({
    color: 0x66ffcc,
    transparent: true,
    opacity: 0.9,
  });
  const face = new THREE.Mesh(faceGeo, faceMat);
  // 頭部の前面より少しだけ外へ出し、Z-fightingでちらつかないようにする。
  face.position.set(0, 1.15, HEAD_SIZE / 2 + 0.001);
  group.add(face);

  return group;
}
