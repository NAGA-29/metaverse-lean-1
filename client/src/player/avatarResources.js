/**
 * Disposes a material and any texture properties it owns.
 * @param {THREE.Material | null | undefined} material Material to dispose.
 * @returns {void}
 */
export function disposeMaterial(material) {
  if (!material) return;

  // material.dispose()だけではテクスチャが残るため、参照されているTextureも破棄する。
  for (const value of Object.values(material)) {
    if (value && value.isTexture) {
      value.dispose();
    }
  }

  material.dispose();
}

/**
 * Disposes geometries, materials, and textures under an Object3D subtree.
 * @param {THREE.Object3D} object Root object to traverse.
 * @returns {void}
 */
export function disposeObject3D(object) {
  object.traverse((child) => {
    // アバター差し替え時にgeometry/materialを解放し、GPUメモリの増加を防ぐ。
    if (child.geometry && typeof child.geometry.dispose === "function") {
      child.geometry.dispose();
    }

    if (!child.material) return;

    if (Array.isArray(child.material)) {
      child.material.forEach(disposeMaterial);
    } else {
      disposeMaterial(child.material);
    }
  });
}
