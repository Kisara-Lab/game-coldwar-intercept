import { DATALINK_ERAS } from "../datalink/era.js";
import { isValidWorldUnitsPerKm } from "./world-scale.js";
import { LOST_COMMS_DOCTRINES } from "../lost-comms/doctrine-catalog.js";
import { SOVIET_COMMAND_ERAS, sovietPlatformAvailable, sovietWeaponAvailable } from "../soviet-c2/era.js";
import { SPACE_WEATHER_PRESETS } from "../space-weather/catalog.js";
import type { ScenarioDocument, ScenarioValidationIssue, ScenarioValidationResult, ScenarioVec3 } from "./types.js";
import {
  SCENARIO_AIR_PLATFORM_IDS,
  SCENARIO_AIR_WEAPON_IDS,
  SCENARIO_COAST_BACKDROP_IDS,
  SCENARIO_ENVIRONMENT_PRESET_IDS,
  SCENARIO_IN_FLIGHT_ONLY_THREAT_IDS,
  SCENARIO_SHIP_LOADOUT_IDS,
  SCENARIO_SHIP_PLATFORM_IDS,
  SCENARIO_THREAT_IDS,
  SCENARIO_TIME_FLOW_RATES,
  SCENARIO_TIME_OF_DAY_IDS,
  SCENARIO_WEAPON_IDS,
} from "./reference-catalogs.js";

const SIDES = new Set(["blue", "red", "neutral"]);
const FORCE_KINDS = new Set(["ship", "air-formation"]);
const FORMATION_ROLES = new Set(["command", "picket", "screen", "escort", "hvu"]);
const COMMAND_ROLES = new Set(["otc", "aawc", "asuwc"]);
const MISSIONS = new Set(["cap", "intercept", "escort", "anti-ship", "sead", "aew", "egress", "return"]);
const ROUTE_KINDS = new Set(["transit", "orbit", "attack", "rendezvous"]);
const ZONE_KINDS = new Set(["rendezvous", "launch-corridor", "weather-front", "magnetic-disturbance", "comms-window", "exclusion", "threat-estimate", "deployment-zone"]);
const TIMELINE_TYPES = new Set(["space-weather-phase", "comms-window", "objective", "guidance"]);
const WEATHER_PHASES = new Set(["quiet", "warning", "solar-flare", "degrading", "total-blackout", "intermittent", "recovery"]);
const OBJECTIVE_KINDS = new Set(["protect", "intercept", "survive", "observe", "strike"]);
const GUIDANCE_LEVELS = new Set(["full", "critical"]);
const GUIDANCE_CATEGORIES = new Set(["mission", "sensor", "network", "weather", "combat"]);
const TRIGGER_TYPES = new Set(["time", "space-weather-phase", "network-state", "platform-lost-comms", "confirmed-track", "weapon-launch", "objective-state", "inactivity"]);
const FOCUS_KINDS = new Set(["entity", "formation", "zone", "overview", "network"]);

const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const finite = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const finiteVec3 = (value: unknown): value is ScenarioVec3 => Array.isArray(value) && value.length === 3 && value.every(finite);
const stringArray = (value: unknown): value is string[] => Array.isArray(value) && value.every(text);

export interface ScenarioValidationCatalogs {
  shipDefinitions?: ReadonlyMap<string, unknown> | ReadonlySet<string> | readonly string[];
  airDefinitions?: ReadonlySet<string> | readonly string[];
  environmentPresets?: ReadonlySet<string> | readonly string[];
  timeOfDayPresets?: ReadonlySet<string> | readonly string[];
  coastBackdrops?: ReadonlySet<string> | readonly string[];
  shipLoadoutIds?: ReadonlySet<string> | readonly string[];
  weaponIds?: ReadonlySet<string> | readonly string[];
  threatDefinitions?: ReadonlyMap<string, unknown> | ReadonlySet<string> | readonly string[];
}

function definitionIds(input: ReadonlyMap<string, unknown> | ReadonlySet<string> | readonly string[] | undefined): ReadonlySet<string> | undefined {
  if (!input) return undefined;
  if (Array.isArray(input)) return new Set(input);
  return new Set((input as ReadonlyMap<string, unknown> | ReadonlySet<string>).keys());
}

export function validateScenarioDocument(input: unknown, catalogs: ScenarioValidationCatalogs = {}): ScenarioValidationResult {
  const issues: ScenarioValidationIssue[] = [];
  const fail = (path: string, message: string) => issues.push({ path, message });
  if (!record(input)) return { valid: false, issues: [{ path: "$", message: "Scenario must be an object" }] };
  const document = input;
  const knownShips = definitionIds(catalogs.shipDefinitions) ?? new Set(SCENARIO_SHIP_PLATFORM_IDS);
  const knownAir = definitionIds(catalogs.airDefinitions) ?? new Set(SCENARIO_AIR_PLATFORM_IDS);
  const knownEnvironments = definitionIds(catalogs.environmentPresets) ?? new Set(SCENARIO_ENVIRONMENT_PRESET_IDS);
  const knownTimesOfDay = definitionIds(catalogs.timeOfDayPresets) ?? new Set(SCENARIO_TIME_OF_DAY_IDS);
  const knownCoastBackdrops = definitionIds(catalogs.coastBackdrops) ?? new Set(SCENARIO_COAST_BACKDROP_IDS);
  const knownShipLoadouts = definitionIds(catalogs.shipLoadoutIds) ?? new Set(SCENARIO_SHIP_LOADOUT_IDS);
  const knownWeapons = definitionIds(catalogs.weaponIds) ?? new Set(SCENARIO_WEAPON_IDS);
  const knownAirWeapons = new Set(SCENARIO_AIR_WEAPON_IDS);
  const knownThreats = definitionIds(catalogs.threatDefinitions) ?? new Set(SCENARIO_THREAT_IDS);

  if (document.schemaVersion !== 1) fail("schemaVersion", "Only scenario schema version 1 is supported");
  if (!text(document.id)) fail("id", "Scenario id is required");

  if (!record(document.metadata)) fail("metadata", "Metadata object is required");
  else {
    if (!text(document.metadata.title)) fail("metadata.title", "Title is required");
    if (!text(document.metadata.description)) fail("metadata.description", "Description is required");
    if (!Number.isInteger(document.metadata.year) || Number(document.metadata.year) < 1900 || Number(document.metadata.year) > 2200) fail("metadata.year", "Year must be an integer in 1900..2200");
    if (!text(document.metadata.region)) fail("metadata.region", "Region is required");
    if (!stringArray(document.metadata.tags)) fail("metadata.tags", "Tags must be non-empty strings");
    if (typeof document.metadata.builtIn !== "boolean") fail("metadata.builtIn", "builtIn must be boolean");
  }

  if (!record(document.simulation)) fail("simulation", "Simulation config is required");
  else {
    if (!finite(document.simulation.seed)) fail("simulation.seed", "Finite deterministic seed is required");
    if (!finite(document.simulation.durationSeconds) || document.simulation.durationSeconds <= 0) fail("simulation.durationSeconds", "Positive duration is required");
    if (!isValidWorldUnitsPerKm(document.simulation.worldUnitsPerKm)) fail("simulation.worldUnitsPerKm", "World scale must be finite and between 0.001 and 1000000 units per km");
    if (!text(document.simulation.datalinkEra) || !(document.simulation.datalinkEra in DATALINK_ERAS)) fail("simulation.datalinkEra", "Unknown datalink era");
    if (!text(document.simulation.sovietCommandEra) || !(document.simulation.sovietCommandEra in SOVIET_COMMAND_ERAS)) fail("simulation.sovietCommandEra", "Unknown Soviet command era");
    if (typeof document.simulation.advancedAirAi !== "boolean") fail("simulation.advancedAirAi", "advancedAirAi must be boolean");
    if (typeof document.simulation.autoFire !== "boolean") fail("simulation.autoFire", "autoFire must be boolean");
    if (document.simulation.failureRate !== undefined && (!finite(document.simulation.failureRate) || Number(document.simulation.failureRate) < 0 || Number(document.simulation.failureRate) > 1)) fail("simulation.failureRate", "failureRate must be finite and in 0..1");
  }

  if (!record(document.environment)) fail("environment", "Environment config is required");
  else {
    if (!text(document.environment.presetId)) fail("environment.presetId", "Environment preset id is required");
    else if (!knownEnvironments.has(document.environment.presetId)) fail("environment.presetId", `Unknown environment preset ${document.environment.presetId}`);
    if (document.environment.spaceWeatherPresetId !== undefined && (!text(document.environment.spaceWeatherPresetId) || !(document.environment.spaceWeatherPresetId in SPACE_WEATHER_PRESETS))) fail("environment.spaceWeatherPresetId", "Unknown space-weather preset");
    if (document.environment.auroraControlled !== undefined && typeof document.environment.auroraControlled !== "boolean") fail("environment.auroraControlled", "auroraControlled must be boolean");
    if (document.environment.timeOfDay !== undefined && (!text(document.environment.timeOfDay) || !knownTimesOfDay.has(document.environment.timeOfDay))) fail("environment.timeOfDay", `Unknown time-of-day preset ${String(document.environment.timeOfDay)}`);
    if (document.environment.startHour !== undefined && (!finite(document.environment.startHour) || Number(document.environment.startHour) < 0 || Number(document.environment.startHour) > 24)) fail("environment.startHour", "startHour must be finite and in 0..24");
    if (document.environment.timeFlowRate !== undefined && !(SCENARIO_TIME_FLOW_RATES as readonly number[]).includes(Number(document.environment.timeFlowRate))) fail("environment.timeFlowRate", `timeFlowRate must be one of ${SCENARIO_TIME_FLOW_RATES.join(", ")}`);
    if (document.environment.coastBackdropId !== undefined && (!text(document.environment.coastBackdropId) || !knownCoastBackdrops.has(document.environment.coastBackdropId))) fail("environment.coastBackdropId", `Unknown coast backdrop ${String(document.environment.coastBackdropId)}`);
  }

  const routes = Array.isArray(document.routes) ? document.routes : [];
  if (!Array.isArray(document.routes)) fail("routes", "Routes must be an array");
  const routeIds = new Set<string>();
  routes.forEach((route, index) => {
    const path = `routes[${index}]`;
    if (!record(route)) return fail(path, "Route must be an object");
    if (!text(route.id)) fail(`${path}.id`, "Route id is required");
    else if (routeIds.has(route.id)) fail(`${path}.id`, `Duplicate route id ${route.id}`); else routeIds.add(route.id);
    if (!ROUTE_KINDS.has(String(route.kind))) fail(`${path}.kind`, "Unknown route kind");
    if (route.loop !== undefined && typeof route.loop !== "boolean") fail(`${path}.loop`, "loop must be boolean");
    if (!Array.isArray(route.points) || route.points.length === 0) fail(`${path}.points`, "Route needs at least one point");
    else route.points.forEach((point, pointIndex) => {
      const pp = `${path}.points[${pointIndex}]`;
      if (!record(point)) return fail(pp, "Route point must be an object");
      if (!finiteVec3(point.position)) fail(`${pp}.position`, "Position must be a finite three-number tuple");
      if (point.speed !== undefined && (!finite(point.speed) || point.speed < 0)) fail(`${pp}.speed`, "Speed must be finite and non-negative");
      if (point.altitude !== undefined && (!finite(point.altitude) || point.altitude < 0)) fail(`${pp}.altitude`, "Altitude must be finite and non-negative");
    });
  });

  const forces = Array.isArray(document.forces) ? document.forces : [];
  const referencedZoneKinds = new Map<string, string>();
  for (const zone of Array.isArray(document.zones) ? document.zones : []) {
    if (record(zone) && text(zone.id) && text(zone.kind)) referencedZoneKinds.set(zone.id, zone.kind);
  }
  const referencedZoneIds = new Set(referencedZoneKinds.keys());
  if (!Array.isArray(document.forces) || forces.length === 0) fail("forces", "At least one force entity is required");
  const entityIds = new Set<string>();
  const entitySides = new Map<string, string>();
  const shipEntityIds = new Set<string>();
  const forceIds = new Set<string>();
  const shipGroups = new Map<string, { side: string; forceId: string; roles: Set<string>; firstIndex: number }>();
  forces.forEach((force, index) => {
    const path = `forces[${index}]`;
    if (!record(force)) return fail(path, "Force must be an object");
    if (!FORCE_KINDS.has(String(force.kind))) fail(`${path}.kind`, "Unknown force kind");
    if (!text(force.id)) fail(`${path}.id`, "Entity id is required");
    else if (entityIds.has(force.id)) fail(`${path}.id`, `Duplicate entity id ${force.id}`);
    else {
      entityIds.add(force.id);
      entitySides.set(force.id, String(force.side));
      if (force.kind === "ship") shipEntityIds.add(force.id);
    }
    if (!text(force.platformId)) fail(`${path}.platformId`, "Platform catalog id is required");
    else if (force.kind === "ship" && knownShips && !knownShips.has(force.platformId)) fail(`${path}.platformId`, `Unknown ship platform ${force.platformId}`);
    else if (force.kind === "air-formation" && !knownAir.has(force.platformId)) fail(`${path}.platformId`, `Unknown air platform ${force.platformId}`);
    if (!SIDES.has(String(force.side))) fail(`${path}.side`, "Unknown side");
    if (!finiteVec3(force.position)) fail(`${path}.position`, "Position must be a finite three-number tuple");
    if (!finite(force.headingDeg) || force.headingDeg < 0 || force.headingDeg >= 360) fail(`${path}.headingDeg`, "Heading must be in [0, 360) true-north degrees");
    if (force.routeId !== undefined && (!text(force.routeId) || !routeIds.has(force.routeId))) fail(`${path}.routeId`, `Unknown route ${String(force.routeId)}`);
    if (force.lostCommsDoctrineId !== undefined && (!text(force.lostCommsDoctrineId) || !(force.lostCommsDoctrineId in LOST_COMMS_DOCTRINES))) fail(`${path}.lostCommsDoctrineId`, `Unknown lost-comms doctrine ${String(force.lostCommsDoctrineId)}`);
    if (force.radarState !== undefined && force.radarState !== "active" && force.radarState !== "silent") fail(`${path}.radarState`, "radarState must be active or silent");
    if (force.aiControl !== undefined && force.aiControl !== "acommander" && force.aiControl !== "scripted") fail(`${path}.aiControl`, "aiControl must be acommander or scripted");
    if (force.kind === "ship") {
      if (!text(force.forceId)) fail(`${path}.forceId`, "Ship forceId is required");
      else forceIds.add(force.forceId);
      if (!finite(force.speedKnots) || force.speedKnots < 0 || force.speedKnots > 80) fail(`${path}.speedKnots`, "Ship speed must be in 0..80 knots");
      if (!FORMATION_ROLES.has(String(force.formationRole))) fail(`${path}.formationRole`, "Unknown formation role");
      if (!Array.isArray(force.commandRoles) || !force.commandRoles.every((role) => COMMAND_ROLES.has(String(role)))) fail(`${path}.commandRoles`, "Invalid command roles");
      else if (text(force.forceId) && (force.side === "blue" || force.side === "red")) {
        const groupKey = `${force.side}:${force.forceId}`;
        let group = shipGroups.get(groupKey);
        if (!group) {
          group = { side: force.side, forceId: force.forceId, roles: new Set<string>(), firstIndex: index };
          shipGroups.set(groupKey, group);
        }
        for (const role of force.commandRoles) {
          const roleName = String(role);
          if (group.roles.has(roleName)) fail(`${path}.commandRoles`, `Duplicate command role ${roleName} in force ${force.forceId}`);
          else group.roles.add(roleName);
        }
      }
      if (force.ecmEnabled !== undefined && typeof force.ecmEnabled !== "boolean") fail(`${path}.ecmEnabled`, "ecmEnabled must be boolean");
      if (force.loadout !== undefined && (!record(force.loadout) || Object.values(force.loadout).some((count) => !Number.isInteger(count) || Number(count) < 0))) fail(`${path}.loadout`, "Loadout counts must be non-negative integers");
      else if (record(force.loadout)) for (const weaponId of Object.keys(force.loadout))
        if (!knownShipLoadouts.has(weaponId)) fail(`${path}.loadout.${weaponId}`, `Unknown ship loadout weapon ${weaponId}`);
    } else if (force.kind === "air-formation") {
      if (!Number.isInteger(force.count) || Number(force.count) < 1 || Number(force.count) > 12) fail(`${path}.count`, "Air formation count must be 1..12");
      if (!finite(force.altitude) || force.altitude < 0) fail(`${path}.altitude`, "Altitude must be finite and non-negative");
      if (force.speed !== undefined && (!finite(force.speed) || force.speed < 0)) fail(`${path}.speed`, "Speed must be finite and non-negative");
      if (!MISSIONS.has(String(force.mission))) fail(`${path}.mission`, "Unknown air mission");
      if (force.ecmEnabled !== undefined && typeof force.ecmEnabled !== "boolean") fail(`${path}.ecmEnabled`, "ecmEnabled must be boolean");
      if (force.loadout !== undefined && (!record(force.loadout) || Object.values(force.loadout).some((count) => !Number.isInteger(count) || Number(count) < 0))) fail(`${path}.loadout`, "Loadout counts must be non-negative integers");
      else if (record(force.loadout)) for (const weaponId of Object.keys(force.loadout))
        if (!knownAirWeapons.has(weaponId as typeof SCENARIO_AIR_WEAPON_IDS[number])) fail(`${path}.loadout.${weaponId}`, `Unknown air loadout weapon ${weaponId}`);
      if (force.launchZoneId !== undefined) {
        if (!text(force.launchZoneId) || !referencedZoneIds.has(force.launchZoneId)) fail(`${path}.launchZoneId`, `Unknown launch zone ${String(force.launchZoneId)}`);
        else if (referencedZoneKinds.get(force.launchZoneId) !== "launch-corridor") fail(`${path}.launchZoneId`, `Launch zone ${force.launchZoneId} must have kind launch-corridor`);
      }
      if (force.weaponsHoldUntil !== undefined && (!finite(force.weaponsHoldUntil) || Number(force.weaponsHoldUntil) < 0)) fail(`${path}.weaponsHoldUntil`, "weaponsHoldUntil must be non-negative");
      if (force.exitZoneId !== undefined) {
        if (!text(force.exitZoneId) || !referencedZoneIds.has(force.exitZoneId)) fail(`${path}.exitZoneId`, `Unknown exit zone ${String(force.exitZoneId)}`);
        else if (referencedZoneKinds.get(force.exitZoneId) !== "rendezvous") fail(`${path}.exitZoneId`, `Exit zone ${force.exitZoneId} must have kind rendezvous`);
      }
      if (force.deployment !== undefined) {
        if (!record(force.deployment)) fail(`${path}.deployment`, "Deployment must be an object");
        else {
          if (!text(force.deployment.zoneId) || !referencedZoneIds.has(force.deployment.zoneId)) fail(`${path}.deployment.zoneId`, `Unknown deployment zone ${String(force.deployment.zoneId)}`);
          else if (referencedZoneKinds.get(force.deployment.zoneId) !== "deployment-zone") fail(`${path}.deployment.zoneId`, `Deployment zone ${force.deployment.zoneId} must have kind deployment-zone`);
          if (force.deployment.groupId !== undefined && !text(force.deployment.groupId)) fail(`${path}.deployment.groupId`, "groupId must be a non-empty string");
          if (force.deployment.offset !== undefined && !finiteVec3(force.deployment.offset)) fail(`${path}.deployment.offset`, "offset must be a finite three-number tuple");
          for (const key of ["minRadiusFactor", "maxRadiusFactor"])
            if (force.deployment[key] !== undefined && (!finite(force.deployment[key]) || Number(force.deployment[key]) < 0 || Number(force.deployment[key]) > 1)) fail(`${path}.deployment.${key}`, `${key} must be in 0..1`);
          if (finite(force.deployment.minRadiusFactor) && finite(force.deployment.maxRadiusFactor) && Number(force.deployment.minRadiusFactor) > Number(force.deployment.maxRadiusFactor)) fail(`${path}.deployment`, "minRadiusFactor must not exceed maxRadiusFactor");
          if (force.deployment.routeMode !== undefined && force.deployment.routeMode !== "translate" && force.deployment.routeMode !== "converge") fail(`${path}.deployment.routeMode`, "routeMode must be translate or converge");
        }
      }
    }
  });
  for (const group of shipGroups.values()) {
    if (!group.roles.has("otc")) fail(`forces[${group.firstIndex}].commandRoles`, `Naval force ${group.forceId} (${group.side}) requires an otc command role`);
  }

  const strikeWaves = document.strikeWaves === undefined ? [] :
    (Array.isArray(document.strikeWaves) ? document.strikeWaves : []);
  if (document.strikeWaves !== undefined && !Array.isArray(document.strikeWaves))
    fail("strikeWaves", "Strike waves must be an array");
  const strikeWaveIds = new Set<string>();
  const strikeWaveMap = new Map<string, Record<string, unknown>>();
  strikeWaves.forEach((wave, index) => {
    const path = `strikeWaves[${index}]`;
    if (!record(wave)) return fail(path, "Strike wave must be an object");
    if (!text(wave.id)) fail(`${path}.id`, "Strike wave id is required");
    else if (strikeWaveIds.has(wave.id)) fail(`${path}.id`, `Duplicate strike wave ${wave.id}`);
    else {
      strikeWaveIds.add(wave.id);
      strikeWaveMap.set(wave.id, wave);
    }
    if (wave.side !== "blue" && wave.side !== "red") fail(`${path}.side`, "Strike wave side must be blue or red");
    // R19 / E12: Shooters must be air formations on the same side with matching strikeWaveId.
    if (!stringArray(wave.shooterFormationIds) || wave.shooterFormationIds.length === 0) {
      fail(`${path}.shooterFormationIds`, "Strike wave requires at least one air formation shooter");
    } else {
      for (const id of wave.shooterFormationIds) {
        if (!entityIds.has(id)) {
          fail(`${path}.shooterFormationIds`, `Unknown shooter formation ${id}`);
        } else if (shipEntityIds.has(id)) {
          fail(`${path}.shooterFormationIds`, `Shooter ${id} must be an air formation, not a ship`);
        } else if (entitySides.get(id) !== wave.side) {
          fail(`${path}.shooterFormationIds`, `Shooter ${id} side (${entitySides.get(id)}) does not match strike wave side (${wave.side})`);
        } else {
          const f = forces.find((cand) => record(cand) && cand.id === id);
          if (record(f) && f.strikeWaveId !== wave.id) {
            fail(`${path}.shooterFormationIds`, `Shooter ${id} must set strikeWaveId="${wave.id}" to match strike wave binding`);
          }
        }
      }
    }
    if (!stringArray(wave.targetCandidates) || wave.targetCandidates.some((id) => !entityIds.has(id))) fail(`${path}.targetCandidates`, "Targets must reference scenario entities");
    if (!Array.isArray(wave.plannedLaunchWindow) || wave.plannedLaunchWindow.length !== 2 || !wave.plannedLaunchWindow.every(finite) || Number(wave.plannedLaunchWindow[0]) > Number(wave.plannedLaunchWindow[1])) fail(`${path}.plannedLaunchWindow`, "Launch window must be an ordered time pair");
    for (const key of ["minimumShooters", "maximumShooters", "maximumWeaponsPerTarget"])
      if (!Number.isInteger(wave[key]) || Number(wave[key]) < 1) fail(`${path}.${key}`, `${key} must be a positive integer`);
    if (finite(wave.minimumShooters) && finite(wave.maximumShooters) && Number(wave.minimumShooters) > Number(wave.maximumShooters)) fail(path, "minimumShooters must not exceed maximumShooters");
  });
  forces.forEach((force, index) => {
    if (record(force) && force.strikeWaveId !== undefined) {
      if (!text(force.strikeWaveId) || !strikeWaveIds.has(force.strikeWaveId)) {
        fail(`forces[${index}].strikeWaveId`, `Unknown strike wave ${String(force.strikeWaveId)}`);
      } else {
        const wave = strikeWaveMap.get(force.strikeWaveId);
        if (wave && text(force.id) && Array.isArray(wave.shooterFormationIds) && !wave.shooterFormationIds.includes(force.id)) {
          fail(`forces[${index}].strikeWaveId`, `Formation ${force.id} references strike wave ${force.strikeWaveId} but is missing from shooterFormationIds`);
        }
      }
    }
    if (record(force) && force.kind === "air-formation" && force.side === "red" && force.platformId === "MIG-29A-SEAD") {
      const era = String(record(document.simulation) ? document.simulation.sovietCommandEra ?? "" : "");
      if (!sovietPlatformAvailable(era as import("../soviet-c2/era.js").SovietCommandEra, "MIG-29A-SEAD"))
        fail(`forces[${index}].platformId`, `MIG-29A-SEAD requires late-soviet era`);
      if (record(force.loadout)) for (const weaponId of Object.keys(force.loadout))
        if (weaponId === "Kh-31P-C" && !sovietWeaponAvailable(era as import("../soviet-c2/era.js").SovietCommandEra, "Kh-31P-C"))
          fail(`forces[${index}].loadout.${weaponId}`, `Kh-31P-C requires late-soviet era`);
      if (force.mission !== "sead") fail(`forces[${index}].mission`, `MIG-29A-SEAD requires sead mission`);
    }
  });

  const commandMessages = document.commandMessages === undefined ? [] :
    (Array.isArray(document.commandMessages) ? document.commandMessages : []);
  if (document.commandMessages !== undefined && !Array.isArray(document.commandMessages)) fail("commandMessages", "Command messages must be an array");
  const commandIds = new Set<string>();
  const commandPayloadTypes = new Set(["track-report", "mission-update", "sector-assignment", "status-report"]);
  const commandActions = new Set(["reassess-defense", "reintercept", "continue-or-abort-strike"]);
  commandMessages.forEach((message, index) => {
    const path = `commandMessages[${index}]`;
    if (!record(message)) return fail(path, "Command message must be an object");
    if (!text(message.id)) fail(`${path}.id`, "Message id is required");
    else if (commandIds.has(message.id)) fail(`${path}.id`, `Duplicate message ${message.id}`); else commandIds.add(message.id);
    if (!text(message.senderId) || !entityIds.has(message.senderId)) fail(`${path}.senderId`, "Unknown sender");
    // R06: Require at least one valid recipient for command messages.
    if (!stringArray(message.recipientIds) || message.recipientIds.length === 0 || message.recipientIds.some((id) => !entityIds.has(id))) fail(`${path}.recipientIds`, "Command message requires one or more valid recipient ids");
    if (message.sourceFormationId !== undefined && (!text(message.sourceFormationId) || !entityIds.has(message.sourceFormationId))) fail(`${path}.sourceFormationId`, `Unknown source formation ${String(message.sourceFormationId)}`);
    if (!commandPayloadTypes.has(String(message.payloadType))) fail(`${path}.payloadType`, "Unknown command payload type");
    if (!commandActions.has(String(message.action))) fail(`${path}.action`, "Unknown command action");
    if (!finite(message.createdAt) || !finite(message.deliverAt) || !finite(message.expiresAt) || Number(message.createdAt) > Number(message.deliverAt) || Number(message.deliverAt) > Number(message.expiresAt)) fail(path, "Message times must satisfy createdAt <= deliverAt <= expiresAt");
  });

  const threatWaves = document.threatWaves === undefined ? [] : (Array.isArray(document.threatWaves) ? document.threatWaves : []);
  if (document.threatWaves !== undefined && !Array.isArray(document.threatWaves)) fail("threatWaves", "Threat waves must be an array");
  const waveIds = new Set<string>();
  threatWaves.forEach((wave, index) => {
    const path = `threatWaves[${index}]`;
    if (!record(wave)) return fail(path, "Threat wave must be an object");
    if (!text(wave.id)) fail(`${path}.id`, "Wave id is required"); else if (waveIds.has(wave.id)) fail(`${path}.id`, `Duplicate wave id ${wave.id}`); else waveIds.add(wave.id);
    if (!text(wave.threatId)) fail(`${path}.threatId`, "Threat catalog id is required");
    else if (!knownThreats.has(wave.threatId)) fail(`${path}.threatId`, `Unknown threat ${wave.threatId}`);
    if (wave.side !== "blue" && wave.side !== "red") fail(`${path}.side`, "Threat side must be blue or red");
    if (wave.source !== "in-flight" && wave.source !== "surface-platform") fail(`${path}.source`, "Unknown threat source");
    if (wave.source === "surface-platform" && SCENARIO_IN_FLIGHT_ONLY_THREAT_IDS.includes(String(wave.threatId))) fail(`${path}.source`, "This threat currently supports in-flight waves only; no physical launch platform is registered");
    if (wave.source === "surface-platform" && (!text(wave.sourcePlatformId) || !shipEntityIds.has(wave.sourcePlatformId))) fail(`${path}.sourcePlatformId`, "Surface-platform wave requires a valid ship entity");
    // S05: Surface-platform wave side must match its launch ship's side.
    else if (wave.source === "surface-platform" && text(wave.sourcePlatformId) && entitySides.get(wave.sourcePlatformId) !== wave.side) fail(`${path}.sourcePlatformId`, `Surface-platform wave side (${wave.side}) must match ship ${wave.sourcePlatformId} side (${entitySides.get(wave.sourcePlatformId)})`);
    if (!Number.isInteger(wave.count) || Number(wave.count) < 1 || Number(wave.count) > 48) fail(`${path}.count`, "Wave count must be 1..48");
    if (!finite(wave.firstLaunchAt) || wave.firstLaunchAt < 0) fail(`${path}.firstLaunchAt`, "First launch time must be non-negative");
    if (!finite(wave.intervalSeconds) || wave.intervalSeconds < 0) fail(`${path}.intervalSeconds`, "Launch interval must be non-negative");
    if (!finiteVec3(wave.origin)) fail(`${path}.origin`, "Origin must be a finite three-number tuple");
    if (!finite(wave.altitude) || wave.altitude < 0) fail(`${path}.altitude`, "Altitude must be non-negative");
    if (!finite(wave.spread) || wave.spread < 0) fail(`${path}.spread`, "Spread must be non-negative");
    if (wave.deferred !== undefined && typeof wave.deferred !== "boolean") fail(`${path}.deferred`, "deferred must be boolean");
  });
  forces.forEach((force, index) => {
    if (record(force) && force.protectedFormationId !== undefined && (!text(force.protectedFormationId) || !entityIds.has(force.protectedFormationId))) fail(`forces[${index}].protectedFormationId`, `Unknown protected formation ${String(force.protectedFormationId)}`);
  });

  const zones = Array.isArray(document.zones) ? document.zones : [];
  if (!Array.isArray(document.zones)) fail("zones", "Zones must be an array");
  const zoneIds = new Set<string>();
  zones.forEach((zone, index) => {
    const path = `zones[${index}]`;
    if (!record(zone)) return fail(path, "Zone must be an object");
    if (!text(zone.id)) fail(`${path}.id`, "Zone id is required"); else if (zoneIds.has(zone.id)) fail(`${path}.id`, `Duplicate zone id ${zone.id}`); else zoneIds.add(zone.id);
    if (!ZONE_KINDS.has(String(zone.kind))) fail(`${path}.kind`, "Unknown zone kind");
    if (!finiteVec3(zone.center)) fail(`${path}.center`, "Zone center must be a finite three-number tuple");
    if (!finite(zone.radius) || zone.radius <= 0) fail(`${path}.radius`, "Zone radius must be positive");
    if (zone.side !== undefined && !SIDES.has(String(zone.side))) fail(`${path}.side`, "Unknown side");
    if (zone.visibleInBriefing !== undefined && typeof zone.visibleInBriefing !== "boolean") fail(`${path}.visibleInBriefing`, "visibleInBriefing must be boolean");
    if (zone.motion !== undefined) {
      if (!record(zone.motion) || !finiteVec3(zone.motion.velocity)) fail(`${path}.motion.velocity`, "Motion requires a finite velocity tuple");
      else if (zone.motion.oscillation !== undefined) {
        const wave = zone.motion.oscillation;
        if (!record(wave) || !finiteVec3(wave.axis) || !finite(wave.amplitude) || wave.amplitude < 0 || !finite(wave.periodSeconds) || wave.periodSeconds <= 0)
          fail(`${path}.motion.oscillation`, "Oscillation requires axis, non-negative amplitude and positive periodSeconds");
      }
    }
    if (zone.weather !== undefined) {
      const weather = zone.weather;
      if (zone.kind !== "weather-front") fail(`${path}.weather`, "Weather properties are only valid on weather-front zones");
      if (!record(weather)) fail(`${path}.weather`, "Weather must be an object");
      else {
        for (const key of ["intensity", "radarAttenuation", "measurementNoise", "turbulence"])
          if (!finite(weather[key]) || Number(weather[key]) < 0 || Number(weather[key]) > 1) fail(`${path}.weather.${key}`, `${key} must be in 0..1`);
        if (!finite(weather.visibilityKm) || weather.visibilityKm <= 0) fail(`${path}.weather.visibilityKm`, "visibilityKm must be positive");
        if (!finite(weather.cloudBase) || !finite(weather.cloudTop) || weather.cloudBase < 0 || weather.cloudTop <= weather.cloudBase)
          fail(`${path}.weather`, "cloudTop must be above a non-negative cloudBase");
      }
    }
  });

  const objectives = Array.isArray(document.objectives) ? document.objectives : [];
  if (!Array.isArray(document.objectives)) fail("objectives", "Objectives must be an array");
  const objectiveIds = new Set<string>();
  objectives.forEach((objective, index) => {
    const path = `objectives[${index}]`;
    if (!record(objective)) return fail(path, "Objective must be an object");
    if (!text(objective.id)) fail(`${path}.id`, "Objective id is required"); else if (objectiveIds.has(objective.id)) fail(`${path}.id`, `Duplicate objective id ${objective.id}`); else objectiveIds.add(objective.id);
    if (!SIDES.has(String(objective.side))) fail(`${path}.side`, "Unknown side");
    if (!text(objective.title)) fail(`${path}.title`, "Objective title is required");
    if (!text(objective.description)) fail(`${path}.description`, "Objective description is required");
    if (!OBJECTIVE_KINDS.has(String(objective.kind))) fail(`${path}.kind`, "Unknown objective kind");
    if (!Array.isArray(objective.targetIds) || objective.targetIds.length === 0) fail(`${path}.targetIds`, "Objective needs targets");
    else objective.targetIds.forEach((target) => {
      if (!text(target) || !entityIds.has(target)) fail(`${path}.targetIds`, `Unknown target ${String(target)}`);
      else if (entitySides.get(target) === "neutral") fail(`${path}.targetIds`, `Neutral target ${target} is not instantiated in combat objectives`);
    });
    if (objective.criteria !== undefined) {
      if (!record(objective.criteria)) fail(`${path}.criteria`, "Objective criteria must be an object");
      else {
        for (const key of ["requiredLaunchByFormationIds", "forbiddenLaunchByFormationIds"])
          if (objective.criteria[key] !== undefined && (!stringArray(objective.criteria[key]) || objective.criteria[key].some((id) => !entityIds.has(id)))) fail(`${path}.criteria.${key}`, "Formation references must identify scenario entities");
        if (objective.criteria.requiredWeaponIds !== undefined && (!stringArray(objective.criteria.requiredWeaponIds) || objective.criteria.requiredWeaponIds.some((id) => !knownWeapons.has(id)))) fail(`${path}.criteria.requiredWeaponIds`, "Unknown or invalid weapon id");
        if (objective.criteria.requiredSpaceWeatherPhases !== undefined && (!stringArray(objective.criteria.requiredSpaceWeatherPhases) || objective.criteria.requiredSpaceWeatherPhases.length === 0 || objective.criteria.requiredSpaceWeatherPhases.some((phase) => !WEATHER_PHASES.has(phase)))) fail(`${path}.criteria.requiredSpaceWeatherPhases`, "requiredSpaceWeatherPhases must be a non-empty list of valid phases");
      }
    }
    // R11: Observe objectives require explicit non-empty requiredSpaceWeatherPhases.
    if (objective.kind === "observe" && (!record(objective.criteria) || !stringArray(objective.criteria.requiredSpaceWeatherPhases) || objective.criteria.requiredSpaceWeatherPhases.length === 0)) {
      fail(`${path}.criteria.requiredSpaceWeatherPhases`, "Observe objective requires at least one required space-weather phase");
    }
  });

  const timeline = Array.isArray(document.timeline) ? document.timeline : [];
  if (!Array.isArray(document.timeline)) fail("timeline", "Timeline must be an array");
  const timelineIds = new Set<string>();
  timeline.forEach((event, index) => {
    const path = `timeline[${index}]`;
    if (!record(event)) return fail(path, "Timeline event must be an object");
    if (!text(event.id)) fail(`${path}.id`, "Timeline event id is required"); else if (timelineIds.has(event.id)) fail(`${path}.id`, `Duplicate timeline id ${event.id}`); else timelineIds.add(event.id);
    if (!finite(event.at) || event.at < 0 || (record(document.simulation) && finite(document.simulation.durationSeconds) && event.at > document.simulation.durationSeconds)) fail(`${path}.at`, "Timeline time must be within scenario duration");
    if (!TIMELINE_TYPES.has(String(event.type))) fail(`${path}.type`, "Unknown timeline event type");
    if (!text(event.value)) fail(`${path}.value`, "Timeline value is required");
    if (event.duration !== undefined && (!finite(event.duration) || event.duration <= 0)) fail(`${path}.duration`, "Duration must be positive");
    if (event.type === "space-weather-phase") {
      if (!WEATHER_PHASES.has(String(event.value))) fail(`${path}.value`, "Unknown space-weather phase");
      // R07: Ensure the selected space-weather preset actually defines keyframes for this phase.
      else if (record(document.environment) && text(document.environment.spaceWeatherPresetId) && document.environment.spaceWeatherPresetId in SPACE_WEATHER_PRESETS) {
        const preset = SPACE_WEATHER_PRESETS[document.environment.spaceWeatherPresetId as keyof typeof SPACE_WEATHER_PRESETS];
        if (!preset.keyframes.some((kf) => kf.phase === event.value)) {
          fail(`${path}.value`, `Preset ${preset.id} has no values for phase ${event.value}`);
        }
      }
    }
    if (event.type === "comms-window") {
      if (!finite(event.duration) || event.duration <= 0) fail(`${path}.duration`, "Communication window requires positive duration");
      if (!text(event.value) || !finite(Number(event.value)) || Number(event.value) <= 0 || Number(event.value) > 1) fail(`${path}.value`, "Communication window value must be a strength in (0, 1]");
      if (finite(event.at) && finite(event.duration) && record(document.simulation) && finite(document.simulation.durationSeconds) && event.at + event.duration > document.simulation.durationSeconds) fail(`${path}.duration`, "Communication window exceeds scenario duration");
    }
    if (event.type === "objective" && text(event.value) && !objectiveIds.has(event.value)) fail(`${path}.value`, `Unknown objective ${event.value}`);
  });
  const weatherEvents = timeline.filter((event) => record(event) && event.type === "space-weather-phase")
    .sort((left, right) => Number(left.at) - Number(right.at));
  if (record(document.environment) && document.environment.spaceWeatherPresetId && (!weatherEvents.length || weatherEvents[0].at !== 0)) fail("timeline", "Space-weather timeline must begin at t=0");
  for (let index = 1; index < weatherEvents.length; index++)
    if (weatherEvents[index].at === weatherEvents[index - 1].at) fail("timeline", "Space-weather phase transitions need unique times");
  const windows = timeline.filter((event) => record(event) && event.type === "comms-window" && finite(event.at) && finite(event.duration))
    .sort((left, right) => Number(left.at) - Number(right.at));
  for (let index = 1; index < windows.length; index++)
    if (Number(windows[index].at) < Number(windows[index - 1].at) + Number(windows[index - 1].duration)) fail("timeline", "Communication windows must not overlap");

  const triggers = document.triggers === undefined ? [] : (Array.isArray(document.triggers) ? document.triggers : []);
  if (document.triggers !== undefined && !Array.isArray(document.triggers)) fail("triggers", "Triggers must be an array");
  const triggerIds = new Set<string>();
  const TRIGGER_KINDS = new Set(["mission-start", "once", "repetitive"]);
  const FLAG_OPS = new Set(["equals", "gte", "lte", "truthy", "falsy"]);
  const FLAG_ACTION_OPS = new Set(["set", "inc", "clear"]);
  const EXTENDED_COND_TYPES = new Set([...TRIGGER_TYPES, "unit-in-zone", "flag"]);
  const ACTION_TYPES = new Set(["flag", "guidance-cue", "objective-state", "command-message", "space-weather-phase", "comms-window", "unit-state", "activate-threat-wave"]);
  triggers.forEach((trigger, index) => {
    const path = `triggers[${index}]`;
    if (!record(trigger)) return fail(path, "Trigger must be an object");
    if (!text(trigger.id)) fail(`${path}.id`, "Trigger id is required");
    else if (triggerIds.has(trigger.id)) fail(`${path}.id`, `Duplicate trigger id ${trigger.id}`);
    else triggerIds.add(trigger.id);
    if (!TRIGGER_KINDS.has(String(trigger.kind))) fail(`${path}.kind`, "Unknown trigger kind");
    if (trigger.enabled !== undefined && typeof trigger.enabled !== "boolean") fail(`${path}.enabled`, "enabled must be boolean");
    if (trigger.cooldownSeconds !== undefined && (!finite(trigger.cooldownSeconds) || Number(trigger.cooldownSeconds) < 0)) fail(`${path}.cooldownSeconds`, "cooldownSeconds must be non-negative");
    if (!Array.isArray(trigger.conditions)) fail(`${path}.conditions`, "Conditions must be an array");
    else {
      if (trigger.kind !== "mission-start" && trigger.conditions.length === 0) fail(`${path}.conditions`, "Non-mission-start trigger requires at least one condition");
      trigger.conditions.forEach((cond, cIdx) => {
        const cp = `${path}.conditions[${cIdx}]`;
        if (!record(cond) || !EXTENDED_COND_TYPES.has(String(cond.type))) return fail(cp, "Unknown trigger condition type");
        if (cond.type === "time" && (!finite(cond.at) || cond.at < 0)) fail(`${cp}.at`, "Trigger time must be non-negative");
        if (cond.type === "space-weather-phase" && !WEATHER_PHASES.has(String(cond.phase))) fail(`${cp}.phase`, "Unknown weather phase");
        if (cond.type === "network-state") {
          if (!SIDES.has(String(cond.side))) fail(`${cp}.side`, "Unknown network-state side");
          if (!["degraded", "disconnected", "recovering"].includes(String(cond.state))) fail(`${cp}.state`, "Unknown network-state value");
        }
        if (cond.type === "platform-lost-comms" && (!text(cond.platformId) || !entityIds.has(cond.platformId))) fail(`${cp}.platformId`, "Unknown platform");
        if (cond.type === "confirmed-track") {
          if (!SIDES.has(String(cond.side))) fail(`${cp}.side`, "Unknown confirmed-track side");
          if (!["aircraft", "ship", "missile"].includes(String(cond.classification))) fail(`${cp}.classification`, "Unknown confirmed-track classification");
        }
        if (cond.type === "weapon-launch") {
          if (cond.side !== undefined && !SIDES.has(String(cond.side))) fail(`${cp}.side`, "Unknown weapon-launch side");
          if (cond.platformId !== undefined && (!text(cond.platformId) || !entityIds.has(cond.platformId))) fail(`${cp}.platformId`, "Unknown weapon-launch platform");
        }
        if (cond.type === "objective-state") {
          if (!text(cond.objectiveId) || !objectiveIds.has(cond.objectiveId)) fail(`${cp}.objectiveId`, "Unknown objective");
          if (!["active", "complete", "failed"].includes(String(cond.state))) fail(`${cp}.state`, "Unknown objective state");
        }
        if (cond.type === "inactivity" && (!finite(cond.seconds) || cond.seconds <= 0)) fail(`${cp}.seconds`, "Inactivity must be positive");
        if (cond.type === "unit-in-zone") {
          if (!text(cond.unitId) || !entityIds.has(cond.unitId)) fail(`${cp}.unitId`, "Unknown unit");
          if (!text(cond.zoneId) || !zoneIds.has(cond.zoneId)) fail(`${cp}.zoneId`, "Unknown zone");
          if (cond.mode !== "inside" && cond.mode !== "outside") fail(`${cp}.mode`, "mode must be inside or outside");
        }
        if (cond.type === "flag") {
          if (!text(cond.flag)) fail(`${cp}.flag`, "Flag name is required");
          if (!FLAG_OPS.has(String(cond.op))) fail(`${cp}.op`, "Unknown flag operator");
          if (["equals", "gte", "lte"].includes(String(cond.op)) && cond.value !== undefined && !finite(cond.value)) fail(`${cp}.value`, "Flag value must be finite");
        }
      });
    }
    if (!Array.isArray(trigger.actions) || trigger.actions.length === 0) fail(`${path}.actions`, "Trigger requires at least one action");
    else trigger.actions.forEach((act, aIdx) => {
      const ap = `${path}.actions[${aIdx}]`;
      if (!record(act) || !ACTION_TYPES.has(String(act.type))) return fail(ap, "Unknown trigger action type");
      if (act.type === "flag") {
        if (!text(act.flag)) fail(`${ap}.flag`, "Flag name is required");
        if (!FLAG_ACTION_OPS.has(String(act.op))) fail(`${ap}.op`, "Unknown flag action op");
        if (act.value !== undefined && !finite(act.value)) fail(`${ap}.value`, "Flag value must be finite");
      }
      if (act.type === "guidance-cue") {
        if (!text(act.title) || !text(act.message)) fail(ap, "Cue action requires title and message");
        if (act.level !== undefined && !GUIDANCE_LEVELS.has(String(act.level))) fail(`${ap}.level`, "Unknown guidance level");
        if (act.category !== undefined && !GUIDANCE_CATEGORIES.has(String(act.category))) fail(`${ap}.category`, "Unknown cue category");
        if (act.expiresAfter !== undefined && (!finite(act.expiresAfter) || Number(act.expiresAfter) <= 0)) fail(`${ap}.expiresAfter`, "expiresAfter must be positive");
      }
      if (act.type === "objective-state") {
        if (!text(act.objectiveId) || !objectiveIds.has(act.objectiveId)) fail(`${ap}.objectiveId`, "Unknown objective");
        if (!["active", "complete", "failed"].includes(String(act.state))) fail(`${ap}.state`, "Unknown objective state");
      }
      if (act.type === "command-message" && (!text(act.commandMessageId) || !commandIds.has(act.commandMessageId))) fail(`${ap}.commandMessageId`, "Unknown command message");
      if (act.type === "space-weather-phase" && !WEATHER_PHASES.has(String(act.phase))) fail(`${ap}.phase`, "Unknown weather phase");
      if (act.type === "comms-window") {
        if (!finite(act.strength) || Number(act.strength) <= 0 || Number(act.strength) > 1) fail(`${ap}.strength`, "Comms window strength must be in (0, 1]");
        if (!finite(act.durationSeconds) || Number(act.durationSeconds) <= 0) fail(`${ap}.durationSeconds`, "Comms window duration must be positive");
      }
      if (act.type === "unit-state") {
        if (!text(act.unitId) || !entityIds.has(act.unitId)) fail(`${ap}.unitId`, "Unknown unit");
        if (act.radarState !== undefined && act.radarState !== "active" && act.radarState !== "silent") fail(`${ap}.radarState`, "radarState must be active or silent");
        if (act.ecmEnabled !== undefined && typeof act.ecmEnabled !== "boolean") fail(`${ap}.ecmEnabled`, "ecmEnabled must be boolean");
      }
      if (act.type === "activate-threat-wave" && (!text(act.waveId) || !waveIds.has(act.waveId))) fail(`${ap}.waveId`, "Unknown threat wave");
    });
  });

  if (!record(document.guidance)) fail("guidance", "Guidance definition is required");
  else {
    if (document.guidance.soundtrack !== undefined) {
      if (!record(document.guidance.soundtrack) || !text(document.guidance.soundtrack.id) || !text(document.guidance.soundtrack.title))
        fail("guidance.soundtrack", "Soundtrack requires non-empty id and title");
    }
    if (!record(document.guidance.briefing)) fail("guidance.briefing", "Briefing is required");
    else for (const key of ["strategicBackground", "blueMission", "intelligenceEstimate", "features", "controls"])
      if (!stringArray(document.guidance.briefing[key])) fail(`guidance.briefing.${key}`, "Briefing section must be an array of strings");
    if (record(document.guidance.briefing) && document.guidance.briefing.dossier !== undefined) {
      const dossier = document.guidance.briefing.dossier;
      if (!record(dossier)) fail("guidance.briefing.dossier", "Dossier must be an object");
      else {
        for (const key of ["title", "classification", "dateline", "lead"])
          if (!text(dossier[key])) fail(`guidance.briefing.dossier.${key}`, `${key} must be a non-empty string`);
        if (!Array.isArray(dossier.sections) || !dossier.sections.length) fail("guidance.briefing.dossier.sections", "Dossier requires at least one section");
        else dossier.sections.forEach((section, index) => {
          const path = `guidance.briefing.dossier.sections[${index}]`;
          if (!record(section)) fail(path, "Dossier section must be an object");
          else {
            if (!text(section.heading)) fail(`${path}.heading`, "Section heading must be a non-empty string");
            if (section.kicker !== undefined && !text(section.kicker)) fail(`${path}.kicker`, "Section kicker must be a non-empty string");
            if (!stringArray(section.paragraphs) || !section.paragraphs.length) fail(`${path}.paragraphs`, "Section paragraphs must be a non-empty string array");
          }
        });
      }
    }
    if (document.guidance.estimatedContactWindow !== undefined && (!Array.isArray(document.guidance.estimatedContactWindow) || document.guidance.estimatedContactWindow.length !== 2 || !document.guidance.estimatedContactWindow.every(finite) || document.guidance.estimatedContactWindow[0] > document.guidance.estimatedContactWindow[1])) fail("guidance.estimatedContactWindow", "Contact window must be an ordered two-number tuple");
    if (!Array.isArray(document.guidance.cues)) fail("guidance.cues", "Guidance cues must be an array");
    else {
      const cueIds = new Set<string>();
      document.guidance.cues.forEach((cue, index) => {
        const path = `guidance.cues[${index}]`;
        if (!record(cue)) return fail(path, "Guidance cue must be an object");
        if (!text(cue.id)) fail(`${path}.id`, "Cue id is required"); else if (cueIds.has(cue.id)) fail(`${path}.id`, `Duplicate cue id ${cue.id}`); else cueIds.add(cue.id);
        if (!GUIDANCE_LEVELS.has(String(cue.level))) fail(`${path}.level`, "Unknown guidance level");
        if (!text(cue.title) || !text(cue.message)) fail(path, "Cue title and message are required");
        if (!GUIDANCE_CATEGORIES.has(String(cue.category))) fail(`${path}.category`, "Unknown cue category");
        if (typeof cue.once !== "boolean") fail(`${path}.once`, "once must be boolean");
        if (cue.expiresAfter !== undefined && (!finite(cue.expiresAfter) || cue.expiresAfter <= 0)) fail(`${path}.expiresAfter`, "Expiry must be positive");
        if (!record(cue.trigger) || !TRIGGER_TYPES.has(String(cue.trigger.type))) fail(`${path}.trigger`, "Unknown guidance trigger");
        else {
          if (cue.trigger.type === "time" && (!finite(cue.trigger.at) || cue.trigger.at < 0)) fail(`${path}.trigger.at`, "Trigger time must be non-negative");
          if (cue.trigger.type === "space-weather-phase" && !WEATHER_PHASES.has(String(cue.trigger.phase))) fail(`${path}.trigger.phase`, "Unknown weather phase");
          if (cue.trigger.type === "network-state") {
            if (!SIDES.has(String(cue.trigger.side))) fail(`${path}.trigger.side`, "Unknown network-state side");
            if (!["degraded", "disconnected", "recovering"].includes(String(cue.trigger.state))) fail(`${path}.trigger.state`, "Unknown network-state value");
          }
          if (cue.trigger.type === "platform-lost-comms" && (!text(cue.trigger.platformId) || !entityIds.has(cue.trigger.platformId))) fail(`${path}.trigger.platformId`, "Unknown platform");
          if (cue.trigger.type === "confirmed-track") {
            if (!SIDES.has(String(cue.trigger.side))) fail(`${path}.trigger.side`, "Unknown confirmed-track side");
            if (!["aircraft", "ship", "missile"].includes(String(cue.trigger.classification))) fail(`${path}.trigger.classification`, "Unknown confirmed-track classification");
          }
          if (cue.trigger.type === "weapon-launch") {
            if (cue.trigger.side !== undefined && !SIDES.has(String(cue.trigger.side))) fail(`${path}.trigger.side`, "Unknown weapon-launch side");
            if (cue.trigger.platformId !== undefined && (!text(cue.trigger.platformId) || !entityIds.has(cue.trigger.platformId))) fail(`${path}.trigger.platformId`, "Unknown weapon-launch platform");
          }
          if (cue.trigger.type === "objective-state") {
            if (!text(cue.trigger.objectiveId) || !objectiveIds.has(cue.trigger.objectiveId)) fail(`${path}.trigger.objectiveId`, "Unknown objective");
            if (!["active", "complete", "failed"].includes(String(cue.trigger.state))) fail(`${path}.trigger.state`, "Unknown objective state");
          }
          if (cue.trigger.type === "inactivity" && (!finite(cue.trigger.seconds) || cue.trigger.seconds <= 0)) fail(`${path}.trigger.seconds`, "Inactivity must be positive");
        }
        if (cue.focus !== undefined) {
          if (!record(cue.focus) || !FOCUS_KINDS.has(String(cue.focus.kind)) || !text(cue.focus.label)) fail(`${path}.focus`, "Invalid guidance focus");
          else if (cue.focus.targetId !== undefined) {
            const known = entityIds.has(String(cue.focus.targetId)) || zoneIds.has(String(cue.focus.targetId)) || forceIds.has(String(cue.focus.targetId));
            if (!known) fail(`${path}.focus.targetId`, `Unknown focus target ${String(cue.focus.targetId)}`);
          }
        }
      });
    }
  }
  return { valid: issues.length === 0, issues };
}

export function assertScenarioDocument(input: unknown, catalogs: ScenarioValidationCatalogs = {}): asserts input is ScenarioDocument {
  const result = validateScenarioDocument(input, catalogs);
  if (!result.valid) throw new Error(result.issues.map((issue) => `${issue.path}: ${issue.message}`).join("\n"));
}
