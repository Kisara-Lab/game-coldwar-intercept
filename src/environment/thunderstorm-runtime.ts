import * as THREE from "three";

export interface ThunderstormState {
  active: boolean;
  flashIntensity: number;
  radarClutterSpike: number;
  irAttenuation: number;
  struckThisFrame: boolean;
}

/**
 * Reusable 3D thunderstorm overlay (slanted rain streaks + branching lightning
 * bolt + brief flash illumination). Activates when local turbulence >= 0.55.
 */
export class ThunderstormRuntime {
  private readonly group = new THREE.Group();
  private readonly rainLines: THREE.LineSegments;
  private readonly rainPositions: Float32Array;
  private readonly boltLine: THREE.Line;
  private readonly flashLight: THREE.PointLight;
  private readonly dropCount = 360;
  private flashRemaining = 0;
  private nextStrikeAt = 4.5;
  private active = false;

  constructor(scene: THREE.Scene) {
    this.group.name = "thunderstorm-fx";

    this.rainPositions = new Float32Array(this.dropCount * 6);
    for (let i = 0; i < this.dropCount; i++) {
      const x = (Math.random() - 0.5) * 260;
      const y = Math.random() * 110;
      const z = (Math.random() - 0.5) * 260;
      this.setDrop(i, x, y, z);
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute("position", new THREE.BufferAttribute(this.rainPositions, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xaad4ec,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, rainMat);
    this.rainLines.frustumCulled = false;

    const boltGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 120, 0),
      new THREE.Vector3(0, 0, 0),
    ]);
    const boltMat = new THREE.LineBasicMaterial({
      color: 0xdff4ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.boltLine = new THREE.Line(boltGeo, boltMat);
    this.boltLine.visible = false;

    this.flashLight = new THREE.PointLight(0xd2ebff, 0, 900, 1.2);
    this.flashLight.position.set(0, 140, 0);

    this.group.add(this.rainLines, this.boltLine, this.flashLight);
    this.group.visible = false;
    scene.add(this.group);
  }

  private setDrop(i: number, x: number, y: number, z: number): void {
    const idx = i * 6;
    this.rainPositions[idx] = x;
    this.rainPositions[idx + 1] = y;
    this.rainPositions[idx + 2] = z;
    this.rainPositions[idx + 3] = x - 1.6;
    this.rainPositions[idx + 4] = y - 6.8;
    this.rainPositions[idx + 5] = z + 0.9;
  }

  private rebuildBolt(originX: number, originZ: number): void {
    const pts: THREE.Vector3[] = [];
    const segs = 10;
    let cx = originX;
    let cz = originZ;
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const y = 135 * (1 - t);
      if (i > 0 && i < segs) {
        cx += (Math.random() - 0.5) * 18;
        cz += (Math.random() - 0.5) * 18;
      }
      pts.push(new THREE.Vector3(cx, y, cz));
    }
    this.boltLine.geometry.dispose();
    this.boltLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    this.flashLight.position.set(originX, 110, originZ);
  }

  update(
    dt: number,
    elapsed: number,
    turbulence: number,
    focus: THREE.Vector3,
    onThunder?: () => void,
  ): ThunderstormState {
    const isStorm = turbulence >= 0.55;
    this.active = isStorm;
    this.group.visible = isStorm;
    if (!isStorm) {
      this.flashRemaining = 0;
      this.flashLight.intensity = 0;
      this.boltLine.visible = false;
      return { active: false, flashIntensity: 0, radarClutterSpike: 0, irAttenuation: 0, struckThisFrame: false };
    }

    const strength = Math.min(1, (turbulence - 0.55) / 0.45);
    this.rainLines.position.set(focus.x, 0, focus.z);
    const fall = 95 * dt;
    for (let i = 0; i < this.dropCount; i++) {
      const idx = i * 6;
      let x = this.rainPositions[idx] - 18 * dt;
      let y = this.rainPositions[idx + 1] - fall;
      let z = this.rainPositions[idx + 2] + 9 * dt;
      if (y < 0) {
        y = 95 + Math.random() * 25;
        x = (Math.random() - 0.5) * 260;
        z = (Math.random() - 0.5) * 260;
      }
      this.setDrop(i, x, y, z);
    }
    (this.rainLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    let struckThisFrame = false;
    if (elapsed >= this.nextStrikeAt) {
      struckThisFrame = true;
      this.flashRemaining = 0.28;
      this.nextStrikeAt = elapsed + 5.5 + (1 - strength) * 7 + Math.random() * 4;
      const bx = focus.x + (Math.random() - 0.5) * 280;
      const bz = focus.z + (Math.random() - 0.5) * 280;
      this.rebuildBolt(bx, bz);
      onThunder?.();
    }

    let flashIntensity = 0;
    if (this.flashRemaining > 0) {
      this.flashRemaining = Math.max(0, this.flashRemaining - dt);
      flashIntensity = this.flashRemaining / 0.28;
      this.boltLine.visible = flashIntensity > 0.25;
      (this.boltLine.material as THREE.LineBasicMaterial).opacity = Math.min(1, flashIntensity * 1.4);
      this.flashLight.intensity = 18 * flashIntensity;
    } else {
      this.boltLine.visible = false;
      this.flashLight.intensity = 0;
    }

    return {
      active: true,
      flashIntensity,
      radarClutterSpike: strength * 0.22 + flashIntensity * 0.45,
      irAttenuation: 0.28 + strength * 0.34,
      struckThisFrame,
    };
  }

  isActive(): boolean {
    return this.active;
  }

  dispose(): void {
    this.rainLines.geometry.dispose();
    (this.rainLines.material as THREE.Material).dispose();
    this.boltLine.geometry.dispose();
    (this.boltLine.material as THREE.Material).dispose();
    this.group.parent?.remove(this.group);
  }
}
