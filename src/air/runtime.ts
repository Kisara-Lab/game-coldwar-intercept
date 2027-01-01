import { SENSOR_ALTITUDE_METERS_PER_UNIT } from "../radar/model.js";
import * as THREE from "three";
import { observedIlluminatorPosition, tacticalTrackNumber } from "./ai/illuminator-observation.js";
import { DEFAULT_WORLD_UNITS_PER_KM, resolveWorldUnitsPerKm } from "../scenario-system/world-scale.js";
import { createAirWeaponModel } from "../models/air-weapons.js";
import { attachAirWeaponModel } from "./weapon-mounting.js";
import { applyDeclaredWingSweep } from "./variable-geometry.js";
import type { CombatEntity, TargetableEntity } from "../combat-entity";
import { AIR_WEAPONS } from "./catalog";
import { ARM_WEAPONS } from "../arm/catalog.js";
import { updateArmSeeker } from "../arm/seeker-runtime.js";
import { emitterFromEntity } from "../arm/emitter-bridge.js";
import { armEmitterTrackIsAdmissible, armReleaseAuthorization } from "../arm/mission-integration.js";
import { ArmEmitterRuntime, emitterActivityChanged } from "../arm/emitter-runtime.js";
import { ARM_EMITTERS } from "../arm/catalog.js";
import { airRadarFactors, missileWarningProbability } from "./sensors";
import {
  evaluateIrSunGlint,
  infraredSeekerCaptureProbability,
  radarSeekerCaptureProbability,
  seekerMeasurementPoint,
  semiActiveIlluminationValid,
} from "./guidance";
import { AFTERNOON_SUN_DIRECTION } from "../visual/sunlight.js";
import { consumeFuel, stepFlightDynamics } from "./flight-dynamics";
import { stepFlightDirector } from "./ai/flight-director.js";
import { initialAdvancedFlightState } from "./flight/aircraft-performance.js";
import { initialAirTacticalState, transitionTacticalState } from "./ai/tactical-state.js";
import { planBvrManeuver } from "./ai/tactical-planner.js";
import { planBfmManeuver } from "./ai/bfm-planner.js";
import { planDamageFlight } from "./ai/damage-management.js";
import {
  WORLD_ALTITUDE_TO_METERS,
  WORLD_SPEED_TO_METERS_PER_SECOND,
} from "./flight/units.js";
import {
  calculateDynamicLaunchZone,
  minimumStableShotSeconds,
  updateStableShotWindow,
} from "./ai/weapon-employment.js";
import {
  initialPilotPerception,
  selectPilotContact,
  updatePilotPerception,
  type PilotContact,
  type PilotObservation,
} from "./ai/perception.js";
import {
  initialPilotState,
  pilotControlError,
  pilotModelForSkill,
  stepPilotState,
} from "./ai/pilot-model.js";
import { planThreatResponse } from "./ai/threat-response.js";
import {
  initialMissionPlannerState,
  planAirMission,
} from "./ai/mission-planner.js";
import {
  planFormationTactics,
  type FormationContactObservation,
} from "./ai/formation-tactics.js";
import { formationSlotForIndex, updateFormationStatus } from "./formation";
import {
  airDamageDisposition,
  resolveAircraftHit,
  stepAircraftLossOfControl,
} from "./damage";
import { chooseAirWeapon } from "./launch-management";
import {
  advanceCountermeasurePrograms,
  queueCountermeasureProgram,
} from "./countermeasure-program";
import {
  defensiveManeuverFromWarning,
  missionShouldReturn,
  noContactMissionDirection,
  selectThrustMode,
  defensiveShotAllowed,
  selectMissionTrack,
  trackSupportsWeaponAuthorization,
} from "./ooda";
import { advanceAirTracks, createAirMeasurement } from "./track-store";
import { observePassive, fusePassiveTracks } from "../sensors/passive-runtime.js";
import {
  airToAirGuidancePoint,
  airToAirMidcourseAimPoint,
  airToAirMissilePhase,
  stepAirToAirPropulsion,
  shouldContinueAfterTargetLoss,
  shouldContinueArmFlight,
} from "./missile-runtime";
import { updateAntiShipGuidance } from "../anti-ship-guidance";
import { radarCountermeasureContest } from "../radar-countermeasures";
import {
  commitEngagementAuthorization,
  resolveEngagement,
} from "../defense/engagement.js";
import { opposingSides } from "../defense/allegiance.js";
import { Link16Network } from "../datalink/link16-network.js";
import { Link11Network } from "../datalink/link11-network.js";
import { CecRuntime } from "../cec/runtime.js";
import { createCecMeasurement } from "../cec/measurement-runtime.js";
import type { TacticalNetworkDecisionView, TacticalNetworkObservation, TacticalNetworkTrackView } from "../datalink/observability.js";
import type { Link16TrackReport } from "../datalink/types.js";
import { aircraftLink16Eligible, shipLink11Eligible, shipLink16Eligible } from "../datalink/era.js";
import { SovietGciNetwork } from "../soviet-c2/gci-network.js";
import { SovietMaritimeTargetingNetwork } from "../soviet-c2/maritime-targeting.js";
import { SovietFleetCommandNetwork } from "../soviet-c2/fleet-command.js";
import { SovietSalvoCoordinator } from "../soviet-c2/salvo-coordination.js";
import { SovietSeadRuntime } from "../soviet-c2/sead-runtime.js";
import { sovietPlatformAvailable, sovietWeaponAvailable } from "../soviet-c2/era.js";
import { StrikeWaveRuntime } from "./strike-wave-runtime.js";
import { SOVIET_GCI_CONTROLLER_POSITION } from "../soviet-c2/gci-network.js";
import type { SovietC2Observation } from "../soviet-c2/observability.js";
import { AcommanderRuntime } from "../acommander/runtime.js";
import type { AcommanderBlueTrackInput, AcommanderMode, AcommanderRedUnitInput } from "../acommander/types.js";
import { aewOrbitDirection, updateAewModelAnimation } from "./aew/mission.js";
import { AewCommandNetwork } from "./aew/command-network.js";
import {
  createDefenseTargetSource,
  DefenseTargetRegistry,
} from "../defense/target-source.js";
import type {
  AirCombatEvent,
  AirDecoyInstance,
  AirMissileInstance,
  AirPlatformInstance,
  AirScenarioContext,
  AirShipDefenseContact,
  AirSpawn,
  AirSubsystem,
  AirTrack,
  AirWeaponId,
} from "./types";
import type { PropagationSpatialZone, SpaceWeatherSnapshot } from "../space-weather/types.js";

const UP = new THREE.Vector3(0, 1, 0);

interface PerceptionBindings {
  targetByTrackNumber: Map<string, string>;
  trackNumberByTarget: Map<string, string>;
  nextSerial: number;
}

interface FormationPerceptionBindings {
  targetByTrackNumber: Map<string, string>;
  trackNumberByTarget: Map<string, string>;
  nextSerial: number;
}

const initialPerceptionBindings = (): PerceptionBindings => ({
  targetByTrackNumber: new Map(),
  trackNumberByTarget: new Map(),
  nextSerial: 1,
});

function observationSource(track: AirTrack): PilotObservation["source"] {
  return track.source === "link11" || track.source === "link16"
    ? "tactical-network"
    : "organic-radar";
}

function perceptionObservation(
  track: AirTrack,
  bindings: PerceptionBindings,
): PilotObservation {
  let trackNumber = bindings.trackNumberByTarget.get(track.targetId);
  if (!trackNumber) {
    trackNumber = `P-${String(bindings.nextSerial++).padStart(4, "0")}`;
    bindings.trackNumberByTarget.set(track.targetId, trackNumber);
    bindings.targetByTrackNumber.set(trackNumber, track.targetId);
  }
  const networkCue = track.source === "link11" || track.source === "link16";
  return {
    trackNumber,
    estimatedPosition: track.position.clone(),
    estimatedVelocity: track.velocity.clone(),
    classification: track.classification,
    quality: track.quality,
    uncertainty: track.uncertainty,
    observedAt: track.lastUpdate,
    source: observationSource(track),
    weaponAuthorization: !networkCue && track.engagementQuality !== "cue",
  };
}

function contactAsRuntimeTrack(contact: PilotContact, targetId: string): AirTrack {
  return {
    targetId,
    position: contact.estimatedPosition.clone(),
    velocity: contact.estimatedVelocity.clone(),
    quality: contact.quality,
    uncertainty: contact.uncertainty,
    lastUpdate: contact.observedAt,
    classification: contact.classification,
    engagementQuality: contact.weaponAuthorization ? "weapon" : "cue",
  };
}
const clamp = THREE.MathUtils.clamp;
type AirRuntimeTarget = TargetableEntity | AirDecoyInstance;
const resultRangeFor = (
  missile: AirMissileInstance,
  target: TargetableEntity,
) => missile.position.distanceTo(target.position);
const angle = (a: THREE.Vector3, b: THREE.Vector3) =>
  THREE.MathUtils.radToDeg(a.angleTo(b));
function roll(seed: number) {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}
function rotateToward(
  current: THREE.Vector3,
  desired: THREE.Vector3,
  radians: number,
) {
  const delta = current.angleTo(desired);
  if (delta < 1e-5) return desired.clone();
  const axis = current.clone().cross(desired);
  if (axis.lengthSq() < 1e-6) axis.copy(UP);
  else axis.normalize();
  return current
    .clone()
    .applyAxisAngle(axis, Math.min(delta, radians))
    .normalize();
}

function instantiate(
  spawn: AirSpawn,
  serial: number,
  applyDamage: (id: string, damage: number, point: THREE.Vector3) => void,
): AirPlatformInstance {
  const model = spawn.definition.buildModel();
  model.position.copy(spawn.position);
  const configuredLoadout = spawn.initialLoadout
    ? { ...spawn.definition.loadout, ...spawn.initialLoadout }
    : spawn.definition.loadout;
  const remaining = new Map(
    Object.entries(configuredLoadout) as [AirWeaponId, number][],
  );
  const hardpoints = spawn.definition.hardpoints.map((definition) => {
    const weaponId =
      definition.compatibleWeapons.find(
        (candidate) => (remaining.get(candidate) ?? 0) > 0,
      ) ?? null;
    const mountedModel = weaponId ? createAirWeaponModel(AIR_WEAPONS[weaponId]) : null;
    if (weaponId) remaining.set(weaponId, (remaining.get(weaponId) ?? 0) - 1);
    if (mountedModel) {
      attachAirWeaponModel(model, definition, mountedModel);
    }
    return {
      id: definition.id,
      position: new THREE.Vector3(...definition.position),
      compatibleWeapons: definition.compatibleWeapons,
      releaseDelay: definition.releaseDelay,
      ignitionDelay: definition.ignitionDelay,
      weaponId,
      mountedModel,
      state: weaponId ? ("ready" as const) : ("empty" as const),
      releaseAt: Infinity,
      targetId: null,
      commandPoint: new THREE.Vector3(),
      commandVelocity: new THREE.Vector3(),
      trackQuality: 0,
    };
  });
  const id = `${spawn.side}-${spawn.definition.id}-${serial}`;
  const pilotSkill = spawn.pilotSkill ?? "regular";
  const pilotModel = pilotModelForSkill(pilotSkill);
  return {
    id,
    side: spawn.side,
    kind: "aircraft",
    position: model.position,
    velocity: spawn.heading
      .clone()
      .normalize()
      .multiplyScalar(spawn.initialSpeed ?? spawn.definition.flight.cruiseSpeed),
    radarCrossSection: spawn.definition.radarCrossSection,
    infraredSignature: spawn.definition.infraredSignature,
    alive: true,
    applyDamage: (damage, point) => applyDamage(id, damage, point),
    definition: spawn.definition,
    model,
    formationId: spawn.formationId,
    formationIndex: spawn.formationIndex,
    leaderId: spawn.leaderId ?? null,
    protectedId: null,
    mission: spawn.mission ?? spawn.definition.mission,
    fuel: spawn.definition.flight.fuelSeconds,
    thrustMode: "cruise",
    afterburnerRemaining: spawn.definition.flight.thrust.afterburnerSeconds,
    heading: spawn.heading.clone().normalize(),
    desiredDirection: spawn.heading.clone().normalize(),
    bank: 0,
    advancedFlightState: initialAdvancedFlightState(spawn.definition),
    tacticalState: initialAirTacticalState(),
    pilotPerception: initialPilotPerception(),
    pilotState: initialPilotState(pilotModel),
    pilotSkill,
    pilotModel,
    nextPilotUpdate: 0,
    missionPlanningState: initialMissionPlannerState({
      mission: spawn.mission ?? spawn.definition.mission,
      position: spawn.position,
    }),
    nextMissionPlanningUpdate: 0,
    nextPerceptionUpdate: 0,
    tracks: new Map(),
    networkTracks: new Map(),
    passiveTracks: new Map(),
    missileWarnings: new Map(),
    ammo: new Map(
      Object.entries(configuredLoadout) as [AirWeaponId, number][],
    ),
    initialAmmo: { ...configuredLoadout },
    aiControl: spawn.aiControl ?? "acommander",
    subsystemHealth: new Map<AirSubsystem, number>([
      ["structure", 100],
      ["left-engine", 100],
      ["right-engine", 100],
      ["radar", 100],
      ["flight-control", 100],
      ["weapons", 100],
    ]),
    nextOoda: 0,
    nextScan: 0,
    nextPassiveScan: 0,
    nextCountermeasure: 0,
    radarActive: spawn.initialRadarState !== "silent",
    ecmActive: spawn.initialEcmEnabled ?? true,
    emconMode: spawn.initialRadarState === "silent" ? "passive-only" : "active",
    noContactSince: null,
    chaff: spawn.definition.countermeasures.chaff,
    flares: spawn.definition.countermeasures.flares,
    state: "formation",
    targetId: null,
    engagements: new Map(),
    hardpoints,
    countermeasurePrograms: [],
    formationStatus: spawn.formationIndex === 0 ? "joined" : "rejoining",
    formationError: 0,
    scenarioRoute: spawn.scenarioRoute?.map((point) => point.clone()) ?? [],
    scenarioRouteLoop: spawn.scenarioRouteLoop ?? false,
    scenarioRouteIndex: 0,
    scenarioLaunchZone: spawn.scenarioLaunchZone
      ? { center:spawn.scenarioLaunchZone.center.clone(), radius:spawn.scenarioLaunchZone.radius }
      : null,
    scenarioStrikeWaveId: spawn.scenarioStrikeWaveId ?? null,
    scenarioWeaponsHoldUntil: spawn.scenarioWeaponsHoldUntil ?? 0,
    scenarioExitZone: spawn.scenarioExitZone
      ? { center: spawn.scenarioExitZone.center.clone(), radius: spawn.scenarioExitZone.radius }
      : null,
    departedAt: null,
  };
}

export class AirCombatSystem {
  onOceanSplash: ((position: THREE.Vector3, energy: number) => void) | null = null;
  onCountermeasureVisual: ((type: "chaff" | "flare", position: THREE.Vector3, velocity: THREE.Vector3) => void) | null = null;
  readonly group = new THREE.Group();
  readonly aircraft: AirPlatformInstance[] = [];
  readonly missiles: AirMissileInstance[] = [];
  readonly decoys: AirDecoyInstance[] = [];
  readonly events: AirCombatEvent[] = [];
  enabled = true;
  countermeasuresEnabled = true;
  private serial = 0;
  private lastEventIndex = 0;
  private currentTime = 0;
  private worldUnitsPerKm = DEFAULT_WORLD_UNITS_PER_KM;
  setWorldScale(declared: number | undefined) {
    this.worldUnitsPerKm = resolveWorldUnitsPerKm(declared);
  }
  private activeAdvancedAirAi = false;
  private readonly perceptionBindings = new Map<string, PerceptionBindings>();
  private readonly formationPerceptionBindings =
    new Map<string, FormationPerceptionBindings>();
  private nextFormationTacticsUpdate = 0;
  private standardDamageApplications = 0;
  private readonly link16 = new Link16Network();
  private readonly link11 = new Link11Network();
  /** Optional measurement-level CEC layer; it never creates or launches weapons. */
  private readonly cec: CecRuntime;
  readonly armEmitters = new ArmEmitterRuntime();
  private readonly armEmitterActivity = new Map<string, boolean>();
  private readonly sharedCec: boolean;
  private cecEnabled = false;
  private cecConfigurationKey: string | null = null;
  private currentSpaceWeather: SpaceWeatherSnapshot | null = null;
  setSpaceWeather(snapshot: SpaceWeatherSnapshot | null) {
    this.currentSpaceWeather = snapshot;
    this.link11.setPropagationSnapshot(snapshot);
    this.link16.setPropagationSnapshot(snapshot);
    this.aewCommandNetwork.setPropagationSnapshot(snapshot);
    this.sovietGci.setPropagationSnapshot(snapshot);
    this.sovietMaritimeTargeting.setPropagationSnapshot(snapshot);
    this.sovietFleetCommand.setPropagationSnapshot(snapshot);
  }
  setPropagationZones(zones: readonly PropagationSpatialZone[]) {
    this.link11.setPropagationZones(zones);
    this.link16.setPropagationZones(zones);
  }
  private readonly aewCommandNetwork = new AewCommandNetwork();
  private readonly seenAewCommands = new Set<string>();
  private readonly sovietGci = new SovietGciNetwork();
  private readonly seenGciCommands = new Set<string>();
  private readonly sovietMaritimeTargeting = new SovietMaritimeTargetingNetwork();
  private readonly seenMaritimeCues = new Set<string>();
  private readonly radarStandbyParticipants = new Set<string>();
  private readonly sovietFleetCommand = new SovietFleetCommandNetwork();
  private readonly seenFleetOrders = new Set<string>();
  private readonly sovietSalvoCoordinator = new SovietSalvoCoordinator();
  private readonly sovietSead = new SovietSeadRuntime();
  private readonly acommander = new AcommanderRuntime("off");
  private acommanderInitialRedCount = 1;
  private readonly strikeWaveRuntime = new StrikeWaveRuntime();
  private readonly recordedStrikeWaveStates = new Map<string, string>();
  private readonly seenSalvoPlans = new Set<string>();
  private sovietCommandEra: AirScenarioContext["sovietCommandEra"] = "ntu-1980s";
  private sovietCommandEnabled = true;
  private readonly externalLink16Published = new Map<string, number>();
  private readonly externalLink16Cues = new Map<string, AirTrack[]>();
  private readonly activeLink16ParticipantIds = new Set<string>();
  private readonly activeLink11ParticipantIds = new Set<string>();
  private readonly externalLink11Published = new Map<string, number>();
  private readonly externalLink11Cues = new Map<string, AirTrack[]>();
  private datalinkConfigurationKey: string | null = null;
  private readonly tacticalNetworkDecisions: TacticalNetworkDecisionView[] = [];
  private readonly tacticalNetworkDecisionKeys = new Set<string>();
  private tacticalNetworkDecisionSerial = 0;
  private readonly lostCommsFormations = new Map<string, { behavior: string; enteredAt: number }>();
  private readonly targetSources =
    new DefenseTargetRegistry<AirRuntimeTarget>();
  private externalTargets: readonly TargetableEntity[] = [];
  constructor(private scene: THREE.Scene, cecRuntime?: CecRuntime) {
    this.cec = cecRuntime ?? new CecRuntime({ enabled: false, maxParticipants: 3 });
    this.sharedCec = !!cecRuntime;
    this.targetSources.register(
      createDefenseTargetSource("aircraft", () =>
        this.aircraft
          .filter((target) => target.alive && target.state !== "departed-safe")
          .map((target) => [target.id, target] as const),
      ),
    );
    this.targetSources.register(
      createDefenseTargetSource("air-weapons", () =>
        this.missiles
          .filter((target) => target.alive)
          .map((target) => [target.id, target] as const),
      ),
    );
    this.targetSources.register(
      createDefenseTargetSource("air-decoys", () =>
        this.decoys
          .filter((target) => target.alive)
          .map((target) => [target.id, target] as const),
      ),
    );
    this.targetSources.register(
      createDefenseTargetSource("external-combat-entities", () =>
        this.externalTargets
          .filter((target) => target.alive)
          .map((target) => [target.id, target] as const),
      ),
    );
    this.group.name = "air-combat";
    scene.add(this.group);
  }
  reset(
    blueShip: CombatEntity,
    redShip: CombatEntity | null,
    spawns: readonly AirSpawn[],
  ) {
    this.disposeObjects();
    // A scenario reset must not leak the previous environment into a legacy
    // or newly loaded scenario before its first weather snapshot is applied.
    this.setSpaceWeather(null);
    this.serial = 0;
    this.standardDamageApplications = 0;
    this.perceptionBindings.clear();
    this.formationPerceptionBindings.clear();
    this.nextFormationTacticsUpdate = 0;
    this.link16.reset();
    this.link11.reset();
    if (!this.sharedCec) this.cec.reset();
    this.cecEnabled = false;
    this.cecConfigurationKey = null;
    this.aewCommandNetwork.reset();
    this.seenAewCommands.clear();
    this.sovietGci.reset();
    this.seenGciCommands.clear();
    this.sovietMaritimeTargeting.reset();
    this.seenMaritimeCues.clear();
    this.radarStandbyParticipants.clear();
    this.sovietFleetCommand.reset();
    this.seenFleetOrders.clear();
    this.sovietSalvoCoordinator.reset();
    this.sovietSead.reset();
    this.acommander.reset();
    this.acommanderInitialRedCount = 1;
    // `ArmEmitterRuntime.clear()` and this activity map were the only registry state that
    // survived a scenario reset: the frame loop re-registers an emitter only when the id is
    // absent, so the previous mission's instances - active flag, health, mode, lastActivatedAt -
    // were carried into the next one, and stale activity entries suppressed the first
    // RESTORED/CEASED edge for any reused platform id.
    this.armEmitters.clear();
    this.armEmitterActivity.clear();
    this.recordedStrikeWaveStates.clear();
    this.seenSalvoPlans.clear();
    this.externalLink16Published.clear();
    this.externalLink16Cues.clear();
    this.activeLink16ParticipantIds.clear();
    this.activeLink11ParticipantIds.clear();
    this.externalLink11Published.clear();
    this.externalLink11Cues.clear();
    this.datalinkConfigurationKey = null;
    this.tacticalNetworkDecisions.length = 0;
    this.tacticalNetworkDecisionKeys.clear();
    this.tacticalNetworkDecisionSerial = 0;
    this.lostCommsFormations.clear();
    const protectedFormations = new Map<string, string>();
    for (const spawn of spawns) {
      const p = instantiate(spawn, ++this.serial, (id, damage, point) => {
        const target = this.aircraft.find(
          (candidate) => candidate.id === id && candidate.alive,
        );
        if (target)
          this.applyAircraftDamage(target, damage, point, this.currentTime);
      });
      if (spawn.protectedFormationId)
        protectedFormations.set(p.id, spawn.protectedFormationId);
      this.aircraft.push(p);
      this.perceptionBindings.set(p.id, initialPerceptionBindings());
      this.group.add(p.model);
    }
    const strikeDefinitions = new Map(spawns.flatMap((spawn) =>
      spawn.scenarioStrikeWave
        ? [[spawn.scenarioStrikeWave.id, spawn.scenarioStrikeWave] as const]
        : []));
    this.strikeWaveRuntime.configure([...strikeDefinitions.values()].map((wave) => ({
      id: wave.id,
      side: wave.side,
      shooterIds: this.aircraft.filter((aircraft) =>
        wave.shooterFormationIds.includes(aircraft.formationId)).map((aircraft) => aircraft.id),
      targetCandidates: wave.targetCandidates,
      plannedLaunchWindow: wave.plannedLaunchWindow,
      desiredImpactTime: wave.desiredImpactTime,
      minimumShooters: wave.minimumShooters,
      maximumShooters: wave.maximumShooters,
      maximumWeaponsPerTarget: wave.maximumWeaponsPerTarget,
    })));
    for (const p of this.aircraft) {
      if (p.formationIndex > 0) {
        const leader = this.aircraft.find(
          (x) => x.formationId === p.formationId && x.formationIndex === 0,
        );
        p.leaderId = leader?.id ?? null;
      }
    }
    for (const [escortId, protectedFormationId] of protectedFormations) {
      const escort = this.aircraft.find((aircraft) => aircraft.id === escortId),
        protectedLeader = this.aircraft.find(
          (aircraft) =>
            aircraft.formationId === protectedFormationId &&
            aircraft.formationIndex === 0,
        );
      if (escort && protectedLeader) {
        escort.protectedId = protectedLeader.id;
        escort.leaderId = protectedLeader.id;
      }
    }
    this.group.userData.context = { blueShip, redShip };
  }
  private disposeObjects() {
    const disposeMaterial = (material: THREE.Material) => {
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) value.dispose();
      }
      material.dispose();
    };
    for (const o of [
      ...this.aircraft.map((x) => x.model),
      ...this.missiles.map((x) => x.model),
      ...this.decoys.map((x) => x.model),
    ]) {
      this.group.remove(o);
      o.traverse((c) => {
        if (
          c instanceof THREE.Mesh ||
          c instanceof THREE.Line ||
          c instanceof THREE.Points ||
          c instanceof THREE.Sprite
        ) {
          c.geometry?.dispose();
          const m = c.material;
          if (Array.isArray(m)) m.forEach(disposeMaterial);
          else if (m) disposeMaterial(m);
        }
      });
    }
    this.aircraft.length =
      this.missiles.length =
      this.decoys.length =
      this.events.length =
        0;
    this.lastEventIndex = 0;
    this.group.userData = {};
  }
  dispose() {
    this.disposeObjects();
    this.scene.remove(this.group);
  }
  private emit(time: number, kind: AirCombatEvent["kind"], text: string, metadata: Omit<AirCombatEvent, "time" | "kind" | "text"> = {}) {
    this.events.push({ time, kind, text, ...metadata });
  }
  /** Change a platform's emission-control posture through the same runtime used by AI. */
  setEmconMode(platformId: string, mode: import("../sensors/passive-types.js").EmconMode, time = this.currentTime) {
    const aircraft = this.aircraft.find((candidate) => candidate.id === platformId);
    if (!aircraft || !aircraft.alive) return false;
    if (aircraft.emconMode === mode) return true;
    aircraft.emconMode = mode;
    aircraft.radarActive = mode === "active";
    if (mode !== "active") aircraft.ecmActive = aircraft.ecmActive && mode !== "passive-only";
    this.emit(time, "emcon", `${aircraft.definition.name} EMCON ${mode.toUpperCase()}`, { platformId: aircraft.id, entityId: aircraft.id });
    return true;
  }
  getEmconMode(platformId: string) {
    return this.aircraft.find((candidate) => candidate.id === platformId)?.emconMode;
  }
  setFormationLostComms(formationId: string, behavior: string | null, enteredAt = this.currentTime) {
    if (behavior) this.lostCommsFormations.set(formationId, { behavior, enteredAt });
    else this.lostCommsFormations.delete(formationId);
  }
  lostCommsDiagnostics() {
    return [...this.lostCommsFormations].map(([formationId, state]) => ({ formationId, ...state }));
  }
  applyScenarioCommand(formationId: string, action: "reintercept" | "continue-or-abort-strike", time: number) {
    const members = this.aircraft.filter((aircraft) =>
      aircraft.formationId === formationId && aircraft.alive && aircraft.state !== "departed-safe");
    if (!members.length) return { acted: false, reason: "formation-not-in-theater" };
    if (action === "reintercept") {
      const hasContact = members.some((aircraft) =>
        [...aircraft.tracks.values(), ...aircraft.networkTracks.values()].some((track) =>
          track.classification === "aircraft" && time - track.lastUpdate <= 24 && track.quality >= .12));
      if (!hasContact) return { acted: false, reason: "insufficient-track-quality" };
      for (const aircraft of members) {
        aircraft.mission = "intercept";
        aircraft.state = "formation";
        aircraft.targetId = null;
        aircraft.missionPlanningState = initialMissionPlannerState({ mission: "intercept", position: aircraft.position });
      }
      this.emit(time, "guidance", `${formationId} COMMAND MESSAGE ACCEPTED / REINTERCEPT`);
      return { acted: true, reason: "fresh-air-track-accepted" };
    }
    if (action !== "continue-or-abort-strike")
      return { acted: false, reason: "unsupported-air-command" };
    const hasShipTrack = members.some((aircraft) =>
      [...aircraft.tracks.values(), ...aircraft.networkTracks.values()].some((track) =>
        track.classification === "ship" && time - track.lastUpdate <= 30 && track.quality >= .18));
    if (!hasShipTrack) {
      for (const aircraft of members) if (aircraft.mission === "anti-ship") aircraft.mission = "egress";
      return { acted: true, reason: "strike-aborted-no-valid-track" };
    }
    for (const aircraft of members) if (aircraft.mission === "egress") aircraft.mission = "anti-ship";
    this.emit(time, "guidance", `${formationId} COMMAND MESSAGE ACCEPTED / CONTINUE STRIKE`);
    return { acted: true, reason: "surface-track-accepted" };
  }
  drainEvents() {
    const out = this.events.slice(this.lastEventIndex);
    this.lastEventIndex = this.events.length;
    return out;
  }
  /** Composite tracks produced by CEC measurements for the host combat loop. */
  cecTracks() { return [...this.cec.fusion.tracks.values()]; }
  private entities(context: AirScenarioContext) {
    this.externalTargets = context.targets ?? [
      context.blueShip,
      ...(context.redShip ? [context.redShip] : []),
    ];
    return this.targetSources.values();
  }
  update(time: number, dt: number, context: AirScenarioContext) {
    if (!this.enabled) return;
    this.currentTime = time;
    this.externalTargets = context.targets ?? [
      context.blueShip,
      ...(context.redShip ? [context.redShip] : []),
    ];
    const positions = new Map<string, THREE.Vector3>();
    for (const target of this.externalTargets) {
      positions.set(target.id, target.position);
      const radiation = target.emissionState;
      const emitterSpecs = target.kind === "ship"
        ? [["primary-emitter", ARM_EMITTERS["AN-SPY-1-search"]], ["fire-control-emitter", ARM_EMITTERS["AN-SPG-49-fire-control"]]] as const
        : [["primary-emitter", ARM_EMITTERS["AN-SPG-49-fire-control"]]] as const;
      for (const [suffix, definition] of emitterSpecs) {
        const emitterId = `${target.id}:${suffix}`;
        if (!this.armEmitters.emitters.has(emitterId)) this.armEmitters.register({ id: emitterId, platformId: target.id, definition, position: target.position, time });
        const emitter = this.armEmitters.emitters.get(emitterId)!;
        const active = Boolean(radiation?.radarEmitting || radiation?.jammerEmitting);
        const radarHealth = target.kind === "aircraft"
          ? ((target as AirPlatformInstance).subsystemHealth.get("radar") ?? 100) / 100
          : 1;
        emitter.health = target.alive ? Math.max(0, Math.min(1, radarHealth)) : 0;
        this.armEmitters.setActive(emitterId, active, time, radiation?.jammerEmitting ? "jam" : suffix === "fire-control-emitter" ? "guidance" : "search");
        const previous = this.armEmitterActivity.get(emitterId);
        if (emitterActivityChanged(previous, emitter.active))
          this.emit(time, "guidance", `${emitter.definitionId} ${emitter.active ? "EMISSION RESTORED" : "EMISSION CEASED"} / ${emitterId}`, { entityId: target.id, targetEmitterId: emitterId, armSeekerMode: emitter.active ? "emitter-acquired" : "memory-track" });
        this.armEmitterActivity.set(emitterId, emitter.active);
      }
    }
    this.armEmitters.update(time, positions);
    for (const wave of this.strikeWaveRuntime.snapshots()) {
      const members = this.aircraft.filter((aircraft) => wave.shooterIds.includes(aircraft.id));
      const runtimeTargetIds = wave.targetCandidates.map((id) => context.targetAliases?.[id] ?? id);
      const targets = this.externalTargets.filter((target) =>
        target.alive && runtimeTargetIds.includes(target.id));
      const updated = this.strikeWaveRuntime.update(wave.id, time, members.map((aircraft) => ({
        id: aircraft.id,
        alive: aircraft.alive && aircraft.state !== "departed-safe" && aircraft.state !== "disabled",
        // R20: Respect weaponsHoldUntil and require a ready hardpoint holding a ship-attack weapon with ammo.
        weaponReady: time >= aircraft.scenarioWeaponsHoldUntil &&
          aircraft.hardpoints.some((hardpoint) =>
            hardpoint.state === "ready" &&
            hardpoint.weaponId !== null &&
            (aircraft.ammo.get(hardpoint.weaponId) ?? 0) > 0 &&
            AIR_WEAPONS[hardpoint.weaponId].targets.includes("ship")),
        inLaunchZone: !aircraft.scenarioLaunchZone ||
          aircraft.position.distanceTo(aircraft.scenarioLaunchZone.center) <= aircraft.scenarioLaunchZone.radius,
        missionValid: aircraft.mission === "anti-ship" || aircraft.mission === "sead",
        estimatedTimeToImpact: (() => {
          const speeds = aircraft.hardpoints.flatMap((hardpoint) =>
            hardpoint.weaponId && AIR_WEAPONS[hardpoint.weaponId].targets.includes("ship")
              ? [AIR_WEAPONS[hardpoint.weaponId].speed] : []);
          return targets.length && speeds.length
            ? Math.min(...targets.map((target) => aircraft.position.distanceTo(target.position))) /
              (Math.max(...speeds) * .75)
            : undefined;
        })(),
      })), targets.length > 0);
      if (updated && this.recordedStrikeWaveStates.get(wave.id) !== updated.state) {
        this.recordedStrikeWaveStates.set(wave.id, updated.state);
        this.emit(time, "guidance", `STRIKE WAVE ${wave.id} / ${updated.state.toUpperCase()} / LAUNCHED ${updated.launchedShooters.length}/${updated.maximumShooters} / AUTHORIZED ${updated.authorizedShooters.join(",") || "NONE"}`);
      }
    }
    this.activeAdvancedAirAi = context.advancedAirAiEnabled ?? false;
    this.group.userData.context = context;
    const datalinkEra = context.datalinkEra ?? "link16-modernized",
      datalinkEnabled = context.datalinkEnabled ?? context.link16Enabled ?? true,
      link16Enabled = datalinkEnabled && (context.link16Enabled ?? true);
    this.sovietCommandEra = context.sovietCommandEra ?? "ntu-1980s";
    this.sovietCommandEnabled = context.sovietCommandEnabled ?? true;
    this.sovietGci.configure(this.sovietCommandEra, this.sovietCommandEnabled);
    this.sovietMaritimeTargeting.configure(
      this.sovietCommandEra,
      this.sovietCommandEnabled,
    );
    this.sovietFleetCommand.configure(
      this.sovietCommandEra,
      this.sovietCommandEnabled,
    );
    const datalinkConfigurationKey = `${datalinkEra}:${datalinkEnabled}:${link16Enabled}`;
    if (this.datalinkConfigurationKey !== datalinkConfigurationKey) {
      this.link16.reset();
      this.link11.reset();
      this.externalLink16Published.clear();
      this.externalLink16Cues.clear();
      this.externalLink11Published.clear();
      this.externalLink11Cues.clear();
      for (const aircraft of this.aircraft) aircraft.networkTracks.clear();
      this.datalinkConfigurationKey = datalinkConfigurationKey;
    }
    // CEC is an explicit era capability. Register only the three blue nodes
    // that expose measurement-level cooperation; all other platforms remain
    // on the ordinary Link 11/16 cue path.
    const cecEnabled = datalinkEra === "cec-enabled" && datalinkEnabled;
    const cecKey = `${cecEnabled}:${context.targets?.length ?? 0}`;
    if (this.cecConfigurationKey !== cecKey) {
      if (!this.sharedCec) this.cec.reset();
      this.cec.network.config.enabled = cecEnabled;
      this.cecEnabled = cecEnabled;
      this.cecConfigurationKey = cecKey;
    }
    this.activeLink16ParticipantIds.clear();
    this.activeLink11ParticipantIds.clear();
    const tacticalParticipants = context.tacticalNetworkParticipants ??
      context.link16Participants ?? [];
    for (const aircraft of this.aircraft) {
      const terminal = aircraft.definition.datalink;
      if (terminal?.link16 && aircraftLink16Eligible({
          era: datalinkEra,
          enabled: link16Enabled,
          minimumEra: terminal.minimumEra!,
        })) {
        this.activeLink16ParticipantIds.add(aircraft.id);
        this.link16.upsertParticipant({id:aircraft.id,side:aircraft.side,position:aircraft.position,alive:aircraft.alive,
          terminalHealth:terminal.terminalReliability*Math.min((aircraft.subsystemHealth.get("radar")??0)/100,(aircraft.subsystemHealth.get("weapons")??0)/100),
          timeSyncQuality:terminal.timeSyncQuality,transmitEnabled:aircraft.alive,receiveEnabled:aircraft.alive});
      }
      if(terminal?.link11&&shipLink11Eligible({era:datalinkEra,enabled:datalinkEnabled})){
        this.activeLink11ParticipantIds.add(aircraft.id);
        this.link11.upsertParticipant({id:aircraft.id,side:aircraft.side,position:aircraft.position,alive:aircraft.alive,
          terminalHealth:terminal.terminalReliability*((aircraft.subsystemHealth.get("radar")??0)/100),timeSyncQuality:terminal.timeSyncQuality,
          transmitEnabled:aircraft.alive,receiveEnabled:aircraft.alive,netControlCapable:terminal.link11NetControlCapable??false});
      }
    }
    for (const participant of tacticalParticipants) {
      if (this.cecEnabled && participant.entity.side === "blue") {
        this.cec.register({
          id: participant.entity.id,
          side: "blue",
          position: participant.entity.position,
          cecCapable: /long-beach|cg-57|e-2c/i.test(participant.entity.id),
          alive: participant.entity.alive,
          receiveEnabled: participant.entity.alive,
          transmitEnabled: participant.entity.alive,
          timeSyncQuality: participant.timeSyncQuality,
        });
      }
      if (shipLink11Eligible({ era: datalinkEra, enabled: datalinkEnabled })) {
        this.activeLink11ParticipantIds.add(participant.entity.id);
        this.link11.upsertParticipant({
          id:participant.entity.id, side:participant.entity.side,
          position:participant.entity.position, alive:participant.entity.alive,
          terminalHealth:participant.terminalHealth, timeSyncQuality:.72,
          transmitEnabled:participant.entity.alive, receiveEnabled:participant.entity.alive,
          netControlCapable:true,
        });
      }
      if (!shipLink16Eligible({ era: datalinkEra, enabled: link16Enabled }))
        { /* Link 11 may still use this participant below. */ }
      else {
        this.activeLink16ParticipantIds.add(participant.entity.id);
        this.link16.upsertParticipant({
        id: participant.entity.id,
        side: participant.entity.side,
        position: participant.entity.position,
        alive: participant.entity.alive,
        terminalHealth: participant.terminalHealth,
        timeSyncQuality: participant.timeSyncQuality,
        transmitEnabled: participant.entity.alive,
        receiveEnabled: participant.entity.alive,
        });
      }
      for (const track of participant.reports) {
        const cue = [
          ...(this.externalLink11Cues.get(participant.entity.id) ?? []),
          ...(this.externalLink16Cues.get(participant.entity.id) ?? []),
        ].find((candidate) =>
          candidate.classification === track.classification &&
          candidate.position.distanceTo(track.position) <=
            Math.max(12, candidate.uncertainty + track.uncertainty));
        if (cue?.source === "link11" || cue?.source === "link16")
          this.recordTacticalNetworkDecision({
            network: cue.source,
            kind: "organic-acquisition",
            time,
            participantId: participant.entity.id,
            trackId: cue.targetId,
            organicTargetId: track.targetId,
          });
        const observationId =
          track.observationId ??
          `${participant.entity.id}:${track.targetId}:${track.lastUpdate.toFixed(3)}`;
        const publishKey = `${participant.entity.id}:${observationId}`;
        const report = {
          trackId: tacticalTrackNumber(track.targetId),
          originSensorId: track.originSensorId ?? `${participant.entity.id}:sensor`,
          observationId,
          relayChain: [],
          observedAt: track.lastUpdate,
          position: track.position,
          velocity: track.velocity,
          classification: track.classification,
          quality: track.quality,
          uncertainty: track.uncertainty,
          priority: track.classification === "unknown" ? "threat" : "routine",
        } as const;
        if (this.activeLink11ParticipantIds.has(participant.entity.id) &&
          !this.externalLink11Published.has(publishKey)) {
          this.externalLink11Published.set(publishKey,time);
          this.link11.publishTrack(participant.entity.id,report,time);
        }
        if (this.activeLink16ParticipantIds.has(participant.entity.id) &&
          !this.externalLink16Published.has(publishKey)) {
          this.externalLink16Published.set(publishKey,time);
          this.link16.publishTrack(participant.entity.id,report,time);
        }
      }
    }
    if (this.cecEnabled) {
      const composite = this.cec.update(time);
      this.group.userData.cecTracks = composite;
      this.group.userData.cecState = this.cec.network.roster.length ? "active" : "standby";
      this.group.userData.cecMeasurementCount = this.cec.measurements.length;
      this.group.userData.cecPendingMessages = this.cec.network.pending;
      this.group.userData.cecEnabled = true;
      for (const track of composite)
        if (track.lastMeasurementAt === time)
          this.emit(time, "guidance", `CEC COMPOSITE TRACK READY / ${track.targetId} / ${track.contributors.join("+")} / ${track.engagementQuality.toUpperCase()}`, { targetTrackId: track.id, entityId: track.targetId });
    } else {
      this.group.userData.cecTracks = [];
      this.group.userData.cecState = "off";
      this.group.userData.cecMeasurementCount = 0;
      this.group.userData.cecPendingMessages = 0;
      this.group.userData.cecEnabled = false;
    }
    for (const [key,publishedAt] of this.externalLink11Published)
      if(time-publishedAt>30)this.externalLink11Published.delete(key);
    for (const [key, publishedAt] of this.externalLink16Published)
      if (time - publishedAt > 20) this.externalLink16Published.delete(key);
    this.link16.update(time);
    this.link11.update(time);
    for (const aircraft of this.aircraft) {
      this.ageNetworkTracks(aircraft, time);
      if (this.activeLink16ParticipantIds.has(aircraft.id))
        this.receiveLink16Tracks(aircraft, time);
      if (this.activeLink11ParticipantIds.has(aircraft.id))
        this.receiveLink11Tracks(aircraft, time);
    }
    for (const participant of tacticalParticipants) {
      if (!this.activeLink16ParticipantIds.has(participant.entity.id)) continue;
      const cues = this.link16.drainInbox(participant.entity.id)
        .filter((delivery) => time - delivery.report.observedAt <= 8)
        .map((delivery): AirTrack => {
          const report = delivery.report,
            age = Math.max(0, time - report.observedAt);
          return {
            targetId: `link16:${report.trackId}`,
            position: report.position.clone().addScaledVector(report.velocity, age),
            velocity: report.velocity.clone(),
            quality: clamp(report.quality * 0.85 - age * 0.018, 0.03, 0.82),
            uncertainty: report.uncertainty + 8 + age * 1.4,
            lastUpdate: report.observedAt,
            classification: (
              report.classification === "aircraft" || report.classification === "ship"
                ? report.classification
                : "unknown") as AirTrack["classification"],
            targetRole: report.targetRole,
            passive: report.passive ? { source: report.sensorMode === "irst" || report.sensorMode === "esm" ? report.sensorMode : "passive-fusion", bearingDeg: report.passiveBearingDeg ?? 0, bearingUncertaintyDeg: report.passiveBearingUncertaintyDeg ?? 12, rangeEstimate: report.rangeEstimate, rangeUncertainty: report.rangeUncertainty, signalStrength: report.passiveSignalStrength ?? report.quality, emitterType: report.passiveEmitterType, emitterId: report.passiveEmitterId, passiveOnly: true } : undefined,
            source: "link16" as const,
            engagementQuality: "cue" as const,
            originSensorId: report.originSensorId,
            observationId: report.observationId,
            senderId: report.senderId,
            receivedAt: delivery.receivedAt,
          };
        });
      if (cues.length) this.externalLink16Cues.set(participant.entity.id, cues);
    }
    for (const participant of tacticalParticipants) {
      if(!this.activeLink11ParticipantIds.has(participant.entity.id))continue;
      const cues=this.link11.drainInbox(participant.entity.id)
        .filter(delivery=>time-delivery.report.observedAt<=24)
        .map((delivery):AirTrack=>{
          const report=delivery.report, age=Math.max(0,time-report.observedAt);
          return {targetId:`link11:${report.trackId}`,
            position:report.position.clone().addScaledVector(report.velocity,age),
            velocity:report.velocity.clone(),quality:clamp(report.quality*.68-age*.025,.03,.58),
            uncertainty:report.uncertainty+20+age*2.8,lastUpdate:report.observedAt,
            classification:(report.classification==="aircraft"||report.classification==="ship"?report.classification:"unknown") as AirTrack["classification"],
            targetRole:report.targetRole,
            passive: report.passive ? { source: report.sensorMode === "irst" || report.sensorMode === "esm" ? report.sensorMode : "passive-fusion", bearingDeg: report.passiveBearingDeg ?? 0, bearingUncertaintyDeg: report.passiveBearingUncertaintyDeg ?? 16, rangeEstimate: report.rangeEstimate, rangeUncertainty: report.rangeUncertainty, signalStrength: report.passiveSignalStrength ?? report.quality, emitterType: report.passiveEmitterType, emitterId: report.passiveEmitterId, passiveOnly: true } : undefined,
            source:"link11",engagementQuality:"cue",originSensorId:report.originSensorId,
            observationId:report.observationId,senderId:report.senderId,receivedAt:delivery.receivedAt};
        });
      if(cues.length)this.externalLink11Cues.set(participant.entity.id,cues);
    }
    this.pruneExternalCues(time);
    this.sovietGci.update(
      time,
      this.aircraft
        .filter((aircraft) => aircraft.side === "red" && aircraft.formationIndex === 0)
        .map((aircraft) => ({
          id: aircraft.id,
          platformId: aircraft.definition.id,
          position: aircraft.position,
          velocity: aircraft.velocity,
          alive: aircraft.alive,
        })),
      this.aircraft
        .filter((aircraft) => aircraft.side === "blue")
        .map((aircraft) => ({
          id: aircraft.id,
          position: aircraft.position,
          velocity: aircraft.velocity,
          radarCrossSection: aircraft.radarCrossSection,
          alive: aircraft.alive,
        })),
    );
    this.sovietSead.update(this.sovietCommandEra, time, this.aircraft, this.armEmitters);
    this.aewCommandNetwork.update(
      time,
      this.aircraft.flatMap(aircraft=>{
        const command=aircraft.definition.aewCommand;
        return command&&aircraft.mission==="aew"?[{id:aircraft.id,side:aircraft.side,position:aircraft.position,velocity:aircraft.velocity,alive:aircraft.alive,mode:command.mode,controllerCapacity:command.controllerCapacity,commandDelay:command.commandDelay,commandLife:command.commandLife,reliability:command.reliability,fighterPlatformIds:command.fighterPlatformIds,tracks:[...aircraft.tracks.values()]}]:[];
      }),
      this.aircraft.map(aircraft=>({id:aircraft.id,side:aircraft.side,platformId:aircraft.definition.id,position:aircraft.position,alive:aircraft.alive})),
    );
    for(const command of this.aewCommandNetwork.active(time)){
      if(this.seenAewCommands.has(command.id))continue;
      this.seenAewCommands.add(command.id);
      const participant=this.aircraft.find(aircraft=>aircraft.id===command.participantId);
      this.emit(time,"guidance",`${participant?.definition.name??command.participantId} AEW COMMAND RECEIVED / ${command.controllerTrackId} / ${command.mode.toUpperCase()} / Q ${Math.round(command.quality*100)}% / CUE ONLY / NO WEAPON AUTHORITY`);
    }
    for (const aircraft of this.aircraft) {
      if (this.cecEnabled && aircraft.side === "blue" && aircraft.definition.id === "E-2C") {
        this.cec.register({ id: aircraft.id, side: "blue", position: aircraft.position,
          cecCapable: true, alive: aircraft.alive, receiveEnabled: aircraft.alive,
          transmitEnabled: aircraft.alive, timeSyncQuality: aircraft.definition.datalink?.timeSyncQuality ?? .7 });
      }
      const command = this.sovietGci.commandFor(aircraft.id, time);
      if (!command || this.seenGciCommands.has(command.id)) continue;
      this.seenGciCommands.add(command.id);
      this.emit(
        time,
        "guidance",
        `${aircraft.definition.name} GCI COMMAND RECEIVED / ${command.controllerTrackId} / ${command.commandMode.toUpperCase()} / Q ${Math.round(command.quality * 100)}% / ALT ${Math.round(command.commandedAltitude * SENSOR_ALTITUDE_METERS_PER_UNIT)}M / SPD ${Math.round(command.commandedSpeed * 360)}KMH / RADAR ${Math.round(command.radarActivationRange * 100)}M / VALID ${(command.expiresAt - time).toFixed(1)}S`,
      );
    }
    this.sovietMaritimeTargeting.update(
      time,
      this.aircraft
        .filter((aircraft) => aircraft.side === "red" && aircraft.formationIndex === 0)
        .map((aircraft) => ({
          id: aircraft.id,
          platformId: aircraft.definition.id,
          position: aircraft.position,
          alive: aircraft.alive,
        })),
      (context.targets ?? [context.blueShip])
        .filter((target) => target.side === "blue" && target.kind === "ship")
        .map((target) => ({
          id: target.id,
          position: target.position,
          velocity: target.velocity,
          radarCrossSection: target.radarCrossSection,
          alive: target.alive,
        })),
    );
    for (const aircraft of this.aircraft) {
      const cue = this.sovietMaritimeTargeting.cueFor(aircraft.id, time);
      if (!cue || this.seenMaritimeCues.has(cue.id)) continue;
      this.seenMaritimeCues.add(cue.id);
      this.emit(
        time,
        "guidance",
        `${aircraft.definition.name} ${cue.source.toUpperCase()} TARGET AREA RECEIVED / ${cue.reportTrackId} / Q ${Math.round(cue.quality * 100)}% / ERROR ${Math.round(cue.uncertaintyMajor)}x${Math.round(cue.uncertaintyMinor)} / CUE ONLY`,
      );
    }
    const fleetParticipants = this.aircraft
      .filter((aircraft) => aircraft.side === "red" && aircraft.formationIndex === 0)
      .map((aircraft) => ({
        id: aircraft.id,
        platformId: aircraft.definition.id,
        position: aircraft.position,
        alive: aircraft.alive,
      }));
    const fleetTargetAreas = new Map(fleetParticipants.flatMap((participant) => {
      const cue = this.sovietMaritimeTargeting.cueFor(participant.id, time);
      return cue ? [[participant.id, {
        reportTrackId: cue.reportTrackId,
        estimatedPosition: cue.estimatedPosition,
        launchRegionCenter: cue.launchRegionCenter,
        quality: cue.quality,
        observedAt: cue.observedAt,
        expiresAt: cue.expiresAt,
      }] as const] : [];
    }));
    this.sovietFleetCommand.update(
      time,
      context.redShip
        ? {
            id: context.redShip.id,
            label: "SURFACE FLAG RELAY",
            alive: context.redShip.alive,
            health: context.redShip.alive ? 1 : 0,
          }
        : {
            id: "soviet-fleet-command-post",
            label: "FLEET COMMAND POST",
            alive: true,
            health: 1,
          },
      fleetParticipants,
      fleetTargetAreas,
    );
    for (const aircraft of this.aircraft) {
      const order = this.sovietFleetCommand.orderFor(aircraft.id, time);
      if (!order || this.seenFleetOrders.has(order.id)) continue;
      this.seenFleetOrders.add(order.id);
      this.emit(
        time,
        "guidance",
        `${aircraft.definition.name} FLEET STRIKE ORDER RECEIVED / ${order.id} / SOURCE ${order.sourceReportTrackId} / ATTACK ${order.attackWindowStart.toFixed(1)}-${order.attackWindowEnd.toFixed(1)} / NO WEAPON AUTHORITY`,
      );
    }
    for (const leader of this.aircraft.filter((aircraft) =>
      aircraft.side === "red" && aircraft.definition.id === "TU-16K" && aircraft.formationIndex === 0)) {
      const order = this.sovietFleetCommand.orderFor(leader.id, time);
      const cue = this.sovietMaritimeTargeting.cueFor(leader.id, time);
      this.sovietSalvoCoordinator.update({
        time,
        order,
        participants: this.aircraft
          .filter((aircraft) => aircraft.formationId === leader.formationId && aircraft.definition.id === "TU-16K")
          .map((aircraft) => ({
            id: aircraft.id,
            formationId: aircraft.formationId,
            position: aircraft.position,
            alive: aircraft.alive,
            weaponReady: (aircraft.ammo.get("KSR-5") ?? 0) > 0 &&
              aircraft.hardpoints.some((hardpoint) => hardpoint.weaponId === "KSR-5" && hardpoint.state === "ready"),
          })),
        targetArea: cue ? {
          reportTrackId: cue.reportTrackId,
          estimatedPosition: cue.estimatedPosition,
        } : undefined,
        weaponSpeed: AIR_WEAPONS["KSR-5"].speed,
        desiredArrivalOverride: this.acommander.orderFor(leader.id, time)?.jointTotAt ?? undefined,
      });
    }
    this.updateAcommander(time, context);
    for (const aircraft of this.aircraft) {
      const plan = this.sovietSalvoCoordinator.planFor(aircraft.id, time);
      if (!plan || this.seenSalvoPlans.has(plan.id)) continue;
      this.seenSalvoPlans.add(plan.id);
      this.emit(
        time,
        "guidance",
        `${aircraft.definition.name} SALVO ASSIGNMENT / AIRFRAME ${aircraft.id} / ${plan.waveId} / ROUND ${plan.sequence}/${plan.total} / RELEASE ${plan.releaseAt.toFixed(1)} / ARRIVAL ${plan.plannedArrivalAt.toFixed(1)} / SOURCE ${plan.sourceReportTrackId}`,
      );
    }
    this.updateDecoys(dt);
    this.updateCountermeasurePrograms(time);
    if (this.activeAdvancedAirAi && time >= this.nextFormationTacticsUpdate) {
      this.updateFormationTactics(time);
      this.nextFormationTacticsUpdate = time + 0.75;
    }
    for (const a of this.aircraft) {
      this.updateFormationState(a);
      this.updateAircraft(a, time, dt, context);
      this.updateFlightVisuals(a, time, dt);
      this.updateDamageVisuals(a, time);
    }
    this.updateHardpointReleases(time);
    for (const m of this.missiles) this.updateMissile(m, time, dt, context);
  }

  private updateFormationTactics(_time: number) {
    const formationIds = new Set(
      this.aircraft.filter((aircraft) => aircraft.alive)
        .map((aircraft) => aircraft.formationId),
    );
    for (const formationId of formationIds) {
      const members = this.aircraft
        .filter((aircraft) => aircraft.formationId === formationId)
        .sort((left, right) => left.formationIndex - right.formationIndex);
      const assignedClassification = members.some((member) =>
        member.mission === "anti-ship") ? "ship" : "aircraft";
      let bindings = this.formationPerceptionBindings.get(formationId);
      if (!bindings) {
        bindings = {
          targetByTrackNumber: new Map(),
          trackNumberByTarget: new Map(),
          nextSerial: 1,
        };
        this.formationPerceptionBindings.set(formationId, bindings);
      }
      const contactsByNumber = new Map<string, FormationContactObservation>();
      for (const member of members) {
        const pilotBindings = this.perceptionBindings.get(member.id);
        if (!pilotBindings) continue;
        for (const contact of member.pilotPerception.contacts.values()) {
          if (contact.classification !== assignedClassification ||
              contact.source === "memory")
            continue;
          const targetId = pilotBindings.targetByTrackNumber.get(contact.trackNumber);
          if (!targetId) continue;
          let formationTrack = bindings.trackNumberByTarget.get(targetId);
          if (!formationTrack) {
            formationTrack = `F-${String(bindings.nextSerial++).padStart(4, "0")}`;
            bindings.trackNumberByTarget.set(targetId, formationTrack);
            bindings.targetByTrackNumber.set(formationTrack, targetId);
          }
          const previous = contactsByNumber.get(formationTrack);
          const candidate = {
            trackNumber: formationTrack,
            quality: contact.quality,
            uncertainty: contact.uncertainty,
            threat: Math.max(0.1, contact.quality *
              (1 - Math.min(0.8, contact.uncertainty / 100))),
            observerSlots: [member.formationIndex],
          };
          if (!previous || candidate.quality > previous.quality)
            contactsByNumber.set(formationTrack, {
              ...candidate,
              observerSlots: [...new Set([
                ...(previous?.observerSlots ?? []),
                member.formationIndex,
              ])],
            });
          else if (!previous.observerSlots.includes(member.formationIndex))
            contactsByNumber.set(formationTrack, {
              ...previous,
              observerSlots: [...previous.observerSlots, member.formationIndex],
            });
        }
      }
      const plan = planFormationTactics({
        members: members.map((member) => {
          const supportedWeapon = this.missiles.find((missile) =>
            missile.alive && missile.shooterId === member.id &&
            (!missile.seekerAcquired ||
              missile.definition.guidance === "semi-active-radar"));
          const visibleTrackNumbers = [...contactsByNumber.values()]
            .filter((contact) =>
              contact.observerSlots.includes(member.formationIndex))
            .map((contact) => contact.trackNumber);
          // A fighter with its own usable contact may tactically detach from
          // close station to prosecute an intercept. Physical formation error
          // must not permanently suppress an otherwise legal shooter.
          const independentIntercept =
            (member.mission === "cap" || member.mission === "intercept" ||
              member.mission === "escort") &&
            member.missionPlanningState.phase === "commit" &&
            visibleTrackNumbers.length > 0;
          return {
            slot: member.formationIndex,
            alive: member.alive,
            threatened: member.missileWarnings.size > 0 ||
              member.state === "defending",
            joined: member.formationIndex === 0 ||
              member.formationStatus === "joined" || independentIntercept,
            weaponReady: [...member.ammo.values()].some((count) => count > 0) &&
              (member.subsystemHealth.get("weapons") ?? 0) > 20,
            supportingWeapon: Boolean(supportedWeapon),
            supportedTrackNumber: supportedWeapon
              ? bindings.trackNumberByTarget.get(supportedWeapon.targetId) ?? null
              : null,
            visibleTrackNumbers,
          };
        }),
        contacts: [...contactsByNumber.values()],
        allowCoordinatedSalvo: members.some((member) =>
          member.mission === "anti-ship"),
      });
      for (const assignment of plan.assignments) {
        const member = members.find((candidate) =>
          candidate.formationIndex === assignment.slot);
        if (!member) continue;
        member.tacticalState.formationRole = assignment.role;
        member.tacticalState.formationCommandSlot = assignment.commandSlot;
        member.tacticalState.formationTrackNumber = assignment.assignedTrackNumber;
        const commander = members.find((candidate) =>
          candidate.formationIndex === assignment.commandSlot && candidate.alive);
        if (member.formationIndex !== assignment.commandSlot && commander)
          member.leaderId = commander.id;
      }
    }
  }

  private ageNetworkTracks(aircraft: AirPlatformInstance, time: number) {
    const previous = new Map(aircraft.networkTracks);
    advanceAirTracks(aircraft.networkTracks, 0, time);
    for (const [id, track] of previous)
      if (!aircraft.networkTracks.has(id))
        this.recordTacticalNetworkDecision({
          network: track.source === "link11" ? "link11" : "link16",
          kind: "cue-expired",
          time,
          participantId: aircraft.id,
          trackId: id,
        });
  }

  private receiveLink16Tracks(aircraft: AirPlatformInstance, time: number) {
    for (const delivery of this.link16.drainInbox(aircraft.id)) {
      const report = delivery.report;
      if (time - report.observedAt > 8 || report.side !== aircraft.side) continue;
      const age = Math.max(0, time - report.observedAt),
        quality = clamp(report.quality * 0.85 - age * 0.018, 0.03, 0.82),
        uncertainty = report.uncertainty + 8 + age * 1.4,
        networkTrackId = `link16:${report.trackId}`,
        existing = aircraft.networkTracks.get(networkTrackId);
      if (existing && existing.quality > quality && existing.lastUpdate >= report.observedAt)
        continue;
      aircraft.networkTracks.set(networkTrackId, {
        targetId: networkTrackId,
        position: report.position.clone().addScaledVector(report.velocity, age),
        velocity: report.velocity.clone(),
        quality,
        uncertainty,
        lastUpdate: report.observedAt,
        classification:
          report.classification === "aircraft" || report.classification === "ship"
            ? report.classification
            : "unknown",
        source: "link16",
        engagementQuality: "cue",
        originSensorId: report.originSensorId,
        observationId: report.observationId,
        senderId: report.senderId,
        receivedAt: delivery.receivedAt,
      });
    }
  }

  private receiveLink11Tracks(aircraft: AirPlatformInstance, time: number) {
    for (const delivery of this.link11.drainInbox(aircraft.id)) {
      const report = delivery.report;
      if (time - report.observedAt > 24 || report.side !== aircraft.side) continue;
      const age = Math.max(0, time - report.observedAt),
        quality = clamp(report.quality * 0.68 - age * 0.025, 0.03, 0.58),
        uncertainty = report.uncertainty + 20 + age * 2.8,
        networkTrackId = `link11:${report.trackId}`,
        existing = aircraft.networkTracks.get(networkTrackId);
      if (existing && existing.quality > quality && existing.lastUpdate >= report.observedAt)
        continue;
      aircraft.networkTracks.set(networkTrackId, {
        targetId: networkTrackId,
        position: report.position.clone().addScaledVector(report.velocity, age),
        velocity: report.velocity.clone(),
        quality,
        uncertainty,
        lastUpdate: report.observedAt,
        classification:
          report.classification === "aircraft" || report.classification === "ship"
            ? report.classification
            : "unknown",
        targetRole: report.targetRole,
        passive: report.passive
          ? {
              source:
                report.sensorMode === "irst" || report.sensorMode === "esm"
                  ? report.sensorMode
                  : "passive-fusion",
              bearingDeg: report.passiveBearingDeg ?? 0,
              bearingUncertaintyDeg: report.passiveBearingUncertaintyDeg ?? 16,
              rangeEstimate: report.rangeEstimate,
              rangeUncertainty: report.rangeUncertainty,
              signalStrength: report.passiveSignalStrength ?? report.quality,
              emitterType: report.passiveEmitterType,
              emitterId: report.passiveEmitterId,
              passiveOnly: true,
            }
          : undefined,
        source: "link11",
        engagementQuality: "cue",
        originSensorId: report.originSensorId,
        observationId: report.observationId,
        senderId: report.senderId,
        receivedAt: delivery.receivedAt,
      });
    }
  }

  link16Diagnostics() {
    return this.link16.diagnostics();
  }

  link11Diagnostics() { return this.link11.diagnostics(); }

  damageManagementDiagnostics() {
    if (!this.activeAdvancedAirAi) return [];
    return this.aircraft.map((aircraft) => {
      const plan = planDamageFlight({
        mission: aircraft.mission,
        maximumLoadFactor: aircraft.definition.flight.maxLoadFactor,
        structureHealth: aircraft.subsystemHealth.get("structure") ?? 0,
        leftEngineHealth: aircraft.subsystemHealth.get("left-engine") ?? 0,
        rightEngineHealth: aircraft.subsystemHealth.get("right-engine") ?? 0,
        radarHealth: aircraft.subsystemHealth.get("radar") ?? 0,
        flightControlHealth: aircraft.subsystemHealth.get("flight-control") ?? 0,
        weaponSystemHealth: aircraft.subsystemHealth.get("weapons") ?? 0,
        alternativeCloseWeaponAvailable: [...aircraft.ammo.entries()].some(
          ([weaponId, count]) => count > 0 &&
            AIR_WEAPONS[weaponId].guidance === "infrared",
        ),
      });
      return { aircraftId: aircraft.id, ...plan };
    });
  }

  sovietGciDiagnostics(time = this.currentTime) {
    return this.sovietGci.diagnostics(time);
  }

  gciCommandFor(participantId: string, time = this.currentTime) {
    return this.sovietGci.commandFor(participantId, time);
  }

  sovietSeadEmitterCueFor(participantId: string, time = this.currentTime) {
    return typeof (this.sovietGci as any).seadEmitterCueFor === "function"
      ? this.sovietGci.seadEmitterCueFor(participantId, time)
      : undefined;
  }

  sovietMaritimeTargetingDiagnostics(time = this.currentTime) {
    return this.sovietMaritimeTargeting.diagnostics(time);
  }

  maritimeTargetAreaCueFor(participantId: string, time = this.currentTime) {
    return this.sovietMaritimeTargeting.cueFor(participantId, time);
  }

  sovietRadarStandbyParticipants() {
    return [...this.radarStandbyParticipants];
  }

  sovietFleetCommandDiagnostics(time = this.currentTime) {
    return this.sovietFleetCommand.diagnostics(time);
  }

  sovietFleetOrderFor(participantId: string, time = this.currentTime) {
    return this.sovietFleetCommand.orderFor(participantId, time);
  }

  sovietSalvoDiagnostics(time = this.currentTime) {
    return this.sovietSalvoCoordinator.diagnostics(time);
  }

  sovietSalvoPlanFor(participantId: string, time = this.currentTime) {
    return this.sovietSalvoCoordinator.planFor(participantId, time);
  }

  sovietSeadAssignments(time = this.currentTime) {
    return this.sovietSead.snapshot(time);
  }

  sovietSeadAssignmentFor(participantId: string, time = this.currentTime) {
    return this.sovietSead.assignmentFor(participantId, time);
  }

  setAcommanderMode(mode: AcommanderMode) {
    this.acommander.setMode(mode);
    if (mode !== "off") void this.acommander.ensureWeightsLoaded();
  }

  acommanderMode(): AcommanderMode {
    return this.acommander.getMode();
  }

  acommanderObservation(time = this.currentTime) {
    return this.acommander.observation(time);
  }

  private updateAcommander(time: number, context: AirScenarioContext) {
    if (this.acommander.getMode() === "off") return;
    const redAir = this.aircraft.filter((a) => a.side === "red" && a.alive);
    const totalRedInit = Math.max(this.acommanderInitialRedCount, redAir.length + (context.redShip ? 1 : 0));
    this.acommanderInitialRedCount = totalRedInit;

    const redUnits: AcommanderRedUnitInput[] = [];
    if (context.redShip && context.redShip.alive) {
      const tel = context.redShipTelemetry;
      redUnits.push({
        id: context.redShip.id,
        kind: "ship",
        roleCapability: { antiShip: (tel ? tel.ammoCount > 0 : true) ? 1 : 0, sead: 0, escort: 0, aew: 0 },
        position: [context.redShip.position.x, context.redShip.position.y, context.redShip.position.z],
        velocity: [context.redShip.velocity.x, context.redShip.velocity.y, context.redShip.velocity.z],
        maxWeaponRange: 760,
        missileSpeed: 9.2,
        // A11: Use real Red ship health, ammo, readiness, and emission state.
        antiShipAmmoRatio: tel ? Math.max(0, Math.min(1, tel.antiShipAmmoRatio)) : 1,
        armAmmoRatio: 0,
        aaAmmoRatio: 1,
        ammoCount: tel ? Math.max(0, tel.ammoCount) : 1,
        health: tel ? Math.max(0, Math.min(1, tel.health)) : 1,
        speed: context.redShip.velocity.length(),
        radarSilent: tel ? tel.radarSilent : context.redShip.emissionState?.radarEmitting === false,
        launcherReady: tel ? tel.launcherReady : true,
        weaponsHoldUntil: 0,
        aiControl: tel?.aiControl ?? "acommander",
        lockedRole: "none",
      });
    }
    for (const a of redAir) {
      const ksr = a.ammo.get("KSR-5") ?? 0;
      const arm = a.ammo.get("Kh-31P-C") ?? 0;
      const aa = (a.ammo.get("R-27R") ?? 0) + (a.ammo.get("R-73") ?? 0);
      // A11: Divide by real initial loadout capacity instead of hardcoded 2/4.
      const ksrMax = Math.max(1, a.initialAmmo?.["KSR-5"] ?? ksr);
      const armMax = Math.max(1, a.initialAmmo?.["Kh-31P-C"] ?? arm);
      const aaMax = Math.max(1, (a.initialAmmo?.["R-27R"] ?? 0) + (a.initialAmmo?.["R-73"] ?? 0) || aa);
      const isAew = a.definition.id === "TU-126";
      const isSead = a.definition.id === "MIG-29A-SEAD";
      const isStrike = a.definition.id === "TU-16K";
      const isEscort = a.definition.id === "MIG-29A";
      const lockedRole = isAew ? "aew" : a.mission === "egress" ? "egress" : a.mission === "return" ? "return" : "none";
      redUnits.push({
        id: a.id,
        kind: "air",
        roleCapability: { antiShip: isStrike ? 1 : 0, sead: isSead ? 1 : 0, escort: isEscort ? 1 : 0, aew: isAew ? 1 : 0 },
        position: [a.position.x, a.position.y, a.position.z],
        velocity: [a.velocity.x, a.velocity.y, a.velocity.z],
        maxWeaponRange: isStrike ? 680 : isSead ? 520 : isEscort ? 320 : 0,
        missileSpeed: isStrike ? AIR_WEAPONS["KSR-5"].speed : isSead ? 14.2 : 12.0,
        antiShipAmmoRatio: isStrike ? Math.min(1, ksr / ksrMax) : 0,
        armAmmoRatio: isSead ? Math.min(1, arm / armMax) : 0,
        aaAmmoRatio: isEscort ? Math.min(1, aa / aaMax) : 0,
        ammoCount: ksr + arm + aa,
        health: Math.max(0, Math.min(1, (a.subsystemHealth.get("structure") ?? 100) / 100)),
        speed: a.velocity.length(),
        radarSilent: this.radarStandbyParticipants.has(a.id),
        launcherReady: a.hardpoints.some((hp) => hp.state === "ready"),
        weaponsHoldUntil: a.scenarioWeaponsHoldUntil ?? 0,
        // A01: Respect per-formation aiControl ("scripted" units are never overridden).
        aiControl: a.aiControl ?? "acommander",
        lockedRole,
        formationId: a.formationId,
      });
    }

    // STRICTLY Red-observed fog-of-war tracks (maritime areas + GCI commands + passive ESM tracks)
    const blueTrackMap = new Map<string, AcommanderBlueTrackInput>();
    for (const a of redAir) {
      const cue = this.sovietMaritimeTargeting.cueFor(a.id, time);
      if (cue && !blueTrackMap.has(cue.reportTrackId)) {
        blueTrackMap.set(cue.reportTrackId, {
          trackId: cue.reportTrackId,
          estimatedPosition: [cue.estimatedPosition.x, cue.estimatedPosition.y, cue.estimatedPosition.z],
          estimatedVelocity: [0, 0, 0],
          classification: "ship",
          quality: cue.quality,
          uncertainty: cue.uncertaintyMajor,
          esmStrength: cue.source === "legenda" ? 0.85 : 0.65,
          observedSamDensity: 0,
          ageSeconds: Math.max(0, time - cue.observedAt),
        });
      }
      const gci = this.sovietGci.commandFor(a.id, time);
      if (gci && !blueTrackMap.has(gci.controllerTrackId)) {
        blueTrackMap.set(gci.controllerTrackId, {
          trackId: gci.controllerTrackId,
          estimatedPosition: [gci.interceptPoint.x, gci.interceptPoint.y, gci.interceptPoint.z],
          estimatedVelocity: [0, 0, 0],
          classification: "aircraft",
          quality: gci.quality,
          uncertainty: gci.uncertainty,
          esmStrength: 0.45,
          observedSamDensity: 0,
          ageSeconds: Math.max(0, time - gci.observedAt),
        });
      }
      for (const pTrack of a.passiveTracks.values()) {
        if (!blueTrackMap.has(pTrack.targetId)) {
          // A03: Preserve real passive track classification, velocity, and signal strength.
          const cls = pTrack.classification === "aircraft"
            ? (pTrack.targetRole === "aew" ? "aew" : "aircraft")
            : pTrack.classification === "ship"
              ? "ship"
              : "unknown";
          const sig = pTrack.passive?.signalStrength ?? 0;
          blueTrackMap.set(pTrack.targetId, {
            trackId: pTrack.targetId,
            estimatedPosition: [pTrack.position.x, pTrack.position.y, pTrack.position.z],
            estimatedVelocity: [pTrack.velocity.x, pTrack.velocity.y, pTrack.velocity.z],
            classification: cls,
            quality: pTrack.quality,
            uncertainty: pTrack.uncertainty,
            esmStrength: Math.max(0, Math.min(1, sig)),
            observedSamDensity: 0,
            ageSeconds: Math.max(0, time - pTrack.lastUpdate),
          });
        }
      }
    }

    const fleetDiag = this.sovietFleetCommand.diagnostics(time);
    const eraKey = this.sovietCommandEra ?? "ntu-1980s";
    const eraRank = eraKey === "early-cold-war" ? 0 : eraKey === "ocean-navy" ? 1 : eraKey === "ntu-1980s" ? 2 : 3;
    const baseRel = eraKey === "early-cold-war" ? 0.08 : eraKey === "ocean-navy" ? 0.8 : eraKey === "ntu-1980s" ? 0.88 : 0.92;
    // A02: Multiply commsReliability by live space-weather propagation snapshot.
    const sw = this.currentSpaceWeather;
    const swRel = sw ? Math.max(0.02, sw.vhfUhfReliability * 0.6 + sw.satelliteReliability * 0.4) : 1.0;
    const swAtten = sw ? sw.intensity : 0;
    const effRel = fleetDiag.enabled ? Math.min(0.98, baseRel * swRel) : 0.08;
    const nodeAlive = context.redShip ? context.redShip.alive : fleetDiag.nodeAlive;
    const redAliveNow = redAir.length + (context.redShip?.alive ? 1 : 0);

    this.acommander.update({
      redUnits,
      blueTracks: [...blueTrackMap.values()],
      context: {
        time,
        worldUnitsPerKm: this.worldUnitsPerKm ?? 10,
        commsReliability: effRel,
        commsDelaySeconds: Math.max(1.5, (fleetDiag.meanDelay || 2.5) * (1 + swAtten * 1.4)),
        commandNodeAlive: nodeAlive,
        commandNodeHealth: nodeAlive ? (context.redShipTelemetry?.health ?? 1) : 0,
        spaceWeatherAttenuation: swAtten,
        eraIndex: eraRank,
        redForceRatio: Math.min(1, redAliveNow / Math.max(1, totalRedInit)),
        mode: this.acommander.getMode(),
        exclusionZones: context.acommanderExclusionZones ?? [],
        weatherFronts: context.acommanderWeatherFronts ?? [],
      },
    });
  }

  acommanderOrderFor(unitId: string, time = this.currentTime) {
    return this.acommander.orderFor(unitId, time);
  }

  sovietC2Observation(time = this.currentTime): SovietC2Observation {
    const context = this.group.userData.context as AirScenarioContext | undefined;
    const fleet = this.sovietFleetCommand.diagnostics(time);
    const fleetPosition = context?.redShip?.position.clone() ??
      new THREE.Vector3(420, 14, -940);
    const nodes = [
      {
        id: "soviet-gci-sector-1",
        kind: "gci-controller" as const,
        label: this.sovietGci.diagnostics(time).controller,
        position: SOVIET_GCI_CONTROLLER_POSITION.clone(),
        operational: this.sovietGci.diagnostics(time).enabled,
      },
      {
        id: fleet.nodeId,
        kind: "fleet-command" as const,
        label: fleet.nodeLabel,
        position: fleetPosition,
        operational: fleet.enabled && fleet.nodeAlive,
      },
    ];
    const gciCommands = this.aircraft.flatMap((aircraft) => {
      const command = this.sovietGci.commandFor(aircraft.id, time);
      return command ? [{
        id: command.id,
        participantId: aircraft.id,
        participantPosition: aircraft.position.clone(),
        controllerTrackId: command.controllerTrackId,
        interceptPoint: command.interceptPoint.clone(),
        quality: command.quality,
        uncertainty: command.uncertainty,
        commandedSpeed: command.commandedSpeed,
        radarActivationRange: command.radarActivationRange,
        commandMode: command.commandMode,
        deliveredAt: command.deliveredAt,
        expiresAt: command.expiresAt,
      }] : [];
    });
    const maritimeAreas = this.aircraft.flatMap((aircraft) => {
      const cue = this.sovietMaritimeTargeting.cueFor(aircraft.id, time);
      return cue ? [{
        id: cue.id,
        participantId: aircraft.id,
        reportTrackId: cue.reportTrackId,
        source: cue.source,
        estimatedPosition: cue.estimatedPosition.clone(),
        launchRegionCenter: cue.launchRegionCenter.clone(),
        uncertaintyMajor: cue.uncertaintyMajor,
        uncertaintyMinor: cue.uncertaintyMinor,
        uncertaintyBearing: cue.uncertaintyBearing,
        quality: cue.quality,
        deliveredAt: cue.deliveredAt,
        expiresAt: cue.expiresAt,
      }] : [];
    });
    const fleetOrders = this.aircraft.flatMap((aircraft) => {
      const order = this.sovietFleetCommand.orderFor(aircraft.id, time);
      return order ? [{
        id: order.id,
        participantId: aircraft.id,
        participantPosition: aircraft.position.clone(),
        commandNodeId: order.commandNodeId,
        sourceReportTrackId: order.sourceReportTrackId,
        approachPoint: order.approachPoint.clone(),
        attackWindowStart: order.attackWindowStart,
        attackWindowEnd: order.attackWindowEnd,
        deliveredAt: order.deliveredAt,
        expiresAt: order.expiresAt,
      }] : [];
    });
    const salvoAssignments = this.aircraft.flatMap((aircraft) => {
      const plan = this.sovietSalvoCoordinator.planFor(aircraft.id, time);
      return plan ? [{
        id: plan.id,
        waveId: plan.waveId,
        participantId: aircraft.id,
        participantPosition: aircraft.position.clone(),
        sourceOrderId: plan.sourceOrderId,
        sourceReportTrackId: plan.sourceReportTrackId,
        sequence: plan.sequence,
        total: plan.total,
        releaseAt: plan.releaseAt,
        plannedArrivalAt: plan.plannedArrivalAt,
        expiresAt: plan.expiresAt,
      }] : [];
    });
    return {
      era: this.sovietCommandEra ?? "ntu-1980s",
      enabled: this.sovietCommandEnabled,
      nodes,
      gciCommands,
      maritimeAreas,
      fleetOrders,
      salvoAssignments,
      acommander: this.acommander.observation(time),
      events: this.events.flatMap((event, index) => {
        const layer = event.text.includes("GCI COMMAND") ? "gci" as const
          : event.text.includes("TARGET AREA RECEIVED") ? "maritime" as const
          : event.text.includes("FLEET STRIKE ORDER") ? "fleet-command" as const
          : event.text.includes("SALVO ASSIGNMENT") ? "salvo" as const
          : undefined;
        return layer ? [{ id: `soviet-c2-event-${index}`, time: event.time, layer, text: event.text }] : [];
      }),
    };
  }

  private fleetOrderForAircraft(a: AirPlatformInstance, time: number) {
    return this.sovietFleetCommand.orderFor(a.id, time) ??
      (a.leaderId ? this.sovietFleetCommand.orderFor(a.leaderId, time) : undefined);
  }

  private strikeCommandAllowsRelease(a: AirPlatformInstance, time: number) {
    if (time < a.scenarioWeaponsHoldUntil) return false;
    // A04: Respect Acommander holdFire order across anti-ship & SEAD units (never override scripted units).
    if (a.side === "red" && a.aiControl !== "scripted") {
      const cmdOrder = this.acommander.orderFor(a.id, time);
      if (cmdOrder?.holdFire) return false;
    }
    if (a.scenarioLaunchZone && a.position.distanceTo(a.scenarioLaunchZone.center) > a.scenarioLaunchZone.radius)
      return false;
    if (a.scenarioStrikeWaveId)
      return this.strikeWaveRuntime.allows(a.scenarioStrikeWaveId, a.id);
    if (a.side !== "red" || a.mission !== "anti-ship") return true;
    const lostComms = this.lostCommsFormations.get(a.formationId);
    if (lostComms?.behavior === "preplanned-raid")
      return Boolean(this.sovietSalvoCoordinator.planFor(a.id, time));
    if (!this.sovietFleetCommand.diagnostics(time).enabled) return true;
    const order = this.fleetOrderForAircraft(a, time);
    if (!order) return time >= 15;
    const plan = this.sovietSalvoCoordinator.planFor(a.id, time);
    if (!plan) return false;
    return time >= plan.releaseAt && time <= order.attackWindowEnd;
  }

  tacticalCuesFor(participantId:string) {
    return [...(this.externalLink16Cues.get(participantId)??[]),
      ...(this.externalLink11Cues.get(participantId)??[])];
  }

  recordCueSearchUse(participantId: string, cue: AirTrack, time = this.currentTime) {
    if (cue.source !== "link11" && cue.source !== "link16") return;
    this.recordTacticalNetworkDecision({
      network: cue.source,
      kind: "cue-accepted-search",
      time,
      participantId,
      trackId: cue.targetId,
    });
    this.recordTacticalNetworkDecision({
      network: cue.source,
      kind: "weapon-authorization-rejected",
      time,
      participantId,
      trackId: cue.targetId,
    });
  }

  link16CuesFor(participantId: string) {
    return this.externalLink16Cues.get(participantId) ?? [];
  }

  link16Participants() {
    return [...this.activeLink16ParticipantIds];
  }

  link11Participants() { return [...this.activeLink11ParticipantIds]; }

  aewCommands(time=this.currentTime){return this.aewCommandNetwork.active(time);}

  private recordTacticalNetworkDecision(
    decision: Omit<TacticalNetworkDecisionView, "id">,
  ) {
    const key = `${decision.kind}:${decision.participantId}:${decision.trackId}:${decision.organicTargetId ?? ""}`;
    if (this.tacticalNetworkDecisionKeys.has(key)) return;
    this.tacticalNetworkDecisionKeys.add(key);
    this.tacticalNetworkDecisions.push({
      ...decision,
      id: `${key}:${++this.tacticalNetworkDecisionSerial}`,
    });
    if (decision.kind === "cue-expired")
      for (const recordedKey of [...this.tacticalNetworkDecisionKeys])
        if (recordedKey.includes(`:${decision.participantId}:${decision.trackId}:`))
          this.tacticalNetworkDecisionKeys.delete(recordedKey);
    if (this.tacticalNetworkDecisions.length > 512)
      this.tacticalNetworkDecisions.splice(0, this.tacticalNetworkDecisions.length - 512);
  }

  private pruneExternalCues(time: number) {
    const prune = (network: "link11" | "link16", store: Map<string, AirTrack[]>) => {
      const maximumAge = network === "link11" ? 24 : 8;
      for (const [participantId, tracks] of store) {
        const retained = tracks.filter((track) => time - track.lastUpdate <= maximumAge && track.quality >= 0.04);
        for (const track of tracks)
          if (!retained.includes(track))
            this.recordTacticalNetworkDecision({ network, kind: "cue-expired", time, participantId, trackId: track.targetId });
        if (retained.length) store.set(participantId, retained);
        else store.delete(participantId);
      }
    };
    prune("link11", this.externalLink11Cues);
    prune("link16", this.externalLink16Cues);
  }

  tacticalNetworkObservation(time = this.currentTime): TacticalNetworkObservation {
    const context = this.group.userData.context as AirScenarioContext | undefined;
    const link11Diagnostics = this.link11.diagnostics();
    const tracks: TacticalNetworkTrackView[] = [];
    const seen = new Set<string>();
    const appendTrack = (track: AirTrack) => {
      if ((track.source !== "link11" && track.source !== "link16") || seen.has(track.targetId)) return;
      seen.add(track.targetId);
      tracks.push({id:track.targetId,network:track.source,position:track.position.clone(),
        uncertainty:track.uncertainty,quality:track.quality,age:Math.max(0,time-track.lastUpdate),
        classification:track.classification,senderId:track.senderId,
        sensorMode: track.passive?.source,
        passive: !!track.passive,
        bearingOnly: !!track.passive && !track.passive.rangeEstimate,
        rangeEstimate: track.passive?.rangeEstimate,
        rangeUncertainty: track.passive?.rangeUncertainty});
    };
    for(const cues of this.externalLink11Cues.values())for(const track of cues)appendTrack(track);
    for(const cues of this.externalLink16Cues.values())for(const track of cues)appendTrack(track);
    for(const aircraft of this.aircraft)for(const track of aircraft.networkTracks.values())appendTrack(track);
    return {
      era:context?.datalinkEra??"link16-modernized",
      enabled:context?.datalinkEnabled??context?.link16Enabled??true,
      nodes:[
        ...this.link11.participantStates().map(node=>({...node,network:"link11" as const,
          role:(node.id===link11Diagnostics.netControlStation?"ncs":"participant") as "ncs"|"participant"})),
        ...this.link16.participantStates().map(node=>({...node,network:"link16" as const,role:"participant" as const})),
      ],
      tracks,
      activities:[...this.link11.recentActivities(time),...this.link16.recentActivities(time)]
        .sort((a,b)=>a.time-b.time),
      decisions:this.tacticalNetworkDecisions.filter((decision)=>time-decision.time<=30),
      link11:link11Diagnostics,
      link16:this.link16.diagnostics(),
    };
  }

  private updateFlightVisuals(aircraft: AirPlatformInstance, time: number, dt: number) {
    const speedRatio = clamp(
        aircraft.velocity.length() / aircraft.definition.flight.maxSpeed,
        0,
        1,
      ),
      engineHealth =
        ((aircraft.subsystemHealth.get("left-engine") ?? 0) +
          (aircraft.subsystemHealth.get("right-engine") ?? 0)) /
        200,
      exhausts = aircraft.model.userData.exhausts as THREE.Mesh[] | undefined,
      contrails = aircraft.model.userData.contrails as THREE.Mesh[] | undefined;
    updateAewModelAnimation(
      aircraft.model,
      dt,
      aircraft.alive && (aircraft.subsystemHealth.get("radar") ?? 0) > 5,
      speedRatio,
    );
    const modeVisual = aircraft.thrustMode === "afterburner"
      ? { width: 1.18, length: 1.55, opacity: 0.58, color: 0x80bfff }
      : aircraft.thrustMode === "military"
        ? { width: 1.0, length: 1.05, opacity: 0.48, color: 0xffa34f }
        : aircraft.thrustMode === "cruise"
          ? { width: 0.74, length: 0.5, opacity: 0.24, color: 0xff7a32 }
          : { width: 0.5, length: 0.18, opacity: 0.08, color: 0xff5a24 };
    exhausts?.forEach((exhaust, index) => {
      const pulse = 1 + Math.sin(time * 17 + index * 1.7) * 0.08,
        length = modeVisual.length * (0.85 + speedRatio * 0.3) * engineHealth * pulse;
      exhaust.visible = aircraft.alive && engineHealth > 0.05;
      exhaust.scale.set(modeVisual.width, length, modeVisual.width);
      const material = exhaust.material as THREE.MeshBasicMaterial;
      material.opacity = modeVisual.opacity;
      material.color.setHex(modeVisual.color);
    });
    const maneuverVapor =
      aircraft.position.y > 14 &&
      (speedRatio > 0.82 || Math.abs(aircraft.bank) > 0.72);
    contrails?.forEach((trail, index) => {
      trail.visible = maneuverVapor && aircraft.alive;
      const length = 1.5 + speedRatio * 3.5 + Math.abs(aircraft.bank) * 0.8;
      trail.scale.set(0.8 + Math.abs(aircraft.bank) * 0.3, length, 0.8);
      trail.position.z = aircraft.definition.flight.maxSpeed * 0.25 + length * 0.5;
      (trail.material as THREE.MeshBasicMaterial).opacity = trail.visible
        ? 0.045 + speedRatio * 0.11 + Math.sin(time * 5 + index) * 0.012
        : 0;
    });
  }

  private updateDamageVisuals(aircraft: AirPlatformInstance, time: number) {
    const structure = (aircraft.subsystemHealth.get("structure") ?? 100) / 100,
      left = (aircraft.subsystemHealth.get("left-engine") ?? 100) / 100,
      right = (aircraft.subsystemHealth.get("right-engine") ?? 100) / 100,
      severity = clamp(1 - Math.min(structure, (left + right) / 2), 0, 1),
      smoke = aircraft.model.userData.damageSmoke as THREE.Mesh | undefined,
      fire = aircraft.model.userData.damageFire as THREE.Mesh | undefined,
      splash = aircraft.model.userData.crashSplash as THREE.Mesh | undefined;
    if (smoke) {
      smoke.visible =
        severity > 0.18 ||
        aircraft.state === "disabled" ||
        aircraft.state === "crashed";
      (smoke.material as THREE.MeshBasicMaterial).opacity = smoke.visible
        ? 0.25 + severity * 0.45
        : 0;
      smoke.scale.setScalar(
        1 + severity * 2 + Math.sin(time * 4 + aircraft.formationIndex) * 0.12,
      );
    }
    if (fire) {
      fire.visible = severity > 0.48 || aircraft.state === "disabled";
      (fire.material as THREE.MeshBasicMaterial).opacity = fire.visible
        ? 0.5 + severity * 0.35
        : 0;
      fire.scale.setScalar(0.8 + severity * 0.9 + Math.sin(time * 8) * 0.1);
    }
    if (splash && aircraft.state === "crashed") {
      splash.visible = true;
      const age = (aircraft.model.userData.crashAge as number | undefined) ?? 0,
        updated = age + 0.05;
      aircraft.model.userData.crashAge = updated;
      splash.scale.setScalar(1 + updated * 2.2);
      (splash.material as THREE.MeshBasicMaterial).opacity = Math.max(
        0,
        0.85 - updated * 0.18,
      );
    }
  }

  private updateFormationState(aircraft: AirPlatformInstance) {
    if (aircraft.formationIndex === 0) {
      aircraft.formationStatus = "joined";
      aircraft.formationError = 0;
      return;
    }
    const leader = this.aircraft.find(
      (candidate) => candidate.id === aircraft.leaderId && candidate.alive,
    );
    if (!leader) {
      aircraft.formationStatus = "separated";
      aircraft.formationError = Infinity;
      return;
    }
    const slot = formationSlotForIndex({
        leader: leader.position,
        leaderHeading: leader.heading,
        formationIndex: aircraft.formationIndex,
      }),
      slotPosition = new THREE.Vector3(slot.x, slot.y, slot.z);
    aircraft.formationError = aircraft.position.distanceTo(slotPosition);
    aircraft.formationStatus = updateFormationStatus({
      current: aircraft.formationStatus,
      error: aircraft.formationError,
      joinDistance: 8,
      breakDistance: 45,
    });
    const formationLocked =
      aircraft.mission === "egress" ||
      aircraft.mission === "return" ||
      aircraft.state === "departed-safe" ||
      (this.activeAdvancedAirAi &&
        (aircraft.tacticalState.formationRole === "shooter" ||
          aircraft.tacticalState.formationRole === "supporter"));
    if (
      !formationLocked &&
      (aircraft.formationStatus === "separated" ||
        aircraft.formationStatus === "rejoining") &&
      aircraft.state !== "defending"
    ) {
      aircraft.desiredDirection
        .copy(slotPosition)
        .sub(aircraft.position)
        .normalize();
      aircraft.state = "formation";
    }
  }

  shipDefenseContacts(defender: TargetableEntity): AirShipDefenseContact[] {
    return [
      ...this.aircraft
        .filter((a) => a.alive && a.state !== "departed-safe" && opposingSides(defender, a))
        .map((a) => ({
          entity: a,
          name: a.definition.name,
          model: a.model,
          template: a.definition.shipDefenseTemplate,
          phase: "inbound" as const,
        })),
      ...this.missiles
        .filter(
          (m) =>
            m.alive &&
            m.phase !== "destroyed" &&
            opposingSides(defender, m) &&
            m.targetId === defender.id &&
            m.definition.targets.includes("ship"),
        )
        .map((m) => ({
          entity: m,
          name: m.definition.name,
          model: m.model,
          template: m.definition.shipDefenseTemplate,
          phase: m.phase as "boost" | "midcourse" | "terminal",
        })),
    ];
  }
  private updateTracks(
    a: AirPlatformInstance,
    time: number,
    dt: number,
    context: AirScenarioContext,
  ) {
    this.radarStandbyParticipants.delete(a.id);
    advanceAirTracks(a.tracks, dt, time);
    for (const [id, track] of a.passiveTracks) {
      if (time - track.lastUpdate > 12) a.passiveTracks.delete(id);
    }
    const awaitingMaritimeCue =
      a.definition.id === "TU-16K" &&
      a.mission === "anti-ship" &&
      this.sovietMaritimeTargeting.diagnostics(time).enabled &&
      !this.sovietMaritimeTargeting.cueFor(a.id, time) &&
      !this.sovietSalvoCoordinator.planFor(a.id, time) &&
      a.tracks.size === 0 &&
      time < 12;
    if (awaitingMaritimeCue) {
      this.radarStandbyParticipants.add(a.id);
      return;
    }
    const gciCommand = this.sovietGci.commandFor(a.id, time);
    const aewCommand = this.aewCommandNetwork.commandFor(a.id, time);
    const interceptCommand = gciCommand ?? aewCommand;
    const awaitingGciCommand =
      a.definition.id === "MIG-29A" &&
      a.mission === "intercept" &&
      this.sovietGci.diagnostics(time).enabled &&
      !interceptCommand &&
      a.tracks.size === 0 &&
      time < 12;
    if (awaitingGciCommand) {
      this.radarStandbyParticipants.add(a.id);
      return;
    }
    if (
      a.definition.id === "MIG-29A" &&
      interceptCommand &&
      a.tracks.size === 0 &&
      a.position.distanceTo(interceptCommand.interceptPoint) > interceptCommand.radarActivationRange
    ) {
      this.radarStandbyParticipants.add(a.id);
      return;
    }
    const maritimeCue = this.sovietMaritimeTargeting.cueFor(a.id, time);
    if (
      a.definition.id === "TU-16K" &&
      a.mission === "anti-ship" &&
      maritimeCue &&
      a.tracks.size === 0 &&
      a.position.distanceTo(maritimeCue.launchRegionCenter) > 160
    ) return;
    if (!a.alive) return;
    a.emissionState = {
      radarEmitting: a.radarActive && a.emconMode === "active",
      communicationEmitting: a.emconMode === "active",
      jammerEmitting: a.ecmActive,
      emissionStrength: (a.radarActive && a.emconMode === "active" ? 0.8 : 0.08) + (a.ecmActive ? 0.45 : 0),
    };
    const passiveSuite = a.definition.passiveSensors;
    if (passiveSuite && time >= a.nextPassiveScan) {
      a.nextPassiveScan = time + Math.min(passiveSuite.irst?.updateInterval ?? 99, passiveSuite.esm?.updateInterval ?? 99);
      const passiveTargets = this.entities(context).filter((target) => opposingSides(a, target) && target.id !== a.id && target.alive);
      for (const target of passiveTargets) {
        const targetAircraft = target.kind === "aircraft" ? target as AirPlatformInstance : undefined;
        const emission = target.emissionState ?? { radarEmitting: targetAircraft?.radarActive ?? false, communicationEmitting: targetAircraft ? targetAircraft.emconMode !== "passive-only" : false, jammerEmitting: targetAircraft?.ecmActive ?? false, emissionStrength: targetAircraft ? (targetAircraft.radarActive ? 1 : 0) + (targetAircraft.ecmActive ? .7 : 0) : 0 };
        const irst = passiveSuite.irst && observePassive({ sensor: passiveSuite.irst, observer: a, target, time, noise: [roll(a.id.length + target.id.length + time | 0), roll(11 + target.id.length), roll(17 + a.id.length)] });
        const esm = passiveSuite.esm && emission.emissionStrength > 0 ? observePassive({ sensor: passiveSuite.esm, observer: a, target, emission, time, noise: [roll(23 + target.id.length), roll(29 + a.id.length), roll(31)] }) : undefined;
        const fused = fusePassiveTracks(irst, esm);
        if (fused) {
          a.passiveTracks.set(target.id, { ...fused, passive: fused });
          this.emit(time, "detect", `${a.definition.name} ${fused.source.toUpperCase()} PASSIVE TRACK / ${target.kind.toUpperCase()} / BEARING ${fused.bearingDeg.toFixed(1)} DEG / TQ ${Math.round(fused.quality * 100)}%`);
          const terminal = a.definition.datalink;
          const passiveReport: Omit<Link16TrackReport, "messageId" | "senderId" | "side" | "transmittedAt"> = {
            trackId: tacticalTrackNumber(target.id), originSensorId: `${a.id}:${fused.source.toUpperCase()}`,
            observationId: `${a.id}:${target.id}:passive:${time.toFixed(3)}`, relayChain: [], observedAt: time,
            position: fused.position, velocity: fused.velocity, classification: fused.classification,
            targetRole: target.kind === "aircraft" ? (target as AirPlatformInstance).definition.tacticalRole : undefined,
            quality: fused.quality, uncertainty: fused.uncertainty, priority: "routine",
            sensorMode: fused.source, passive: true, bearingOnly: !fused.rangeEstimate,
            rangeEstimate: fused.rangeEstimate, rangeUncertainty: fused.rangeUncertainty,
            passiveBearingDeg: fused.bearingDeg,
            passiveBearingUncertaintyDeg: fused.bearingUncertaintyDeg,
            passiveSignalStrength: fused.signalStrength,
            passiveEmitterType: fused.emitterType,
            passiveEmitterId: fused.emitterId,
          };
          if (terminal?.link16 && aircraftLink16Eligible({ era: context.datalinkEra ?? "link16-modernized", enabled: context.link16Enabled ?? true, minimumEra: terminal.minimumEra! })) this.link16.publishTrack(a.id, passiveReport, time);
          if (terminal?.link11 && this.activeLink11ParticipantIds.has(a.id)) this.link11.publishTrack(a.id, passiveReport, time);
        }
      }
    }
    if (time < a.nextScan || !a.radarActive || a.emconMode !== "active") return;
    a.nextScan = time + a.definition.sensor.updateInterval * (interceptCommand ? .75 : 1);
    const radarHealth = (a.subsystemHealth.get("radar") ?? 0) / 100;
    for (const target of this.entities(context)) {
      if (!opposingSides(a, target) || target.id === a.id || !target.alive)
        continue;
      const offset = target.position.clone().sub(a.position),
        range = offset.length(),
        gciSearchDirection = interceptCommand?.interceptPoint.clone().sub(a.position),
        gciFocused = !!gciSearchDirection &&
          angle(gciSearchDirection, offset) <= 24 + (1 - (gciCommand?.quality ?? 0)) * 12,
        focusedPrecision = Math.min(
          1,
          a.definition.sensor.precision * (gciFocused ? 1 + (interceptCommand?.quality ?? 0) * .16 : 1),
        ),
        ecm =
          target.kind === "aircraft" && (target as AirPlatformInstance).ecmActive
            ? (target as AirPlatformInstance).definition.ecm
            : undefined,
        localWeather = context.localWeatherAt?.(a.position),
        factors = airRadarFactors({
          worldUnitsPerKm: this.worldUnitsPerKm,
          pulseDoppler: a.definition.sensor.pulseDoppler,
          dopplerObservation: {
            sensorPosition: a.position, sensorVelocity: a.velocity,
            targetPosition: target.position, targetVelocity: target.velocity,
          },
          sensorAltitude: a.position.y,
          targetAltitude: target.position.y,
          range,
          nominalRange: a.definition.sensor.range,
          targetRcs: target.radarCrossSection,
          radarHealth,
          precision: focusedPrecision,
          ecmStrength: ecm?.strength,
          burnThroughRange: ecm?.burnThroughRange,
          radarRangeFactor: localWeather?.radarRangeFactor,
          detectionProbabilityFactor: localWeather?.detectionProbabilityFactor,
          measurementNoiseFactor: localWeather?.measurementNoiseFactor,
        }),
        boresight = a.definition.sensor.coverage === "rotating-360"
          ? 0
          : angle(a.heading, offset);
      const key =
        ((time / a.definition.sensor.updateInterval) | 0) +
        this.serial +
        target.id.length +
        a.id.length;
      if (
        range <= factors.effectiveRange &&
        boresight <= a.definition.sensor.fieldOfViewDeg * 0.5 &&
        roll(key) < factors.probability
      ) {
        const first = !a.tracks.has(target.id),
          measurement = createAirMeasurement({
            targetId: target.id,
            targetKind: target.kind,
            targetRole: target.kind === "aircraft"
              ? (target as AirPlatformInstance).definition.tacticalRole
              : undefined,
            position: target.position,
            velocity: target.velocity,
            quality: factors.quality,
            precision: focusedPrecision / factors.measurementNoiseFactor,
            time,
            noise: [roll(key + 2), roll(key + 3), roll(key + 4)],
          });
        // Feed only an already-successful local radar measurement into CEC.
        // The CEC layer transports/fuses this report; it never sees target
        // truth and never launches a weapon.
        if (this.cecEnabled && a.side === "blue" && a.definition.id === "E-2C" && a.alive) {
          const cecMeasurement = createCecMeasurement({
            sourcePlatformId: a.id,
            sourceSensorId: a.definition.sensor.name,
            targetId: target.id,
            position: measurement.position,
            velocity: measurement.velocity,
            classification: measurement.classification,
            observedAt: time,
            sourceMode: "airborne-radar",
            quality: measurement.quality,
            timeSyncQuality: a.definition.datalink?.timeSyncQuality ?? .7,
            covariance: {
              positionVariance: measurement.uncertainty * measurement.uncertainty,
              velocityVariance: Math.max(1, measurement.uncertainty * .2) ** 2,
              crossCorrelation: 0,
            },
          });
          this.cec.ingest(cecMeasurement, time);
          this.emit(time, "guidance", `CEC MEASUREMENT / ${a.definition.name} / ${target.id} / TQ ${Math.round(cecMeasurement.quality * 100)}%`, { platformId: a.id, entityId: target.id });
        }
        const cue = [...a.networkTracks.values()].find((candidate) =>
          candidate.classification === measurement.classification &&
          candidate.position.distanceTo(measurement.position) <=
            Math.max(12, candidate.uncertainty + measurement.uncertainty));
        if (first && (cue?.source === "link11" || cue?.source === "link16"))
          this.recordTacticalNetworkDecision({
            network: cue.source,
            kind: "organic-acquisition",
            time,
            participantId: a.id,
            trackId: cue.targetId,
            organicTargetId: target.id,
          });
        a.tracks.set(target.id, measurement);
        const report: Omit<
          Link16TrackReport,
          "messageId" | "senderId" | "side" | "transmittedAt"
        > = {
          trackId: tacticalTrackNumber(target.id),
          originSensorId: `${a.id}:${a.definition.sensor.name}`,
          observationId: `${a.id}:${target.id}:${time.toFixed(3)}`,
          relayChain: [],
          observedAt: time,
          position: measurement.position,
          velocity: measurement.velocity,
          classification: measurement.classification,
          targetRole: measurement.targetRole,
          quality: measurement.quality,
          uncertainty: measurement.uncertainty,
          priority: target.kind === "missile" ? "emergency" : "routine",
        };
        const terminal = a.definition.datalink;
        if (
          terminal?.link16 &&
          aircraftLink16Eligible({
            era: context.datalinkEra ?? "link16-modernized",
            enabled: context.link16Enabled ?? true,
            minimumEra: terminal.minimumEra!,
          })
        )
          this.link16.publishTrack(a.id, report, time);
        if (terminal?.link11 && this.activeLink11ParticipantIds.has(a.id))
          this.link11.publishTrack(a.id, report, time);
        if (first)
          this.emit(
            time,
            "detect",
            `${a.definition.name} DETECT / ${measurement.classification.toUpperCase()} / TQ ${Math.round(measurement.quality * 100)}%${gciFocused ? " / GCI FOCUSED SEARCH" : ""}${range > factors.horizon ? " / HORIZON DEGRADED" : ""}${ecm && !factors.burned ? " / ECM" : ""}`,
          );
      }
    }
  }
  private chooseWeapon(
    a: AirPlatformInstance,
    track: AirTrack,
    defensive = false,
    advancedAi = false,
  ) {
    return chooseAirWeapon({
      aircraft: a,
      friendlyAircraft: this.aircraft.filter(
        (candidate) => candidate.alive && candidate.side === a.side,
      ),
      missiles: this.missiles,
      classification: track.classification,
      range: a.position.distanceTo(track.position),
      track,
      defensive,
      advancedAi,
      weaponCatalog: AIR_WEAPONS,
    });
  }
  private launch(
    a: AirPlatformInstance,
    target: CombatEntity,
    track: AirTrack,
    time: number,
    defensive = false,
  ) {
    const weapon = this.chooseWeapon(
        a,
        track,
        defensive,
        this.activeAdvancedAirAi,
      ),
      hardpoint = weapon
        ? a.hardpoints.find(
            (candidate) =>
              candidate.state === "ready" && candidate.weaponId === weapon.id,
          )
        : undefined;
    if (!weapon || !hardpoint || (a.subsystemHealth.get("weapons") ?? 0) <= 5)
      return false;
    if (a.definition.id === "MIG-29A-SEAD" &&
        (!sovietPlatformAvailable(this.sovietCommandEra ?? "ntu-1980s", a.definition.id) ||
         !sovietWeaponAvailable(this.sovietCommandEra ?? "ntu-1980s", weapon.id))) {
      this.emit(time, "guidance", `${a.definition.name} SEAD RELEASE REJECTED / ERA ${this.sovietCommandEra ?? "unknown"}`,
        { platformId: a.id, entityId: a.id, targetTrackId: target.id, weaponId: weapon.id });
      return false;
    }
    let authorizedEmitterId: string | null = null;
    if (weapon.guidance === "anti-radiation") {
      const armAuth = armReleaseAuthorization({ aircraft: a, track, emitters: this.armEmitters, time });
      if (!armAuth.allowed) {
        const reason = "reason" in armAuth ? armAuth.reason : "REJECTED";
        this.emit(time, "guidance", `${a.definition.name} ARM RELEASE REJECTED / ${reason}`, {
          side: a.side, platformId: a.formationId, entityId: a.id, targetTrackId: target.id,
        });
        return false;
      }
      authorizedEmitterId = armAuth.emitterId;
    }
    if (this.activeAdvancedAirAi) {
      const zone = calculateDynamicLaunchZone({
        weapon,
        shooterPosition: a.position,
        shooterVelocity: a.velocity,
        shooterMaximumSpeed: a.definition.flight.maxSpeed,
        track,
      });
      a.tacticalState.lastLaunchZone = {
        rMin: zone.rMin,
        rNe: zone.rNe,
        rTr: zone.rTr,
        rMax: zone.rMax,
        range: zone.range,
      };
    }
    const authorization = commitEngagementAuthorization({
      engagements: a.engagements,
      target: target.id,
      authorize: () => {
        hardpoint.state = "reserved";
        hardpoint.targetId = target.id;
        hardpoint.targetEmitterId = authorizedEmitterId;
        hardpoint.commandPoint
          .copy(track.position)
          .addScaledVector(track.velocity, weapon.datalinkInterval);
        hardpoint.commandVelocity.copy(track.velocity);
        hardpoint.trackQuality = track.quality;
        hardpoint.releaseAt = time + hardpoint.releaseDelay;
        hardpoint.state = "releasing";
        return true;
      },
    });
    if (!authorization) return false;
    this.emit(
      time,
      "maneuver",
      `${a.definition.name} ${hardpoint.id.toUpperCase()} RELEASE AUTHORIZED / ${weapon.name}`,
    );
    return true;
  }
  private updateHardpointReleases(time: number) {
    for (const aircraft of this.aircraft) {
      for (const hardpoint of aircraft.hardpoints) {
        if (
          hardpoint.state !== "releasing" ||
          time < hardpoint.releaseAt ||
          !hardpoint.weaponId ||
          !hardpoint.mountedModel ||
          !hardpoint.targetId
        )
          continue;
        // R18: Re-validate aircraft survival & strike-wave abort/egress status immediately before weapon release.
        const waveClosed = aircraft.scenarioStrikeWaveId
          ? this.strikeWaveRuntime.isClosed(aircraft.scenarioStrikeWaveId)
          : false;
        if (!aircraft.alive || aircraft.state === "disabled" || aircraft.state === "departed-safe" || waveClosed) {
          hardpoint.state = "ready";
          hardpoint.releaseAt = Infinity;
          hardpoint.targetId = null;
          hardpoint.targetEmitterId = null;
          continue;
        }
        const weapon = AIR_WEAPONS[hardpoint.weaponId],
          model = hardpoint.mountedModel,
          worldPosition = model.getWorldPosition(new THREE.Vector3()),
          worldQuaternion = model.getWorldQuaternion(new THREE.Quaternion()),
          ejection = new THREE.Vector3(0, -1.15, 0.18).applyQuaternion(
            aircraft.model.quaternion,
          );
        model.removeFromParent();
        this.group.add(model);
        model.position.copy(worldPosition);
        model.quaternion.copy(worldQuaternion);
        const velocity = aircraft.velocity.clone().add(ejection),
          releaseTrack = {
            position: hardpoint.commandPoint.clone(),
            velocity: hardpoint.commandVelocity.clone(),
            quality: hardpoint.trackQuality,
            uncertainty: (1 - hardpoint.trackQuality) * 50,
          },
          launchZone = calculateDynamicLaunchZone({
            weapon,
            shooterPosition: aircraft.position,
            shooterVelocity: aircraft.velocity,
            shooterMaximumSpeed: aircraft.definition.flight.maxSpeed,
            track: releaseTrack,
          }),
          missile: AirMissileInstance = {
            id: `air-weapon-${++this.serial}`,
            side: aircraft.side,
            kind: "missile",
            position: model.position,
            velocity,
            radarCrossSection: 0.12,
            infraredSignature: 2.2,
            alive: true,
            // A hard-killed missile is a terminal state like every other one, so it has
            // to retire through terminateMissile(): that is the only place that settles
            // the shooter's engagement ledger, and its engagementSettled guard keeps a
            // same-tick hit/miss resolution from double-decrementing pending.
            applyDamage: () => this.terminateMissile(missile, "miss"),
            definition: weapon,
            model,
            shooterId: aircraft.id,
            targetId: hardpoint.targetId,
            engagementTargetId: hardpoint.targetId,
            age: 0,
            phase: "boost",
            commandPoint: hardpoint.commandPoint.clone(),
            nextDatalink: time,
            seekerAcquired: false,
            illuminationLostAt: null,
            softKillResolved: false,
            countermeasureRequested: false,
            countermeasureRequestedAt: -Infinity,
            ignitionDelay: hardpoint.ignitionDelay,
            releaseAge: 0,
            nextSeekerAttempt: time,
            engagementSettled: false,
            launchRange: launchZone.range,
            launchRtr: launchZone.rTr,
            launchRmax: launchZone.rMax,
            maximumAltitude: worldPosition.y,
            midcourseLastUpdateAt: time,
            midcourseTrackQuality: hardpoint.trackQuality,
            midcourseUncertainty: releaseTrack.uncertainty,
            midcourseLinkLostAt: null,
            inertialContinuation: false,
            autonomousSearchAuthorized: weapon.guidance === "active-radar" || weapon.guidance === "anti-ship-radar",
            midcourseSource: "launch-solution",
            armSeekerMode: weapon.guidance === "anti-radiation" ? "emitter-search" : undefined,
            targetEmitterId: weapon.guidance === "anti-radiation"
              ? (hardpoint.targetEmitterId ?? `${hardpoint.targetId}:primary-emitter`)
              : undefined,
            armMemoryExpiresAt: undefined,
            armReacquisitionUntil: undefined,
            armLastSignalAt: undefined,
          };
        this.missiles.push(missile);
        aircraft.ammo.set(
          weapon.id,
          Math.max(0, (aircraft.ammo.get(weapon.id) ?? 0) - 1),
        );
        hardpoint.weaponId = null;
        hardpoint.mountedModel = null;
        hardpoint.targetId = null;
        hardpoint.targetEmitterId = null;
        hardpoint.state = "empty";
        if (aircraft.mission === "anti-ship" || aircraft.mission === "sead") {
          const hasMissionOrdnance = aircraft.hardpoints.some((hp) => {
            if (
              (hp.state !== "ready" && hp.state !== "reserved" && hp.state !== "releasing") ||
              !hp.weaponId
            )
              return false;
            const def = AIR_WEAPONS[hp.weaponId];
            return aircraft.mission === "sead"
              ? def.guidance === "anti-radiation"
              : def.targets.includes("ship");
          });
          if (!hasMissionOrdnance) {
            aircraft.mission = "egress";
            aircraft.state = "egress";
          }
        }
        if (aircraft.scenarioStrikeWaveId)
          this.strikeWaveRuntime.recordLaunch(aircraft.scenarioStrikeWaveId, aircraft.id);
        this.emit(
          time,
          "launch",
          `${aircraft.definition.name} LAUNCH ${weapon.name} / AIRFRAME ${aircraft.id} / ${hardpoint.id.toUpperCase()} / TRACK TQ ${Math.round(hardpoint.trackQuality * 100)}% / RANGE ${(launchZone.range / this.worldUnitsPerKm).toFixed(1)} KM / RTR ${(launchZone.rTr / this.worldUnitsPerKm).toFixed(1)} KM / RMAX ${(launchZone.rMax / this.worldUnitsPerKm).toFixed(1)} KM${weapon.guidance === "anti-radiation" ? ` / EMITTER ${missile.targetEmitterId ?? "UNKNOWN"}` : ""}`,
          {
            side:aircraft.side,
            platformId:aircraft.formationId,
            entityId:aircraft.id,
            launchId:missile.id,
            weaponId:weapon.id,
            launcherId:hardpoint.id,
            targetTrackId:missile.targetId,
          },
        );
      }
    }
  }

  /**
   * The own-ship observation of the aircraft whose transmitter a semi-active seeker depends on,
   * or undefined when no such observation exists. A semi-active missile only receives, so the
   * Doppler filter a notch must null belongs to the illuminating platform, not to the missile.
   *
   * Resolved from the platform's own track tables only (the same way `AirCombatSystem` resolves
   * the semi-active illumination cue from `a.tracks`), never from the shooter's authoritative
   * state: an aircraft that has gone
   * undetected, or a ship-based designator that produces no air track, degrades to undefined and
   * the planner keeps today's line-of-sight geometry. The fresher of the organic and link tracks
   * wins, and only a non-stale one is accepted, because `a.tracks` is never pruned.
   */
  private illuminatorObservationFor(
    a: AirPlatformInstance,
    missile: AirMissileInstance,
    time: number,
  ) {
    return observedIlluminatorPosition({ shooterId: missile.shooterId,
      guidance: missile.definition.guidance, tracks: a.tracks, networkTracks: a.networkTracks, time });
  }

  private incomingFor(a: AirPlatformInstance, time: number) {
    for (const m of this.missiles.filter(
      (m) => m.alive && opposingSides(a, m) && m.targetId === a.id,
    )) {
      const range = m.position.distanceTo(a.position),
        active =
          m.seekerAcquired ||
          (m.definition.guidance === "active-radar" &&
            range <= m.definition.seekerRange),
        visual = range <= 28,
        detected =
          visual ||
          roll(this.serial + m.id.length + a.id.length + Math.floor(time * 2)) <
            missileWarningProbability(range, active);
      if (detected) {
        const warningRange = active ? 150 : 70,
          quality = visual
            ? 0.95
            : clamp(0.4 + (1 - range / warningRange) * 0.5, 0.3, 0.92),
          uncertainty = (1 - quality) * 12;
        a.missileWarnings.set(m.id, {
          targetId: m.id,
          position: m.position
            .clone()
            .add(
              new THREE.Vector3(
                (roll(time + m.id.length) - 0.5) * uncertainty,
                0,
                (roll(time + m.id.length + 1) - 0.5) * uncertainty,
              ),
            ),
          velocity: m.velocity.clone(),
          quality,
          uncertainty,
          lastUpdate: time,
          classification: "unknown",
        });
      }
    }
    for (const [id, warning] of a.missileWarnings)
      if (time - warning.lastUpdate > 2.5) a.missileWarnings.delete(id);
    return [...a.missileWarnings.values()]
      .map((warning) => ({
        warning,
        missile: this.missiles.find((m) => m.id === warning.targetId),
      }))
      .filter(
        (
          contact,
        ): contact is { warning: AirTrack; missile: AirMissileInstance } =>
          !!contact.missile?.alive,
      )
      .sort(
        (x, y) =>
          x.warning.position.distanceTo(a.position) -
          y.warning.position.distanceTo(a.position),
      )[0];
  }
  private deployCountermeasures(
    a: AirPlatformInstance,
    m: AirMissileInstance,
    time: number,
  ) {
    const program = a.definition.countermeasures.program,
      isIr = m.definition.guidance === "infrared",
      type = isIr ? "flare" : "chaff",
      count = queueCountermeasureProgram({
        aircraft: a,
        type,
        requestedCount: isIr ? program.flareBurst : program.chaffBurst,
        interval: program.interval,
        cooldown: program.cooldown,
        time,
      });
    if (count > 0)
      this.emit(
        time,
        "countermeasure",
        `${a.definition.name} ${type.toUpperCase()} PROGRAM / ${count} ROUNDS / ${program.interval.toFixed(2)}s INTERVAL`,
      );
  }
  private updateCountermeasurePrograms(time: number) {
    for (const aircraft of this.aircraft) {
      const result = advanceCountermeasurePrograms(
        aircraft.countermeasurePrograms,
        { chaff: aircraft.chaff, flares: aircraft.flares },
        time,
      );
      aircraft.countermeasurePrograms = result.programs;
      aircraft.chaff = result.inventory.chaff;
      aircraft.flares = result.inventory.flares;
      for (const type of result.releases) {
        this.spawnDecoy(aircraft, type);
        this.emit(
          time,
          "countermeasure",
          `${aircraft.definition.name} ${type.toUpperCase()} EJECT`,
        );
      }
    }
  }
  private spawnDecoy(a: AirPlatformInstance, type: "chaff" | "flare") {
    const mesh = new THREE.Group();
    const particles = type === "flare" ? 7 : 10;
    for (let index = 0; index < particles; index++) {
      const particle = new THREE.Mesh(
        type === "flare"
          ? new THREE.SphereGeometry(0.1 + (index % 3) * 0.025, 6, 4)
          : new THREE.BoxGeometry(0.2, 0.018, 0.06),
        new THREE.MeshBasicMaterial({
          color: type === "flare" ? (index % 2 ? 0xffd37a : 0xff6b2f) : 0xcce4df,
          transparent: true,
          opacity: 0.82,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      particle.position.set(
        (roll(this.serial + index * 3) - 0.5) * 1.3,
        (roll(this.serial + index * 3 + 1) - 0.5) * 0.8,
        (roll(this.serial + index * 3 + 2) - 0.5) * 1.5,
      );
      particle.rotation.set(index * 0.7, index * 1.1, index * 0.4);
      mesh.add(particle);
    }
    mesh.position
      .copy(a.position)
      .add(new THREE.Vector3((roll(this.serial) - 0.5) * 1.4, -0.4, 1));
    const d: AirDecoyInstance = {
      id: `${type}-${++this.serial}`,
      side: a.side,
      kind: "decoy",
      position: mesh.position,
      velocity: a.velocity
        .clone()
        .multiplyScalar(0.65)
        .add(
          new THREE.Vector3(
            (roll(this.serial) - 0.5) * 1.5,
            -0.3,
            (roll(this.serial + 1) - 0.5) * 1.5,
          ),
        ),
      radarCrossSection: type === "chaff" ? 18 : 0.02,
      infraredSignature: type === "flare" ? 4 : 0.02,
      alive: true,
      decoyType: type,
      model: mesh,
      age: 0,
      life: type === "chaff" ? 14 : 5,
    };
    this.decoys.push(d);
    this.group.add(mesh);
    this.onCountermeasureVisual?.(type, d.position.clone(), d.velocity.clone());
  }
  private missionTrackFor(
    a: AirPlatformInstance,
    context: AirScenarioContext,
    time = this.currentTime,
    respectFormationAssignment = false,
  ) {
    // A04: For non-scripted Red aircraft, honor compatible Acommander targetTrackId orders first.
    if (a.side === "red" && a.aiControl !== "scripted") {
      const cmdOrder = this.acommander.orderFor(a.id, time);
      if (cmdOrder?.targetTrackId) {
        const direct = a.tracks.get(cmdOrder.targetTrackId) ?? a.passiveTracks.get(cmdOrder.targetTrackId);
        if (direct) {
          const isSurfaceMission = a.mission === "anti-ship" || a.mission === "sead";
          const compatible = isSurfaceMission
            ? direct.classification === "ship"
            : direct.classification !== "ship";
          if (compatible) return direct;
        }
      }
    }
    const protectedEntity = a.protectedId
      ? this.targetById(a.protectedId, context)
      : undefined;
    const fused = new Map(
      [...a.networkTracks].filter(([, network]) =>
        ![...a.tracks.values()].some(
          (local) =>
            local.classification === network.classification &&
            local.position.distanceTo(network.position) <=
              Math.max(12, local.uncertainty + network.uncertainty),
        ),
      ),
    );
    for (const [id, local] of a.tracks) fused.set(id, local);
    for (const [id, passive] of a.passiveTracks) {
      if (time - passive.lastUpdate <= 8) fused.set(`passive:${id}`, passive);
    }
    let selected: AirTrack | undefined;
    if (this.activeAdvancedAirAi) {
      const bindings = this.perceptionBindings.get(a.id);
      const formationBindings = this.formationPerceptionBindings.get(a.formationId);
      const assignedTargetId = a.tacticalState.formationTrackNumber
        ? formationBindings?.targetByTrackNumber.get(
            a.tacticalState.formationTrackNumber,
          )
        : undefined;
      const eligibleContacts = [...a.pilotPerception.contacts.values()].filter(
        (contact) => {
          const targetId = bindings?.targetByTrackNumber.get(contact.trackNumber);
          if (!targetId) return false;
          if (respectFormationAssignment && assignedTargetId &&
              targetId !== assignedTargetId)
            return false;
          const engagement = a.engagements.get(targetId);
          return !engagement ||
            (engagement.pending === 0 && time - engagement.lastResolution >= 2);
        },
      );
      const roleMayEngage = !respectFormationAssignment ||
        a.tacticalState.formationRole === "shooter" ||
        a.tacticalState.formationRole === "supporter";
      const contact = roleMayEngage
        ? selectPilotContact({
            mission: a.mission,
            contacts: eligibleContacts,
            origin: protectedEntity?.position ?? a.position,
          })
        : undefined;
      const binding = contact
        ? bindings?.targetByTrackNumber.get(contact.trackNumber)
        : undefined;
      selected = contact && binding
        ? contactAsRuntimeTrack(contact, binding)
        : undefined;
    } else {
      selected = selectMissionTrack({
        mission: a.mission,
        tracks: [...fused.values()],
        origin: protectedEntity?.position ?? a.position,
        engagements: a.engagements,
        time,
        reassessDelay: 2,
      });
    }
    if (selected?.source === "link11" || selected?.source === "link16") {
      this.recordTacticalNetworkDecision({
        network: selected.source,
        kind: "cue-accepted-search",
        time,
        participantId: a.id,
        trackId: selected.targetId,
      });
      this.recordTacticalNetworkDecision({
        network: selected.source,
        kind: "weapon-authorization-rejected",
        time,
        participantId: a.id,
        trackId: selected.targetId,
      });
    }
    if (a.scenarioStrikeWaveId && a.mission === "anti-ship") {
      const wave = this.strikeWaveRuntime.snapshot(a.scenarioStrikeWaveId);
      if (wave?.targetCandidates.length) {
        // R17: Enforce maximumWeaponsPerTarget across ALL candidates instead of falling back to over-quota target.
        const countAssigned = (targetId: string) =>
          this.missiles.filter((missile) =>
            missile.alive && missile.definition.targets.includes("ship") &&
            missile.targetId === targetId).length +
          this.aircraft.reduce((count, aircraft) => count + aircraft.hardpoints.filter((hardpoint) =>
            (hardpoint.state === "reserved" || hardpoint.state === "releasing") &&
            hardpoint.targetId === targetId).length, 0);

        const orderedCandidates = wave.targetCandidates.map((_, idx) =>
          wave.targetCandidates[(a.formationIndex + idx) % wave.targetCandidates.length]);
        let chosen: AirTrack | undefined;
        for (const scenarioTargetId of orderedCandidates) {
          const runtimeId = context.targetAliases?.[scenarioTargetId] ?? scenarioTargetId;
          const track = a.tracks.get(runtimeId);
          if (track && countAssigned(runtimeId) < wave.maximumWeaponsPerTarget) {
            chosen = track;
            break;
          }
        }
        selected = chosen;
      }
    }
    return selected;
  }
  private updateAircraft(
    a: AirPlatformInstance,
    time: number,
    dt: number,
    context: AirScenarioContext,
  ) {
    if (a.state === "departed-safe") return;
    if (!a.alive) {
      if (a.state === "disabled") {
        const loss = stepAircraftLossOfControl({
          position: a.position,
          velocity: a.velocity,
          roll: a.model.rotation.z,
          dt,
        });
        a.position.set(loss.position.x, loss.position.y, loss.position.z);
        a.velocity.set(loss.velocity.x, loss.velocity.y, loss.velocity.z);
        a.model.rotation.z = loss.roll;
        if (loss.crashed) {
          a.state = "crashed";
          a.model.visible = true;
          this.onOceanSplash?.(a.position, 2);
          this.emit(
            time,
            "kill",
            `${a.definition.name} IMPACTED SEA / WRECKAGE VISIBLE`,
          );
        }
      }
      return;
    }
    if (a.targetId && !this.targetById(a.targetId, context)?.alive) {
      a.targetId = null;
      a.tacticalState.targetTrackNumber = null;
      a.tacticalState.supportedWeaponId = null;
      a.tacticalState.formationTrackNumber = null;
      a.tacticalState.commandedBankLimitDeg = null;
      a.tacticalState.commandedLoadFactor = null;
    }
    this.updateTracks(a, time, dt, context);
    if (context.advancedAirAiEnabled && time >= a.nextPilotUpdate) {
      a.pilotState = stepPilotState({
        state: a.pilotState,
        model: a.pilotModel,
        dt: 0.25,
        loadFactor: a.advancedFlightState.loadFactor,
        contactCount: a.pilotPerception.contacts.size,
        threatCount: a.missileWarnings.size,
        supportingWeapon: this.missiles.some((missile) =>
          missile.alive && missile.shooterId === a.id &&
          (!missile.seekerAcquired ||
            missile.definition.guidance === "semi-active-radar")),
        damaged: [...a.subsystemHealth.values()].some((health) => health < 75),
      });
      a.nextPilotUpdate = time + 0.25;
    }
    if (context.advancedAirAiEnabled && time >= a.nextPerceptionUpdate) {
      const bindings = this.perceptionBindings.get(a.id) ??
        initialPerceptionBindings();
      const perception = updatePilotPerception({
        state: a.pilotPerception,
        observations: [...a.tracks.values(), ...a.networkTracks.values()]
          .map((track) => perceptionObservation(track, bindings)),
        time,
        memorySeconds: a.pilotState.effectiveTrackMemorySeconds,
      });
      a.pilotPerception = perception.state;
      const liveNumbers = new Set(a.pilotPerception.contacts.keys());
      for (const [number, targetId] of bindings.targetByTrackNumber) {
        if (liveNumbers.has(number)) continue;
        bindings.targetByTrackNumber.delete(number);
        bindings.trackNumberByTarget.delete(targetId);
      }
      this.perceptionBindings.set(a.id, bindings);
      a.nextPerceptionUpdate = time +
        a.pilotState.effectivePerceptionRefreshSeconds;
    }
    if (!context.advancedAirAiEnabled && a.fuel <= 0) a.mission = "return";
    const observedTracks = [...a.tracks.values(), ...a.networkTracks.values()].filter(
        (track) => time - track.lastUpdate <= 8 && track.quality >= 0.04,
      ),
      observedHostileAircraft = observedTracks.filter(
        (track) => track.classification === "aircraft",
      ).length,
      observedThreats =
        observedTracks.filter((track) => track.classification === "unknown")
          .length + a.missileWarnings.size;
    if (observedHostileAircraft > 0 || observedThreats > 0)
      a.noContactSince = null;
    else a.noContactSince ??= time;
    const hasAirborneWeapon = this.missiles.some(
      (missile) => missile.alive && missile.shooterId === a.id,
    );
    const damagePlan = context.advancedAirAiEnabled
      ? planDamageFlight({
          mission: a.mission,
          maximumLoadFactor: a.definition.flight.maxLoadFactor,
          structureHealth: a.subsystemHealth.get("structure") ?? 0,
          leftEngineHealth: a.subsystemHealth.get("left-engine") ?? 0,
          rightEngineHealth: a.subsystemHealth.get("right-engine") ?? 0,
          radarHealth: a.subsystemHealth.get("radar") ?? 0,
          flightControlHealth: a.subsystemHealth.get("flight-control") ?? 0,
          weaponSystemHealth: a.subsystemHealth.get("weapons") ?? 0,
          alternativeCloseWeaponAvailable: [...a.ammo.entries()].some(
            ([weaponId, count]) => count > 0 &&
              AIR_WEAPONS[weaponId].guidance === "infrared",
          ),
        })
      : null;
    if (damagePlan?.recommendedOrder === "return" && a.mission !== "return") {
      a.mission = "return";
      a.state = "egress";
      this.emit(time, "maneuver",
        `${a.definition.name} DAMAGE MANAGEMENT ABORT / RETURN`);
    }
    if (context.advancedAirAiEnabled && time >= a.nextMissionPlanningUpdate) {
      const previousPhase = a.missionPlanningState.phase;
      const previousOrder = a.mission;
      const protectedAsset = a.protectedId
        ? this.aircraft.find((candidate) => candidate.id === a.protectedId)
        : undefined;
      const escortAvailable = this.aircraft.some((candidate) =>
        candidate.alive && candidate.side === a.side && candidate.id !== a.id &&
        candidate.definition.mission !== "aew" &&
        candidate.position.distanceTo(a.position) <= 220);
      const missionPlan = planAirMission({
        time,
        state: a.missionPlanningState,
        currentOrder: a.mission,
        position: a.position,
        heading: a.heading,
        fuelRemaining: a.fuel,
        fuelLeakPerSecond: damagePlan?.fuelLeakPerSecond ?? 0,
        nominalFuel: a.definition.flight.fuelSeconds,
        cruiseSpeed: a.definition.flight.cruiseSpeed,
        engineHealth: ((a.subsystemHealth.get("left-engine") ?? 0) +
          (a.subsystemHealth.get("right-engine") ?? 0)) / 200,
        flightControlHealth:
          (a.subsystemHealth.get("flight-control") ?? 0) / 100,
        radarHealth: (a.subsystemHealth.get("radar") ?? 0) / 100,
        weaponSystemHealth: (a.subsystemHealth.get("weapons") ?? 0) / 100,
        weaponsRemaining: [...a.ammo.values()].reduce(
          (total, count) => total + count,
          0,
        ),
        hasAirborneWeapon,
        hasEngaged: a.mission === "cap" && a.scenarioRouteLoop
          ? false
          : a.engagements.size > 0,
        contactLostSeconds: a.mission === "cap" && a.scenarioRouteLoop
          ? 0
          : time - (a.noContactSince ?? time),
        contacts: [...a.pilotPerception.contacts.values()].map((contact) => ({
          position: contact.estimatedPosition,
          quality: contact.quality,
          classification: contact.classification,
        })),
        protectedAssetAlive: !a.protectedId || Boolean(protectedAsset?.alive),
        escortAvailable,
        preplannedStrikeActive: a.missionPlanningState.assignedMission === "anti-ship" &&
          a.scenarioRoute.length > 0 && [...a.ammo.values()].some((count) => count > 0),
      });
      a.missionPlanningState = missionPlan.state;
      a.mission = missionPlan.order;
      a.nextMissionPlanningUpdate = time + 2.5;
      if (missionPlan.navigationPoint) {
        const point = new THREE.Vector3(...missionPlan.navigationPoint);
        if (missionPlan.order === "aew")
          a.model.userData.aewStation = point;
        else
          a.desiredDirection.copy(point).sub(a.position).normalize();
      }
      if (previousPhase !== missionPlan.state.phase ||
          previousOrder !== missionPlan.order)
        this.emit(
          time,
          "maneuver",
          `${a.definition.name} MISSION ${missionPlan.state.phase.toUpperCase()} / ${missionPlan.state.reason.toUpperCase()}`,
        );
    } else if (!context.advancedAirAiEnabled &&
      missionShouldReturn({
        mission: a.mission,
        hasEngaged: a.engagements.size > 0,
        observedHostileAircraft,
        observedThreats,
        contactLostSeconds: time - (a.noContactSince ?? time),
        hasAirborneWeapon,
      })) {
      a.mission = "return";
      a.state = "egress";
    }
    if (a.mission === "egress" || a.mission === "return") {
      a.state = "egress";
      if (a.scenarioExitZone) {
        if (a.position.distanceTo(a.scenarioExitZone.center) <= a.scenarioExitZone.radius) {
          a.state = "departed-safe";
          a.departedAt = time;
          a.targetId = null;
          a.tracks.clear();
          a.networkTracks.clear();
          a.passiveTracks.clear();
          a.missileWarnings.clear();
          a.engagements.clear();
          a.model.visible = false;
          this.emit(time, "maneuver", `${a.definition.name} DEPARTED SAFE / ${a.id}`, {
            side: a.side, platformId: a.formationId, entityId: a.id,
          });
          return;
        }
        a.desiredDirection.copy(a.scenarioExitZone.center).sub(a.position).normalize();
      } else {
        a.desiredDirection.set(a.side === "blue" ? -1 : 1, 0.04, 1).normalize();
      }
    }
    const incoming = this.incomingFor(a, time);
    if (!incoming && context.advancedAirAiEnabled &&
        a.tacticalState.threatPhase !== "monitor") {
      a.tacticalState.threatPhase = a.tacticalState.threatPhase === "recover"
        ? "monitor" : "recover";
      a.tacticalState.commandedBankLimitDeg = null;
      a.tacticalState.commandedLoadFactor = null;
    }
    if (incoming) {
      const defense = defensiveManeuverFromWarning({
        aircraftPosition: a.position,
        warningPosition: incoming.warning.position,
        warningVelocity: incoming.warning.velocity,
        side: a.formationIndex ? 1 : -1,
      });
      a.state = "defending";
      const pilotHasReacted = !context.advancedAirAiEnabled ||
        a.pilotState.threatReactionRemaining <= 0;
      if (pilotHasReacted)
        a.desiredDirection.set(
          defense.direction.x,
          defense.direction.y,
          defense.direction.z,
        );
      if (context.advancedAirAiEnabled && pilotHasReacted) {
        const response = planThreatResponse({
          ownPosition: a.position,
          currentHeading: a.heading,
          warning: incoming.warning,
          estimatedTti: defense.timeToImpact,
          guidance: incoming.missile.definition.guidance,
          // A semi-active seeker only receives; the transmitter whose Doppler filter the notch
          // must null is the illuminating aircraft. Ship-launched semi-active shooters are not
          // resolved here, so the planner falls back to the missile's own line of sight.
          illuminatorPosition: this.illuminatorObservationFor(a, incoming.missile, time),
          preferredSide: a.formationIndex ? 1 : -1,
          altitude: a.position.y,
          speedRatio: a.velocity.length() /
            Math.max(0.1, a.definition.flight.maxSpeed),
          previousPhase: a.tacticalState.threatPhase,
        });
        const previousMode = a.tacticalState.mode;
        const previousThreatPhase = a.tacticalState.threatPhase;
        const responseMode = response.phase === "break" ? "drag" :
          response.phase === "drag" ? "drag" : "notch";
        a.tacticalState = transitionTacticalState(
          a.tacticalState,
          responseMode,
          time,
          0.3,
        );
        a.tacticalState.threatPhase = response.phase;
        a.tacticalState.energyPriority = response.energyPriority;
        a.tacticalState.commandedBankLimitDeg = response.bankLimitDeg;
        a.tacticalState.commandedLoadFactor =
          a.definition.flight.maxLoadFactor * response.loadFactorFraction;
        a.desiredDirection.copy(response.desiredDirection);
        if (a.tacticalState.mode !== previousMode)
          this.emit(time, "maneuver", `${a.definition.name} BVR ${a.tacticalState.mode.toUpperCase()}`);
        if (response.phase !== previousThreatPhase)
          this.emit(
            time,
            "maneuver",
            `${a.definition.name} THREAT RESPONSE ${response.phase.toUpperCase()} / TTI ${defense.timeToImpact.toFixed(1)}S / ${response.bankLimitDeg.toFixed(0)} DEG BANK`,
          );
      }
      const illuminatingMissile = this.missiles.find(
        (missile) =>
          missile.alive &&
          missile.shooterId === a.id &&
          missile.definition.guidance === "semi-active-radar",
      );
      const illuminationTrack = illuminatingMissile
        ? a.tracks.get(illuminatingMissile.targetId)
        : undefined;
      // An explicit advanced evasion command has priority over supporting our own
      // semi-active shot. Normal illumination/gimbal checks decide whether it survives.
      if (illuminationTrack && !(context.advancedAirAiEnabled && pilotHasReacted)) {
        const illuminationDirection = illuminationTrack.position
          .clone()
          .sub(a.position)
          .normalize();
        a.desiredDirection
          .multiplyScalar(0.35)
          .addScaledVector(illuminationDirection, 0.65)
          .normalize();
      }
      if (
        pilotHasReacted &&
        this.countermeasuresEnabled &&
        defense.timeToImpact < a.definition.countermeasures.program.triggerTti
      )
        this.deployCountermeasures(a, incoming.missile, time);
      if (pilotHasReacted && time >= a.nextOoda) {
        a.nextOoda = time + 1;
        const track = this.missionTrackFor(a, context),
          target = track ? this.targetById(track.targetId, context) : undefined,
          commandAllowsRelease = a.mission !== "anti-ship" ||
            this.strikeCommandAllowsRelease(a, time);
        const defensiveWeapon = target && track
          ? this.chooseWeapon(
              a,
              track,
              true,
              context.advancedAirAiEnabled ?? false,
            )
          : undefined;
        if (target && track && defensiveWeapon && defensiveShotAllowed({
          missileTti: defense.timeToImpact,
          trackQuality: track.quality,
          organicWeaponAuthorization: trackSupportsWeaponAuthorization(track),
          missionCommandAllowsRelease: commandAllowsRelease,
          fireAndForget: defensiveWeapon.guidance === "infrared",
        }))
          this.launch(a, target, track, time, true);
      }
    } else if (a.mission === "aew") {
      if (time >= a.nextOoda) {
        a.nextOoda = time + 1;
        const station = (a.model.userData.aewStation as THREE.Vector3 | undefined) ??
          a.position.clone();
        a.model.userData.aewStation = station;
        a.desiredDirection.copy(aewOrbitDirection({
          position:a.position,
          station,
          clockwise:a.side === "blue",
          radius:75,
        }));
        a.state = "formation";
        a.targetId = null;
      }
    } else if (a.mission === "sead" && time >= a.nextOoda) {
      a.nextOoda = time + 1;
      if (a.definition.id === "MIG-29A-SEAD" && !a.sovietSeadState) a.sovietSeadState = "ingress";
      const passiveTrack = [...a.passiveTracks.values()]
        .filter((track) => armEmitterTrackIsAdmissible(track, time))
        .sort((left, right) => right.quality - left.quality)[0];
      const track = passiveTrack as AirTrack | undefined;
      const assignment = this.sovietSead.assignmentFor(a.id, time);
      const gciCue = a.definition.id === "MIG-29A-SEAD"
        ? this.sovietSeadEmitterCueFor(a.id, time)
        : undefined;
      const assignedTrack = assignment
        ? [...a.passiveTracks.values()].find(candidate => candidate.passive?.emitterId === assignment.emitterId && armEmitterTrackIsAdmissible(candidate, time))
        : undefined;
      const selectedTrack = (assignedTrack ?? track) as AirTrack | undefined;
      const target = selectedTrack ? this.targetById(selectedTrack.targetId, context) : undefined;
      if (selectedTrack && target) {
        if (a.definition.id === "MIG-29A-SEAD") a.sovietSeadState = assignment ? "attack-assignment" : "local-esm-confirm";
        a.state = "engaging";
        a.targetId = target.id;
        a.desiredDirection.copy(selectedTrack.position).sub(a.position).normalize();
        const weapon = this.chooseWeapon(a, selectedTrack, false, context.advancedAirAiEnabled ?? false);
        if (assignment) this.emit(time, "guidance", `${a.definition.name} SEAD ${assignment.role.toUpperCase()} / ${assignment.emitterId} / CUE ${Math.round(assignment.cueQuality * 100)}%`);
        if (weapon?.guidance === "anti-radiation" && (selectedTrack.engagementQuality ?? "cue") !== "weapon") {
          this.emit(time, "guidance", `${a.definition.name} SEAD PASSIVE CUE / ${selectedTrack.passive?.emitterId ?? "UNKNOWN"} / LOCAL ESM CONFIRMATION REQUIRED`);
        }
        // SEAD must obey the same scenario hold/launch-zone command gate as
        // every other strike mission; passive emitter confirmation alone is
        // never sufficient to release a weapon.
        let launched = false;
        if (weapon?.guidance === "anti-radiation" && this.strikeCommandAllowsRelease(a, time))
          launched = this.launch(a, target, selectedTrack, time);
        if (a.definition.id === "MIG-29A-SEAD" && launched) a.sovietSeadState = "launch";
      } else {
        // A04: Steer SEAD toward Acommander approachPoint when no emitter lock yet.
        const cmdOrder = a.side === "red" && a.aiControl !== "scripted" ? this.acommander.orderFor(a.id, time) : undefined;
        if (a.definition.id === "MIG-29A-SEAD") a.sovietSeadState = (assignment || gciCue) ? "gci-cued-search" : "ingress";
        a.state = "formation";
        if (cmdOrder?.approachPoint) {
          a.desiredDirection.set(cmdOrder.approachPoint[0], cmdOrder.approachPoint[1], cmdOrder.approachPoint[2]).sub(a.position).normalize();
        } else if (gciCue && a.definition.id === "MIG-29A-SEAD") {
          a.desiredDirection.copy(gciCue.areaCenter).sub(a.position).normalize();
        } else if (a.scenarioRoute.length) {
          const waypoint = a.scenarioRoute[Math.min(a.scenarioRouteIndex, a.scenarioRoute.length - 1)];
          a.desiredDirection.copy(waypoint).sub(a.position).normalize();
        }
      }
    } else if (
      a.mission !== "egress" &&
      a.mission !== "return" &&
      time >= a.nextOoda
    ) {
      a.nextOoda = time + 1.0;
      const missionTrack = this.missionTrackFor(a, context, time, true),
        supportingWeapon = this.missiles.find(
          (missile) => missile.alive && missile.shooterId === a.id &&
            (!missile.seekerAcquired ||
              missile.definition.guidance === "semi-active-radar"),
        ),
        supportTrack = supportingWeapon
          ? a.tracks.get(supportingWeapon.targetId)
          : undefined,
        track = missionTrack ?? supportTrack,
        target = missionTrack
          ? this.targetById(missionTrack.targetId, context)
          : undefined;
      const preplannedTransit = a.mission === "anti-ship" && Boolean(
        a.scenarioLaunchZone &&
        a.position.distanceTo(a.scenarioLaunchZone.center) > a.scenarioLaunchZone.radius,
      );
      a.targetId = preplannedTransit ? null : track?.targetId ?? null;
      if (track && !preplannedTransit) {
        a.state = "engaging";
        if (context.advancedAirAiEnabled) {
          const targetSpeedMeters = track.velocity.length() *
            WORLD_SPEED_TO_METERS_PER_SECOND;
          const targetSpecificEnergy = track.position.y *
              WORLD_ALTITUDE_TO_METERS +
            targetSpeedMeters * targetSpeedMeters / (2 * 9.81);
          const bfmPlan = track.classification === "aircraft"
            ? planBfmManeuver({
                ownPosition: a.position,
                ownVelocity: a.velocity,
                currentHeading: a.heading,
                targetTrack: track,
                formationSide: a.formationIndex ? 1 : -1,
                altitude: a.position.y,
                speedRatio: a.velocity.length() /
                  Math.max(0.1, a.definition.flight.maxSpeed),
                specificEnergyAdvantage:
                  a.advancedFlightState.specificEnergy - targetSpecificEnergy,
                time,
              })
            : null;
          const plan = bfmPlan ?? planBvrManeuver({
              ownPosition: a.position,
              currentHeading: a.heading,
              formationSide: a.formationIndex ? 1 : -1,
              targetTrack: track,
              supportingWeapon: supportingWeapon &&
                  supportingWeapon.targetId === track.targetId
                ? {
                    seekerAcquired: supportingWeapon.seekerAcquired,
                    guidance: supportingWeapon.definition.guidance,
                  }
                : undefined,
            });
          const previousMode = a.tacticalState.mode;
          a.tacticalState = transitionTacticalState(
            a.tacticalState,
            plan.mode,
            time,
          );
          a.tacticalState.energyPriority = plan.energyPriority;
          a.tacticalState.targetTrackNumber = track.targetId;
          a.tacticalState.supportedWeaponId = supportingWeapon?.id ?? null;
          const tacticalStep = Math.min(
            1,
            Math.max(0, time - a.tacticalState.lastTacticalEvaluationAt),
          );
          a.tacticalState.bfmShotWindowSeconds = updateStableShotWindow({
            previousSeconds: a.tacticalState.bfmShotWindowSeconds,
            opportunity: bfmPlan?.shotOpportunity ?? false,
            elapsedSeconds: tacticalStep,
          });
          a.tacticalState.lastTacticalEvaluationAt = time;
          a.tacticalState.commandedBankLimitDeg =
            bfmPlan?.bankLimitDeg ?? null;
          a.tacticalState.commandedLoadFactor = bfmPlan
            ? a.definition.flight.maxLoadFactor * bfmPlan.loadFactorFraction
            : null;
          a.desiredDirection.copy(plan.desiredDirection);
          if (a.tacticalState.mode !== previousMode)
            this.emit(
              time,
              "maneuver",
              `${a.definition.name} ${a.tacticalState.mode.startsWith("bfm-") ? "BFM" : "BVR"} ${a.tacticalState.mode.toUpperCase()}`,
            );
        } else
          a.desiredDirection.copy(track.position).sub(a.position).normalize();
        const plannedWeapon = target && missionTrack
          ? this.chooseWeapon(a, missionTrack, false,
              context.advancedAirAiEnabled ?? false)
          : undefined;
        if (
          target && missionTrack &&
          (!a.tacticalState.mode.startsWith("bfm-") ||
            Boolean(plannedWeapon) &&
            a.tacticalState.bfmShotWindowSeconds >=
              minimumStableShotSeconds(plannedWeapon!.guidance)) &&
          trackSupportsWeaponAuthorization(missionTrack) &&
          missionTrack.quality >= 0.22 &&
          this.strikeCommandAllowsRelease(a, time)
        )
          this.launch(a, target, missionTrack, time);
      } else {
        const leader = this.aircraft.find(
          (x) => x.id === a.leaderId && x.alive,
        );
        const lostComms = this.lostCommsFormations.get(a.formationId);
        const autonomousRoute = Boolean(lostComms && ["maintain-orbit", "last-vector-search", "continue-strike", "hold-area", "preplanned-raid", "protect-axis"].includes(lostComms.behavior));
        const gciCommand = autonomousRoute ? undefined : this.sovietGci.commandFor(a.id, time) ??
          this.aewCommandNetwork.commandFor(a.id, time);
        const maritimeCue = autonomousRoute ? undefined : this.sovietMaritimeTargeting.cueFor(a.id, time);
        const fleetOrder = autonomousRoute ? undefined : this.fleetOrderForAircraft(a, time);
        const salvoPlan = autonomousRoute ? undefined : this.sovietSalvoCoordinator.planFor(a.id, time);
        if (preplannedTransit && a.scenarioRoute.length) {
          let waypoint = a.scenarioRoute[Math.min(a.scenarioRouteIndex, a.scenarioRoute.length - 1)];
          if (a.position.distanceTo(waypoint) < 45) {
            if (a.scenarioRouteIndex < a.scenarioRoute.length - 1) a.scenarioRouteIndex++;
            else if (a.scenarioRouteLoop) a.scenarioRouteIndex = 0;
            waypoint = a.scenarioRoute[a.scenarioRouteIndex];
          }
          a.state = "formation";
          a.desiredDirection.copy(waypoint).sub(a.position).normalize();
        } else if (a.side === "red" && a.aiControl !== "scripted" && this.acommander.orderFor(a.id, time)?.approachPoint) {
          const ap = this.acommander.orderFor(a.id, time)!.approachPoint!;
          a.state = "engaging";
          a.desiredDirection.set(ap[0], ap[1], ap[2]).sub(a.position).normalize();
        } else if (salvoPlan && a.mission === "anti-ship") {
          a.state = "engaging";
          a.desiredDirection
            .copy(salvoPlan.searchPoint)
            .sub(a.position)
            .normalize();
        } else if (fleetOrder && a.mission === "anti-ship") {
          a.state = "engaging";
          a.desiredDirection
            .copy(fleetOrder.approachPoint)
            .sub(a.position)
            .normalize();
        } else if (maritimeCue && a.mission === "anti-ship") {
          a.state = "engaging";
          a.desiredDirection
            .copy(maritimeCue.launchRegionCenter)
            .sub(a.position)
            .normalize();
        } else if (gciCommand) {
          a.state = "engaging";
          a.desiredDirection
            .copy(gciCommand.interceptPoint)
            .setY(gciCommand.commandedAltitude)
            .sub(a.position)
            .normalize();
        } else if (leader && !autonomousRoute) {
          const slot = formationSlotForIndex({
            leader: leader.position,
            leaderHeading: leader.heading,
            formationIndex: a.formationIndex,
          });
          a.desiredDirection
            .set(slot.x, slot.y, slot.z)
            .sub(a.position)
            .normalize();
        } else if (a.scenarioRoute.length) {
          let waypoint = a.scenarioRoute[Math.min(a.scenarioRouteIndex, a.scenarioRoute.length - 1)];
          if (a.position.distanceTo(waypoint) < 45) {
            if (a.scenarioRouteIndex < a.scenarioRoute.length - 1) a.scenarioRouteIndex++;
            else if (a.scenarioRouteLoop) a.scenarioRouteIndex = 0;
            waypoint = a.scenarioRoute[a.scenarioRouteIndex];
          }
          a.desiredDirection.copy(waypoint).sub(a.position).normalize();
        } else {
          const direction = noContactMissionDirection({
            mission: a.mission,
            side: a.side,
            currentHeading: a.heading,
          });
          a.desiredDirection
            .set(direction.x, direction.y, direction.z)
            .normalize();
        }
      }
    }
    const activeGciCommand = this.sovietGci.commandFor(a.id, time) ??
      this.aewCommandNetwork.commandFor(a.id, time),
      targetTrack = a.targetId ? a.tracks.get(a.targetId) : undefined,
      targetRange = targetTrack ? targetTrack.position.distanceTo(a.position) : null,
      weaponMaxRange = Math.max(0, ...[...a.ammo.entries()]
        .filter(([, count]) => count > 0)
        .map(([id]) => AIR_WEAPONS[id].maxRange)),
      missileTti = incoming ? incoming.warning.position.distanceTo(a.position) /
        Math.max(1, incoming.warning.velocity.length()) : null,
      climbDemand = a.desiredDirection.y - a.heading.y;
    const previousThrustMode = a.thrustMode;
    a.thrustMode = selectThrustMode({
      mission: a.mission,
      state: a.state,
      fuelRatio: a.fuel / Math.max(1, a.definition.flight.fuelSeconds),
      afterburnerAvailable: a.definition.flight.thrust.afterburnerAvailable,
      afterburnerRemaining: a.afterburnerRemaining,
      missileTti,
      targetRange,
      weaponMaxRange,
      speedRatio: a.velocity.length() / a.definition.flight.maxSpeed,
      desiredSpeedRatio: activeGciCommand
        ? activeGciCommand.commandedSpeed / a.definition.flight.maxSpeed
        : a.formationStatus === "rejoining" || a.formationStatus === "separated"
          ? Math.min(0.94, 0.76 + a.formationError / 220)
          : null,
      formationRejoinError: a.formationIndex > 0 ? a.formationError : null,
      climbDemand,
    });
    if (a.thrustMode !== previousThrustMode) {
      this.emit(
        time,
        "maneuver",
        `${a.definition.id} THRUST ${previousThrustMode.toUpperCase()} -> ${a.thrustMode.toUpperCase()}`,
      );
    }
    const fc = (a.subsystemHealth.get("flight-control") ?? 0) / 100,
      eng =
        ((a.subsystemHealth.get("left-engine") ?? 0) +
          (a.subsystemHealth.get("right-engine") ?? 0)) /
        200,
      flight = a.definition.flight,
      speed = a.velocity.length();
    const headingBeforeFlight = a.heading.clone();
    let newSpeed: number;
    if (context.advancedAirAiEnabled) {
      const mountedWeapons = a.hardpoints.flatMap((hardpoint) =>
        hardpoint.weaponId && hardpoint.state !== "empty"
          ? [AIR_WEAPONS[hardpoint.weaponId]]
          : []
      );
      const externalStoresMassKg = mountedWeapons.reduce(
        (total, weapon) => total + weapon.massKg,
        0,
      );
      const externalDragIndex = mountedWeapons.reduce(
        (total, weapon) => total + weapon.dragIndex,
        0,
      );
      const controlError = pilotControlError({
        pilotId: a.id,
        time,
        state: a.pilotState,
      });
      const pilotDirection = a.desiredDirection.clone()
        .applyAxisAngle(UP, THREE.MathUtils.degToRad(controlError.headingDeg));
      if (damagePlan)
        pilotDirection.applyAxisAngle(
          UP,
          THREE.MathUtils.degToRad(damagePlan.trimYawDeg),
        );
      pilotDirection.y = clamp(
        pilotDirection.y + THREE.MathUtils.degToRad(controlError.pitchDeg),
        -0.9,
        damagePlan?.maximumVerticalCommand ?? 0.9,
      );
      pilotDirection.normalize();
      const advancedStep = stepFlightDirector({
        definition: a.definition,
        state: a.advancedFlightState,
        heading: a.heading,
        speed,
        altitude: a.position.y,
        bankRad: a.bank,
        flightControlHealth: fc,
        engineHealth: eng,
        afterburnerRemaining: a.afterburnerRemaining,
        externalStoresMassKg,
        externalDragIndex,
        intent: {
          desiredDirection: pilotDirection,
          thrustMode: a.thrustMode,
          energyPriority: a.tacticalState.energyPriority,
          bankLimitDeg: a.tacticalState.commandedBankLimitDeg === null
            ? damagePlan?.maximumBankDeg
            : Math.min(
                a.tacticalState.commandedBankLimitDeg,
                damagePlan?.maximumBankDeg ?? 84,
              ),
          loadFactorCommand: a.tacticalState.commandedLoadFactor === null
            ? undefined
            : Math.min(
                a.tacticalState.commandedLoadFactor,
                a.pilotState.gToleranceAvailable,
                damagePlan?.maximumLoadFactor ??
                  a.definition.flight.maxLoadFactor,
              ),
        },
        dt,
      });
      a.advancedFlightState = advancedStep.state;
      a.bank = advancedStep.bankRad;
      a.heading.copy(advancedStep.heading);
      a.fuel = consumeFuel(
        a.fuel,
        advancedStep.fuelBurn + (damagePlan?.fuelLeakPerSecond ?? 0) * dt,
      );
      a.thrustMode = advancedStep.thrustMode;
      a.afterburnerRemaining = Math.max(
        0,
        a.afterburnerRemaining - advancedStep.afterburnerUsed,
      );
      if (advancedStep.state.stalled) a.state = "defending";
      newSpeed = advancedStep.speed;
    } else {
      const desiredBank = clamp(
        Math.atan2(
          a.heading.clone().cross(a.desiredDirection).y,
          a.heading.dot(a.desiredDirection),
        ) * 3,
        -1.15,
        1.15,
      );
      const stormWx = context.localWeatherAt?.(a.position);
      if (stormWx && stormWx.turbulence >= 0.55) {
        const gust = (stormWx.turbulence - 0.5) * 0.22;
        const n = Math.sin(time * 7.3 + a.position.x * 0.03) * gust;
        const m = Math.cos(time * 5.9 + a.position.z * 0.03) * gust * 0.45;
        a.desiredDirection.x += n;
        a.desiredDirection.y += m;
        a.desiredDirection.normalize();
      }
      const flightStep = stepFlightDynamics({
        speed,
        currentBank: THREE.MathUtils.radToDeg(a.bank),
        desiredBank: THREE.MathUtils.radToDeg(desiredBank),
        flightPathAngleDeg: THREE.MathUtils.radToDeg(
          Math.asin(clamp(a.heading.y, -1, 1)),
        ),
        desiredFlightPathAngleDeg: THREE.MathUtils.radToDeg(
          Math.asin(clamp(a.desiredDirection.y, -1, 1)),
        ),
        flightControlHealth: fc,
        engineHealth: eng,
        thrustMode: a.thrustMode,
        afterburnerRemaining: a.afterburnerRemaining,
        dt,
        envelope: flight,
      });
      a.bank = THREE.MathUtils.degToRad(flightStep.bank);
      const pitchLimited = a.heading.clone();
      pitchLimited.y = Math.sin(
        THREE.MathUtils.degToRad(
          THREE.MathUtils.radToDeg(Math.asin(clamp(a.heading.y, -1, 1))) +
            flightStep.pitchDelta,
        ),
      );
      pitchLimited.normalize();
      const horizontalDesired = a.desiredDirection.clone();
      horizontalDesired.y = pitchLimited.y;
      horizontalDesired.normalize();
      const next = rotateToward(
        a.heading,
        horizontalDesired,
        THREE.MathUtils.degToRad(flightStep.maximumTurnRateDeg) * dt,
      );
      a.heading.copy(next);
      if (flightStep.stalled) {
        a.heading.y = Math.max(-0.18, a.heading.y - 0.25 * dt);
        a.state = "defending";
      }
      a.fuel = consumeFuel(a.fuel, flightStep.fuelBurn);
      a.thrustMode = flightStep.thrustMode;
      a.afterburnerRemaining = Math.max(
        0,
        a.afterburnerRemaining - flightStep.afterburnerUsed,
      );
      newSpeed = flightStep.speed;
    }
    const actualTurnRateDeg = dt > 0
      ? THREE.MathUtils.radToDeg(headingBeforeFlight.angleTo(a.heading)) / dt
      : 0;
    a.model.userData.actualTurnRateDeg = actualTurnRateDeg;
    a.model.userData.maximumTurnRateDeg = Math.max(
      Number(a.model.userData.maximumTurnRateDeg ?? 0),
      actualTurnRateDeg,
    );
    if (incoming && context.advancedAirAiEnabled) {
      const threatRadial = incoming.warning.position.clone()
        .sub(a.position).setY(0);
      const horizontalHeading = a.heading.clone().setY(0);
      if (threatRadial.lengthSq() > 1e-6 && horizontalHeading.lengthSq() > 1e-6) {
        const beamRadialDot = Math.abs(
          threatRadial.normalize().dot(horizontalHeading.normalize()),
        );
        a.model.userData.threatBeamRadialDot = beamRadialDot;
        a.model.userData.minimumThreatBeamRadialDot = Math.min(
          Number(a.model.userData.minimumThreatBeamRadialDot ?? 1),
          beamRadialDot,
        );
      }
    }
    const thrustIr = a.thrustMode === "afterburner"
      ? flight.thrust.afterburnerInfraredMultiplier
      : a.thrustMode === "military"
        ? flight.thrust.militaryInfraredMultiplier
        : a.thrustMode === "idle" ? 0.45 : 1;
    a.infraredSignature = a.definition.infraredSignature * thrustIr;
    a.velocity.copy(a.heading).multiplyScalar(newSpeed);
    a.position.addScaledVector(a.velocity, dt);
    a.position.y = Math.max(0.25, a.position.y);
    a.model.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 0, -1),
      a.heading,
    );
    a.model.rotateZ(-a.bank);
    applyDeclaredWingSweep(
      a.model,
      (newSpeed - flight.cruiseSpeed) /
        Math.max(0.001, flight.maxSpeed - flight.cruiseSpeed),
    );
  }
  private targetById(id: string, context: AirScenarioContext) {
    return this.entities(context).find((e) => e.id === id);
  }
  private terminateMissile(
    missile: AirMissileInstance,
    result: "hit" | "miss" | "cancel" = "cancel",
    time = this.currentTime,
  ) {
    missile.alive = false;
    missile.phase = "destroyed";
    missile.model.visible = false;
    if (!missile.engagementSettled) {
      const shooter = this.aircraft.find(
        (candidate) => candidate.id === missile.shooterId,
      );
      if (shooter)
        resolveEngagement(
          shooter.engagements,
          missile.engagementTargetId,
          result,
          time,
        );
      missile.engagementSettled = true;
    }
  }
  private updateReleasedMissile(missile: AirMissileInstance, dt: number) {
    missile.releaseAge += dt;
    if (missile.releaseAge >= missile.ignitionDelay) return false;
    missile.velocity.y -= 0.42 * dt;
    missile.position.addScaledVector(missile.velocity, dt);
    const flame = missile.model.userData.flame as THREE.Mesh | undefined;
    if (flame) flame.visible = false;
    return true;
  }
  private updateMissileAfterTargetLoss(
    missile: AirMissileInstance,
    dt: number,
  ) {
    missile.age += dt;
    missile.seekerAcquired = false;
    if (
      !shouldContinueAfterTargetLoss({
        age: missile.age,
        maximumAge: missile.definition.airToAirFlight?.maximumFlightSeconds ?? 180,
        altitude: missile.position.y,
      })
    ) {
      this.terminateMissile(missile);
      return;
    }
    const flight = missile.definition.airToAirFlight;
    this.integrateAirToAirMissile(
      missile,
      flight
        ? airToAirMidcourseAimPoint({
            commandPoint: missile.commandPoint,
            missilePosition: missile.position,
            seekerAcquired: false,
            loftAltitude: flight.loftAltitude,
            loftTransitionRange: flight.loftTransitionRange,
          })
        : missile.commandPoint.clone(),
      dt,
    );
  }
  private updateMissileDatalink(
    missile: AirMissileInstance,
    target: AirRuntimeTarget,
    shooter: AirPlatformInstance | undefined,
    time: number,
  ) {
    if (missile.phase !== "midcourse" || time < missile.nextDatalink) return;
    missile.nextDatalink = time + missile.definition.datalinkInterval;
    // CEC midcourse is restricted to explicitly modelled CEC-native weapons.
    // Historical AIM-54A/C remain launch-platform/AWG-9 guided weapons.
    if (this.cecEnabled && missile.definition.cecMidcourseUpdates === true && missile.definition.midcourseSupport === "cec-network-native") {
      const cecTrack = this.cec.fusion.tracks.get(target.id);
      const cecAge = cecTrack ? Math.max(0, time - cecTrack.lastMeasurementAt) : Infinity;
      if (cecTrack && cecTrack.engagementQuality === "weapon" && cecTrack.weaponSupport.allowed && cecAge <= 8) {
        missile.commandPoint
          .copy(cecTrack.position)
          .addScaledVector(cecTrack.velocity, missile.definition.datalinkInterval);
        missile.midcourseLastUpdateAt = time;
        missile.midcourseTrackQuality = cecTrack.quality;
        missile.midcourseUncertainty = Math.sqrt(Math.max(0, cecTrack.covariance.positionVariance));
        missile.midcourseLinkLostAt = null;
        missile.inertialContinuation = false;
        missile.midcourseSource = "network-cue";
        this.emit(time, "guidance", `${missile.definition.name} CEC MIDCOURSE UPDATE / ${missile.id} / TRACK ${cecTrack.id} / Q ${Math.round(cecTrack.quality * 100)}% / AGE ${cecAge.toFixed(1)}S`, {
          entityId: missile.id, weaponId: missile.definition.id, platformId: missile.shooterId, targetTrackId: cecTrack.id,
        });
        return;
      }
    }
    const track = shooter?.tracks.get(target.id);
    const fresh = track && time - track.lastUpdate <= Math.max(2.5, (shooter?.definition.sensor.updateInterval ?? 1) * 2.4) && track.quality >= .08;
    if (fresh) {
      missile.commandPoint
        .copy(track.position)
        .addScaledVector(track.velocity, missile.definition.datalinkInterval);
      if (missile.midcourseLinkLostAt !== null)
        this.emit(time, "guidance", `${missile.definition.name} MIDCOURSE LINK RESTORED / ${missile.id} / LOST ${(time - missile.midcourseLinkLostAt).toFixed(1)}S / Q ${Math.round(track.quality * 100)}% / U ${track.uncertainty.toFixed(1)}`,
          {entityId:missile.id,weaponId:missile.definition.id,platformId:missile.shooterId});
      missile.midcourseLastUpdateAt = time;
      missile.midcourseTrackQuality = track.quality;
      missile.midcourseUncertainty = track.uncertainty;
      missile.midcourseLinkLostAt = null;
      missile.inertialContinuation = false;
      missile.midcourseSource = track.source === "local-radar" ? "organic-radar" : "network-cue";
    } else {
      if (missile.midcourseLinkLostAt === null) {
        missile.midcourseLinkLostAt = time;
        this.emit(time, "guidance", `${missile.definition.name} MIDCOURSE LINK LOST / ${missile.id} / LAST UPDATE T+${missile.midcourseLastUpdateAt.toFixed(1)} / Q ${Math.round(missile.midcourseTrackQuality * 100)}% / U ${missile.midcourseUncertainty.toFixed(1)} / INERTIAL CONTINUE / AUTONOMOUS SEARCH ${missile.autonomousSearchAuthorized ? "AUTHORIZED" : "NOT AUTHORIZED"}`,
          {entityId:missile.id,weaponId:missile.definition.id,platformId:missile.shooterId});
      }
      missile.inertialContinuation = true;
    }
  }
  private matchingDecoy(missile: AirMissileInstance, target: AirRuntimeTarget) {
    return this.decoys
      .filter(
        (decoy) =>
          decoy.alive &&
          decoy.side === target.side &&
          decoy.position.distanceTo(target.position) < 30 &&
          angle(
            missile.velocity,
            decoy.position.clone().sub(missile.position),
          ) <=
            missile.definition.seekerFovDeg * 0.5 &&
          ((missile.definition.guidance === "infrared" &&
            decoy.decoyType === "flare") ||
            (missile.definition.guidance !== "infrared" &&
              decoy.decoyType === "chaff")),
      )
      .sort(
        (left, right) =>
          left.position.distanceTo(missile.position) -
          right.position.distanceTo(missile.position),
      )[0];
  }
  private attemptMissileSeekerCapture(
    missile: AirMissileInstance,
    target: AirRuntimeTarget,
    decoy: AirDecoyInstance | undefined,
    range: number,
    time: number,
  ) {
    if (
      missile.phase !== "terminal" ||
      missile.seekerAcquired ||
      time < missile.nextSeekerAttempt
    )
      return;
    missile.nextSeekerAttempt = time + 0.25;
    const offBoresight = angle(
      missile.velocity,
      target.position.clone().sub(missile.position).normalize(),
    );
    let captureProbability = 0;
    if (
      missile.definition.guidance === "infrared" &&
      target.kind === "aircraft"
    ) {
      const aircraftTarget = target as AirPlatformInstance,
        targetToMissile = missile.position
          .clone()
          .sub(target.position)
          .normalize(),
        rearAspect = clamp(
          -target.velocity.clone().normalize().dot(targetToMissile),
          0,
          1,
        ),
        engineHealth =
          ((aircraftTarget.subsystemHealth.get("left-engine") ?? 0) +
            (aircraftTarget.subsystemHealth.get("right-engine") ?? 0)) /
          200;
      captureProbability = infraredSeekerCaptureProbability({
        range,
        seekerRange: missile.definition.seekerRange,
        offBoresightDeg: offBoresight,
        fieldOfViewDeg: missile.definition.seekerFovDeg,
        infraredSignature:
          target.infraredSignature * (0.55 + 0.45 * engineHealth),
        rearAspect,
        targetAltitude: target.position.y,
        flareSignal: decoy?.infraredSignature,
        // R15: Pass rearAspectOnly, weatherAttenuation, and sunPenalty from missile definition/environment.
        rearAspectOnly: missile.definition.rearAspectOnly,
        weatherAttenuation: Math.max(
          0,
          Math.min(0.75, 1 - ((this.group.userData.context as AirScenarioContext | undefined)?.localWeatherAt?.(target.position).detectionProbabilityFactor ?? 1)),
        ),
        sunPenalty: missile.sunLocked ? 0 : 1,
      });
    } else if (missile.definition.guidance !== "infrared") {
      const ecm =
          target.kind === "aircraft" && (target as AirPlatformInstance).ecmActive
            ? (target as AirPlatformInstance).definition.ecm
          : undefined;
      captureProbability = radarSeekerCaptureProbability({
        range,
        seekerRange: missile.definition.seekerRange,
        offBoresightDeg: offBoresight,
        fieldOfViewDeg: missile.definition.seekerFovDeg,
        targetRcs: target.radarCrossSection,
        ecmStrength: ecm?.strength ?? 0,
        burnThroughRange: ecm?.burnThroughRange ?? 0,
      });
    }
    if (
      roll(this.serial + missile.id.length + Math.floor(time * 4)) <
      captureProbability
    ) {
      missile.seekerAcquired = true;
      this.emit(
        time,
        "detect",
        `${missile.definition.name} SEEKER ACQUIRED / ${Math.round(captureProbability * 100)}% SOLUTION`,
      );
    }
  }
  private maintainMissileIllumination(
    missile: AirMissileInstance,
    target: AirRuntimeTarget,
    shooter: AirPlatformInstance | undefined,
    time: number,
  ) {
    if (missile.definition.guidance !== "semi-active-radar") return true;
    const track = shooter?.tracks.get(target.id),
      offset =
        track && shooter
          ? track.position.clone().sub(shooter.position)
          : undefined,
      illuminating = semiActiveIlluminationValid({
        shooterAlive: !!shooter?.alive,
        trackClassification: track?.classification ?? "unknown",
        trackQuality: track?.quality ?? 0,
        trackAge: track ? time - track.lastUpdate : Infinity,
        maximumTrackAge: (shooter?.definition.sensor.updateInterval ?? 0) * 2.2,
        offBoresightDeg:
          offset && shooter ? angle(shooter.heading, offset) : Infinity,
        illuminationFieldOfViewDeg:
          shooter?.definition.sensor.fieldOfViewDeg ?? 0,
      });
    if (!illuminating) missile.illuminationLostAt ??= time;
    else missile.illuminationLostAt = null;
    if (
      missile.illuminationLostAt === null ||
      time - missile.illuminationLostAt <= 1.5
    )
      return true;
    this.terminateMissile(missile);
    this.emit(time, "guidance", `${missile.definition.name} LOST ILLUMINATION`);
    return false;
  }
  private missileAimPoint(
    missile: AirMissileInstance,
    target: AirRuntimeTarget,
    decoy: AirDecoyInstance | undefined,
    range: number,
    dt: number,
    time: number,
  ) {
    const targetEcm =
          target.kind === "aircraft" && (target as AirPlatformInstance).ecmActive
            ? (target as AirPlatformInstance).definition.ecm
          : undefined,
      burnedThrough = range <= (targetEcm?.burnThroughRange ?? 0),
      measurementUncertainty =
        (1 - missile.definition.countermeasureResistance) * range * 0.025 +
        (burnedThrough ? 0 : (targetEcm?.strength ?? 0) * range * 0.018),
      measurement = missile.seekerAcquired
        ? seekerMeasurementPoint({
            targetPosition: target.position,
            uncertainty: measurementUncertainty,
            noise: [
              roll(time * 4 + missile.id.length),
              roll(time * 4 + missile.id.length + 1),
              roll(time * 4 + missile.id.length + 2),
            ],
          })
        : undefined;
    let aim = airToAirGuidancePoint({
      seekerAcquired: missile.seekerAcquired,
      commandPoint: missile.commandPoint,
      measuredTargetPosition: measurement
        ? new THREE.Vector3(measurement.x, measurement.y, measurement.z)
        : undefined,
    });
    if (
      !missile.seekerAcquired ||
      !decoy ||
      decoy.position.distanceTo(missile.position) >= range
    )
      return aim;
    const signal =
        missile.definition.guidance === "infrared"
          ? decoy.infraredSignature
          : decoy.radarCrossSection,
      targetSignal =
        missile.definition.guidance === "infrared"
          ? target.infraredSignature
          : target.radarCrossSection,
      ecm =
          target.kind === "aircraft" && (target as AirPlatformInstance).ecmActive
            ? (target as AirPlatformInstance).definition.ecm
          : undefined,
      burned = range <= (ecm?.burnThroughRange ?? 0),
      capture =
        (signal / (signal + targetSignal)) *
          (1 - missile.definition.countermeasureResistance) +
        (burned ? 0 : (ecm?.strength ?? 0) * 0.2);
    if (roll(this.serial + missile.age * 7) < capture * dt * 2.2) {
      aim = decoy.position.clone();
      missile.targetId = decoy.id;
      this.emit(
        time,
        "countermeasure",
        `${missile.definition.name} DECOY CAPTURE / ${decoy.decoyType.toUpperCase()}`,
      );
    }
    return aim;
  }
  private integrateAirToAirMissile(
    missile: AirMissileInstance,
    aim: THREE.Vector3,
    dt: number,
  ) {
    const flight = missile.definition.airToAirFlight,
      desired = aim.sub(missile.position).normalize(),
      turn = THREE.MathUtils.degToRad(missile.definition.maxTurnRateDeg) * dt;
    missile.velocity.copy(
      rotateToward(
        missile.velocity.clone().normalize(),
        desired,
        turn,
      ).multiplyScalar(flight
        ? stepAirToAirPropulsion({
            currentSpeed: missile.velocity.length(),
            nominalSpeed: missile.definition.speed,
            age: missile.age,
            boostSeconds: missile.definition.boostSeconds,
            sustainSeconds: flight.sustainSeconds,
            coastDragPerSecond: flight.coastDragPerSecond,
            minimumSpeedFactor: flight.minimumSpeedFactor,
            dt,
          })
        : missile.definition.speed),
    );
    missile.position.addScaledVector(missile.velocity, dt);
    missile.maximumAltitude = Math.max(missile.maximumAltitude, missile.position.y);
    missile.model.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 0, -1),
      missile.velocity.clone().normalize(),
    );
    const flame = missile.model.userData.flame as THREE.Mesh | undefined;
    if (flame) flame.visible = missile.age < missile.definition.boostSeconds;
  }
  private resolveAirToAirFuze(
    missile: AirMissileInstance,
    target: AirRuntimeTarget,
    range: number,
    time: number,
  ) {
    if (range <= missile.definition.proximityRadius) {
      if (target.kind !== "decoy") {
        const fuzeEffect = THREE.MathUtils.lerp(
          1,
          0.85,
          THREE.MathUtils.clamp(range / missile.definition.proximityRadius, 0, 1),
        );
        target.applyDamage(
          missile.definition.damage * fuzeEffect,
          missile.position,
        );
        this.standardDamageApplications++;
        if (!target.alive)
          this.emit(
            time,
            "kill",
            `${missile.definition.name} INTERCEPT / ${target.id}`,
          );
        this.emit(time, "hit", `${missile.definition.name} HIT / ${target.id}`);
      }
      this.terminateMissile(
        missile,
        target.kind === "decoy" ? "miss" : "hit",
        time,
      );
      return;
    }
    if (
      missile.age >
        (missile.definition.airToAirFlight?.maximumFlightSeconds ?? 180) ||
      missile.position.y < 0
    ) {
      if (missile.position.y < 0)
        this.onOceanSplash?.(missile.position, Math.min(1.4, missile.definition.damage / 80));
      this.terminateMissile(missile, "miss", time);
    }
  }
  private updateMissile(
    missile: AirMissileInstance,
    time: number,
    dt: number,
    context: AirScenarioContext,
  ) {
    if (!missile.alive || this.updateReleasedMissile(missile, dt)) return;
    const target = this.targetById(missile.targetId, context),
      shooter = this.aircraft.find(
        (aircraft) => aircraft.id === missile.shooterId,
      );
    if (!target) {
      this.updateMissileAfterTargetLoss(missile, dt);
      return;
    }
    if (missile.definition.guidance === "anti-ship-radar") {
      if (target.kind === "decoy") this.terminateMissile(missile, "miss", time);
      else
        this.updateAntiShipMissile(missile, target, shooter, time, dt, context);
      return;
    }
    if (missile.definition.guidance === "anti-radiation") {
      const allEmitters = [...this.armEmitters.emitters.values()];
      const fallbackEmitter = emitterFromEntity(target, time, "X");
      const emitters =
        fallbackEmitter && !allEmitters.some((e) => e.id === fallbackEmitter.id || e.platformId === target.id)
          ? [...allEmitters, fallbackEmitter]
          : allEmitters;
      const profile = ARM_WEAPONS[missile.definition.id as keyof typeof ARM_WEAPONS];
      if (!profile) { this.terminateMissile(missile,"miss",time); return; }
      const previousArmMode = missile.armSeekerMode ?? "emitter-search";
      const armState = updateArmSeeker({
        state: {
          mode: previousArmMode as any,
          targetEmitterId: missile.targetEmitterId,
          memoryExpiresAt: missile.armMemoryExpiresAt,
          reacquisitionUntil: missile.armReacquisitionUntil,
          lastSignalAt: missile.armLastSignalAt,
          lastKnownPosition: missile.commandPoint.clone(),
        },
        profile,
        missilePosition: missile.position,
        emitters,
        time,
        dt,
        sample: roll(this.serial + Math.floor(time * 10)),
      });
      missile.armSeekerMode = armState.mode;
      missile.targetEmitterId = armState.targetEmitterId;
      missile.armMemoryExpiresAt = armState.memoryExpiresAt;
      missile.armReacquisitionUntil = armState.reacquisitionUntil;
      missile.armLastSignalAt = armState.lastSignalAt;
      if (armState.mode !== previousArmMode)
        this.emit(time, "guidance", `${missile.definition.name} ARM SEEKER ${previousArmMode.toUpperCase()} -> ${armState.mode.toUpperCase()}`, { entityId: missile.id, launchId: missile.id, targetTrackId: missile.targetId, targetEmitterId: missile.targetEmitterId, armSeekerMode: armState.mode });
      if (armState.lastKnownPosition) missile.commandPoint.copy(armState.lastKnownPosition);
      missile.age += dt; this.integrateAirToAirMissile(missile, missile.commandPoint.clone(), dt);
      const lockedEmitter =
        (armState.targetEmitterId ? emitters.find((e) => e.id === armState.targetEmitterId) : undefined) ??
        emitters.find((e) => e.platformId === target.id);
      if (lockedEmitter && target.kind !== "decoy" && missile.position.distanceTo(lockedEmitter.position)<=missile.definition.proximityRadius) {
        const candidateHit = lockedEmitter.platformId ? this.targetById(lockedEmitter.platformId, context) : undefined;
        const hitTarget = candidateHit && candidateHit.kind !== "decoy" ? candidateHit : target;
        hitTarget.applyDamage(missile.definition.damage, missile.position);
        this.emit(time,"kill",`${missile.definition.name} ARM EMITTER HIT / ${lockedEmitter.id}`);
        this.terminateMissile(missile,"hit",time);
      }
      else if (armState.mode === "lost" ||
        !shouldContinueArmFlight({
          age: missile.age,
          maximumFlightSeconds: missile.definition.airToAirFlight?.maximumFlightSeconds,
        })) this.terminateMissile(missile,"miss",time);
      return;
    }
    const range = missile.position.distanceTo(target.position);
    missile.age += dt;
    missile.phase = airToAirMissilePhase({
      age: missile.age,
      boostSeconds: missile.definition.boostSeconds,
      commandRange: missile.position.distanceTo(missile.commandPoint),
      seekerRange: missile.definition.seekerRange,
      seekerAcquired: missile.seekerAcquired,
    });
    this.updateMissileDatalink(missile, target, shooter, time);
    const decoy = this.matchingDecoy(missile, target);
    this.attemptMissileSeekerCapture(missile, target, decoy, range, time);
    if (!this.maintainMissileIllumination(missile, target, shooter, time))
      return;
    let aim = this.missileAimPoint(missile, target, decoy, range, dt, time);
    if (missile.sunLocked) {
      aim = missile.position.clone().addScaledVector(AFTERNOON_SUN_DIRECTION, 500);
    } else if (missile.seekerFailed) {
      aim = missile.position.clone().addScaledVector(missile.velocity.lengthSq() > 0.01 ? missile.velocity.clone().normalize() : new THREE.Vector3(0, 0, -1), 500);
    }
    const flight = missile.definition.airToAirFlight;
    if (flight && !missile.seekerAcquired && !missile.sunLocked && !missile.seekerFailed)
      aim = airToAirMidcourseAimPoint({
        commandPoint: aim,
        missilePosition: missile.position,
        seekerAcquired: missile.seekerAcquired,
        loftAltitude: flight.loftAltitude,
        loftTransitionRange: flight.loftTransitionRange,
      });
    this.integrateAirToAirMissile(missile, aim, dt);
    this.resolveAirToAirFuze(missile, target, range, time);
  }
  private updateAntiShipMissile(
    m: AirMissileInstance,
    target: TargetableEntity,
    shooter: AirPlatformInstance | undefined,
    time: number,
    dt: number,
    context: AirScenarioContext,
  ) {
    const flight = m.definition.antiShipFlight;
    if (!flight)
      throw new Error(`${m.definition.id} missing anti-ship flight envelope`);
    const cm = context.countermeasures?.(target.id),
      burnThrough =
        !!cm &&
        (!cm.ecmEnabled ||
          cm.ecmHealth <= 0.05 ||
          resultRangeFor(m, target) <= cm.burnThroughRange),
      ecmPenalty =
        cm && cm.ecmEnabled && !burnThrough ? cm.ecmStrength * 0.42 : 0,
      rcsFactor = THREE.MathUtils.clamp(
        0.55 + (target.radarCrossSection / 20) * 0.35,
        0.55,
        0.9,
      ),
      seekerCaptureProbability =
        THREE.MathUtils.clamp(
          (burnThrough ? 0.96 : 0.82) - ecmPenalty,
          0.12,
          0.96,
        ) * rcsFactor,
      previousPhase = m.phase,
      previousAcquired = m.seekerAcquired,
      result = updateAntiShipGuidance({
        state: m,
        config: {
          boostSeconds: m.definition.boostSeconds,
          terminalRange: m.definition.seekerRange,
          seekerRange: m.definition.seekerRange,
          seekerFovDeg: m.definition.seekerFovDeg,
          boostAltitude: Math.max(flight.boostAltitude, m.position.y),
          cruiseAltitude: flight.cruiseAltitude,
          terminalAltitude: flight.terminalAltitude,
          boostSpeed: m.definition.speed * flight.boostSpeedFactor,
          cruiseSpeed: m.definition.speed * flight.cruiseSpeedFactor,
          terminalSpeed: m.definition.speed,
          midcourseTurnRateDeg: m.definition.maxTurnRateDeg,
          terminalTurnRateDeg:
            m.definition.maxTurnRateDeg * flight.terminalTurnFactor,
        },
        position: m.position,
        velocity: m.velocity,
        commandPoint: m.commandPoint,
        commandVelocity:
          shooter?.tracks.get(target.id)?.velocity ?? new THREE.Vector3(),
        targetPosition: target.position,
        targetVelocity: target.velocity,
        dt,
        seekerCaptureProbability,
        seekerSample: roll(this.serial + m.id.length + Math.floor(m.age * 4)),
      });
    m.velocity.copy(result.direction.multiplyScalar(result.speed));
    m.position.addScaledVector(m.velocity, dt);
    m.position.y = Math.max(
      0.08,
      THREE.MathUtils.lerp(
        m.position.y,
        result.desiredAltitude,
        Math.min(1, dt * (m.phase === "terminal" ? 1.4 : 0.55)),
      ),
    );
    m.model.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 0, -1),
      m.velocity.clone().normalize(),
    );
    const flame = m.model.userData.flame as THREE.Mesh | undefined;
    if (flame) flame.visible = m.age < m.definition.boostSeconds;
    if (previousPhase !== "terminal" && m.phase === "terminal")
      this.emit(
        time,
        "maneuver",
        `${m.definition.name} ACTIVE SEARCH / COMMAND RANGE ${result.commandRange.toFixed(0)} wu`,
      );
    if (!previousAcquired && result.acquiredNow)
      this.emit(
        time,
        "detect",
        `${m.definition.name} SEEKER ACQUIRED / ${Math.round(result.captureProbability * 100)}% SOLUTION / ${burnThrough ? "BURN THROUGH" : "PROBABILISTIC"}`,
      );
    if (
      m.phase === "terminal" &&
      !m.countermeasureRequested &&
      result.targetRange <= m.definition.seekerRange
    ) {
      m.countermeasureRequested = true;
      m.countermeasureRequestedAt = time;
      const launched = context.requestShipCountermeasure?.({
        targetId: target.id,
        threatId: m.id,
        threatPosition: m.position.clone(),
      });
      if (launched)
        this.emit(
          time,
          "countermeasure",
          `${m.definition.name} DEFENDER SRBOC LAUNCH OBSERVED`,
        );
    }
    if (
      m.seekerAcquired &&
      !m.softKillResolved &&
      cm &&
      time - (m.countermeasureRequestedAt ?? -Infinity) >= 1.2
    ) {
      m.softKillResolved = true;
      const nearest = cm.decoys
          .filter((d) => d.position.distanceTo(target.position) < 30)
          .sort(
            (a, b) =>
              a.position.distanceTo(m.position) -
              b.position.distanceTo(m.position),
          )[0],
        contest = radarCountermeasureContest({
          targetRcs: target.radarCrossSection,
          targetRange: result.targetRange,
          decoyRcs: nearest?.rcs,
          decoyRange: nearest?.position.distanceTo(m.position),
          ecmEnabled: cm.ecmEnabled,
          ecmStrength: cm.ecmStrength,
          ecmHealth: cm.ecmHealth,
          burnThroughRange: cm.burnThroughRange,
        });
      if (roll(this.serial + m.id.length) < contest.defeatProbability) {
        this.terminateMissile(m, "miss", time);
        this.emit(
          time,
          "countermeasure",
          `${m.definition.name} SOFT KILL / ${nearest ? "ECM + DECOY" : "ECM"} / PK ${Math.round(contest.defeatProbability * 100)}%`,
        );
        return;
      }
      this.emit(
        time,
        "countermeasure",
        `${m.definition.name} ${result.targetRange <= cm.burnThroughRange ? "BURN THROUGH" : nearest ? "DECOY REJECTED" : "ECM CONTESTED"}`,
      );
    }
    if (result.targetRange <= m.definition.proximityRadius) {
      target.applyDamage(m.definition.damage, m.position);
      this.standardDamageApplications++;
      this.terminateMissile(m, "hit", time);
      this.emit(time, "hit", `${m.definition.name} HIT / ${target.id}`);
      return;
    }
    const maximumFlightSeconds =
      m.definition.airToAirFlight?.maximumFlightSeconds ??
      Math.ceil(
        (m.definition.maxRange /
          Math.max(1, m.definition.speed * flight.cruiseSpeedFactor)) *
          1.25,
      );
    if (m.age > maximumFlightSeconds) {
      this.terminateMissile(m, "miss", time);
      this.emit(time, "guidance", `${m.definition.name} MAX FLIGHT TIME EXPIRED`);
    }
  }
  private applyAircraftDamage(
    a: AirPlatformInstance,
    damage: number,
    point: THREE.Vector3,
    time: number,
  ) {
    const localHit = a.model.worldToLocal(point.clone()),
      resolution = resolveAircraftHit({
        localHit,
        modelLength: Number(a.model.userData.modelLength ?? 8),
        damage,
      }),
      primaryBefore = a.subsystemHealth.get(resolution.primary) ?? 100;
    a.subsystemHealth.set(
      resolution.primary,
      Math.max(0, primaryBefore - resolution.primaryDamage),
    );
    if (resolution.structureDamage > 0)
      a.subsystemHealth.set(
        "structure",
        Math.max(
          0,
          (a.subsystemHealth.get("structure") ?? 100) -
            resolution.structureDamage,
        ),
      );
    this.emit(
      time,
      "damage",
      `${a.definition.name} ${resolution.zone.toUpperCase()} / ${resolution.primary.toUpperCase()} ${Math.round(a.subsystemHealth.get(resolution.primary) ?? 0)}% / STRUCTURE ${Math.round(a.subsystemHealth.get("structure") ?? 0)}%`,
    );
    const disposition = airDamageDisposition({
      structure: a.subsystemHealth.get("structure") ?? 0,
      leftEngine: a.subsystemHealth.get("left-engine") ?? 0,
      rightEngine: a.subsystemHealth.get("right-engine") ?? 0,
      radar: a.subsystemHealth.get("radar") ?? 0,
      flightControl: a.subsystemHealth.get("flight-control") ?? 0,
      weapons: a.subsystemHealth.get("weapons") ?? 0,
    });
    if (disposition === "mission-kill") {
      a.alive = false;
      a.state = "disabled";
      // R18: Cancel any pending hardpoint releases immediately on mission kill.
      for (const hp of a.hardpoints) {
        if (hp.state === "releasing" || hp.state === "reserved") {
          hp.state = "ready";
          hp.releaseAt = Infinity;
          hp.targetId = null;
          hp.targetEmitterId = null;
        }
      }
      this.emit(
        time,
        "kill",
        `${a.definition.name} MISSION KILL / LOSS OF CONTROL`,
      );
    } else if (disposition === "egress" && a.mission !== "return") {
      a.mission = "return";
      a.state = "egress";
      this.emit(time, "maneuver", `${a.definition.name} DAMAGE ABORT / RETURN`);
    }
  }
  private updateDecoys(dt: number) {
    for (const d of this.decoys) {
      if (!d.alive) continue;
      d.age += dt;
      d.position.addScaledVector(d.velocity, dt);
      d.velocity.multiplyScalar(Math.max(0, 1 - dt * 0.12));
      d.velocity.y -= dt * 0.05;
      const opacity = Math.max(0, 0.85 * (1 - d.age / d.life));
      d.model.traverse((object) => {
        if (object instanceof THREE.Mesh)
          (object.material as THREE.MeshBasicMaterial).opacity = opacity;
      });
      d.model.scale.setScalar(
        1 + d.age * (d.decoyType === "chaff" ? 0.32 : 0.06),
      );
      if (d.age >= d.life) {
        d.alive = false;
        d.model.visible = false;
      }
    }
  }
  diagnostics() {
    const live = this.aircraft.filter((a) => a.alive),
      ksr = this.missiles.filter((m) => m.definition.id === "KSR-5");
    return {
      aircraft: this.aircraft.length,
      live: live.length,
      blueLive: live.filter((a) => a.side === "blue").length,
      redLive: live.filter((a) => a.side === "red").length,
      missiles: this.missiles.length,
      activeMissiles: this.missiles.filter((m) => m.alive).length,
      chaff: this.decoys.filter((d) => d.alive && d.decoyType === "chaff")
        .length,
      flares: this.decoys.filter((d) => d.alive && d.decoyType === "flare")
        .length,
      missileWarnings: this.aircraft.reduce(
        (sum, a) => sum + a.missileWarnings.size,
        0,
      ),
      ecmDetections: this.events.filter(
        (e) => e.kind === "detect" && e.text.includes(" / ECM"),
      ).length,
      launches: this.events.filter((e) => e.kind === "launch").length,
      hits: this.events.filter((e) => e.kind === "hit").length,
      kills: this.events.filter((e) => e.kind === "kill").length,
      standardDamageApplications: this.standardDamageApplications,
      ksrMaximumSpeed: Math.max(0, ...ksr.map((m) => m.velocity.length())),
      advancedFlightUpdates: this.aircraft.reduce(
        (sum, aircraft) => sum + aircraft.advancedFlightState.updateCount,
        0,
      ),
      advancedFlightStates: this.aircraft.map((aircraft) => ({
        id: aircraft.id,
        angleOfAttackDeg: aircraft.advancedFlightState.angleOfAttackDeg,
        loadFactor: aircraft.advancedFlightState.loadFactor,
        dynamicPressure: aircraft.advancedFlightState.dynamicPressure,
        specificEnergy: aircraft.advancedFlightState.specificEnergy,
        specificExcessPower: aircraft.advancedFlightState.specificExcessPower,
        externalStoresMassKg:
          aircraft.advancedFlightState.externalStoresMassKg,
        grossMassRatio: aircraft.advancedFlightState.grossMassRatio,
        effectiveStallSpeed:
          aircraft.advancedFlightState.effectiveStallSpeed,
        thrustAcceleration:
          aircraft.advancedFlightState.thrustAcceleration,
        parasiteDragAcceleration:
          aircraft.advancedFlightState.parasiteDragAcceleration,
        inducedDragAcceleration:
          aircraft.advancedFlightState.inducedDragAcceleration,
        stalled: aircraft.advancedFlightState.stalled,
        controlMode: aircraft.advancedFlightState.controlMode,
        updates: aircraft.advancedFlightState.updateCount,
      })),
      tacticalStates: this.aircraft.map((aircraft) => ({
        id: aircraft.id,
        mode: aircraft.tacticalState.mode,
        supportedWeaponId: aircraft.tacticalState.supportedWeaponId,
        launchZone: aircraft.tacticalState.lastLaunchZone,
        formationRole: aircraft.tacticalState.formationRole,
        formationCommandSlot: aircraft.tacticalState.formationCommandSlot,
        formationTrackNumber: aircraft.tacticalState.formationTrackNumber,
        threatPhase: aircraft.tacticalState.threatPhase,
        actualTurnRateDeg: Number(aircraft.model.userData.actualTurnRateDeg ?? 0),
        maximumTurnRateDeg: Number(aircraft.model.userData.maximumTurnRateDeg ?? 0),
        threatBeamRadialDot: Number(
          aircraft.model.userData.threatBeamRadialDot ?? 1,
        ),
        minimumThreatBeamRadialDot: Number(
          aircraft.model.userData.minimumThreatBeamRadialDot ?? 1,
        ),
        bfmShotWindowSeconds: aircraft.tacticalState.bfmShotWindowSeconds,
      })),
      perceptionUpdates: this.aircraft.reduce(
        (sum, aircraft) => sum + aircraft.pilotPerception.updateCount,
        0,
      ),
      perceivedContacts: this.aircraft.map((aircraft) => ({
        id: aircraft.id,
        contacts: [...aircraft.pilotPerception.contacts.values()].map(
          (contact) => ({
            trackNumber: contact.trackNumber,
            source: contact.source,
            classification: contact.classification,
            quality: contact.quality,
            uncertainty: contact.uncertainty,
            weaponAuthorization: contact.weaponAuthorization,
          }),
        ),
      })),
      missionPlanningUpdates: this.aircraft.reduce(
        (sum, aircraft) => sum + aircraft.missionPlanningState.updates,
        0,
      ),
      missionPlanningStates: this.aircraft.map((aircraft) => ({
        id: aircraft.id,
        assignedMission: aircraft.missionPlanningState.assignedMission,
        order: aircraft.mission,
        phase: aircraft.missionPlanningState.phase,
        reason: aircraft.missionPlanningState.reason,
        updates: aircraft.missionPlanningState.updates,
        position: aircraft.position.toArray(),
        fuelRemaining: aircraft.fuel,
        fuelRatio: aircraft.fuel /
          Math.max(1, aircraft.definition.flight.fuelSeconds),
        routeIndex: aircraft.scenarioRouteIndex,
        routePointCount: aircraft.scenarioRoute.length,
        launchZoneDistance: aircraft.scenarioLaunchZone
          ? aircraft.position.distanceTo(aircraft.scenarioLaunchZone.center)
          : null,
        launchZoneRadius: aircraft.scenarioLaunchZone?.radius ?? null,
        weapons: [...aircraft.ammo.entries()].map(([id, count]) => ({ id, count })),
      })),
      pilotUpdates: this.aircraft.reduce(
        (sum, aircraft) => sum + aircraft.pilotState.updates,
        0,
      ),
      pilotStates: this.aircraft.map((aircraft) => ({
        id: aircraft.id,
        skill: aircraft.pilotSkill,
        stress: aircraft.pilotState.stress,
        fatigue: aircraft.pilotState.fatigue,
        taskSaturation: aircraft.pilotState.taskSaturation,
        gToleranceAvailable: aircraft.pilotState.gToleranceAvailable,
        reactionRemaining: aircraft.pilotState.threatReactionRemaining,
        controlPrecision: aircraft.pilotState.effectiveControlPrecision,
        updates: aircraft.pilotState.updates,
      })),
    };
  }
  visualDiagnostics() {
    return {
      smoking: this.aircraft.filter(
        (a) =>
          (a.model.userData.damageSmoke as THREE.Object3D | undefined)?.visible,
      ).length,
      burning: this.aircraft.filter(
        (a) =>
          (a.model.userData.damageFire as THREE.Object3D | undefined)?.visible,
      ).length,
      crashed: this.aircraft.filter((a) => a.state === "crashed").length,
    };
  }
  hasActiveCombat() {
    return (
      this.missiles.some((m) => m.alive) ||
      this.aircraft.some(
        (a) => a.alive && a.state !== "egress" && a.mission !== "return",
      )
    );
  }
  focusTarget() {
    return (
      this.missiles.find((m) => m.alive)?.model ??
      this.aircraft.find((a) => a.alive)?.model ??
      null
    );
  }
}
