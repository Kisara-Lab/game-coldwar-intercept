import { uncertaintyWorldToMeters } from "../radar/model.js";
import { resolveWorldUnitsPerKm } from "../scenario-system/world-scale.js";
import * as THREE from "three";
import type { TargetableEntity } from "../combat-entity.js";
import type { DefenseTarget, Interceptor } from "../combat-types.js";
import type { ShipDefinition, ShipWeapon, SubsystemId } from "../ship-types.js";
import type { ShipCombatantInstance, ShipTrackEstimate } from "../ships/types.js";
import { ShipSensorRuntime, type ShipSensorObservation } from "../ships/sensor-runtime.js";
import { reassessFleetCommand } from "./command-runtime.js";
import { FleetAirDefenseCoordinator } from "./air-defense-coordinator.js";
import { FleetSurfaceWarfareCoordinator } from "./surface-warfare-coordinator.js";
import { createNavalForceRuntime } from "./force-runtime.js";
import { updateFleetFormation } from "./formation-runtime.js";
import { FleetLink11Runtime } from "./link11-runtime.js";
import { updateForceEngagements } from "./engagement-runtime.js";
import { observeFleet, type FleetObservation } from "./observability.js";
import { ShipLauncherAdapter, type ShipPhysicalLaunch } from "../ships/launcher-adapter.js";
import { ShipElectronicWarfareRuntime, type ShipCountermeasureSnapshot } from "../ships/electronic-warfare-runtime.js";
import { ShipCiwsRuntime, type ShipCiwsTargetProfile } from "../ships/ciws-runtime.js";
import { ShipDamageControlRuntime } from "../ships/damage-control-runtime.js";
import { FleetElectronicWarfareVisuals } from "./electronic-warfare-visuals.js";
import { FleetDamageVisuals } from "./damage-visuals.js";
import { FleetLaunchObservability } from "./launch-observability.js";
import type { NavalForceRuntime, NavalForceScenario, SurfaceStrikeAssignment } from "./types.js";
import type { PropagationSpatialZone, SpaceWeatherSnapshot } from "../space-weather/types.js";
import { applyShipShadowFlags } from "../models/ships/ship-static-batcher.js";
import type { TrackFusionEvent } from "../tracks/conflict-fusion.js";
import { CecRuntime } from "../cec/runtime.js";
import { createCecMeasurement } from "../cec/measurement-runtime.js";
import type { CecCompositeTrack } from "../cec/types.js";

export interface LegacyFlagshipSnapshot {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  heading: number;
  speedKnots: number;
  commandedSpeedKnots: number;
  hullIntegrity: number;
  subsystemHealth: ReadonlyMap<SubsystemId, number>;
  magazines: ReadonlyMap<ShipWeapon, number>;
}

export interface FleetSceneIntegrationOptions {
  scene: THREE.Scene;
  scenario: NavalForceScenario;
  definitions: ReadonlyMap<string, ShipDefinition>;
  flagshipModel: THREE.Group;
  flagshipSnapshot: () => LegacyFlagshipSnapshot;
  applyFlagshipDamage: (damage: number, hitPoint: THREE.Vector3) => void;
  registerModel?: (model: THREE.Group) => void;
  resolveDefenseTarget?: (localTrackId: string) => DefenseTarget | undefined;
  launchInterceptor?: (event: ShipPhysicalLaunch) => Interceptor;
  launchEffect?: (origin: THREE.Vector3, direction: THREE.Vector3) => void;
  log?: (message: string) => void;
  resolveCiwsHit?: (target: DefenseTarget, damage: number) => boolean;
  ciwsTargetProfile?: (target: DefenseTarget) => ShipCiwsTargetProfile;
  createCiwsTracer?: (target: THREE.Vector3, origin: THREE.Vector3) => void;
  cecRuntime?: CecRuntime;
  executeSurfaceStrike?: (event: {
    ship: ShipCombatantInstance;
    assignment: SurfaceStrikeAssignment;
    rounds: number;
  }) => number;
}

export class FleetSceneIntegration {
  readonly force: NavalForceRuntime;
  readonly flagshipId: string;
  private readonly externalShips: ReadonlySet<string>;
  private readonly companions: ShipCombatantInstance[];
  private readonly sensors = new ShipSensorRuntime();
  private readonly link11 = new FleetLink11Runtime();
  private readonly cec: CecRuntime;
  private readonly airDefense = new FleetAirDefenseCoordinator();
  private readonly surfaceWarfare = new FleetSurfaceWarfareCoordinator();
  private readonly launchers: ShipLauncherAdapter[] = [];
  private readonly electronicWarfare = new ShipElectronicWarfareRuntime();
  private readonly electronicWarfareVisuals: FleetElectronicWarfareVisuals;
  private readonly damageVisuals = new FleetDamageVisuals();
  private readonly ciws = new ShipCiwsRuntime();
  private readonly damageControl = new ShipDamageControlRuntime();
  readonly launchObservability = new FleetLaunchObservability();
  private currentTime = 0;
  private ciwsEnabled = true;
  private readonly fusionAarStates = new Map<string, { firstSeenAt:number; logged:boolean; lastLoggedAt:number }>();
  private readonly scenarioRoutes = new Map<string, { points: readonly THREE.Vector3[]; loop: boolean; index: number }>();
  private localWeatherAt?: (position: THREE.Vector3) => { radarRangeFactor:number; detectionProbabilityFactor:number; measurementNoiseFactor:number };

  constructor(private readonly options: FleetSceneIntegrationOptions) {
    if (options.cecRuntime) options.cecRuntime.network.config.enabled = options.scenario.datalinkEra === "cec-enabled";
    this.electronicWarfareVisuals = new FleetElectronicWarfareVisuals(options.scene);
    this.cec = options.cecRuntime ?? new CecRuntime({
      enabled: options.scenario.datalinkEra === "cec-enabled",
      maxParticipants: 16,
      maxRange: 2500,
      baseDelay: 0.12,
      reliability: 0.98,
    }, 0xCEC);
    const scenarioOtc = options.scenario.ships.find((entry) => entry.commandRoles.includes("otc"));
    if (!scenarioOtc) throw new Error(`Fleet ${options.scenario.id} has no OTC model owner`);
    this.force = createNavalForceRuntime(
      options.scenario,
      options.definitions,
      new Map([[scenarioOtc.instanceId, options.flagshipModel]]),
    );
    this.flagshipId = this.force.commandRoles.get("otc")!;
    this.externalShips = new Set([this.flagshipId]);
    const flagship = this.force.ships.get(this.flagshipId)!;
    flagship.applyDamage = options.applyFlagshipDamage;
    this.companions = [...this.force.ships.values()].filter((ship) => ship.id !== this.flagshipId);
    if (options.scenario.datalinkEra === "cec-enabled") {
      for (const ship of this.force.ships.values()) {
        const connected = this.force.shipComms.get(ship.id)?.connected !== false;
        this.cec.register({
          id: ship.id, side: ship.side === "blue" ? "blue" : "red", position: ship.position,
          cecCapable: ship.id === this.flagshipId || ship.definition.id === "ticonderoga" || /cg-57/i.test(ship.definition.hullNumber ?? ""), alive: ship.alive,
          receiveEnabled: ship.alive && connected, transmitEnabled: ship.alive && connected, timeSyncQuality: 1,
        });
      }
    }
    for (const entry of options.scenario.ships) if (entry.scenarioRoute?.length) {
      this.scenarioRoutes.set(entry.instanceId, {
        points:entry.scenarioRoute.map((point) => new THREE.Vector3(...point)),
        loop:entry.scenarioRouteLoop ?? false,
        index:0,
      });
    }
    for (const ship of this.companions) {
      ship.applyDamage = (damage, hitPoint) => this.damageControl.applyImpact(ship, damage, hitPoint, this.currentTime);
      ship.model.userData.fleetShipId = ship.id;
      ship.model.userData.fleetRole = this.force.formationRoles.get(ship.id);
      applyShipShadowFlags(ship.model);
      options.registerModel?.(ship.model);
      options.scene.add(ship.model);
    }
    if (options.resolveDefenseTarget && options.launchInterceptor && options.launchEffect)
      for (const ship of this.force.ships.values()) this.launchers.push(new ShipLauncherAdapter({
        force: this.force,
        ship,
        resolveTarget: options.resolveDefenseTarget,
        launch: (event) => {
          this.launchObservability.record(event, this.currentTime);
          return options.launchInterceptor!(event);
        },
        launchEffect: options.launchEffect,
        log: options.log ?? (() => undefined),
      }));
    this.syncFlagship();
  }

  private syncFlagship() {
    const state = this.options.flagshipSnapshot();
    const flagship = this.force.ships.get(this.flagshipId)!;
    flagship.velocity.copy(state.velocity);
    flagship.heading = state.heading;
    flagship.speedKnots = state.speedKnots;
    flagship.commandedSpeedKnots = state.commandedSpeedKnots;
    flagship.hullIntegrity = state.hullIntegrity;
    flagship.alive = state.hullIntegrity > 0;
    for (const [id, health] of state.subsystemHealth) flagship.subsystemHealth.set(id, health);
    for (const [weapon, rounds] of state.magazines) flagship.magazines.rounds.set(weapon, rounds);
  }

  update(now: number, dt: number) {
    this.currentTime = now;
    this.syncFlagship();
    reassessFleetCommand(this.force, now);
    this.surfaceWarfare.update(this.force, now);
    for (const assignment of this.force.surfaceAssignments.values()) {
      if (assignment.status !== "assigned") continue;
      if (!this.options.executeSurfaceStrike) continue;
      const shooter = this.force.ships.get(assignment.shooterId);
      if (!shooter?.alive || shooter.magazines.surfaceStrike <= 0 || assignment.requestedWeapons <= 0) continue;
      const rounds = Math.min(assignment.requestedWeapons, shooter.magazines.surfaceStrike);
      const rawLaunched = this.options.executeSurfaceStrike({ ship: shooter, assignment, rounds });
      const launched = typeof rawLaunched === "number" && Number.isFinite(rawLaunched)
        ? Math.min(rounds, Math.max(0, Math.floor(rawLaunched)))
        : 0;
      if (launched <= 0) continue;
      shooter.magazines.surfaceStrike -= launched;
      assignment.status = "accepted";
      this.options.log?.(`${shooter.definition.name} ASUW STRIKE / ${launched}x RGM-84 -> ${assignment.targetId}`);
    }
    const independentlyRouted = new Set([...this.externalShips, ...this.scenarioRoutes.keys()]);
    updateFleetFormation({
      force: this.force,
      dt,
      externallyIntegratedShipIds: independentlyRouted,
    });
    for (const [shipId, route] of this.scenarioRoutes) {
      if (this.externalShips.has(shipId)) continue;
      const ship = this.force.ships.get(shipId);
      if (!ship?.alive || !route.points.length) continue;
      let waypoint = route.points[Math.min(route.index, route.points.length - 1)];
      if (ship.position.distanceTo(waypoint) < 18) {
        if (route.index < route.points.length - 1) route.index++;
        else if (route.loop) route.index = 0;
        waypoint = route.points[route.index];
      }
      const offset = waypoint.clone().sub(ship.position);
      if (offset.lengthSq() > 1) {
        const desiredHeading = Math.atan2(-offset.z, offset.x);
        const turn = THREE.MathUtils.degToRad(ship.definition.platform.turnRateDeg) * dt;
        const error = Math.atan2(Math.sin(desiredHeading - ship.heading), Math.cos(desiredHeading - ship.heading));
        ship.heading += THREE.MathUtils.clamp(error, -turn, turn);
      }
      ship.commandedSpeedKnots = Math.min(ship.definition.platform.maxSpeedKnots, Math.max(0, ship.commandedSpeedKnots));
      const speedDelta = ship.commandedSpeedKnots - ship.speedKnots;
      const rate = speedDelta >= 0 ? ship.definition.platform.accelerationKnotsPerSecond : ship.definition.platform.decelerationKnotsPerSecond;
      ship.speedKnots += THREE.MathUtils.clamp(speedDelta, -rate * dt, rate * dt);
      ship.velocity.set(Math.cos(ship.heading), 0, -Math.sin(ship.heading)).multiplyScalar(ship.speedKnots * .005144);
      ship.position.addScaledVector(ship.velocity, dt);
      ship.model.rotation.y = ship.heading;
    }
    for (const ship of this.force.ships.values()) {
      if (!this.externalShips.has(ship.id)) this.damageControl.update(ship, now, dt);
      this.electronicWarfare.update(ship, dt);
    }
    this.electronicWarfareVisuals.update(
      [...this.force.ships.values()].flatMap((ship) => ship.electronicWarfare.decoys),
    );
    this.damageVisuals.update(this.companions, now);
    for (const launcher of this.launchers) launcher.update(now, dt);
  }

  updateSensors(now: number, dt: number, observations: readonly ShipSensorObservation[], worldUnitsPerKm?: number) {
    this.force.worldUnitsPerKm = resolveWorldUnitsPerKm(worldUnitsPerKm);
    for (const ship of this.force.ships.values()) this.sensors.update(ship, now, dt, observations, this.localWeatherAt, worldUnitsPerKm);
    if (this.scenarioCecEnabled()) this.collectCecMeasurements(now);
  }

  private syncCecParticipant(ship: ShipCombatantInstance) {
    const participant = this.cec.network.roster.find((p) => p.id === ship.id);
    if (!participant) return;
    const connected = this.force.shipComms.get(ship.id)?.connected !== false;
    participant.alive = ship.alive;
    participant.transmitEnabled = ship.alive && connected;
    participant.receiveEnabled = ship.alive && connected;
  }

  updateNetwork(now: number, enabled: boolean) {
    this.link11.update(this.force, now, enabled);
    for(const event of this.link11.drainFusionEvents())this.recordFusionAarEvent(event,now);
    if (this.scenarioCecEnabled()) {
      for (const ship of this.force.ships.values()) this.syncCecParticipant(ship);
      const tracks = enabled ? this.cec.update(now) : [];
      for (const ship of this.force.ships.values()) {
        ship.cecTracks.clear();
        const connected = this.force.shipComms.get(ship.id)?.connected !== false;
        if (!enabled || !ship.alive || !connected) continue;
        for (const track of tracks) {
          ship.cecTracks.set(track.targetId, track);
          // Promote the shared measurement picture into the ship's local
          // engagement view. The coordinator still performs local fire
          // control, channel, magazine and launcher checks before assignment.
          const existing = ship.localTracks.get(track.targetId);
          const classification =
            track.classification === "missile"
              || track.classification === "aircraft"
              || track.classification === "ship"
              ? track.classification
              : existing?.classification ?? "unknown";
          const cecEstimate: ShipTrackEstimate = {
            targetId: track.targetId,
            position: track.position.clone(),
            velocity: track.velocity.clone(),
            quality: track.quality,
            uncertainty: uncertaintyWorldToMeters(Math.sqrt(Math.max(0, track.covariance.positionVariance)), this.force.worldUnitsPerKm),
            classification,
            source: "passive-fusion",
            updatedAt: track.lastMeasurementAt,
            weaponQuality: track.engagementQuality === "weapon" && track.weaponSupport.allowed,
            contributors: [...track.contributors],
          };
          if (!existing || existing.source !== "local-radar" || existing.updatedAt < cecEstimate.updatedAt)
            ship.localTracks.set(track.targetId, cecEstimate);
        }
      }
    }
  }

  private scenarioCecEnabled() { return this.options.scenario.datalinkEra === "cec-enabled"; }

  private collectCecMeasurements(now: number) {
    for (const ship of this.force.ships.values()) {
      this.syncCecParticipant(ship);
      const participant = this.cec.network.roster.find((p) => p.id === ship.id);
      const connected = this.force.shipComms.get(ship.id)?.connected !== false;
      if (!participant?.transmitEnabled || !ship.alive || !connected) continue;
      for (const track of ship.localTracks.values()) {
        if (track.source !== "local-radar" || !track.weaponQuality) continue;
        const measurement = createCecMeasurement({
          sourcePlatformId: ship.id,
          sourceSensorId: "ship-primary-radar",
          targetId: track.targetId,
          position: track.position,
          velocity: track.velocity,
          classification: track.classification,
          observedAt: track.updatedAt,
          sourceMode: "ship-radar",
          quality: track.quality,
          timeSyncQuality: participant.timeSyncQuality,
        });
        this.cec.ingest(measurement, now);
      }
    }
  }

  cecTracks(): readonly CecCompositeTrack[] { return [...this.cec.fusion.tracks.values()]; }
  cecDiagnostics() { return { enabled: this.scenarioCecEnabled(), roster: this.cec.network.roster.map((p) => p.id), tracks: this.cecTracks().map((t) => ({ id:t.id, targetId:t.targetId, contributors:t.contributors, quality:t.quality, engagementQuality:t.engagementQuality, age:t.fusionAge })) }; }

  private recordFusionAarEvent(event:TrackFusionEvent,now:number) {
    const format=(kind:string)=>`TRACK CONFLICT ${kind} / ${event.trackId} / SEP ${event.separation.toFixed(1)} / CONFIRM ${event.confirmations} / ${event.contributors.join("|")}`;
    if(event.kind==="conflict-detected"){
      if(!this.fusionAarStates.has(event.trackId))this.fusionAarStates.set(event.trackId,{firstSeenAt:now,logged:false,lastLoggedAt:Number.NEGATIVE_INFINITY});
      return;
    }
    const state=this.fusionAarStates.get(event.trackId);
    if(event.kind==="conflict-resolved"){
      if(state?.logged)this.options.log?.(format("RESOLVED"));
      this.fusionAarStates.delete(event.trackId);
      return;
    }
    if(!state)return;
    if(!state.logged){
      if(now-state.firstSeenAt<3)return;
      this.options.log?.(format("DETECTED"));
      state.logged=true;state.lastLoggedAt=now;
      return;
    }
    if(now-state.lastLoggedAt>=8){
      this.options.log?.(format("UPDATED"));
      state.lastLoggedAt=now;
    }
  }

  setSpaceWeather(snapshot: SpaceWeatherSnapshot | null) {
    this.link11.setPropagationSnapshot(snapshot);
  }
  setPropagationZones(zones: readonly PropagationSpatialZone[]) { this.link11.setPropagationZones(zones); }
  setLocalWeatherProvider(provider: typeof this.localWeatherAt) { this.localWeatherAt = provider; }
  setShipEmconMode(shipId: string, mode: import("../sensors/passive-types.js").EmconMode, now = this.currentTime) {
    const ship = this.force.ships.get(shipId);
    if (!ship) return false;
    ship.emconMode = mode;
    const active = mode === "active";
    ship.emissionState = {
      ...ship.emissionState,
      jammerEmitting: ship.emissionState?.jammerEmitting ?? false,
      radarEmitting: active,
      communicationEmitting: mode !== "passive-only",
      emissionStrength: active ? 0.75 : mode === "emcon" ? 0.18 : 0.05,
    };
    this.options.log?.(`${ship.definition.name} EMCON / ${mode.toUpperCase()} / T=${now.toFixed(1)}s`);
    return true;
  }
  setShipLostComms(shipId: string, connected: boolean, doctrineBehavior: string | undefined, now: number) {
    const ship = this.force.ships.get(shipId);
    if (!ship) return false;
    this.force.shipComms.set(shipId, { connected, doctrineBehavior, changedAt: now });
    if (!connected) {
      ship.networkTracks.clear();
      ship.cecTracks.clear();
    }
    this.syncCecParticipant(ship);
    return true;
  }
  reassessCommand(now: number) {
    this.force.formationState.lastCommandReassessmentAt = -Infinity;
    return reassessFleetCommand(this.force, now);
  }

  updateAirDefense(now: number, dt: number) {
    updateForceEngagements(this.force, now);
    this.airDefense.update(this.force, now);
    for (const launcher of this.launchers) launcher.executeAssignments(now);
    if (this.ciwsEnabled && this.options.resolveDefenseTarget && this.options.resolveCiwsHit) {
      for (const ship of this.companions) this.ciws.update(ship, now, dt, {
        worldUnitsPerKm: this.force.worldUnitsPerKm,
        resolveTarget: (targetId) => this.options.resolveDefenseTarget?.(targetId),
        resolveHit: this.options.resolveCiwsHit,
        targetProfile: this.options.ciwsTargetProfile,
        createTracer: this.options.createCiwsTracer,
        log: this.options.log,
      });
    }
  }

  networkDiagnostics() { return this.link11.diagnostics(); }
  isLink11Enabled() { return this.link11.isEnabled(); }
  networkActivities(now: number) { return this.link11.activities(now); }
  observation(now: number): FleetObservation {
    const observation = observeFleet(this.force, now, this.isLink11Enabled(), this.networkActivities(now));
    observation.physicalLaunches = this.launchObservability.all().map((event) => ({ ...event }));
    return observation;
  }

  recentPhysicalLaunches(maxAge = 120) {
    return this.launchObservability.recent(maxAge, this.currentTime);
  }
  launcherDiagnostics() { return this.launchers.map((launcher) => launcher.diagnostics()); }

  setElectronicWarfareEnabled(enabled: boolean) {
    for (const ship of this.companions)
      ship.electronicWarfare.ecmEnabled = enabled && Boolean(ship.definition.electronicWarfare);
  }

  setCountermeasuresEnabled(enabled: boolean) {
    for (const ship of this.companions)
      ship.electronicWarfare.decoyEnabled = enabled && Boolean(ship.definition.electronicWarfare);
  }

  countermeasures(targetId: string): ShipCountermeasureSnapshot | null {
    const ship = this.force.ships.get(targetId);
    return ship && !this.externalShips.has(targetId)
      ? this.electronicWarfare.snapshot(ship)
      : null;
  }

  requestCountermeasure(targetId: string, threatPosition: THREE.Vector3, now: number) {
    const ship = this.force.ships.get(targetId);
    if (!ship || this.externalShips.has(targetId)) return false;
    const decoy = this.electronicWarfare.deploy(ship, threatPosition, now);
    if (!decoy) return false;
    this.options.log?.(`${ship.definition.name} SRBOC PHYSICAL RELEASE / ${decoy.id} / ROUNDS ${ship.electronicWarfare.decoyRounds}`);
    return true;
  }

  electronicWarfareDiagnostics() {
    return this.companions.map((ship) => ({
      shipId: ship.id,
      ecmEnabled: ship.electronicWarfare.ecmEnabled,
      decoyEnabled: ship.electronicWarfare.decoyEnabled,
      ecmHealth: (ship.subsystemHealth.get("ecm") ?? 0) / 100,
      rounds: ship.electronicWarfare.decoyRounds,
      activeDecoys: ship.electronicWarfare.decoys.filter((decoy) => decoy.alive).length,
    }));
  }
  ciwsDiagnostics() { return this.ciws.diagnostics(); }
  ciwsCapabilityDiagnostics() {
    return this.companions.map((ship) => ({
      shipId: ship.id,
      physicalMounts: ship.definition.ciws?.mounts
        .filter((mount) => Boolean(ship.model.getObjectByName(mount.objectName))).length ?? 0,
      declaredMounts: ship.definition.ciws?.mounts.length ?? 0,
    }));
  }
  setCiwsEnabled(enabled: boolean) { this.ciwsEnabled = enabled; }
  isCiwsEnabled() { return this.ciwsEnabled; }
  damageDiagnostics() { return this.damageControl.diagnostics(); }
  surfaceWarfareDiagnostics() {
    return [...this.force.surfaceAssignments.values()].map((assignment) => ({ ...assignment }));
  }

  companionTargets(): readonly TargetableEntity[] {
    return this.companions;
  }

  reset() {
    this.currentTime = 0;
    this.ciwsEnabled = true;
    this.force.commandRoles.clear();
    this.force.shipComms.clear();
    const flagship = this.force.ships.get(this.flagshipId)!;
    for (const entry of this.options.scenario.ships) {
      const ship = this.force.ships.get(entry.instanceId);
      if (!ship) continue;
      this.force.shipComms.set(ship.id, { connected: true, changedAt: 0 });
      for (const role of entry.commandRoles) this.force.commandRoles.set(role, ship.id);
      ship.localTracks.clear();
      ship.networkTracks.clear();
      ship.cecTracks.clear();
      ship.engagements.clear();
      if (ship.id === this.flagshipId) continue;
      const [stationX, stationY, stationZ] = this.force.stations.get(ship.id)!;
      const sin = Math.sin(flagship.heading), cos = Math.cos(flagship.heading);
      ship.position.set(
        flagship.position.x + stationX * cos + stationZ * sin,
        flagship.position.y + stationY,
        flagship.position.z - stationX * sin + stationZ * cos,
      );
      ship.heading = flagship.heading;
      ship.model.rotation.y = flagship.heading;
      ship.speedKnots = entry.initialSpeedKnots ?? ship.definition.platform.patrolSpeedKnots;
      ship.commandedSpeedKnots = ship.speedKnots;
      ship.hullIntegrity = 100;
      ship.damageControl.fireIntensity = 0;
      ship.damageControl.flooding = 0;
      ship.damageControl.damageControlCapacity = 100;
      ship.damageControl.lastImpactAt = Number.NEGATIVE_INFINITY;
      ship.damageControl.casualtyCount = 0;
      ship.alive = true;
      ship.magazines.rounds.set("RIM-67", entry.loadout?.["RIM-67"] ?? ship.definition.ammo.rim67);
      ship.magazines.rounds.set("SM-2MR", entry.loadout?.["SM-2MR"] ?? ship.definition.ammo.sm2mr);
      ship.magazines.rounds.set("SM-2ER", entry.loadout?.["SM-2ER"] ?? ship.definition.ammo.sm2er);
      ship.magazines.rounds.set("RIM-165", entry.loadout?.["RIM-165"] ?? ship.definition.ammo.rim165 ?? 0);
      ship.magazines.ciws = entry.loadout?.ciws ?? ship.definition.ammo.ciws;
      ship.magazines.surfaceStrike = entry.loadout?.surfaceStrike ?? ship.definition.surfaceStrike?.magazine ?? 0;
      for (const id of ship.subsystemHealth.keys()) ship.subsystemHealth.set(id, 100);
      this.electronicWarfare.reset(ship);
    }
    this.force.formationState.anchorShipId = this.flagshipId;
    this.force.formationState.stations.clear();
    this.force.formationState.lastCommandReassessmentAt = Number.NEGATIVE_INFINITY;
    this.sensors.reset();
    this.cec.reset();
    if (this.scenarioCecEnabled()) for (const ship of this.force.ships.values()) this.cec.register({
      id: ship.id, side: ship.side === "blue" ? "blue" : "red", position: ship.position,
      cecCapable: ship.id === this.flagshipId || ship.definition.id === "ticonderoga" || /cg-57/i.test(ship.definition.hullNumber ?? ""), alive: ship.alive,
      receiveEnabled: true, transmitEnabled: true, timeSyncQuality: 1,
    });
    this.link11.reset(this.force);
    this.fusionAarStates.clear();
    this.airDefense.reset(this.force);
    this.surfaceWarfare.reset(this.force);
    this.ciws.reset();
    this.damageControl.reset();
    this.damageVisuals.reset(this.companions);
    this.launchObservability.reset();
    for (const launcher of this.launchers) launcher.reset();
    for (const route of this.scenarioRoutes.values()) route.index = 0;
    this.electronicWarfareVisuals.reset();
  }

  dispose() {
    this.electronicWarfareVisuals.dispose();
    this.damageVisuals.dispose();
    for (const ship of this.companions) {
      this.options.scene.remove(ship.model);
      ship.model.traverse((object) => {
        if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) {
          object.geometry.dispose();
          const materials = Array.isArray(object.material) ? object.material : [object.material];
          for (const material of materials) {
            if (!material) continue;
            for (const key of ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap"] as const) {
              const texture = (material as Record<string, unknown>)[key];
              if (texture instanceof THREE.Texture) texture.dispose();
            }
            material.dispose();
          }
        }
      });
    }
    this.fusionAarStates.clear();
    this.launchers.length = 0;
    this.scenarioRoutes.clear();
  }
}
