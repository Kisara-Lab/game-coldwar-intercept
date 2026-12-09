import * as THREE from "three";
import type { EnemyType } from "../threats/catalog";
import { radarHorizonWorldUnits, radarCrossSectionFactor } from "../radar/model.js";
import type {
  EnemyPlatformDefinition,
  EnemyPlatformInstance,
  EnemyPlatformModelSlots,
  PlatformLaunchReservation,
  PlatformDamageControlEvent,
  PlatformWeaponHardpoint,
} from "./types";
import { assessPlatformIncomingTracks } from "./defense";
import { observePassive } from "../sensors/passive-runtime";
import type { CombatEntity } from "../combat-entity";

function modelSlots(model: THREE.Group) {
  return model.userData.platformSlots as EnemyPlatformModelSlots | undefined;
}

/** Unified radiation state for legacy surface platforms and passive ESM consumers. */
export function getEnemyPlatformEmissionState(platform: EnemyPlatformInstance) {
  const active = !platform.destroyed && platform.emconMode === "active";
  return {
    radarEmitting: active && (platform.subsystemHealth.get("air-search") ?? 100) > 5,
    communicationEmitting: !platform.destroyed && platform.emconMode !== "passive-only",
    jammerEmitting: !platform.destroyed && (platform.subsystemHealth.get("electronic-warfare") ?? 100) > 5,
    emissionStrength: active ? 0.72 : platform.emconMode === "emcon" ? 0.12 : 0.04,
  } as const;
}

function validateModelSlots(
  definition: EnemyPlatformDefinition,
  slots: EnemyPlatformModelSlots,
) {
  const hardpointIds = new Set<string>();
  for (const hardpoint of slots.weaponHardpoints) {
    if (hardpointIds.has(hardpoint.id))
      throw new Error(`${definition.id}: duplicate hardpoint ${hardpoint.id}`);
    hardpointIds.add(hardpoint.id);
    if (!definition.weaponSlots.some((slot) => slot.id === hardpoint.slotId))
      throw new Error(
        `${definition.id}: hardpoint ${hardpoint.id} references unknown slot ${hardpoint.slotId}`,
      );
  }
  for (const slot of definition.weaponSlots) {
    const fireControlSensor = definition.sensorSlots.find(
      (sensor) => sensor.id === slot.fireControlSensorId,
    );
    if (!fireControlSensor || fireControlSensor.role !== "fire-control")
      throw new Error(
        `${definition.id}: ${slot.id} needs a fire-control sensor`,
      );
    const count = slots.weaponHardpoints.filter(
      (hardpoint) => hardpoint.slotId === slot.id,
    ).length;
    if (count !== slot.capacity)
      throw new Error(
        `${definition.id}: ${slot.id} declares ${slot.capacity} rounds but model exposes ${count}`,
      );
  }
  for (const sensor of definition.sensorSlots)
    if (!slots.sensorAnchors[sensor.anchorId])
      throw new Error(
        `${definition.id}: sensor ${sensor.id} is missing anchor ${sensor.anchorId}`,
      );
  if (
    definition.survivability.pointDefense.channels > 0 &&
    slots.pointDefenseMounts.length <
      definition.survivability.pointDefense.channels
  )
    throw new Error(
      `${definition.id}: point-defense channels exceed physical mounts`,
    );
  const pointDefenseMountIds = new Set<string>();
  for (const mount of slots.pointDefenseMounts) {
    if (pointDefenseMountIds.has(mount.id))
      throw new Error(
        `${definition.id}: duplicate point-defense mount ${mount.id}`,
      );
    pointDefenseMountIds.add(mount.id);
    if (
      !Number.isFinite(mount.sectorCenter) ||
      !Number.isFinite(mount.sectorHalfAngle) ||
      mount.sectorHalfAngle <= 0 ||
      mount.sectorHalfAngle > Math.PI ||
      !Number.isFinite(mount.traverseRate) ||
      mount.traverseRate <= 0 ||
      !Number.isFinite(mount.alignmentTolerance) ||
      mount.alignmentTolerance <= 0 ||
      mount.alignmentTolerance > mount.sectorHalfAngle
    )
      throw new Error(
        `${definition.id}: invalid firing sector for ${mount.id}`,
      );
  }
  const systemIds = new Set([
    ...definition.sensorSlots.map((sensor) => sensor.id),
    ...definition.weaponSlots.map((slot) => slot.id),
    "propulsion",
    "point-defense",
    "electronic-warfare",
    "electronic-support",
    "countermeasures",
    "damage-control",
  ]);
  const zones = definition.survivability.damageZones;
  if (!zones.length || zones.at(-1)?.minimumLongitudinalFraction !== -Infinity)
    throw new Error(`${definition.id}: damage zones must cover the aft limit`);
  for (let index = 0; index < zones.length; index++) {
    const zone = zones[index];
    if (
      index > 0 &&
      zone.minimumLongitudinalFraction >=
        zones[index - 1].minimumLongitudinalFraction
    )
      throw new Error(`${definition.id}: damage zones must run bow to stern`);
    for (const system of zone.systems)
      if (!systemIds.has(system))
        throw new Error(
          `${definition.id}: damage zone ${zone.label} references ${system}`,
        );
  }
}

export function instantiateEnemyPlatform(
  definition: EnemyPlatformDefinition,
  position: THREE.Vector3,
  heading: number,
) {
  const model = definition.buildModel();
  const slots = modelSlots(model);
  if (!slots) throw new Error(`${definition.id}: model has no platformSlots`);
  validateModelSlots(definition, slots);
  model.position.copy(position);
  model.rotation.y = heading;
  model.updateMatrixWorld(true);
  const instance: EnemyPlatformInstance = {
    definition,
    emissionState: {
      radarEmitting: definition.sensorSlots.some((sensor) => sensor.role !== "electronic-support"),
      communicationEmitting: true,
      jammerEmitting: false,
      emissionStrength: 0.72,
    },
    model,
    slots,
    hardpointState: new Map(
      slots.weaponHardpoints.map((hardpoint) => [hardpoint.id, "ready"]),
    ),
    sensorState: new Map(
      definition.sensorSlots.map((sensor) => [
        sensor.id,
        { nextUpdate: 0, quality: 0 },
      ]),
    ),
    weaponSlotNextLaunch: new Map(
      definition.weaponSlots.map((slot) => [slot.id, 0]),
    ),
    weaponSlotNextRelease: new Map(
      definition.weaponSlots.map((slot) => [slot.id, 0]),
    ),
    weaponTrackAge: new Map(definition.weaponSlots.map((slot) => [slot.id, 0])),
    weaponTrackReadyLogged: new Set(),
    hullIntegrity: definition.survivability.hull,
    subsystemHealth: new Map([
      ...definition.sensorSlots.map((sensor) => [sensor.id, 100] as const),
      ...definition.weaponSlots.map((slot) => [slot.id, 100] as const),
      ["propulsion", 100] as const,
      ["point-defense", 100] as const,
      ["electronic-warfare", 100] as const,
      ["electronic-support", 100] as const,
      ["countermeasures", 100] as const,
      ["damage-control", 100] as const,
    ]),
    incomingTracks: new Map(),
    defenseEngagements: new Map(),
    pointDefenseChannelReady: Array.from(
      { length: definition.survivability.pointDefense.channels },
      () => 0,
    ),
    pointDefenseEngagementsRemaining:
      definition.survivability.pointDefense.engagementCapacity,
    pointDefenseDepletedLogged: false,
    pointDefenseOfflineLogged: false,
    casualties: [],
    nextCasualtyId: 1,
    decoyRounds: definition.survivability.softKill.decoyRounds,
    nextDecoy: 0,
    velocity: new THREE.Vector3(),
    speedKnots: 0,
    desiredHeading: heading,
    commandedSpeedKnots: definition.mobility.patrolSpeedKnots,
    nextManeuverDecision: 0,
    maneuverMode: "patrol",
    targetTrack: {
      position: position.clone(),
      velocity: new THREE.Vector3(),
      quality: 0,
      uncertainty: Infinity,
      lastUpdate: -Infinity,
      valid: false,
      source: "none",
    },
    destroyed: false,
    emconMode: definition.defaultEmconMode ?? "active",
    passiveTracks: new Map(),
    nextPassiveScan: new Map(
      Object.entries(definition.passiveSensors ?? {}).filter((entry): entry is [string, NonNullable<typeof entry[1]>] => !!entry[1]).map(([id]) => [id, 0]),
    ),
  };
  return instance;
}

export function reservePlatformLaunches(
  platform: EnemyPlatformInstance,
  threat: EnemyType,
  requestedCount: number,
  firstLaunchAt: number,
  requestedInterval: number,
) {
  if (platform.destroyed) return [];
  const weaponSlot = platform.definition.weaponSlots.find((slot) =>
    slot.compatibleThreats.includes(threat),
  );
  if (!weaponSlot)
    throw new Error(
      `${platform.definition.id}: no launcher slot supports ${threat}`,
    );
  const availableHardpoints = platform.slots.weaponHardpoints.filter(
    (hardpoint) =>
      hardpoint.slotId === weaponSlot.id &&
      platform.hardpointState.get(hardpoint.id) === "ready",
  );
  const launcherHealth = THREE.MathUtils.clamp(
    (platform.subsystemHealth.get(weaponSlot.id) ?? 100) / 100,
    0,
    1,
  );
  const functionalCapacity =
    launcherHealth <= 0.05
      ? 0
      : Math.max(1, Math.ceil(weaponSlot.capacity * launcherHealth));
  const hardpoints =
    weaponSlot.salvoPattern === "alternate-groups"
      ? alternateHardpointGroups(availableHardpoints)
      : availableHardpoints;
  const count = Math.min(
    Math.max(0, requestedCount),
    hardpoints.length,
    functionalCapacity,
  );
  const interval = Math.max(weaponSlot.minimumInterval, requestedInterval);
  const slotStart = Math.max(
    firstLaunchAt,
    platform.weaponSlotNextLaunch.get(weaponSlot.id) ?? 0,
  );
  const reservations: PlatformLaunchReservation[] = [];
  for (let index = 0; index < count; index++) {
    const hardpoint = hardpoints[index];
    platform.hardpointState.set(hardpoint.id, "reserved");
    reservations.push({
      platform,
      hardpoint,
      weaponSlot,
      threat,
      launchAt: slotStart + index * interval,
      releaseInterval: interval,
    });
  }
  if (count > 0)
    platform.weaponSlotNextLaunch.set(
      weaponSlot.id,
      slotStart + count * interval,
    );
  return reservations;
}

function alternateHardpointGroups(
  hardpoints: readonly PlatformWeaponHardpoint[],
) {
  const groups = new Map<string, PlatformWeaponHardpoint[]>();
  for (const hardpoint of hardpoints) {
    const group = hardpoint.salvoGroup ?? hardpoint.id;
    const members = groups.get(group) ?? [];
    members.push(hardpoint);
    groups.set(group, members);
  }
  if (groups.size <= 1) return [...hardpoints];
  const ordered: PlatformWeaponHardpoint[] = [];
  const queues = [...groups.values()];
  for (let index = 0; ordered.length < hardpoints.length; index++)
    for (const queue of queues) {
      const hardpoint = queue[index];
      if (hardpoint) ordered.push(hardpoint);
    }
  return ordered;
}

export function reservationOrigin(reservation: PlatformLaunchReservation) {
  reservation.platform.model.updateMatrixWorld(true);
  return reservation.hardpoint.mount.getWorldPosition(new THREE.Vector3());
}

export function reservationDirection(reservation: PlatformLaunchReservation) {
  const quaternion = reservation.hardpoint.mount.getWorldQuaternion(
    new THREE.Quaternion(),
  );
  return reservation.hardpoint.localDirection
    .clone()
    .applyQuaternion(quaternion)
    .normalize();
}

export function platformDepartureSolution(
  reservation: PlatformLaunchReservation,
  age: number,
  position: THREE.Vector3,
  targetPosition: THREE.Vector3,
  cruiseAltitude: number,
  cruiseSpeed: number,
) {
  const launchProfile = reservation.weaponSlot;
  if (age >= launchProfile.guidanceTakeover) return null;
  const launchDirection = reservationDirection(reservation);
  const cruiseAim = targetPosition
    .clone()
    .setY(Math.max(cruiseAltitude, 2.2))
    .sub(position)
    .normalize();
  const turnBlend = THREE.MathUtils.smoothstep(
    age,
    launchProfile.boostDuration * 0.52,
    launchProfile.guidanceTakeover,
  );
  const direction = launchDirection.lerp(cruiseAim, turnBlend).normalize();
  const speed = THREE.MathUtils.lerp(
    launchProfile.exitSpeed,
    cruiseSpeed,
    THREE.MathUtils.smoothstep(age, 0, launchProfile.boostDuration),
  );
  return {
    direction,
    speed,
    phase:
      age < launchProfile.boostDuration
        ? ("BOOST" as const)
        : ("PROGRAM TURN" as const),
  };
}

export function releasePlatformHardpoint(
  reservation: PlatformLaunchReservation,
) {
  const state = reservation.platform.hardpointState.get(
    reservation.hardpoint.id,
  );
  if (state === "fired") return false;
  reservation.platform.hardpointState.set(reservation.hardpoint.id, "fired");
  if (reservation.hardpoint.cover) {
    if (reservation.hardpoint.coverMode === "hinged")
      reservation.hardpoint.cover.rotation.z = -Math.PI * 0.62;
    else reservation.hardpoint.cover.visible = false;
  }
  return true;
}

function updatePlatformCasualties(
  platform: EnemyPlatformInstance,
  elapsed: number,
) {
  const events: PlatformDamageControlEvent[] = [];
  if (platform.destroyed) return events;
  const definition = platform.definition.survivability.damageControl;
  const health = THREE.MathUtils.clamp(
    (platform.subsystemHealth.get("damage-control") ?? 100) / 100,
    0,
    1,
  );
  for (const casualty of [...platform.casualties]) {
    while (elapsed + 1e-6 >= casualty.nextTick && !platform.destroyed) {
      casualty.nextTick += definition.tickInterval;
      const hullDamage =
        (casualty.fire + casualty.flooding) * definition.hullDamageFactor;
      platform.hullIntegrity = Math.max(0, platform.hullIntegrity - hullDamage);
      if (platform.hullIntegrity <= 0) platform.destroyed = true;
      casualty.fire *= THREE.MathUtils.lerp(
        definition.uncontrolledFireFactor,
        definition.controlledFireFactor,
        health,
      );
      casualty.flooding *= THREE.MathUtils.lerp(
        definition.uncontrolledFloodingFactor,
        definition.controlledFloodingFactor,
        health,
      );
      events.push({
        kind: "progressive-damage",
        casualtyId: casualty.id,
        zone: casualty.zone,
        hullDamage,
        fire: casualty.fire,
        flooding: casualty.flooding,
        platformDestroyed: platform.destroyed,
      });
      if (
        casualty.fire + casualty.flooding <=
        definition.containmentThreshold
      ) {
        platform.casualties.splice(platform.casualties.indexOf(casualty), 1);
        events.push({
          kind: "casualty-contained",
          casualtyId: casualty.id,
          zone: casualty.zone,
        });
        break;
      }
    }
  }
  return events;
}

export function updateEnemyPlatform(
  platform: EnemyPlatformInstance,
  elapsed: number,
  dt: number,
  targetPosition: THREE.Vector3,
  targetVelocity: THREE.Vector3,
  targetSignificantHeightMeters: number,
  targetRadarCrossSection: number,
  sensorsEnabled: boolean,
  targetEmitting: boolean,
  patrolWaypoint?: THREE.Vector3,
  worldUnitsPerKm?: number,
) {
  const damageEvents = updatePlatformCasualties(platform, elapsed);
  const previousManeuverMode = platform.maneuverMode;
  const sensorHealth =
    platform.destroyed || !sensorsEnabled || platform.emconMode === "passive-only"
      ? 0
      : platform.definition.sensorSlots.reduce(
          (sum, sensor) =>
            sum + (platform.subsystemHealth.get(sensor.id) ?? 100),
          0,
        ) / Math.max(1, platform.definition.sensorSlots.length * 100);
  for (const sensor of platform.slots.rotatingSensors)
    sensor.rotation.y += 0.42 * dt * sensorHealth;
  const propulsion = (platform.subsystemHealth.get("propulsion") ?? 100) / 100,
    mobility = platform.definition.mobility;
  if (elapsed >= platform.nextManeuverDecision) {
    platform.nextManeuverDecision = elapsed + mobility.decisionInterval;
    const headingFor = (direction: THREE.Vector3) =>
      Math.atan2(-direction.z, direction.x);
    const headingDelta = (heading: number) =>
      Math.abs(
        Math.atan2(
          Math.sin(heading - platform.model.rotation.y),
          Math.cos(heading - platform.model.rotation.y),
        ),
      );
    const incoming = assessPlatformIncomingTracks(platform, elapsed)[0];
    const qualifiedIncoming = incoming?.threatScore > 0 ? incoming : null;
    if (platform.destroyed) {
      platform.maneuverMode = "disabled";
      platform.commandedSpeedKnots = 0;
    } else if (qualifiedIncoming) {
      const threatAxis = qualifiedIncoming.position
        .clone()
        .sub(platform.model.position)
        .setY(0)
        .normalize();
      const beams = [
        new THREE.Vector3(-threatAxis.z, 0, threatAxis.x),
        new THREE.Vector3(threatAxis.z, 0, -threatAxis.x),
      ];
      const beamHeadings = beams.map(headingFor);
      platform.desiredHeading =
        headingDelta(beamHeadings[0]) <= headingDelta(beamHeadings[1])
          ? beamHeadings[0]
          : beamHeadings[1];
      platform.commandedSpeedKnots = mobility.maxSpeedKnots;
      platform.maneuverMode = "defensive-beam";
    } else if (platform.targetTrack.valid) {
      const toTrack = platform.targetTrack.position
        .clone()
        .sub(platform.model.position)
        .setY(0);
      const trackRange = toTrack.length();
      if (trackRange > 1) {
        const axis = toTrack.normalize();
        const minimumWeaponQuality = Math.min(
            ...platform.definition.weaponSlots.map(
              (slot) => slot.minimumTrackQuality,
            ),
          ),
          organicHorizon = Math.max(
            ...platform.definition.sensorSlots.map((sensor) =>
              radarHorizonWorldUnits(
                sensor.radarHeight,
                targetSignificantHeightMeters,
        worldUnitsPerKm,
              ),
            ),
          ),
          desiredRange =
            platform.targetTrack.source === "radar" &&
            platform.targetTrack.quality >= minimumWeaponQuality
              ? mobility.standoffRange
              : Math.min(mobility.standoffRange, organicHorizon * 0.84);
        if (trackRange > desiredRange + mobility.standoffTolerance) {
          platform.desiredHeading = headingFor(axis);
          platform.maneuverMode = "close";
        } else if (trackRange < desiredRange - mobility.standoffTolerance) {
          platform.desiredHeading = headingFor(axis.multiplyScalar(-1));
          platform.maneuverMode = "withdraw";
        } else {
          const beams = [
            new THREE.Vector3(-axis.z, 0, axis.x),
            new THREE.Vector3(axis.z, 0, -axis.x),
          ];
          const beamHeadings = beams.map(headingFor);
          platform.desiredHeading =
            headingDelta(beamHeadings[0]) <= headingDelta(beamHeadings[1])
              ? beamHeadings[0]
              : beamHeadings[1];
          platform.maneuverMode = "standoff";
        }
      }
      platform.commandedSpeedKnots = mobility.cruiseSpeedKnots;
    } else {
      platform.maneuverMode = "patrol";
      platform.commandedSpeedKnots = mobility.patrolSpeedKnots;
      if (patrolWaypoint) {
        const routeOffset = patrolWaypoint.clone().sub(platform.model.position).setY(0);
        if (routeOffset.lengthSq() > 1) platform.desiredHeading = headingFor(routeOffset.normalize());
      }
    }
  }
  const maximumSpeed =
      mobility.maxSpeedKnots *
      propulsion *
      Math.max(0.35, platform.hullIntegrity / 100),
    commandedSpeed = platform.destroyed
      ? 0
      : Math.min(maximumSpeed, platform.commandedSpeedKnots),
    speedStep =
      mobility.accelerationKnotsPerSecond * (0.2 + 0.8 * propulsion) * dt;
  platform.speedKnots += THREE.MathUtils.clamp(
    commandedSpeed - platform.speedKnots,
    -speedStep,
    speedStep,
  );
  const headingError = Math.atan2(
      Math.sin(platform.desiredHeading - platform.model.rotation.y),
      Math.cos(platform.desiredHeading - platform.model.rotation.y),
    ),
    turnRate =
      THREE.MathUtils.degToRad(mobility.turnRateDeg) *
      (0.25 + 0.75 * propulsion);
  platform.model.rotation.y += THREE.MathUtils.clamp(
    headingError,
    -turnRate * dt,
    turnRate * dt,
  );
  const forward = new THREE.Vector3(1, 0, 0).applyAxisAngle(
    new THREE.Vector3(0, 1, 0),
    platform.model.rotation.y,
  );
  platform.velocity
    .copy(forward)
    .multiplyScalar(platform.speedKnots * 0.005144);
  platform.model.position.addScaledVector(platform.velocity, dt);
  const range = platform.model.position.distanceTo(targetPosition);
  let sensorDetected = false,
    detectedQuality = 0;
  for (const definition of platform.definition.sensorSlots) {
    const state = platform.sensorState.get(definition.id)!;
    if (elapsed < state.nextUpdate) continue;
    state.nextUpdate = elapsed + definition.updateInterval;
    const effectiveRange =
      definition.maxRange *
      radarCrossSectionFactor(targetRadarCrossSection, "surfaceSearch");
    const ratio = range / Math.max(1, effectiveRange);
    const health =
      platform.destroyed || !sensorsEnabled || platform.emconMode !== "active"
        ? 0
        : (platform.subsystemHealth.get(definition.id) ?? 100) / 100;
    const horizon = radarHorizonWorldUnits(
        definition.radarHeight,
        targetSignificantHeightMeters,
                worldUnitsPerKm,
      ),
      horizonFactor =
        range > horizon
          ? Math.max(0.02, 0.16 * Math.exp(-(range - horizon) / 180))
          : 1;
    const candidateQuality =
      ratio <= 1
        ? THREE.MathUtils.clamp(
            (1 - ratio * ratio) * definition.precision * health * horizonFactor,
            0,
            1,
          )
        : 0;
    const detectionProbability =
      health <= 0 || ratio > 1
        ? 0
        : THREE.MathUtils.clamp(
            (0.94 - ratio * ratio * 0.64) * horizonFactor * health,
            0.02,
            0.95,
          );
    const deterministicSample =
      Math.abs(
        Math.sin(
          elapsed * 13.17 +
            definition.id.length * 71.31 +
            platform.model.position.x * 0.17 +
            platform.model.position.z * 0.11,
        ),
      ) % 1;
    if (deterministicSample < detectionProbability) {
      state.quality = candidateQuality;
      sensorDetected = true;
      detectedQuality = Math.max(detectedQuality, candidateQuality);
    } else state.quality *= 0.78;
  }
  const track = platform.targetTrack;
  // Legacy surface platforms use the same passive sensor runtime as air entities.
  // The target is represented as an observation-only CombatEntity; no weapon path
  // is touched here, so passive cues cannot bypass fire-control/VLS validation.
  const passiveSuite = platform.definition.passiveSensors;
  if (!platform.destroyed && passiveSuite) {
    const observer: CombatEntity = {
      id: platform.definition.id,
      side: "red",
      kind: "ship",
      position: platform.model.position,
      velocity: platform.velocity,
      radarCrossSection: platform.definition.radarCrossSection,
      infraredSignature: 0.45,
      alive: true,
      emissionState: getEnemyPlatformEmissionState(platform),
    };
    const target: CombatEntity = {
      id: "blue-surface-ship",
      side: "blue",
      kind: "ship",
      position: targetPosition,
      velocity: targetVelocity,
      radarCrossSection: targetRadarCrossSection,
      infraredSignature: 0.7,
      alive: true,
      emissionState: {
        radarEmitting: targetEmitting,
        communicationEmitting: sensorsEnabled,
        jammerEmitting: false,
        emissionStrength: targetEmitting ? 0.7 : 0.12,
      },
    };
    for (const [key, sensor] of Object.entries(passiveSuite)) {
      if (!sensor) continue;
      const next = platform.nextPassiveScan.get(key) ?? 0;
      if (elapsed < next) continue;
      platform.nextPassiveScan.set(key, elapsed + sensor.updateInterval);
      const noise = [
        (Math.sin(elapsed * 7.13 + key.length * 3.1) + 1) / 2,
        (Math.sin(elapsed * 5.17 + platform.model.position.x * 0.01) + 1) / 2,
        0.5,
      ] as const;
      const observation = observePassive({ sensor, observer, target, emission: target.emissionState, time: elapsed, noise });
      if (observation) platform.passiveTracks.set(`${target.id}:${key}`, observation);
      else platform.passiveTracks.delete(`${target.id}:${key}`);
    }
    const passive = [...platform.passiveTracks.values()].sort((a, b) => b.quality - a.quality)[0];
    if (passive && (!track.valid || track.source !== "radar" || track.quality < passive.quality)) {
      track.position.copy(passive.position);
      track.velocity.copy(passive.velocity);
      track.quality = passive.quality;
      track.uncertainty = passive.uncertainty;
      track.lastUpdate = passive.lastUpdate;
      track.valid = true;
      track.source = "esm";
    }
  }
  const esmHealth =
      (platform.subsystemHealth.get("electronic-support") ?? 100) / 100,
    radarTrack = platform.emconMode === "active" && sensorDetected && detectedQuality > 0.08,
    directTrackHoldover = Math.max(
      0,
      ...platform.definition.weaponSlots.map(
        (slot) => slot.fireControlTrackHoldover,
      ),
    ),
    directTrackMemory =
      sensorsEnabled &&
      track.source === "radar" &&
      elapsed - track.lastUpdate <= directTrackHoldover,
    esmTrack =
      !passiveSuite &&
      !platform.destroyed &&
      targetEmitting &&
      esmHealth > 0.04 &&
      !directTrackMemory &&
      (!radarTrack || detectedQuality < 0.22) &&
      elapsed - track.lastUpdate >= 1.1;
  if (radarTrack) {
    const uncertainty = 2 + (1 - detectedQuality) * 24,
      phase = elapsed * 0.41 + platform.definition.radarCrossSection * 0.17,
      error = new THREE.Vector3(
        Math.sin(phase) * uncertainty,
        0,
        Math.cos(phase * 0.83) * uncertainty * 0.72,
      ),
      velocityError = (1 - detectedQuality) * 0.045;
    track.position.copy(targetPosition).add(error);
    track.velocity
      .copy(targetVelocity)
      .add(
        new THREE.Vector3(
          Math.sin(phase * 1.31) * velocityError,
          0,
          Math.cos(phase * 1.17) * velocityError,
        ),
      );
    track.quality = detectedQuality;
    track.uncertainty = uncertainty;
    track.lastUpdate = elapsed;
    track.valid = true;
    track.source = "radar";
  } else if (esmTrack) {
    const trueBearing = Math.atan2(
        targetPosition.z - platform.model.position.z,
        targetPosition.x - platform.model.position.x,
      ),
      bearingError =
        THREE.MathUtils.degToRad(2.5 + (1 - esmHealth) * 5) *
        Math.sin(elapsed * 0.37 + platform.definition.id.length),
      measuredBearing = trueBearing + bearingError,
      trueRange = platform.model.position.distanceTo(targetPosition),
      measuredRange =
        trueRange *
        (1 + (0.16 + (1 - esmHealth) * 0.2) * Math.sin(elapsed * 0.23 + 1.7));
    track.position
      .copy(platform.model.position)
      .add(
        new THREE.Vector3(
          Math.cos(measuredBearing),
          0,
          Math.sin(measuredBearing),
        ).multiplyScalar(Math.max(1, measuredRange)),
      );
    track.velocity.copy(targetVelocity);
    track.quality = THREE.MathUtils.clamp(0.12 + esmHealth * 0.08, 0.12, 0.2);
    track.uncertainty = Math.max(
      70,
      trueRange * (0.24 + (1 - esmHealth) * 0.16),
    );
    track.lastUpdate = elapsed;
    track.valid = true;
    track.source = "esm";
  } else if (sensorDetected && detectedQuality > 0.04) {
    track.quality = Math.max(track.quality, detectedQuality);
    track.lastUpdate = elapsed;
    track.valid = true;
    track.source = "radar";
  } else {
    track.position.addScaledVector(track.velocity, dt);
    track.quality = Math.max(0, track.quality - dt * 0.012);
    track.uncertainty = Math.max(track.uncertainty, Math.min(260, track.uncertainty + dt * 0.7));
    if (track.quality <= 0.04 || elapsed - track.lastUpdate > 4) {
      track.valid = false;
      track.source = "none";
    }
  }
  for (const slot of platform.definition.weaponSlots) {
    const fireControlHealth =
      (platform.subsystemHealth.get(slot.fireControlSensorId) ?? 100) / 100;
    const passive = slot.passiveTargeting,
      passiveTrack =
        track.source === "esm" &&
        !!passive &&
        track.quality >= passive.minimumTrackQuality &&
        track.uncertainty <= passive.maximumUncertainty;
    const sufficient =
      fireControlHealth > 0.05 &&
      track.valid &&
      track.quality * THREE.MathUtils.lerp(0.55, 1, fireControlHealth) >=
        (passiveTrack
          ? (passive?.minimumTrackQuality ?? slot.minimumTrackQuality)
          : slot.minimumTrackQuality);
    const holdingDirectTrack =
      !sufficient &&
      track.valid &&
      track.source === "radar" &&
      elapsed - track.lastUpdate <= slot.fireControlTrackHoldover;
    const previousAge = platform.weaponTrackAge.get(slot.id) ?? 0;
    platform.weaponTrackAge.set(
      slot.id,
      sufficient
        ? previousAge + dt * THREE.MathUtils.lerp(0.35, 1, fireControlHealth)
        : holdingDirectTrack
          ? Math.max(0, previousAge - dt * 0.35)
          : 0,
    );
    if (!sufficient && !holdingDirectTrack)
      platform.weaponTrackReadyLogged.delete(slot.id);
  }
  return {
    maneuverChanged: previousManeuverMode !== platform.maneuverMode,
    maneuverMode: platform.maneuverMode,
    damageEvents,
  };
}

export function disposeEnemyPlatform(platform: EnemyPlatformInstance) {
  platform.model.traverse((object) => {
    if (
      !(
        object instanceof THREE.Mesh ||
        object instanceof THREE.Line ||
        object instanceof THREE.Points
      )
    )
      return;
    object.geometry?.dispose();
    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];
    materials.forEach((material) => material?.dispose());
  });
  platform.hardpointState.clear();
  platform.sensorState.clear();
  platform.weaponSlotNextLaunch.clear();
  platform.weaponSlotNextRelease.clear();
  platform.weaponTrackAge.clear();
  platform.weaponTrackReadyLogged.clear();
  platform.incomingTracks.clear();
  platform.defenseEngagements.clear();
  platform.passiveTracks.clear();
  platform.nextPassiveScan.clear();
  platform.casualties.length = 0;
  platform.pointDefenseChannelReady.length = 0;
  platform.subsystemHealth.clear();
  const userData = platform.model.userData;
  if (userData.pointDefenseMountReady instanceof Map) userData.pointDefenseMountReady.clear();
  if (userData.pointDefenseMountAimUpdate instanceof Map) userData.pointDefenseMountAimUpdate.clear();
  if (Array.isArray(userData.pointDefenseMountHistory)) userData.pointDefenseMountHistory.length = 0;
  delete userData.platformSlots;
  delete userData.detail;
  delete userData.pointDefenseMountReady;
  delete userData.pointDefenseMountAimUpdate;
  delete userData.pointDefenseMountHistory;
}
