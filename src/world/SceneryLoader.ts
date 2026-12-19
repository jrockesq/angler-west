import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export interface PropTransform {
  x: number;
  y: number;
  z: number;
  rotY: number;
  scale: number;
}

export interface NormalizedMeshPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
}

const loader = new GLTFLoader();
const dummy = new THREE.Object3D();

/**
 * Loads a GLB file, normalizes its combined bounding box so bottom center rests at Y = 0,
 * and scales all child mesh geometries uniformly so the model stands at `targetBaseHeight`.
 */
export async function loadNormalizedGlb(
  url: string,
  targetBaseHeight: number
): Promise<NormalizedMeshPart[] | null> {
  try {
    const gltf = await loader.loadAsync(url);
    gltf.scene.updateMatrixWorld(true);

    const box = new THREE.Box3().setFromObject(gltf.scene);
    if (box.isEmpty()) return null;

    const rawHeight = Math.max(0.05, box.max.y - box.min.y);
    const unitScale = targetBaseHeight / rawHeight;
    const centerX = (box.min.x + box.max.x) * 0.5;
    const centerZ = (box.min.z + box.max.z) * 0.5;
    const baseYOffset = -box.min.y;

    const parts: NormalizedMeshPart[] = [];
    gltf.scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const geo = obj.geometry.clone();
      geo.applyMatrix4(obj.matrixWorld);
      geo.translate(-centerX, baseYOffset, -centerZ);
      geo.scale(unitScale, unitScale, unitScale);
      geo.computeBoundingSphere();

      parts.push({
        geometry: geo,
        material: obj.material,
      });
    });

    return parts.length > 0 ? parts : null;
  } catch {
    return null;
  }
}

/**
 * Batches all transforms for a normalized GLB into one InstancedMesh per child mesh/material.
 */
export function createInstancedGroup(
  parts: NormalizedMeshPart[],
  transforms: PropTransform[],
  castShadow: boolean
): THREE.Group {
  const group = new THREE.Group();
  const count = transforms.length;
  if (count === 0) return group;

  for (const part of parts) {
    const inst = new THREE.InstancedMesh(part.geometry, part.material, count);
    inst.castShadow = castShadow;
    inst.receiveShadow = true;

    for (let i = 0; i < count; i++) {
      const tr = transforms[i];
      dummy.position.set(tr.x, tr.y, tr.z);
      dummy.rotation.set(0, tr.rotY, 0);
      dummy.scale.setScalar(tr.scale);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    }

    inst.instanceMatrix.needsUpdate = true;
    inst.computeBoundingSphere();
    group.add(inst);
  }

  return group;
}
