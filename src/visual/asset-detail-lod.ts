import * as THREE from "three";

export type AssetDetailQuality = "low" | "high" | "ultra" | "epic";

export interface AssetDetailLodRegistration {
  nearDistance: number;
  mediumDistance: number;
  high: readonly THREE.Object3D[];
  epic?: readonly THREE.Object3D[];
  medium?: readonly THREE.Object3D[];
  low?: readonly THREE.Object3D[];
  persistentUntilMedium?: readonly THREE.Object3D[];
  exclusiveTiers?: boolean;
  qualityAware?: boolean;
}

export function registerAssetDetailLod(root: THREE.Object3D, registration: AssetDetailLodRegistration) {
  root.userData.assetDetailLod = registration;
}

const scratchWorldPosition = new THREE.Vector3();

export function updateRegisteredAssetDetailLods(
  root: THREE.Object3D,
  cameraPosition: THREE.Vector3,
  quality: AssetDetailQuality = "ultra",
  distanceMultiplier = 1,
) {
  const safeMult = Math.max(0.25, distanceMultiplier);
  root.traverse((object) => {
    const registration = object.userData.assetDetailLod as AssetDetailLodRegistration | undefined;
    if (!registration) return;
    object.getWorldPosition(scratchWorldPosition);
    const distance = scratchWorldPosition.distanceTo(cameraPosition) / safeMult;
    let highVisible = distance < registration.nearDistance;
    let epicVisible = false;
    let mediumVisible = registration.exclusiveTiers
      ? distance >= registration.nearDistance && distance < registration.mediumDistance
      : distance < registration.mediumDistance;
    let lowVisible = distance >= registration.mediumDistance;
    if (registration.qualityAware) {
      if (quality === "low") {
        highVisible = false;
        epicVisible = false;
        mediumVisible = false;
        lowVisible = true;
      } else if (quality === "high") {
        highVisible = false;
        epicVisible = false;
        mediumVisible = distance < registration.mediumDistance;
        lowVisible = !mediumVisible;
      } else if (quality === "epic") {
        highVisible = distance < registration.nearDistance;
        epicVisible = highVisible;
        mediumVisible = registration.exclusiveTiers
          ? distance >= registration.nearDistance && distance < registration.mediumDistance
          : distance < registration.mediumDistance;
        lowVisible = distance >= registration.mediumDistance;
      }
    } else if (quality === "epic") {
      epicVisible = highVisible;
    }
    registration.high.forEach((detail) => { detail.visible = highVisible; });
    registration.epic?.forEach((detail) => { detail.visible = epicVisible; });
    registration.medium?.forEach((detail) => { detail.visible = mediumVisible; });
    registration.low?.forEach((detail) => { detail.visible = lowVisible; });
    registration.persistentUntilMedium?.forEach((detail) => { detail.visible = !lowVisible; });
  });
}
