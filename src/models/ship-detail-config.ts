export type ShipModelQuality = "standard" | "high" | "ultra" | "epic";

export interface ShipDetailProfile {
  readonly quality: ShipModelQuality;
  readonly hullSubdivX: 1 | 2 | 3 | 4;
  readonly hullSubdivSection: 1 | 2 | 3 | 4;
  readonly textureResolution: 256 | 512 | 1024 | 2048;
  readonly textureAnisotropy: 4 | 8 | 16;
  readonly cylinderSegments: number;
  readonly radialSegments: 8 | 16 | 24 | 36;
  readonly microSegments: number;
  readonly latticeDetailLevel: 0 | 1 | 2 | 3;
  readonly includeHullFurniture: boolean;
  readonly includeRecessedWindows: boolean;
  readonly includeEpicMicroDetails: boolean;
}

export const SHIP_DETAIL_PROFILES: Record<ShipModelQuality, ShipDetailProfile> = {
  standard: {
    quality: "standard",
    hullSubdivX: 1,
    hullSubdivSection: 1,
    textureResolution: 256,
    textureAnisotropy: 4,
    cylinderSegments: 8,
    radialSegments: 8,
    microSegments: 6,
    latticeDetailLevel: 0,
    includeHullFurniture: false,
    includeRecessedWindows: false,
    includeEpicMicroDetails: false,
  },
  high: {
    quality: "high",
    hullSubdivX: 2,
    hullSubdivSection: 2,
    textureResolution: 512,
    textureAnisotropy: 8,
    cylinderSegments: 16,
    radialSegments: 16,
    microSegments: 8,
    latticeDetailLevel: 1,
    includeHullFurniture: false,
    includeRecessedWindows: false,
    includeEpicMicroDetails: false,
  },
  ultra: {
    quality: "ultra",
    hullSubdivX: 3,
    hullSubdivSection: 3,
    textureResolution: 1024,
    textureAnisotropy: 8,
    cylinderSegments: 24,
    radialSegments: 24,
    microSegments: 12,
    latticeDetailLevel: 2,
    includeHullFurniture: true,
    includeRecessedWindows: true,
    includeEpicMicroDetails: false,
  },
  epic: {
    quality: "epic",
    hullSubdivX: 4,
    hullSubdivSection: 4,
    textureResolution: 2048,
    textureAnisotropy: 16,
    cylinderSegments: 36,
    radialSegments: 36,
    microSegments: 16,
    latticeDetailLevel: 3,
    includeHullFurniture: true,
    includeRecessedWindows: true,
    includeEpicMicroDetails: true,
  },
};

let activeShipModelQuality: ShipModelQuality = "ultra";

export function setActiveShipModelQuality(quality: ShipModelQuality): void {
  activeShipModelQuality = quality;
}

export function getActiveShipModelQuality(): ShipModelQuality {
  return activeShipModelQuality;
}

export function getShipDetailProfile(quality?: ShipModelQuality): ShipDetailProfile {
  return SHIP_DETAIL_PROFILES[quality ?? activeShipModelQuality];
}

export function graphicsTierToShipQuality(tier: string): ShipModelQuality {
  if (tier === "webgpu-epic" || tier === "epic") return "epic";
  if (tier === "webgpu-ultra" || tier === "ultra") return "ultra";
  if (tier === "high-quality" || tier === "high") return "high";
  return "standard";
}
