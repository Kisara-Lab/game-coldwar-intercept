import { uncertaintyMetersToWorld, SENSOR_ALTITUDE_METERS_PER_UNIT } from "./radar/model.js";
import * as THREE from "three";
import { createActionMap } from "./input/action-map";
import { ViewportPicker, type PickCandidate, type PickEntity } from "./input/picking";
import { CameraController, type CameraMode } from "./camera/camera-controller";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { WebglScreenSpaceAoPass } from "./visual/webgl-ao-pass";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import "./style.css";
import { exportTacviewAcmi } from "./aar/acmi-exporter";
import { collectShipDefenseContacts } from "./air/ship-defense-bridge";
import { DatalinkAarRecorder } from "./aar/datalink-recorder";
import { SovietC2AarRecorder } from "./aar/soviet-c2-recorder";
import { FleetAarRecorder } from "./aar/fleet-recorder";
import { downloadTextFile } from "./aar/download";
import { CombatPicture, radarHorizonWorldUnits, type Track } from "./sim";
import {
  shipSurfaceHardpoints,
  type ModelWeaponHardpoint,
  type ShipClass,
  type ShipDefinition,
  type ShipManeuverMode,
  type SubsystemId,
} from "./ship-types";
import { createShipCatalog } from "./ship-catalog";
import { FleetSceneIntegration } from "./fleet/scene-integration";
import { fleetCameraFrame, fleetMemberFrame } from "./fleet/camera";
import type { FleetFormation } from "./fleet/types";
import { FLEET_FORMATION_OPTIONS, parseFleetFormation } from "./fleet/formation-presets";
import { blueNtuScreenForFlagship } from "./fleet/scenarios";
import type { ShipCombatantInstance, ShipTrackEstimate } from "./ships/types";
import {
  createFaceHealth,
  damageSensorFace,
  sensorFaceAspectHealth,
  worldBearingToLocal,
} from "./sensor-faces";
import {
  allocateVlsLoadout,
  desiredDisabledCells,
  vlsCellDistance as calculateVlsCellDistance,
  vlsLoadOrder,
} from "./vls";
import { WEAPON_PROFILES as weaponProfiles } from "./interceptor-data";
import { DEFAULT_WORLD_UNITS_PER_KM, resolveWorldUnitsPerKm } from "./scenario-system/world-scale";
import { deterministicProbabilityRoll } from "./probability";
import {
  DEFAULT_THREAT_ID,
  getThreatDefinition,
  THREAT_DEFINITIONS,
  THREAT_PROFILES as incomingProfiles,
} from "./threats/catalog";
import {
  setThreatParticleBackend,
  updateThreatParticleTrail,
  type ThreatParticleTrail,
} from "./visual/threat-particles";
import { createOceanSurface } from "./visual/ocean";
import { createHighQualityEnvironment } from "./visual/high-quality-environment";
import { createCinematicAtmospherePass, setCinematicDepth } from "./visual/cinematic-atmosphere-pass";
import { createAuroraRuntime } from "./visual/aurora-runtime";
import { createArcticCoastBackdrop } from "./visual/arctic-coast-backdrop";
import { ScenarioGuidanceUi } from "./visual/scenario-guidance-ui";
import { TelemetryBridge } from "./ui/telemetry-bridge";
import { CommandBus } from "./ui/command-bus";
import { HudStore, type HudSnapshot, type HudTargetMarkerSnapshot } from "./ui/store";
import { UiScheduler, applyTargetMarkerTransform } from "./ui/scheduler";
import { ModalManager } from "./ui/modal-manager";
import type {
  EmconMode,
  HudPopoverKind,
  LeftRailTab,
  MobileDrawerKind,
  SubsystemStatusBadge,
} from "./ui/contracts";
import {
  TacticalRadarDisplay,
  type TacticalRadarAewCoverage,
  type TacticalRadarInterceptor,
  type TacticalRadarWeaponRing,
} from "./visual/tactical-radar";
import {
  tacticalRadarFrameForShip,
  tacticalRadarFrameForSingleShip,
  type TacticalRadarFrameExtras,
} from "./visual/tactical-radar-ship-adapter";
import { registerForceAssignment } from "./fleet/engagement-runtime";
import type { ForceEngagementAssignment } from "./fleet/types";
import { createTacticalNetworkRuntime } from "./visual/tactical-network-runtime";
import { registerAssetDetailLod, updateRegisteredAssetDetailLods } from "./visual/asset-detail-lod";
import { graphicsTierToShipQuality, setActiveShipModelQuality } from "./models/ship-detail-config";
import { applyShipShadowFlags } from "./models/ships/ship-static-batcher";
import { AFTERNOON_SUN_DIRECTION } from "./visual/sunlight";
import { environmentPresetFor, type LightingEnvironmentPreset } from "./visual/environment-presets";
import {
  TIME_OF_DAY_PRESETS,
  createTimeOfDayController,
  formatHourClock,
  type TimeFlowRate,
} from "./visual/time-of-day-system";
import {
  attachShipNocturnalLighting,
  type ShipNocturnalLightingController,
} from "./visual/ship-nocturnal-lighting";
import { initializeNativeWebGpuUltra, type NativeWebGpuUltraResources } from "./visual/webgpu-ultra";
import {
  createNativeWebGpuPostPipeline,
  resolveInitialEpicCinematography,
  resolveInitialCdiNdlssDrs,
  resolveInitialCdiNdlssFgMode,
  resolveInitialCdiNdlssGen,
  resolveInitialCdiNdlssStyle,
  resolveInitialSsgi,
  resolveInitialUpscaler,
  tagOpaqueHullLayers,
  type NativeWebGpuPostPipeline,
} from "./visual/webgpu-postprocessing";
import { createWebGpuCdiNdlssSrRuntime, type WebGpuCdiNdlssSrRuntime } from "./visual/webgpu-cdi-ndlss-sr";
import { createWebGpuCdiNdlss2Runtime, type WebGpuCdiNdlss2Runtime } from "./visual/webgpu-cdi-ndlss2";
import { createWebGpuCdiNdlss3Runtime, type WebGpuCdiNdlss3Runtime } from "./visual/webgpu-cdi-ndlss3";
import { createWebGpuCdiNdlssFgRuntime, type WebGpuCdiNdlssFgRuntime } from "./visual/webgpu-cdi-ndlss-fg";
import { createWebGpuTileShadowController, resolveInitialTileShadow, type WebGpuTileShadowController } from "./visual/webgpu-tile-shadow";
import { attachShipDamageController, type ShipDamageController, type ShipDamagePreset } from "./visual/ship-damage-system";
import { createLaunchEffectsManager, type LaunchEffectKind } from "./visual/launch-effects";
import { ClusterMunitionRuntime } from "./visual/cluster-munition-runtime";
import { createSpeculativeWeaponsRuntime } from "./visual/speculative-weapons-runtime";
import { bootstrapRenderer, showRendererReloadPrompt, type NativeUltraStatus } from "./visual/render-backend";
import { createWebGpuProfiler, type WebGpuProfiler } from "./visual/webgpu-profiler";
import { BundleGroup } from "three/webgpu";
import { createNightSubjectFill } from "./visual/night-subject-fill";
import { CinematicCaptureEngine } from "./visual/cinematic-capture/capture-engine";
import { BvhPathTracerEngine } from "./visual/cinematic-capture/pathtracer-engine";
import { sunDirectionToAnglesDeg } from "./visual/cinematic-capture/physical-sky-env";
import { PhotoStudioController } from "./visual/cinematic-capture/capture-ui";
import { DynamicScoreRuntime } from "./audio/dynamic-score-runtime";
import { TacticalAudioBus } from "./audio/tactical-audio-bus";
import {
  DEFAULT_USER_SETTINGS,
  loadUserSettings,
  presetIdToUpscalerSelection,
  saveUserSettings,
  upscalerSelectionToPresetId,
  type AcommanderSettingMode,
  type CdiNdlssFgMode,
  type CdiNdlssGen,
  type CdiNdlssStyle,
  type GraphicsTier,
  type UpscalerMode,
  type UpscalerPresetId,
  type UserSettings,
} from "./ui/settings";
import { AlertManager } from "./ui/alerts";
import {
  exportAarAsCsv,
  exportAarAsJson,
  exportAarAsMarkdown,
  extractAarBdaEntries,
  precomputeAarReplayData,
  type PrecomputedAarData,
} from "./ui/aar-ui";
import { setLanguage, t } from "./i18n";
import { ThemeTrackRuntime } from "./audio/theme-track-runtime";
import {
  ENEMY_PLATFORM_DEFINITIONS,
  getEnemyPlatformDefinition,
  type EnemyPlatformType,
} from "./platforms/catalog";
import {
  instantiateEnemyPlatform,
  disposeEnemyPlatform,
  platformDepartureSolution,
  releasePlatformHardpoint,
  reservationDirection,
  reservationOrigin,
  reservePlatformLaunches,
  updateEnemyPlatform,
} from "./platforms/runtime";
import type {
  EnemyPlatformInstance,
  PlatformLaunchReservation,
  PlatformWeaponSlot,
} from "./platforms/types";
import {
  createSurfaceStrikeMissile,
  updateSurfaceStrikeMissile,
  type SurfaceStrikeMissile,
} from "./surface-combat";
import {
  estimateSurfaceBattleDamage,
  planSurfaceSalvo,
} from "./surface-doctrine";
import {
  platformDefenseTargetId,
  pointDefenseCapability,
} from "./platforms/defense";
import { recordPlatformPointDefenseShot } from "./platforms/visual-defense";
import { AirCombatSystem } from "./air/runtime";
import { CecRuntime } from "./cec/runtime";
import { writeSovietAirDiagnostics } from "./air/observability-diagnostics";
import { createShipInterceptorModel } from "./models/ship-interceptors";
import {
  AIR_SCENARIO_PRESETS,
  airScenarioSpawns,
  type AirScenarioPresetId,
} from "./air/scenarios";
import {
  createAirScenarioContext,
  createShipTarget,
} from "./air/ship-bridge";
import {
  DATALINK_ERAS,
  type DatalinkEra,
} from "./datalink/era";
import {
  SOVIET_COMMAND_ERAS,
  type SovietCommandEra,
} from "./soviet-c2/era";
import {
  DEFAULT_SURFACE_CONFIG,
  initialSurfaceLoadout,
  initialSurfaceThreats,
} from "./scenarios/surface-scenarios";
import { BUILT_IN_SCENARIOS, copyBuiltInScenario, getBuiltInScenario } from "./scenario-system/catalog";
import { compileScenario, type CompiledScenario } from "./scenario-system/compiler";
import { ScenarioRuntime } from "./scenario-system/runtime";
import { ScenarioTriggerRuntime } from "./scenario-system/trigger-runtime";
import { ScenarioGuidanceRuntime, type ScenarioGuidanceObservation } from "./scenario-system/guidance-runtime";
import { importScenarioJson, exportScenarioJson } from "./scenario-system/import-export";
import { normalizeScenarioDocument } from "./scenario-system/normalizer";
import { loadValidatedDraft } from "./editor/storage";
import type { GuidanceFocus, ScenarioDocument } from "./scenario-system/types";
import { ScenarioSession } from "./scenario-system/session";
import { ScenarioObjectiveRuntime } from "./scenario-system/objective-runtime";
import { ScenarioCommandMessageRuntime } from "./scenario-system/command-message-runtime";
import { applyScenarioEnvironment } from "./visual/scenario-environment";
import { SpaceWeatherTimelineRuntime } from "./space-weather/timeline-runtime";
import type { PropagationSpatialZone, SpaceWeatherSnapshot } from "./space-weather/types";
import { applySpatialWeather } from "./space-weather/spatial-effects";
import { LostCommsRuntime } from "./lost-comms/runtime";
import type { LostCommsDoctrineId } from "./lost-comms/types";
import { LOST_COMMS_DOCTRINES } from "./lost-comms/doctrine-catalog";
import {
  adaptCombatTrack,
  adaptTargetableEntity,
  indexedDefenseTargetSource,
  mappedDefenseTargetSource,
  sourceSeed,
} from "./ship-defense/defense-targets";
import {
  moveAngle,
  moveToward,
  applyVlsDamageIsolation,
  reserveLauncherResource,
  resetMk10LauncherRuntime,
  resetVlsRuntime,
  setMk10Elevation,
  updateMk10LauncherRuntime,
  updateVlsRuntime,
} from "./ship-defense/launcher-runtime";
import {
  allocateIlluminators,
  authorizeLaunch,
  effectiveIlluminatorCount,
  planDefenseEngagement,
  resolveShot,
  threatScore,
} from "./ship-defense/engagement-runtime";
import { createCiwsAirburst, createCiwsTracer } from "./ship-defense/defense-visuals";
import { ThunderstormRuntime } from "./environment/thunderstorm-runtime";
import { ScenarioFailureRuntime, resolveFailureRate } from "./scenario-system/failure-runtime";
import {
  attachInterceptorLaunchMetadata,
  settleInterceptorEngagement,
  type EngagementRecord,
  type EngagementSourceId,
} from "./defense/engagement.js";
import { DefenseTargetRegistry } from "./defense/target-source.js";
import type { CombatEntity, TargetableEntity } from "./combat-entity";
import type {
  AarCategory,
  AarEvent,
  AarSnapshot,
  BoosterDebris,
  ChaffCloud,
  DefenseTarget,
  EnemyType,
  EngagementDoctrine,
  Explosion,
  IlluminatorState,
  Interceptor,
  LauncherRequest,
  Missile,
  Mk10LauncherState,
  ShipDamageEffect,
  SrbocRound,
  VlsBankState,
  VlsCellState,
  VlsLaunchEffect,
  WeaponType,
} from "./combat-types";

type SubsystemState = {
  id: SubsystemId;
  label: string;
  health: number;
  position: THREE.Vector3;
};
const initialSettings: UserSettings = loadUserSettings();
const acommanderUrlParam = new URLSearchParams(location.search).get("acommander");
let activeAcommanderMode: AcommanderSettingMode =
  acommanderUrlParam === "off" || acommanderUrlParam === "tactical" || acommanderUrlParam === "ruthless"
    ? acommanderUrlParam
    : initialSettings.acommanderMode;
const initialCanvas = document.querySelector("#scene") as HTMLCanvasElement;
const bootedRenderer = await bootstrapRenderer(initialCanvas, initialSettings.graphicsTier, {
  epicRiskAccepted: initialSettings.epicRiskAccepted,
});
const isNativeWebGpu = bootedRenderer.mode === "webgpu";
const isEpicObservatory = isNativeWebGpu && bootedRenderer.activeTier === "webgpu-epic";
const isHighWebGpu = isNativeWebGpu && bootedRenderer.activeTier === "high-quality";
const isFgSupportedTier = isEpicObservatory || isHighWebGpu;
setActiveShipModelQuality(graphicsTierToShipQuality(bootedRenderer.activeTier));
const canvas = bootedRenderer.canvas;
const renderer: any = bootedRenderer.renderer;
setThreatParticleBackend(isNativeWebGpu ? "webgpu" : "webgl2");
const telemetryBridge = new TelemetryBridge(canvas);
const telemetryCanvasProxy = { dataset: telemetryBridge.datasetSink } as HTMLCanvasElement;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x06111b, 180, 900);
scene.background = new THREE.Color(0x06111b);
const camera = new THREE.PerspectiveCamera(
  48,
  innerWidth / innerHeight,
  0.1,
  2000,
);
camera.position.set(120, 95, 150);
camera.lookAt(0, 0, 0);
const displayPixelRatio = Math.min(devicePixelRatio, 2);
const composer = !isNativeWebGpu ? new EffectComposer(renderer) : null;
const renderPass = composer ? new RenderPass(scene, camera) : null;
const aoPass = composer ? new WebglScreenSpaceAoPass(scene, camera, innerWidth, innerHeight) : null;
const bloomPass = composer
  ? new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.42, 0.38, 0.78)
  : null;
const cinematicAtmospherePass = !isNativeWebGpu ? createCinematicAtmospherePass() : null;
const outputPass = composer ? new OutputPass() : null;
if (composer && renderPass && aoPass && bloomPass && cinematicAtmospherePass && outputPass) {
  aoPass.setMode("ssao");
  aoPass.enabled = innerWidth > 720;
  setCinematicDepth(cinematicAtmospherePass, aoPass.depthTexture, camera);
  composer.setPixelRatio(displayPixelRatio);
  composer.addPass(renderPass);
  composer.addPass(aoPass);
  composer.addPass(bloomPass);
  composer.addPass(cinematicAtmospherePass);
  composer.addPass(outputPass);
}
const visualValidationParams = new URLSearchParams(location.search);
const requestedFleetFormation = visualValidationParams.get("fleetFormation");
let fleetFormation: FleetFormation = parseFleetFormation(requestedFleetFormation);
const ultraOceanFftEnabled = visualValidationParams.get("oceanFFT") !== "off";
const ultraOceanWakeEnabled = visualValidationParams.get("oceanWake") !== "off";
const hizVisualComparison = visualValidationParams.has("hizEffects");
const oceanValidationMode = visualValidationParams.get("oceanValidation") ?? "";
const particleValidationMode = visualValidationParams.get("particleValidation") ?? "";
const gpuParticlesEnabled = visualValidationParams.get("gpuParticles") !== "off";
const brunetonAtmosphereEnabled = visualValidationParams.get("bruneton") !== "off";
const clusteredLightingValidation = visualValidationParams.get("clusteredValidation") === "explosion";
let oceanValidationSplashTriggered = false;
let particleValidationTriggered = false;
let clusteredValidationTriggered = false;
const oceanValidationSplashPosition = new THREE.Vector3();
telemetryBridge.set(
  "renderPipeline",
  isNativeWebGpu ? "webgpu-native-tsl-clustered-traa-gtao-bloom-aces" : "webgl2-pbr-ssao-bloom-aces",
);
telemetryBridge.set("ssaoEnabled", String(aoPass?.enabled ?? false));
let bouncedLightEnvironment: THREE.Texture | null = null;
if (!isNativeWebGpu && bootedRenderer.webglRenderer) {
  const pmremGenerator = new THREE.PMREMGenerator(bootedRenderer.webglRenderer);
  const indirectEnvironmentScene = new THREE.Scene();
  indirectEnvironmentScene.background = new THREE.Color(0x6e9fbd);
  const indirectSea = new THREE.Mesh(
    new THREE.PlaneGeometry(200, 200),
    new THREE.MeshBasicMaterial({ color: 0x082d3b, side: THREE.DoubleSide }),
  );
  indirectSea.rotation.x = -Math.PI / 2;
  indirectEnvironmentScene.add(indirectSea);
  const indirectSun = new THREE.Mesh(
    new THREE.SphereGeometry(8, 16, 8),
    new THREE.MeshBasicMaterial({ color: 0xffca86 }),
  );
  indirectSun.position.set(-45, 80, 32);
  indirectEnvironmentScene.add(indirectSun);
  bouncedLightEnvironment = pmremGenerator.fromScene(indirectEnvironmentScene, 0.005).texture;
  indirectSea.geometry.dispose(); (indirectSea.material as THREE.Material).dispose();
  indirectSun.geometry.dispose(); (indirectSun.material as THREE.Material).dispose();
  pmremGenerator.dispose();
}
const ambientSky = new THREE.HemisphereLight(0x9cc7dd, 0x10212b, 1.55);
scene.add(ambientSky);
const sun = new THREE.DirectionalLight(0xffe3ad, 2.5);
sun.position.copy(AFTERNOON_SUN_DIRECTION).multiplyScalar(360);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -250;
sun.shadow.camera.right = 250;
sun.shadow.camera.top = 250;
sun.shadow.camera.bottom = -250;
sun.shadow.bias = -0.00018;
sun.shadow.normalBias = 0.035;
sun.shadow.radius = 3;
scene.add(sun);
const atmosphericFill = new THREE.DirectionalLight(0x83b8dc, 0);
atmosphericFill.position.set(140, 180, -180);
scene.add(atmosphericFill);
const nightSubjectFill = createNightSubjectFill(scene);
const ocean = createOceanSurface({ nativeWebGpu: isNativeWebGpu, epic: isEpicObservatory });
scene.add(ocean.object);
const highQualityEnvironment = createHighQualityEnvironment({ nativeWebGpu: isNativeWebGpu, epic: isEpicObservatory });
scene.add(highQualityEnvironment.object);
let activeLightingPreset = environmentPresetFor();
const arcticCoastBackdrop = createArcticCoastBackdrop();
const staticBundleGroup = isNativeWebGpu ? new BundleGroup() : null;
if (staticBundleGroup) {
  staticBundleGroup.name = "static-scene-bundle";
  staticBundleGroup.static = true;
  staticBundleGroup.add(arcticCoastBackdrop.object);
  scene.add(staticBundleGroup);
} else {
  scene.add(arcticCoastBackdrop.object);
}
let highQualityEnvironmentEnabled = bootedRenderer.activeTier !== "standard";
let webGpuUltraStatus: NativeUltraStatus = bootedRenderer.ultraStatus;
let webGpuUltraError = bootedRenderer.ultraError;
let webGpuUltraAdapter = bootedRenderer.adapterName;
let webGpuUltraResult: NativeWebGpuUltraResources | null = null;
let nativePostPipeline: NativeWebGpuPostPipeline | null = null;
let cdiNdlssSrRuntime: WebGpuCdiNdlssSrRuntime | null = null;
let cdiNdlss2Runtime: WebGpuCdiNdlss2Runtime | null = null;
let cdiNdlss3Runtime: WebGpuCdiNdlss3Runtime | null = null;
let cdiNdlssFgRuntime: WebGpuCdiNdlssFgRuntime | null = null;
let godraySun: THREE.DirectionalLight | null = null;
let tileShadowController: WebGpuTileShadowController | null = null;
let webGpuProfiler: WebGpuProfiler | null = null;
let activeUpscalerSelection = resolveInitialUpscaler(
  initialSettings.upscalerMode,
  initialSettings.upscalerScale,
  isEpicObservatory,
);
let activeCdiNdlssDrsEnabled = resolveInitialCdiNdlssDrs(initialSettings.ndlssDrsEnabled);
let activeCdiNdlssGen: CdiNdlssGen = resolveInitialCdiNdlssGen(initialSettings.ndlssGen);
let activeCdiNdlssFgMode: CdiNdlssFgMode = resolveInitialCdiNdlssFgMode(initialSettings.ndlssFgMode, isFgSupportedTier);
let activeCdiNdlssFgEnabled = activeCdiNdlssFgMode !== "off";
let activeCdiNdlssStyle: CdiNdlssStyle = resolveInitialCdiNdlssStyle(initialSettings.ndlssStyle);
let fgSubFrameIdx = 0;
let activeEpicCineEnabled = resolveInitialEpicCinematography(
  initialSettings.epicCinematography,
  isEpicObservatory,
);
let activeSsgiEnabled = initialSettings.ssgiEnabled;
let activeTileShadowEnabled = resolveInitialTileShadow(initialSettings.tileShadowEnabled);
let webGpuFrameInFlight = false;
let webGpuRenderedFrames = 0;
let lastFroxelUpdateAt = -Infinity;
let froxelUpdateCount = 0;
let froxelLightCount = 0;
let froxelDominantLight = "none";
let clusteredLightCount = 0;
if (isNativeWebGpu && bootedRenderer.webgpuRenderer) {
  try {
    webGpuUltraResult = await initializeNativeWebGpuUltra(
      bootedRenderer.webgpuRenderer,
      Math.max(1, Math.round(innerWidth * displayPixelRatio)),
      Math.max(1, Math.round(innerHeight * displayPixelRatio)),
      camera,
      bootedRenderer.adapterInfo,
      { preset: isEpicObservatory ? "epic" : isHighWebGpu ? "high" : "ultra", forceOverride: bootedRenderer.epicRiskAccepted },
    );
    webGpuProfiler = createWebGpuProfiler(bootedRenderer.webgpuRenderer, webGpuUltraResult.features);
    highQualityEnvironment.setUltraDetail(webGpuUltraResult.detailTexture, webGpuUltraResult.volumeTexture);
    highQualityEnvironment.setAtmosphereLuts(
      brunetonAtmosphereEnabled ? webGpuUltraResult.atmosphere.transmittance : null,
      brunetonAtmosphereEnabled ? webGpuUltraResult.atmosphere.singleScattering : null,
      brunetonAtmosphereEnabled ? webGpuUltraResult.atmosphere.multipleScattering : null,
    );
    highQualityEnvironment.setDynamicSkyViewLut(webGpuUltraResult.dynamicSky.skyViewLut);
    highQualityEnvironment.setCelestialSkyTexture(webGpuUltraResult.celestialSky.texture);
    ocean.setDynamicSkyViewLut(webGpuUltraResult.dynamicSky.skyViewLut);
    ocean.setPlanarReflectionsEnabled(new URLSearchParams(location.search).get("waterRefl") !== "off");
    ocean.setPlanarExcludedObjects(highQualityEnvironment.cloudObjects);
    ocean.setUltraCloudVolume(webGpuUltraResult.volumeTexture, webGpuUltraResult.detailTexture);
    ocean.setUltraSpectrum(
      ultraOceanFftEnabled ? webGpuUltraResult.oceanSpectrum.texture : null,
      webGpuUltraResult.oceanSpectrum.frames,
    );
    if (gpuParticlesEnabled) scene.add(webGpuUltraResult.particles.object);
    activeSsgiEnabled = resolveInitialSsgi(
      initialSettings.ssgiEnabled,
      webGpuUltraResult.features.ssgiSupported,
    );
    if (isEpicObservatory) {
      // Unlit companion directional light providing a standard 2D shadow map for GodraysNode (coexists with 4x4 TileShadowNode).
      godraySun = new THREE.DirectionalLight(0xffffff, 0.0001);
      godraySun.name = "epic-godray-shadow-sun";
      godraySun.castShadow = true;
      godraySun.shadow.mapSize.set(2048, 2048);
      godraySun.shadow.camera.left = -110;
      godraySun.shadow.camera.right = 110;
      godraySun.shadow.camera.top = 110;
      godraySun.shadow.camera.bottom = -110;
      godraySun.shadow.camera.near = 10;
      godraySun.shadow.camera.far = 900;
      godraySun.shadow.bias = -0.00025;
      godraySun.shadow.normalBias = 0.025;
      godraySun.shadow.camera.updateProjectionMatrix();
      scene.add(godraySun);
      scene.add(godraySun.target);
    }
    const outW = Math.max(1, Math.round(innerWidth * displayPixelRatio));
    const outH = Math.max(1, Math.round(innerHeight * displayPixelRatio));
    const ndlssVerParam = new URLSearchParams(location.search).get("ndlssVer");
    const useV1Legacy = ndlssVerParam === "1" || ndlssVerParam === "v1";
    if (useV1Legacy) {
      cdiNdlssSrRuntime = await createWebGpuCdiNdlssSrRuntime(
        bootedRenderer.webgpuRenderer,
        outW,
        outH,
        { enableF16: webGpuUltraResult.features.shaderF16Enabled },
      );
    } else {
      const [rt3, rt2] = await Promise.all([
        createWebGpuCdiNdlss3Runtime(
          bootedRenderer.webgpuRenderer,
          outW,
          outH,
          { enableF16: webGpuUltraResult.features.shaderF16Enabled },
        ),
        createWebGpuCdiNdlss2Runtime(
          bootedRenderer.webgpuRenderer,
          outW,
          outH,
          { enableF16: webGpuUltraResult.features.shaderF16Enabled },
        ),
      ]);
      cdiNdlss3Runtime = rt3;
      cdiNdlss2Runtime = rt2;
    }
    if (isFgSupportedTier) {
      cdiNdlssFgRuntime = await createWebGpuCdiNdlssFgRuntime(
        bootedRenderer.webgpuRenderer,
        outW,
        outH,
      );
    }
    nativePostPipeline = createNativeWebGpuPostPipeline(
      bootedRenderer.webgpuRenderer,
      scene,
      camera,
      webGpuUltraResult,
      activeUpscalerSelection,
      {
        enabled: activeSsgiEnabled,
        supported: webGpuUltraResult.features.ssgiSupported,
      },
      activeEpicCineEnabled,
      {
        godraySun,
        cdiNdlssSr: cdiNdlssSrRuntime,
        cdiNdlss2: cdiNdlss2Runtime,
        cdiNdlss3: cdiNdlss3Runtime,
        cdiNdlssFg: cdiNdlssFgRuntime,
        initialCdiNdlssGen: activeCdiNdlssGen,
        initialCdiNdlssDrs: activeCdiNdlssDrsEnabled,
        initialCdiNdlssFg: activeCdiNdlssFgEnabled,
        initialCdiNdlssFgMode: activeCdiNdlssFgMode,
        initialCdiNdlssStyle: activeCdiNdlssStyle,
      },
    );
    const maxArrayLayers = Number(
      (bootedRenderer.webgpuRenderer.backend as unknown as { device?: { limits?: { maxTextureArrayLayers?: number } } })
        ?.device?.limits?.maxTextureArrayLayers ?? 256,
    );
    tileShadowController = !isHighWebGpu
      ? createWebGpuTileShadowController(sun, scene, activeTileShadowEnabled, {
          grid: isEpicObservatory ? 4 : 2,
          maxTextureArrayLayers: maxArrayLayers,
          forceOverride: bootedRenderer.epicRiskAccepted,
        })
      : null;
    if (nativePostPipeline) {
      const b = nativePostPipeline.cdiNdlssBudget;
      ocean.setPlanarReflectionBudget(b.planarScale, b.planarInterval);
      tileShadowController?.setUpdateInterval(b.shadowInterval);
    }
  } catch (error) {
    console.error("Failed to initialize native WebGPU Ultra compute resources:", error);
    webGpuUltraStatus = "failed";
    webGpuUltraError = error instanceof Error ? error.message : String(error);
  }
}
const formatUpscalerResBadge = (): string => {
  if (!isNativeWebGpu || !nativePostPipeline) return "";
  const { internalWidth, internalHeight, outputWidth, outputHeight, internalScale, scaleClamped } = nativePostPipeline;
  const tag = scaleClamped ? `CLAMPED ${internalScale.toFixed(2)}× · ` : `${internalScale.toFixed(2)}× · `;
  return `${tag}${internalWidth}×${internalHeight} → ${outputWidth}×${outputHeight}`;
};
const syncUpscalerControls = () => {
  const effectiveDrs = nativePostPipeline ? nativePostPipeline.cdiNdlssDrsEnabled : activeCdiNdlssDrsEnabled;
  const effectiveScale = nativePostPipeline ? nativePostPipeline.requestedScale : activeUpscalerSelection.scale;
  const effectiveMode = nativePostPipeline ? nativePostPipeline.upscalerMode : activeUpscalerSelection.mode;
  const preset = upscalerSelectionToPresetId(
    effectiveMode,
    effectiveScale,
    isEpicObservatory,
    effectiveDrs,
  );
  const cfgUpscalerEl = document.querySelector("#cfgUpscaler") as HTMLSelectElement | null;
  if (cfgUpscalerEl && cfgUpscalerEl.value !== preset) cfgUpscalerEl.value = preset;
  const sbEpicSuperResEl = document.querySelector("#sbEpicSuperRes") as HTMLSelectElement | null;
  if (sbEpicSuperResEl && sbEpicSuperResEl.value !== preset) sbEpicSuperResEl.value = preset;
  const cfgEpicCineEl = document.querySelector("#cfgEpicCine") as HTMLInputElement | null;
  if (cfgEpicCineEl && cfgEpicCineEl.checked !== activeEpicCineEnabled) cfgEpicCineEl.checked = activeEpicCineEnabled;
  const sbEpicCineEl = document.querySelector("#sbEpicCine") as HTMLInputElement | null;
  if (sbEpicCineEl && sbEpicCineEl.checked !== activeEpicCineEnabled) sbEpicCineEl.checked = activeEpicCineEnabled;
  const cfgCdiNdlssFgEl = document.querySelector("#cfgCdiNdlssFg") as HTMLInputElement | null;
  if (cfgCdiNdlssFgEl && cfgCdiNdlssFgEl.checked !== activeCdiNdlssFgEnabled) cfgCdiNdlssFgEl.checked = activeCdiNdlssFgEnabled;
  const cfgCdiNdlssFgModeEl = document.querySelector("#cfgCdiNdlssFgMode") as HTMLSelectElement | null;
  if (cfgCdiNdlssFgModeEl && cfgCdiNdlssFgModeEl.value !== activeCdiNdlssFgMode) cfgCdiNdlssFgModeEl.value = activeCdiNdlssFgMode;
  const sbCdiNdlssFgEl = document.querySelector("#sbCdiNdlssFg") as HTMLInputElement | null;
  if (sbCdiNdlssFgEl && sbCdiNdlssFgEl.checked !== activeCdiNdlssFgEnabled) sbCdiNdlssFgEl.checked = activeCdiNdlssFgEnabled;
  const sbCdiNdlssFgModeEl = document.querySelector("#sbCdiNdlssFgMode") as HTMLSelectElement | null;
  if (sbCdiNdlssFgModeEl && sbCdiNdlssFgModeEl.value !== activeCdiNdlssFgMode) sbCdiNdlssFgModeEl.value = activeCdiNdlssFgMode;
  const sbCdiNdlssStyleEl = document.querySelector("#sbCdiNdlssStyle") as HTMLSelectElement | null;
  if (sbCdiNdlssStyleEl && sbCdiNdlssStyleEl.value !== activeCdiNdlssStyle) sbCdiNdlssStyleEl.value = activeCdiNdlssStyle;
  const sbCdiNdlssGenEl = document.querySelector("#sbCdiNdlssGen") as HTMLSelectElement | null;
  if (sbCdiNdlssGenEl && sbCdiNdlssGenEl.value !== activeCdiNdlssGen) sbCdiNdlssGenEl.value = activeCdiNdlssGen;
  const cfgCdiNdlssGenEl = document.querySelector("#cfgCdiNdlssGen") as HTMLSelectElement | null;
  if (cfgCdiNdlssGenEl && cfgCdiNdlssGenEl.value !== activeCdiNdlssGen) cfgCdiNdlssGenEl.value = activeCdiNdlssGen;
  const cfgCdiNdlssStyleEl = document.querySelector("#cfgCdiNdlssStyle") as HTMLSelectElement | null;
  if (cfgCdiNdlssStyleEl && cfgCdiNdlssStyleEl.value !== activeCdiNdlssStyle) cfgCdiNdlssStyleEl.value = activeCdiNdlssStyle;
  const resText = formatUpscalerResBadge();
  const cfgBadge = document.querySelector("#cfgUpscalerResBadge") as HTMLElement | null;
  if (cfgBadge) cfgBadge.textContent = resText;
  const sbResInfo = document.querySelector("#sbEpicResInfo") as HTMLElement | null;
  if (sbResInfo) sbResInfo.textContent = resText || (isEpicObservatory ? "READY" : "ENABLE EPIC TO ACTIVATE");
};
const syncCdiNdlssLinkedSubsystems = () => {
  if (!nativePostPipeline) return;
  const b = nativePostPipeline.cdiNdlssBudget;
  ocean.setPlanarReflectionBudget(b.planarScale, b.planarInterval);
  tileShadowController?.setUpdateInterval(b.shadowInterval);
};
const triggerSceneCutAll = () => {
  nativePostPipeline?.notifySceneCut();
  ocean.forcePlanarReflectionRefresh();
  tileShadowController?.forceRefresh();
};
const applyUpscalerMode = (mode: UpscalerMode, scale?: number, drs?: boolean) => {
  const maxScale = isEpicObservatory ? 2.0 : 1.0;
  const rawScale = mode === "traa" ? 1.0 : (scale ?? userSettings.upscalerScale ?? 0.75);
  const nextScale = Math.max(0.25, Math.min(maxScale, rawScale));
  const nextDrs = mode === "cdi-ndlss" && Boolean(drs);
  userSettings.upscalerMode = mode;
  userSettings.ndlssDrsEnabled = nextDrs;
  if (mode !== "traa") userSettings.upscalerScale = nextScale;
  saveUserSettings(userSettings);
  activeUpscalerSelection = { mode, scale: nextScale };
  activeCdiNdlssDrsEnabled = nextDrs;
  nativePostPipeline?.setCdiNdlssDrsEnabled(nextDrs);
  nativePostPipeline?.setUpscaler(mode, nextScale);
  syncCdiNdlssLinkedSubsystems();
  syncUpscalerControls();
  updateWebGpuUltraStatus();
};
const applyUpscalerPreset = (preset: UpscalerPresetId) => {
  const sel = presetIdToUpscalerSelection(preset);
  applyUpscalerMode(sel.mode, sel.scale, Boolean(sel.drs));
};
const applyCdiNdlssFgMode = (mode: CdiNdlssFgMode) => {
  userSettings.ndlssFgMode = mode;
  userSettings.ndlssFgEnabled = mode !== "off";
  saveUserSettings(userSettings);
  activeCdiNdlssFgMode = isFgSupportedTier ? mode : "off";
  activeCdiNdlssFgEnabled = activeCdiNdlssFgMode !== "off";
  fgSubFrameIdx = 0;
  nativePostPipeline?.setCdiNdlssFgMode(activeCdiNdlssFgMode);
  syncUpscalerControls();
  updateWebGpuUltraStatus();
};
const applyCdiNdlssFgEnabled = (enabled: boolean) => {
  applyCdiNdlssFgMode(enabled ? (activeCdiNdlssFgMode === "off" ? "2x" : activeCdiNdlssFgMode) : "off");
};
(window as unknown as Record<string, unknown>).__setCdiNdlssTrainMode = (opts: {
  mode: UpscalerMode;
  scale: number;
  noRcas?: boolean;
}) => {
  if (!nativePostPipeline) return;
  nativePostPipeline.setTaauNoRcas(Boolean(opts.noRcas));
  nativePostPipeline.setCdiNdlssDrsEnabled(false);
  nativePostPipeline.setUpscaler(opts.mode, opts.scale);
  syncCdiNdlssLinkedSubsystems();
  activeUpscalerSelection = { mode: opts.mode, scale: opts.scale };
  syncUpscalerControls();
};
const applyCdiNdlssStyle = (style: CdiNdlssStyle) => {
  const next: CdiNdlssStyle = style === "faithful" || style === "neutral" ? "faithful" : "generative";
  userSettings.ndlssStyle = next;
  saveUserSettings(userSettings);
  activeCdiNdlssStyle = next;
  nativePostPipeline?.setCdiNdlssStyle(next);
  syncUpscalerControls();
  updateWebGpuUltraStatus();
};
const applyCdiNdlssGen = (gen: CdiNdlssGen) => {
  const next: CdiNdlssGen = gen === "2" ? "2" : "3";
  userSettings.ndlssGen = next;
  saveUserSettings(userSettings);
  activeCdiNdlssGen = next;
  nativePostPipeline?.setCdiNdlssGen?.(next);
  syncUpscalerControls();
  updateWebGpuUltraStatus();
};
(window as unknown as Record<string, unknown>).__setCdiNdlssGen = (gen: CdiNdlssGen) => {
  applyCdiNdlssGen(gen === "2" ? "2" : "3");
};
(window as unknown as Record<string, unknown>).__setCdiNdlssStyle = (style: CdiNdlssStyle) => {
  applyCdiNdlssStyle(style === "faithful" || style === "neutral" ? "faithful" : "generative");
};
(window as unknown as Record<string, unknown>).__setCdiNdlssFgEnabled = (enabled: boolean) => {
  applyCdiNdlssFgEnabled(Boolean(enabled));
};
(window as unknown as Record<string, unknown>).__setCdiNdlssFgMode = (mode: CdiNdlssFgMode) => {
  applyCdiNdlssFgMode(mode === "2x" || mode === "3x" || mode === "4x" ? mode : "off");
};
(window as unknown as Record<string, unknown>).__cdiNdlssTriggerCut = () => {
  triggerSceneCutAll();
};
(window as unknown as Record<string, unknown>).__captureCdiNdlss2Frame = async () => {
  if (!nativePostPipeline?.captureAlignedDatasetFrame) return null;
  return await nativePostPipeline.captureAlignedDatasetFrame();
};
(window as unknown as Record<string, unknown>).__setCdiNdlss2Weights = (weightsArr: number[]) => {
  if (!cdiNdlss2Runtime) return false;
  cdiNdlss2Runtime.setWeightsOverride(new Float32Array(weightsArr));
  return true;
};
const applyEpicCinematography = (enabled: boolean) => {
  userSettings.epicCinematography = enabled;
  saveUserSettings(userSettings);
  activeEpicCineEnabled = isEpicObservatory && enabled;
  nativePostPipeline?.setEpicCinematography(activeEpicCineEnabled);
  syncCdiNdlssLinkedSubsystems();
  syncUpscalerControls();
  updateWebGpuUltraStatus();
};
const applyGodrays3dEnabled = (enabled: boolean) => {
  nativePostPipeline?.setGodrays3dEnabled(enabled);
  updateWebGpuUltraStatus();
};
const applyStochasticSsrEnabled = (enabled: boolean) => {
  nativePostPipeline?.setStochasticSsrEnabled(enabled);
  updateWebGpuUltraStatus();
};
const applySsgiEnabled = (enabled: boolean) => {
  const supported = webGpuUltraResult?.features.ssgiSupported ?? false;
  activeSsgiEnabled = supported ? enabled : false;
  userSettings.ssgiEnabled = enabled;
  saveUserSettings(userSettings);
  nativePostPipeline?.setSsgiEnabled(activeSsgiEnabled);
  const cfgSsgiEl = document.querySelector("#cfgSsgi") as HTMLInputElement | null;
  if (cfgSsgiEl && cfgSsgiEl.checked !== activeSsgiEnabled) cfgSsgiEl.checked = activeSsgiEnabled;
  updateWebGpuUltraStatus();
};
const applyTileShadowEnabled = (enabled: boolean) => {
  activeTileShadowEnabled = enabled;
  userSettings.tileShadowEnabled = enabled;
  saveUserSettings(userSettings);
  tileShadowController?.setEnabled(enabled);
  const cfgTileShadowEl = document.querySelector("#cfgTileShadow") as HTMLInputElement | null;
  if (cfgTileShadowEl && cfgTileShadowEl.checked !== enabled) cfgTileShadowEl.checked = enabled;
  updateWebGpuUltraStatus();
};
const applyWaterReflEnabled = (enabled: boolean) => {
  ocean.setPlanarReflectionsEnabled(enabled);
  const reflLabel = isEpicObservatory ? "PLANAR_0.75X_5TAP_SKY_LUT" : "PLANAR_0.5X_SKY_LUT";
  telemetryBridge.set(
    "webGpuUltraWaterRefl",
    isNativeWebGpu ? (ocean.getPlanarReflectionsEnabled() ? reflLabel : "SKY_LUT_ONLY") : "OFF",
  );
  updateWebGpuUltraStatus();
};
(window as unknown as Record<string, unknown>).__setWaterReflections = applyWaterReflEnabled;
// One scenario-level CEC bus is shared by airborne and surface participants.
// Individual systems still enforce their own sensor, fire-control and
// launcher rules; sharing the bus only shares measurements and delivery state.
const cecRuntime = new CecRuntime({ enabled: false, maxParticipants: 3, maxRange: 2500, baseDelay: 0.12, reliability: 0.98 }, 0xCEC);
const airCombat = new AirCombatSystem(scene, cecRuntime);
airCombat.setAcommanderMode(activeAcommanderMode);
// Declared before the observer is constructed because its initial snapshot is sampled immediately.
let fleetIntegration: FleetSceneIntegration | null = null;
const datalinkAarRecorder = new DatalinkAarRecorder();
const sovietC2AarRecorder = new SovietC2AarRecorder();
const fleetAarRecorder = new FleetAarRecorder();
const commandBus = new CommandBus();
const hudRoot = document.querySelector("#hudRoot") as HTMLElement;
const mastheadFlow = document.querySelector("#mastheadFlow") as HTMLElement;
const hudRailLeft = document.querySelector("#hudRailLeft") as HTMLElement;
const hudRailRight = document.querySelector("#hudRailRight") as HTMLElement;
const actionDock = document.querySelector("#actionDock") as HTMLElement;
const pauseBadge = document.querySelector("#pauseBadge") as HTMLElement;
const cecAewPill = document.querySelector("#cecAewPill") as HTMLElement;
const leftRailExpandBtn = document.querySelector("#leftRailExpandBtn") as HTMLButtonElement;
const rightRailExpandBtn = document.querySelector("#rightRailExpandBtn") as HTMLButtonElement;
const leftRailCollapseBtn = document.querySelector("#leftRailCollapseBtn") as HTMLButtonElement;
const rightRailCollapseBtn = document.querySelector("#rightRailCollapseBtn") as HTMLButtonElement;
const mobileLeftToggle = document.querySelector("#mobileLeftToggle") as HTMLButtonElement;
const mobileRadarToggle = document.querySelector("#mobileRadarToggle") as HTMLButtonElement;
const mobileFeedToggle = document.querySelector("#mobileFeedToggle") as HTMLButtonElement;
const mobileHelpToggle = document.querySelector("#mobileHelpToggle") as HTMLButtonElement;

let leftRailCollapsed = window.innerWidth < 1200;
let rightRailCollapsed = window.innerWidth < 1200;
let activeLeftTab: LeftRailTab = "emcon";
let activePopover: HudPopoverKind = "none";
let activeMobileDrawer: MobileDrawerKind = "none";

const leftDrawer = document.createElement("section");
leftDrawer.className = "left-drawer";
leftDrawer.innerHTML =
  '<div class="left-drawer-tabs" role="tablist" aria-label="C2 and emission control"><button type="button" role="tab" id="tabBtnEmcon" aria-selected="true" data-left-tab="emcon">EMCON</button><button type="button" role="tab" id="tabBtnNetwork" aria-selected="false" data-left-tab="network">NETWORK</button></div><div class="left-drawer-pane" id="paneEmcon" role="tabpanel" aria-labelledby="tabBtnEmcon"></div><div class="left-drawer-pane" id="paneNetwork" role="tabpanel" aria-labelledby="tabBtnNetwork" hidden></div>';
const emconPane = leftDrawer.querySelector("#paneEmcon") as HTMLElement;
const networkPane = leftDrawer.querySelector("#paneNetwork") as HTMLElement;
hudRailLeft.appendChild(leftDrawer);

const tacticalNetworkRuntime = createTacticalNetworkRuntime({
  scene,
  parent: networkPane,
  observation: () => airCombat.tacticalNetworkObservation(),
  sovietObservation: () => airCombat.sovietC2Observation(),
  fleetObservation: () => fleetIntegration?.observation(elapsed),
  onVisibilityChange: (visible) => {
    if (!visible) return;
    commandBus.dispatch({ type: "hud/set-left-tab", tab: "network" });
    if (window.innerWidth <= 850) {
      commandBus.dispatch({ type: "hud/set-mobile-drawer", drawer: "left" });
    } else {
      commandBus.dispatch({ type: "hud/toggle-left-rail", collapsed: false });
    }
  },
});
function addOceanSplash(position: THREE.Vector3, energy: number) {
  ocean.addSplash(position, energy);
  if (gpuParticlesEnabled) webGpuUltraResult?.particles?.emit({
    kind: "spray",
    position: position.clone().setY(Math.max(0.15, position.y)),
    count: Math.round(180 * THREE.MathUtils.clamp(energy, 0.5, 3)),
    energy: 3.4 * energy,
    seed: elapsed * 17.31 + position.x * 0.13 + position.z * 0.07,
  });
}
airCombat.onOceanSplash = addOceanSplash;
airCombat.onCountermeasureVisual = (type, position, velocity) => {
  if (!gpuParticlesEnabled) return;
  webGpuUltraResult?.particles?.emit({
    kind: type, position, velocity,
    count: type === "chaff" ? 360 : 90,
    energy: type === "chaff" ? 0.48 : 1.15,
    seed: elapsed * 29.3 + position.x * 0.17,
  });
};
let airShipHits = 0,
  airShipDamage = 0;
telemetryBridge.set("oceanBackend", ocean.backend);
function updateMaterialDiagnostics() {
  let mappedMaterials = 0;
  scene.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];
    mappedMaterials += materials.filter(
      (material) =>
        material instanceof THREE.MeshStandardMaterial &&
        material.roughnessMap &&
        material.normalMap,
    ).length;
  });
  telemetryBridge.set("pbrMappedMaterials", String(mappedMaterials));
  telemetryBridge.set("hullStations", String(defender.userData.hullStations ?? 0));
  telemetryBridge.set("hullSectionPoints", String(
    defender.userData.hullSectionPoints ?? 0,
  ));
  telemetryBridge.set("hullLength", Number(defender.userData.hullLength ?? 0).toFixed(
    2,
  ));
  telemetryBridge.set("hullBeam", Number(defender.userData.hullBeam ?? 0).toFixed(2));
  telemetryBridge.set("hullLengthBeamRatio", Number(
    defender.userData.hullLengthBeamRatio ?? 0,
  ).toFixed(2));
}
const grid = new THREE.GridHelper(1200, 48, 0x1d6570, 0x123f4b);
grid.position.y = 0.15;
(grid.material as THREE.Material).opacity = 0.25;
(grid.material as THREE.Material).transparent = true;
scene.add(grid);
const {
  ships: SHIP_CATALOG,
  byId: SHIP_DEFINITIONS,
  defaultShip,
} = createShipCatalog();
let activeShip = defaultShip,
  defender = activeShip.build();
function registerShipAssetLod(ship: THREE.Group) {
  const high = ship.userData.highDetail as THREE.Group | undefined,
    epic = ship.userData.epicDetail as THREE.Group | undefined,
    medium = ship.userData.mediumDetail as THREE.Group | undefined,
    low = ship.userData.lowDetail as THREE.Group | undefined,
    persistent = ship.userData.detail as THREE.Object3D[] | undefined;
  if (!high || !medium || !low) return;
  registerAssetDetailLod(ship, {
    nearDistance: 270,
    mediumDistance: 340,
    high: [high],
    epic: epic ? [epic] : undefined,
    medium: [medium],
    low: [low],
    persistentUntilMedium: persistent,
    exclusiveTiers: true,
    qualityAware: true,
  });
}
registerShipAssetLod(defender);
if (activeShip.fixedSensorFaces)
  defender.userData.fixedSensorFaceHealth = createFaceHealth(
    activeShip.fixedSensorFaces,
  );
defender.position.copy(DEFAULT_SURFACE_CONFIG.defenderPosition);
applyShipShadowFlags(defender);
scene.add(defender);
ocean.setPlanarExcludedObjects(
  defender?.userData?.epicDetail instanceof THREE.Object3D
    ? [...highQualityEnvironment.cloudObjects, defender.userData.epicDetail]
    : highQualityEnvironment.cloudObjects,
);
const damagePreviewParam = new URLSearchParams(location.search).get("damagePreview") as ShipDamagePreset | null;
const todSearchParams = new URLSearchParams(location.search);
const timeCycleDemoMode = todSearchParams.get("timeCycleDemo") === "1";
const rawTodHour = todSearchParams.get("timeOfDayHour");
const rawTodFlow = todSearchParams.get("timeFlowRate");
const requestedTodHour = rawTodHour !== null && rawTodHour.trim() !== "" ? Number(rawTodHour) : Number.NaN;
const requestedTodFlow = rawTodFlow !== null && rawTodFlow.trim() !== "" ? Number(rawTodFlow) : Number.NaN;
const validFlowRates: readonly TimeFlowRate[] = [0, 1, 60, 360];
const initialTodFlowRate: TimeFlowRate = timeCycleDemoMode
  ? 0
  : validFlowRates.includes(requestedTodFlow as TimeFlowRate)
    ? (requestedTodFlow as TimeFlowRate)
    : 60;
const initialTodHour =
  Number.isFinite(requestedTodHour) && requestedTodHour >= 0 && requestedTodHour <= 24
    ? requestedTodHour
    : 16.0;
const timeOfDayController = createTimeOfDayController({
  initialHour: initialTodHour,
  flowRate: initialTodFlowRate,
});
let shipSearchlightEnabled = false;
let defenderNocturnalLighting: ShipNocturnalLightingController = attachShipNocturnalLighting(defender, {
  isLongBeach: activeShip.id === "long-beach",
  searchlightEnabled: shipSearchlightEnabled,
});
let lastDynamicSkyHour = -999;
let dynamicIblActive = false;

// Compact collapsible 24-hour dynamic time bar (top-center)
const todBar = document.createElement("div");
todBar.id = "todBar";
todBar.style.cssText =
  "position:fixed;top:96px;left:50%;transform:translateX(-50%);z-index:9;display:flex;align-items:center;flex-wrap:nowrap;white-space:nowrap;gap:4px;padding:4px 7px;border-radius:6px;background:rgba(7,18,28,0.82);border:1px solid rgba(98,175,208,0.38);backdrop-filter:blur(6px);font:600 10px/1 'JetBrains Mono',ui-monospace,monospace;color:#d6eef5;letter-spacing:0.03em;box-shadow:0 4px 16px rgba(0,0,0,0.32);max-width:calc(100vw - 24px);";
todBar.innerHTML = `<span id="todClock" style="min-width:34px;color:#ffd88a;">${formatHourClock(initialTodHour)}</span><span id="todPhase" style="padding:2px 5px;border-radius:4px;background:rgba(66,140,180,0.28);color:#9ee0ff;min-width:48px;text-align:center;">GOLDEN</span><input id="todSlider" type="range" min="0" max="24" step="0.05" value="${initialTodHour}" style="width:76px;accent-color:#68c8ff;cursor:pointer;" /><button id="todFlowBtn" type="button" style="background:rgba(20,54,74,0.85);border:1px solid rgba(98,175,208,0.45);color:#cfeef8;border-radius:4px;padding:3px 5px;white-space:nowrap;cursor:pointer;font:inherit;">FLOW: ${initialTodFlowRate}X</button><button id="todSearchlightBtn" type="button" style="background:rgba(15,38,54,0.85);border:1px solid rgba(98,175,208,0.45);color:#b7dde8;border-radius:4px;padding:3px 5px;white-space:nowrap;cursor:pointer;font:inherit;">BEAM: OFF</button>${TIME_OF_DAY_PRESETS.map((p) => `<button type="button" class="tod-preset-btn" data-hour="${p.hour}" title="${p.label}" style="background:rgba(15,38,54,0.8);border:1px solid rgba(82,145,178,0.35);color:#b7dde8;border-radius:4px;padding:3px 4px;white-space:nowrap;cursor:pointer;font:inherit;font-size:9px;">${p.shortLabel}</button>`).join("")}`;
const todHost = document.querySelector("#app") ?? document.body;
todHost.appendChild(todBar);

// Dynamically keep #todBar clear below the top masthead at every viewport width
const mastheadEl = document.querySelector("#hudRoot .masthead") as HTMLElement | null;
function positionTodBarBelowMasthead(): void {
  if (document.body.classList.contains("scenic-ui-hidden") || !mastheadEl) return;
  const rect = mastheadEl.getBoundingClientRect();
  if (rect.height > 0) {
    todBar.style.top = `${Math.round(rect.bottom + 6)}px`;
  }
}
if (mastheadEl && typeof ResizeObserver !== "undefined") {
  new ResizeObserver(positionTodBarBelowMasthead).observe(mastheadEl);
}
window.addEventListener("resize", positionTodBarBelowMasthead);
requestAnimationFrame(positionTodBarBelowMasthead);

// Scenic / Hide UI mode elements (independent of #hudRoot so #todBar can hover-reveal)
const scenicTodHoverZone = document.createElement("div");
scenicTodHoverZone.id = "scenicTodHoverZone";
scenicTodHoverZone.setAttribute("aria-hidden", "true");
todHost.appendChild(scenicTodHoverZone);

const scenicRestoreBtn = document.createElement("button");
scenicRestoreBtn.id = "scenicRestoreBtn";
scenicRestoreBtn.type = "button";
scenicRestoreBtn.setAttribute("aria-label", "Show UI (H)");
scenicRestoreBtn.textContent = "SHOW UI (H)";
todHost.appendChild(scenicRestoreBtn);

const scenicModeToast = document.createElement("div");
scenicModeToast.id = "scenicModeToast";
scenicModeToast.setAttribute("role", "status");
scenicModeToast.setAttribute("aria-live", "polite");
todHost.appendChild(scenicModeToast);

let scenicUiHidden = false;
let scenicToastTimer: number | null = null;
let scenicTodHoverTimer: number | null = null;
let flowScenicUiButton: HTMLButtonElement | null = null;
let flowFreeCamButton: HTMLButtonElement | null = null;

function isScenicZh(): boolean {
  try {
    return userSettings.language === "zh-CN";
  } catch {
    return false;
  }
}

function showScenicToast(text: string): void {
  scenicModeToast.textContent = text;
  scenicModeToast.classList.add("is-visible");
  if (scenicToastTimer !== null) {
    window.clearTimeout(scenicToastTimer);
  }
  scenicToastTimer = window.setTimeout(() => {
    scenicModeToast.classList.remove("is-visible");
    scenicToastTimer = null;
  }, 2200);
}

function syncScenicButtons(): void {
  const zh = isScenicZh();
  scenicRestoreBtn.textContent = zh ? "显示 UI (H)" : "SHOW UI (H)";
  if (flowScenicUiButton) {
    flowScenicUiButton.textContent = scenicUiHidden
      ? zh
        ? "显示 UI"
        : "SHOW UI"
      : zh
        ? "隐藏 UI"
        : "HIDE UI";
    flowScenicUiButton.dataset.active = String(scenicUiHidden);
  }
}

function setScenicUiHidden(hidden: boolean): void {
  scenicUiHidden = Boolean(hidden);
  document.body.classList.toggle("scenic-ui-hidden", scenicUiHidden);
  if (!scenicUiHidden) {
    document.body.classList.remove("scenic-tod-hover");
    if (scenicTodHoverTimer !== null) {
      window.clearTimeout(scenicTodHoverTimer);
      scenicTodHoverTimer = null;
    }
    positionTodBarBelowMasthead();
  } else {
    showScenicToast(
      isScenicZh()
        ? "观景模式已开启 · 按 H/Esc 恢复 · 顶部悬停调节时间"
        : "SCENIC MODE · H / ESC TO RESTORE · HOVER TOP FOR TIME",
    );
  }
  canvas.dataset.scenicUiHidden = String(scenicUiHidden);
  syncScenicButtons();
}

const cancelTodHoverHide = () => {
  if (scenicTodHoverTimer !== null) {
    window.clearTimeout(scenicTodHoverTimer);
    scenicTodHoverTimer = null;
  }
};
const scheduleTodHoverHide = () => {
  cancelTodHoverHide();
  scenicTodHoverTimer = window.setTimeout(() => {
    scenicTodHoverTimer = null;
    const hovered =
      scenicTodHoverZone.matches(":hover") ||
      todBar.matches(":hover") ||
      todBar.contains(document.activeElement);
    if (!hovered) {
      document.body.classList.remove("scenic-tod-hover");
    }
  }, 240);
};
scenicTodHoverZone.addEventListener("mouseenter", () => {
  if (!scenicUiHidden) return;
  cancelTodHoverHide();
  document.body.classList.add("scenic-tod-hover");
});
scenicTodHoverZone.addEventListener("mouseleave", scheduleTodHoverHide);
todBar.addEventListener("mouseenter", () => {
  if (!scenicUiHidden) return;
  cancelTodHoverHide();
  document.body.classList.add("scenic-tod-hover");
});
todBar.addEventListener("mouseleave", scheduleTodHoverHide);
scenicRestoreBtn.addEventListener("click", () => setScenicUiHidden(false));
canvas.dataset.scenicUiHidden = "false";
const todClockEl = todBar.querySelector("#todClock") as HTMLElement;
const todPhaseEl = todBar.querySelector("#todPhase") as HTMLElement;
const todSliderEl = todBar.querySelector("#todSlider") as HTMLInputElement;
const todFlowBtn = todBar.querySelector("#todFlowBtn") as HTMLButtonElement;
const todSearchlightBtn = todBar.querySelector("#todSearchlightBtn") as HTMLButtonElement;

function syncTodBarUi(preset: LightingEnvironmentPreset) {
  const h = preset.hourOfDay ?? timeOfDayController.getHour();
  todClockEl.textContent = formatHourClock(h);
  todPhaseEl.textContent = preset.phaseLabel ?? "GOLDEN";
  todSliderEl.value = h.toFixed(2);
  todFlowBtn.textContent = `FLOW: ${timeOfDayController.getFlowRate()}X`;
}

function applyDynamicLightingFrame(preset: LightingEnvironmentPreset, force = false) {
  activeLightingPreset = preset;
  highQualityEnvironment.setLightingEnvironment(preset);
  ocean.setLightingEnvironment(preset);
  const useMoonShadow = preset.shadowCaster === "moon";
  const shadowDir = preset.shadowLightDirection ?? preset.sunDirection;
  const activeKeyColor = useMoonShadow ? (preset.moonColor ?? 0xbdd8f5) : preset.sunColor;
  const activeKeyIntensity = highQualityEnvironmentEnabled
    ? useMoonShadow
      ? Math.max(0.28, (preset.moonIntensity ?? 0.65) * 1.15)
      : preset.sunIntensityHigh
    : useMoonShadow
      ? Math.max(0.22, (preset.moonIntensity ?? 0.5) * 0.85)
      : preset.sunIntensityLow;

  ambientSky.intensity = highQualityEnvironmentEnabled ? preset.ambientIntensityHigh : preset.ambientIntensityLow;
  ambientSky.color.setHex(preset.ambientSkyColor);
  ambientSky.groundColor.setHex(preset.ambientGroundColor);
  sun.intensity = activeKeyIntensity;
  sun.color.setHex(activeKeyColor);
  if (tileShadowController) {
    tileShadowController.update(shadowDir, defender.position);
  } else {
    sun.position.copy(shadowDir).multiplyScalar(360);
  }
  atmosphericFill.color.setHex(preset.fillColor);
  atmosphericFill.intensity = highQualityEnvironmentEnabled ? preset.fillIntensityHigh : 0;
  nightSubjectFill.setNightFactor(highQualityEnvironmentEnabled ? preset.nightMix : 0);
  renderer.toneMappingExposure = preset.exposure;
  scene.fog = highQualityEnvironmentEnabled
    ? new THREE.FogExp2(preset.fogColor, preset.fogDensity)
    : new THREE.Fog(preset.backgroundColor, 180, 900);
  if (activeScenarioDocument && !highQualityEnvironmentEnabled) {
    scene.fog = new THREE.Fog(preset.backgroundColor, 300, 5200);
  }
  scene.background = highQualityEnvironmentEnabled ? null : new THREE.Color(preset.backgroundColor);

  const hour = preset.hourOfDay ?? 16.0;
  const hourDelta = Math.min(Math.abs(hour - lastDynamicSkyHour), 24 - Math.abs(hour - lastDynamicSkyHour));
  if (isNativeWebGpu && webGpuUltraResult && (force || hourDelta > 0.015 || (preset.auroraAutoIntensity ?? 0) > 0.01)) {
    const updated = webGpuUltraResult.dynamicSky.update(preset, elapsed, force);
    if (updated || force) {
      lastDynamicSkyHour = hour;
      highQualityEnvironment.setDynamicSkyViewLut(webGpuUltraResult.dynamicSky.skyViewLut);
      ocean.setDynamicSkyViewLut(webGpuUltraResult.dynamicSky.skyViewLut);
      if (highQualityEnvironmentEnabled) {
        scene.environment = webGpuUltraResult.dynamicSky.iblTexture;
        scene.environmentIntensity = Math.max(0.22, preset.indirectIntensity * 1.45);
        dynamicIblActive = true;
      }
    }
  } else if (!isNativeWebGpu && highQualityEnvironmentEnabled && bouncedLightEnvironment) {
    scene.environment = bouncedLightEnvironment;
    scene.environmentIntensity = preset.indirectIntensity;
  }

  // Subtle auto northern aurora at deep midnight unless scenario explicitly controls aurora
  if (!activeScenarioDocument) {
    const autoA = preset.auroraAutoIntensity ?? 0;
    highQualityEnvironment.setAuroraMode(autoA > 0.02, autoA);
    ocean.setAuroraMode(autoA > 0.02, autoA);
  }

  syncTodBarUi(preset);
}

todSliderEl.addEventListener("input", () => {
  const nextHour = Number(todSliderEl.value);
  timeOfDayController.setFlowRate(0);
  const preset = timeOfDayController.setHour(nextHour);
  applyDynamicLightingFrame(preset, true);
});
todFlowBtn.addEventListener("click", () => {
  timeOfDayController.cycleFlowRate();
  syncTodBarUi(timeOfDayController.getCurrentPreset());
});
todSearchlightBtn.addEventListener("click", () => {
  shipSearchlightEnabled = !shipSearchlightEnabled;
  defenderNocturnalLighting.setSearchlightEnabled(shipSearchlightEnabled);
  todSearchlightBtn.textContent = `BEAM: ${shipSearchlightEnabled ? "ON" : "OFF"}`;
});
todBar.querySelectorAll<HTMLButtonElement>(".tod-preset-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const nextHour = Number(btn.dataset.hour);
    const preset = timeOfDayController.setHour(nextHour);
    applyDynamicLightingFrame(preset, true);
  });
});

(window as unknown as Record<string, unknown>).__setShipSearchlight = (enabled: boolean) => {
  shipSearchlightEnabled = Boolean(enabled);
  defenderNocturnalLighting.setSearchlightEnabled(shipSearchlightEnabled);
  todSearchlightBtn.textContent = `BEAM: ${shipSearchlightEnabled ? "ON" : "OFF"}`;
  return shipSearchlightEnabled;
};

(window as unknown as Record<string, unknown>).__setTimeOfDay = (hour: number, flowRate?: TimeFlowRate) => {
  if (flowRate !== undefined) timeOfDayController.setFlowRate(flowRate);
  const preset = timeOfDayController.setHour(hour);
  applyDynamicLightingFrame(preset, true);
  return {
    hour: timeOfDayController.getHour(),
    flowRate: timeOfDayController.getFlowRate(),
    phaseLabel: preset.phaseLabel,
    sunAltitudeDeg: preset.sunAltitudeDeg,
    moonAltitudeDeg: preset.moonAltitudeDeg,
    shadowCaster: preset.shadowCaster,
  };
};

let enemyPlatformDamageController: ShipDamageController | null = null;
const launchEffects = createLaunchEffectsManager(scene, {
  onEmitGpuParticles: (worldPos, kind, count, energy) => {
    if (gpuParticlesEnabled) {
      webGpuUltraResult?.particles?.emit({
        kind,
        position: worldPos,
        count,
        energy,
        seed: elapsed * 37.3 + worldPos.x * 0.23,
      });
    }
  },
});
const makeDefenderDamageController = (shipModel: THREE.Group) =>
  attachShipDamageController(shipModel, {
    scene,
    maxBreaches: 8,
    maxFireLights: 4,
    onEmitGpuParticles: (worldPos, kind, count, energy) => {
      if (gpuParticlesEnabled) {
        webGpuUltraResult?.particles?.emit({
          kind,
          position: worldPos,
          count,
          energy,
          seed: elapsed * 31.7 + worldPos.x * 0.13,
        });
      }
    },
    onSecondaryDetonation: (worldPos) => {
      createExplosion(worldPos);
      createExplosion(worldPos.clone().add(new THREE.Vector3(6, 2.5, 2)));
    },
  });
let defenderDamageController: ShipDamageController = makeDefenderDamageController(defender);
let damagePreviewApplied = false;
const p95DemoMode = new URLSearchParams(location.search).get("p95Demo") === "1";
let clusterSubsystemsHitCount = 0;
const TOPSIDE_CLUSTER_SUBSYSTEMS: readonly SubsystemId[] = [
  "primaryRadar",
  "secondaryRadar",
  "fireControl",
  "ciws",
  "ecm",
  "srboc",
  "forwardLauncher",
  "aftLauncher",
];
const clusterMunitionRuntime = new ClusterMunitionRuntime({
  scene,
  getTargetShip: () => defender,
  getEcmOffsetFactor: () => {
    const ecmOn = ecmEnabled ? (subsystems.ecm?.health ?? 100) / 100 : 0;
    const chaffBoost = chaffClouds.length > 0 ? 0.35 : 0;
    return Math.min(1, ecmOn * 0.45 + chaffBoost);
  },
  canCiwsFire: () => ciwsEnabled && ciwsRounds > 0 && (subsystems.ciws?.health ?? 100) > 5,
  onCiwsFire: (targetPos) => {
    ciwsRounds = Math.max(0, ciwsRounds - 30);
    const mount = defender.getObjectByName("ciwsFore") ?? defender.getObjectByName("ciwsAft");
    const muzzle = mount
      ? mount.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.95, 0))
      : defender.position.clone().add(new THREE.Vector3(2, 6.2, 0));
    if (mount) {
      aimLocal(mount, targetPos, 0.08, THREE.MathUtils.degToRad(90), THREE.MathUtils.degToRad(65));
    }
    createCiwsTracer(scene, targetPos, muzzle, 140, {
      color: 0xffe48a,
      streaks: 6,
      spread: 1.8,
      muzzleFx: true,
    });
    tacticalAudioBus.playSfx("ciws-burst");
  },
  onCiwsAirburst: (pos) => {
    createCiwsAirburst(scene, pos);
  },
  onOceanSplash: addOceanSplash,
  onExplosion: (pos) => {
    createExplosion(pos);
  },
  onEmitGpuParticles: (worldPos, kind, count, energy) => {
    if (gpuParticlesEnabled) {
      webGpuUltraResult?.particles?.emit({
        kind,
        position: worldPos,
        count,
        energy,
        seed: elapsed * 33.1 + worldPos.x * 0.19,
      });
    }
  },
  onSubmunitionImpact: (event) => {
    if (!event.hitShip) return;
    hullIntegrity = Math.max(0, hullIntegrity - event.hullDamage);
    // Create compact physical micro-breaches selectively so maxBreaches isn't overwhelmed.
    if (clusterMunitionRuntime.getTotalImpacts() % 4 === 1) {
      defenderDamageController.recordImpact(event.localPoint, event.kind === "efp" ? 32 : 22, {
        isLocal: true,
        spawnParticles: true,
        isMicro: true,
      });
    }
    // Mission-kill: heavy topside subsystem stripping across radars, fire-control, CIWS, ECM & launchers!
    const targetSub = TOPSIDE_CLUSTER_SUBSYSTEMS[clusterSubsystemsHitCount % TOPSIDE_CLUSTER_SUBSYSTEMS.length];
    clusterSubsystemsHitCount++;
    const dmgAmount = event.kind === "anti-radar" ? 26 : 16;
    const before = subsystems[targetSub].health;
    subsystems[targetSub].health = Math.max(0, before - dmgAmount);
    if (targetSub === "primaryRadar" && activeShip.fixedSensorFaces) {
      damageFixedSensorFace((clusterSubsystemsHitCount * Math.PI) / 2, dmgAmount * 0.9);
    }
    if (targetSub === "aftLauncher" || targetSub === "forwardLauncher") {
      if (activeShip.launcher.kind === "mk41") {
        applyVlsBankDamage(targetSub === "aftLauncher" ? "AFT" : "FWD", subsystems[targetSub].health / 100);
      }
    }
    updateSubsystemPanel();
    updateShipStatus();
  },
  onLog: (msg) => log(msg),
});
const speculativeDemoMode = new URLSearchParams(location.search).get("speculativeDemo") === "1";
const flashveilDazzleOverlay = document.createElement("div");
flashveilDazzleOverlay.id = "flashveilDazzleOverlay";
flashveilDazzleOverlay.style.cssText =
  "position:fixed;inset:0;pointer-events:none;z-index:900;opacity:0;background:radial-gradient(circle at 50% 44%,rgba(255,255,255,0.98) 0%,rgba(235,248,255,0.72) 42%,rgba(190,225,255,0.22) 100%);transition:opacity 45ms linear;";
document.body.appendChild(flashveilDazzleOverlay);
let speculativeCiwsBlindLogged = false;
let speculativeDemoAutoFireArmed = false;
let speculativeDemoWaveSpawned = false;
const speculativeRuntime = createSpeculativeWeaponsRuntime({
  scene,
  onLog: (msg) => log(msg),
  onEmitGpuParticles: (worldPos, kind, count, energy, velocityBias) => {
    if (gpuParticlesEnabled) {
      webGpuUltraResult?.particles?.emit({
        kind,
        position: worldPos,
        velocity: velocityBias,
        count,
        energy,
        seed: elapsed * 37.3 + worldPos.x * 0.21 + worldPos.z * 0.17,
      });
    }
  },
  onInjectChaffCloud: (position, velocity, rcs) => {
    const group = createChaffVisual(0xd9e6f2);
    group.position.copy(position);
    group.scale.setScalar(2.4);
    scene.add(group);
    chaffClouds.push({
      mesh: group,
      position: group.position,
      velocity,
      age: 0,
      rcs,
      initialRcs: rcs,
      source: null,
      side: "threat",
      serial: ++chaffSerial,
    });
  },
  onSpawnFollowUpWave: (count, threatType, center) => {
    if (speculativeDemoWaveSpawned) return;
    speculativeDemoWaveSpawned = true;
    const type = threatType as EnemyType;
    for (let idx = 0; idx < count; idx++) {
      const lateralOffset = count === 1 ? 0 : (idx - (count - 1) * 0.5) * 26;
      const pos = new THREE.Vector3(center.x + lateralOffset, 4.2, center.z - Math.abs(lateralOffset) * 0.2);
      addMissile(pos, type, 0);
    }
    selectedTargetId = missiles.length;
    if (speculativeDemoMode) {
      autoFire = true;
      speculativeDemoAutoFireArmed = false;
      nextSamLaunch = elapsed + 0.1;
    }
    log(`FOLLOW-UP STRIKE WAVE / ${count} x ${type} ENTERING FLASHVEIL METALLIC DUST CORRIDOR`);
  },
  onSplash: (pos) => addOceanSplash(pos, 1.0),
});
function makeMk10State(
  name: "AFT" | "FORWARD",
  model: THREE.Group,
  stowAzimuth: number,
): Mk10LauncherState {
  const rounds = (model.userData.arms as THREE.Group[]).map(
    (arm) => arm.getObjectByName("readyRound") as THREE.Group,
  );
  rounds.forEach((round) => {
    round.userData.homePosition = round.position.clone();
    round.userData.homeScale = round.scale.clone();
  });
  return {
    name,
    model,
    stowAzimuth,
    phase: "ready",
    phaseSince: 0,
    pending: null,
    azimuth: stowAzimuth,
    elevation: 0,
    railIndex: 0,
    reloadRail: 0,
    rounds,
  };
}
let mk10Launchers: Mk10LauncherState[] = [
    makeMk10State("AFT", defender.userData.launcher, 0),
    makeMk10State("FORWARD", defender.userData.forwardLauncher, 0),
  ],
  vlsCells: VlsCellState[] = [];
const vlsBanks: Record<"FWD" | "AFT", VlsBankState> = {
  FWD: {
    lastLaunchAt: -Infinity,
    lastCellIndex: -1,
    minimumObservedGap: Infinity,
    launchHistory: [],
    damageCenters: [],
    trappedRounds: 0,
  },
  AFT: {
    lastLaunchAt: -Infinity,
    lastCellIndex: -1,
    minimumObservedGap: Infinity,
    launchHistory: [],
    damageCenters: [],
    trappedRounds: 0,
  },
};
const subsystemList: SubsystemState[] = [
  {
    id: "primaryRadar",
    label: activeShip.subsystemLabels.primaryRadar,
    health: 100,
    position: activeShip.subsystemPositions.primaryRadar.clone(),
  },
  {
    id: "secondaryRadar",
    label: activeShip.subsystemLabels.secondaryRadar,
    health: 100,
    position: activeShip.subsystemPositions.secondaryRadar.clone(),
  },
  {
    id: "fireControl",
    label: activeShip.subsystemLabels.fireControl,
    health: 100,
    position: activeShip.subsystemPositions.fireControl.clone(),
  },
  {
    id: "aftLauncher",
    label: activeShip.subsystemLabels.aftLauncher,
    health: 100,
    position: activeShip.subsystemPositions.aftLauncher.clone(),
  },
  {
    id: "forwardLauncher",
    label: activeShip.subsystemLabels.forwardLauncher,
    health: 100,
    position: activeShip.subsystemPositions.forwardLauncher.clone(),
  },
  {
    id: "ciws",
    label: activeShip.subsystemLabels.ciws,
    health: 100,
    position: activeShip.subsystemPositions.ciws.clone(),
  },
  {
    id: "ecm",
    label: activeShip.subsystemLabels.ecm,
    health: 100,
    position: activeShip.subsystemPositions.ecm.clone(),
  },
  {
    id: "srboc",
    label: activeShip.subsystemLabels.srboc,
    health: 100,
    position: activeShip.subsystemPositions.srboc.clone(),
  },
  {
    id: "propulsion",
    label: activeShip.subsystemLabels.propulsion,
    health: 100,
    position: activeShip.subsystemPositions.propulsion.clone(),
  },
];
const subsystems = Object.fromEntries(
  subsystemList.map((system) => [system.id, system]),
) as Record<SubsystemId, SubsystemState>;
function subsystemHealth(id: SubsystemId) {
  return subsystems[id].health / 100;
}
function fixedSensorFaceHealth() {
  return defender.userData.fixedSensorFaceHealth as number[] | undefined;
}
function fixedSensorAspectHealth(worldBearing: number) {
  const config = activeShip.fixedSensorFaces,
    health = fixedSensorFaceHealth();
  if (!config || !health) return 1;
  return sensorFaceAspectHealth(
    config,
    health,
    worldBearingToLocal(
      worldBearing,
      defender.getWorldQuaternion(new THREE.Quaternion()),
    ),
  );
}
function damageFixedSensorFace(localBearing: number, amount: number) {
  const config = activeShip.fixedSensorFaces,
    health = fixedSensorFaceHealth();
  if (!config || !health) return -1;
  const result = damageSensorFace(config, health, localBearing, amount);
  log(
    `${config.sensorName} ${result.label} FACE DAMAGE / ${Math.round(result.before * 100)} -> ${Math.round(result.after * 100)}`,
  );
  return result.index;
}
const missiles: Missile[] = [];
let enemyPlatform: EnemyPlatformInstance | null = null;
// S05: Registry of all compiled Red surface ships keyed by scenario entity ID.
const enemyPlatformsById = new Map<string, EnemyPlatformInstance>();
const refreshPlanarExclusions = () => {
  const excluded: THREE.Object3D[] = [...highQualityEnvironment.cloudObjects];
  if (defender?.userData?.epicDetail instanceof THREE.Object3D) excluded.push(defender.userData.epicDetail);
  if (enemyPlatform?.model?.userData?.epicDetail instanceof THREE.Object3D) excluded.push(enemyPlatform.model.userData.epicDetail);
  if (fleetIntegration) {
    for (const s of fleetIntegration.force.ships.values()) {
      if (s.model?.userData?.epicDetail instanceof THREE.Object3D && !excluded.includes(s.model.userData.epicDetail)) {
        excluded.push(s.model.userData.epicDetail);
      }
    }
  }
  ocean.setPlanarExcludedObjects(excluded);
  ocean.setPlanarExclusionCollector((out) => {
    const camPos = camera.position;
    if (fleetIntegration) {
      for (const s of fleetIntegration.force.ships.values()) {
        const m = s.model;
        if (!m) continue;
        const dSq = camPos.distanceToSquared(m.position);
        if (dSq > 220 * 220 && m.userData?.highDetail instanceof THREE.Object3D) {
          out.push(m.userData.highDetail);
        }
      }
    }
    if (enemyPlatform?.model) {
      const m = enemyPlatform.model;
      if (camPos.distanceToSquared(m.position) > 220 * 220 && m.userData?.highDetail instanceof THREE.Object3D) {
        out.push(m.userData.highDetail);
      }
    }
    for (let i = 0; i < airCombat.aircraft.length; i++) {
      const a = airCombat.aircraft[i];
      if (a.model && a.position.y > 35) out.push(a.model);
    }
    for (let i = 0; i < missiles.length; i++) {
      const ms = missiles[i];
      if (ms.mesh && ms.mesh.position.y > 40) out.push(ms.mesh);
    }
  });
};
type PlatformFirePlan = {
  platform: EnemyPlatformInstance;
  threat: EnemyType;
  authorizedWeapons: number;
  committedWeapons: number;
  requestedInterval: number;
  wave: number;
  assessmentReadyAt: number;
  assessmentPending: boolean;
  lastAssessment: {
    resolvedWeapons: number;
    actualHits: number;
    assessedHitCredit: number;
    observationTrackQuality: number;
    hitCreditFactor: number;
  } | null;
  completed: boolean;
  reinforcements: { availableAt: number; count: number }[];
};
let platformFirePlan: PlatformFirePlan | null = null;
const surfaceStrikeMissiles: SurfaceStrikeMissile[] = [];
let initialLoadout = initialSurfaceLoadout(activeShip);
const surfaceLaunchQueue: {
  hardpoint: ModelWeaponHardpoint;
  launchAt: number;
  commandPoint: THREE.Vector3;
  commandVelocity: THREE.Vector3;
  routeOffset: THREE.Vector3;
  plannedArrivalAt: number;
}[] = [];
let surfaceHardpointState = new Map<string, "ready" | "reserved" | "fired">(),
  surfaceStrikeAmmo = initialLoadout.surfaceStrike,
  nextSurfaceLaunch = 0,
  nextSurfaceDecision = 0,
  autoSurfaceStrike = true,
  opforRadarEnabled = true,
  surfaceHits = 0,
  surfaceHardKills = 0,
  surfaceSoftKills = 0,
  surfacePointDefenseKills = 0,
  surfaceMisses = 0,
  surfaceProgressiveDamage = 0,
  nextSurfaceAssessment = 0,
  surfaceStrikeWave = 0,
  surfaceRequiredHits = 0,
  surfacePlanningLeakProbability = 0,
  surfaceTrackId = 0,
  surfaceTrackHorizonLimited: boolean | null = null,
  surfaceTrackStableTime = 0,
  surfaceEsmNextScan = 0,
  surfaceEsmCue = {
    id: -1,
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    quality: 0,
    uncertainty: Infinity,
    age: Infinity,
    valid: false,
    horizonLimited: true,
  },
  surfaceFireControlReadyAt = Infinity,
  surfaceFireControlReadyLogged = false;
const interceptors: Interceptor[] = [];
const airDefenseTargets = new Map<string, DefenseTarget>();
const airDefenseHardKills = new Set<string>();
const engagements = new Map<EngagementSourceId, EngagementRecord>();
const defenseTargets = new DefenseTargetRegistry<DefenseTarget>();
defenseTargets.register(
  indexedDefenseTargetSource(
    "surface-threats",
    missiles,
    (target) =>
      elapsed >= target.launchAt &&
      target.phase !== "destroyed" &&
      (!target.platformLaunch || target.platformLaunch.released),
  ),
);
defenseTargets.register(
  mappedDefenseTargetSource(
    "air-combat",
    airDefenseTargets,
    (target) => target.phase !== "destroyed",
  ),
);

function defenseTargetForSource(sourceId: number | string) {
  return defenseTargets.get(sourceId);
}

function defenseSourceForTarget(target: DefenseTarget) {
  const sourceId = defenseTargets.idFor(target);
  if (sourceId === undefined) throw new Error("Unregistered defense target");
  return sourceId;
}

function defenseSourceSeed(sourceId: number | string) {
  return sourceSeed(sourceId);
}

function allDefenseTargets() {
  return defenseTargets.values();
}

function synchronizeAirDefenseTargets() {
  const activeIds = new Set<string>();
  const context = airScenarioContext();
  for (const contact of collectShipDefenseContacts(
    context.targets ?? [context.blueShip],
    (defender) => airCombat.shipDefenseContacts(defender),
  )) {
    activeIds.add(contact.entity.id);
    let target = airDefenseTargets.get(contact.entity.id);
    if (!target) {
      const selection = new THREE.Mesh(
        new THREE.RingGeometry(2.4, 3, 24),
        new THREE.MeshBasicMaterial({
          color: 0xff7f63,
          transparent: true,
          opacity: 0.72,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      selection.rotation.x = -Math.PI / 2;
      selection.visible = false;
      contact.model.add(selection);
      contact.model.userData.selection = selection;
      target = adaptTargetableEntity(contact.entity, contact.model, {
        phase: "inbound",
        threatType: contact.template,
        displayName: contact.name,
      });
      airDefenseTargets.set(contact.entity.id, target);
      log(
        `AIR THREAT REGISTERED / ${contact.name} / ${contact.entity.kind.toUpperCase()} / SHIP COMBAT SYSTEM INTAKE`,
      );
    }
    target.phase = contact.phase;
  }
  for (const [id, target] of airDefenseTargets) {
    if (activeIds.has(id) || target.phase === "destroyed") continue;
    target.phase = "destroyed";
    if (target.entity?.kind === "missile") target.mesh.visible = false;
  }
}

function resolveAirDefenseHit(target: DefenseTarget, damage: number) {
  if (!target.entity) return true;
  target.entity.applyDamage(damage, target.mesh.position.clone());
  if (!target.entity.alive) airDefenseHardKills.add(target.entity.id);
  return !target.entity.alive;
}
const illuminators: IlluminatorState[] = [
  { id: 1, azimuth: 0, target: null, lastTargetId: 0 },
  { id: 2, azimuth: 0, target: null, lastTargetId: 0 },
  { id: 3, azimuth: Math.PI, target: null, lastTargetId: 0 },
  { id: 4, azimuth: Math.PI, target: null, lastTargetId: 0 },
];
const combatPicture = new CombatPicture();
const surfacePicture = new CombatPicture();
function resetSurfaceStrikeLoadout() {
  surfaceHardpointState = new Map(
    shipSurfaceHardpoints(defender).map((hardpoint) => {
      if (hardpoint.cover) hardpoint.cover.visible = true;
      return [hardpoint.id, "ready" as const];
    }),
  );
  surfaceStrikeAmmo = Math.min(
    activeShip.surfaceStrike?.magazine ?? 0,
    surfaceHardpointState.size,
  );
  nextSurfaceLaunch = 0;
  nextSurfaceDecision = 0;
  surfaceTrackId = 0;
  surfaceTrackHorizonLimited = null;
  surfaceTrackStableTime = 0;
  surfaceEsmNextScan = 0;
  surfaceEsmCue.valid = false;
  surfaceEsmCue.age = Infinity;
  surfaceFireControlReadyAt = Infinity;
  surfaceFireControlReadyLogged = false;
  nextSurfaceAssessment = 0;
  surfaceStrikeWave = 0;
  surfaceRequiredHits = 0;
  surfacePlanningLeakProbability = 0;
}
resetSurfaceStrikeLoadout();
const radarCanvas = document.querySelector("#radar") as HTMLCanvasElement;
const radarName = document.querySelector("#radarName") as HTMLElement;
const tacticalRadar = new TacticalRadarDisplay({
  canvas: radarCanvas,
  title: radarName,
  status: document.querySelector<HTMLElement>("#radarStatus"),
  rangeButton: document.querySelector<HTMLButtonElement>("#radarRange"),
  orientationButton: document.querySelector<HTMLButtonElement>("#radarOrientation"),
  onTrackSelected: (trackId) => selectRadarTrackById(trackId),
});
let launcherCycle = 0;
const lastTrackClasses = new Map<number, string>(),
  lastAltitudeState = new Map<number, boolean>();
const explosions: Explosion[] = [];
const explodedTargets = new Set<DefenseTarget>();
const shipDamageEffects: ShipDamageEffect[] = [];
const boosterDebris: BoosterDebris[] = [];
const chaffClouds: ChaffCloud[] = [];
const srbocRoundsInFlight: SrbocRound[] = [];
const vlsLaunchEffects: VlsLaunchEffect[] = [];
let chaffSerial = 0;
let worldUnitsPerKm = DEFAULT_WORLD_UNITS_PER_KM;
function defensiveShotRequirement(missile: DefenseTarget, _quality: number) {
  const targetId = defenseSourceForTarget(missile);
  if (missile.entity?.kind === "aircraft") {
    const state = engagements.get(targetId);
    if (!state) return 1;
    if (state.pending > 0 || elapsed - state.lastResolution < 1.5) return 0;
    return state.shots < 2 ? 1 : 0;
  }
  const state = engagements.get(targetId);
  if (!state) return doctrine === "SINGLE" ? 1 : 2;
  if (doctrine === "SSLS") {
    if (state.shots < 2) return 2;
    if (state.pending > 0) return state.pending;
    if (elapsed - state.lastResolution < 1.2 || state.shots >= 4) return 0;
    return 1;
  }
  if (
    doctrine === "SINGLE" &&
    state.pending === 0 &&
    elapsed - state.lastResolution < 0.65
  )
    return 0;
  return doctrine === "SINGLE" ? 1 : 2;
}
function settleEngagement(
  interceptor: Interceptor,
  result: "hit" | "miss" | "cancel",
) {
  const state = settleInterceptorEngagement({
    userData: interceptor.mesh.userData,
    resolveOwner: (shipId) => fleetIntegration?.force.ships.get(shipId),
    resolveFallbackTargetId: () => defenseSourceForTarget(interceptor.target),
    settleFlagship: (targetId) => resolveShot(engagements, targetId, result, elapsed),
    result,
    time: elapsed,
  });
  if (!state) return;
  if (
    doctrine === "SSLS" &&
    result === "miss" &&
    state.shots >= 2 &&
    state.pending === 0 &&
    interceptor.target.phase !== "destroyed"
  )
    log(
      `DOCTRINE LOOK / TARGET ${defenseSourceForTarget(interceptor.target)} / ${state.misses} MISS`,
    );
}
function missileThreatScore(missile: DefenseTarget, track: Track) {
  const observation = adaptCombatTrack(track, missile);
  return threatScore(
    observation,
    missile.phase,
    observation.kind,
    defender.position,
    incomingProfiles[missile.threatType].threatPriority,
  );
}
function addMissile(
  pos: THREE.Vector3,
  threatType: EnemyType = DEFAULT_THREAT_ID,
  launchAt = 0,
  platformReservation?: PlatformLaunchReservation,
) {
  const profile = incomingProfiles[threatType],
    ordinal = missiles.length,
    aimOffset = new THREE.Vector3(
      Math.sin((ordinal + 1) * 2.399) * 2.8,
      0,
      Math.cos((ordinal + 1) * 1.73) * 1.2,
    ),
    g = getThreatDefinition(threatType).createModel();
  const attackModes = profile.terminalAttackModes;
  g.userData.terminalAttackMode = attackModes
    ? attackModes[ordinal % attackModes.length]
    : "standard";
  g.position.copy(pos);
  g.scale.setScalar(profile.modelScale);
  g.visible = launchAt <= 0;
  const selection = new THREE.Mesh(
    new THREE.TorusGeometry(profile.selectionRadius, 0.12, 8, 32),
    new THREE.MeshBasicMaterial({
      color: 0xffd45a,
      transparent: true,
      opacity: 0.9,
    }),
  );
  selection.rotation.x = Math.PI / 2;
  selection.visible = false;
  g.add(selection);
  g.userData.selection = selection;
  const history = [pos.clone()],
    path = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(history),
      new THREE.LineBasicMaterial({
        color: profile.pathColor,
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
      }),
    ),
    seekerLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([pos, pos]),
      new THREE.LineBasicMaterial({
        color: 0xff6a55,
        transparent: true,
        opacity: 0.46,
        blending: THREE.AdditiveBlending,
      }),
    );
  path.visible = g.visible;
  seekerLine.visible = false;
  g.userData.seekerLine = seekerLine;
  scene.add(g, path, seekerLine);
  const initialDirection = platformReservation
    ? reservationDirection(platformReservation)
    : defender.position.clone().sub(pos).setY(0).normalize();
  missiles.push({
    mesh: g,
    velocity: initialDirection.multiplyScalar(
      platformReservation?.weaponSlot.exitSpeed ?? profile.cruiseSpeed,
    ),
    phase: platformReservation ? "boost" : "inbound",
    age: 0,
    history,
    path,
    threatType,
    speedFactor: profile.cruiseSpeed,
    rcs: profile.radarCrossSection,
    launchAt,
    aimOffset,
    bank: 0,
    platformLaunch: platformReservation
      ? {
          reservation: platformReservation,
          released: false,
          releasedAt: null,
          takeoverLogged: false,
          commandPoint: platformReservation.platform.targetTrack.valid
            ? platformReservation.platform.targetTrack.position.clone()
            : defender.position.clone(),
          commandVelocity: platformReservation.platform.targetTrack.valid
            ? platformReservation.platform.targetTrack.velocity.clone()
            : new THREE.Vector3(),
          nextDatalink: launchAt,
          datalinkValid: platformReservation.platform.targetTrack.valid,
          lastDatalinkQuality: -1,
          terminalSeekerAcquired: false,
          plannedArrivalAt: null,
        }
      : undefined,
  });
}
function platformFirePlanWeapons(plan: PlatformFirePlan) {
  return missiles.filter(
    (missile) =>
      missile.platformLaunch?.reservation.platform === plan.platform &&
      missile.platformLaunch.reservation.firePlanWave !== undefined,
  );
}

function assessPlatformFirePlan(plan: PlatformFirePlan) {
  const doctrine = plan.platform.definition.weaponSlots.find((slot) =>
      slot.compatibleThreats.includes(plan.threat),
    )?.salvoDoctrine,
    weapons = platformFirePlanWeapons(plan),
    resolvedWeapons = weapons.filter(
      (missile) =>
        missile.platformLaunch?.released && missile.phase === "destroyed",
    ).length,
    actualHits = weapons.filter(
      (missile) => missile.mesh.userData.platformImpact === true,
    ).length,
    track = plan.platform.targetTrack,
    observationTrackQuality = track.valid
      ? track.source === "radar"
        ? track.quality
        : track.quality * 0.35
      : 0,
    hitCreditFactor = THREE.MathUtils.clamp(
      (doctrine?.hitReportReliability ?? 0.5) *
        THREE.MathUtils.lerp(0.55, 1, observationTrackQuality),
      0.15,
      0.98,
    );
  return {
    resolvedWeapons,
    actualHits,
    assessedHitCredit: actualHits * hitCreditFactor,
    observationTrackQuality,
    hitCreditFactor,
  };
}

function platformTargetingSolution(
  platform: EnemyPlatformInstance,
  slot: PlatformWeaponSlot,
) {
  const track = platform.targetTrack,
    passive = slot.passiveTargeting,
    passiveQualified =
      track.valid &&
      track.source === "esm" &&
      !!passive &&
      track.quality >= passive.minimumTrackQuality &&
      track.uncertainty <= passive.maximumUncertainty;
  return {
    qualified:
      track.valid &&
      (passiveQualified ||
        (track.source === "radar" &&
          track.quality >= slot.minimumTrackQuality)),
    passive: passiveQualified,
    minimumTrackQuality: passiveQualified
      ? passive!.minimumTrackQuality
      : slot.minimumTrackQuality,
    requiredAge: passiveQualified
      ? passive!.minimumTrackAge + passive!.fireControlDelay
      : slot.minimumTrackAge + slot.fireControlDelay,
  };
}

function commitPlatformFirePlanWave(
  plan: PlatformFirePlan,
  allowUnresolvedFireControl = false,
) {
  const slot = plan.platform.definition.weaponSlots.find((candidate) =>
      candidate.compatibleThreats.includes(plan.threat),
    ),
    doctrine = slot?.salvoDoctrine;
  if (!slot || !doctrine || plan.platform.destroyed || hullIntegrity <= 0)
    return false;
  const remainingAuthorization = Math.max(
    0,
    plan.authorizedWeapons - plan.committedWeapons,
  );
  if (remainingAuthorization <= 0) {
    plan.completed = plan.reinforcements.length === 0;
    return false;
  }
  const trackAge = plan.platform.weaponTrackAge.get(slot.id) ?? 0,
    targeting = platformTargetingSolution(plan.platform, slot),
    fireControlReady = targeting.qualified && trackAge >= targeting.requiredAge;
  if (!allowUnresolvedFireControl && !fireControlReady) return false;
  const plannedWeapons = platformFirePlanWeapons(plan),
    assessment = plan.lastAssessment ?? assessPlatformFirePlan(plan),
    inFlight = plannedWeapons.filter(
      (missile) => missile.phase !== "destroyed",
    ).length,
    readyHardpoints = plan.platform.slots.weaponHardpoints.filter(
      (hardpoint) =>
        hardpoint.slotId === slot.id &&
        plan.platform.hardpointState.get(hardpoint.id) === "ready",
    ).length,
    salvo = planSurfaceSalvo({
      availableWeapons: remainingAuthorization,
      availableHardpoints: readyHardpoints,
      weaponsInFlight: inFlight,
      maximumWeaponsInFlight: doctrine.maximumWeaponsInFlight,
      maximumSalvoSize: doctrine.maximumSalvoSize,
      minimumSalvoSize: doctrine.minimumSalvoSize,
      expectedLeakProbability: doctrine.expectedLeakProbability,
      targetHullEstimate: doctrine.targetHullEstimate,
      weaponDamage: getThreatDefinition(plan.threat).profile.damage,
      assessedHits: assessment.assessedHitCredit,
      resolvedWeapons: assessment.resolvedWeapons,
      trackQuality: assessment.observationTrackQuality,
    });
  if (salvo.count <= 0) {
    plan.completed = true;
    log(
      `${plan.platform.definition.name} BDA / FIRE PLAN COMPLETE / HIT CREDIT ${assessment.assessedHitCredit.toFixed(2)} / ${assessment.resolvedWeapons} WEAPONS RESOLVED / TQ ${Math.round(assessment.observationTrackQuality * 100)}% / ${plan.authorizedWeapons - plan.committedWeapons} WEAPONS UNCOMMITTED`,
    );
    return false;
  }
  const wave = plan.wave + 1,
    reservations = reservePlatformLaunches(
      plan.platform,
      plan.threat,
      salvo.count,
      elapsed,
      plan.requestedInterval,
    );
  for (const [ordinal, reservation] of reservations.entries()) {
    reservation.firePlanWave = wave;
    reservation.firePlanOrdinal = ordinal;
    addMissile(
      reservationOrigin(reservation),
      plan.threat,
      reservation.launchAt,
      reservation,
    );
  }
  plan.wave = wave;
  plan.committedWeapons += reservations.length;
  plan.assessmentPending = false;
  plan.lastAssessment = null;
  plan.completed = reservations.length === 0;
  log(
    `${plan.platform.definition.name} SURFACE OODA / WAVE ${wave} / ${reservations.length} x ${plan.threat} / ${salvo.requiredHits} HITS REQUIRED / PLEAK ${Math.round(salvo.planningLeakProbability * 100)}% / AUTH ${plan.committedWeapons}/${plan.authorizedWeapons}`,
  );
  return reservations.length > 0;
}

function updatePlatformFirePlan() {
  const plan = platformFirePlan;
  if (!plan || plan.platform.destroyed || hullIntegrity <= 0) return;
  for (let index = plan.reinforcements.length - 1; index >= 0; index--) {
    const reinforcement = plan.reinforcements[index];
    if (elapsed < reinforcement.availableAt) continue;
    plan.reinforcements.splice(index, 1);
    plan.authorizedWeapons = Math.min(
      plan.platform.slots.weaponHardpoints.length,
      plan.authorizedWeapons + reinforcement.count,
    );
    plan.completed = false;
    log(
      `${plan.platform.definition.name} FIRE PLAN / ${reinforcement.count} ADDITIONAL WEAPONS AUTHORIZED / TOTAL ${plan.authorizedWeapons}`,
    );
  }
  const currentWave = platformFirePlanWeapons(plan).filter(
    (missile) => missile.platformLaunch?.reservation.firePlanWave === plan.wave,
  );
  if (currentWave.some((missile) => missile.phase !== "destroyed")) return;
  const slot = plan.platform.definition.weaponSlots.find((candidate) =>
      candidate.compatibleThreats.includes(plan.threat),
    ),
    doctrine = slot?.salvoDoctrine;
  if (!doctrine || plan.completed) return;
  if (!plan.assessmentPending) {
    plan.assessmentPending = true;
    plan.assessmentReadyAt = elapsed + doctrine.assessmentDelay;
    log(
      `${plan.platform.definition.name} DOCTRINE LOOK / WAVE ${plan.wave} / BDA ${doctrine.assessmentDelay.toFixed(1)}s`,
    );
    return;
  }
  if (elapsed >= plan.assessmentReadyAt) {
    if (!plan.lastAssessment) {
      plan.lastAssessment = assessPlatformFirePlan(plan);
      log(
        `${plan.platform.definition.name} BDA REPORT / HIT CREDIT ${plan.lastAssessment.assessedHitCredit.toFixed(2)} / ${plan.lastAssessment.resolvedWeapons} WEAPONS RESOLVED / TQ ${Math.round(plan.lastAssessment.observationTrackQuality * 100)}%`,
      );
    }
    commitPlatformFirePlanWave(plan);
  }
}

function launchInterceptor(
  target: DefenseTarget,
  weapon: WeaponType,
  launcherLabel: string,
  launchPoint: string,
  origin: THREE.Vector3,
  railDirection: THREE.Vector3,
  launchShip?: ShipCombatantInstance,
  launchTrack?: ShipTrackEstimate,
  launchLocalTrackId?: string,
) {
  const misfire = failureRuntime.rollInstantFailure(
    launchShip?.id ?? activeShip.hullNumber,
    "misfire",
    elapsed,
    `${launcherLabel} ${weapon}`,
  );
  const er = weapon === "SM-2ER",
    sm2 = weapon === "SM-2MR" || er,
    g = createShipInterceptorModel(weapon);
  const flame = new THREE.PointLight(sm2 ? 0x8fdfff : 0x6cdcff, 7, 28);
  flame.position.y = -8;
  g.add(flame);
  const trail = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, -5, 0),
      new THREE.Vector3(0, -18, 0),
    ]),
    new THREE.LineBasicMaterial({
      color: 0x8fe9ff,
      transparent: true,
      opacity: 0.8,
    }),
  );
  g.add(trail);
  const seeker = new THREE.Mesh(
    new THREE.ConeGeometry(sm2 ? 5 : 7, sm2 ? 22 : 30, 20, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0x65e4ff,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );
  seeker.position.y = 15;
  seeker.visible = false;
  g.add(seeker);
  g.userData.seeker = seeker;
  g.position.copy(origin);
  setMissileAttitude(g, railDirection, "+Y", 0);
  const illuminationBeam = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]),
    new THREE.LineBasicMaterial({
      color: 0xffd66b,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  illuminationBeam.visible = false;
  const history = [g.position.clone()],
    guidancePath = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(history),
      new THREE.LineBasicMaterial({
        color: sm2 ? 0x9deaff : 0x71d6ff,
        transparent: true,
        opacity: 0.5,
        blending: THREE.AdditiveBlending,
      }),
    ),
    track = launchShip ? undefined : combatPicture.trackForTarget(defenseSourceForTarget(target)),
    salvoLeader = interceptors.find(
      (i) => i.mesh.visible && i.target === target,
    ),
    commandPoint = (
      salvoLeader?.commandPoint ??
      launchTrack?.position ?? track?.position ??
      target.mesh.position
    ).clone(),
    commandVelocity = (
      salvoLeader?.commandVelocity ??
      launchTrack?.velocity ?? track?.velocity ??
      target.velocity
    ).clone(),
    nextDatalink = salvoLeader?.nextDatalink ?? elapsed + 0.35;
  scene.add(g, illuminationBeam, guidancePath);
  const interceptor = {
    mesh: g,
    target,
    age: 0,
    weapon,
    velocity: railDirection.clone().multiplyScalar(9),
    distanceTraveled: 0,
    history,
    guidancePath,
    commandPoint,
    commandVelocity,
    nextDatalink,
    datalinkValid: salvoLeader?.datalinkValid ?? !!(launchTrack ?? track),
    illuminated: false,
    illuminationBeam,
  } as Interceptor;
  g.userData.launchSerial = interceptors.length + 1;
  attachInterceptorLaunchMetadata(g.userData, {
    launchShipId: launchShip?.id,
    launchLocalTrackId: launchLocalTrackId ?? launchTrack?.targetId,
  });
  g.userData.departureOrigin = origin.clone();
  g.userData.departureShipDistance = launchShip ? origin.distanceTo(launchShip.position) : origin.distanceTo(defender.position);
  g.userData.launcherLabel = launcherLabel;
  g.userData.launchPoint = launchPoint;
  interceptors.push(interceptor);
  if (misfire) {
    flame.visible = false;
    g.userData.misfired = true;
    interceptor.datalinkValid = false;
    interceptor.velocity.multiplyScalar(0.15);
    interceptor.age = 999;
    log(`FAILURE / ${misfire.detail}`);
    return interceptor;
  }
  const launchRange =
    target.mesh.position.distanceTo(launchShip?.position ?? defender.position) / worldUnitsPerKm;
  log(
    `${weapon} ${launcherLabel} LAUNCH / ${launchPoint} / ${launchRange.toFixed(1)} km / TRACK ${Math.round((track?.quality ?? 0) * 100)}% / ${doctrine}`,
  );
  // R13: Emit unified weapon-launch facts for ship-launched SAMs as well as air launches.
  const launchSide = launchShip?.side === "red" ? "red" : "blue";
  const launchPlatformId = launchShip?.id ?? fleetIntegration?.flagshipId ?? activeShip.hullNumber;
  const defenseTargetKey = String(defenseSourceForTarget(target));
  activeObjectiveRuntime?.recordLaunch({
    time: elapsed,
    side: launchSide,
    platformId: launchPlatformId,
    weaponId: weapon,
    targetTrackId: launchLocalTrackId ?? defenseTargetKey,
  });
  observeScenarioGuidance({
    type: "weapon-launch",
    side: launchSide,
    platformId: launchPlatformId,
    launchId: `sam-${launchPlatformId}-${elapsed.toFixed(2)}-${defenseTargetKey}`,
    weaponId: weapon,
    launcherId: launcherLabel,
    targetTrackId: launchLocalTrackId ?? defenseTargetKey,
    releaseSource: "ship-launcher",
    physicalRelease: true,
  });
  return interceptor;
}
function changeAmmo(weapon: WeaponType, amount: number) {
  if (weapon === "RIM-67") ammo += amount;
  else if (weapon === "SM-2MR") sm2Ammo += amount;
  else if (weapon === "RIM-165") rim165Ammo += amount;
  else sm2erAmmo += amount;
  ammoEl.textContent = `RIM ${ammo} / MR ${sm2Ammo} / ER ${sm2erAmmo} / RCS ${rim165Ammo}`;
}
function pendingLauncherRequests() {
  return activeShip.launcher.kind === "mk10"
    ? mk10Launchers
        .filter((launcher) => launcher.pending)
        .map((launcher) => launcher.pending!)
    : vlsCells.filter((cell) => cell.pending).map((cell) => cell.pending!);
}
function launcherHealth(launcher: Mk10LauncherState) {
  return subsystemHealth(
    launcher.name === "AFT" ? "aftLauncher" : "forwardLauncher",
  );
}
function vlsCellDistance(a: number, b: number) {
  return activeShip.launcher.kind === "mk41"
    ? calculateVlsCellDistance(a, b, activeShip.launcher.columns)
    : Number.POSITIVE_INFINITY;
}
function changeVlsCellAmmo(cell: VlsCellState, amount: number) {
  if (cell.loadout === "SM-2MR") changeAmmo("SM-2MR", amount);
  else if (cell.loadout === "SM-2ER") changeAmmo("SM-2ER", amount);
  else if (cell.loadout === "RIM-165") changeAmmo("RIM-165", amount);
}
function applyVlsBankDamage(bankName: VlsCellState["bank"], health: number) {
  if (activeShip.launcher.kind !== "mk41") return;
  applyVlsDamageIsolation({
    config: activeShip.launcher,
    cells: vlsCells,
    banks: vlsBanks,
    bank: bankName,
    health,
    elapsed,
    desiredDisabled: desiredDisabledCells,
    cellDistance: vlsCellDistance,
    removeAmmo: (cell) => changeVlsCellAmmo(cell, -1),
    cancel: cancelAuthorizedLaunch,
    log,
  });
}
function reserveInterceptorLauncher(target: DefenseTarget, weapon: WeaponType) {
  const result = reserveLauncherResource({
    config: activeShip.launcher,
    mk10Launchers,
    vlsCells,
    vlsBanks,
    request: { target, weapon },
    elapsed,
    cycle: launcherCycle,
    health: (bank) =>
      subsystemHealth(bank === "FWD" ? "forwardLauncher" : "aftLauncher"),
    targetId: defenseSourceForTarget(target),
    cellDistance: vlsCellDistance,
    log,
  });
  launcherCycle = result.cycle;
  return result.accepted;
}
function queueInterceptorLaunch(target: DefenseTarget, weapon: WeaponType) {
  const targetId = defenseSourceForTarget(target);
  return !!authorizeLaunch(engagements, targetId, () =>
    reserveInterceptorLauncher(target, weapon),
  );
}
function cancelAuthorizedLaunch(request: LauncherRequest) {
  resolveShot(
    engagements,
    defenseSourceForTarget(request.target),
    "cancel",
    elapsed,
  );
}
function updateMk10Launchers(dt: number) {
  if (activeShip.launcher.kind !== "mk10") return;
  updateMk10LauncherRuntime({
    config: activeShip.launcher,
    launchers: mk10Launchers,
    elapsed,
    dt,
    health: launcherHealth,
    trackPosition: (request) => {
      const target = request.target;
      if (target.phase === "destroyed" || target.entity?.alive === false)
        return null;
      const track = combatPicture.trackForTarget(defenseSourceForTarget(target));
      return track && track.age < 2.2 ? track.position : null;
    },
    worldToLocal: (position) => defender.worldToLocal(position),
    returnAmmo: (request) => changeAmmo(request.weapon, 1),
    cancel: cancelAuthorizedLaunch,
    launch: (request, launcherLabel, launchPoint, origin, direction) =>
      launchInterceptor(
        request.target,
        request.weapon,
        launcherLabel,
        launchPoint,
        origin,
        direction,
      ),
    launchEffect: (origin, direction, kind) => createVlsLaunchEffect(origin, direction, kind ?? "mk10-rail"),
    log,
  });
}
function resetMk10Launchers() {
  resetMk10LauncherRuntime(mk10Launchers);
}
function configureVlsLoadout(requestedMr: number, requestedEr: number, requestedRcs = 0) {
  if (activeShip.launcher.kind !== "mk41") return { mr: 0, er: 0, rcs: 0, other: 0 };
  const capacity = vlsCells.length,
    allocation = allocateVlsLoadout(capacity, requestedMr, requestedEr, requestedRcs),
    order = vlsLoadOrder(vlsCells, activeShip.launcher);
  vlsCells.forEach((cell) => (cell.loadout = "OTHER"));
  let mrAssigned = 0,
    erAssigned = 0,
    rcsAssigned = 0;
  for (const cell of order) {
    if (mrAssigned < allocation.mr &&
      (erAssigned >= allocation.er || mrAssigned / Math.max(1, allocation.mr) <= erAssigned / Math.max(1, allocation.er)) &&
      (rcsAssigned >= allocation.rcs || mrAssigned / Math.max(1, allocation.mr) <= rcsAssigned / Math.max(1, allocation.rcs))) {
      cell.loadout = "SM-2MR";
      mrAssigned++;
    } else if (erAssigned < allocation.er &&
      (rcsAssigned >= allocation.rcs || erAssigned / Math.max(1, allocation.er) <= rcsAssigned / Math.max(1, allocation.rcs))) {
      cell.loadout = "SM-2ER";
      erAssigned++;
    } else if (rcsAssigned < allocation.rcs) {
      cell.loadout = "RIM-165";
      rcsAssigned++;
    }
    if (mrAssigned >= allocation.mr && erAssigned >= allocation.er && rcsAssigned >= allocation.rcs) break;
  }
  return {
    mr: mrAssigned,
    er: erAssigned,
    rcs: rcsAssigned,
    other: capacity - mrAssigned - erAssigned - rcsAssigned,
  };
}
function resetVlsCells() {
  resetVlsRuntime(vlsCells, vlsBanks);
}
let launchEffectCount = 0;
function createVlsLaunchEffect(
  origin: THREE.Vector3,
  departureDirection?: THREE.Vector3,
  kind: LaunchEffectKind = "mk41-vls",
) {
  launchEffectCount++;
  telemetryBridge.set("launchEffectsSpawned", String(launchEffectCount));
  launchEffects.spawn({
    kind,
    origin,
    direction: departureDirection,
  });
}
function disposeObject3D(root: THREE.Object3D | null | undefined) {
  if (!root) return;
  root.traverse((object) => {
    const geometry = (object as { geometry?: THREE.BufferGeometry }).geometry;
    if (geometry && typeof geometry.dispose === "function") geometry.dispose();
    const material = (object as { material?: THREE.Material | THREE.Material[] }).material;
    if (Array.isArray(material)) {
      material.forEach((mat) => mat?.dispose?.());
    } else if (material && typeof material.dispose === "function") {
      material.dispose();
    }
  });
}
function retireInterceptor(interceptor: Interceptor) {
  interceptor.mesh.visible = false;
  interceptor.illuminationBeam.visible = false;
  if (interceptor.mesh.userData.disposed) return;
  interceptor.mesh.userData.disposed = true;
  scene.remove(interceptor.mesh, interceptor.illuminationBeam, interceptor.guidancePath);
  disposeObject3D(interceptor.mesh);
  disposeObject3D(interceptor.illuminationBeam);
  disposeObject3D(interceptor.guidancePath);
}
function updateVlsLaunchEffects(dt: number) {
  launchEffects.update(dt);
}
function updateVlsCells(dt: number) {
  if (activeShip.launcher.kind !== "mk41") return;
  updateVlsRuntime({
    config: activeShip.launcher,
    cells: vlsCells,
    banks: vlsBanks,
    elapsed,
    dt,
    health: (bank) => subsystemHealth(bank === "FWD" ? "forwardLauncher" : "aftLauncher"),
    shipQuaternion: () => defender.getWorldQuaternion(new THREE.Quaternion()),
    returnAmmo: (request) => changeAmmo(request.weapon, 1),
    cancel: cancelAuthorizedLaunch,
    launch: (request, launcherLabel, launchPoint, origin, direction) =>
      launchInterceptor(request.target, request.weapon, launcherLabel, launchPoint, origin, direction),
    launchEffect: createVlsLaunchEffect,
    log,
    report: ({ readyMr, readyEr, pendingMr, pendingEr, spent, disabledFwd, disabledAft, returning }) => {
  telemetryBridge.set("vlsFwdMinLaunchGap", Number.isFinite(
    vlsBanks.FWD.minimumObservedGap,
  )
    ? vlsBanks.FWD.minimumObservedGap.toFixed(2)
    : "");
  telemetryBridge.set("vlsAftMinLaunchGap", Number.isFinite(
    vlsBanks.AFT.minimumObservedGap,
  )
    ? vlsBanks.AFT.minimumObservedGap.toFixed(2)
    : "");
  telemetryBridge.set("vlsFwdLastCell", String(vlsBanks.FWD.lastCellIndex + 1 || ""));
  telemetryBridge.set("vlsAftLastCell", String(vlsBanks.AFT.lastCellIndex + 1 || ""));
  telemetryBridge.set("vlsFwdLaunchHistory", vlsBanks.FWD.launchHistory.join(","));
  telemetryBridge.set("vlsAftLaunchHistory", vlsBanks.AFT.launchHistory.join(","));
  telemetryBridge.set("vlsMrReady", String(readyMr));
  telemetryBridge.set("vlsErReady", String(readyEr));
  telemetryBridge.set("vlsMrPending", String(pendingMr));
  telemetryBridge.set("vlsErPending", String(pendingEr));
  telemetryBridge.set("vlsMrAvailable", String(sm2Ammo));
  telemetryBridge.set("vlsErAvailable", String(sm2erAmmo));
  telemetryBridge.set("vlsOtherLoaded", String(
    vlsCells.filter((cell) => cell.loadout === "OTHER").length,
  ));
  telemetryBridge.set("vlsSpent", String(spent));
  telemetryBridge.set("vlsDisabledFwd", String(disabledFwd));
  telemetryBridge.set("vlsDisabledAft", String(disabledAft));
  telemetryBridge.set("vlsTrappedFwd", String(vlsBanks.FWD.trappedRounds));
  telemetryBridge.set("vlsTrappedAft", String(vlsBanks.AFT.trappedRounds));
  telemetryBridge.set("vlsReturning", String(returning));
    },
  });
}
function separateBooster(interceptor: Interceptor) {
  const booster = interceptor.mesh.userData.booster as THREE.Group | undefined;
  if (!booster || interceptor.mesh.userData.boosterSeparated) return;
  interceptor.mesh.userData.boosterSeparated = true;
  scene.attach(booster);
  const light = new THREE.PointLight(0xffb45b, 5, 18);
  light.position.copy(booster.position);
  scene.add(light);
  boosterDebris.push({
    mesh: booster,
    velocity: interceptor.velocity
      .clone()
      .multiplyScalar(0.62)
      .add(new THREE.Vector3(0, -1.4, 0)),
    spin: new THREE.Vector3(0.8, 0.35, 0.55),
    light,
    age: 0,
  });
  log(`${interceptor.weapon} BOOSTER SEPARATION`);
}
function updateBoosterDebris(dt: number) {
  for (let index = boosterDebris.length - 1; index >= 0; index--) {
    const debris = boosterDebris[index];
    debris.age += dt;
    debris.velocity.y -= 1.8 * dt;
    debris.mesh.position.addScaledVector(debris.velocity, dt);
    debris.mesh.rotation.x += debris.spin.x * dt;
    debris.mesh.rotation.y += debris.spin.y * dt;
    debris.mesh.rotation.z += debris.spin.z * dt;
    debris.light.position.copy(debris.mesh.position);
    debris.light.intensity = Math.max(0, 5 - debris.age * 4);
    if (debris.age > 5 || debris.mesh.position.y < -0.5) {
      scene.remove(debris.mesh, debris.light);
      disposeObject3D(debris.mesh);
      boosterDebris.splice(index, 1);
    }
  }
}
function createChaffVisual(color: number) {
  const group = new THREE.Group(),
    material = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
  for (let n = 0; n < 28; n++) {
    const flake = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 0.025, 0.42),
      material,
    );
    const seed = n * 2.399;
    flake.position.set(
      Math.sin(seed) * 1.8,
      Math.cos(seed * 1.37) * 0.8,
      Math.sin(seed * 0.73) * 1.8,
    );
    flake.rotation.set(seed, seed * 0.7, seed * 1.3);
    group.add(flake);
  }
  return group;
}
function deployChaff(source: Missile) {
  const group = createChaffVisual(0xffe8a8);
  group.position.copy(source.mesh.position);
  scene.add(group);
  const position = group.position,
    velocity = source.velocity
      .clone()
      .multiplyScalar(0.22)
      .add(new THREE.Vector3(0.18, 0.05, -0.12));
  chaffClouds.push({
    mesh: group,
    position,
    velocity,
    age: 0,
    rcs: 2.8,
    initialRcs: 2.8,
    source,
    side: "threat",
    serial: ++chaffSerial,
  });
  source.mesh.userData.chaffDeployed = true;
  webGpuUltraResult?.particles?.emit({
    kind: "chaff", position: group.position.clone(), velocity,
    count: 420, energy: 0.55, seed: chaffSerial * 19.7,
  });
  log(
    `${source.threatType} CHAFF DEPLOY / RCS 2.8 / ${chaffClouds.length} CLOUDS`,
  );
}
function deployPlatformDecoy(missile: SurfaceStrikeMissile) {
  const platform = missile.target;
  const softKill = platform.definition.survivability.softKill;
  const track = platform.incomingTracks.get(missile.id);
  const countermeasureHealth =
    (platform.subsystemHealth.get("countermeasures") ?? 100) / 100;
  const trackValid =
    !!track &&
    track.detectionLogged &&
    track.quality >=
      platform.definition.survivability.pointDefense.minimumTrackQuality &&
    elapsed - track.lastUpdate <=
      platform.definition.survivability.pointDefense.trackMemory;
  const observedPosition = trackValid ? track!.position : undefined;
  const range = observedPosition
    ? observedPosition.distanceTo(platform.model.position)
    : Infinity;
  if (
    !platformDecoysEnabled ||
    platform.destroyed ||
    countermeasureHealth <= 0.05 ||
    platform.decoyRounds <= 0 ||
    elapsed < platform.nextDecoy ||
    range > softKill.decoyDeployRange ||
    missile.mesh.userData.platformDecoyDeployed ||
    !trackValid
  )
    return false;
  const threatAxis = observedPosition!
    .clone()
    .sub(platform.model.position)
    .setY(0)
    .normalize();
  const beam = new THREE.Vector3(-threatAxis.z, 0, threatAxis.x).multiplyScalar(
    missile.id % 2 ? 1 : -1,
  );
  const group = createChaffVisual(0xffb58a);
  group.position
    .copy(platform.model.position)
    .addScaledVector(beam, 5.2)
    .add(new THREE.Vector3(0, 2.4, 0));
  scene.add(group);
  chaffClouds.push({
    mesh: group,
    position: group.position,
    velocity: platform.velocity
      .clone()
      .addScaledVector(beam, 0.42)
      .add(new THREE.Vector3(0, 0.08, 0)),
    age: 0,
    rcs: softKill.decoyRcs,
    initialRcs: softKill.decoyRcs,
    source: null,
    side: "platform",
    serial: ++chaffSerial,
  });
  platform.decoyRounds--;
  webGpuUltraResult?.particles?.emit({
    kind: "chaff", position: group.position.clone(), velocity: platform.velocity,
    count: 520, energy: 0.62, seed: chaffSerial * 23.1,
  });
  missile.mesh.userData.platformDecoyDeployed = true;
  platform.nextDecoy =
    elapsed + softKill.decoyCooldown / Math.max(0.3, countermeasureHealth);
  log(
    `${platform.definition.name} DECOY DEPLOY / ROUNDS ${platform.decoyRounds} / RCS ${softKill.decoyRcs.toFixed(1)}`,
  );
  return true;
}
function deployShipChaff(threat: Missile) {
  return deployShipChaffAt(threat.mesh.position);
}
function deployShipChaffAt(threatPosition: THREE.Vector3) {
  const health = subsystemHealth("srboc");
  if (
    !srbocEnabled ||
    health <= 0.05 ||
    srbocRounds <= 0 ||
    elapsed - lastSrboc < 4 / Math.max(0.3, health)
  )
    return false;
  const relative = threatPosition
      .clone()
      .sub(defender.position)
      .setY(0)
      .normalize(),
    offset = new THREE.Vector3(-relative.z, 0, relative.x).multiplyScalar(22),
    side = srbocRounds % 2 === 0 ? 1 : -1,
    srbocOrigins = (defender.userData.srbocOrigins as THREE.Vector3[] | undefined) ?? [],
    podLocal = srbocOrigins.length
      ? srbocOrigins[srbocRounds % srbocOrigins.length].clone()
      : new THREE.Vector3(-2.5, 5.8, side * 2.5),
    start = defender.localToWorld(podLocal),
    burst = defender.position
      .clone()
      .add(offset)
      .add(new THREE.Vector3(0, 8, 0)),
    control = start
      .clone()
      .lerp(burst, 0.5)
      .add(new THREE.Vector3(0, 15, 0)),
    mesh = new THREE.Group();
  const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.25, 1.6, 8),
      new THREE.MeshStandardMaterial({
        color: 0xdce4dc,
        emissive: 0x5b7f78,
        emissiveIntensity: 0.8,
        metalness: 0.48,
        roughness: 0.35,
      }),
    ),
    flare = new THREE.Mesh(
      new THREE.ConeGeometry(0.38, 2.2, 10, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x8ffff0,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    ),
    core = new THREE.Mesh(
      new THREE.SphereGeometry(0.42, 8, 6),
      new THREE.MeshBasicMaterial({
        color: 0xe5fff8,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    ),
    glow = new THREE.PointLight(0x9fffe8, 8, 28);
  flare.position.y = -1.65;
  core.position.y = -0.75;
  mesh.add(body, flare, core, glow);
  mesh.position.copy(start);
  const trail = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([start]),
    new THREE.LineBasicMaterial({
      color: 0xa8fff0,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
    }),
  );
  trail.userData.history = [start.clone()];
  scene.add(mesh, trail);
  srbocRoundsInFlight.push({
    mesh,
    trail,
    start,
    control,
    burst,
    burstVelocity: offset
      .clone()
      .normalize()
      .multiplyScalar(1.5)
      .add(new THREE.Vector3(-0.18, 0.03, 0.12)),
    age: 0,
    flightTime: 1.15 / Math.max(0.55, health),
  });
  srbocRounds--;
  lastSrboc = elapsed;
  log(
    `MK 36 SRBOC LAUNCH / ${srbocRounds} ROUNDS / HEALTH ${Math.round(health * 100)}%`,
  );
  return true;
}
function updateCountermeasures(dt: number) {
  for (let index = srbocRoundsInFlight.length - 1; index >= 0; index--) {
    const round = srbocRoundsInFlight[index];
    round.age += dt;
    const t = Math.min(1, round.age / round.flightTime),
      u = 1 - t,
      position = round.start
        .clone()
        .multiplyScalar(u * u)
        .add(round.control.clone().multiplyScalar(2 * u * t))
        .add(round.burst.clone().multiplyScalar(t * t)),
      tangent = round.control
        .clone()
        .sub(round.start)
        .multiplyScalar(2 * u)
        .add(
          round.burst
            .clone()
            .sub(round.control)
            .multiplyScalar(2 * t),
        )
        .normalize();
    round.mesh.position.copy(position);
    round.mesh.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      tangent,
    );
    const history = round.trail.userData.history as THREE.Vector3[];
    if (
      !history.length ||
      history[history.length - 1].distanceTo(position) > 0.6
    ) {
      history.push(position.clone());
      if (history.length > 22) history.shift();
      round.trail.geometry.dispose();
      round.trail.geometry = new THREE.BufferGeometry().setFromPoints(history);
    }
    if (t >= 1) {
      scene.remove(round.mesh, round.trail);
      disposeObject3D(round.mesh);
      disposeObject3D(round.trail);
      const group = createChaffVisual(0x9feaff);
      group.position.copy(round.burst);
      scene.add(group);
      chaffClouds.push({
        mesh: group,
        position: group.position,
        velocity: round.burstVelocity,
        age: 0,
        rcs: 7.5,
        initialRcs: 7.5,
        source: null,
        side: "ship",
        serial: ++chaffSerial,
      });
      srbocRoundsInFlight.splice(index, 1);
      log(`MK 36 SRBOC AIRBURST / CHAFF RCS 7.5`);
    }
  }
  for (let index = chaffClouds.length - 1; index >= 0; index--) {
    const cloud = chaffClouds[index];
    cloud.age += dt;
    cloud.position.addScaledVector(cloud.velocity, dt);
    cloud.velocity.multiplyScalar(Math.pow(0.96, dt));
    cloud.mesh.rotation.y += dt * 0.18;
    cloud.mesh.scale.setScalar(1 + cloud.age * 0.22);
    cloud.rcs = Math.max(0.1, cloud.initialRcs * (1 - cloud.age / 14));
    cloud.mesh.children.forEach((o) => {
      if (o instanceof THREE.Mesh)
        (o.material as THREE.MeshBasicMaterial).opacity = Math.max(
          0,
          0.42 - cloud.age / 30,
        );
    });
    if (cloud.age > 14) {
      scene.remove(cloud.mesh);
      disposeObject3D(cloud.mesh);
      chaffClouds.splice(index, 1);
    }
  }
}
function createExplosion(position: THREE.Vector3) {
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(2.2, 2),
    new THREE.MeshBasicMaterial({
      color: 0xffc45e,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  core.position.copy(position);
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(3.2, 0.22, 10, 48),
    new THREE.MeshBasicMaterial({
      color: 0xff7138,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  ring.position.copy(position);
  ring.quaternion.copy(camera.quaternion);
  const light = new THREE.PointLight(0xff6a22, 18, 95);
  light.position.copy(position);
  scene.add(core, ring, light);
  explosions.push({ core, ring, light, age: 0 });
  webGpuUltraResult?.particles?.emit({
    kind: "debris", position, count: 680, energy: 4.8,
    seed: elapsed * 31.7 + position.x * 0.11,
  });
}
function createShipDamage(
  worldPosition: THREE.Vector3,
  severity: number,
  localOverride?: THREE.Vector3,
) {
  defenderDamageController.recordImpact(
    localOverride ?? worldPosition,
    severity,
    { isLocal: Boolean(localOverride), spawnParticles: true },
  );
}
function createPlatformDamage(
  platform: EnemyPlatformInstance,
  severity: number,
  serial: number,
  localImpact?: THREE.Vector3,
) {
  if (!enemyPlatformDamageController) {
    enemyPlatformDamageController = attachShipDamageController(platform.model, {
      scene,
      maxBreaches: 8,
      maxFireLights: 3,
      onEmitGpuParticles: (worldPos, kind, count, energy) => {
        if (gpuParticlesEnabled) {
          webGpuUltraResult?.particles?.emit({
            kind,
            position: worldPos,
            count,
            energy,
            seed: elapsed * 29.1 + serial * 1.7,
          });
        }
      },
      onSecondaryDetonation: (worldPos) => {
        createExplosion(worldPos);
        createExplosion(worldPos.clone().add(new THREE.Vector3(-8, 3, -1.5)));
      },
    });
  }
  const midDeckY = Number(platform.model.userData.damageRig?.midDeckY ?? 3.0);
  const targetPoint = localImpact
    ? localImpact.clone().setY(Math.max(1.2, localImpact.y))
    : new THREE.Vector3(
        THREE.MathUtils.clamp(((serial % 3) - 1) * 12, -20, 20),
        serial % 2 ? midDeckY - 0.6 : midDeckY + 1.8,
        serial % 2 ? 3.6 : -3.6,
      );
  enemyPlatformDamageController.recordImpact(targetPoint, severity, { isLocal: true, spawnParticles: true });
}
function updateSubsystemPanel() {
  let damaged = 0,
    failed = 0;
  for (const system of subsystemList) {
    if (system.health < 99.5) damaged++;
    if (system.health <= 5) failed++;
    const row = subsystemPanel.querySelector<HTMLElement>(
      `[data-system="${system.id}"]`,
    );
    if (!row) continue;
    const isDamaged = system.health < 99.5 && system.health >= 65;
    const isDegraded = system.health < 65 && system.health > 5;
    const isFailed = system.health <= 5;
    row.classList.toggle("damaged", isDamaged);
    row.classList.toggle("degraded", isDegraded);
    row.classList.toggle("failed", isFailed);
    (row.querySelector("i") as HTMLElement).style.width = `${system.health}%`;
    const statusBadge: SubsystemStatusBadge = isFailed
      ? "FAIL"
      : isDegraded
        ? "DEG"
        : isDamaged
          ? "DMG"
          : "NOM";
    const badgeEl = row.querySelector(".subsystem-badge");
    if (badgeEl) badgeEl.textContent = statusBadge;
    (row.querySelector("b") as HTMLElement).textContent = isFailed
      ? "0"
      : String(Math.round(system.health));
  }
  const summary = subsystemPanel.querySelector("#damageSummary")!;
  summary.textContent = failed
    ? `${failed} FAILED / ${damaged} DAMAGED`
    : damaged
      ? `${damaged} SYSTEMS DAMAGED`
      : "ALL SYSTEMS NOMINAL";
  subsystemPanel.classList.toggle("alert", damaged > 0);
}
function subsystemRows() {
  return subsystemList
    .map(
      (system) =>
        `<div class="subsystem-row" data-system="${system.id}"><span>${system.label}</span><div><i></i></div><span class="subsystem-status"><em class="subsystem-badge">NOM</em><b>100</b></span></div>`,
    )
    .join("");
}
function configureShip(shipClass: ShipClass) {
  if (activeShip.id === shipClass) return;
  const definition = SHIP_DEFINITIONS.get(shipClass);
  if (!definition) return;
  const position = defender.position.clone(),
    rotation = defender.rotation.clone();
  defenderDamageController.dispose();
  defenderNocturnalLighting.dispose();
  scene.remove(defender);
  disposeObject3D(defender);
  activeShip = definition;
  initialLoadout = initialSurfaceLoadout(activeShip);
  defender = activeShip.build();
  registerShipAssetLod(defender);
  if (activeShip.fixedSensorFaces)
    defender.userData.fixedSensorFaceHealth = createFaceHealth(
      activeShip.fixedSensorFaces,
    );
  defender.position.copy(position);
  defender.rotation.copy(rotation);
  applyShipShadowFlags(defender);
  scene.add(defender);
  refreshPlanarExclusions();
  defenderNocturnalLighting = attachShipNocturnalLighting(defender, {
    isLongBeach: activeShip.id === "long-beach",
    searchlightEnabled: shipSearchlightEnabled,
  });
  defenderDamageController = makeDefenderDamageController(defender);
  mk10Launchers =
    activeShip.launcher.kind === "mk10"
      ? [
          makeMk10State("AFT", defender.userData.launcher, 0),
          makeMk10State("FORWARD", defender.userData.forwardLauncher, 0),
        ]
      : [];
  vlsCells =
    activeShip.launcher.kind === "mk41"
      ? (
          defender.userData.vlsCells as {
            lid: THREE.Group;
            origin: THREE.Object3D;
            index: number;
            bank: "FWD" | "AFT";
          }[]
        ).map((cell) => ({
          ...cell,
          phase: "ready" as const,
          closeTo: "ready" as const,
          phaseSince: 0,
          pending: null,
          loadout: "OTHER" as const,
        }))
      : [];
  if (activeShip.launcher.kind === "mk41")
    configureVlsLoadout(activeShip.ammo.sm2mr, activeShip.ammo.sm2er, activeShip.ammo.rim165 ?? 0);
  for (const system of subsystemList) {
    system.label = activeShip.subsystemLabels[system.id];
    system.position.copy(activeShip.subsystemPositions[system.id]);
    system.health = 100;
  }
  combatPicture.setSensors(activeShip.sensors);
  surfacePicture.setSensors(activeShip.sensors);
  resetSurfaceStrikeLoadout();
  const grid = subsystemPanel.querySelector(".subsystem-grid")!;
  grid.innerHTML = subsystemRows();
  updateSubsystemPanel();
  (document.querySelector("#shipBadge") as HTMLElement).textContent =
    activeShip.hullNumber;
  (document.querySelector("#shipName") as HTMLElement).textContent =
    activeShip.name;
  (document.querySelector("#shipRole") as HTMLElement).textContent =
    activeShip.role;
  (document.querySelector("#radarName") as HTMLElement).textContent =
    activeShip.sensors.find((sensor) => sensor.threeDimensional)?.name ??
    activeShip.sensors[0].name;
  const pick = document.querySelector("#pickShip") as HTMLButtonElement | null;
  if (pick) pick.textContent = `PICK ${activeShip.name} ON RADAR`;
  log(
    `SHIP SELECT / ${activeShip.name} ${activeShip.hullNumber} / ${activeShip.era} / ${activeShip.launcher.displayName}`,
  );
  rebuildFleetIntegration();
}
function damageSubsystem(
  id: SubsystemId,
  amount: number,
  secondary = false,
  approachBearing = 0,
) {
  const system = subsystems[id],
    before = system.health;
  system.health = Math.max(0, system.health - amount);
  if (Math.round(before) === Math.round(system.health)) return;
  const state =
    system.health <= 5
      ? "DESTROYED"
      : system.health < 35
        ? "CRITICAL"
        : system.health < 65
          ? "DEGRADED"
          : "DAMAGED";
  log(
    `${system.label} ${state} / ${Math.round(before)} -> ${Math.round(system.health)}${secondary ? " / FRAGMENTATION" : ""}`,
  );
  const sensorFace =
      id === activeShip.fixedSensorFaces?.subsystemId
        ? damageFixedSensorFace(approachBearing, amount)
        : -1,
    faceModels = defender.userData.sensorFaceModels as
      THREE.Group[] | undefined,
    side = Math.sin((shipDamageEffects.length + 1) * 4.17) >= 0 ? 1 : -1,
    visualPosition =
      sensorFace >= 0 && faceModels?.[sensorFace]
        ? faceModels[sensorFace].position.clone()
        : system.position.clone();
  if (sensorFace < 0)
    visualPosition.z = side * Math.max(3.8, Math.abs(visualPosition.z));
  createShipDamage(
    defender.localToWorld(visualPosition.clone()),
    amount * 0.55,
    visualPosition,
  );
  if (id === "aftLauncher" || id === "forwardLauncher") {
    if (activeShip.launcher.kind === "mk41")
      applyVlsBankDamage(
        id === "aftLauncher" ? "AFT" : "FWD",
        system.health / 100,
      );
    else if (system.health <= 5) {
      const launcher = mk10Launchers[id === "aftLauncher" ? 0 : 1];
      if (launcher?.pending) {
        changeAmmo(launcher.pending.weapon, 1);
        cancelAuthorizedLaunch(launcher.pending);
        launcher.pending = null;
      }
      if (launcher) {
        launcher.phase = "returning";
        launcher.reloadRail = -1;
        launcher.phaseSince = elapsed;
      }
    }
  }
  updateSubsystemPanel();
}
function applySubsystemDamage(missile: Missile, severity: number) {
  const id = missiles.indexOf(missile) + 1,
    seed = (value: number) => {
      const raw =
        Math.sin(id * 12.9898 + leakers * 78.233 + value * 37.719) * 43758.5453;
      return raw - Math.floor(raw);
    },
    originLocal = defender.worldToLocal(missile.history[0].clone()),
    approachBearing = Math.atan2(-originLocal.z, originLocal.x),
    approachBias = THREE.MathUtils.clamp(originLocal.x * 0.07, -18, 18),
    limit = activeShip.damageModel.longitudinalLimit,
    impactX = THREE.MathUtils.clamp(
      approachBias +
        missile.aimOffset.x * 4 +
        THREE.MathUtils.lerp(-5, 5, seed(1)),
      -limit,
      limit,
    ),
    zones = activeShip.damageModel.zones.find(
      (zone) => impactX > zone.minX,
    )!.systems,
    primary = zones[Math.floor(seed(2) * zones.length)],
    secondary = zones.filter((id) => id !== primary)[
      Math.floor(seed(3) * (zones.length - 1))
    ];
  damageSubsystem(
    primary,
    severity * (0.78 + seed(4) * 0.5),
    false,
    approachBearing,
  );
  if (secondary)
    damageSubsystem(
      secondary,
      severity * (0.18 + seed(5) * 0.18),
      true,
      approachBearing,
    );
  log(
    `DAMAGE CONTROL / ${impactX > limit / 3 ? "FORWARD" : impactX < -limit / 3 ? "AFT" : "AMIDSHIPS"} HIT / ${subsystems[primary].label} PRIMARY`,
  );
}
function flashCombat(kind: "intercept" | "impact") {
  combatFlash.className = "combat-flash";
  void combatFlash.offsetWidth;
  combatFlash.classList.add(kind);
}
function destroyMissileVisual(
  missile: DefenseTarget,
  effect: "intercept" | "impact",
) {
  if (!explodedTargets.has(missile)) {
    explodedTargets.add(missile);
    createExplosion(missile.mesh.position.clone());
  }
  flashCombat(effect);
}
for (const threat of initialSurfaceThreats())
  addMissile(threat.position, threat.threatType);
let running = true,
  elapsed = 0,
  simAccumulator = 0,
  measuredSimulationRate = 1,
  last = performance.now(),
  ammo = initialLoadout.rim67,
  sm2Ammo = initialLoadout.sm2mr,
  sm2erAmmo = initialLoadout.sm2er,
  rim165Ammo = initialLoadout.rim165,
  selectedWeapon: WeaponType = activeShip.launcher.compatibleWeapons[0],
  autoFire = DEFAULT_SURFACE_CONFIG.autoFire,
  radarEnabled = DEFAULT_SURFACE_CONFIG.radarEnabled,
  timeScale = 1,
  selectedTargetId = 1,
  hullIntegrity = 100,
  ciwsEnabled = true,
  ciwsRounds = initialLoadout.ciws,
  lastCiwsShot = -10,
  nextSamLaunch = 0,
  leakers = 0,
  missionEnded = false,
  maxSamChannels = DEFAULT_SURFACE_CONFIG.maxSamChannels,
  maxIlluminators = DEFAULT_SURFACE_CONFIG.maxIlluminators,
  searchWidth = 360,
  doctrine: EngagementDoctrine = DEFAULT_SURFACE_CONFIG.doctrine,
  chaffEnabled = DEFAULT_SURFACE_CONFIG.chaffEnabled,
  ecmEnabled = DEFAULT_SURFACE_CONFIG.ecmEnabled,
  platformDecoysEnabled = DEFAULT_SURFACE_CONFIG.platformDecoysEnabled,
  shipEcmEnabled = DEFAULT_SURFACE_CONFIG.shipEcmEnabled,
  srbocEnabled = DEFAULT_SURFACE_CONFIG.srbocEnabled,
  srbocRounds = DEFAULT_SURFACE_CONFIG.srbocRounds,
  lastSrboc = -20;
const cameraController = new CameraController(camera, { kind: "tactical-standoff" });
const viewportPicker = new ViewportPicker();
let selectedAircraftId: string | null = null;
let selectedFleetTrackId: string | null = null;
let shipSpeedKnots = DEFAULT_SURFACE_CONFIG.initialSpeedKnots,
  shipDesiredHeading = 0,
  shipCommandedSpeedKnots = activeShip.platform.patrolSpeedKnots,
  shipManeuverMode: ShipManeuverMode = "patrol",
  nextShipDecision = 0,
  shipManeuverThreatId: number | string = 0;
const shipWakePosition = new THREE.Vector3();
let fleetModeEnabled = false;
let activeScenarioDocument: ScenarioDocument | null = null;
let activeCompiledScenario: CompiledScenario | null = null;
let activeScenarioRuntime: ScenarioRuntime | null = null;
let activeTriggerRuntime: ScenarioTriggerRuntime | null = null;
const activatedDeferredWaveIds = new Set<string>();
const spawnedScenarioWaveIds = new Set<string>();
let triggerWeatherPhaseOverride: { phase: import("./space-weather/types").SpaceWeatherPhase; setAt: number } | null = null;
let triggerCommsWindowOverride: { endTime: number; strength: number } | null = null;
let activeEditorDraftSlot: string | null = null;
let pendingEditorDraftAutoStart = false;
let activeSpaceWeather: SpaceWeatherTimelineRuntime | null = null;
let activeSpaceWeatherSnapshot: SpaceWeatherSnapshot | null = null;
let activeGuidanceRuntime: ScenarioGuidanceRuntime | null = null;
let scenarioBriefingLocked = false;
let activeGuidanceUi: ScenarioGuidanceUi | null = null;
const dynamicScore = new DynamicScoreRuntime();
const themeTrack = new ThemeTrackRuntime();
const userSettings: UserSettings = initialSettings;
setLanguage(userSettings.language);
const tacticalAudioBus = new TacticalAudioBus(dynamicScore);
tacticalAudioBus.setMasterVolume(userSettings.masterVolume);
tacticalAudioBus.setMusicVolume(userSettings.musicVolume);
tacticalAudioBus.setSfxVolume(userSettings.sfxVolume);
void tacticalAudioBus.setMuted(userSettings.muted);
tacticalAudioBus.attachGestureUnlock(window);
const hudCenterEl = document.querySelector("#hudCenter") as HTMLElement;
const alertManager = new AlertManager(hudCenterEl);
let activeAarPrecomputed: PrecomputedAarData | null = null;
const lostCommsRuntime = new LostCommsRuntime();
const thunderstormRuntime = new ThunderstormRuntime(scene);
const failureRuntime = new ScenarioFailureRuntime();
failureRuntime.configure(
  resolveFailureRate(userSettings.failureRatePreset, userSettings.failureRateCustomPercent),
  198601,
);
let lastGuidanceWeatherPhase = "";
let lastGuidanceNetworkState = "";
let lastScenarioCommsWindowOpen = false;
const lastSpatialZoneSignatures = new Map<string,string>();
const lastWeatherZoneSignatures = new Map<string,string>();
let scenarioBlueAirTrackObserved = false;
let activeScenarioSession: ScenarioSession | null = null;
let activeObjectiveRuntime: ScenarioObjectiveRuntime | null = null;
let activeCommandMessageRuntime: ScenarioCommandMessageRuntime | null = null;
let scenarioEndHandled = false;
let nextScenarioSystemsUpdate = 0;
const scenarioCommandAudit: string[] = [];
const scenarioLaunchCounts = new Map<string, number>();

function scenarioPropagationZones(): readonly PropagationSpatialZone[] {
  return (activeScenarioDocument?.zones ?? [])
    .filter((zone): zone is typeof zone & { kind:"magnetic-disturbance" | "comms-window" } =>
      zone.kind === "magnetic-disturbance" || zone.kind === "comms-window")
    .map((zone) => ({ id:zone.id, kind:zone.kind, center:zone.center, radius:zone.radius }));
}

function scenarioForcePosition(force: ScenarioDocument["forces"][number]): readonly [number,number,number] {
  if (force.kind === "air-formation") {
    const members = airCombat.aircraft.filter((aircraft) => aircraft.alive && aircraft.formationId === force.id);
    if (members.length) return [
      members.reduce((sum, aircraft) => sum + aircraft.position.x, 0) / members.length,
      members.reduce((sum, aircraft) => sum + aircraft.position.y, 0) / members.length,
      members.reduce((sum, aircraft) => sum + aircraft.position.z, 0) / members.length,
    ];
  } else {
    if (force.id === fleetIntegration?.flagshipId) return [defender.position.x, defender.position.y, defender.position.z];
    const ship = fleetIntegration?.force.ships.get(force.id);
    if (ship) return [ship.position.x, ship.position.y, ship.position.z];
    if (force.side === "red" && enemyPlatform) return [enemyPlatform.model.position.x, enemyPlatform.model.position.y, enemyPlatform.model.position.z];
  }
  return force.position;
}

function rebuildFleetIntegration() {
  fleetIntegration?.dispose();
  fleetIntegration = null;
  if (!fleetModeEnabled) {
    if (cameraController.mode.kind === "fleet-overview" || cameraController.activeFleetShipId()) {
      cameraController.setMode({ kind: "tactical-standoff" });
    }
    telemetryBridge.set("fleetId", "");
    telemetryBridge.set("fleetFormation", "");
    telemetryBridge.set("fleetShips", "");
    telemetryBridge.set("fleetShipCount", "0");
    telemetryBridge.set("fleetCompanionTargets", "");
    telemetryBridge.set("fleetElectronicWarfare", "");
    telemetryBridge.set("fleetCiws", "");
    telemetryBridge.set("fleetDamage", "");
    telemetryBridge.set("fleetSurfaceAssignments", "");
    telemetryBridge.flush(performance.now(), true);
    return;
  }
  const scenario = activeCompiledScenario?.navalForces.find((force) => force.side === "blue")
    ?? blueNtuScreenForFlagship(activeShip.id, fleetFormation);
  fleetIntegration = new FleetSceneIntegration({
    scene,
    scenario,
    cecRuntime,
    definitions: SHIP_DEFINITIONS,
    flagshipModel: defender,
    registerModel: registerShipAssetLod,
    flagshipSnapshot: () => ({
      position: defender.position,
      velocity: new THREE.Vector3(1, 0, 0)
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), defender.rotation.y)
        .multiplyScalar(shipSpeedKnots * 0.005144),
      heading: defender.rotation.y,
      speedKnots: shipSpeedKnots,
      commandedSpeedKnots: shipCommandedSpeedKnots,
      hullIntegrity,
      subsystemHealth: new Map(subsystemList.map((system) => [system.id, system.health])),
      magazines: new Map([
        ["RIM-67", ammo],
        ["SM-2MR", sm2Ammo],
        ["SM-2ER", sm2erAmmo],
        ["RIM-165", rim165Ammo],
      ]),
    }),
    applyFlagshipDamage: (damage, hitPoint) => {
      hullIntegrity = Math.max(0, hullIntegrity - damage);
      createExplosion(hitPoint.clone());
      if (hullIntegrity <= 0) phaseEl.textContent = "SHIP DISABLED";
    },
    resolveDefenseTarget: (localTrackId) => defenseTargetForSource(localTrackId),
    launchInterceptor: (event) => {
      if (event.ship.id === fleetIntegration?.flagshipId) {
        changeAmmo(event.order.weapon, -1);
      }
      return launchInterceptor(
        event.target,
        event.order.weapon,
        `${event.ship.id} ${event.launcherLabel}`,
        event.launchPoint,
        event.origin,
        event.direction,
        event.ship,
        event.order.track,
        event.order.localTrackId,
      );
    },
    launchEffect: createVlsLaunchEffect,
    resolveCiwsHit: (target, damage) => {
      const destroyed = resolveAirDefenseHit(target, damage);
      if (destroyed) {
        target.phase = "destroyed";
        target.mesh.visible = false;
        destroyMissileVisual(target, "intercept");
      } else createExplosion(target.mesh.position.clone());
      return destroyed;
    },
    ciwsTargetProfile: (target) => ({
      pkPenalty: incomingProfiles[target.threatType].ciwsPenalty,
      pkCap: incomingProfiles[target.threatType].ciwsPkCap,
    }),
    createCiwsTracer: (target, origin) => {
      createCiwsTracer(scene, target, origin, 150, { color: 0xffd27a, streaks: 6, spread: 1.5 });
      tacticalAudioBus.playSfx("ciws-burst");
    },
    log,
  });
  fleetIntegration.setPropagationZones(scenarioPropagationZones());
  telemetryBridge.set("fleetId", fleetIntegration.force.id);
  telemetryBridge.set("fleetFormation", fleetFormation);
  telemetryBridge.set("fleetShips", [...fleetIntegration.force.ships.keys()].join("|"));
  telemetryBridge.set("fleetShipCount", String(fleetIntegration.force.ships.size));
  if (datalinkEraInput.value === "cec-enabled") {
    cecRuntime.reset();
    cecRuntime.network.config.enabled = true;
    for (const ship of fleetIntegration.force.ships.values()) cecRuntime.register({
      id: ship.id, side: "blue", position: ship.position, cecCapable: ship.id === fleetIntegration!.flagshipId || ship.definition.id === "ticonderoga" || /cg-57/i.test(ship.definition.hullNumber ?? ""),
      alive: ship.alive, receiveEnabled: ship.alive, transmitEnabled: ship.alive, timeSyncQuality: 1,
    });
  }
  telemetryBridge.set("cecState", cecRuntime.network.roster.length ? "ACTIVE" : "OFF");
  telemetryBridge.set("cecParticipants", cecRuntime.network.roster.map((participant) => participant.id).join("|"));
  fleetIntegration.setElectronicWarfareEnabled(shipEcmEnabled);
  fleetIntegration.setCountermeasuresEnabled(srbocEnabled);
  fleetIntegration.setCiwsEnabled(ciwsEnabled);
  telemetryBridge.flush(performance.now(), true);
}
let scenarioBlueShipTrackObserved = false;
let scenarioBlueMissileTrackObserved = false;
function resetScenarioTrackObservedFlags() {
  scenarioBlueShipTrackObserved = false;
  scenarioBlueMissileTrackObserved = false;
}
let aarSnapshots: AarSnapshot[] = [],
  aarEvents: AarEvent[] = [],
  nextAarSnapshot = 0,
  aarReplayTimer: number | undefined;
const phaseEl = document.querySelector("#phase")!,
  clockEl = document.querySelector("#clock")!,
  targetState = document.querySelector("#targetState")!,
  targetCount = document.querySelector("#targetCount")!,
  raidIndex = document.querySelector("#raidIndex")!,
  raidTitle = document.querySelector("#raidTitle")!,
  feed = document.querySelector("#feed")!,
  ammoEl = document.querySelector("#ammo")!,
  weaponEnvelope = document.querySelector("#weaponEnvelope")!,
  threatName = document.querySelector("#threatName")!,
  threatRange = document.querySelector("#threatRange")!,
  threatAltitude = document.querySelector("#threatAltitude")!,
  trackQuality = document.querySelector("#trackQuality")!,
  threatTti = document.querySelector("#threatTti")!,
  seekerState = document.querySelector("#seekerState")!,
  ewState = document.querySelector("#ewState")!,
  qualityFill = document.querySelector("#qualityFill") as HTMLElement;

function updateRaidCard(
  liveAir: number,
  reserveAir: number,
  maxAirRange: number,
) {
  if (!enemyPlatform) {
    raidIndex.textContent = "AIR";
    raidTitle.textContent = "RAID STATUS";
    targetCount.textContent = `${liveAir} ACTIVE / ${reserveAir} RESERVE / ${(maxAirRange / worldUnitsPerKm).toFixed(1)} km`;
    return;
  }
  const track = surfacePicture.trackForTarget(1),
    quality = track?.quality ?? 0,
    identified = quality >= 0.7,
    strikeMagazine = activeShip.surfaceStrike?.magazine ?? 0;
  raidIndex.textContent = "SFC";
  raidTitle.textContent = identified
    ? enemyPlatform.definition.name
    : "SURFACE CONTACT";
  targetCount.textContent = track
    ? `${liveAir} AIR / ${(track.position.distanceTo(defender.position) / worldUnitsPerKm).toFixed(1)} km / TQ ${Math.round(quality * 100)}%${track.horizonLimited ? " / HORIZON LIMITED" : " / LOS"} / EW ${ecmEnabled ? "ON" : "OFF"}`
    : `${liveAir} AIR / SEARCHING / EW ${ecmEnabled ? "ON" : "OFF"}`;
  let bda = "BDA PENDING";
  if (
    surfaceStrikeAmmo === strikeMagazine &&
    surfaceLaunchQueue.length === 0 &&
    !surfaceFireControlReadyLogged
  )
    bda = Number.isFinite(surfaceFireControlReadyAt)
      ? "FC ASSIGN"
      : "TRACK BUILD";
  if (surfaceHits > 0 && activeShip.surfaceStrike) {
    const estimate = estimateSurfaceBattleDamage({
      targetHullEstimate: activeShip.surfaceStrike.targetHullEstimate,
      weaponDamage: activeShip.surfaceStrike.damage,
      assessedHits: surfaceHits,
      trackQuality: quality,
    });
    bda =
      elapsed < nextSurfaceAssessment
        ? `BDA ASSESS ${(nextSurfaceAssessment - elapsed).toFixed(1)}s`
        : estimate.disabledConfidence >= 0.7
          ? `BDA DISABLED ${Math.round(estimate.disabledConfidence * 100)}%`
          : `BDA ${estimate.lowerPercent}-${estimate.upperPercent}%`;
  }
  const enemySlot = enemyPlatform.definition.weaponSlots[0],
    enemyStates = [...enemyPlatform.hardpointState.values()],
    enemyFired = enemyStates.filter((state) => state === "fired").length,
    enemyReserved = enemyStates.filter((state) => state === "reserved").length,
    enemyTrackAge = enemyPlatform.weaponTrackAge.get(enemySlot.id) ?? 0,
    enemyTargeting = platformTargetingSolution(enemyPlatform, enemySlot),
    enemyRequiredAge = enemyTargeting.requiredAge;
  let enemyFireState = "OPFOR SEARCH";
  if (platformFirePlan?.assessmentPending)
    enemyFireState = `OPFOR BDA ${Math.max(0, platformFirePlan.assessmentReadyAt - elapsed).toFixed(1)}s`;
  else if (enemyFired > 0)
    enemyFireState = `OPFOR LAUNCHED ${enemyFired}${platformFirePlan ? ` / WAVE ${platformFirePlan.wave}` : ""}`;
  else if (enemyTargeting.passive)
    enemyFireState =
      enemyTrackAge >= enemyRequiredAge
        ? "OPFOR PASSIVE READY"
        : `OPFOR PASSIVE BUILD ${Math.max(0, enemyRequiredAge - enemyTrackAge).toFixed(1)}s`;
  else if (
    enemyPlatform.targetTrack.source === "radar" &&
    enemyPlatform.targetTrack.quality >= enemySlot.minimumTrackQuality
  )
    enemyFireState =
      enemyTrackAge >= enemyRequiredAge
        ? "OPFOR FC READY"
        : `OPFOR FC BUILD ${Math.max(0, enemyRequiredAge - enemyTrackAge).toFixed(1)}s`;
  else if (enemyReserved > 0) enemyFireState = "OPFOR TRACK BUILD";
  targetState.textContent = `HARP ${surfaceStrikeAmmo}/${strikeMagazine} / ${bda} / ${enemyFireState}`;
  targetState.setAttribute("data-opfor-fire-state", enemyFireState);
}
const targetMarker = document.querySelector("#targetMarker") as HTMLElement,
  targetMarkerLabel = document.querySelector(
    "#targetMarkerLabel",
  ) as HTMLElement,
  combatFlash = document.querySelector("#combatFlash") as HTMLElement;
const subsystemPanel = document.createElement("section");
subsystemPanel.className = "subsystem-panel";
subsystemPanel.innerHTML = `<header><b>DAMAGE CONTROL</b><span id="damageSummary">ALL SYSTEMS NOMINAL</span></header><div class="subsystem-grid">${subsystemRows()}</div>`;
hudRailLeft.insertBefore(subsystemPanel, leftDrawer);
const airStatusPanel = document.createElement("section");
airStatusPanel.className = "air-status";
airStatusPanel.innerHTML =
  "<b>JOINT AIR PICTURE</b><span>AIR OPERATIONS STANDBY</span>";
hudRailRight.insertBefore(airStatusPanel, feed);
// Platform-level emission control panel. Changes flow through AirCombatSystem so
// radar, passive sensors and AAR retain one authoritative state transition.
const emconPanel = document.createElement("section");
emconPanel.className = "emcon-panel";
emconPanel.innerHTML = '<header><b>EMISSION CONTROL</b><span data-emcon-state>--</span></header><select data-emcon-platform aria-label="EMCON platform"></select><div class="emcon-modes" data-emcon-modes><button type="button" data-mode="active">ACTIVE</button><button type="button" data-mode="emcon">EMCON</button><button type="button" data-mode="passive-only">PASSIVE ONLY</button></div><small data-emcon-detail>Radar and passive suite status</small>';
emconPane.appendChild(emconPanel);
const emconPlatform = emconPanel.querySelector("[data-emcon-platform]") as HTMLSelectElement;
const emconState = emconPanel.querySelector("[data-emcon-state]") as HTMLElement;
const emconDetail = emconPanel.querySelector("[data-emcon-detail]") as HTMLElement;
let lastAirStatusDisplay = "";
let lastAirStatusHtml = "";
function updateAirStatusPanel() {
  const nextDisplay = airCombat.enabled ? "block" : "none";
  if (nextDisplay !== lastAirStatusDisplay) {
    airStatusPanel.style.display = nextDisplay;
    lastAirStatusDisplay = nextDisplay;
  }
  if (!airCombat.enabled) return;
  const air = airCombat.diagnostics();
  const airVisuals = airCombat.visualDiagnostics();
  const airRows = airCombat.aircraft
    .map((aircraft) => {
      const bestTrack = Math.max(
        0,
        ...[...aircraft.tracks.values()].map((track) => track.quality),
      );
      const fuel = Math.round(
        (aircraft.fuel / aircraft.definition.flight.fuelSeconds) * 100,
      );
      const ammo = [...aircraft.ammo.values()].reduce(
        (sum, count) => sum + count,
        0,
      );
      const structure = Math.round(
        aircraft.subsystemHealth.get("structure") ?? 0,
      );
      const damage =
        aircraft.side === "blue"
          ? `STR ${structure}%`
          : aircraft.state === "disabled" || aircraft.state === "crashed"
            ? "KILL CONFIRMED"
            : "BDA UNKNOWN";
      const afterburner = aircraft.definition.flight.thrust.afterburnerAvailable
        ? ` / AB ${aircraft.afterburnerRemaining.toFixed(0)}s`
        : "";
      return `<small>${aircraft.definition.id} ${aircraft.formationIndex + 1} / ${aircraft.mission.toUpperCase()} / ${aircraft.thrustMode.toUpperCase()}${afterburner} / ${aircraft.formationStatus.toUpperCase()} ${Number.isFinite(aircraft.formationError) ? aircraft.formationError.toFixed(0) : "LOST"} / TQ ${Math.round(bestTrack * 100)}% / L16 ${aircraft.networkTracks.size} / FUEL ${fuel}% / WPN ${ammo} / ${damage}</small>`;
    })
    .join("<br>");
  const nextHtml = `<b>JOINT AIR PICTURE</b><span>BLUE <strong>${air.blueLive}</strong> / RED <strong>${air.redLive}</strong> / WEAPONS ${air.activeMissiles}</span><br><span>CHAFF ${air.chaff} / FLARES ${air.flares} / SMOKE ${airVisuals.smoking} / FIRE ${airVisuals.burning}</span><br>${airRows}`;
  if (nextHtml !== lastAirStatusHtml) {
    airStatusPanel.innerHTML = nextHtml;
    lastAirStatusHtml = nextHtml;
  }
}
let lastEmconRosterKey = "";
let lastEmconStateText = "";
let lastEmconDetailText = "";
let lastClockText = "";
function refreshEmconPanel() {
  const alive = airCombat.aircraft.filter((a) => a.alive && a.state !== "departed-safe");
  const ships = fleetIntegration ? [...fleetIntegration.force.ships.values()].filter((s) => s.alive) : [];
  const rosterKey = [
    ...alive.map((a) => `air:${a.id}:${a.definition.name}`),
    ...ships.map((s) => `ship:${s.id}:${s.definition.name}`),
  ].join("|");
  if (rosterKey !== lastEmconRosterKey) {
    const selected = emconPlatform.value;
    const options = [...alive.map((a) => Object.assign(document.createElement("option"), { value: `air:${a.id}`, textContent: `AIR / ${a.id} / ${a.definition.name}` })), ...ships.map((s) => Object.assign(document.createElement("option"), { value: `ship:${s.id}`, textContent: `SHIP / ${s.id} / ${s.definition.name}` }))];
    emconPlatform.replaceChildren(...options);
    if (options.some((o) => o.value === selected)) emconPlatform.value = selected;
    lastEmconRosterKey = rosterKey;
  }
  const [kind, id] = emconPlatform.value.split(":");
  const current = alive.find((a) => kind === "air" && a.id === id);
  const ship = ships.find((s) => kind === "ship" && s.id === id);
  if (!current && !ship) {
    if (lastEmconStateText !== "NO PLATFORM") {
      emconState.textContent = "NO PLATFORM";
      lastEmconStateText = "NO PLATFORM";
    }
    return;
  }
  const nextStateText = (current?.emconMode ?? ship?.emconMode ?? "active").toUpperCase();
  if (nextStateText !== lastEmconStateText) {
    emconState.textContent = nextStateText;
    lastEmconStateText = nextStateText;
  }
  const nextDetailText = current
    ? `RADAR ${current.radarActive ? "EMITTING" : "SILENT"} · IRST ${current.definition.passiveSensors?.irst ? "READY" : "N/A"} · ESM ${current.definition.passiveSensors?.esm ? "READY" : "N/A"} · CUES ${current.passiveTracks.size}`
    : `RADAR ${(ship?.emconMode === "active") ? "EMITTING" : "SILENT"} · ESM ${ship?.definition.passiveSensors?.esm ? "READY" : "N/A"} · CUES ${ship?.passiveTracks.size ?? 0}`;
  if (nextDetailText !== lastEmconDetailText) {
    emconDetail.textContent = nextDetailText;
    lastEmconDetailText = nextDetailText;
  }
}
emconPlatform.addEventListener("change", () =>
  commandBus.dispatch({ type: "emcon/select-platform", platformKey: emconPlatform.value }),
);
emconPanel.querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((button) => button.addEventListener("click", () => {
  const mode = button.dataset.mode as EmconMode | undefined;
  if (!mode) return;
  commandBus.dispatch({
    type: "emcon/set-mode",
    platformKey: emconPlatform.value,
    mode,
  });
}));
refreshEmconPanel();
updateSubsystemPanel();
const modalManager = new ModalManager({
  isExternalLockActive: () => scenarioBriefingLocked,
});
const resultPanel = document.createElement("div");
resultPanel.className = "result-panel aar-panel";
resultPanel.style.display = "none";
document.body.appendChild(resultPanel);

let placementMode: false | "enemy" | "ship" = false;
type LobbyModeId = "standard" | "blackout" | "fleet" | "pure-air";
let lobbyActive = false;
let activeLobbyMode: LobbyModeId = "standard";
let syncLobbyUiFromControls: (() => void) | null = null;
let refreshLobbyLanguage: (() => void) | null = null;
const sandbox = document.createElement("div");
sandbox.className = "sandbox-panel";
const threatOptions = THREAT_DEFINITIONS.map(
  (definition) => `<option>${definition.id}</option>`,
).join("");
sandbox.innerHTML = `<div class="sandbox-header"><span class="sandbox-kicker">MISSION LOBBY // FLEETEX 83-4</span><h2>SCENARIO &amp; SANDBOX SETUP</h2></div><div class="sandbox-grid"><label>MISSILE TYPE<select id="sbType">${threatOptions}</select></label><label>MISSILE COUNT<input id="sbCount" type="number" min="1" max="24" value="6"></label><label>LAUNCH INTERVAL (s)<input id="sbInterval" type="number" min="0" max="20" step="0.5" value="1"></label><label>ALTITUDE (1 unit = 50 m)<input id="sbAltitude" type="number" min="0.12" max="500" step="0.1" value="1.2"></label><label>CENTER X (10 units = 1 km)<input id="sbX" type="number" min="-800" max="800" value="0"></label><label>CENTER Z (10 units = 1 km)<input id="sbZ" type="number" min="-1200" max="-80" value="-600"></label><label>FORMATION SPREAD (10 = 1 km)<input id="sbSpread" type="number" min="0" max="500" value="150"></label><label>START WEAPON<select id="sbWeapon"><option>RIM-67</option><option>SM-2MR</option><option>SM-2ER</option></select></label></div><button id="sbStart" type="button" class="sandbox-start-btn">START EXERCISE</button>`;
(sandbox.querySelector("#sbType") as HTMLSelectElement).value =
  DEFAULT_THREAT_ID;
const defaultThreatPreset = getThreatDefinition(DEFAULT_THREAT_ID).preset;
(sandbox.querySelector("#sbCount") as HTMLInputElement).value = String(
  defaultThreatPreset.count,
);
(sandbox.querySelector("#sbInterval") as HTMLInputElement).value = String(
  defaultThreatPreset.interval,
);
(sandbox.querySelector("#sbAltitude") as HTMLInputElement).value = String(
  defaultThreatPreset.altitude,
);
(sandbox.querySelector("#sbSpread") as HTMLInputElement).value = String(
  defaultThreatPreset.spread,
);
(sandbox.querySelector("#sbZ") as HTMLInputElement).value = String(
  -defaultThreatPreset.range,
);
document.body.appendChild(sandbox);
function setLobbyActive(active: boolean) {
  lobbyActive = active;
  document.body.classList.toggle("lobby-active", active);
  if (active) {
    sandbox.style.display = "flex";
    syncLobbyUiFromControls?.();
  } else {
    document.body.classList.remove("lobby-scenic-peek", "lobby-radar-pick");
    const toolsMenu = document.querySelector("#lobbyToolsMenu") as HTMLElement | null;
    const toolsBtn = document.querySelector("#lobbyToolsBtn") as HTMLButtonElement | null;
    if (toolsMenu) toolsMenu.hidden = true;
    if (toolsBtn) toolsBtn.setAttribute("aria-expanded", "false");
    const peekBtn = document.querySelector("#lobbyScenicPeekBtn") as HTMLButtonElement | null;
    if (peekBtn) peekBtn.dataset.active = "false";
    sandbox.style.display = "none";
    requestAnimationFrame(positionTodBarBelowMasthead);
  }
}
running = false;
missiles.forEach((m) => {
  m.mesh.visible = false;
  m.path.visible = false;
});
sandbox.className = "sandbox-panel";
setLobbyActive(true);
modalManager.open({
  id: "sandbox",
  element: sandbox,
  ariaLabel: "Sandbox Scenario Setup",
  initialFocus: () => null,
  restoreFocus: false,
  onClose: () => {
    modalManager.close("sandbox");
    setLobbyActive(false);
  },
  closeOnEscape: () => elapsed > 0,
});
function numberInput(id: string) {
  return Number((sandbox.querySelector(id) as HTMLInputElement).value);
}
const airScenarioField = document.createElement("label");
airScenarioField.className = "sandbox-toggle";
airScenarioField.innerHTML =
  '<input id="sbAirCombat" type="checkbox" checked> JOINT AIR OPERATIONS / F-14A + MIG-29A + TU-16K + A-6E';
sandbox.insertBefore(airScenarioField, sandbox.querySelector("#sbStart"));
const airScenarioInput = airScenarioField.querySelector(
  "input",
) as HTMLInputElement;
const fleetScenarioField = document.createElement("label");
fleetScenarioField.className = "sandbox-toggle";
fleetScenarioField.innerHTML =
  '<input id="sbFleetMode" type="checkbox"> NAVAL FORCE / CGN-9 + CG-57 SCREEN';
sandbox.insertBefore(fleetScenarioField, sandbox.querySelector("#sbStart"));
const fleetScenarioInput = fleetScenarioField.querySelector("input") as HTMLInputElement;
const fleetFormationField = document.createElement("label");
fleetFormationField.className = "sandbox-field";
fleetFormationField.innerHTML = `<span>FORMATION</span><select id="sbFleetFormation">${FLEET_FORMATION_OPTIONS.map(
  (option) => `<option value="${option.id}">${option.label}</option>`,
).join("")}</select>`;
sandbox.insertBefore(fleetFormationField, sandbox.querySelector("#sbStart"));
const fleetFormationInput = fleetFormationField.querySelector("select") as HTMLSelectElement;
fleetFormationInput.value = fleetFormation;
fleetFormationInput.addEventListener("change", () => {
  fleetFormation = parseFleetFormation(fleetFormationInput.value);
  if (fleetModeEnabled) rebuildFleetIntegration();
});
fleetScenarioInput.addEventListener("change", () => {
  fleetModeEnabled = fleetScenarioInput.checked;
  rebuildFleetIntegration();
});
const advancedAirAiField = document.createElement("label");
advancedAirAiField.className = "sandbox-toggle";
advancedAirAiField.innerHTML =
  '<input id="sbAdvancedAirAi" type="checkbox" checked> ADVANCED FLIGHT AI / ENERGY + ENVELOPE MODEL';
sandbox.insertBefore(advancedAirAiField, sandbox.querySelector("#sbStart"));
const advancedAirAiInput = advancedAirAiField.querySelector(
  "input",
) as HTMLInputElement;
const datalinkEraField = document.createElement("label");
datalinkEraField.className = "sandbox-field";
datalinkEraField.innerHTML = `<span>TACTICAL NETWORK ERA</span><select id="sbDatalinkEra">${Object.values(
  DATALINK_ERAS,
).map(
  (era) =>
    `<option value="${era.id}"${era.selectable ? "" : " disabled"}>${era.label} / ${era.description}</option>`,
).join("")}</select>`;
sandbox.insertBefore(datalinkEraField, sandbox.querySelector("#sbStart"));
const datalinkEraInput = datalinkEraField.querySelector("select") as HTMLSelectElement;
const link16Field = document.createElement("label");
link16Field.className = "sandbox-toggle";
link16Field.innerHTML = '<input id="sbLink16" type="checkbox"> TACTICAL DATA LINK ENABLED';
sandbox.insertBefore(link16Field, sandbox.querySelector("#sbStart"));
const link16Input = link16Field.querySelector("input") as HTMLInputElement;
function updateDatalinkEraControls() {
  const era = DATALINK_ERAS[datalinkEraInput.value as DatalinkEra];
  link16Input.disabled = (!era.link11Available && !era.link16Available) || !era.selectable;
  if (link16Input.disabled) link16Input.checked = false;
  const networkNames = [era.link11Available && "LINK 11", era.link16Available && "LINK 16 / JTIDS"].filter(Boolean).join(" + ");
  link16Field.lastChild!.textContent = ` ${networkNames || "TACTICAL DATA LINK"} ENABLED`;
  link16Field.title = era.description;
}
datalinkEraInput.value = "ntu-baseline";
datalinkEraInput.addEventListener("change", () => {
  const era = DATALINK_ERAS[datalinkEraInput.value as DatalinkEra];
  link16Input.checked = (era.link11Available || era.link16Available) && era.selectable;
  updateDatalinkEraControls();
  if (activeCompiledScenario) applyScenarioToSandbox(activeCompiledScenario);
});
updateDatalinkEraControls();
link16Input.checked = true;
const sovietCommandEraField = document.createElement("label");
sovietCommandEraField.className = "sandbox-field";
sovietCommandEraField.innerHTML = `<span>SOVIET COMMAND ERA</span><select id="sbSovietCommandEra">${Object.values(
  SOVIET_COMMAND_ERAS,
).map((era) => `<option value="${era.id}">${era.label} / ${era.description}</option>`).join("")}</select>`;
sandbox.insertBefore(sovietCommandEraField, sandbox.querySelector("#sbStart"));
const sovietCommandEraInput = sovietCommandEraField.querySelector("select") as HTMLSelectElement;
sovietCommandEraInput.value = "ntu-1980s";
const sovietCommandField = document.createElement("label");
sovietCommandField.className = "sandbox-toggle";
sovietCommandField.innerHTML = '<input id="sbSovietCommand" type="checkbox" checked> SOVIET COMMAND & TARGETING ENABLED';
sandbox.insertBefore(sovietCommandField, sandbox.querySelector("#sbStart"));
const sovietCommandInput = sovietCommandField.querySelector("input") as HTMLInputElement;
const acommanderModeField = document.createElement("label");
acommanderModeField.className = "sandbox-field";
acommanderModeField.innerHTML = `<span>ACOMMANDER (OPFOR NEURAL C2)</span><select id="sbAcommanderMode"><option value="off">OFF (Classic Soviet C2)</option><option value="tactical">TACTICAL (Balanced Joint-TOT)</option><option value="ruthless">RUTHLESS (Aggressive Saturation)</option></select>`;
sandbox.insertBefore(acommanderModeField, sandbox.querySelector("#sbStart"));
const acommanderModeInput = acommanderModeField.querySelector("select") as HTMLSelectElement;
acommanderModeInput.value = activeAcommanderMode;
acommanderModeInput.addEventListener("change", () => {
  activeAcommanderMode = acommanderModeInput.value as AcommanderSettingMode;
  userSettings.acommanderMode = activeAcommanderMode;
  saveUserSettings(userSettings);
  airCombat.setAcommanderMode(activeAcommanderMode);
  const cfgEl = document.querySelector<HTMLSelectElement>("#cfgAcommanderMode");
  if (cfgEl) cfgEl.value = activeAcommanderMode;
  log(`ACOMMANDER / MODE ${activeAcommanderMode.toUpperCase()}`);
});
const tacviewExportField = document.createElement("label");
tacviewExportField.className = "sandbox-toggle";
tacviewExportField.innerHTML =
  '<input id="sbTacviewAutoExport" type="checkbox"> AUTO-EXPORT TACVIEW ACMI AFTER ACTION';
sandbox.insertBefore(tacviewExportField, sandbox.querySelector("#sbStart"));
const tacviewAutoExportInput = tacviewExportField.querySelector(
  "input",
) as HTMLInputElement;
const highQualityField = document.createElement("label");
highQualityField.className = "sandbox-toggle";
highQualityField.innerHTML =
  '<input id="sbHighQualityEnvironment" type="checkbox"> HIGH QUALITY ENVIRONMENT / SKY + CLOUDS + VOLUMETRIC FOG';
sandbox.insertBefore(highQualityField, sandbox.querySelector("#sbStart"));
const highQualityEnvironmentInput = highQualityField.querySelector("input") as HTMLInputElement;
const ultraQualityField = document.createElement("label");
ultraQualityField.className = "sandbox-toggle";
ultraQualityField.innerHTML =
  '<input id="sbWebGpuUltra" type="checkbox"> WEBGPU ULTRA / COMPUTE CLOUD DETAIL <span id="sbWebGpuUltraStatus">IDLE</span>';
sandbox.insertBefore(ultraQualityField, sandbox.querySelector("#sbStart"));
const webGpuUltraInput = ultraQualityField.querySelector("input") as HTMLInputElement;
const webGpuUltraStatusElement = ultraQualityField.querySelector("span") as HTMLSpanElement;
const epicQualityField = document.createElement("label");
epicQualityField.className = "sandbox-toggle";
epicQualityField.innerHTML =
  '<input id="sbWebGpuEpic" type="checkbox"> EPIC • NORTH ATLANTIC OBSERVATORY (4K SKY / 8K SHADOW / 128² FFT — HIGH-END GPU) <span id="sbWebGpuEpicStatus">IDLE</span>';
sandbox.insertBefore(epicQualityField, sandbox.querySelector("#sbStart"));
const webGpuEpicInput = epicQualityField.querySelector("input") as HTMLInputElement;
const webGpuEpicStatusElement = epicQualityField.querySelector("span") as HTMLSpanElement;

function getEpicRiskCopy(isZh: boolean, warnings: readonly string[]) {
  const warnText = warnings.length
    ? (isZh ? `检测到风险项：${warnings.join(" / ")}。` : `Detected limits/warnings: ${warnings.join(" / ")}.`)
    : "";
  return {
    title: isZh ? "EPIC 极端画质风险提醒（允许强开）" : "EPIC EXTREME GPU RISK WARNING (FORCE OVERRIDE)",
    body: isZh
      ? `EPIC 将同时拉满 4K HDR 银河天穹、8K 4×4 阴影、128² 三级联 FFT 海面、0.75× 4×16 SSGI+SSR+平面水反、24×40 体积云、160×90×64 Froxel 与 262K 粒子，可能导致帧率骤降、显存耗尽或 GPU 驱动重置。${warnText ? " " + warnText : ""}`
      : `EPIC enables 4K HDR sky, 8K 4×4 shadows, 128² 3-cascade FFT ocean, 0.75× 4×16 SSGI+SSR+planar reflections, 24×40 volumetric clouds, 160×90×64 Froxel, and 262K particles simultaneously. Non-enthusiast GPUs may suffer severe FPS drops, VRAM exhaustion, or driver resets.${warnText ? " " + warnText : ""}`,
    checkbox: isZh
      ? "我已了解并接受上述风险，仍要强制运行 EPIC"
      : "I understand and accept the risks — force-run EPIC anyway",
    confirmBtn: isZh ? "接受提醒并强制启动 EPIC（重载）" : "FORCE LAUNCH EPIC (RELOAD)",
    cancelBtn: isZh ? "保持 ULTRA 画质" : "STAY IN ULTRA",
  };
}

const sbEpicRiskBox = document.createElement("div");
sbEpicRiskBox.id = "sbWebGpuEpicRiskBox";
sbEpicRiskBox.className = "lobby-epic-risk-box";
sbEpicRiskBox.hidden = !(isEpicObservatory || bootedRenderer.epicRiskGatePending);
sbEpicRiskBox.innerHTML = `<div id="sbWebGpuEpicRiskText"></div><label class="sandbox-toggle"><input id="sbWebGpuEpicAcceptRisk" type="checkbox"> <span id="sbWebGpuEpicAcceptLabel"></span></label>`;
sandbox.insertBefore(sbEpicRiskBox, sandbox.querySelector("#sbStart"));
const sbEpicRiskText = sbEpicRiskBox.querySelector("#sbWebGpuEpicRiskText") as HTMLDivElement;
const sbEpicAcceptRiskInput = sbEpicRiskBox.querySelector("#sbWebGpuEpicAcceptRisk") as HTMLInputElement;
const sbEpicAcceptLabel = sbEpicRiskBox.querySelector("#sbWebGpuEpicAcceptLabel") as HTMLSpanElement;

const sbEpicSuperResBox = document.createElement("div");
sbEpicSuperResBox.id = "sbEpicSuperResBox";
sbEpicSuperResBox.className = "lobby-epic-risk-box";
sbEpicSuperResBox.style.marginTop = "4px";
sbEpicSuperResBox.style.borderColor = "rgba(255,216,138,0.45)";
sbEpicSuperResBox.hidden = !(isEpicObservatory || isHighWebGpu || bootedRenderer.epicRiskGatePending);
sbEpicSuperResBox.innerHTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px"><span style="color:#ffd88a;font-size:10px;letter-spacing:0.6px">${isHighWebGpu ? "HIGH · WebGPU 超分 / nDLSS 3.0-SR" : "EPIC 超分 / nDLSS 3.0-SR"}</span><span id="sbEpicResInfo" style="color:#b8d7ea;font-size:10px"></span></div><select id="sbEpicSuperRes" style="width:100%;margin-bottom:4px;padding:3px 6px;background:rgba(6,18,28,0.92);border:1px solid rgba(255,216,138,0.38);color:#fff2d1;font:10.5px/1.3 'IBM Plex Mono',monospace"><option value="taau-2.0">EPIC 2.0× 核弹超采 (LANCZOS2 + RCAS)</option><option value="taau-1.5">EPIC 1.5× 极限超采 (LANCZOS2 + RCAS)</option><option value="taau-1.25">EPIC 1.25× 平衡超采 (LANCZOS2 + RCAS)</option><option value="traa">TRAA 1.0× 原生抗锯齿</option><option value="taau-0.85">EPIC 0.85× 高质超分 (TAAU-HQ)</option><option value="taau-0.75">TAAU 0.75× 性能超分</option><option value="fsr1">FSR1 0.75× (EASU + RCAS)</option><option value="cdi-ndlss-auto">CDI-nDLSS AUTO (智能 DRS)</option><option value="cdi-ndlss-quality">CDI-nDLSS QUALITY (0.72× AI-SR)</option><option value="cdi-ndlss-balanced">CDI-nDLSS BALANCED (0.62× AI-SR)</option><option value="cdi-ndlss-performance">CDI-nDLSS PERFORMANCE (0.54× AI-SR)</option><option value="cdi-ndlss-ultra-performance">CDI-nDLSS ULTRA PERF (0.45× MAX FPS)</option><option value="cdi-ndlss-extreme">CDI-nDLSS EXTREME (0.33× 89% AI)</option><option value="cdi-ndlss-hyper-extreme">CDI-nDLSS HYPER EXTREME (0.25× 94% AI)</option></select><div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:3px"><span style="color:#d6e9f8;font-size:10px">超分代际 (SR Gen)</span><select id="sbCdiNdlssGen" style="padding:2px 6px;background:rgba(6,18,28,0.92);border:1px solid rgba(143,232,255,0.42);color:#c9f4ff;font:10px/1.2 'IBM Plex Mono',monospace"><option value="3">3.0-SR (Transformer)</option><option value="2">2.2 (Fast CNN)</option></select></div><div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:3px"><span style="color:#d6e9f8;font-size:10px">重构风格 (SR Style)</span><select id="sbCdiNdlssStyle" style="padding:2px 6px;background:rgba(6,18,28,0.92);border:1px solid rgba(255,216,138,0.38);color:#fff2d1;font:10px/1.2 'IBM Plex Mono',monospace"><option value="generative">Generative</option><option value="faithful">Faithful</option></select></div><label class="sandbox-toggle" style="margin:0 0 3px;color:#fff2d1;font-size:10.5px"><input id="sbEpicCine" type="checkbox"> 电影美术增强 (1.0× SSGI/SSR · 32³ LUT · 炫光)</label><div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-top:2px"><label class="sandbox-toggle" style="margin:0;color:#8fe8ff;font-size:10.5px"><input id="sbCdiNdlssFg" type="checkbox"> MFG 多帧生成</label><select id="sbCdiNdlssFgMode" style="padding:2px 6px;background:rgba(6,18,28,0.92);border:1px solid rgba(143,232,255,0.42);color:#c9f4ff;font:10px/1.2 'IBM Plex Mono',monospace"><option value="off">OFF</option><option value="2x">2× (½ Flow)</option><option value="3x">3× (MFG)</option><option value="4x">4× (MFG MAX)</option></select></div>`;
sandbox.insertBefore(sbEpicSuperResBox, sandbox.querySelector("#sbStart"));
const sbEpicSuperResSelect = sbEpicSuperResBox.querySelector("#sbEpicSuperRes") as HTMLSelectElement;
const sbCdiNdlssGenSelect = sbEpicSuperResBox.querySelector("#sbCdiNdlssGen") as HTMLSelectElement;
const sbCdiNdlssStyleSelect = sbEpicSuperResBox.querySelector("#sbCdiNdlssStyle") as HTMLSelectElement;
const sbEpicCineInput = sbEpicSuperResBox.querySelector("#sbEpicCine") as HTMLInputElement;
const sbCdiNdlssFgInput = sbEpicSuperResBox.querySelector("#sbCdiNdlssFg") as HTMLInputElement;
const sbCdiNdlssFgModeSelect = sbEpicSuperResBox.querySelector("#sbCdiNdlssFgMode") as HTMLSelectElement;
sbEpicSuperResSelect.addEventListener("change", () => {
  applyUpscalerPreset(sbEpicSuperResSelect.value as UpscalerPresetId);
});
sbCdiNdlssGenSelect.addEventListener("change", () => {
  applyCdiNdlssGen(sbCdiNdlssGenSelect.value as CdiNdlssGen);
});
sbCdiNdlssStyleSelect.addEventListener("change", () => {
  applyCdiNdlssStyle(sbCdiNdlssStyleSelect.value as CdiNdlssStyle);
});
sbEpicCineInput.addEventListener("change", () => {
  applyEpicCinematography(sbEpicCineInput.checked);
});
sbCdiNdlssFgInput.addEventListener("change", () => {
  applyCdiNdlssFgEnabled(sbCdiNdlssFgInput.checked);
});
sbCdiNdlssFgModeSelect.addEventListener("change", () => {
  applyCdiNdlssFgMode(sbCdiNdlssFgModeSelect.value as CdiNdlssFgMode);
});

let cfgEpicRiskBox: HTMLDivElement | null = null;
let cfgEpicRiskText: HTMLDivElement | null = null;
let cfgEpicAcceptRiskInput: HTMLInputElement | null = null;
let cfgEpicAcceptLabel: HTMLSpanElement | null = null;
let epicGateRiskTitle: HTMLElement | null = null;
let epicGateRiskText: HTMLElement | null = null;
let epicGateAcceptLabel: HTMLElement | null = null;

function refreshEpicRiskCopy() {
  const isZh = userSettings.language === "zh-CN";
  const copy = getEpicRiskCopy(isZh, bootedRenderer.epicCapabilityWarnings);
  sbEpicRiskText.textContent = copy.body;
  sbEpicAcceptLabel.textContent = copy.checkbox;
  if (cfgEpicRiskText) cfgEpicRiskText.textContent = copy.body;
  if (cfgEpicAcceptLabel) cfgEpicAcceptLabel.textContent = copy.checkbox;
  if (epicGateRiskTitle) epicGateRiskTitle.textContent = copy.title;
  if (epicGateRiskText) epicGateRiskText.textContent = copy.body;
  if (epicGateAcceptLabel) epicGateAcceptLabel.textContent = copy.checkbox;
}
refreshEpicRiskCopy();

const auroraRuntime = createAuroraRuntime({
  scene,
  renderer,
  nativeWebGpu: isNativeWebGpu,
  highQualityEnvironment,
  ocean,
  ambientSky,
  sun,
  atmosphericFill,
  ultraInput: webGpuUltraInput,
  menu: sandbox,
  insertBefore: sandbox.querySelector("#sbStart")!,
  requestUltra: () => configureWebGpuUltra(true),
});

highQualityEnvironmentInput.checked = bootedRenderer.activeTier !== "standard";
webGpuUltraInput.checked = isNativeWebGpu;
webGpuEpicInput.checked = isEpicObservatory || bootedRenderer.epicRiskGatePending;
sbEpicAcceptRiskInput.checked = userSettings.epicRiskAccepted || bootedRenderer.epicRiskAccepted;

function updateWebGpuUltraStatus() {
  const isZh = userSettings.language === "zh-CN";
  webGpuUltraStatusElement.textContent = webGpuUltraStatus === "failed" ? "FAILED / CLICK TO RETRY" : webGpuUltraStatus.toUpperCase();
  webGpuUltraStatusElement.dataset.status = webGpuUltraStatus;
  if (isEpicObservatory) {
    webGpuEpicStatusElement.textContent = webGpuUltraStatus.toUpperCase();
    webGpuEpicStatusElement.dataset.status = webGpuUltraStatus;
  } else if (webGpuEpicInput.checked && !userSettings.epicRiskAccepted) {
    webGpuEpicStatusElement.textContent = isZh ? "需勾选确认" : "CONFIRM RISK";
    webGpuEpicStatusElement.dataset.status = "confirm";
  } else {
    webGpuEpicStatusElement.textContent = "OFF";
    webGpuEpicStatusElement.dataset.status = "idle";
  }
  ultraQualityField.title = webGpuUltraError || webGpuUltraAdapter || "Native WebGPU Ultra requires a page reload when switching backends";
  const nativeActive = isNativeWebGpu && webGpuUltraStatus === "active";
  const epicActive = nativeActive && isEpicObservatory;
  const tileLabel = nativeActive && tileShadowController
    ? tileShadowController.enabled
      ? (tileShadowController.tilesLabel === "4x4" ? "TILE_4X4_8192_FOLLOW" : "TILE_2X2_4096_FOLLOW")
      : "SINGLE_2048"
    : "OFF";
  const reflModeLabel = nativeActive
    ? (ocean.getPlanarReflectionsEnabled()
      ? (nativePostPipeline && nativePostPipeline.upscalerMode === "cdi-ndlss"
        ? `PLANAR_${nativePostPipeline.cdiNdlssBudget.planarScale.toFixed(2)}X_EVERY${nativePostPipeline.cdiNdlssBudget.planarInterval}F`
        : epicActive ? "PLANAR_0.75X_5TAP_SKY_LUT" : "PLANAR_0.5X_SKY_LUT")
      : "SKY_LUT_ONLY")
    : "OFF";
  telemetryBridge.set("graphicsTier", bootedRenderer.activeTier);
  telemetryBridge.set("webGpuEpicObservatory", epicActive ? "active" : "off");
  telemetryBridge.set("webGpuHighBase", nativeActive && isHighWebGpu ? "active" : "off");
  telemetryBridge.set("webGpuEpicRiskAccepted", String(userSettings.epicRiskAccepted || bootedRenderer.epicRiskAccepted));
  telemetryBridge.set("webGpuEpicRiskGate", bootedRenderer.epicRiskGatePending ? "pending" : "clear");
  telemetryBridge.set("webGpuEpicWarnings", bootedRenderer.epicCapabilityWarnings.join(",") || "none");
  telemetryBridge.set("webGpuUltraRequested", String(bootedRenderer.requestedTier === "webgpu-ultra" || bootedRenderer.requestedTier === "webgpu-epic" || webGpuUltraInput.checked || webGpuEpicInput.checked));
  telemetryBridge.set("webGpuUltraStatus", webGpuUltraStatus);
  telemetryBridge.set("webGpuUltraBackend", nativeActive ? "WEBGPU_NATIVE" : "WEBGL2");
  telemetryBridge.set("webGpuUltraAdapter", webGpuUltraAdapter);
  telemetryBridge.set("webGpuUltraError", webGpuUltraError);
  telemetryBridge.set("webGpuUltraCloudDetail", nativeActive ? (epicActive ? "STORAGE_FBM_256_ZERO_READBACK" : "STORAGE_FBM_128_ZERO_READBACK") : "OFF");
  telemetryBridge.set("webGpuUltraCloudVolume", nativeActive ? (epicActive ? "STORAGE3D_128X48X128_ZERO_READBACK" : "STORAGE3D_64X32X64_ZERO_READBACK") : "OFF");
  telemetryBridge.set("webGpuUltraDepth", nativeActive ? "OPAQUE_LAYER_DEPTH_NATIVE" : "OFF");
  telemetryBridge.set("webGpuUltraTemporal", nativeActive && nativePostPipeline ? `NATIVE_${nativePostPipeline.upscalerMode.toUpperCase()}_${nativePostPipeline.internalScale.toFixed(2)}X` : "OFF");
  telemetryBridge.set("webGpuUpscaler", nativeActive && nativePostPipeline ? nativePostPipeline.upscalerMode : "off");
  telemetryBridge.set("webGpuUltraInternalScale", nativeActive && nativePostPipeline ? nativePostPipeline.internalScale.toFixed(2) : "1.00");
  telemetryBridge.set("webGpuUltraInternalRes", nativeActive && nativePostPipeline ? `${nativePostPipeline.internalWidth}x${nativePostPipeline.internalHeight}` : "0x0");
  telemetryBridge.set("webGpuUltraOutputRes", nativeActive && nativePostPipeline ? `${nativePostPipeline.outputWidth}x${nativePostPipeline.outputHeight}` : "0x0");
  telemetryBridge.set("webGpuUltraScaleClamped", nativeActive && nativePostPipeline ? String(nativePostPipeline.scaleClamped) : "false");
  telemetryBridge.set("webGpuEpicCine", epicActive && nativePostPipeline?.epicCinematographyEnabled ? "on" : "off");
  telemetryBridge.set("webGpuEpicGodrays3d", epicActive && nativePostPipeline?.godrays3dEnabled ? "on" : "off");
  telemetryBridge.set("webGpuEpicSsrMode", nativeActive && nativePostPipeline ? (nativePostPipeline.stochasticSsrEnabled ? "STOCHASTIC_GGX_DENOISED" : nativePostPipeline.ssrEnabled ? "MIRROR_SSR" : "OFF") : "OFF");
  telemetryBridge.set("webGpuEpicOit", epicActive && nativePostPipeline?.oitEnabled ? "on" : "off");
  telemetryBridge.set("webGpuSoftParticles", nativeActive ? "on" : "off");
  telemetryBridge.set("webGpuMultiBounceSsgi", epicActive && nativePostPipeline?.multiBounceSsgiEnabled ? "on" : "off");
  telemetryBridge.set("webGpuCdiNdlss", nativeActive && nativePostPipeline?.cdiNdlssSrAvailable ? (nativePostPipeline.upscalerMode === "cdi-ndlss" ? "active" : "standby") : "off");
  telemetryBridge.set("webGpuCdiNdlssVer", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssVersion : "none");
  telemetryBridge.set("webGpuCdiNdlssGen", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssGen : "3");
  telemetryBridge.set("webGpuCdiNdlssParams", nativeActive && nativePostPipeline ? String(nativePostPipeline.cdiNdlssParamCount) : "0");
  telemetryBridge.set("webGpuCdiNdlssWeights", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssSrWeightsSource : "none");
  telemetryBridge.set("webGpuCdiNdlssRr", nativeActive && nativePostPipeline?.cdiNdlssRrActive ? "on" : "off");
  telemetryBridge.set("webGpuCdiNdlssTaau", nativeActive && nativePostPipeline ? (nativePostPipeline.cdiNdlssNeuralTaauActive ? "neural" : nativePostPipeline.upscalerMode === "cdi-ndlss" ? "taau-fallback" : "off") : "off");
  telemetryBridge.set("webGpuCdiNdlssStyle", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssStyle : "enhanced");
  telemetryBridge.set("webGpuCdiNdlssTier", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssBudget.tier : "OFF");
  telemetryBridge.set("webGpuCdiNdlssDrs", nativeActive && nativePostPipeline?.cdiNdlssDrsEnabled ? "on" : "off");
  telemetryBridge.set("webGpuCdiNdlssFg", (epicActive || (nativeActive && isHighWebGpu)) && nativePostPipeline?.cdiNdlssFgEnabled ? "on" : "off");
  telemetryBridge.set("webGpuCdiNdlssFgMode", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssFgMode : "off");
  telemetryBridge.set("webGpuCdiNdlssFgBackend", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssFgBackend : "off");
  telemetryBridge.set("webGpuCdiNdlssFgCuts", nativeActive && nativePostPipeline ? String(nativePostPipeline.cdiNdlssFgCuts) : "0");
  telemetryBridge.set("webGpuCdiNdlssFgRealFrames", nativeActive && nativePostPipeline ? String(nativePostPipeline.cdiNdlssFgRealFrames) : "0");
  telemetryBridge.set("webGpuCdiNdlssFgGenFrames", nativeActive && nativePostPipeline ? String(nativePostPipeline.cdiNdlssFgGenFrames) : "0");
  telemetryBridge.set("webGpuUltraSsgi", nativeActive && nativePostPipeline ? (nativePostPipeline.ssgiEnabled ? (epicActive ? (nativePostPipeline.epicCinematographyEnabled ? "SSGI_RECURRENT_1.0X_4X16_SSR" : "SSGI_RECURRENT_0.75X_4X16_SSR") : "SSGI_RECURRENT_0.5X") : "GTAO_FALLBACK") : "OFF");
  telemetryBridge.set("webGpuUltraTileShadow", tileLabel);
  telemetryBridge.set("webGpuUltraShadowRes", nativeActive && tileShadowController ? tileShadowController.effectiveResolution : "2048x2048");
  telemetryBridge.set("webGpuF16", nativeActive && webGpuUltraResult ? String(webGpuUltraResult.features.shaderF16Enabled) : "false");
  telemetryBridge.set("webGpuSubgroups", nativeActive && webGpuUltraResult ? String(webGpuUltraResult.features.subgroupsEnabled) : "false");
  telemetryBridge.set("webGpuTimestampQuery", nativeActive && webGpuUltraResult ? String(webGpuUltraResult.features.timestampQueryEnabled) : "false");
  telemetryBridge.set("webGpuBundleGroup", staticBundleGroup ? `ON_V${staticBundleGroup.version}` : "OFF");
  telemetryBridge.set("webGpuIndirectParticles", nativeActive && webGpuUltraResult ? String(webGpuUltraResult.particles.usesIndirectDraw) : "false");
  if (webGpuProfiler) {
    telemetryBridge.set("gpuFrameMs", webGpuProfiler.snapshot.frameMs.toFixed(3));
    telemetryBridge.set("gpuFroxelMs", webGpuProfiler.snapshot.froxelMs.toFixed(3));
    telemetryBridge.set("gpuHizMs", webGpuProfiler.snapshot.hizMs.toFixed(3));
    telemetryBridge.set("gpuParticlesMs", (webGpuProfiler.snapshot.particlesPhysicsMs + webGpuProfiler.snapshot.particlesCompactMs).toFixed(3));
    telemetryBridge.set("gpuNdlssSrMs", webGpuProfiler.snapshot.ndlssSrMs.toFixed(3));
    telemetryBridge.set("gpuNdlssFgMs", webGpuProfiler.snapshot.ndlssFgMs.toFixed(3));
    telemetryBridge.set("gpuFps", webGpuProfiler.snapshot.fps.toFixed(1));
  }
  telemetryBridge.set("webGpuUltraCloudShadows", nativeActive ? "VOLUME_PROJECTED_3_LAYER" : "OFF");
  telemetryBridge.set("webGpuUltraFroxel", nativeActive && nativePostPipeline?.froxelEnabled ? (epicActive ? "STORAGE3D_160X90X64_32_LIGHT" : "STORAGE3D_120X68X48_24_LIGHT") : "OFF");
  telemetryBridge.set("webGpuUltraFroxelSpace", nativeActive ? "WORLD_LOG_STORAGE3D_ZERO_READBACK" : "OFF");
  telemetryBridge.set("webGpuUltraLighting", nativeActive ? "NATIVE_CLUSTERED_LIGHTING" : "WEBGL2_FORWARD");
  telemetryBridge.set("webGpuUltraClustered", nativeActive ? "NATIVE_CLUSTERED_1024_32_24_64" : "OFF");
  telemetryBridge.set("webGpuUltraAtmosphere", nativeActive && brunetonAtmosphereEnabled ? webGpuUltraResult?.atmosphere.backend ?? "OFF" : "OFF");
  telemetryBridge.set("webGpuUltraCelestialSky", nativeActive && webGpuUltraResult ? webGpuUltraResult.celestialSky.backend : "OFF");
  telemetryBridge.set("webGpuUltraOcean", nativeActive && ultraOceanFftEnabled ? (epicActive ? "FFT_16X128_3CASCADE_TSL_ZERO_READBACK" : "FFT_16X64_TSL_ZERO_READBACK") : "GERSTNER");
  telemetryBridge.set("webGpuUltraOceanCompute", nativeActive && ultraOceanFftEnabled ? "COMPUTE_RADIX2_ZERO_READBACK" : "OFF");
  telemetryBridge.set("webGpuUltraWaterRefl", reflModeLabel);
  telemetryBridge.set("webGpuUltraHiZ", nativeActive ? "MIN_MAX_DEPTH_STORAGE_ZERO_READBACK" : "OFF");
  telemetryBridge.set("webGpuUltraHiZLevels", nativeActive ? String(webGpuUltraResult?.hiz.levels ?? 0) : "0");
  telemetryBridge.set("webGpuUltraHiZConsumers", nativeActive ? String(nativePostPipeline?.hizConsumersCount ?? 0) : "0");
  telemetryBridge.flush(performance.now(), true);
  syncLobbyUiFromControls?.();
}

async function configureWebGpuUltra(requested: boolean, epic = false) {
  const targetTier: GraphicsTier = requested
    ? (epic ? "webgpu-epic" : "webgpu-ultra")
    : highQualityEnvironmentInput.checked
      ? "high-quality"
      : "standard";
  if (targetTier === "webgpu-epic" && !userSettings.epicRiskAccepted) {
    sbEpicRiskBox.hidden = false;
    sbEpicSuperResBox.hidden = false;
    updateWebGpuUltraStatus();
    sbEpicAcceptRiskInput.focus();
    return;
  }
  userSettings.graphicsTier = targetTier;
  saveUserSettings(userSettings);
  if (requested !== isNativeWebGpu || (requested && targetTier !== bootedRenderer.activeTier)) {
    showRendererReloadPrompt(targetTier, userSettings.language === "zh-CN");
    updateWebGpuUltraStatus();
    return;
  }
  updateWebGpuUltraStatus();
}

webGpuUltraInput.addEventListener("change", () => {
  if (webGpuUltraInput.checked && webGpuEpicInput.checked) {
    webGpuEpicInput.checked = false;
    sbEpicRiskBox.hidden = true;
    sbEpicSuperResBox.hidden = true;
  }
  void configureWebGpuUltra(webGpuUltraInput.checked, false);
});
webGpuEpicInput.addEventListener("change", () => {
  if (webGpuEpicInput.checked) {
    webGpuUltraInput.checked = true;
    sbEpicRiskBox.hidden = false;
    sbEpicSuperResBox.hidden = false;
    if (!userSettings.epicRiskAccepted) {
      updateWebGpuUltraStatus();
      sbEpicAcceptRiskInput.focus();
      return;
    }
  } else {
    sbEpicRiskBox.hidden = true;
    sbEpicSuperResBox.hidden = true;
  }
  void configureWebGpuUltra(webGpuEpicInput.checked || webGpuUltraInput.checked, webGpuEpicInput.checked);
});
sbEpicAcceptRiskInput.addEventListener("change", () => {
  const accepted = sbEpicAcceptRiskInput.checked;
  userSettings.epicRiskAccepted = accepted;
  if (cfgEpicAcceptRiskInput) cfgEpicAcceptRiskInput.checked = accepted;
  saveUserSettings(userSettings);
  if (accepted) {
    webGpuUltraInput.checked = true;
    webGpuEpicInput.checked = true;
    void configureWebGpuUltra(true, true);
  } else if (webGpuEpicInput.checked) {
    webGpuEpicInput.checked = false;
    sbEpicRiskBox.hidden = true;
    sbEpicSuperResBox.hidden = true;
    if (cfgEpicRiskBox) cfgEpicRiskBox.hidden = true;
    const fallbackTier: GraphicsTier = isNativeWebGpu ? "webgpu-ultra" : (highQualityEnvironmentInput.checked ? "high-quality" : "standard");
    userSettings.graphicsTier = fallbackTier;
    saveUserSettings(userSettings);
    updateWebGpuUltraStatus();
  } else {
    updateWebGpuUltraStatus();
  }
});
webGpuUltraStatusElement.addEventListener("click", (event) => {
  if (webGpuUltraStatus !== "failed") return;
  event.preventDefault();
  userSettings.graphicsTier = "webgpu-ultra";
  saveUserSettings(userSettings);
  location.reload();
});

if (bootedRenderer.epicRiskGatePending) {
  const epicGateModal = document.createElement("div");
  epicGateModal.className = "restart-confirm-modal";
  epicGateModal.id = "epicRiskGateModal";
  epicGateModal.setAttribute("role", "alertdialog");
  epicGateModal.setAttribute("aria-modal", "true");
  epicGateModal.setAttribute("aria-labelledby", "epicGateRiskTitle");
  epicGateModal.style.zIndex = "12500";
  const copy = getEpicRiskCopy(userSettings.language === "zh-CN", bootedRenderer.epicCapabilityWarnings);
  epicGateModal.innerHTML = `<div class="restart-confirm-card" style="max-width:560px;border:1px solid rgba(255,210,122,0.75);background:rgba(18,13,6,0.96);color:#ffe8b8">
    <h2 id="epicGateRiskTitle" style="color:#ffd88a;margin-top:0">${copy.title}</h2>
    <p id="epicGateRiskText" style="font:12px/1.55 'IBM Plex Mono',monospace;color:#f4dfb2;margin:0 0 12px">${copy.body}</p>
    <label class="sandbox-toggle" style="margin:0 0 14px;color:#fff2d1"><input id="epicGateAcceptRisk" type="checkbox"> <span id="epicGateAcceptLabel">${copy.checkbox}</span></label>
    <div class="restart-confirm-actions">
      <button type="button" class="hud-btn" id="epicGateCancelBtn">${copy.cancelBtn}</button>
      <button type="button" class="hud-btn primary" id="epicGateConfirmBtn" disabled style="border-color:#ffd88a;background:#4a3510;color:#fff2d1">${copy.confirmBtn}</button>
    </div>
  </div>`;
  document.body.appendChild(epicGateModal);
  epicGateRiskTitle = epicGateModal.querySelector("#epicGateRiskTitle") as HTMLElement;
  epicGateRiskText = epicGateModal.querySelector("#epicGateRiskText") as HTMLElement;
  epicGateAcceptLabel = epicGateModal.querySelector("#epicGateAcceptLabel") as HTMLElement;
  const gateCheck = epicGateModal.querySelector("#epicGateAcceptRisk") as HTMLInputElement;
  const gateConfirm = epicGateModal.querySelector("#epicGateConfirmBtn") as HTMLButtonElement;
  const gateCancel = epicGateModal.querySelector("#epicGateCancelBtn") as HTMLButtonElement;
  gateCheck.addEventListener("change", () => {
    gateConfirm.disabled = !gateCheck.checked;
  });
  gateConfirm.addEventListener("click", () => {
    if (!gateCheck.checked) return;
    userSettings.epicRiskAccepted = true;
    userSettings.graphicsTier = "webgpu-epic";
    saveUserSettings(userSettings);
    sbEpicAcceptRiskInput.checked = true;
    if (cfgEpicAcceptRiskInput) cfgEpicAcceptRiskInput.checked = true;
    location.reload();
  });
  gateCancel.addEventListener("click", () => {
    epicGateModal.remove();
    if (userSettings.graphicsTier === "webgpu-epic") {
      userSettings.graphicsTier = bootedRenderer.activeTier;
      saveUserSettings(userSettings);
    }
    webGpuEpicInput.checked = false;
    sbEpicRiskBox.hidden = true;
    updateWebGpuUltraStatus();
  });
  gateCheck.focus();
}
updateWebGpuUltraStatus();
const airPresetField = document.createElement("label");
airPresetField.className = "sandbox-field";
airPresetField.innerHTML = `<span>AIR PRESET</span><select id="sbAirPreset">${Object.entries(
  AIR_SCENARIO_PRESETS,
)
  .map(
    ([id, preset]) =>
      `<option value="${id}">${preset.label} / ${preset.description}</option>`,
  )
  .join("")}</select>`;
sandbox.insertBefore(airPresetField, sandbox.querySelector("#sbStart"));
const airPresetInput = airPresetField.querySelector(
  "select",
) as HTMLSelectElement;
let pureAirCombatStart = false;
const pureAirStartButton = document.createElement("button");
pureAirStartButton.id = "sbStartPureAir";
pureAirStartButton.textContent = "START PURE AIR COMBAT / F-14A VS MIG-29A";
pureAirStartButton.style.cssText =
  "margin-top:10px;width:100%;border:1px solid #5f8fe8;background:#101f3a;color:#d8e6ff;padding:11px;cursor:pointer;letter-spacing:1px";
sandbox.insertBefore(pureAirStartButton, sandbox.querySelector("#sbStart"));
pureAirStartButton.onclick = () => {
  pureAirCombatStart = true;
  airScenarioInput.checked = true;
  airPresetInput.value = "fighter";
  wave2Select.value = "NONE";
  const start = sandbox.querySelector("#sbStart") as HTMLButtonElement;
  start.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  start.click();
};

const airScenarioContext = createAirScenarioContext(() => {
  const blueVelocity = new THREE.Vector3(
    Math.cos(defender.rotation.y) * shipSpeedKnots * 0.005144,
    0,
    -Math.sin(defender.rotation.y) * shipSpeedKnots * 0.005144,
  );
  const redShipTel = enemyPlatform
    ? (() => {
        const totalSlots = Math.max(1, enemyPlatform!.hardpointState.size);
        const readySlots = [...enemyPlatform!.hardpointState.values()].filter((s) => s === "ready").length;
        const redDef = activeScenarioSession?.surfacePlatform();
        const redDocForce = redDef ? activeScenarioDocument?.forces.find((f) => f.id === redDef.id) : undefined;
        return {
          health: Math.max(0, Math.min(1, enemyPlatform!.hullIntegrity / 100)),
          antiShipAmmoRatio: readySlots / totalSlots,
          ammoCount: readySlots,
          launcherReady: readySlots > 0 && !enemyPlatform!.destroyed,
          radarSilent: !opforRadarEnabled,
          aiControl: redDocForce?.aiControl ?? "acommander",
        };
      })()
    : null;
  const acommanderExclusionZones = (activeScenarioDocument?.zones ?? [])
    .filter((z) => z.kind === "exclusion")
    .map((z) => ({ id: z.id, center: z.center, radius: z.radius, kind: "exclusion" as const }));
  const acommanderWeatherFronts = (activeScenarioDocument?.zones ?? [])
    .filter((z) => z.kind === "weather-front")
    .map((z) => ({
      id: z.id,
      center: z.center,
      radius: z.radius,
      kind: "weather-front" as const,
      radarAttenuation: z.weather?.radarAttenuation ?? 0.45,
    }));
  const redShip: TargetableEntity | null = enemyPlatform
    ? createShipTarget({
        id: "red-surface-ship",
        side: "red",
        position: enemyPlatform.model.position,
        velocity: enemyPlatform.velocity,
        radarCrossSection: enemyPlatform.definition.radarCrossSection,
        alive: !enemyPlatform.destroyed,
        applyDamage: (damage) => {
          if (!enemyPlatform) return;
          enemyPlatform.hullIntegrity = Math.max(
            0,
            enemyPlatform.hullIntegrity - damage,
          );
          if (enemyPlatform.hullIntegrity <= 0) enemyPlatform.destroyed = true;
        },
      })
    : null;
  let primaryRedForceId: string | null = null;
  const extraRedShipTargets: TargetableEntity[] = [];
  for (const [platformId, platform] of enemyPlatformsById) {
    if (platform === enemyPlatform) {
      primaryRedForceId = platformId;
      continue;
    }
    extraRedShipTargets.push(
      createShipTarget({
        id: platformId,
        side: "red",
        position: platform.model.position,
        velocity: platform.velocity,
        radarCrossSection: platform.definition.radarCrossSection,
        alive: !platform.destroyed,
        applyDamage: (damage) => {
          platform.hullIntegrity = Math.max(0, platform.hullIntegrity - damage);
          if (platform.hullIntegrity <= 0) platform.destroyed = true;
        },
      }),
    );
  }
  const blueLinkEntity = createShipTarget({
    id: "blue-surface-ship",
    side: "blue",
    position: defender.position,
    velocity: blueVelocity,
    radarCrossSection: activeShip.platform.radarRcs,
    alive: hullIntegrity > 0,
    applyDamage: () => undefined,
  });
  const blueLinkReports = [...combatPicture.tracks.values()]
    .map((track) => {
      const target = defenseTargetForSource(track.sourceId);
      if (!target?.entity) return null;
      return {
        targetId: String(track.sourceId),
        position: track.position,
        velocity: track.velocity,
        quality: track.quality,
        uncertainty: uncertaintyMetersToWorld(track.uncertainty, worldUnitsPerKm),
        lastUpdate: track.lastSeen,
        classification:
          target.entity.kind === "aircraft"
            ? ("aircraft" as const)
            : target.entity.kind === "ship"
              ? ("ship" as const)
              : ("unknown" as const),
        source: "local-radar" as const,
        engagementQuality: "weapon" as const,
        originSensorId: `blue-surface-ship:${track.sensorContributors.join("+")}`,
        observationId: `blue-surface-ship:${track.id}:${track.lastSeen.toFixed(3)}`,
      };
    })
    .filter((track) => track !== null);
  return {
    bluePosition: defender.position,
    blueVelocity,
    blueRcs: activeShip.platform.radarRcs,
    blueAlive: hullIntegrity > 0,
    additionalTargets: [...(fleetIntegration?.companionTargets() ?? []), ...extraRedShipTargets],
    targetAliases: (() => {
      const entries: Array<[string, string]> = [];
      if (activeScenarioDocument) {
        for (const force of activeScenarioDocument.forces) {
          if (force.kind === "ship" && force.side === "blue" && force.formationRole === "command") {
            entries.push([force.id, "blue-surface-ship"]);
          }
        }
      }
      if (primaryRedForceId && primaryRedForceId !== "red-surface-ship") {
        entries.push([primaryRedForceId, "red-surface-ship"]);
      }
      return entries.length > 0 ? Object.fromEntries(entries) : undefined;
    })(),
    redShip,
    redShipTelemetry: redShipTel,
    acommanderExclusionZones,
    acommanderWeatherFronts,
    datalinkEra: datalinkEraInput.value as DatalinkEra,
    datalinkEnabled: link16Input.checked,
    link16Enabled: link16Input.checked,
    sovietCommandEra: sovietCommandEraInput.value as SovietCommandEra,
    sovietCommandEnabled: sovietCommandInput.checked,
    advancedAirAiEnabled: advancedAirAiInput.checked,
    localWeatherAt: activeCompiledScenario
      ? (position) => activeCompiledScenario!.weatherFronts.effectAt(position, elapsed)
      : undefined,
    applyBlueDamage: (damage, hitPoint) => {
      hullIntegrity = Math.max(0, hullIntegrity - damage);
      airShipHits++;
      airShipDamage += damage;
      leakers++;
      createExplosion(hitPoint.clone());
      flashCombat("impact");
      const localImpact = defender.worldToLocal(hitPoint.clone()),
        zone =
          activeShip.damageModel.zones.find(
            (candidate) => localImpact.x > candidate.minX,
          ) ??
          activeShip.damageModel.zones[activeShip.damageModel.zones.length - 1],
        primary = zone.systems[airShipHits % zone.systems.length];
      damageSubsystem(
        primary,
        damage * 0.62,
        false,
        Math.atan2(-localImpact.z, localImpact.x),
      );
      log(
        `AIR-LAUNCHED MISSILE IMPACT / ${damage.toFixed(0)}% DAMAGE / ${subsystems[primary].label} PRIMARY / HULL ${hullIntegrity.toFixed(0)}%`,
      );
      phaseEl.textContent =
        hullIntegrity > 0 ? "DAMAGE CONTROL" : "SHIP DISABLED";
    },
    countermeasures: (targetId: string) => {
      const fleetCountermeasures = fleetIntegration?.countermeasures(targetId);
      if (fleetCountermeasures) return fleetCountermeasures;
      if (targetId !== "blue-surface-ship") return null;
      return {
        ecmEnabled: shipEcmEnabled,
        ecmStrength: DEFAULT_SURFACE_CONFIG.shipEcmStrength,
        ecmHealth: subsystemHealth("ecm"),
        burnThroughRange: DEFAULT_SURFACE_CONFIG.shipEcmBurnThroughRange,
        decoys: chaffClouds
          .filter((cloud) => cloud.side === "ship" && cloud.rcs > 0.1)
          .map((cloud) => ({ position: cloud.position, rcs: cloud.rcs })),
      };
    },
    requestShipCountermeasure: ({ targetId, threatPosition }) =>
      fleetIntegration?.requestCountermeasure(targetId, threatPosition, elapsed)
      || (shipEcmEnabled && targetId === "blue-surface-ship" &&
        deployShipChaffAt(threatPosition)),
    tacticalNetworkParticipants: [
      {
        entity: blueLinkEntity,
        terminalHealth: Math.min(
          subsystemHealth("primaryRadar"),
          subsystemHealth("secondaryRadar"),
        ),
        timeSyncQuality: 0.97,
        reports: blueLinkReports,
      },
    ],
  };
});
function applyPlatformScenarioHealth(platform: EnemyPlatformInstance) {
  platform.subsystemHealth.set(
    "point-defense",
    THREE.MathUtils.clamp(numberInput("#sbOpforPointDefenseHealth"), 0, 100),
  );
  platform.subsystemHealth.set(
    "bazalt-canisters",
    THREE.MathUtils.clamp(numberInput("#sbOpforStrikeLauncherHealth"), 0, 100),
  );
  platform.subsystemHealth.set(
    "strike-control",
    THREE.MathUtils.clamp(numberInput("#sbOpforFireControlHealth"), 0, 100),
  );
  platform.subsystemHealth.set(
    "electronic-warfare",
    THREE.MathUtils.clamp(numberInput("#sbOpforEcmHealth"), 0, 100),
  );
  platform.subsystemHealth.set(
    "countermeasures",
    THREE.MathUtils.clamp(numberInput("#sbOpforDecoyHealth"), 0, 100),
  );
  platform.subsystemHealth.set(
    "damage-control",
    THREE.MathUtils.clamp(numberInput("#sbOpforDamageControlHealth"), 0, 100),
  );
}
const pickPlacement = document.createElement("button");
pickPlacement.textContent = "PICK FORMATION CENTER ON RADAR";
pickPlacement.style.cssText =
  "margin-top:12px;width:100%;border:1px solid #547d82;background:#0a2229;color:#9fd3d1;padding:8px;cursor:pointer";
sandbox.insertBefore(pickPlacement, sandbox.querySelector("#sbStart"));
pickPlacement.onclick = () => {
  placementMode = "enemy";
  pickPlacement.textContent = "CLICK TACTICAL RADAR...";
  if (lobbyActive) document.body.classList.add("lobby-radar-pick");
};
const pickShip = document.createElement("button");
pickShip.id = "pickShip";
pickShip.textContent = `PICK ${activeShip.name} ON RADAR`;
pickShip.style.cssText = pickPlacement.style.cssText;
sandbox.insertBefore(pickShip, sandbox.querySelector("#sbStart"));
pickShip.onclick = () => {
  placementMode = "ship";
  pickShip.textContent = "CLICK TACTICAL RADAR...";
  if (lobbyActive) document.body.classList.add("lobby-radar-pick");
};
const patternWrap = document.createElement("label");
patternWrap.innerHTML =
  'LAUNCH PATTERN<select id="sbPattern"><option value="RIPPLE">RIPPLE / ONE BY ONE</option><option value="SALVO">SALVO / SIMULTANEOUS</option><option value="WAVES">WAVES / GROUPS OF FOUR</option></select>';
patternWrap.style.cssText = "display:block;margin-top:12px";
sandbox.insertBefore(patternWrap, pickPlacement);
const patternSelect = patternWrap.querySelector("select") as HTMLSelectElement;
patternSelect.style.cssText =
  "display:block;width:100%;margin-top:6px;background:#0a252d;border:1px solid #315f63;color:#d5edf0;padding:7px";
patternSelect.remove(2);
patternSelect.onchange = () => {
  if (patternSelect.value === "SALVO")
    (sandbox.querySelector("#sbInterval") as HTMLInputElement).value = "0";
};
const sandboxGrid = sandbox.querySelector(".sandbox-grid")!;
for (const [label, id, value] of [
  ["SHIP X", "sbShipX", "0"],
  ["SHIP Z", "sbShipZ", "40"],
]) {
  const field = document.createElement("label");
  field.textContent = label;
  const input = document.createElement("input");
  input.id = id;
  input.type = "number";
  input.value = value;
  input.style.cssText =
    "display:block;width:100%;margin-top:6px;background:#0a252d;border:1px solid #315f63;color:#d5edf0;padding:7px";
  field.appendChild(input);
  sandboxGrid.appendChild(field);
}
const shipField = document.createElement("label"),
  shipOptions = SHIP_CATALOG.map(
    (ship) =>
      `<option value="${ship.id}">${ship.name} / ${ship.hullNumber} / ${ship.launcher.displayName}</option>`,
  ).join("");
shipField.innerHTML = `DEFENDING SHIP<select id="sbShip">${shipOptions}</select>`;
const shipSelect = shipField.querySelector("select") as HTMLSelectElement;
const platformField = document.createElement("label");
platformField.innerHTML = `ATTACK ORIGIN<select id="sbPlatform"><option value="AIRBORNE">AIRBORNE FORMATION / LEGACY</option>${ENEMY_PLATFORM_DEFINITIONS.map((platform) => `<option value="${platform.id}">${platform.name} / ${platform.className}</option>`).join("")}</select>`;
const platformSelect = platformField.querySelector(
  "select",
) as HTMLSelectElement;
const sandboxWeaponSelect = sandbox.querySelector(
  "#sbWeapon",
) as HTMLSelectElement;
function syncWeaponOptions() {
  sandboxWeaponSelect.replaceChildren(
    ...activeShip.launcher.compatibleWeapons.map((weapon) => {
      const option = document.createElement("option");
      option.value = option.textContent = weapon;
      return option;
    }),
  );
  selectedWeapon = activeShip.launcher.compatibleWeapons[0];
  sandboxWeaponSelect.value = selectedWeapon;
}
syncWeaponOptions();
shipSelect.style.cssText =
  "display:block;width:100%;margin-top:6px;background:#0a252d;border:1px solid #315f63;color:#d5edf0;padding:7px";
platformSelect.style.cssText = shipSelect.style.cssText;
sandboxGrid.insertBefore(shipField, sandboxGrid.firstChild);
sandboxGrid.insertBefore(platformField, shipField.nextSibling);
function syncPlatformThreatOptions() {
  const selection = platformSelect.value as EnemyPlatformType | "AIRBORNE";
  if (selection !== "AIRBORNE") {
    const range = getEnemyPlatformDefinition(selection).defaultScenarioRange;
    (sandbox.querySelector("#sbX") as HTMLInputElement).value = String(
      numberInput("#sbShipX"),
    );
    (sandbox.querySelector("#sbZ") as HTMLInputElement).value = String(
      numberInput("#sbShipZ") - range,
    );
  }
  const compatible =
    selection === "AIRBORNE"
      ? THREAT_DEFINITIONS.map((definition) => definition.id)
      : getEnemyPlatformDefinition(selection).weaponSlots.flatMap((slot) => [
          ...slot.compatibleThreats,
        ]);
  const threatSelector = sandbox.querySelector("#sbType") as HTMLSelectElement;
  const previous = threatSelector.value as EnemyType;
  threatSelector.replaceChildren(
    ...compatible.map((id) => {
      const option = document.createElement("option");
      option.value = option.textContent = id;
      return option;
    }),
  );
  const next = compatible.includes(previous) ? previous : compatible[0];
  threatSelector.value = next;
  const secondWaveSelector = sandbox.querySelector(
    "#sbType2",
  ) as HTMLSelectElement | null;
  if (secondWaveSelector)
    secondWaveSelector.replaceChildren(
      Object.assign(document.createElement("option"), {
        value: "NONE",
        textContent: "NONE",
      }),
      ...compatible.map((id) =>
        Object.assign(document.createElement("option"), {
          value: id,
          textContent: id,
        }),
      ),
    );
  const definition = getThreatDefinition(next);
  (sandbox.querySelector("#sbAltitude") as HTMLInputElement).value = String(
    definition.profile.cruiseAltitude,
  );
  if (selection !== "AIRBORNE") {
    const platform = getEnemyPlatformDefinition(selection);
    const capacity = platform.weaponSlots.reduce(
      (total, slot) => total + slot.capacity,
      0,
    );
    const countInput = sandbox.querySelector("#sbCount") as HTMLInputElement;
    countInput.max = String(capacity);
    countInput.value = String(
      Math.min(capacity, Math.max(1, Number(countInput.value))),
    );
  } else {
    (sandbox.querySelector("#sbCount") as HTMLInputElement).max = "24";
  }
}
platformSelect.onchange = syncPlatformThreatOptions;
// The default sandbox path should exercise the platform-vs-ship battle.
platformSelect.value = ENEMY_PLATFORM_DEFINITIONS[0]?.id ?? "AIRBORNE";
syncPlatformThreatOptions();
shipSelect.onchange = () => {
  configureShip(shipSelect.value as ShipClass);
  syncWeaponOptions();
  const defaults = activeShip.ammo;
  (sandbox.querySelector("#sbRim") as HTMLInputElement).value = String(
    defaults.rim67,
  );
  (sandbox.querySelector("#sbSm2") as HTMLInputElement).value = String(
    defaults.sm2mr,
  );
  (sandbox.querySelector("#sbSm2er") as HTMLInputElement).value = String(
    defaults.sm2er,
  );
  const rim165El = sandbox.querySelector("#sbRim165") as HTMLInputElement | null;
  if (rim165El) rim165El.value = String(defaults.rim165 ?? 0);
  (sandbox.querySelector("#sbCiws") as HTMLInputElement).value = String(
    defaults.ciws,
  );
  (sandbox.querySelector("#sbHarpoon") as HTMLInputElement).value = String(
    activeShip.surfaceStrike?.magazine ?? 0,
  );
  (sandbox.querySelector("#sbChannels") as HTMLInputElement).value = String(
    defaults.channels,
  );
  (sandbox.querySelector("#sbIlluminators") as HTMLInputElement).value = String(
    defaults.illuminators,
  );
  (sandbox.querySelector("#sbLauncherFwdHealth") as HTMLInputElement).value =
    "100";
  (sandbox.querySelector("#sbLauncherAftHealth") as HTMLInputElement).value =
    "100";
  (
    sandbox.querySelector("#sbOpforPointDefenseHealth") as HTMLInputElement
  ).value = "100";
  (
    sandbox.querySelector("#sbOpforStrikeLauncherHealth") as HTMLInputElement
  ).value = "100";
  (
    sandbox.querySelector("#sbOpforFireControlHealth") as HTMLInputElement
  ).value = "100";
  (sandbox.querySelector("#sbOpforEcmHealth") as HTMLInputElement).value =
    "100";
  (sandbox.querySelector("#sbOpforDecoyHealth") as HTMLInputElement).value =
    "100";
  (
    sandbox.querySelector("#sbOpforDamageControlHealth") as HTMLInputElement
  ).value = "100";
};
for (const [label, id, value, max] of [
  ["RIM-67 MAGAZINE", "sbRim", String(activeShip.ammo.rim67), "48"],
  ["SM-2MR MAGAZINE", "sbSm2", String(activeShip.ammo.sm2mr), "96"],
  ["SM-2ER MAGAZINE", "sbSm2er", String(activeShip.ammo.sm2er), "64"],
  ["RIM-165 RCS MAG", "sbRim165", String(activeShip.ammo.rim165 ?? 0), "48"],
  ["CIWS ROUNDS", "sbCiws", String(activeShip.ammo.ciws), "6000"],
  [
    "RGM-84 HARPOON MAGAZINE",
    "sbHarpoon",
    String(activeShip.surfaceStrike?.magazine ?? 0),
    "16",
  ],
]) {
  const field = document.createElement("label");
  field.textContent = label;
  const input = document.createElement("input");
  input.id = id;
  input.type = "number";
  input.min = "0";
  input.max = max;
  input.value = value;
  input.style.cssText =
    "display:block;width:100%;margin-top:6px;background:#0a252d;border:1px solid #315f63;color:#d5edf0;padding:7px";
  field.appendChild(input);
  sandboxGrid.appendChild(field);
}
const channelField = document.createElement("label");
channelField.textContent = "SAM FIRE CHANNELS";
const channelInput = document.createElement("input");
channelInput.id = "sbChannels";
channelInput.type = "number";
channelInput.min = "1";
channelInput.max = "8";
channelInput.value = "3";
channelInput.style.cssText =
  "display:block;width:100%;margin-top:6px;background:#0a252d;border:1px solid #315f63;color:#d5edf0;padding:7px";
channelField.appendChild(channelInput);
sandboxGrid.appendChild(channelField);
const illuminatorField = document.createElement("label");
illuminatorField.textContent = "TERMINAL ILLUMINATORS";
const illuminatorInput = channelInput.cloneNode() as HTMLInputElement;
illuminatorInput.id = "sbIlluminators";
illuminatorInput.max = "4";
illuminatorInput.value = "2";
illuminatorField.appendChild(illuminatorInput);
sandboxGrid.appendChild(illuminatorField);
for (const [label, id] of [
  ["FWD LAUNCHER HEALTH", "sbLauncherFwdHealth"],
  ["AFT LAUNCHER HEALTH", "sbLauncherAftHealth"],
  ["OPFOR POINT DEFENSE HEALTH", "sbOpforPointDefenseHealth"],
  ["OPFOR STRIKE LAUNCHER HEALTH", "sbOpforStrikeLauncherHealth"],
  ["OPFOR FIRE CONTROL HEALTH", "sbOpforFireControlHealth"],
  ["OPFOR ECM HEALTH", "sbOpforEcmHealth"],
  ["OPFOR DECOY LAUNCHER HEALTH", "sbOpforDecoyHealth"],
  ["OPFOR DAMAGE CONTROL HEALTH", "sbOpforDamageControlHealth"],
]) {
  const field = document.createElement("label");
  field.textContent = label;
  const input = document.createElement("input");
  input.id = id;
  input.type = "number";
  input.min = "0";
  input.max = "100";
  input.value = "100";
  input.style.cssText = channelInput.style.cssText;
  field.appendChild(input);
  sandboxGrid.appendChild(field);
}
const wave2Type = document.createElement("label");
wave2Type.innerHTML = `SECOND WAVE TYPE<select id="sbType2"><option value="NONE">NONE</option>${threatOptions}</select>`;
const wave2Select = wave2Type.querySelector("select") as HTMLSelectElement;
wave2Select.style.cssText =
  "display:block;width:100%;margin-top:6px;background:#0a252d;border:1px solid #315f63;color:#d5edf0;padding:7px";
sandboxGrid.appendChild(wave2Type);
for (const [label, id, value, max] of [
  ["SECOND WAVE COUNT", "sbCount2", "4", "12"],
  ["SECOND WAVE DELAY", "sbDelay2", "10", "60"],
]) {
  const field = document.createElement("label");
  field.textContent = label;
  const input = document.createElement("input");
  input.id = id;
  input.type = "number";
  input.min = "0";
  input.max = max;
  input.value = value;
  input.style.cssText =
    "display:block;width:100%;margin-top:6px;background:#0a252d;border:1px solid #315f63;color:#d5edf0;padding:7px";
  field.appendChild(input);
  sandboxGrid.appendChild(field);
}
const presets = document.createElement("div");
presets.style.cssText =
  "display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-top:12px";
sandbox.insertBefore(presets, patternWrap);
function presetButton(
  text: string,
  kind: EnemyType,
  count: number,
  interval: number,
  altitude: number,
  spread: number,
  range: number,
) {
  const b = document.createElement("button");
  b.textContent = text;
  b.style.cssText =
    "flex:1;border:1px solid #3d6f73;background:#09232a;color:#9fd3d1;padding:7px;font-size:9px;cursor:pointer";
  b.onclick = () => {
    platformSelect.value = "AIRBORNE";
    syncPlatformThreatOptions();
    (sandbox.querySelector("#sbType") as HTMLSelectElement).value = kind;
    (sandbox.querySelector("#sbCount") as HTMLInputElement).value =
      String(count);
    (sandbox.querySelector("#sbInterval") as HTMLInputElement).value =
      String(interval);
    (sandbox.querySelector("#sbAltitude") as HTMLInputElement).value =
      String(altitude);
    (sandbox.querySelector("#sbSpread") as HTMLInputElement).value =
      String(spread);
    (sandbox.querySelector("#sbZ") as HTMLInputElement).value = String(-range);
  };
  presets.appendChild(b);
}
for (const definition of THREAT_DEFINITIONS) {
  const preset = definition.preset;
  presetButton(
    preset.label,
    definition.id,
    preset.count,
    preset.interval,
    preset.altitude,
    preset.spread,
    preset.range,
  );
}
const threatSelect = sandbox.querySelector("#sbType") as HTMLSelectElement;
threatSelect.onchange = () => {
  const profile = incomingProfiles[threatSelect.value as EnemyType];
  (sandbox.querySelector("#sbAltitude") as HTMLInputElement).value = String(
    profile.cruiseAltitude,
  );
  (sandbox.querySelector("#sbZ") as HTMLInputElement).value = String(
    platformSelect.value === "AIRBORNE"
      ? -profile.defaultRange
      : numberInput("#sbShipZ") -
          getEnemyPlatformDefinition(platformSelect.value as EnemyPlatformType)
            .defaultScenarioRange,
  );
};

const scenarioField = document.createElement("label");
scenarioField.className = "sandbox-field";
scenarioField.innerHTML = `<span>SCENARIO</span><select id="sbScenario"><option value="sandbox-custom" selected>CUSTOM SANDBOX / V1.20 CONTROLS</option>${BUILT_IN_SCENARIOS.map((scenario) => `<option value="${scenario.id}">${scenario.metadata.subtitle ?? scenario.metadata.title} / ${scenario.metadata.year}</option>`).join("")}</select>`;
sandbox.insertBefore(scenarioField, sandbox.firstElementChild?.nextSibling ?? sandbox.firstChild);
const scenarioInput = scenarioField.querySelector("select") as HTMLSelectElement;
const scenarioIo = document.createElement("div");
scenarioIo.className = "scenario-io-controls";
scenarioIo.innerHTML = '<button type="button" data-import>IMPORT SCENARIO JSON</button><button type="button" data-copy>COPY BUILT-IN</button><button type="button" data-export>EXPORT SCENARIO JSON</button><button type="button" data-editor>SCENARIO EDITOR</button><input type="file" accept="application/json,.json" hidden>';
sandbox.insertBefore(scenarioIo, scenarioField.nextSibling);
const scenarioFileInput = scenarioIo.querySelector("input") as HTMLInputElement;

// Assemble immersive left-docked Mission Lobby + expandable 4-tab Advanced Sandbox drawer
const lobbyHeader = sandbox.querySelector(".sandbox-header") as HTMLElement;
const lobbyStartBtn = sandbox.querySelector("#sbStart") as HTMLButtonElement;
const lobbyHeaderTop = document.createElement("div");
lobbyHeaderTop.className = "lobby-header-top";
const lobbyKicker = lobbyHeader.querySelector(".sandbox-kicker") as HTMLElement;
const lobbyTierBadge = document.createElement("span");
lobbyTierBadge.id = "lobbyTierBadge";
lobbyTierBadge.className = "lobby-tier-badge";
lobbyHeaderTop.append(lobbyKicker, lobbyTierBadge);
const lobbyTitle = lobbyHeader.querySelector("h2") as HTMLElement;
const lobbySubtitle = document.createElement("p");
lobbySubtitle.className = "lobby-subtitle";
lobbyHeader.replaceChildren(lobbyHeaderTop, lobbyTitle, lobbySubtitle);

const lobbyPrimaryCard = document.createElement("section");
lobbyPrimaryCard.className = "lobby-primary-card";
const lobbyCardBody = document.createElement("div");
lobbyCardBody.className = "lobby-card-body";
const lobbyCardFooter = document.createElement("div");
lobbyCardFooter.className = "lobby-card-footer";

const modeSection = document.createElement("div");
modeSection.className = "lobby-section";
const modeSectionLabel = document.createElement("div");
modeSectionLabel.className = "lobby-section-label";
const modeGrid = document.createElement("div");
modeGrid.className = "lobby-mode-grid";
const LOBBY_MODES = [
  { id: "standard" as const },
  { id: "blackout" as const },
  { id: "fleet" as const },
  { id: "pure-air" as const },
];
const modeCardEls = new Map<LobbyModeId, HTMLButtonElement>();
for (const mode of LOBBY_MODES) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "lobby-mode-card";
  btn.dataset.mode = mode.id;
  btn.innerHTML = `<span class="lobby-mode-tag"></span><strong></strong><small></small>`;
  btn.addEventListener("click", () => {
    activeLobbyMode = mode.id;
    if (mode.id === "standard") {
      pureAirCombatStart = false;
      scenarioInput.value = "sandbox-custom";
      applyScenarioToSandbox(null);
      platformSelect.value = ENEMY_PLATFORM_DEFINITIONS[0]?.id ?? "AIRBORNE";
      syncPlatformThreatOptions();
      (sandbox.querySelector("#sbCount") as HTMLInputElement).value = String(defaultThreatPreset.count);
      (sandbox.querySelector("#sbInterval") as HTMLInputElement).value = String(defaultThreatPreset.interval);
      (sandbox.querySelector("#sbSpread") as HTMLInputElement).value = String(defaultThreatPreset.spread);
      fleetScenarioInput.checked = false;
      fleetModeEnabled = false;
      airScenarioInput.checked = true;
      rebuildFleetIntegration();
    } else if (mode.id === "blackout") {
      pureAirCombatStart = false;
      scenarioInput.value = "full-spectrum-blackout";
      scenarioInput.dispatchEvent(new Event("change"));
    } else if (mode.id === "fleet") {
      pureAirCombatStart = false;
      scenarioInput.value = "sandbox-custom";
      applyScenarioToSandbox(null);
      (sandbox.querySelector("#sbCount") as HTMLInputElement).value = String(defaultThreatPreset.count);
      (sandbox.querySelector("#sbInterval") as HTMLInputElement).value = String(defaultThreatPreset.interval);
      (sandbox.querySelector("#sbSpread") as HTMLInputElement).value = String(defaultThreatPreset.spread);
      fleetScenarioInput.checked = true;
      fleetModeEnabled = true;
      airScenarioInput.checked = true;
      link16Input.checked = true;
      rebuildFleetIntegration();
    } else if (mode.id === "pure-air") {
      pureAirCombatStart = true;
      scenarioInput.value = "sandbox-custom";
      applyScenarioToSandbox(null);
      airScenarioInput.checked = true;
      airPresetInput.value = "fighter";
      wave2Select.value = "NONE";
    }
    syncLobbyUiFromControls?.();
  });
  modeCardEls.set(mode.id, btn);
  modeGrid.appendChild(btn);
}
modeSection.append(modeSectionLabel, modeGrid);

const shipSection = document.createElement("div");
shipSection.className = "lobby-section";
const shipSectionLabel = document.createElement("div");
shipSectionLabel.className = "lobby-section-label";
const shipSegGroup = document.createElement("div");
shipSegGroup.id = "lobbyShipSeg";
shipSegGroup.className = "lobby-seg-group";
const shipSegButtons = new Map<string, HTMLButtonElement>();
for (const ship of SHIP_CATALOG) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "lobby-seg-btn";
  btn.dataset.ship = ship.id;
  const shortName = ship.name.replace(/^USS\s+/i, "");
  btn.innerHTML = `<span>${ship.hullNumber}</span><small>${shortName}</small>`;
  btn.addEventListener("click", () => {
    shipSelect.value = ship.id;
    shipSelect.dispatchEvent(new Event("change"));
    if (typeof shipSelect.onchange === "function") {
      shipSelect.onchange(new Event("change"));
    }
    syncLobbyUiFromControls?.();
  });
  shipSegButtons.set(ship.id, btn);
  shipSegGroup.appendChild(btn);
}
shipSection.append(shipSectionLabel, shipSegGroup);

const tierSection = document.createElement("div");
tierSection.className = "lobby-section";
const tierSectionLabel = document.createElement("div");
tierSectionLabel.className = "lobby-section-label";
const tierSegGroup = document.createElement("div");
tierSegGroup.id = "lobbyTierSeg";
tierSegGroup.className = "lobby-seg-group";
const tierDefs: Array<{ tier: GraphicsTier; label: string; subEn: string; subZh: string }> = [
  { tier: "standard", label: "STD", subEn: "WebGL2", subZh: "标准" },
  { tier: "high-quality", label: "HIGH", subEn: "Sky+Fog", subZh: "高画质" },
  { tier: "webgpu-ultra", label: "ULTRA", subEn: "WebGPU", subZh: "极清" },
  { tier: "webgpu-epic", label: "EPIC", subEn: "Max", subZh: "发烧" },
];
const tierSegButtons = new Map<GraphicsTier, HTMLButtonElement>();
for (const def of tierDefs) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "lobby-seg-btn";
  btn.dataset.tier = def.tier;
  btn.innerHTML = `<span>${def.label}</span><small>${def.subEn}</small>`;
  btn.addEventListener("click", () => {
    const targetTier = def.tier;
    highQualityEnvironmentInput.checked = targetTier !== "standard";
    webGpuUltraInput.checked = targetTier === "webgpu-ultra" || targetTier === "webgpu-epic";
    webGpuEpicInput.checked = targetTier === "webgpu-epic";
    if (targetTier === "webgpu-epic") {
      sbEpicRiskBox.hidden = false;
      if (!userSettings.epicRiskAccepted) {
        updateWebGpuUltraStatus();
        syncLobbyUiFromControls?.();
        sbEpicAcceptRiskInput.focus();
        return;
      }
      void configureWebGpuUltra(true, true);
    } else if (targetTier === "webgpu-ultra") {
      sbEpicRiskBox.hidden = true;
      void configureWebGpuUltra(true, false);
    } else {
      sbEpicRiskBox.hidden = true;
      userSettings.graphicsTier = targetTier;
      saveUserSettings(userSettings);
      if (isNativeWebGpu) {
        showRendererReloadPrompt(targetTier, userSettings.language === "zh-CN");
      }
      updateWebGpuUltraStatus();
    }
    syncLobbyUiFromControls?.();
  });
  tierSegButtons.set(def.tier, btn);
  tierSegGroup.appendChild(btn);
}
tierSection.append(tierSectionLabel, tierSegGroup, sbEpicRiskBox);

const chipsSection = document.createElement("div");
chipsSection.className = "lobby-section";
const chipsSectionLabel = document.createElement("div");
chipsSectionLabel.className = "lobby-section-label";
const chipRow = document.createElement("div");
chipRow.className = "lobby-chip-row";
const auroraToggleLabel = sandbox.querySelector(".aurora-toggle") as HTMLLabelElement | null;
chipRow.append(airScenarioField, fleetScenarioField);
if (auroraToggleLabel) chipRow.appendChild(auroraToggleLabel);
chipsSection.append(chipsSectionLabel, chipRow);

lobbyCardBody.append(modeSection, shipSection, tierSection, chipsSection);

// Compact footer CTA + secondary buttons
pureAirStartButton.className = "lobby-secondary-btn pure-air";
pureAirStartButton.removeAttribute("style");
const scenarioEditorBtn = document.createElement("button");
scenarioEditorBtn.id = "sbScenarioEditor";
scenarioEditorBtn.type = "button";
scenarioEditorBtn.className = "lobby-secondary-btn editor";
scenarioEditorBtn.addEventListener("click", () => {
  window.location.href = "./scenario-editor.html";
});
const advancedToggleBtn = document.createElement("button");
advancedToggleBtn.id = "sbAdvancedToggle";
advancedToggleBtn.type = "button";
advancedToggleBtn.className = "lobby-secondary-btn";
advancedToggleBtn.setAttribute("aria-expanded", "false");
const footerSecondary = document.createElement("div");
footerSecondary.className = "lobby-footer-secondary";
footerSecondary.append(pureAirStartButton, scenarioEditorBtn, advancedToggleBtn);
lobbyCardFooter.append(lobbyStartBtn, footerSecondary);
lobbyPrimaryCard.append(lobbyHeader, lobbyCardBody, lobbyCardFooter);

// Advanced 4-tab drawer
const advDrawer = document.createElement("aside");
advDrawer.className = "lobby-advanced-drawer";
advDrawer.id = "lobbyAdvancedDrawer";
advDrawer.hidden = true;
const advHeader = document.createElement("div");
advHeader.className = "lobby-adv-header";
const advTitle = document.createElement("h3");
const advCloseBtn = document.createElement("button");
advCloseBtn.type = "button";
advCloseBtn.className = "lobby-adv-close";
advCloseBtn.setAttribute("aria-label", "Close advanced sandbox");
advCloseBtn.textContent = "✕";
advHeader.append(advTitle, advCloseBtn);

const advTabBar = document.createElement("div");
advTabBar.className = "lobby-adv-tabs";
type AdvTabId = "threats" | "armament" | "c2" | "scenario";
let activeAdvTab: AdvTabId = "threats";
const advTabs: Array<{ id: AdvTabId; en: string; zh: string }> = [
  { id: "threats", en: "THREATS", zh: "威胁与阵位" },
  { id: "armament", en: "ARMAMENT", zh: "弹药与损管" },
  { id: "c2", en: "C2 / AIR", zh: "指挥与空战" },
  { id: "scenario", en: "SCENARIO", zh: "想定与画质" },
];
const advTabButtons = new Map<AdvTabId, HTMLButtonElement>();
const advPanes = new Map<AdvTabId, HTMLDivElement>();
const advBody = document.createElement("div");
advBody.className = "lobby-adv-body";

function setActiveAdvTab(id: AdvTabId) {
  activeAdvTab = id;
  for (const [tabId, btn] of advTabButtons) {
    btn.dataset.active = String(tabId === id);
    btn.setAttribute("aria-selected", String(tabId === id));
  }
  for (const [tabId, pane] of advPanes) {
    pane.hidden = tabId !== id;
  }
}

for (const tab of advTabs) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "lobby-adv-tab";
  btn.dataset.advTab = tab.id;
  btn.textContent = tab.en;
  btn.addEventListener("click", () => setActiveAdvTab(tab.id));
  advTabButtons.set(tab.id, btn);
  advTabBar.appendChild(btn);

  const pane = document.createElement("div");
  pane.className = "lobby-adv-pane";
  pane.dataset.advPane = tab.id;
  pane.hidden = tab.id !== activeAdvTab;
  advPanes.set(tab.id, pane);
  advBody.appendChild(pane);
}

// Route existing sandboxGrid labels into the exact matching tabs without changing any #sb* IDs
function gridLabelOf(selector: string): HTMLElement | null {
  const el = sandboxGrid.querySelector(selector);
  return el?.closest("label") ?? null;
}
function appendGridItems(container: HTMLElement, selectors: string[]) {
  for (const sel of selectors) {
    const label = gridLabelOf(sel);
    if (label) container.appendChild(label);
  }
}

// Tab 1: Threats & Positioning
const threatsPane = advPanes.get("threats")!;
const threatsGrid = document.createElement("div");
threatsGrid.className = "sandbox-grid";
appendGridItems(threatsGrid, [
  "#sbShip", "#sbPlatform", "#sbType", "#sbCount", "#sbInterval", "#sbAltitude",
  "#sbX", "#sbZ", "#sbSpread", "#sbShipX", "#sbShipZ", "#sbType2", "#sbCount2", "#sbDelay2",
]);
patternWrap.removeAttribute("style");
const patternFieldLabel = patternWrap;
patternSelect.removeAttribute("style");
pickPlacement.removeAttribute("style");
pickShip.removeAttribute("style");
const radarPickRow = document.createElement("div");
radarPickRow.className = "lobby-adv-btn-row";
radarPickRow.append(pickPlacement, pickShip);
const presetsFold = document.createElement("details");
presetsFold.className = "lobby-presets-fold";
const presetsSummary = document.createElement("summary");
presetsSummary.textContent = `QUICK THREAT PRESETS (${THREAT_DEFINITIONS.length})`;
presets.removeAttribute("style");
presets.className = "lobby-presets-grid";
presets.querySelectorAll("button").forEach((btn) => btn.removeAttribute("style"));
presetsFold.append(presetsSummary, presets);
threatsPane.append(scenarioField, threatsGrid, patternFieldLabel, radarPickRow, presetsFold);

// Tab 2: Armament & Subsystem Health
const armamentPane = advPanes.get("armament")!;
const armamentGrid = document.createElement("div");
armamentGrid.className = "sandbox-grid";
appendGridItems(armamentGrid, [
  "#sbWeapon", "#sbRim", "#sbSm2", "#sbSm2er", "#sbRim165", "#sbCiws", "#sbHarpoon",
  "#sbChannels", "#sbIlluminators",
  "#sbLauncherFwdHealth", "#sbLauncherAftHealth",
  "#sbOpforPointDefenseHealth", "#sbOpforStrikeLauncherHealth",
  "#sbOpforFireControlHealth", "#sbOpforEcmHealth",
  "#sbOpforDecoyHealth", "#sbOpforDamageControlHealth",
]);
armamentGrid.querySelectorAll("input,select").forEach((el) => el.removeAttribute("style"));
threatsGrid.querySelectorAll("input,select").forEach((el) => el.removeAttribute("style"));
armamentPane.appendChild(armamentGrid);

// Tab 3: C2 & Air Operations
const c2Pane = advPanes.get("c2")!;
c2Pane.append(
  airPresetField,
  advancedAirAiField,
  fleetFormationField,
  datalinkEraField,
  link16Field,
  sovietCommandEraField,
  sovietCommandField,
  acommanderModeField,
  tacviewExportField,
);

// Tab 4: Scenario JSON & Raw Graphics Controls
const scenarioPane = advPanes.get("scenario")!;
const gfxDivider = document.createElement("hr");
gfxDivider.className = "lobby-adv-divider";
scenarioPane.append(scenarioIo, gfxDivider, highQualityField, ultraQualityField, epicQualityField);

// Replace sandbox inner children cleanly with the two-panel shell
sandbox.replaceChildren(lobbyPrimaryCard, advDrawer);
advDrawer.append(advHeader, advTabBar, advBody);

let advancedOpen = false;
function setAdvancedOpen(open: boolean) {
  advancedOpen = open;
  advDrawer.hidden = !open;
  sandbox.dataset.advanced = String(open);
  advancedToggleBtn.setAttribute("aria-expanded", String(open));
  const isZh = userSettings.language === "zh-CN";
  advancedToggleBtn.textContent = isZh
    ? (open ? "收起高级 ◂" : "高级沙盒 ▸")
    : (open ? "HIDE ADVANCED ◂" : "ADVANCED ▸");
}
advancedToggleBtn.addEventListener("click", () => setAdvancedOpen(!advancedOpen));
advCloseBtn.addEventListener("click", () => setAdvancedOpen(false));
if (new URLSearchParams(location.search).get("setup") === "advanced") {
  setAdvancedOpen(true);
}
setActiveAdvTab("threats");

// Corner Utility Pill (visible only while lobby is active)
const lobbyUtilityBar = document.createElement("div");
lobbyUtilityBar.id = "lobbyUtilityBar";
lobbyUtilityBar.className = "lobby-utility-bar";
lobbyUtilityBar.setAttribute("role", "toolbar");
lobbyUtilityBar.setAttribute("aria-label", "Lobby tools and galleries");
lobbyUtilityBar.innerHTML = `<div class="lobby-dropdown-wrap">
  <button type="button" class="lobby-util-btn" id="lobbyToolsBtn" aria-expanded="false">TOOLS ▾</button>
  <div class="lobby-dropdown-menu" id="lobbyToolsMenu" hidden>
    <a href="./surface-gallery.html" data-lobby-link="surface">SURFACE FLEET GALLERY <span>→</span></a>
    <a href="./aircraft-gallery.html" data-lobby-link="aircraft">AIRCRAFT GALLERY <span>→</span></a>
    <a href="./scenario-editor.html" data-lobby-link="editor">SCENARIO EDITOR <span>→</span></a>
    <a href="./webgpu-lab.html" data-lobby-link="webgpu">WEBGPU LAB <span>→</span></a>
    <button type="button" id="lobbyPhotoBtn">PHOTO STUDIO (P)</button>
  </div>
</div>
<button type="button" class="lobby-util-btn" id="lobbyScenicPeekBtn" data-active="false">SCENIC</button>
<button type="button" class="lobby-util-btn" id="lobbyLangBtn">${userSettings.language === "zh-CN" ? "中文" : "EN"}</button>
<button type="button" class="lobby-util-btn" id="lobbySettingsBtn" aria-label="Settings">⚙</button>
<button type="button" class="lobby-util-btn" id="lobbyHelpBtn" aria-label="Help">?</button>`;
document.body.appendChild(lobbyUtilityBar);

const lobbyToolsBtn = lobbyUtilityBar.querySelector("#lobbyToolsBtn") as HTMLButtonElement;
const lobbyToolsMenu = lobbyUtilityBar.querySelector("#lobbyToolsMenu") as HTMLDivElement;
const lobbyScenicPeekBtn = lobbyUtilityBar.querySelector("#lobbyScenicPeekBtn") as HTMLButtonElement;
const lobbyLangBtn = lobbyUtilityBar.querySelector("#lobbyLangBtn") as HTMLButtonElement;
const lobbySettingsBtn = lobbyUtilityBar.querySelector("#lobbySettingsBtn") as HTMLButtonElement;
const lobbyHelpBtn = lobbyUtilityBar.querySelector("#lobbyHelpBtn") as HTMLButtonElement;
const lobbyPhotoBtn = lobbyUtilityBar.querySelector("#lobbyPhotoBtn") as HTMLButtonElement;

lobbyToolsBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  const nextOpen = lobbyToolsMenu.hidden;
  lobbyToolsMenu.hidden = !nextOpen;
  lobbyToolsBtn.setAttribute("aria-expanded", String(nextOpen));
});
lobbyScenicPeekBtn.addEventListener("click", () => {
  const peek = document.body.classList.toggle("lobby-scenic-peek");
  lobbyScenicPeekBtn.dataset.active = String(peek);
  const isZh = userSettings.language === "zh-CN";
  lobbyScenicPeekBtn.textContent = isZh ? (peek ? "返回大厅" : "纯赏景") : (peek ? "LOBBY" : "SCENIC");
});
lobbyLangBtn.addEventListener("click", () => {
  const nextLang = userSettings.language === "en" ? "zh-CN" : "en";
  userSettings.language = nextLang;
  setLanguage(nextLang);
  saveUserSettings(userSettings);
  const cfgLangEl = document.querySelector("#cfgLanguage") as HTMLSelectElement | null;
  if (cfgLangEl) cfgLangEl.value = nextLang;
  const mastheadLangEl = document.querySelector("#langToggleBtn") as HTMLButtonElement | null;
  if (mastheadLangEl) mastheadLangEl.textContent = nextLang === "zh-CN" ? "中文" : "EN";
  refreshEpicRiskCopy();
  updateWebGpuUltraStatus();
  refreshLobbyLanguage?.();
});
lobbySettingsBtn.addEventListener("click", () => {
  (document.querySelector("#openSettingsBtn") as HTMLButtonElement | null)?.click();
});
lobbyHelpBtn.addEventListener("click", () => {
  (document.querySelector("#openHelpBtn") as HTMLButtonElement | null)?.click();
});
lobbyPhotoBtn.addEventListener("click", () => {
  lobbyToolsMenu.hidden = true;
  lobbyToolsBtn.setAttribute("aria-expanded", "false");
  (document.querySelector("#flowPhotoStudio") as HTMLButtonElement | null)?.click();
});

function setChipText(labelEl: HTMLElement | null, text: string) {
  if (!labelEl) return;
  const textNodes = [...labelEl.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE);
  if (textNodes.length) {
    textNodes[textNodes.length - 1].textContent = ` ${text}`;
    for (let i = 0; i < textNodes.length - 1; i++) textNodes[i].textContent = "";
  } else {
    labelEl.appendChild(document.createTextNode(` ${text}`));
  }
}

syncLobbyUiFromControls = () => {
  const activeTier: GraphicsTier = webGpuEpicInput.checked
    ? "webgpu-epic"
    : webGpuUltraInput.checked
      ? "webgpu-ultra"
      : highQualityEnvironmentInput.checked
        ? "high-quality"
        : "standard";
  const badgeText =
    activeTier === "webgpu-epic"
      ? (isEpicObservatory ? "WEBGPU EPIC" : "EPIC · CONFIRM")
      : activeTier === "webgpu-ultra"
        ? (isNativeWebGpu ? "WEBGPU ULTRA" : "ULTRA · RELOAD")
        : activeTier === "high-quality"
          ? "HIGH QUALITY"
          : "WEBGL2 STD";
  lobbyTierBadge.textContent = badgeText;
  lobbyTierBadge.dataset.tier = activeTier;

  for (const [tier, btn] of tierSegButtons) {
    const isSelected = tier === activeTier;
    btn.dataset.active = String(isSelected);
    btn.dataset.confirm = String(tier === "webgpu-epic" && isSelected && !userSettings.epicRiskAccepted);
  }
  for (const [shipId, btn] of shipSegButtons) {
    btn.dataset.active = String(shipSelect.value === shipId);
  }
  for (const [modeId, btn] of modeCardEls) {
    btn.dataset.active = String(modeId === activeLobbyMode);
  }
};

refreshLobbyLanguage = () => {
  const isZh = userSettings.language === "zh-CN";
  lobbyKicker.textContent = isZh ? "任务大厅 // FLEETEX 83-4" : "MISSION LOBBY // FLEETEX 83-4";
  lobbyTitle.textContent = isZh ? "NTU 拦截演习" : "NTU INTERCEPT";
  lobbySubtitle.textContent = isZh
    ? "冷战海空联合防空模拟 · 可在右侧自由拖拽赏舰"
    : "Cold War naval & air intercept sandbox · Drag sea to orbit";
  modeSectionLabel.textContent = isZh ? "快速任务" : "MISSION PRESET";
  shipSectionLabel.textContent = isZh ? "本舰选择" : "DEFENDING SHIP";
  tierSectionLabel.textContent = isZh ? "画质档位" : "GRAPHICS QUALITY";
  chipsSectionLabel.textContent = isZh ? "快捷开关" : "QUICK OPTIONS";

  const modeCopy: Record<LobbyModeId, { tag: string; title: string; desc: string }> = isZh
    ? {
        standard: { tag: "默认", title: "舰艇防空截击", desc: "水面舰对决与防空链" },
        blackout: { tag: "想定", title: "极夜断链", desc: "全频带干扰 · 挪威海" },
        fleet: { tag: "编队", title: "联合海空编队", desc: "双舰协同与数据链" },
        "pure-air": { tag: "空战", title: "纯空战拦截", desc: "F-14A 对决 MiG-29A" },
      }
    : {
        standard: { tag: "DEFAULT", title: "Fleet Defense", desc: "Surface battle & SAM chain" },
        blackout: { tag: "SCENARIO", title: "Polar Blackout", desc: "Full-spectrum jamming" },
        fleet: { tag: "JOINT", title: "Fleet Screen", desc: "Multi-ship + Link 11/16" },
        "pure-air": { tag: "AIR", title: "Pure Air Combat", desc: "F-14A vs MiG-29A BVR" },
      };
  for (const [id, btn] of modeCardEls) {
    const c = modeCopy[id];
    btn.querySelector(".lobby-mode-tag")!.textContent = c.tag;
    btn.querySelector("strong")!.textContent = c.title;
    btn.querySelector("small")!.textContent = c.desc;
  }

  for (const def of tierDefs) {
    const btn = tierSegButtons.get(def.tier);
    if (btn) btn.querySelector("small")!.textContent = isZh ? def.subZh : def.subEn;
  }

  setChipText(airScenarioField, isZh ? "联合空战" : "JOINT AIR");
  setChipText(fleetScenarioField, isZh ? "编队协同" : "FLEET SCREEN");
  setChipText(auroraToggleLabel, isZh ? "✦ 极光" : "✦ AURORA");

  lobbyStartBtn.textContent = isZh ? "开始演习 / START EXERCISE" : "START EXERCISE";
  pureAirStartButton.textContent = isZh ? "纯空战" : "PURE AIR";
  scenarioEditorBtn.textContent = isZh ? "场景编辑器" : "SCENARIO EDITOR";
  setAdvancedOpen(advancedOpen);

  advTitle.textContent = isZh ? "高级沙盒参数" : "ADVANCED SANDBOX SETUP";
  for (const tab of advTabs) {
    const btn = advTabButtons.get(tab.id);
    if (btn) btn.textContent = isZh ? tab.zh : tab.en;
  }
  presetsSummary.textContent = isZh
    ? `快速威胁预设 (${THREAT_DEFINITIONS.length})`
    : `QUICK THREAT PRESETS (${THREAT_DEFINITIONS.length})`;

  lobbyToolsBtn.textContent = isZh ? "工具与画廊 ▾" : "TOOLS ▾";
  const peek = document.body.classList.contains("lobby-scenic-peek");
  lobbyScenicPeekBtn.textContent = isZh ? (peek ? "返回大厅" : "纯赏景") : (peek ? "LOBBY" : "SCENIC");
  lobbyLangBtn.textContent = isZh ? "中文" : "EN";
  lobbyPhotoBtn.textContent = isZh ? "摄影棚 (P)" : "PHOTO STUDIO (P)";
  const moreBtnEl = document.querySelector("#flowMoreBtn") as HTMLButtonElement | null;
  if (moreBtnEl) moreBtnEl.textContent = isZh ? "更多 ▾" : "MORE ▾";

  syncLobbyUiFromControls?.();
};

shipSelect.addEventListener("change", () => syncLobbyUiFromControls?.());
refreshLobbyLanguage();

function setNumberInput(selector: string, value: number) {
  (sandbox.querySelector(selector) as HTMLInputElement).value = String(value);
}

function previewImportedScenario(scenario: ScenarioDocument): Promise<boolean> {
  const ships = scenario.forces.filter((force) => force.kind === "ship").length;
  const formations = scenario.forces.filter((force) => force.kind === "air-formation");
  const aircraft = formations.reduce((sum, force) => sum + force.count, 0);
  const minutes = Math.round(scenario.simulation.durationSeconds / 60);
  const overlay = document.createElement("div");
  overlay.className = "scenario-import-preview";
  const escape = (value: string) => {
    const span = document.createElement("span");
    span.textContent = value;
    return span.innerHTML;
  };
  overlay.innerHTML = `<section role="dialog" aria-modal="true" aria-label="Scenario import preview"><small>LOCAL SCENARIO IMPORT / READ-ONLY PREVIEW</small><h2>${escape(scenario.metadata.title)}</h2><p>${escape(scenario.metadata.description)}</p><div class="summary"><span>SCHEMA<b>v${scenario.schemaVersion}</b></span><span>FORCES<b>${scenario.forces.length}</b></span><span>SHIPS / AIRCRAFT<b>${ships} / ${aircraft}</b></span><span>DURATION<b>${minutes} MIN</b></span></div><div class="validation">VALIDATION PASSED — IDs, references, routes, catalogs and schema are internally consistent.</div><p><small>${escape(scenario.metadata.region)} · ${scenario.metadata.year} · SEED ${scenario.simulation.seed}<br>Imported files are data only. They cannot execute code or load external resources.</small></p><footer><button type="button" data-cancel>CANCEL</button><button type="button" data-confirm>LOAD SCENARIO</button></footer></section>`;
  document.body.append(overlay);
  return new Promise((resolve) => {
    const section = overlay.querySelector("section") as HTMLElement;
    const confirmBtn = overlay.querySelector<HTMLButtonElement>("[data-confirm]")!;
    const finish = (accepted: boolean) => {
      modalManager.close("import-preview");
      overlay.remove();
      resolve(accepted);
    };
    overlay.querySelector<HTMLElement>("[data-cancel]")!.onclick = () => finish(false);
    confirmBtn.onclick = () => finish(true);
    modalManager.open({
      id: "import-preview",
      element: section,
      ariaLabel: "Scenario import preview",
      initialFocus: confirmBtn,
      onClose: () => finish(false),
      closeOnEscape: true,
    });
  });
}

function applyScenarioToSandbox(compiled: CompiledScenario | null) {
  // Keep an explicit operator selection of CEC as a runtime override. The
  // built-in scenario document remains immutable and still supplies the
  // default era when no override is selected.
  if (compiled && datalinkEraInput?.value === "cec-enabled" && compiled.document.simulation.datalinkEra !== "cec-enabled") {
    compiled = {
      ...compiled,
      document: { ...compiled.document, simulation: { ...compiled.document.simulation, datalinkEra: "cec-enabled" } },
      navalForces: compiled.navalForces.map((force) => ({ ...force, datalinkEra: "cec-enabled" })),
    };
  }
  // The scenario grid decides how world units map to kilometres. Console distance
  // readouts and the tactical radar rings follow it, so a scenario authored on a
  // different scale reports its own distances instead of the sandbox default.
  worldUnitsPerKm = resolveWorldUnitsPerKm(compiled?.document.simulation.worldUnitsPerKm);
  tacticalRadar.setWorldScale(worldUnitsPerKm);
  airCombat.setWorldScale(worldUnitsPerKm);
  combatPicture.setWorldScale(worldUnitsPerKm);
  surfacePicture.setWorldScale(worldUnitsPerKm);
  activeCompiledScenario = compiled;
  activeScenarioSession = compiled ? new ScenarioSession(compiled) : null;
  activeScenarioDocument = compiled?.document ?? null;
  const brandEl = document.querySelector<HTMLElement>(".masthead .brand");
  if (brandEl) {
    if (compiled) {
      const title = compiled.document.metadata.title.toUpperCase();
      const region = compiled.document.metadata.region.toUpperCase();
      brandEl.innerHTML = "";
      brandEl.append(document.createTextNode(`${title} `));
      const sep = document.createElement("span");
      sep.textContent = "//";
      brandEl.append(sep, document.createTextNode(` ${region}`));
    } else {
      brandEl.innerHTML = "FLEETEX 83-4 <span>//</span> NORTH ATLANTIC";
    }
  }
  if (!compiled) {
    activeScenarioRuntime = null;
    activeTriggerRuntime = null;
    activatedDeferredWaveIds.clear();
    spawnedScenarioWaveIds.clear();
    triggerWeatherPhaseOverride = null;
    triggerCommsWindowOverride = null;
    activeSpaceWeather = null;
    activeSpaceWeatherSnapshot = null;
    activeGuidanceRuntime = null;
    activeGuidanceUi?.destroy();
    activeGuidanceUi = null;
    lostCommsRuntime.reset();
    auroraRuntime.setEnvironmentalState({ controlled:false,enabled:false,intensity:0,magneticDisturbance:0 });
    arcticCoastBackdrop.setEnabled(false);
    airCombat.setPropagationZones([]);
    rebuildFleetIntegration();
    return;
  }
  const blueForce = compiled.navalForces.find((force) => force.side === "blue");
  const flagship = blueForce?.ships.find((ship) => ship.commandRoles.includes("otc"));
  if (flagship) {
    shipSelect.value = flagship.definitionId;
    configureShip(flagship.definitionId);
    syncWeaponOptions();
    const defaults = activeShip.ammo;
    setNumberInput("#sbRim", flagship.loadout?.["RIM-67"] ?? defaults.rim67);
    setNumberInput("#sbSm2", flagship.loadout?.["SM-2MR"] ?? defaults.sm2mr);
    setNumberInput("#sbSm2er", flagship.loadout?.["SM-2ER"] ?? defaults.sm2er);
    setNumberInput("#sbRim165", flagship.loadout?.["RIM-165"] ?? defaults.rim165 ?? 0);
    setNumberInput("#sbCiws", flagship.loadout?.ciws ?? defaults.ciws);
    setNumberInput("#sbHarpoon", flagship.loadout?.surfaceStrike ?? activeShip.surfaceStrike?.magazine ?? 0);
    setNumberInput("#sbShipX", flagship.position[0]);
    setNumberInput("#sbShipZ", flagship.position[2]);
  }
  const redPlatform = activeScenarioSession?.surfacePlatform();
  if (redPlatform) {
    platformSelect.value = redPlatform.platformId;
    syncPlatformThreatOptions();
    setNumberInput("#sbX", redPlatform.position.x);
    setNumberInput("#sbZ", redPlatform.position.z);
    // A data-driven scenario may contain a surface combatant without granting it
    // an immediate legacy sandbox salvo. Weapons must be authorized by scenario AI.
    setNumberInput("#sbCount", 0);
  }
  const initialWave = compiled.threatWaves[0];
  if (initialWave) {
    // S01: Keep the red surface combatant selected when one exists; in-flight waves spawn via scheduler.
    if (!redPlatform) {
      platformSelect.value = initialWave.source === "in-flight" ? "AIRBORNE" : platformSelect.value;
      syncPlatformThreatOptions();
    }
    (sandbox.querySelector("#sbType") as HTMLSelectElement).value = initialWave.threatId;
    setNumberInput("#sbCount", initialWave.deferred ? 0 : initialWave.count);
    setNumberInput("#sbInterval", initialWave.intervalSeconds);
    setNumberInput("#sbAltitude", initialWave.altitude);
    setNumberInput("#sbX", initialWave.origin.x);
    setNumberInput("#sbZ", initialWave.origin.z);
    setNumberInput("#sbSpread", initialWave.spread);
  } else if (!redPlatform) {
    // S04: Zero threat waves and no red ship -> reset sandbox count to 0 instead of inheriting stale value.
    platformSelect.value = "AIRBORNE";
    syncPlatformThreatOptions();
    setNumberInput("#sbCount", 0);
  }
  fleetModeEnabled = Boolean(blueForce);
  fleetScenarioInput.checked = fleetModeEnabled;
  airScenarioInput.checked = compiled.airSpawns.length > 0;
  advancedAirAiInput.checked = compiled.document.simulation.advancedAirAi;
  datalinkEraInput.value = compiled.document.simulation.datalinkEra;
  link16Input.checked = true;
  sovietCommandEraInput.value = compiled.document.simulation.sovietCommandEra;
  sovietCommandInput.checked = true;
  wave2Select.value = "NONE";
  airCombat.setPropagationZones(scenarioPropagationZones());
  rebuildFleetIntegration();
}

function compileSelectedScenario(document: ScenarioDocument) {
  return compileScenario(document, {
    shipDefinitions:[...SHIP_DEFINITIONS.keys(), ...ENEMY_PLATFORM_DEFINITIONS.map((definition) => definition.id)],
  });
}

const userScenarioDocuments = new Map<string, ScenarioDocument>();

function selectUserScenario(scenarioDocument: ScenarioDocument) {
  userScenarioDocuments.set(scenarioDocument.id, scenarioDocument);
  let option = [...scenarioInput.options].find((candidate) => candidate.value === scenarioDocument.id);
  if (!option) {
    option = document.createElement("option");
    scenarioInput.append(option);
  }
  option.value = scenarioDocument.id;
  option.textContent = `${scenarioDocument.metadata.subtitle ?? scenarioDocument.metadata.title} / USER`;
  option.dataset.userScenario = "true";
  scenarioInput.value = scenarioDocument.id;
}

scenarioInput.addEventListener("change", () => {
  if (scenarioInput.value === "sandbox-custom") {
    applyScenarioToSandbox(null);
    return;
  }
  // S09: Resolve user-created/imported/copied scenarios before falling back to built-ins.
  const userDoc = userScenarioDocuments.get(scenarioInput.value);
  if (userDoc) {
    applyScenarioToSandbox(compileSelectedScenario(userDoc));
    return;
  }
  applyScenarioToSandbox(compileSelectedScenario(getBuiltInScenario(scenarioInput.value)));
});
scenarioIo.querySelector<HTMLElement>("[data-import]")!.onclick = () => scenarioFileInput.click();
scenarioIo.querySelector<HTMLElement>("[data-copy]")!.onclick = () => {
  const builtIn = BUILT_IN_SCENARIOS.find((scenario) => scenario.id === scenarioInput.value);
  if (!builtIn) {
    log("SCENARIO COPY INHIBIT / SELECT A BUILT-IN SCENARIO");
    return;
  }
  const copy = copyBuiltInScenario(builtIn.id, `${builtIn.id}-user-copy`);
  applyScenarioToSandbox(compileSelectedScenario(copy));
  selectUserScenario(copy);
  log(`SCENARIO USER COPY / ${builtIn.id} -> ${copy.id}`);
};
scenarioFileInput.onchange = async () => {
  const file = scenarioFileInput.files?.[0];
  if (!file) return;
  try {
    const parsed = importScenarioJson(await file.text());
    const document: ScenarioDocument = { ...parsed, metadata: { ...parsed.metadata, builtIn: false } };
    if (!await previewImportedScenario(document)) {
      log(`SCENARIO IMPORT CANCELLED / ${document.id}`);
      return;
    }
    applyScenarioToSandbox(compileSelectedScenario(document));
    selectUserScenario(document);
    log(`SCENARIO IMPORT / ${document.id} / SCHEMA ${document.schemaVersion} / ${document.forces.length} FORCE ENTRIES`);
  } catch (error) {
    log(`SCENARIO IMPORT REJECTED / ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    scenarioFileInput.value = "";
  }
};
scenarioIo.querySelector<HTMLElement>("[data-export]")!.onclick = () => {
  if (!activeScenarioDocument) {
    log("SCENARIO EXPORT INHIBIT / SELECT OR IMPORT A DATA-DRIVEN SCENARIO");
    return;
  }
  downloadTextFile(exportScenarioJson(activeScenarioDocument), `${activeScenarioDocument.id}.scenario.json`);
};
scenarioIo.querySelector<HTMLElement>("[data-editor]")!.onclick = () => {
  window.location.href = "./scenario-editor.html";
};
{
  const editorDraftSlot = new URLSearchParams(window.location.search).get("scenarioDraft");
  if (editorDraftSlot) {
    const loaded = loadValidatedDraft(editorDraftSlot);
    if ("error" in loaded) {
      log(`EDITOR DRAFT REJECTED / ${loaded.error}`);
    } else {
      activeEditorDraftSlot = editorDraftSlot;
      pendingEditorDraftAutoStart = true;
      const normalized = normalizeScenarioDocument({ ...loaded.document, metadata: { ...loaded.document.metadata, builtIn: false } });
      applyScenarioToSandbox(compileSelectedScenario(normalized));
      selectUserScenario(normalized);
      const kicker = sandbox.querySelector(".sandbox-kicker");
      if (kicker) kicker.textContent = `EDITOR DRAFT // ${normalized.metadata.title.toUpperCase()}`;
      log(`EDITOR DRAFT LOADED / ${normalized.id} / ${normalized.forces.length} FORCES / ${(normalized.threatWaves ?? []).length} WAVES / ${(normalized.triggers ?? []).length} TRIGGERS`);
    }
  }
}

function handleScenarioGuidanceFocus(focus: GuidanceFocus) {
  if (focus.kind === "network") {
    if (!tacticalNetworkRuntime.visible)
      dispatchEvent(new KeyboardEvent("keydown", { key:"n" }));
    return;
  }
  if (focus.kind === "overview" || focus.kind === "zone") {
    selectedAircraftId = null;
    cameraController.setMode({ kind: "fleet-overview" });
    return;
  }
  if (focus.kind === "formation" && focus.targetId) {
    const aircraft = airCombat.aircraft.find((candidate) => candidate.formationId === focus.targetId && candidate.alive);
    if (aircraft) {
      selectedAircraftId = aircraft.id;
      cameraController.setMode({ kind: "aircraft-chase", aircraftId: aircraft.id, side: aircraft.side });
      return;
    }
  }
  if (focus.kind === "entity" && focus.targetId) {
    const aircraft = airCombat.aircraft.find((candidate) => candidate.id === focus.targetId || candidate.formationId === focus.targetId);
    if (aircraft) {
      selectedAircraftId = aircraft.id;
      cameraController.setMode({ kind: "aircraft-chase", aircraftId: aircraft.id, side: aircraft.side });
      return;
    }
    const fleetShip = fleetIntegration?.force.ships.get(focus.targetId);
    if (fleetShip?.alive) {
      cameraController.setMode({ kind: "ship-orbit", shipId: focus.targetId });
    }
  }
}

function refreshScenarioGuidanceUi() {
  if (!activeGuidanceRuntime || !activeGuidanceUi || !activeScenarioRuntime) return;
  for (const event of activeGuidanceRuntime.drainAuditEvents())
    log(`SCENARIO GUIDANCE / ${event.action.toUpperCase()}${event.cueId ? ` / ${event.cueId}` : ""}${event.mode ? ` / ${event.mode.toUpperCase()}` : ""}`);
  activeGuidanceUi.update(
    activeGuidanceRuntime.snapshot(),
    activeScenarioRuntime.snapshot().phase.toUpperCase(),
    activeScenarioTaskLabel(),
  );
}

function activeScenarioTaskLabel() {
  const snapshot = activeScenarioRuntime?.snapshot();
  if (!snapshot) return "OBSERVE JOINT OPERATIONS";
  const current = snapshot.objectives.find(({ definition, state }) =>
    definition.side === "blue" && !definition.optional && (state === "active" || state === "pending"),
  ) ?? snapshot.objectives.find(({ definition, state }) =>
    definition.side === "blue" && (state === "active" || state === "pending"),
  );
  if (current) return `TASK / ${current.definition.title}`;
  const failed = snapshot.objectives.find(({ definition, state }) => definition.side === "blue" && state === "failed");
  return failed ? `TASK FAILED / ${failed.definition.title}` : "TASKS COMPLETE";
}

function initializeActiveScenarioSystems() {
  activeGuidanceUi?.destroy();
  activeGuidanceUi = null;
  activeScenarioRuntime = activeScenarioDocument ? new ScenarioRuntime(activeScenarioDocument) : null;
  activeTriggerRuntime = activeScenarioDocument ? new ScenarioTriggerRuntime(activeScenarioDocument) : null;
  activatedDeferredWaveIds.clear();
  spawnedScenarioWaveIds.clear();
  triggerWeatherPhaseOverride = null;
  triggerCommsWindowOverride = null;
  dynamicScore.configure(activeScenarioDocument?.guidance.soundtrack?.id);
  themeTrack.configure(activeScenarioDocument?.guidance.soundtrack?.theme?.file);
  activeObjectiveRuntime = activeScenarioDocument ? new ScenarioObjectiveRuntime(activeScenarioDocument.objectives) : null;
  activeCommandMessageRuntime = activeScenarioDocument
    ? new ScenarioCommandMessageRuntime(activeScenarioDocument.commandMessages ?? [])
    : null;
  activeSpaceWeather = activeCompiledScenario?.timeline.spaceWeather
    ? new SpaceWeatherTimelineRuntime(activeCompiledScenario.timeline.spaceWeather)
    : null;
  activeSpaceWeatherSnapshot = activeSpaceWeather?.snapshotAt(0) ?? null;
  airCombat.setPropagationZones(scenarioPropagationZones());
  fleetIntegration?.setPropagationZones(scenarioPropagationZones());
  fleetIntegration?.setLocalWeatherProvider(activeCompiledScenario
    ? (position) => activeCompiledScenario!.weatherFronts.effectAt(position, elapsed)
    : undefined);
  activeGuidanceRuntime = activeScenarioDocument
    ? new ScenarioGuidanceRuntime(activeScenarioDocument.guidance, ScenarioGuidanceUi.loadMode())
    : null;
  lostCommsRuntime.reset();
  failureRuntime.reset();
  nativePostPipeline?.notifySceneCut();
  const effectiveFailureRate =
    activeScenarioDocument?.simulation.failureRate !== undefined
      ? activeScenarioDocument.simulation.failureRate
      : resolveFailureRate(userSettings.failureRatePreset, userSettings.failureRateCustomPercent);
  failureRuntime.configure(effectiveFailureRate, activeScenarioDocument?.simulation.seed ?? 198601);
  for (const force of activeScenarioDocument?.forces ?? []) {
    if (force.lostCommsDoctrineId)
      lostCommsRuntime.register(force.id, force.lostCommsDoctrineId as LostCommsDoctrineId, 0);
  }
  lastGuidanceWeatherPhase = "";
  lastGuidanceNetworkState = "";
  lastScenarioCommsWindowOpen = false;
  lastSpatialZoneSignatures.clear();
  lastWeatherZoneSignatures.clear();
  highQualityEnvironment.setWeatherFronts([]);
  scenarioBlueAirTrackObserved = false;
  resetScenarioTrackObservedFlags();
  activeScenarioSession?.reset();
  scenarioEndHandled = false;
  nextScenarioSystemsUpdate = 0;
  scenarioCommandAudit.length = 0;
  scenarioLaunchCounts.clear();
  if (!activeScenarioDocument || !activeGuidanceRuntime) {
    auroraRuntime.setEnvironmentalState({ controlled:false,enabled:false,intensity:0,magneticDisturbance:0 });
    return;
  }
  activeGuidanceUi = new ScenarioGuidanceUi(activeScenarioDocument, {
    hudParent: hudRailLeft,
    scoreEnabled: dynamicScore.isEnabled(),
    themePlaying: themeTrack.isPlaying(),
    onEditScenario: activeEditorDraftSlot
      ? () => { window.location.href = `./scenario-editor.html?slot=${encodeURIComponent(activeEditorDraftSlot!)}`; }
      : undefined,
    editScenarioLabel: "← EDIT SCENARIO",
    onThemeToggle: async () => {
      const playing = await themeTrack.toggle();
      dynamicScore.setPreviewMuted(playing);
      log(`SCENARIO THEME / ${playing ? "PLAYING" : "PAUSED"} / ${activeScenarioDocument?.guidance.soundtrack?.theme?.title ?? "NONE"}`);
      return playing;
    },
    onScoreToggle: (enabled) => {
      void dynamicScore.setEnabled(enabled).catch((error) => log(`DYNAMIC SCORE ERROR / ${error instanceof Error ? error.message : String(error)}`));
      log(`DYNAMIC SCORE / ${enabled ? "ENABLED" : "MUTED"} / ${activeScenarioDocument?.guidance.soundtrack?.title ?? "NONE"}`);
    },
    onModeChange: (mode) => {
      activeGuidanceRuntime?.setMode(mode);
      refreshScenarioGuidanceUi();
    },
    onFocus: handleScenarioGuidanceFocus,
    onDismissCue: () => {
      activeGuidanceRuntime?.dismissCurrent();
      refreshScenarioGuidanceUi();
    },
    onBriefingClosed: () => {
      themeTrack.stop();
      dynamicScore.setPreviewMuted(false);
      running = true; last = performance.now();
      void dynamicScore.resumeFromGesture().catch((error) => log(`DYNAMIC SCORE ERROR / ${error instanceof Error ? error.message : String(error)}`));
    },
    onRegenerateScenario: (seed) => {
      if (!activeScenarioDocument) return;
      const regenerated = structuredClone(activeScenarioDocument) as ScenarioDocument;
      (regenerated.simulation as { seed:number }).seed = seed;
      const compiled = compileSelectedScenario(regenerated);
      applyScenarioToSandbox(compiled);
      // S02: Redeploy live air combat formations from the regenerated seed so entities match compiled briefing.
      if (airCombat.enabled) {
        const ctx = airScenarioContext();
        airCombat.reset(ctx.blueShip, ctx.redShip, compiled.airSpawns);
      }
      initializeActiveScenarioSystems();
    },
    onModalLockChange: (locked) => {
      scenarioBriefingLocked = locked;
      if (!locked) {
        // S08: Reset clock anchor when leaving briefing modal so no negative accumulator backlog happens.
        last = performance.now();
        simAccumulator = 0;
      }
      activeGuidanceRuntime?.setPaused(locked || !running);
      refreshScenarioGuidanceUi();
    },
  });
  applyScenarioEnvironment(activeScenarioDocument.environment, {
    setArcticCoastEnabled: (enabled) => {
      arcticCoastBackdrop.setEnabled(enabled);
      if (staticBundleGroup) staticBundleGroup.needsUpdate = true;
    },
  });
  running = false;
}

function observeScenarioGuidance(event: ScenarioGuidanceObservation) {
  activeGuidanceRuntime?.observe(event, elapsed);
  activeTriggerRuntime?.observe(event, elapsed);
}

function scenarioTargetAlive(targetId: string) {
  if (targetId === fleetIntegration?.flagshipId) return hullIntegrity > 0;
  const fleetShip = fleetIntegration?.force.ships.get(targetId);
  if (fleetShip) return fleetShip.alive;
  const redShipInstance = enemyPlatformsById.get(targetId);
  if (redShipInstance) return !redShipInstance.destroyed && redShipInstance.hullIntegrity > 0;
  if (activeScenarioSession?.surfacePlatform(targetId))
    return Boolean(enemyPlatform && enemyPlatform.hullIntegrity > 0);
  const formation = airCombat.aircraft.filter((aircraft) => aircraft.formationId === targetId);
  return formation.length > 0 && formation.some((aircraft) => aircraft.alive);
}

function finalizeScenarioObjectives() {
  if (!activeScenarioRuntime || !activeScenarioDocument || scenarioEndHandled) return;
  const snapshot = activeScenarioRuntime.snapshot();
  if (!snapshot.ended) return;
  scenarioEndHandled = true;
  finishMission(hullIntegrity > 0, "SCENARIO TIME COMPLETE / OBJECTIVES ASSESSED");
}

const TRIGGER_WEATHER_PROFILES: Readonly<Record<string, { intensity: number; hf: number; vhf: number; sat: number; gnss: number; noise: number; scint: number; mag: number }>> = {
  quiet:            { intensity: 0.05, hf: 0.98, vhf: 0.99, sat: 0.98, gnss: 0.99, noise: 0.03, scint: 0.04, mag: 0.04 },
  warning:          { intensity: 0.30, hf: 0.62, vhf: 0.82, sat: 0.72, gnss: 0.79, noise: 0.12, scint: 0.32, mag: 0.35 },
  "solar-flare":    { intensity: 0.76, hf: 0.16, vhf: 0.38, sat: 0.18, gnss: 0.36, noise: 0.25, scint: 0.78, mag: 0.82 },
  degrading:        { intensity: 0.91, hf: 0.06, vhf: 0.18, sat: 0.07, gnss: 0.19, noise: 0.34, scint: 0.91, mag: 0.95 },
  "total-blackout": { intensity: 1.00, hf: 0.02, vhf: 0.07, sat: 0.03, gnss: 0.10, noise: 0.40, scint: 0.98, mag: 1.00 },
  intermittent:     { intensity: 0.82, hf: 0.18, vhf: 0.31, sat: 0.16, gnss: 0.32, noise: 0.29, scint: 0.78, mag: 0.84 },
  recovery:         { intensity: 0.25, hf: 0.76, vhf: 0.88, sat: 0.80, gnss: 0.86, noise: 0.09, scint: 0.24, mag: 0.26 },
};

function spawnScenarioThreatWave(wave: CompiledScenario["threatWaves"][number], baseTime: number): number {
  if (spawnedScenarioWaveIds.has(wave.id)) return 0;
  // S05: Incoming threat waves only launch for red side unless player-launched system exists.
  if (wave.side !== "red") {
    log(`SCENARIO WAVE SKIPPED / ${wave.id} / NON-RED SIDE (${wave.side}) NOT SUPPORTED AS INCOMING THREAT`);
    spawnedScenarioWaveIds.add(wave.id);
    return 0;
  }
  spawnedScenarioWaveIds.add(wave.id);
  const kind = wave.threatId as EnemyType;
  let launched = 0;
  if (wave.source === "surface-platform") {
    const targetShip = (wave.sourcePlatformId ? enemyPlatformsById.get(wave.sourcePlatformId) : undefined)
      ?? enemyPlatform;
    if (!targetShip || (wave.sourcePlatformId && !enemyPlatformsById.has(wave.sourcePlatformId) && !activeScenarioSession?.surfacePlatform(wave.sourcePlatformId))) {
      log(`SCENARIO WAVE REJECTED / ${wave.id} / MISSING LAUNCH PLATFORM ${wave.sourcePlatformId ?? "UNKNOWN"}`);
      return 0;
    }
    const reservations = reservePlatformLaunches(targetShip, kind, wave.count, baseTime, Math.max(0.2, wave.intervalSeconds));
    for (const reservation of reservations) {
      addMissile(reservationOrigin(reservation), kind, reservation.launchAt, reservation);
      launched++;
    }
  } else {
    for (let i = 0; i < wave.count; i++) {
      const offset = wave.count === 1 ? 0 : (i / (wave.count - 1) - 0.5) * wave.spread;
      const alt = incomingProfiles[kind]?.trajectory === "high-altitude"
        ? Math.max(45, wave.altitude)
        : Math.max(4, wave.altitude);
      addMissile(new THREE.Vector3(wave.origin.x + offset, alt, wave.origin.z), kind, baseTime + i * wave.intervalSeconds);
      launched++;
    }
  }
  // R08: log() already pushes to aarEvents — do not push a duplicate copy.
  const msg = `SCENARIO WAVE SPAWNED / ${wave.id} / ${launched} x ${wave.threatId} / T+${baseTime.toFixed(1)}s`;
  log(msg);
  return launched;
}

function applyTriggerWeatherOverrides(base: SpaceWeatherSnapshot | null, now: number): SpaceWeatherSnapshot | null {
  let snap = base;
  if (triggerWeatherPhaseOverride) {
    const p = TRIGGER_WEATHER_PROFILES[triggerWeatherPhaseOverride.phase] ?? TRIGGER_WEATHER_PROFILES.quiet;
    snap = {
      presetId: base?.presetId ?? "scenario-quiet",
      nextTransitionAt: base?.nextTransitionAt ?? null,
      time: now,
      phase: triggerWeatherPhaseOverride.phase,
      intensity: p.intensity,
      hfAvailability: p.hf,
      vhfUhfReliability: p.vhf,
      satelliteReliability: p.sat,
      gnssQuality: p.gnss,
      radarNoise: p.noise,
      ionosphericScintillation: p.scint,
      magneticDisturbance: p.mag,
      communicationWindowOpen: false,
      communicationWindowStrength: 0,
    };
  }
  if (triggerCommsWindowOverride && now < triggerCommsWindowOverride.endTime) {
    const s = triggerCommsWindowOverride.strength;
    const prev = snap ?? {
      presetId: "scenario-quiet" as const,
      nextTransitionAt: null,
      time: now,
      phase: "quiet" as const,
      intensity: 0.05,
      hfAvailability: 0.98,
      vhfUhfReliability: 0.99,
      satelliteReliability: 0.98,
      gnssQuality: 0.99,
      radarNoise: 0.03,
      ionosphericScintillation: 0.04,
      magneticDisturbance: 0.04,
      communicationWindowOpen: false,
      communicationWindowStrength: 0,
    };
    snap = {
      ...prev,
      hfAvailability: Math.max(prev.hfAvailability, s),
      vhfUhfReliability: Math.max(prev.vhfUhfReliability, s),
      communicationWindowOpen: true,
      communicationWindowStrength: s,
    };
  }
  return snap;
}

function executeScenarioCommandMessage(message: ScenarioDocument["commandMessages"] extends readonly (infer T)[] | undefined ? T : never) {
  if (message.action === "reassess-defense") {
    const changed = fleetIntegration?.reassessCommand(elapsed) ?? false;
    return { outcome:"acted" as const, reason:changed ? "defense-sector-recalculated" : "defense-sector-confirmed" };
  }
  // R06: Dispatch scenario command to ALL recipients, not only recipientIds[0].
  let actedAny = false;
  let lastReason = "no-recipients";
  for (const recipient of message.recipientIds) {
    const result = airCombat.applyScenarioCommand(recipient, message.action, elapsed);
    if (result.acted) actedAny = true;
    lastReason = result.reason;
  }
  return actedAny
    ? { outcome:"acted" as const, reason:lastReason }
    : { outcome:lastReason === "insufficient-track-quality" ? "insufficient-quality" as const : "rejected" as const, reason:lastReason };
}

function updateActiveScenarioSystems() {
  if (!activeScenarioRuntime || !activeGuidanceRuntime || !activeScenarioDocument) return;
  if (elapsed < nextScenarioSystemsUpdate && elapsed < activeScenarioDocument.simulation.durationSeconds) return;
  nextScenarioSystemsUpdate = elapsed + .25;
  activeScenarioRuntime.update(elapsed);
  if (activeTriggerRuntime && (activeScenarioDocument.triggers?.length ?? 0) > 0) {
    const unitPositions = new Map<string, readonly [number, number, number]>();
    if (fleetIntegration) {
      for (const [id, ship] of fleetIntegration.force.ships.entries()) {
        if (ship.alive) unitPositions.set(id, [ship.position.x, ship.position.y, ship.position.z]);
      }
    }
    // R03/S05: Include ALL Red surface ships in trigger unitPositions so unit-in-zone matches every red ship.
    for (const [redId, redInst] of enemyPlatformsById.entries()) {
      if (!redInst.destroyed) {
        unitPositions.set(redId, [redInst.model.position.x, redInst.model.position.y, redInst.model.position.z]);
      }
    }
    if (enemyPlatform && !enemyPlatform.destroyed) {
      const redMeta = activeScenarioSession?.surfacePlatform();
      const redPos: readonly [number, number, number] = [
        enemyPlatform.model.position.x,
        enemyPlatform.model.position.y,
        enemyPlatform.model.position.z,
      ];
      if (redMeta && !unitPositions.has(redMeta.id)) unitPositions.set(redMeta.id, redPos);
      if (!unitPositions.has(enemyPlatform.definition.id)) unitPositions.set(enemyPlatform.definition.id, redPos);
    }
    for (const aircraft of airCombat.aircraft) {
      if (aircraft.alive && !unitPositions.has(aircraft.formationId)) {
        unitPositions.set(aircraft.formationId, [aircraft.position.x, aircraft.position.y, aircraft.position.z]);
      }
      if (aircraft.alive) {
        unitPositions.set(aircraft.id, [aircraft.position.x, aircraft.position.y, aircraft.position.z]);
      }
    }
    const zones = new Map(activeScenarioDocument.zones.map((z) => [z.id, z]));
    const objectiveStates = new Map(
      activeScenarioRuntime.snapshot().objectives.map((o) => [o.definition.id, o.state]),
    );
    const dispatches = activeTriggerRuntime.update({
      time: elapsed,
      spaceWeatherPhase: activeSpaceWeatherSnapshot?.phase ?? activeScenarioRuntime.snapshot().phase,
      unitPositions,
      zones,
      objectiveStates,
    });
    for (const dispatch of dispatches) {
      const act = dispatch.action;
      if (act.type === "objective-state") {
        if (activeScenarioDocument.objectives.some((o) => o.id === act.objectiveId)) {
          // R01: Sync manual override to BOTH ScenarioRuntime and ScenarioObjectiveRuntime.
          activeScenarioRuntime.setObjective(act.objectiveId, act.state);
          activeObjectiveRuntime?.setState(act.objectiveId, act.state);
          observeScenarioGuidance({ type: "objective-state", objectiveId: act.objectiveId, state: act.state });
        }
        const text = `TRIGGER [${dispatch.triggerId}] / OBJECTIVE ${act.objectiveId} -> ${act.state.toUpperCase()}`;
        log(text);
      } else if (act.type === "guidance-cue") {
        const text = `TRIGGER [${dispatch.triggerId}] / ${act.title}: ${act.message}`;
        log(text);
        alertManager.pushToast(
          `${act.title}: ${act.message}`,
          act.level === "critical" ? "warning" : "info",
          `trg-${dispatch.triggerId}-${act.title}`,
          Math.max(2000, (act.expiresAfter ?? 6) * 1000),
        );
      } else if (act.type === "activate-threat-wave") {
        activatedDeferredWaveIds.add(act.waveId);
        const wave = activeCompiledScenario?.threatWaves.find((w) => w.id === act.waveId);
        const launched = wave ? spawnScenarioThreatWave(wave, elapsed) : 0;
        const text = `TRIGGER [${dispatch.triggerId}] / ACTIVATE THREAT WAVE ${act.waveId} (${launched} LAUNCHED)`;
        log(text);
      } else if (act.type === "unit-state") {
        const force = activeScenarioDocument.forces.find((f) => f.id === act.unitId);
        if (act.ecmEnabled !== undefined) {
          if (force?.side === "red") {
            ecmEnabled = act.ecmEnabled;
            ecmButton.textContent = `OPFOR ECM: ${ecmEnabled ? "ON" : "OFF"}`;
          } else {
            shipEcmEnabled = act.ecmEnabled;
            shipEcmButton.textContent = `SHIP ECM: ${shipEcmEnabled ? "AUTO" : "HOLD"}`;
            fleetIntegration?.setElectronicWarfareEnabled(shipEcmEnabled);
          }
        }
        if (act.radarState !== undefined) {
          // R04: Update real radar/EMCON state on the targeted entity without calling setShipLostComms.
          const active = act.radarState === "active";
          if (force?.kind === "ship") {
            if (force.side === "red") {
              opforRadarEnabled = active;
            } else if (act.unitId === fleetIntegration?.flagshipId) {
              radarEnabled = active;
              searchWidth = active ? 360 : 0;
              searchButton.textContent = active ? "SEARCH: 360 DEG" : "SEARCH: SILENT";
            }
            fleetIntegration?.setShipEmconMode(act.unitId, active ? "active" : "passive-only", elapsed);
          } else if (force?.kind === "air-formation") {
            for (const ac of airCombat.aircraft) {
              if (ac.formationId === act.unitId) {
                airCombat.setEmconMode(ac.id, active ? "active" : "passive-only", elapsed);
              }
            }
          }
        }
        const text = `TRIGGER [${dispatch.triggerId}] / UNIT STATE ${act.unitId}${act.radarState ? ` RADAR=${act.radarState}` : ""}${act.ecmEnabled !== undefined ? ` ECM=${act.ecmEnabled}` : ""}`;
        log(text);
      } else if (act.type === "space-weather-phase") {
        triggerWeatherPhaseOverride = {
          phase: act.phase as import("./space-weather/types").SpaceWeatherPhase,
          setAt: elapsed,
        };
        const text = `TRIGGER [${dispatch.triggerId}] / SPACE WEATHER -> ${act.phase.toUpperCase()}`;
        log(text);
      } else if (act.type === "comms-window") {
        triggerCommsWindowOverride = {
          endTime: elapsed + act.durationSeconds,
          strength: act.strength,
        };
        const text = `TRIGGER [${dispatch.triggerId}] / COMMS WINDOW ${act.strength} FOR ${act.durationSeconds}s`;
        log(text);
      } else if (act.type === "command-message") {
        // R06: Respect message createdAt/deliverAt/expiresAt timing window instead of bypassing queue.
        const msgDef = activeScenarioDocument.commandMessages?.find((m) => m.id === act.commandMessageId);
        if (!msgDef) {
          log(`TRIGGER [${dispatch.triggerId}] / COMMAND MESSAGE ${act.commandMessageId} / REJECTED / message-not-found`);
        } else if (elapsed < msgDef.createdAt) {
          log(`TRIGGER [${dispatch.triggerId}] / COMMAND MESSAGE ${act.commandMessageId} / DEFERRED UNTIL T+${msgDef.createdAt.toFixed(1)}s`);
        } else if (elapsed < msgDef.deliverAt) {
          log(`TRIGGER [${dispatch.triggerId}] / COMMAND MESSAGE ${act.commandMessageId} / QUEUED FOR T+${msgDef.deliverAt.toFixed(1)}s`);
        } else {
          const text = `TRIGGER [${dispatch.triggerId}] / COMMAND MESSAGE ${act.commandMessageId} / HANDLED BY DELIVERY QUEUE`;
          log(text);
        }
      } else if (act.type === "flag") {
        const text = `TRIGGER [${dispatch.triggerId}] / FLAG ${act.flag} ${act.op.toUpperCase()}${act.value !== undefined ? ` ${act.value}` : ""}`;
        log(text);
      }
    }
  }
  const commandUpdates = activeCommandMessageRuntime?.update(elapsed, executeScenarioCommandMessage);
  for (const message of commandUpdates?.queued ?? []) {
    const text = `COMMAND MESSAGE QUEUED / ${message.id} / ${message.senderId} -> ${message.recipientIds.join(",")}`;
    scenarioCommandAudit.push(`${elapsed.toFixed(1)}:${text}`);
    log(text);
  }
  for (const delivery of commandUpdates?.deliveries ?? []) {
    const text = `COMMAND MESSAGE DELIVERED / ${delivery.definition.id} / ${delivery.outcome.toUpperCase()} / ${delivery.reason}`;
    scenarioCommandAudit.push(`${elapsed.toFixed(1)}:${text}`);
    log(text);
  }
  // R02: Evaluate objectives against the effective live space-weather phase (including trigger overrides).
  const effectivePhase = activeSpaceWeatherSnapshot?.phase ?? activeScenarioRuntime.snapshot().phase;
  const objectiveTransitions = activeObjectiveRuntime?.evaluate({
    time: elapsed,
    ended: activeScenarioRuntime.snapshot().ended,
    phase: effectivePhase,
    entityAlive: scenarioTargetAlive,
  }) ?? [];
  for (const transition of objectiveTransitions) {
    activeScenarioRuntime.setObjective(transition.objectiveId, transition.state);
    if (transition.state !== "pending")
      observeScenarioGuidance({ type:"objective-state", objectiveId:transition.objectiveId, state:transition.state });
    log(`SCENARIO OBJECTIVE / ${transition.objectiveId} / ${transition.state.toUpperCase()} / ${transition.assessment?.toUpperCase() ?? "UNSCORED"} / SCORE ${transition.score ?? 0} / ${transition.reason}`);
  }
  const weatherFrontSnapshots = activeCompiledScenario?.weatherFronts.snapshotsAt(elapsed) ?? [];
  highQualityEnvironment.setWeatherFronts(weatherFrontSnapshots);
  let maxStormTurb = 0;
  for (const front of activeScenarioDocument.zones) {
    if (front.kind === "weather-front" && front.weather) {
      maxStormTurb = Math.max(maxStormTurb, front.weather.turbulence);
    }
  }
  const stormState = thunderstormRuntime.update(
    0.25,
    elapsed,
    maxStormTurb,
    defender.position,
    () => {
      tacticalAudioBus.playSfx("thunder");
      log(`THUNDERSTORM / LIGHTNING STRIKE / CLUTTER SPIKE`);
    },
  );
  if (stormState.struckThisFrame) {
    aarEvents.push({ time: elapsed, category: "system", text: "THUNDERSTORM LIGHTNING STRIKE / RADAR CLUTTER SPIKE" });
  }
  const failureEvents = failureRuntime.update(elapsed, activeScenarioDocument.forces.map((f) => f.id));
  for (const fe of failureEvents) {
    // R08: log() already appends to aarEvents — remove duplicate push.
    log(`FAILURE / ${fe.detail}`);
    // R09: Route radar-dropout, ecm-degrade, and propulsion-degrade to real ship subsystems.
    const isFlagship = fe.entityId === fleetIntegration?.flagshipId || fe.entityId === activeShip.id || fe.entityId === activeShip.hullNumber;
    if (fe.kind === "radar-dropout") {
      if (isFlagship) {
        radarEnabled = fe.recovered;
      }
      fleetIntegration?.setShipEmconMode(fe.entityId, fe.recovered ? "active" : "passive-only", elapsed);
    } else if (fe.kind === "ecm-degrade") {
      if (isFlagship) {
        shipEcmEnabled = fe.recovered;
        shipEcmButton.textContent = `SHIP ECM: ${shipEcmEnabled ? "AUTO" : "HOLD"}`;
      }
      const ecmSys = subsystemList.find((s) => s.id === "ecm");
      if (ecmSys && isFlagship) ecmSys.health = fe.recovered ? 100 : Math.min(ecmSys.health, 30);
      fleetIntegration?.setElectronicWarfareEnabled(shipEcmEnabled);
    } else if (fe.kind === "propulsion-degrade") {
      if (isFlagship) {
        const propSys = subsystemList.find((s) => s.id === "propulsion");
        if (propSys) propSys.health = fe.recovered ? 100 : Math.min(propSys.health, 35);
      }
      const fShip = fleetIntegration?.force.ships.get(fe.entityId);
      if (fShip) {
        fShip.subsystemHealth.set("propulsion", fe.recovered ? 100 : Math.min(fShip.subsystemHealth.get("propulsion") ?? 100, 35));
      }
    }
  }
  activeSpaceWeatherSnapshot = applyTriggerWeatherOverrides(activeSpaceWeather?.snapshotAt(elapsed) ?? null, elapsed);
  const weather = activeSpaceWeatherSnapshot;
  airCombat.setSpaceWeather(weather);
  fleetIntegration?.setSpaceWeather(weather);
  if (weather) {
    auroraRuntime.setEnvironmentalState({
      controlled: Boolean(activeScenarioDocument.environment.auroraControlled),
      enabled: weather.magneticDisturbance > 0.08,
      intensity: 0.18 + weather.magneticDisturbance * 1.05,
      magneticDisturbance: weather.magneticDisturbance,
    });
    if (weather.phase !== lastGuidanceWeatherPhase) {
      lastGuidanceWeatherPhase = weather.phase;
      observeScenarioGuidance({ type:"space-weather-phase", phase:weather.phase });
      log(`SPACE WEATHER / ${weather.phase.toUpperCase()} / INTENSITY ${Math.round(weather.intensity * 100)}% / HF ${Math.round(weather.hfAvailability * 100)}% / VHF-UHF ${Math.round(weather.vhfUhfReliability * 100)}%`);
    }
    const linkQuality = Math.min(weather.hfAvailability, weather.vhfUhfReliability);
    const networkState = linkQuality < .2 ? "disconnected" : linkQuality < .58 ? "degraded" : weather.phase === "recovery" ? "recovering" : "online";
    if (networkState !== lastGuidanceNetworkState) {
      lastGuidanceNetworkState = networkState;
      if (networkState !== "online") {
        // R14: Report network-state transitions for both Blue and Red sides.
        observeScenarioGuidance({ type:"network-state", side:"blue", state:networkState });
        observeScenarioGuidance({ type:"network-state", side:"red", state:networkState });
      }
    }
    const spatialStates: string[] = [];
    const localWeatherStates: string[] = [];
    const windowParticipants: string[] = [];
    for (const force of activeScenarioDocument.forces) {
      if (!force.lostCommsDoctrineId) continue;
      const spatial = applySpatialWeather(weather, [scenarioForcePosition(force)], scenarioPropagationZones());
      const localWeatherPosition = scenarioForcePosition(force);
      const localWeather = activeCompiledScenario?.weatherFronts.effectAt(new THREE.Vector3(...localWeatherPosition), elapsed);
      const localizedWeather = spatial.snapshot;
      spatialStates.push(`${force.id}:${spatial.activeZoneIds.join(",") || "none"}:D${spatial.disturbanceWeight.toFixed(2)}:W${spatial.windowWeight.toFixed(2)}`);
      if (localWeather?.zoneIds.length) localWeatherStates.push(`${force.id}:${localWeather.zoneIds.join(",")}:V${localWeather.visibilityKm.toFixed(1)}:R${localWeather.radarRangeFactor.toFixed(2)}:N${localWeather.measurementNoiseFactor.toFixed(2)}:T${localWeather.turbulence.toFixed(2)}`);
      const weatherSignature = localWeather?.zoneIds.join(",") ?? "";
      const previousWeatherSignature = lastWeatherZoneSignatures.get(force.id) ?? "";
      if (weatherSignature !== previousWeatherSignature) {
        const previous = previousWeatherSignature.split(",").filter(Boolean);
        const current = weatherSignature.split(",").filter(Boolean);
        const entered = current.filter((id) => !previous.includes(id));
        const exited = previous.filter((id) => !current.includes(id));
        if (entered.length) log(`LOCAL WEATHER / ${force.id} / ENTER / ${entered.join(",")} / VIS ${localWeather!.visibilityKm.toFixed(1)}KM / RADAR ${localWeather!.radarRangeFactor.toFixed(2)} / TURB ${localWeather!.turbulence.toFixed(2)}`);
        if (exited.length) log(`LOCAL WEATHER / ${force.id} / EXIT / ${exited.join(",")}`);
        lastWeatherZoneSignatures.set(force.id, weatherSignature);
      }
      if (spatial.windowWeight > 0) windowParticipants.push(`${force.id}@${spatial.windowWeight.toFixed(2)}`);
      const signature = spatial.activeZoneIds.join(",");
      const previousSignature = lastSpatialZoneSignatures.get(force.id) ?? "";
      if (signature !== previousSignature) {
        const entered = spatial.activeZoneIds.filter((id) => !previousSignature.split(",").includes(id));
        const exited = previousSignature.split(",").filter((id) => id && !spatial.activeZoneIds.includes(id));
        if (entered.length) log(`PROPAGATION ZONE / ${force.id} / ENTER / ${entered.join(",")}`);
        if (exited.length) log(`PROPAGATION ZONE / ${force.id} / EXIT / ${exited.join(",")}`);
        lastSpatialZoneSignatures.set(force.id, signature);
      }
      const quality = force.side === "red"
        ? localizedWeather.vhfUhfReliability * .72 + localizedWeather.hfAvailability * .28
        : Math.min(localizedWeather.hfAvailability, localizedWeather.vhfUhfReliability);
      const transition = lostCommsRuntime.update(force.id, { time:elapsed, linkQuality:quality });
      if (!transition) continue;
      const doctrine = LOST_COMMS_DOCTRINES[transition.doctrineId];
      if (force.kind === "air-formation")
        airCombat.setFormationLostComms(force.id, transition.kind === "restored" ? null : doctrine.behavior, transition.time);
      else if (force.kind === "ship")
        fleetIntegration?.setShipLostComms(force.id, transition.kind === "restored", transition.kind === "restored" ? undefined : doctrine.behavior, transition.time);
      log(`LOST COMMS / ${force.id} / ${transition.kind.toUpperCase()} / ${transition.doctrineId} / ZONES ${spatial.activeZoneIds.join(",") || "NONE"}`);
      if (transition.kind === "entered") observeScenarioGuidance({ type:"platform-lost-comms", platformId:force.id });
    }
    if (weather.communicationWindowOpen !== lastScenarioCommsWindowOpen) {
      lastScenarioCommsWindowOpen = weather.communicationWindowOpen;
      log(`COMMS WINDOW / ${weather.communicationWindowOpen ? "OPEN" : "CLOSED"} / STRENGTH ${weather.communicationWindowStrength.toFixed(2)} / LOCAL PARTICIPANTS ${windowParticipants.join(",") || "NONE"}`);
    }
    telemetryBridge.set("spaceWeatherSpatialStates", spatialStates.join("|"));
    telemetryBridge.set("localWeatherStates", localWeatherStates.join("|"));
    telemetryBridge.set("weatherFronts", weatherFrontSnapshots.map((front) => `${front.id}:${front.center.x.toFixed(1)},${front.center.z.toFixed(1)}:${front.intensity.toFixed(2)}`).join("|"));
  }
  activeGuidanceRuntime.setPaused(!running || scenarioBriefingLocked);
  const guidance = activeGuidanceRuntime.update(elapsed);
  for (const event of activeGuidanceRuntime.drainAuditEvents())
    log(`SCENARIO GUIDANCE / ${event.action.toUpperCase()}${event.cueId ? ` / ${event.cueId}` : ""}${event.mode ? ` / ${event.mode.toUpperCase()}` : ""}`);
  const activeTaskLabel = activeScenarioTaskLabel();
  activeGuidanceUi?.update(guidance, activeScenarioRuntime.snapshot().phase.toUpperCase(), activeTaskLabel);
  telemetryBridge.set("scenarioId", activeScenarioDocument.id);
  telemetryBridge.set("scenarioSchemaVersion", String(activeScenarioDocument.schemaVersion));
  telemetryBridge.set("scenarioPhase", activeScenarioRuntime.snapshot().phase);
  telemetryBridge.set("scenarioObjectives", activeScenarioRuntime.snapshot().objectives
    .map((objective) => `${objective.definition.id}:${objective.state}`).join("|"));
  telemetryBridge.set("scenarioGuidanceTask", activeTaskLabel);
  telemetryBridge.set("scenarioEnded", String(activeScenarioRuntime.snapshot().ended));
  telemetryBridge.set("scenarioCommandMessages", scenarioCommandAudit.join("|"));
  telemetryBridge.set("spaceWeatherPhase", weather?.phase ?? "none");
  telemetryBridge.set("spaceWeatherIntensity", (weather?.intensity ?? 0).toFixed(3));
  telemetryBridge.set("spaceWeatherCommsWindow", String(weather?.communicationWindowOpen ?? false));
  telemetryBridge.set("lostCommsStates", lostCommsRuntime.all().map((state) => `${state.platformId}:${state.connected ? "connected" : "lost"}:${state.doctrineId}`).join("|"));
  const activeAirWeapons = airCombat.missiles.filter((missile) => missile.phase !== "destroyed").length;
  const activeSurfaceWeapons = missiles.filter((missile) => missile.phase !== "destroyed" && elapsed >= missile.launchAt).length;
  dynamicScore.update({
    phase: weather?.phase ?? "none",
    contactConfirmed: scenarioBlueAirTrackObserved,
    combatIntensity: Math.min(1, (activeAirWeapons + activeSurfaceWeapons) / 7),
    communicationWindowOpen: weather?.communicationWindowOpen ?? false,
    paused: !running || scenarioBriefingLocked,
  });
  telemetryBridge.set("dynamicScore", dynamicScore.isEnabled() ? "enabled" : dynamicScore.isAvailable() ? "available" : "none");
  finalizeScenarioObjectives();
}
radarCanvas.addEventListener("pointerdown", (e) => {
  if (!placementMode) return;
  e.stopPropagation();
  const pt = tacticalRadar.canvasPointFromEvent(e);
  const world = pt ? tacticalRadar.unproject(pt.x, pt.y) : null;
  if (!world) return;
  const x = Math.round(world.x),
    z = Math.round(world.z);
  if (placementMode === "ship") {
    (sandbox.querySelector("#sbShipX") as HTMLInputElement).value = String(x);
    (sandbox.querySelector("#sbShipZ") as HTMLInputElement).value = String(z);
    pickShip.textContent = `SHIP SET / X ${x} / Z ${z}`;
  } else {
    (sandbox.querySelector("#sbX") as HTMLInputElement).value = String(x);
    (sandbox.querySelector("#sbZ") as HTMLInputElement).value = String(z);
    pickPlacement.textContent = `CENTER SET / X ${x} / Z ${z}`;
  }
  placementMode = false;
  document.body.classList.remove("lobby-radar-pick");
});
(sandbox.querySelector("#sbStart") as HTMLButtonElement).addEventListener(
  "pointerdown",
  (event) => {
    if (event.isTrusted && activeLobbyMode !== "pure-air") pureAirCombatStart = false;
  },
  true,
);
async function startExercise() {
  running = false;
  if (aarReplayTimer !== undefined) clearInterval(aarReplayTimer);
  aarReplayTimer = undefined;
  aarSnapshots = [];
  aarEvents = [];
  datalinkAarRecorder.reset();
  sovietC2AarRecorder.reset();
  fleetAarRecorder.reset();
  nextAarSnapshot = 0;
  modalManager.close("aar");
  resultPanel.style.display = "none";
  const validationTimeScale = Number(new URLSearchParams(location.search).get("validationTimeScale"));
  if (Number.isFinite(validationTimeScale) && validationTimeScale >= 1 && validationTimeScale <= 32)
    timeScale = validationTimeScale;
  highQualityEnvironmentEnabled = highQualityEnvironmentInput.checked || isNativeWebGpu;
  if (activeScenarioDocument?.environment) {
    const SCENARIO_TOD_HOURS: Readonly<Record<string, number>> = {
      dawn: 5.5,
      noon: 12.0,
      afternoon: 16.0,
      golden: 16.0,
      dusk: 18.75,
      "blue-hour": 19.75,
      "polar-twilight": 19.75,
      midnight: 0.5,
    };
    const env = activeScenarioDocument.environment;
    if (!Number.isFinite(requestedTodHour)) {
      if (typeof env.startHour === "number" && Number.isFinite(env.startHour)) {
        timeOfDayController.setHour(env.startHour);
      } else if (env.timeOfDay && env.timeOfDay in SCENARIO_TOD_HOURS) {
        timeOfDayController.setHour(SCENARIO_TOD_HOURS[env.timeOfDay]);
      }
    }
    if (
      !validFlowRates.includes(requestedTodFlow as TimeFlowRate) &&
      env.timeFlowRate !== undefined &&
      validFlowRates.includes(env.timeFlowRate as TimeFlowRate)
    ) {
      timeOfDayController.setFlowRate(env.timeFlowRate as TimeFlowRate);
    }
  }
  activeLightingPreset = timeOfDayController.getCurrentPreset();
  highQualityEnvironment.setEnabled(highQualityEnvironmentEnabled);
  grid.visible = !highQualityEnvironmentEnabled;
  if (cinematicAtmospherePass) cinematicAtmospherePass.enabled = highQualityEnvironmentEnabled;
  ocean.setHighQuality(highQualityEnvironmentEnabled);
  if (aoPass) {
    aoPass.setMode(highQualityEnvironmentEnabled ? "gtao-denoised" : "ssao");
    aoPass.enabled = highQualityEnvironmentEnabled || innerWidth > 720;
  }
  if (bloomPass) {
    bloomPass.strength = highQualityEnvironmentEnabled ? 0.48 : 0.42;
    bloomPass.radius = highQualityEnvironmentEnabled ? 0.42 : 0.38;
    bloomPass.threshold = highQualityEnvironmentEnabled ? 1.08 : 0.78;
  }
  applyDynamicLightingFrame(activeLightingPreset, true);
  camera.far = activeScenarioDocument ? 6500 : 2000;
  camera.updateProjectionMatrix();
  auroraRuntime.activate(webGpuUltraStatus === "active");
  missiles.forEach((m) => {
    const line = m.mesh.userData.seekerLine as THREE.Line | undefined;
    if (line) {
      scene.remove(line);
      disposeObject3D(line);
    }
    scene.remove(m.mesh, m.path);
    disposeObject3D(m.mesh);
    disposeObject3D(m.path);
  });
  missiles.length = 0;
  airDefenseTargets.clear();
  airDefenseHardKills.clear();
  for (const missile of surfaceStrikeMissiles) {
    scene.remove(missile.mesh, missile.path);
    disposeObject3D(missile.mesh);
    disposeObject3D(missile.path);
  }
  surfaceStrikeMissiles.length = 0;
  surfaceLaunchQueue.length = 0;
  surfacePicture.reset();
  resetSurfaceStrikeLoadout();
  surfaceHits = 0;
  surfaceHardKills = 0;
  surfaceSoftKills = 0;
  surfacePointDefenseKills = 0;
  surfaceMisses = 0;
  surfaceProgressiveDamage = 0;
  if (enemyPlatform) {
    enemyPlatformDamageController?.dispose();
    enemyPlatformDamageController = null;
  }
  for (const inst of enemyPlatformsById.values()) {
    scene.remove(inst.model);
    disposeEnemyPlatform(inst);
  }
  if (enemyPlatform && ![...enemyPlatformsById.values()].includes(enemyPlatform)) {
    scene.remove(enemyPlatform.model);
    disposeEnemyPlatform(enemyPlatform);
  }
  enemyPlatformsById.clear();
  enemyPlatform = null;
  platformFirePlan = null;
  interceptors.forEach((i) => retireInterceptor(i));
  interceptors.length = 0;
  illuminators.forEach((state, index) => {
    state.target = null;
    state.lastTargetId = 0;
    state.azimuth = index < 2 ? 0 : Math.PI;
  });
  combatPicture.reset();
  lastTrackClasses.clear();
  lastAltitudeState.clear();
  explodedTargets.clear();
  explosions.forEach((e) => {
    scene.remove(e.core, e.ring, e.light);
    disposeObject3D(e.core);
    disposeObject3D(e.ring);
  });
  explosions.length = 0;
  shipDamageEffects.forEach((effect) => {
    effect.group.removeFromParent();
    disposeObject3D(effect.group);
  });
  shipDamageEffects.length = 0;
  defenderDamageController.reset();
  clusterMunitionRuntime.reset();
  clusterSubsystemsHitCount = 0;
  speculativeRuntime.reset();
  speculativeCiwsBlindLogged = false;
  speculativeDemoAutoFireArmed = false;
  speculativeDemoWaveSpawned = false;
  flashveilDazzleOverlay.style.opacity = "0";
  damagePreviewApplied = false;
  boosterDebris.forEach((debris) => {
    scene.remove(debris.mesh, debris.light);
    disposeObject3D(debris.mesh);
  });
  boosterDebris.length = 0;
  chaffClouds.forEach((c) => {
    scene.remove(c.mesh);
    disposeObject3D(c.mesh);
  });
  chaffClouds.length = 0;
  srbocRoundsInFlight.forEach((round) => {
    scene.remove(round.mesh, round.trail);
    disposeObject3D(round.mesh);
    disposeObject3D(round.trail);
  });
  srbocRoundsInFlight.length = 0;
  chaffSerial = 0;
  srbocRounds = 12;
  lastSrboc = -20;
  vlsLaunchEffects.forEach((effect) => {
    scene.remove(effect.group);
    disposeObject3D(effect.group);
  });
  vlsLaunchEffects.length = 0;
  launchEffects.clear();
  launchEffectCount = 0;
  telemetryBridge.set("launchEffectsSpawned", "0");
  engagements.clear();
  simAccumulator = 0;
  nextSamLaunch = 0;
  leakers = 0;
  launcherCycle = 0;
  resetMk10Launchers();
  resetVlsCells();
  const shipX = numberInput("#sbShipX"),
    shipZ = numberInput("#sbShipZ");
  defender.position.set(shipX, 0, shipZ);
  const scenarioFlagship = activeCompiledScenario?.navalForces
    .find((force) => force.side === "blue")?.ships.find((ship) => ship.commandRoles.includes("otc"));
  shipSpeedKnots = scenarioFlagship?.initialSpeedKnots ?? (oceanValidationMode === "stern" ? activeShip.platform.maxSpeedKnots * 0.82 : 0);
  shipDesiredHeading = scenarioFlagship?.heading ?? 0;
  shipCommandedSpeedKnots = oceanValidationMode === "stern" ? activeShip.platform.maxSpeedKnots : activeShip.platform.patrolSpeedKnots;
  shipManeuverMode = "patrol";
  nextShipDecision = 0;
  shipManeuverThreatId = 0;
  if (scenarioFlagship) shipCommandedSpeedKnots = scenarioFlagship.initialSpeedKnots ?? activeShip.platform.patrolSpeedKnots;
  defender.rotation.y = scenarioFlagship?.heading ?? 0;
  fleetIntegration?.reset();
  ocean.setVesselWake(defender.position, defender.rotation.y, 0);
  (defender.userData.hullMat as THREE.MeshStandardMaterial).color.set(
    activeShip.hullColor,
  );
  subsystemList.forEach((system) => (system.health = 100));
  fixedSensorFaceHealth()?.fill(1);
  updateSubsystemPanel();
  elapsed = 0;
  last = performance.now();
  hullIntegrity = 100;
  airShipHits = 0;
  airShipDamage = 0;
  missionEnded = false;
  selectedWeapon = (sandbox.querySelector("#sbWeapon") as HTMLSelectElement)
    .value as WeaponType;
  const requestedRim = Math.max(0, Math.min(48, numberInput("#sbRim"))),
    requestedMr = Math.max(0, Math.min(96, numberInput("#sbSm2"))),
    requestedEr = Math.max(0, Math.min(64, numberInput("#sbSm2er"))),
    requestedRim165 = Math.max(0, Math.min(48, numberInput("#sbRim165")));
  if (activeShip.launcher.kind === "mk41") {
    const loaded = configureVlsLoadout(requestedMr, requestedEr, requestedRim165);
    ammo = 0;
    sm2Ammo = loaded.mr;
    sm2erAmmo = loaded.er;
    rim165Ammo = loaded.rcs;
    if (selectedWeapon === "RIM-67") {
      selectedWeapon = rim165Ammo > 0 ? "RIM-165" : sm2Ammo > 0 ? "SM-2MR" : "SM-2ER";
    }
    log(
      `MK 41 LOAD PLAN / ${loaded.mr} SM-2MR / ${loaded.er} SM-2ER / ${loaded.rcs} RIM-165 / ${loaded.other} OTHER CELLS`,
    );
  } else {
    ammo = requestedRim;
    sm2Ammo = requestedMr;
    sm2erAmmo = requestedEr;
    rim165Ammo = requestedRim165;
  }
  const forwardHealth = THREE.MathUtils.clamp(
      numberInput("#sbLauncherFwdHealth"),
      0,
      100,
    ),
    aftHealth = THREE.MathUtils.clamp(
      numberInput("#sbLauncherAftHealth"),
      0,
      100,
    );
  if (forwardHealth < 100)
    damageSubsystem("forwardLauncher", 100 - forwardHealth);
  if (aftHealth < 100) damageSubsystem("aftLauncher", 100 - aftHealth);
  ciwsRounds = Math.max(0, Math.min(6000, numberInput("#sbCiws")));
  surfaceStrikeAmmo = Math.max(
    0,
    Math.min(surfaceHardpointState.size, numberInput("#sbHarpoon")),
  );
  maxSamChannels = Math.max(1, Math.min(8, numberInput("#sbChannels")));
  maxIlluminators = Math.max(
    1,
    Math.min(4, numberInput("#sbIlluminators")),
  );
  const kind = (sandbox.querySelector("#sbType") as HTMLSelectElement)
      .value as EnemyType,
    requestedCount = Math.max(1, Math.min(24, numberInput("#sbCount"))),
    interval = Math.max(0, numberInput("#sbInterval")),
    altitude = numberInput("#sbAltitude"),
    cx = numberInput("#sbX"),
    cz = numberInput("#sbZ"),
    spread = numberInput("#sbSpread");
  const platformSelection = platformSelect.value as
    EnemyPlatformType | "AIRBORNE";
  let count = pureAirCombatStart ? 0 : requestedCount;
  if (pureAirCombatStart) {
    autoFire = false;
    ciwsEnabled = false;
    autoButton.textContent = "AUTO FIRE: OFF";
    ciwsButton.textContent = "CIWS: HOLD";
    log("PURE AIR COMBAT / SURFACE WEAPONS HOLD / SHIPS OBSERVATION ONLY");
  } else if (speculativeDemoMode) {
    // Full 3-weapon choreography on CG-57 Ticonderoga (Mk 41 VLS)
    if (activeShip.id !== "ticonderoga") {
      configureShip("ticonderoga" as ShipClass);
      const loaded = configureVlsLoadout(32, 16, 16);
      ammo = 0;
      sm2Ammo = loaded.mr;
      sm2erAmmo = loaded.er;
      rim165Ammo = loaded.rcs;
    }
    autoFire = false;
    ciwsEnabled = true;
    speculativeRuntime.setAutoFollowUp(true);
    speculativeDemoAutoFireArmed = true;
    speculativeDemoWaveSpawned = false;
    addMissile(new THREE.Vector3(0, 12, -134), "P-98 Flashveil", 0);
    count = 1;
    selectedTargetId = 1;
    selectedWeapon = "RIM-165";
    cameraController.setMode({ kind: "missile-chase", targetId: 1 });
    log("SPECULATIVE DEMO / P-98 FLASHVEIL -> P-105 SIDESTEP -> RIM-165 SIDETHRUST");
  } else if (timeCycleDemoMode) {
    if (activeShip.id !== "ticonderoga") {
      configureShip("ticonderoga" as ShipClass);
    }
    autoFire = false;
    ciwsEnabled = false;
    count = 0;
    cameraController.setMode({ kind: "ship-orbit", shipId: "defender" });
    applyDynamicLightingFrame(timeOfDayController.getCurrentPreset(), true);
    log("TIME CYCLE DEMO / 24H NORTH ATLANTIC DYNAMIC SKY & LIGHTING");
  } else if (p95DemoMode) {
    autoFire = false;
    ciwsEnabled = true;
    addMissile(new THREE.Vector3(0, 1.8, -168), "P-95 Hailstorm", 0);
    count = 1;
    selectedTargetId = 1;
    log("P-95 HAILSTORM DEMO / SAM HOLD / CIWS ACTIVE");
  } else if (activeCompiledScenario && platformSelection === "AIRBORNE") {
    // S03/S04: Route ALL scenario threat waves (including wave[0]) through the unified scheduler!
    autoFire = activeScenarioDocument ? activeScenarioDocument.simulation.autoFire : DEFAULT_SURFACE_CONFIG.autoFire;
    ciwsEnabled = true;
    autoButton.textContent = `AUTO FIRE: ${autoFire ? "ON" : "OFF"}`;
    ciwsButton.textContent = "CIWS: AUTO";
    count = 0;
  } else if (platformSelection === "AIRBORNE") {
    autoFire = activeScenarioDocument ? activeScenarioDocument.simulation.autoFire : DEFAULT_SURFACE_CONFIG.autoFire;
    ciwsEnabled = true;
    autoButton.textContent = `AUTO FIRE: ${autoFire ? "ON" : "OFF"}`;
    ciwsButton.textContent = "CIWS: AUTO";
    for (let index = 0; index < count; index++) {
      const offset = count === 1 ? 0 : (index / (count - 1) - 0.5) * spread;
      addMissile(
        new THREE.Vector3(
          cx + offset,
          altitude + Math.sin(index) * Math.min(0.2, altitude * 0.08),
          cz - Math.abs(offset) * 0.12,
        ),
        kind,
        index * interval,
      );
    }
  } else {
    autoFire = activeScenarioDocument ? activeScenarioDocument.simulation.autoFire : DEFAULT_SURFACE_CONFIG.autoFire;
    ciwsEnabled = true;
    autoButton.textContent = `AUTO FIRE: ${autoFire ? "ON" : "OFF"}`;
    ciwsButton.textContent = "CIWS: AUTO";
    const definition = getEnemyPlatformDefinition(platformSelection);
    const compiledRedShips = activeCompiledScenario?.surfacePlatformSpawns ?? [];
    if (compiledRedShips.length > 0) {
      // S05: Instantiate every compiled Red surface combatant independently keyed by scenario entity ID.
      for (let rsIdx = 0; rsIdx < compiledRedShips.length; rsIdx++) {
        const rs = compiledRedShips[rsIdx];
        const rsDef = getEnemyPlatformDefinition(rs.platformId as EnemyPlatformType);
        const inst = instantiateEnemyPlatform(rsDef, rs.position.clone(), rs.heading);
        applyShipShadowFlags(inst.model);
        scene.add(inst.model);
        applyPlatformScenarioHealth(inst);
        enemyPlatformsById.set(rs.id, inst);
        if (rsIdx === 0) enemyPlatform = inst;
      }
      refreshPlanarExclusions();
    } else {
      const heading = activeScenarioSession?.surfacePlatform()?.heading ?? Math.atan2(
        -(defender.position.z - cz),
        defender.position.x - cx,
      );
      enemyPlatform = instantiateEnemyPlatform(
        definition,
        new THREE.Vector3(cx, 0, cz),
        heading,
      );
      applyShipShadowFlags(enemyPlatform.model);
      scene.add(enemyPlatform.model);
      refreshPlanarExclusions();
    }
    const primaryEnemy = enemyPlatform;
    if (primaryEnemy) {
      enemyPlatformDamageController?.dispose();
      enemyPlatformDamageController = attachShipDamageController(primaryEnemy.model, {
        scene,
        maxBreaches: 8,
        maxFireLights: 3,
        onEmitGpuParticles: (worldPos, kind, count, energy) => {
          if (gpuParticlesEnabled) {
            webGpuUltraResult?.particles?.emit({
              kind,
              position: worldPos,
              count,
              energy,
              seed: elapsed * 29.1 + worldPos.x * 0.07,
            });
          }
        },
        onSecondaryDetonation: (worldPos) => {
          createExplosion(worldPos);
          createExplosion(worldPos.clone().add(new THREE.Vector3(-8, 3, -1.5)));
        },
      });
      applyPlatformScenarioHealth(primaryEnemy);
      const weaponSlot = definition.weaponSlots.find((slot) =>
        slot.compatibleThreats.includes(kind),
      );
      if (activeCompiledScenario) {
        count = 0;
        log(`SCENARIO SURFACE PLATFORM / ${definition.name} / WEAPONS HOLD UNTIL DATA-DRIVEN AUTHORIZATION`);
      } else if (weaponSlot?.salvoDoctrine) {
        const plan: PlatformFirePlan = {
          platform: primaryEnemy,
          threat: kind,
          authorizedWeapons: Math.min(requestedCount, weaponSlot.capacity),
          committedWeapons: 0,
          requestedInterval: interval,
          wave: 0,
          assessmentReadyAt: 0,
          assessmentPending: false,
          lastAssessment: null,
          completed: false,
          reinforcements: [],
        };
        platformFirePlan = plan;
        commitPlatformFirePlanWave(plan, true);
        count = plan.committedWeapons;
      } else {
        const reservations = reservePlatformLaunches(
          primaryEnemy,
          kind,
          requestedCount,
          0,
          interval,
        );
        count = reservations.length;
        for (const reservation of reservations)
          addMissile(
            reservationOrigin(reservation),
            kind,
            reservation.launchAt,
            reservation,
          );
      }
    }
    log(
      `ENEMY PLATFORM / ${definition.name} / ${definition.className} / ${count} FIRST-WAVE SLOTS RESERVED${platformFirePlan ? ` / ${platformFirePlan.authorizedWeapons} WEAPONS AUTHORIZED` : ""}`,
    );
  }
  airCombat.enabled = airScenarioInput.checked;
  if (airCombat.enabled) {
    const presetId = airPresetInput.value as AirScenarioPresetId;
    if (presetId === "soviet-sead") sovietCommandEraInput.value = "late-soviet";
    const context = airScenarioContext();
    airCombat.reset(
      context.blueShip,
      context.redShip,
      activeCompiledScenario?.airSpawns ?? airScenarioSpawns(
        presetId,
        new URLSearchParams(location.search).get("shortAirValidation") === "1",
        new URLSearchParams(location.search).get("sovietSalvoValidation") === "1",
        new URLSearchParams(location.search).get("bfmValidation") === "1",
      ),
    );
    if (datalinkEraInput.value === "cec-enabled") {
      cecRuntime.network.config.enabled = true;
      for (const aircraft of airCombat.aircraft.filter((candidate) => candidate.definition.id === "E-2C" && candidate.side === "blue"))
        cecRuntime.register({ id: aircraft.id, side: "blue", position: aircraft.position, cecCapable: true, alive: aircraft.alive, receiveEnabled: aircraft.alive, transmitEnabled: aircraft.alive, timeSyncQuality: aircraft.definition.datalink?.timeSyncQuality ?? .7 });
    }
    airCombat.countermeasuresEnabled =
      new URLSearchParams(location.search).get("airCountermeasures") !== "off";
    log(`AIR OPERATIONS / ${(activeScenarioDocument?.metadata.title ?? AIR_SCENARIO_PRESETS[presetId].description).toUpperCase()}`);
  }
  const kind2 = wave2Select.value as EnemyType | "NONE";
  if (kind2 !== "NONE") {
    const count2 = Math.max(0, Math.min(12, numberInput("#sbCount2"))),
      delay2 = Math.max(0, numberInput("#sbDelay2"));
    if (enemyPlatform) {
      if (platformFirePlan && platformFirePlan.threat === kind2) {
        platformFirePlan.reinforcements.push({ availableAt: delay2, count: count2 });
        log(
          `SECOND WAVE AUTHORIZATION / ${count2} x ${kind2} / ${enemyPlatform.definition.name} / T+${delay2}s`,
        );
      } else {
        const reservations = reservePlatformLaunches(
          enemyPlatform,
          kind2,
          count2,
          delay2,
          0.6,
        );
        for (const reservation of reservations)
          addMissile(
            reservationOrigin(reservation),
            kind2,
            reservation.launchAt,
            reservation,
          );
        log(
          `SECOND WAVE / ${reservations.length} x ${kind2} / ${enemyPlatform.definition.name} REMAINING SLOTS / T+${delay2}s`,
        );
      }
    } else {
      for (let i = 0; i < count2; i++) {
        const offset =
          count2 === 1 ? 0 : (i / (count2 - 1) - 0.5) * spread * 0.75;
        addMissile(
          new THREE.Vector3(
            cx + offset,
            incomingProfiles[kind2].trajectory === "high-altitude"
              ? Math.max(45, altitude)
              : altitude,
            cz - 50,
          ),
          kind2,
          delay2 + i * 0.6,
        );
      }
      log(`SECOND WAVE / ${count2} x ${kind2} / T+${delay2}s`);
    }
  }
  updateMaterialDiagnostics();
  selectedTargetId = 1;
  searchWidth = 360;
  combatPicture.setSearch(
    360,
    Math.atan2(cx - numberInput("#sbShipX"), cz - numberInput("#sbShipZ")),
  );
  searchButton.textContent = "SEARCH: 360 DEG";
  slewButton.textContent = "SLEW: SELECTED";
  const initialMissile = missiles[0];
  if (initialMissile) initialMissile.mesh.userData.selection.visible = true;
  weaponButton.textContent = `WEAPON: ${selectedWeapon}`;
  ammoEl.textContent = `RIM ${ammo} / MR ${sm2Ammo} / ER ${sm2erAmmo} / RCS ${rim165Ammo}`;
  modalManager.close("sandbox");
  setLobbyActive(false);
  initializeActiveScenarioSystems();
  if (activeCompiledScenario) {
    // S03/S05: Schedule ALL threat waves uniformly starting at index 0 (respecting deferred flag & source).
    for (let i = 0; i < activeCompiledScenario.threatWaves.length; i++) {
      const wave = activeCompiledScenario.threatWaves[i];
      if (!wave.deferred) {
        spawnScenarioThreatWave(wave, wave.firstLaunchAt);
      } else {
        log(`SCENARIO WAVE DEFERRED / ${wave.id} / ${wave.count} x ${wave.threatId} (AWAITING TRIGGER)`);
      }
    }
  }
  const validationScenarioOffset = Number(new URLSearchParams(location.search).get("validationScenarioOffset"));
  if (activeScenarioDocument && Number.isFinite(validationScenarioOffset) && validationScenarioOffset >= 0
      && validationScenarioOffset < activeScenarioDocument.simulation.durationSeconds)
    elapsed = validationScenarioOffset;
  // S07/S08: Reset clock anchor and NEVER override briefing lock into running=true.
  last = performance.now();
  simAccumulator = 0;
  running = !scenarioBriefingLocked;
  log(
    `SANDBOX START / ${activeShip.hullNumber} / ${count} x ${kind} INITIAL${platformFirePlan ? ` / AUTH ${platformFirePlan.authorizedWeapons}` : ""} / ${interval}s INTERVAL / ${platformSelection}`,
  );
}
(sandbox.querySelector("#sbStart") as HTMLButtonElement).onclick = () =>
  void startExercise();
if (pendingEditorDraftAutoStart) {
  pendingEditorDraftAutoStart = false;
  modalManager.close("sandbox");
  setLobbyActive(false);
  queueMicrotask(() => { void startExercise(); });
}
function classifyAarEvent(text: string): AarCategory {
  if (/GCI COMMAND|AEW COMMAND|TARGET AREA RECEIVED|FLEET STRIKE ORDER|SALVO ASSIGNMENT|SOVIET C2|SPACE WEATHER|LOST COMMS|COMMS WINDOW|PROPAGATION ZONE/.test(text))
    return "network";
  if (/POINT DEFENSE FIRE/.test(text)) return "fire";
  if (
    /INTERCEPT|SOFT KILL|SURFACE KILL|POINT DEFENSE|PENETRATION|INTERNAL DETONATION|HARPOON HIT|IMPACT|CIWS KILL|MISS|DAMAGED|DEGRADED|CRITICAL|DESTROYED|FRAGMENTATION|DAMAGE ISOLATION|ROUND[S]? TRAPPED/.test(
      text,
    )
  )
    return "effect";
  if (/RELEASE AUTHORIZED/.test(text)) return "guidance";
  if (/LAUNCH|PHYSICAL RELEASE|CIWS WINDOW|SRBOC/.test(text)) return "fire";
  if (/OODA MANEUVER/.test(text)) return "maneuver";
  if (/SEEKER|DATALINK|FIRE CONTROL|ILLUMIN|CHAFF|ECM|LOCK TRANSFER/.test(text))
    return "guidance";
  if (/DETECT|TRACK|RADAR|SENSOR|CORRELATION/.test(text)) return "sensor";
  return "system";
}
function captureAarSnapshot(force = false) {
  if (!force && elapsed + 1e-6 < nextAarSnapshot) return;
  const datalinkSample = datalinkAarRecorder.sample(
    airCombat.tacticalNetworkObservation(elapsed),
    elapsed,
  );
  const sovietC2Sample = sovietC2AarRecorder.sample(
    airCombat.sovietC2Observation(elapsed),
    elapsed,
  );
  const fleetSample = fleetIntegration
    ? fleetAarRecorder.sample(fleetIntegration.observation(elapsed), elapsed)
    : undefined;
  aarEvents.push(...datalinkSample.events, ...sovietC2Sample.events, ...(fleetSample?.events ?? []));
  aarEvents.sort((a, b) => a.time - b.time);
  const headingFromVelocity = (velocity: THREE.Vector3) =>
    velocity.lengthSq() > 1e-6 ? Math.atan2(velocity.x, -velocity.z) : 0;
  const kinematics = (
    position: THREE.Vector3,
    velocity: THREE.Vector3,
  ) => ({
    x: position.x,
    y: position.y,
    z: position.z,
    heading: headingFromVelocity(velocity),
    pitch: Math.atan2(velocity.y, Math.hypot(velocity.x, velocity.z)),
    // Render models carry asset-axis correction rotations which are not flight attitude.
    roll: 0,
    speed: velocity.length() * 100,
    verticalSpeed: velocity.y * SENSOR_ALTITUDE_METERS_PER_UNIT,
  });
  const shipVelocity = new THREE.Vector3(1, 0, 0)
    .applyAxisAngle(new THREE.Vector3(0, 1, 0), defender.rotation.y)
    .multiplyScalar(shipSpeedKnots * 0.005144);
  const airLostComms = new Map(airCombat.lostCommsDiagnostics().map((entry) => [entry.formationId, entry]));
  const decisionAudits: NonNullable<AarSnapshot["decisions"]> = [
    ...airCombat.aircraft.map((aircraft) => {
      const tracks = [...aircraft.tracks.values(), ...aircraft.networkTracks.values()].sort((a,b)=>b.quality-a.quality);
      const best = tracks[0];
      const lost = airLostComms.get(aircraft.formationId);
      return {
        platformId: aircraft.id, side: aircraft.side, domain: "air" as const,
        action: aircraft.state,
        reason: aircraft.targetId
          ? `${aircraft.tacticalState.mode}: target selected from ${best?.source ?? "mission-order"}`
          : !best ? `${aircraft.tacticalState.mode}: no usable observed track`
            : best.engagementQuality !== "weapon" ? `${aircraft.tacticalState.mode}: best observed track is cue-only and cannot authorize weapons`
            : `${aircraft.tacticalState.mode}: weapon-quality track exists but no target satisfies current employment criteria`,
        targetId: aircraft.targetId,
        trackSource: best?.source ?? "none", trackQuality: best?.quality ?? 0,
        localTrackCount: aircraft.tracks.size, networkTrackCount: aircraft.networkTracks.size,
        commsState: lost ? "lost" as const : "connected" as const,
        doctrine: lost?.behavior ?? "networked",
        bestTrackId: best?.targetId,
        trackClassification: best?.classification,
        trackUncertainty: best?.uncertainty,
        trackAge: best ? Math.max(0, elapsed - best.lastUpdate) : undefined,
        weaponAuthority: best?.engagementQuality === "weapon",
      };
    }),
    ...(fleetSample?.snapshot.members.map((member) => {
      const assignment = fleetSample.snapshot.assignments.find((candidate) => candidate.shooterId === member.id && candidate.status !== "rejected");
      const rejection = fleetSample.snapshot.assignments.find((candidate) => candidate.shooterId === member.id && candidate.status === "rejected");
      const best = member.bestObservedTrack;
      const commsState = member.commsConnected === false ? "lost" as const : "connected" as const;
      return {
        platformId: member.id, side: member.side, domain: "surface" as const,
        action: assignment ? assignment.status : "weapons-hold",
        reason: assignment
          ? `AAW assignment backed by organic track ${assignment.localTrackId}`
          : rejection ? `assignment rejected: ${rejection.rejectionReason ?? "unspecified"}`
            : !best ? `${commsState === "lost" ? `lost-comms ${member.lostCommsDoctrine}; ` : ""}no observed track available`
              : !best.weaponAuthority ? `${commsState === "lost" ? `lost-comms ${member.lostCommsDoctrine}; ` : ""}best ${best.source} track is cue-only or below organic fire-control quality`
                : "weapon-quality organic track exists but engagement planner issued no assignment",
        targetId: assignment?.targetId ?? null,
        trackSource: best?.source ?? "none",
        trackQuality: best?.quality ?? 0,
        localTrackCount: member.localTracks, networkTrackCount: member.networkTracks,
        commsState, doctrine: member.lostCommsDoctrine,
        bestTrackId: best?.id,
        trackClassification: best?.classification,
        trackUncertainty: best?.uncertainty,
        trackAge: best?.age,
        weaponAuthority: best?.weaponAuthority ?? false,
      };
    }) ?? []),
  ];
  const snapshot: AarSnapshot = {
    time: elapsed,
    decisions: decisionAudits,
    ship: {
      ...kinematics(defender.position, shipVelocity),
      heading: defender.rotation.y,
      hull: hullIntegrity,
    },
    missiles: missiles
      .map((m, id) => ({ m, id }))
      .filter((x) => elapsed >= x.m.launchAt)
      .map((x) => ({
        id: x.id + 1,
        ...kinematics(x.m.mesh.position, x.m.velocity),
        phase: x.m.phase,
        threatType: x.m.threatType,
      })),
    interceptors: interceptors
      .map((i, id) => ({ i, id }))
      .filter((x) => x.i.mesh.visible)
      .map((x) => ({
        id: x.id + 1,
        ...kinematics(x.i.mesh.position, x.i.velocity),
        weapon: x.i.weapon,
        targetId: defenseSourceForTarget(x.i.target),
        shooterId: (x.i.mesh.userData.launchShipId as string | undefined) ?? "blue-surface-ship",
      })),
    chaff: chaffClouds.map((c, id) => ({
      id: c.serial || id + 1,
      ...kinematics(c.position, c.velocity),
      side: c.side,
    })),
    enemyPlatform: enemyPlatform
      ? {
          ...kinematics(enemyPlatform.model.position, enemyPlatform.velocity),
          heading: enemyPlatform.model.rotation.y,
          hull: enemyPlatform.hullIntegrity,
          destroyed: enemyPlatform.destroyed,
          name: enemyPlatform.definition.name,
        }
      : null,
    surfaceStrikes: surfaceStrikeMissiles.map((missile) => ({
      id: missile.id,
      ...kinematics(missile.mesh.position, missile.velocity),
      phase: missile.phase,
      targetId: "red-surface-ship",
    })),
    aircraft: airCombat.aircraft.map((aircraft) => ({
      id: aircraft.id,
      name: aircraft.definition.name,
      side: aircraft.side,
      ...kinematics(aircraft.position, aircraft.velocity),
      state: aircraft.state,
      mission: aircraft.mission,
      alive: aircraft.alive,
      structure: aircraft.subsystemHealth.get("structure") ?? 0,
      targetId: aircraft.targetId,
      localTracks: aircraft.tracks.size,
      networkTracks: aircraft.networkTracks.size,
      bestTrackSource: [...aircraft.tracks.values(), ...aircraft.networkTracks.values()].sort((a,b)=>b.quality-a.quality)[0]?.source ?? "none",
      bestTrackQuality: [...aircraft.tracks.values(), ...aircraft.networkTracks.values()].reduce((best,track)=>Math.max(best,track.quality),0),
      lostCommsDoctrine: airCombat.lostCommsDiagnostics().find((entry)=>entry.formationId===aircraft.formationId)?.behavior ?? "networked",
      tacticalState: `${aircraft.tacticalState.mode}/${aircraft.tacticalState.threatPhase}/${aircraft.tacticalState.energyPriority}`,
      sovietSeadState: aircraft.sovietSeadState,
      sovietSeadRole: airCombat.sovietSeadAssignmentFor(aircraft.id, elapsed)?.role,
      sovietSeadEmitter: airCombat.sovietSeadAssignmentFor(aircraft.id, elapsed)?.emitterId,
      sovietSeadCueQuality: airCombat.sovietSeadAssignmentFor(aircraft.id, elapsed)?.cueQuality,
    })),
    airWeapons: airCombat.missiles.map((missile) => ({
      id: missile.id,
      name: missile.definition.name,
      side: missile.side,
      ...kinematics(missile.position, missile.velocity),
      phase: missile.phase,
      targetId: missile.targetId,
      shooterId: missile.shooterId,
      seekerAcquired: missile.seekerAcquired,
      midcourseLastUpdateAt: missile.midcourseLastUpdateAt,
      midcourseTrackQuality: missile.midcourseTrackQuality,
      midcourseUncertainty: missile.midcourseUncertainty,
      midcourseLinkLostSeconds: missile.midcourseLinkLostAt === null ? 0 : Math.max(0, elapsed - missile.midcourseLinkLostAt),
      inertialContinuation: missile.inertialContinuation,
      autonomousSearchAuthorized: missile.autonomousSearchAuthorized,
      midcourseSource: missile.midcourseSource,
      armSeekerMode: missile.armSeekerMode,
      targetEmitterId: missile.targetEmitterId,
      armMemoryExpiresAt: missile.armMemoryExpiresAt,
    })),
    airDecoys: airCombat.decoys.map((decoy) => ({
      id: decoy.id,
      type: decoy.decoyType,
      ...kinematics(decoy.position, decoy.velocity),
      alive: decoy.alive,
      side: decoy.side,
    })),
    datalink: datalinkSample.snapshot,
    sovietC2: sovietC2Sample.snapshot,
    fleet: fleetSample?.snapshot,
    aewCommands: airCombat.aewCommands(elapsed).map(command=>({
      id:command.id,controllerId:command.controllerId,participantId:command.participantId,
      controllerTrackId:command.controllerTrackId,mode:command.mode,
      x:command.interceptPoint.x,y:command.interceptPoint.y,z:command.interceptPoint.z,
      quality:command.quality,uncertainty:command.uncertainty,
      commandedSpeed:command.commandedSpeed,radarActivationRange:command.radarActivationRange,
      expiresAt:command.expiresAt,
    })),
    spaceWeather: activeSpaceWeatherSnapshot ? {
      phase: activeSpaceWeatherSnapshot.phase,
      intensity: activeSpaceWeatherSnapshot.intensity,
      hfAvailability: activeSpaceWeatherSnapshot.hfAvailability,
      vhfUhfReliability: activeSpaceWeatherSnapshot.vhfUhfReliability,
      satelliteReliability: activeSpaceWeatherSnapshot.satelliteReliability,
      gnssQuality: activeSpaceWeatherSnapshot.gnssQuality,
      radarNoise: activeSpaceWeatherSnapshot.radarNoise,
      magneticDisturbance: activeSpaceWeatherSnapshot.magneticDisturbance,
      communicationWindowOpen: activeSpaceWeatherSnapshot.communicationWindowOpen,
      communicationWindowStrength: activeSpaceWeatherSnapshot.communicationWindowStrength,
    } : undefined,
  };
  if (
    force &&
    aarSnapshots.length &&
    Math.abs(aarSnapshots[aarSnapshots.length - 1].time - elapsed) < 0.01
  )
    aarSnapshots[aarSnapshots.length - 1] = snapshot;
  else aarSnapshots.push(snapshot);
  nextAarSnapshot = elapsed + 0.25;
}
function aarTime(time: number) {
  return `${String(Math.floor(time / 60)).padStart(2, "0")}:${String(Math.floor(time % 60)).padStart(2, "0")}.${Math.floor((time % 1) * 10)}`;
}
function renderAarFrame(index: number) {
  const canvas = resultPanel.querySelector(
      "#aarCanvas",
    ) as HTMLCanvasElement | null,
    slider = resultPanel.querySelector("#aarSlider") as HTMLInputElement | null,
    label = resultPanel.querySelector("#aarTime") as HTMLElement | null;
  if (!canvas || !slider || !label || !aarSnapshots.length) return;
  index = THREE.MathUtils.clamp(Math.round(index), 0, aarSnapshots.length - 1);
  slider.value = String(index);
  if (!activeAarPrecomputed) {
    activeAarPrecomputed = precomputeAarReplayData(aarSnapshots as never);
  }
  const snapshot = aarSnapshots[index],
    ctx = canvas.getContext("2d")!,
    w = canvas.width,
    h = canvas.height,
    { spanX, spanZ, centerX, centerZ } = activeAarPrecomputed.bounds,
    scale = Math.min((w - 80) / spanX, (h - 70) / spanZ),
    map = (p: { x: number; z: number }) => ({
      x: w / 2 + (p.x - centerX) * scale,
      y: h / 2 + (p.z - centerZ) * scale,
    });
  ctx.fillStyle = "#06151b";
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = "rgba(77,151,153,.16)";
  ctx.lineWidth = 1;
  for (let x = 20; x < w; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 20; y < h; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  const drawPolyline = (
    pts: ReadonlyArray<{ snapIdx: number; x: number; z: number }>,
    strokeStyle: string,
  ) => {
    ctx.strokeStyle = strokeStyle;
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < pts.length; i += 2) {
      const pt = pts[i];
      if (pt.snapIdx > index) break;
      const p = map(pt);
      if (!started) {
        ctx.moveTo(p.x, p.y);
        started = true;
      } else {
        ctx.lineTo(p.x, p.y);
      }
    }
    if (started) ctx.stroke();
  };
  for (const m of snapshot.missiles) {
    const pts = activeAarPrecomputed.missileTracks.get(m.id);
    if (pts) drawPolyline(pts, "rgba(239,100,84,.42)");
  }
  for (const pts of activeAarPrecomputed.interceptorTracks.values()) {
    drawPolyline(pts, "rgba(112,220,239,.32)");
  }
  for (const st of snapshot.surfaceStrikes) {
    const pts = activeAarPrecomputed.surfaceTracks.get(st.id);
    if (pts) drawPolyline(pts, "rgba(103,200,255,.42)");
  }
  for (const pts of activeAarPrecomputed.aircraftTracks.values()) {
    const side = pts[0]?.side ?? "blue";
    drawPolyline(
      pts,
      side === "blue" ? "rgba(79,224,209,.28)" : "rgba(255,120,104,.28)",
    );
  }
  for (const fm of snapshot.fleet?.members ?? []) {
    if (!fm.alive && fm.hull <= 0) continue;
    const p = map(fm);
    ctx.strokeStyle = "#5dd7cf";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(p.x - 5, p.y - 5, 10, 10);
    ctx.fillStyle = "#9ae7e1";
    ctx.font = "10px Consolas";
    ctx.fillText(fm.name, p.x + 8, p.y - 5);
  }
  for (const ac of snapshot.aircraft ?? []) {
    if (!ac.alive) continue;
    const p = map(ac);
    ctx.fillStyle = ac.side === "blue" ? "#67e8f9" : "#ff8b7a";
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - 5);
    ctx.lineTo(p.x + 4, p.y + 4);
    ctx.lineTo(p.x - 4, p.y + 4);
    ctx.closePath();
    ctx.fill();
  }
  for (const aw of snapshot.airWeapons ?? []) {
    const p = map(aw);
    ctx.fillStyle = aw.side === "blue" ? "#bae6fd" : "#fca5a5";
    ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
  }
  for (const decoy of snapshot.airDecoys ?? []) {
    const p = map(decoy);
    ctx.strokeStyle = "#fcd34d";
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const cloud of snapshot.chaff) {
    const p = map(cloud);
    ctx.strokeStyle =
      cloud.side === "ship"
        ? "#71ddd7"
        : cloud.side === "platform"
          ? "#ff9f78"
          : "#e4c66f";
    ctx.globalAlpha = 0.72;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  for (const track of snapshot.datalink?.tracks ?? []) {
    const p = map(track),
      radius = THREE.MathUtils.clamp(Math.sqrt(Math.max(1, track.uncertainty)) * 0.38 * scale, 5, 70);
    ctx.save();
    ctx.strokeStyle = track.network === "link11" ? "rgba(228,170,84,.72)" : "rgba(66,215,232,.72)";
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = ctx.strokeStyle;
    ctx.font = "9px Consolas";
    ctx.fillText(`${track.network.toUpperCase()} CUE Q${track.quality.toFixed(2)} A${track.age.toFixed(1)}`, p.x + 6, p.y - 6);
    ctx.restore();
  }
  for (const node of snapshot.datalink?.nodes ?? []) {
    const p = map(node);
    ctx.strokeStyle = node.network === "link11" ? "#e4aa54" : "#42d7e8";
    ctx.lineWidth = node.role === "ncs" ? 3 : 1;
    ctx.beginPath();
    ctx.arc(p.x, p.y, node.role === "ncs" ? 7 : 4, 0, Math.PI * 2);
    ctx.stroke();
  }
  for (const area of snapshot.sovietC2?.maritimeAreas ?? []) {
    const p = map(area);
    ctx.save();ctx.translate(p.x, p.y);ctx.rotate(-area.uncertaintyBearing);
    ctx.strokeStyle = "rgba(255,163,79,.76)";ctx.setLineDash([6, 4]);ctx.lineWidth = 1.2;
    ctx.beginPath();ctx.ellipse(0, 0, Math.max(5, area.uncertaintyMajor * scale), Math.max(4, area.uncertaintyMinor * scale), 0, 0, Math.PI * 2);ctx.stroke();ctx.restore();
    ctx.fillStyle = "#ffa34f";ctx.font = "9px Consolas";ctx.fillText(`${area.source.toUpperCase()} ${area.reportTrackId}`, p.x + 7, p.y - 7);
  }
  for (const command of snapshot.sovietC2?.gciCommands ?? []) {
    const p = map(command);ctx.strokeStyle = "#d85cff";ctx.lineWidth = 1.5;ctx.beginPath();ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);ctx.stroke();ctx.fillStyle = "#e8adff";ctx.font = "9px Consolas";ctx.fillText("GCI INTERCEPT", p.x + 8, p.y - 6);
  }
  for (const order of snapshot.sovietC2?.fleetOrders ?? []) {
    const p = map(order);ctx.strokeStyle = "#e85f4c";ctx.lineWidth = 1.5;ctx.strokeRect(p.x - 5, p.y - 5, 10, 10);ctx.fillStyle = "#ff9b8d";ctx.font = "9px Consolas";ctx.fillText(order.id, p.x + 8, p.y - 6);
  }
  for (const salvo of snapshot.sovietC2?.salvoAssignments ?? []) {
    const p = map(salvo);ctx.fillStyle = snapshot.time >= salvo.releaseAt ? "#ffdf6e" : "#e85f4c";ctx.beginPath();ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);ctx.fill();
  }
  for (const interceptor of snapshot.interceptors) {
    const p = map(interceptor);
    ctx.fillStyle = "#8de9f3";
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fill();
  }
  for (const missile of snapshot.missiles) {
    const p = map(missile);
    ctx.strokeStyle = missile.phase === "destroyed" ? "#713f3b" : "#ef6454";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - 5);
    ctx.lineTo(p.x + 5, p.y);
    ctx.lineTo(p.x, p.y + 5);
    ctx.lineTo(p.x - 5, p.y);
    ctx.closePath();
    ctx.stroke();
    if (missile.phase !== "destroyed") {
      ctx.fillStyle = "#eaa39b";
      ctx.font = "10px Consolas";
      ctx.fillText(`T${missile.id}`, p.x + 8, p.y - 7);
    }
  }
  for (const missile of snapshot.surfaceStrikes) {
    if (missile.phase === "destroyed") continue;
    const p = map(missile);
    ctx.fillStyle = "#67c8ff";
    ctx.fillRect(p.x - 3, p.y - 3, 6, 6);
  }
  if (snapshot.enemyPlatform) {
    const target = map(snapshot.enemyPlatform);
    ctx.strokeStyle = snapshot.enemyPlatform.destroyed ? "#713f3b" : "#ff6758";
    ctx.lineWidth = 2;
    ctx.strokeRect(target.x - 11, target.y - 6, 22, 12);
    ctx.fillStyle = "#eaa39b";
    ctx.font = "10px Consolas";
    ctx.fillText(
      `${snapshot.enemyPlatform.name} ${Math.round(snapshot.enemyPlatform.hull)}%`,
      target.x + 14,
      target.y - 8,
    );
  }
  const ship = map(snapshot.ship),
    fx = Math.cos(snapshot.ship.heading),
    fz = -Math.sin(snapshot.ship.heading);
  ctx.fillStyle = snapshot.ship.hull > 0 ? "#69d6ce" : "#925249";
  ctx.beginPath();
  ctx.moveTo(ship.x + fx * 12, ship.y + fz * 12);
  ctx.lineTo(ship.x - fx * 7 + fz * 6, ship.y - fz * 7 - fx * 6);
  ctx.lineTo(ship.x - fx * 7 - fz * 6, ship.y - fz * 7 + fx * 6);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = "rgba(105,214,206,.28)";
  ctx.beginPath();
  ctx.arc(ship.x, ship.y, 20, 0, Math.PI * 2);
  ctx.stroke();
  const sovietC2 = snapshot.sovietC2;
  label.textContent = `T+${aarTime(snapshot.time)} / HULL ${snapshot.ship.hull}% / ${snapshot.missiles.filter((m) => m.phase !== "destroyed").length} THREATS${snapshot.enemyPlatform ? ` / TARGET ${Math.round(snapshot.enemyPlatform.hull)}%` : ""}${snapshot.datalink ? ` / ${snapshot.datalink.era.toUpperCase()} ${snapshot.datalink.enabled ? "ONLINE" : "OFF"} / ${snapshot.datalink.tracks.length} CUES` : ""}${sovietC2 ? ` / SOVIET C2 ${sovietC2.maritimeAreas.length} AREA ${sovietC2.fleetOrders.length} ORDER ${sovietC2.salvoAssignments.length} SALVO` : ""}`;
  const eventButtons = [
    ...resultPanel.querySelectorAll<HTMLButtonElement>(".aar-event"),
  ];
  let active = -1;
  aarEvents.forEach((event, eventIndex) => {
    if (event.time <= snapshot.time + 0.01) active = eventIndex;
  });
  eventButtons.forEach((button, eventIndex) =>
    button.classList.toggle("current", eventIndex === active),
  );
  if (active >= 0) {
    let matchedIdx = -1;
    for (let i = 0; i < eventButtons.length; i++) {
      if (Number(eventButtons[i].dataset.index) === active) {
        matchedIdx = i;
        break;
      }
    }
    if (matchedIdx >= 0) eventButtons[matchedIdx]?.scrollIntoView({ block: "nearest" });
  }
}
function showAar(outcome: string, score: number) {
  activeAarPrecomputed = precomputeAarReplayData(aarSnapshots as never);
  const bdaEntries = extractAarBdaEntries(aarEvents);
  const samShots = aarEvents.filter((e) =>
      /^(RIM-67|SM-2MR|SM-2ER) .* LAUNCH/.test(e.text),
    ).length,
    hardKills = aarEvents.filter((e) =>
      / INTERCEPT |CIWS KILL/.test(e.text),
    ).length,
    softKills = aarEvents.filter((e) => /SOFT KILL/.test(e.text)).length,
    impacts = aarEvents.filter((e) => / IMPACT /.test(e.text)).length,
    harpoons = aarEvents.filter((e) =>
      /RGM-84 HARPOON SURFACE LAUNCH/i.test(e.text),
    ).length,
    networkEvents = aarEvents.filter((event) => event.category === "network").length;
  resultPanel.innerHTML = `<header class="aar-top"><div><small>AFTER ACTION REVIEW / ${activeShip.name}</small><h2>${outcome}</h2></div><div class="aar-score">SCORE <b>${score}</b></div></header><div class="aar-metrics"><span>THREATS<b>${missiles.length}</b></span><span>SAM SHOTS<b>${samShots}</b></span><span>HARD KILLS<b>${hardKills}</b></span><span>SOFT KILLS<b>${softKills}</b></span><span>LEAKERS<b>${impacts}</b></span><span>HARPOONS<b>${harpoons}</b></span><span>NETWORK<b>${networkEvents}</b></span><span>SURFACE HITS<b>${surfaceHits}</b></span><span>PROG DAMAGE<b>${surfaceProgressiveDamage.toFixed(1)}</b></span><span>SFC MISSES<b>${surfaceMisses}</b></span><span>SFC SOFT KILLS<b>${surfaceSoftKills}</b></span><span>SFC PD KILLS<b>${surfacePointDefenseKills}</b></span><span>TARGET HULL<b>${Math.round(enemyPlatform?.hullIntegrity ?? 0)}%</b></span><span>HULL<b>${hullIntegrity}%</b></span></div><nav class="aar-tabs" role="tablist"><button type="button" role="tab" class="active" data-aar-tab="replay" aria-selected="true">${t("aar.tabReplay")}</button><button type="button" role="tab" data-aar-tab="bda" aria-selected="false">${t("aar.tabBda")} (${bdaEntries.length})</button></nav><div class="aar-body" data-aar-pane="replay"><section class="aar-replay"><div class="aar-section-head"><b>TACTICAL REPLAY</b><span id="aarTime"></span></div><canvas id="aarCanvas" width="900" height="440"></canvas><div class="aar-controls"><button id="aarStart" title="Jump to start">|&lt;</button><button id="aarPlay">PLAY</button><input id="aarSlider" type="range" min="0" max="${Math.max(0, aarSnapshots.length - 1)}" value="${Math.max(0, aarSnapshots.length - 1)}"><button id="aarEnd" title="Jump to end">&gt;|</button></div></section><aside class="aar-timeline"><div class="aar-section-head"><b>EVENT TIMELINE</b><span>${aarEvents.length} EVENTS</span></div><input id="aarEventSearch" class="aar-event-search" type="search" placeholder="${t("aar.searchPlaceholder")}" aria-label="Search AAR events"><nav class="aar-event-filters"><button class="active" data-filter="all">ALL</button><button data-filter="combat">COMBAT</button><button data-filter="network">NETWORK</button><button data-filter="soviet-c2">SOVIET C2</button></nav><div id="aarEvents"></div></aside></div><section class="aar-bda-pane" data-aar-pane="bda" hidden><div class="aar-section-head"><b>ENGAGEMENTS &amp; BATTLE DAMAGE ASSESSMENT (WHY HIT / WHY MISS)</b><span>${bdaEntries.length} RESOLUTIONS</span></div><div id="aarBdaList" class="aar-bda-list"></div></section><footer class="aar-footer"><button id="aarExportTacview">${t("aar.exportTacview")}</button><button id="aarExportJson">${t("aar.exportJson")}</button><button id="aarExportCsv">${t("aar.exportCsv")}</button><button id="aarExportMd">${t("aar.exportMd")}</button><button id="aarClose">${t("aar.close")}</button><button id="restartMission">${t("aar.restart")}</button></footer>`;
  const jumpToTime = (targetTime: number) => {
    if (!aarSnapshots.length) return;
    const snapshotIndex = aarSnapshots.reduce(
      (best, s, index) =>
        Math.abs(s.time - targetTime) <
        Math.abs(aarSnapshots[best].time - targetTime)
          ? index
          : best,
      0,
    );
    renderAarFrame(snapshotIndex);
  };
  const eventList = resultPanel.querySelector("#aarEvents")!;
  // A08/A12: Pre-index events & render a capped window (max 200 DOM nodes) so 30k+ events stay instant.
  const indexedEvents = aarEvents.map((event, eventIndex) => ({
    index: eventIndex,
    time: event.time,
    category: event.category,
    text: event.text,
    lower: event.text.toLowerCase(),
    isSovietC2: /SOVIET C2|SOVIET GCI|SOVIET STRATEGIC|SOVIET FLEET|SOVIET SALVO|GCI COMMAND|TARGET AREA RECEIVED|FLEET STRIKE ORDER|SALVO ASSIGNMENT|ACOMMANDER/.test(
      event.text,
    ),
  }));
  const AAR_WINDOW_MAX = 200;
  let filteredEvents = indexedEvents;
  let activeCategoryFilter = "all";
  let lastWindowStart = -1;
  const renderEventWindow = (centerIdx = -1) => {
    const total = filteredEvents.length;
    const half = Math.floor(AAR_WINDOW_MAX / 2);
    const start = total <= AAR_WINDOW_MAX
      ? 0
      : Math.max(0, Math.min(total - AAR_WINDOW_MAX, (centerIdx >= 0 ? centerIdx : 0) - half));
    const end = Math.min(total, start + AAR_WINDOW_MAX);
    if (start === lastWindowStart && eventList.childElementCount === end - start) {
      if (centerIdx >= 0) {
        eventList.querySelectorAll<HTMLElement>(".aar-event").forEach((el) => {
          el.classList.toggle("current", Number(el.dataset.index) === filteredEvents[centerIdx]?.index);
        });
      }
      return;
    }
    lastWindowStart = start;
    const frag = document.createDocumentFragment();
    for (let i = start; i < end; i++) {
      const ev = filteredEvents[i];
      const button = document.createElement("button");
      button.className = `aar-event ${ev.category}${i === centerIdx ? " current" : ""}`;
      button.innerHTML = `<time>${aarTime(ev.time)}</time><span></span>`;
      (button.querySelector("span") as HTMLElement).textContent = ev.text;
      button.onclick = () => jumpToTime(ev.time);
      button.dataset.index = String(ev.index);
      button.dataset.category = ev.category;
      button.dataset.sovietC2 = String(ev.isSovietC2);
      frag.appendChild(button);
    }
    if (total > AAR_WINDOW_MAX) {
      const note = document.createElement("div");
      note.className = "aar-event-window-note";
      note.textContent = `Showing ${start + 1}–${end} of ${total} events (use search/filter to narrow)`;
      frag.appendChild(note);
    }
    eventList.replaceChildren(frag);
  };
  renderEventWindow(0);
  const bdaList = resultPanel.querySelector("#aarBdaList")!;
  if (bdaEntries.length === 0) {
    const empty = document.createElement("div");
    empty.className = "aar-bda-empty";
    empty.textContent = "No terminal engagement resolutions recorded yet.";
    bdaList.appendChild(empty);
  } else {
    for (const entry of bdaEntries) {
      const row = document.createElement("button");
      row.type = "button";
      row.className = `aar-bda-row outcome-${entry.outcome.toLowerCase().replace(/\s+/g, "-")}`;
      row.innerHTML = `<time>${aarTime(entry.time)}</time><b>${entry.weapon}</b><span class="bda-outcome">${entry.outcome}</span><span class="bda-reason"></span>`;
      (row.querySelector(".bda-reason") as HTMLElement).textContent =
        `${entry.reason} — ${entry.raw}`;
      row.onclick = () => {
        resultPanel.querySelector<HTMLButtonElement>('[data-aar-tab="replay"]')?.click();
        jumpToTime(entry.time);
      };
      bdaList.appendChild(row);
    }
  }
  const searchInput = resultPanel.querySelector("#aarEventSearch") as HTMLInputElement;
  const applyEventFilters = () => {
    const q = searchInput.value.trim().toLowerCase();
    filteredEvents = indexedEvents.filter((ev) => {
      const network = ev.category === "network";
      if (activeCategoryFilter === "network" && !network) return false;
      if (activeCategoryFilter === "combat" && network) return false;
      if (activeCategoryFilter === "soviet-c2" && !ev.isSovietC2) return false;
      if (q.length > 0 && !ev.lower.includes(q)) return false;
      return true;
    });
    lastWindowStart = -1;
    renderEventWindow(0);
  };
  searchInput.addEventListener("input", applyEventFilters);
  for (const filter of resultPanel.querySelectorAll<HTMLButtonElement>(".aar-event-filters button"))
    filter.onclick = () => {
      activeCategoryFilter = filter.dataset.filter ?? "all";
      resultPanel.querySelectorAll(".aar-event-filters button").forEach((button) =>
        button.classList.toggle("active", button === filter));
      applyEventFilters();
    };
  for (const tabBtn of resultPanel.querySelectorAll<HTMLButtonElement>(".aar-tabs button")) {
    tabBtn.onclick = () => {
      const tab = tabBtn.dataset.aarTab ?? "replay";
      resultPanel.querySelectorAll<HTMLButtonElement>(".aar-tabs button").forEach((b) => {
        const selected = b === tabBtn;
        b.classList.toggle("active", selected);
        b.setAttribute("aria-selected", String(selected));
      });
      const replayPane = resultPanel.querySelector<HTMLElement>('[data-aar-pane="replay"]')!;
      const bdaPane = resultPanel.querySelector<HTMLElement>('[data-aar-pane="bda"]')!;
      replayPane.style.display = tab === "replay" ? "grid" : "none";
      bdaPane.hidden = tab !== "bda";
    };
  }
  const slider = resultPanel.querySelector("#aarSlider") as HTMLInputElement,
    play = resultPanel.querySelector("#aarPlay") as HTMLButtonElement;
  slider.oninput = () => renderAarFrame(Number(slider.value));
  (resultPanel.querySelector("#aarStart") as HTMLButtonElement).onclick = () =>
    renderAarFrame(0);
  (resultPanel.querySelector("#aarEnd") as HTMLButtonElement).onclick = () =>
    renderAarFrame(aarSnapshots.length - 1);
  play.onclick = () => {
    if (aarReplayTimer !== undefined) {
      clearInterval(aarReplayTimer);
      aarReplayTimer = undefined;
      play.textContent = "PLAY";
      return;
    }
    if (Number(slider.value) >= aarSnapshots.length - 1) renderAarFrame(0);
    play.textContent = "PAUSE";
    aarReplayTimer = window.setInterval(() => {
      const next = Number(slider.value) + 1;
      if (next >= aarSnapshots.length) {
        clearInterval(aarReplayTimer);
        aarReplayTimer = undefined;
        play.textContent = "PLAY";
        return;
      }
      renderAarFrame(next);
    }, 90);
  };
  const closeAarModal = () => {
    if (aarReplayTimer !== undefined) clearInterval(aarReplayTimer);
    aarReplayTimer = undefined;
    modalManager.close("aar");
    resultPanel.style.display = "none";
  };
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  (resultPanel.querySelector("#aarClose") as HTMLButtonElement).onclick = closeAarModal;
  (resultPanel.querySelector("#aarExportTacview") as HTMLButtonElement).onclick =
    exportCurrentTacview;
  (resultPanel.querySelector("#aarExportJson") as HTMLButtonElement).onclick = () =>
    downloadTextFile(
      exportAarAsJson(activeShip.name, outcome, score, aarEvents, bdaEntries),
      `coldwar-intercept-aar-${stamp}.json`,
    );
  (resultPanel.querySelector("#aarExportCsv") as HTMLButtonElement).onclick = () =>
    downloadTextFile(
      exportAarAsCsv(aarEvents),
      `coldwar-intercept-aar-${stamp}.csv`,
    );
  (resultPanel.querySelector("#aarExportMd") as HTMLButtonElement).onclick = () =>
    downloadTextFile(
      exportAarAsMarkdown(activeShip.name, outcome, score, bdaEntries, aarEvents),
      `coldwar-intercept-aar-${stamp}.md`,
    );
  (resultPanel.querySelector("#restartMission") as HTMLButtonElement).onclick =
    () => location.reload();
  resultPanel.style.display = "flex";
  modalManager.open({
    id: "aar",
    element: resultPanel,
    ariaLabel: "After Action Review",
    initialFocus: () => resultPanel.querySelector<HTMLElement>("#aarClose"),
    onClose: closeAarModal,
  });
  renderAarFrame(aarSnapshots.length - 1);
}
function tacviewFilename() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `coldwar-intercept-${stamp}.acmi`;
}
function exportCurrentTacview() {
  const acmi = exportTacviewAcmi(aarSnapshots, aarEvents, {
    title: `${activeShip.name} After Action Review`,
    worldUnitsPerKm,
    referenceTime: new Date(),
    blueShipName: `${activeShip.name} ${activeShip.hullNumber}`,
  });
  downloadTextFile(acmi, tacviewFilename());
}
function augmentAarSubsystemSummary() {
  const metrics = resultPanel.querySelector(".aar-metrics");
  if (!metrics) return;
  const heading = resultPanel.querySelector(".aar-top small");
  if (heading) heading.textContent = `AFTER ACTION REVIEW / ${activeShip.name}`;
  const operational = subsystemList.filter(
      (system) => system.health > 5,
    ).length,
    average = Math.round(
      subsystemList.reduce((sum, system) => sum + system.health, 0) /
        subsystemList.length,
    ),
    metric = document.createElement("span");
  metric.innerHTML = `SYSTEMS<b>${operational}/${subsystemList.length} / ${average}%</b>`;
  metrics.appendChild(metric);
}
function finishMission(victory: boolean, outcomeOverride?: string) {
  if (missionEnded) return;
  missionEnded = true;
  running = false;
  captureAarSnapshot(true);
  const systemAverage =
      subsystemList.reduce((sum, system) => sum + system.health, 0) /
      subsystemList.length,
    score = Math.max(
      0,
      Math.round(
        hullIntegrity * 8 +
          systemAverage * 2 +
          ammo * 150 +
          sm2Ammo * 100 +
          ciwsRounds / 10 -
          Math.max(0, elapsed - 20) * 5,
      ),
    ),
    outcome =
      outcomeOverride ??
      (victory
        ? leakers === 0
          ? "AIRSPACE SECURED"
          : `RAID SURVIVED / ${leakers} LEAKER${leakers === 1 ? "" : "S"}`
        : `${activeShip.name} DISABLED`);
  showAar(outcome, score);
  augmentAarSubsystemSummary();
  if (tacviewAutoExportInput.checked) exportCurrentTacview();
  telemetryBridge.flush(performance.now(), true);
}
function controlButton(
  label: string,
  action: () => void,
  parent: HTMLElement = actionDock,
  extraClass = "",
) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = extraClass ? `hud-btn ${extraClass}` : "hud-btn";
  b.textContent = label;
  b.onclick = action;
  parent.appendChild(b);
  return b;
}

const primaryCombatGroup = document.createElement("div");
primaryCombatGroup.className = "action-group";
actionDock.appendChild(primaryCombatGroup);

const sensorsPopoverWrap = document.createElement("div");
sensorsPopoverWrap.className = "action-popover-wrap";
const sensorsToggleBtn = controlButton(
  "SENSORS & DEFENSE",
  () => commandBus.dispatch({ type: "hud/toggle-popover", popover: "sensors" }),
  sensorsPopoverWrap,
);
sensorsToggleBtn.setAttribute("aria-expanded", "false");
const sensorsPopover = document.createElement("div");
sensorsPopover.className = "action-popover";
sensorsPopover.hidden = true;
sensorsPopover.innerHTML = '<div class="action-popover-title">SENSORS &amp; SHIP DEFENSE</div>';
sensorsPopoverWrap.appendChild(sensorsPopover);
actionDock.appendChild(sensorsPopoverWrap);

const opforPopoverWrap = document.createElement("div");
opforPopoverWrap.className = "action-popover-wrap";
const opforToggleBtn = controlButton(
  "OPFOR OVERRIDES",
  () => commandBus.dispatch({ type: "hud/toggle-popover", popover: "opfor" }),
  opforPopoverWrap,
);
opforToggleBtn.setAttribute("aria-expanded", "false");
const opforPopover = document.createElement("div");
opforPopover.className = "action-popover";
opforPopover.hidden = true;
opforPopover.innerHTML = '<div class="action-popover-title">OPFOR / SANDBOX OVERRIDES</div>';
opforPopoverWrap.appendChild(opforPopover);
actionDock.appendChild(opforPopoverWrap);

const restartConfirmModal = document.createElement("div");
restartConfirmModal.className = "restart-confirm-modal";
restartConfirmModal.setAttribute("role", "dialog");
restartConfirmModal.setAttribute("aria-modal", "true");
restartConfirmModal.setAttribute("aria-labelledby", "restartConfirmTitle");
restartConfirmModal.hidden = true;
restartConfirmModal.innerHTML =
  '<div class="restart-confirm-card"><h2 id="restartConfirmTitle">RESTART SIMULATION?</h2><p>Unsaved mission progress and active engagement telemetry will be lost.</p><div class="restart-confirm-actions"><button type="button" class="hud-btn" id="restartCancelBtn">CANCEL</button><button type="button" class="hud-btn danger" id="restartConfirmBtn">CONFIRM RESTART</button></div></div>';
document.body.appendChild(restartConfirmModal);
const restartCancelBtn = restartConfirmModal.querySelector("#restartCancelBtn") as HTMLButtonElement;
const restartConfirmBtn = restartConfirmModal.querySelector("#restartConfirmBtn") as HTMLButtonElement;
const closeRestartConfirmModal = () => {
  modalManager.close("restart-confirm");
  restartConfirmModal.hidden = true;
};
restartCancelBtn.addEventListener("click", closeRestartConfirmModal);
restartConfirmBtn.addEventListener("click", () => {
  commandBus.dispatch({ type: "sim/confirm-restart" });
});

function syncPauseBadge() {
  const paused = !running || scenarioBriefingLocked;
  hudRoot.classList.toggle("is-paused", paused);
  pauseBadge.hidden = !paused;
  flowPauseButton.textContent = running ? "PAUSE" : "RESUME";
  flowPauseButton.setAttribute("aria-pressed", String(!running));
}

function syncHudLayoutState() {
  hudRoot.dataset.leftCollapsed = String(leftRailCollapsed);
  hudRoot.dataset.rightCollapsed = String(rightRailCollapsed);
  hudRoot.dataset.mobileDrawer = activeMobileDrawer;
  leftRailExpandBtn.setAttribute("aria-expanded", String(!leftRailCollapsed));
  rightRailExpandBtn.setAttribute("aria-expanded", String(!rightRailCollapsed));

  const tabEmconBtn = leftDrawer.querySelector("#tabBtnEmcon") as HTMLButtonElement;
  const tabNetworkBtn = leftDrawer.querySelector("#tabBtnNetwork") as HTMLButtonElement;
  tabEmconBtn.setAttribute("aria-selected", String(activeLeftTab === "emcon"));
  tabNetworkBtn.setAttribute("aria-selected", String(activeLeftTab === "network"));
  emconPane.hidden = activeLeftTab !== "emcon";
  networkPane.hidden = activeLeftTab !== "network";

  sensorsPopover.hidden = activePopover !== "sensors";
  sensorsToggleBtn.setAttribute("aria-expanded", String(activePopover === "sensors"));
  opforPopover.hidden = activePopover !== "opfor";
  opforToggleBtn.setAttribute("aria-expanded", String(activePopover === "opfor"));
}

// Masthead Flow Bar (4 direct primary controls + compact MORE dropdown)
const flowPauseButton = controlButton(
  "PAUSE",
  () => commandBus.dispatch({ type: "sim/toggle-pause" }),
  mastheadFlow,
);
flowPauseButton.id = "flowPause";
const speedButton = controlButton(
  "TIME: 1X",
  () => commandBus.dispatch({ type: "sim/cycle-speed" }),
  mastheadFlow,
);

const flowMoreWrap = document.createElement("div");
flowMoreWrap.className = "masthead-more-wrap";
const flowMoreBtn = document.createElement("button");
flowMoreBtn.id = "flowMoreBtn";
flowMoreBtn.type = "button";
flowMoreBtn.className = "hud-btn";
flowMoreBtn.setAttribute("aria-expanded", "false");
flowMoreBtn.textContent = userSettings.language === "zh-CN" ? "更多 ▾" : "MORE ▾";
const flowMoreMenu = document.createElement("div");
flowMoreMenu.id = "flowMoreMenu";
flowMoreMenu.className = "masthead-more-menu";
flowMoreMenu.hidden = true;
flowMoreWrap.append(flowMoreBtn, flowMoreMenu);
const closeFlowMoreMenu = () => {
  flowMoreMenu.hidden = true;
  flowMoreBtn.setAttribute("aria-expanded", "false");
};
flowMoreBtn.addEventListener("click", (e) => {
  e.stopPropagation();
  const nextOpen = flowMoreMenu.hidden;
  flowMoreMenu.hidden = !nextOpen;
  flowMoreBtn.setAttribute("aria-expanded", String(nextOpen));
});

const flowSetupButton = controlButton(
  "SCENARIO SETUP",
  () => {
    closeFlowMoreMenu();
    commandBus.dispatch({ type: "sim/open-setup" });
  },
  flowMoreMenu,
);
flowSetupButton.id = "flowScenarioSetup";
if (activeEditorDraftSlot) {
  const backBtn = controlButton(
    "EDIT SCENARIO",
    () => { window.location.href = `./scenario-editor.html?slot=${encodeURIComponent(activeEditorDraftSlot!)}`; },
    flowMoreMenu,
  );
  backBtn.id = "flowEditScenario";
}

const cinematicCaptureEngine = isNativeWebGpu
  ? new BvhPathTracerEngine()
  : new CinematicCaptureEngine();
let wasRunningBeforePhoto = false;
const photoStudio = new PhotoStudioController({
  isZh: () => userSettings.language === "zh-CN",
  getInitialSunAngles: () => sunDirectionToAnglesDeg(activeLightingPreset.sunDirection),
  detectBackend: () => cinematicCaptureEngine.detectBackend(),
  onStartCapture: (settings, signal, onProgress, onPreview) =>
    cinematicCaptureEngine.capture({
      renderer,
      scene,
      camera,
      settings,
      signal,
      onProgress,
      onPreview,
    }),
  onClose: () => {
    if (wasRunningBeforePhoto && !scenarioBriefingLocked) {
      running = true;
      activeGuidanceRuntime?.setPaused(false);
    }
    syncPauseBadge();
  },
});
const openPhotoStudio = () => {
  if (photoStudio.isOpen()) return;
  closeFlowMoreMenu();
  wasRunningBeforePhoto = running;
  running = false;
  activeGuidanceRuntime?.setPaused(true);
  syncPauseBadge();
  void photoStudio.open();
};
const flowPhotoButton = controlButton(
  "PHOTO STUDIO",
  openPhotoStudio,
  flowMoreMenu,
);
flowPhotoButton.id = "flowPhotoStudio";
flowPhotoButton.title = "Experimental Cinematic Photo Studio (P)";

const flowEndAarButton = controlButton(
  "END EXERCISE / AAR",
  () => {
    closeFlowMoreMenu();
    commandBus.dispatch({ type: "sim/end-exercise" });
  },
  flowMoreMenu,
);
flowEndAarButton.id = "flowEndAar";

const flowRestartButton = controlButton(
  "RESTART",
  () => {
    closeFlowMoreMenu();
    commandBus.dispatch({ type: "sim/request-restart" });
  },
  flowMoreMenu,
  "danger",
);
flowRestartButton.id = "flowRestart";

const moreDivider = document.createElement("hr");
moreDivider.className = "masthead-more-divider";
flowMoreMenu.appendChild(moreDivider);
for (const [href, label] of [
  ["./surface-gallery.html", "SURFACE FLEET GALLERY"],
  ["./aircraft-gallery.html", "AIRCRAFT GALLERY"],
  ["./scenario-editor.html", "SCENARIO EDITOR"],
  ["./webgpu-lab.html", "WEBGPU LAB"],
]) {
  const link = document.createElement("a");
  link.href = href;
  link.textContent = label;
  flowMoreMenu.appendChild(link);
}

function syncFreeCamButton(): void {
  const active = cameraController.isFreeCam();
  if (flowFreeCamButton) {
    flowFreeCamButton.dataset.active = String(active);
    flowFreeCamButton.textContent = isScenicZh()
      ? active
        ? "退出漫游"
        : "自由镜头"
      : active
        ? "EXIT FREE"
        : "FREE CAM";
  }
}

function toggleFreeCam(): void {
  const active = cameraController.toggleFreeCam();
  syncFreeCamButton();
  if (active) {
    showScenicToast(
      isScenicZh()
        ? "自由漫游 (V) · 鼠标环视 · WASD 移动 · Q/E 升降 · Shift 加速"
        : "FREE CAM (V) · DRAG LOOK · WASD MOVE · Q/E HEIGHT · SHIFT BOOST",
    );
  }
}

flowFreeCamButton = controlButton(
  "FREE CAM",
  toggleFreeCam,
  mastheadFlow,
);
flowFreeCamButton.id = "flowFreeCam";
flowFreeCamButton.title = "Free-Cam Scenic Fly Mode (V)";
flowFreeCamButton.dataset.active = "false";

flowScenicUiButton = controlButton(
  "HIDE UI",
  () => setScenicUiHidden(!scenicUiHidden),
  mastheadFlow,
);
flowScenicUiButton.id = "flowScenicUi";
flowScenicUiButton.title = "Hide UI for Scenic View (H)";
flowScenicUiButton.dataset.active = "false";
mastheadFlow.appendChild(flowMoreWrap);
syncScenicButtons();
syncFreeCamButton();

document.addEventListener("pointerdown", (e) => {
  const target = e.target as Node | null;
  if (!flowMoreMenu.hidden && target && !flowMoreWrap.contains(target)) {
    closeFlowMoreMenu();
  }
  if (!lobbyToolsMenu.hidden && target && !lobbyToolsBtn.parentElement?.contains(target)) {
    lobbyToolsMenu.hidden = true;
    lobbyToolsBtn.setAttribute("aria-expanded", "false");
  }
});

window.addEventListener("keydown", (e) => {
  const tag = (e.target as HTMLElement | null)?.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
  if (e.key === "Escape" && photoStudio.isOpen()) {
    e.preventDefault();
    photoStudio.close();
  } else if ((e.key === "p" || e.key === "P") && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (photoStudio.isOpen()) {
      photoStudio.close();
    } else if (!scenarioBriefingLocked) {
      e.preventDefault();
      openPhotoStudio();
    }
  }
});

const settingsModal = document.createElement("div");
settingsModal.className = "restart-confirm-modal";
settingsModal.id = "settingsModal";
settingsModal.setAttribute("role", "dialog");
settingsModal.setAttribute("aria-modal", "true");
settingsModal.setAttribute("aria-labelledby", "settingsModalTitle");
settingsModal.hidden = true;
settingsModal.innerHTML = `<div class="restart-confirm-card settings-card">
  <h2 id="settingsModalTitle">${t("settings.title")}</h2>
  <div class="settings-grid">
    <label>${t("settings.graphicsTier")}
      <select id="cfgGraphicsTier">
        <option value="standard">STANDARD (WEBGL2)</option>
        <option value="high-quality">HIGH QUALITY (SKY + CLOUDS)</option>
        <option value="webgpu-ultra">WEBGPU ULTRA (COMPUTE)</option>
        <option value="webgpu-epic">EPIC • NORTH ATLANTIC OBSERVATORY (MAX)</option>
      </select>
    </label>
    <div id="cfgEpicRiskBox" hidden style="grid-column:1 / -1;padding:8px 10px;border:1px solid rgba(255,210,122,0.58);background:rgba(38,26,8,0.68);color:#ffe6b3;font:11px/1.45 'IBM Plex Mono',monospace">
      <div id="cfgEpicRiskText" style="margin-bottom:6px"></div>
      <label class="sandbox-toggle" style="margin:0;color:#fff2d1"><input id="cfgEpicAcceptRisk" type="checkbox"> <span id="cfgEpicAcceptLabel"></span></label>
    </div>
    <label>ULTRA / EPIC UPSCALER <span id="cfgUpscalerResBadge" style="margin-left:6px;color:#6be6ff;font-size:10px"></span>
      <select id="cfgUpscaler">
        <option value="taau-2.0">EPIC 2.0x NUCLEAR SSAA (LANCZOS2 + RCAS)</option>
        <option value="taau-1.5">EPIC 1.5x ULTRA SSAA (LANCZOS2 + RCAS)</option>
        <option value="taau-1.25">EPIC 1.25x BALANCED SSAA (LANCZOS2 + RCAS)</option>
        <option value="traa">TRAA (1.0x NATIVE)</option>
        <option value="taau-0.85">EPIC 0.85x TAAU QUALITY (LANCZOS2 + RCAS)</option>
        <option value="taau-0.75">TAAU (0.75x LANCZOS2 + RCAS)</option>
        <option value="fsr1">FSR1 (0.75x EASU + RCAS)</option>
        <option value="cdi-ndlss-auto">CDI-nDLSS AUTO (SMART DRS)</option>
        <option value="cdi-ndlss-quality">CDI-nDLSS QUALITY (0.72x AI-SR)</option>
        <option value="cdi-ndlss-balanced">CDI-nDLSS BALANCED (0.62x AI-SR)</option>
        <option value="cdi-ndlss-performance">CDI-nDLSS PERFORMANCE (0.54x AI-SR)</option>
        <option value="cdi-ndlss-ultra-performance">CDI-nDLSS ULTRA PERF (0.45x MAX FPS)</option>
        <option value="cdi-ndlss-extreme">CDI-nDLSS EXTREME (0.33x 89% AI)</option>
        <option value="cdi-ndlss-hyper-extreme">CDI-nDLSS HYPER EXTREME (0.25x 94% AI)</option>
      </select>
    </label>
    <label>CDI-nDLSS GENERATION
      <select id="cfgCdiNdlssGen">
        <option value="3">3.0-SR (4-LAYER TRANSFORMER)</option>
        <option value="2">2.2 (FAST CNN)</option>
      </select>
    </label>
    <label>CDI-nDLSS STYLE
      <select id="cfgCdiNdlssStyle">
        <option value="generative">GENERATIVE (AI DETAIL &amp; MATERIAL)</option>
        <option value="faithful">FAITHFUL (EPIC 2.0x SSAA)</option>
      </select>
    </label>
    <label class="sandbox-toggle"><input id="cfgEpicCine" type="checkbox"> EPIC CINEMATOGRAPHY (1.0x SSGI/SSR · 32³ LUT · ANAMORPHIC)</label>
    <label class="sandbox-toggle"><input id="cfgCdiNdlssFg" type="checkbox"> CDI-nDLSS MFG (1/2-RES ANTI-GHOSTING FLOW)</label>
    <label>MFG MULTIPLIER
      <select id="cfgCdiNdlssFgMode">
        <option value="off">OFF (REAL FRAMES ONLY)</option>
        <option value="2x">2× (1 INTERPOLATED)</option>
        <option value="3x">3× (2 INTERPOLATED)</option>
        <option value="4x">4× (3 INTERPOLATED)</option>
      </select>
    </label>
    <label class="sandbox-toggle"><input id="cfgSsgi" type="checkbox"> ULTRA SSGI (RECURRENT)</label>
    <label class="sandbox-toggle"><input id="cfgTileShadow" type="checkbox"> TILE SHADOW (4K 2x2)</label>
    <label class="sandbox-toggle"><input id="cfgAurora" type="checkbox"> ${t("settings.aurora")}</label>
    <label class="sandbox-toggle"><input id="cfgTacview" type="checkbox"> ${t("settings.tacview")}</label>
    <label>${t("settings.masterVol")} <span id="cfgMasterVal">80%</span><input id="cfgMasterVol" type="range" min="0" max="100" value="80"></label>
    <label>${t("settings.musicVol")} <span id="cfgMusicVal">72%</span><input id="cfgMusicVol" type="range" min="0" max="100" value="72"></label>
    <label>${t("settings.sfxVol")} <span id="cfgSfxVal">75%</span><input id="cfgSfxVol" type="range" min="0" max="100" value="75"></label>
    <label class="sandbox-toggle"><input id="cfgMute" type="checkbox"> ${t("settings.mute")}</label>
    <label>${t("settings.language")}
      <select id="cfgLanguage">
        <option value="en">English (EN)</option>
        <option value="zh-CN">简体中文 (zh-CN)</option>
      </select>
    </label>
    <label>FAILURE RATE
      <select id="cfgFailurePreset">
        <option value="off">OFF (0%)</option>
        <option value="low">LOW (1%)</option>
        <option value="realistic">REALISTIC (3%)</option>
        <option value="high">HIGH (8%)</option>
        <option value="custom">CUSTOM %</option>
      </select>
    </label>
    <label>CUSTOM FAILURE % <input id="cfgFailureCustom" type="number" min="0" max="100" step="0.5" value="0"></label>
    <label>ACOMMANDER (OPFOR AI)
      <select id="cfgAcommanderMode">
        <option value="off">OFF (Classic Soviet C2)</option>
        <option value="tactical">TACTICAL (Balanced Joint-TOT)</option>
        <option value="ruthless">RUTHLESS (Aggressive Saturation)</option>
      </select>
    </label>
  </div>
  <div class="restart-confirm-actions">
    <button type="button" class="hud-btn" id="cfgResetBtn">${t("settings.reset")}</button>
    <button type="button" class="hud-btn primary" id="cfgCloseBtn">${t("settings.close")}</button>
  </div>
</div>`;
document.body.appendChild(settingsModal);

const helpModal = document.createElement("div");
helpModal.className = "restart-confirm-modal";
helpModal.id = "helpModal";
helpModal.setAttribute("role", "dialog");
helpModal.setAttribute("aria-modal", "true");
helpModal.setAttribute("aria-labelledby", "helpModalTitle");
helpModal.hidden = true;
helpModal.innerHTML = `<div class="restart-confirm-card help-card">
  <h2 id="helpModalTitle">${t("help.title")}</h2>
  <div class="help-columns">
    <div>
      <h3>CONTROLS</h3>
      <ul class="help-list">
        <li><b>LMB Drag / Wheel</b> — Orbit &amp; zoom camera</li>
        <li><b>RMB Drag / MMB (Shift+RMB)</b> — Free-look &amp; pan</li>
        <li><b>V (WASD / Q/E / Shift)</b> — Free-Cam scenic flight</li>
        <li><b>H / P</b> — Hide UI scenic mode / Photo Studio</li>
        <li><b>1–3</b> — Ship, Tracking, Missile-Follow views</li>
        <li><b>4–9</b> — Threat, OPFOR, All/Blue/Red Air, Air Overview</li>
        <li><b>F / 0</b> — Focus selected target / Reset overview</li>
        <li><b>Space / C</b> — Pause / Auto-orbit camera</li>
        <li><b>N / Shift+N</b> — Toggle Tactical Network &amp; cycle filter</li>
        <li><b>Shift+R</b> — Restart simulation (with confirmation)</li>
      </ul>
    </div>
    <div>
      <h3>TACTICAL GLOSSARY</h3>
      <ul class="help-list">
        <li><b>○ ORGANIC</b> — Own-ship radar track</li>
        <li><b>◇ DATALINK</b> — Link 11 / Link 16 cue (no weapon authority)</li>
        <li><b>◆ FIRE CONTROL</b> — Illumination-grade track ready for SAM</li>
        <li><b>EMCON / CEC</b> — Emission Control &amp; Cooperative Engagement</li>
        <li><b>AEW</b> — Airborne Early Warning (E-2C Hawkeye)</li>
        <li><b>CIWS / SRBOC</b> — Close-In Weapon System / Chaff Decoy</li>
        <li><b>RCS / FLASHVEIL</b> — P-105 / RIM-165 divert &amp; P-98 precursor</li>
      </ul>
    </div>
  </div>
  <div class="help-gallery-links">
    <a class="hud-btn" href="./scenario-editor.html">SCENARIO EDITOR</a>
    <a class="hud-btn" href="./aircraft-gallery.html">AIRCRAFT GALLERY</a>
    <a class="hud-btn" href="./surface-gallery.html">SURFACE FLEET GALLERY</a>
    <a class="hud-btn" href="./webgpu-lab.html">WEBGPU LAB</a>
  </div>
  <div class="restart-confirm-actions">
    <button type="button" class="hud-btn primary" id="helpCloseBtn">${t("help.close")}</button>
  </div>
</div>`;
document.body.appendChild(helpModal);

const closeSettingsModal = () => {
  modalManager.close("settings");
  settingsModal.hidden = true;
};
const closeHelpModal = () => {
  modalManager.close("help");
  helpModal.hidden = true;
};
(settingsModal.querySelector("#cfgCloseBtn") as HTMLButtonElement).addEventListener("click", closeSettingsModal);
(helpModal.querySelector("#helpCloseBtn") as HTMLButtonElement).addEventListener("click", closeHelpModal);

const cfgGraphicsTier = settingsModal.querySelector("#cfgGraphicsTier") as HTMLSelectElement;
cfgEpicRiskBox = settingsModal.querySelector("#cfgEpicRiskBox") as HTMLDivElement;
cfgEpicRiskText = settingsModal.querySelector("#cfgEpicRiskText") as HTMLDivElement;
cfgEpicAcceptRiskInput = settingsModal.querySelector("#cfgEpicAcceptRisk") as HTMLInputElement;
cfgEpicAcceptLabel = settingsModal.querySelector("#cfgEpicAcceptLabel") as HTMLSpanElement;
refreshEpicRiskCopy();
const cfgUpscaler = settingsModal.querySelector("#cfgUpscaler") as HTMLSelectElement;
const cfgCdiNdlssGen = settingsModal.querySelector("#cfgCdiNdlssGen") as HTMLSelectElement;
const cfgCdiNdlssStyle = settingsModal.querySelector("#cfgCdiNdlssStyle") as HTMLSelectElement;
const cfgEpicCine = settingsModal.querySelector("#cfgEpicCine") as HTMLInputElement;
const cfgCdiNdlssFg = settingsModal.querySelector("#cfgCdiNdlssFg") as HTMLInputElement;
const cfgCdiNdlssFgMode = settingsModal.querySelector("#cfgCdiNdlssFgMode") as HTMLSelectElement;
const cfgSsgi = settingsModal.querySelector("#cfgSsgi") as HTMLInputElement;
const cfgTileShadow = settingsModal.querySelector("#cfgTileShadow") as HTMLInputElement;
const cfgAurora = settingsModal.querySelector("#cfgAurora") as HTMLInputElement;
const cfgTacview = settingsModal.querySelector("#cfgTacview") as HTMLInputElement;
const cfgMasterVol = settingsModal.querySelector("#cfgMasterVol") as HTMLInputElement;
const cfgMusicVol = settingsModal.querySelector("#cfgMusicVol") as HTMLInputElement;
const cfgSfxVol = settingsModal.querySelector("#cfgSfxVol") as HTMLInputElement;
const cfgMute = settingsModal.querySelector("#cfgMute") as HTMLInputElement;
const cfgLanguage = settingsModal.querySelector("#cfgLanguage") as HTMLSelectElement;
const cfgFailurePreset = settingsModal.querySelector("#cfgFailurePreset") as HTMLSelectElement;
const cfgFailureCustom = settingsModal.querySelector("#cfgFailureCustom") as HTMLInputElement;
const cfgAcommanderMode = settingsModal.querySelector("#cfgAcommanderMode") as HTMLSelectElement;

function syncSettingsUiFromState() {
  cfgGraphicsTier.value = userSettings.graphicsTier;
  if (cfgEpicAcceptRiskInput) cfgEpicAcceptRiskInput.checked = userSettings.epicRiskAccepted || bootedRenderer.epicRiskAccepted;
  if (cfgEpicRiskBox) cfgEpicRiskBox.hidden = cfgGraphicsTier.value !== "webgpu-epic";
  refreshEpicRiskCopy();
  for (const opt of Array.from(cfgUpscaler.options)) {
    const isEpicOnly = opt.value === "taau-2.0" || opt.value === "taau-1.5" || opt.value === "taau-1.25" || opt.value === "taau-0.85";
    const isNaval = opt.value.startsWith("cdi-ndlss-");
    if (isEpicOnly) opt.disabled = !isEpicObservatory;
    if (isNaval) opt.disabled = !isNativeWebGpu;
  }
  cfgEpicCine.checked = activeEpicCineEnabled;
  cfgEpicCine.disabled = !isEpicObservatory;
  cfgCdiNdlssGen.value = activeCdiNdlssGen;
  cfgCdiNdlssGen.disabled = !isNativeWebGpu;
  cfgCdiNdlssStyle.value = activeCdiNdlssStyle;
  cfgCdiNdlssStyle.disabled = !isNativeWebGpu;
  cfgCdiNdlssFg.checked = activeCdiNdlssFgEnabled;
  cfgCdiNdlssFg.disabled = !isFgSupportedTier;
  cfgCdiNdlssFgMode.value = activeCdiNdlssFgMode;
  cfgCdiNdlssFgMode.disabled = !isFgSupportedTier;
  syncUpscalerControls();
  cfgSsgi.checked = activeSsgiEnabled;
  cfgSsgi.disabled = !isNativeWebGpu || !(webGpuUltraResult?.features.ssgiSupported ?? false);
  cfgTileShadow.checked = activeTileShadowEnabled;
  cfgTileShadow.disabled = !isNativeWebGpu;
  cfgAurora.checked = userSettings.auroraEnabled;
  cfgTacview.checked = userSettings.tacviewAutoExport;
  cfgMasterVol.value = String(Math.round(userSettings.masterVolume * 100));
  cfgMusicVol.value = String(Math.round(userSettings.musicVolume * 100));
  cfgSfxVol.value = String(Math.round(userSettings.sfxVolume * 100));
  (settingsModal.querySelector("#cfgMasterVal") as HTMLElement).textContent = `${cfgMasterVol.value}%`;
  (settingsModal.querySelector("#cfgMusicVal") as HTMLElement).textContent = `${cfgMusicVol.value}%`;
  (settingsModal.querySelector("#cfgSfxVal") as HTMLElement).textContent = `${cfgSfxVol.value}%`;
  cfgMute.checked = userSettings.muted;
  cfgLanguage.value = userSettings.language;
  cfgFailurePreset.value = userSettings.failureRatePreset;
  cfgFailureCustom.value = String(userSettings.failureRateCustomPercent);
  cfgFailureCustom.disabled = userSettings.failureRatePreset !== "custom";
  cfgAcommanderMode.value = activeAcommanderMode;
  acommanderModeInput.value = activeAcommanderMode;
  tacviewAutoExportInput.checked = userSettings.tacviewAutoExport;
}
syncSettingsUiFromState();

cfgFailurePreset.addEventListener("change", () => {
  userSettings.failureRatePreset = cfgFailurePreset.value as UserSettings["failureRatePreset"];
  cfgFailureCustom.disabled = userSettings.failureRatePreset !== "custom";
  saveUserSettings(userSettings);
  failureRuntime.configure(
    resolveFailureRate(userSettings.failureRatePreset, userSettings.failureRateCustomPercent),
    activeScenarioDocument?.simulation.seed ?? 198601,
  );
  log(`FAILURE RATE / ${userSettings.failureRatePreset.toUpperCase()} (${(failureRuntime.getRate() * 100).toFixed(1)}%)`);
});
cfgFailureCustom.addEventListener("change", () => {
  userSettings.failureRateCustomPercent = Math.max(0, Math.min(100, Number(cfgFailureCustom.value) || 0));
  saveUserSettings(userSettings);
  failureRuntime.configure(
    resolveFailureRate(userSettings.failureRatePreset, userSettings.failureRateCustomPercent),
    activeScenarioDocument?.simulation.seed ?? 198601,
  );
});
cfgAcommanderMode.addEventListener("change", () => {
  activeAcommanderMode = cfgAcommanderMode.value as AcommanderSettingMode;
  userSettings.acommanderMode = activeAcommanderMode;
  saveUserSettings(userSettings);
  acommanderModeInput.value = activeAcommanderMode;
  airCombat.setAcommanderMode(activeAcommanderMode);
  log(`ACOMMANDER / MODE ${activeAcommanderMode.toUpperCase()}`);
});

cfgGraphicsTier.addEventListener("change", () => {
  const nextTier = cfgGraphicsTier.value as GraphicsTier;
  if (nextTier === "webgpu-epic") {
    if (cfgEpicRiskBox) cfgEpicRiskBox.hidden = false;
    sbEpicRiskBox.hidden = false;
    refreshEpicRiskCopy();
    if (!userSettings.epicRiskAccepted) {
      webGpuUltraInput.checked = true;
      webGpuEpicInput.checked = true;
      updateWebGpuUltraStatus();
      cfgEpicAcceptRiskInput?.focus();
      return;
    }
  } else if (cfgEpicRiskBox) {
    cfgEpicRiskBox.hidden = true;
    sbEpicRiskBox.hidden = true;
    sbEpicSuperResBox.hidden = true;
  }
  userSettings.graphicsTier = nextTier;
  saveUserSettings(userSettings);
  highQualityEnvironmentInput.checked = nextTier !== "standard";
  webGpuUltraInput.checked = nextTier === "webgpu-ultra" || nextTier === "webgpu-epic";
  webGpuEpicInput.checked = nextTier === "webgpu-epic";
  updateWebGpuUltraStatus();
  const wantsWebGpu = nextTier === "webgpu-ultra" || nextTier === "webgpu-epic";
  if (wantsWebGpu !== isNativeWebGpu || (wantsWebGpu && nextTier !== bootedRenderer.activeTier)) {
    showRendererReloadPrompt(nextTier, userSettings.language === "zh-CN");
  }
});
cfgEpicAcceptRiskInput?.addEventListener("change", () => {
  const accepted = Boolean(cfgEpicAcceptRiskInput?.checked);
  userSettings.epicRiskAccepted = accepted;
  sbEpicAcceptRiskInput.checked = accepted;
  saveUserSettings(userSettings);
  if (accepted) {
    if (cfgGraphicsTier.value === "webgpu-epic") {
      userSettings.graphicsTier = "webgpu-epic";
      saveUserSettings(userSettings);
      highQualityEnvironmentInput.checked = true;
      webGpuUltraInput.checked = true;
      webGpuEpicInput.checked = true;
      updateWebGpuUltraStatus();
      if (!isNativeWebGpu || bootedRenderer.activeTier !== "webgpu-epic") {
        showRendererReloadPrompt("webgpu-epic", userSettings.language === "zh-CN");
      }
    } else {
      updateWebGpuUltraStatus();
    }
  } else if (cfgGraphicsTier.value === "webgpu-epic") {
    const safeTier: GraphicsTier = bootedRenderer.activeTier === "webgpu-epic" ? "webgpu-ultra" : bootedRenderer.activeTier;
    cfgGraphicsTier.value = safeTier;
    userSettings.graphicsTier = safeTier;
    saveUserSettings(userSettings);
    if (cfgEpicRiskBox) cfgEpicRiskBox.hidden = true;
    sbEpicRiskBox.hidden = true;
    sbEpicSuperResBox.hidden = true;
    webGpuEpicInput.checked = false;
    webGpuUltraInput.checked = safeTier === "webgpu-ultra";
    updateWebGpuUltraStatus();
  } else {
    updateWebGpuUltraStatus();
  }
});
cfgUpscaler.addEventListener("change", () => {
  applyUpscalerPreset(cfgUpscaler.value as UpscalerPresetId);
});
cfgCdiNdlssGen.addEventListener("change", () => {
  applyCdiNdlssGen(cfgCdiNdlssGen.value as CdiNdlssGen);
});
cfgCdiNdlssStyle.addEventListener("change", () => {
  applyCdiNdlssStyle(cfgCdiNdlssStyle.value as CdiNdlssStyle);
});
cfgEpicCine.addEventListener("change", () => {
  applyEpicCinematography(cfgEpicCine.checked);
});
cfgCdiNdlssFg.addEventListener("change", () => {
  applyCdiNdlssFgEnabled(cfgCdiNdlssFg.checked);
});
cfgCdiNdlssFgMode.addEventListener("change", () => {
  applyCdiNdlssFgMode(cfgCdiNdlssFgMode.value as CdiNdlssFgMode);
});
cfgSsgi.addEventListener("change", () => {
  applySsgiEnabled(cfgSsgi.checked);
});
cfgTileShadow.addEventListener("change", () => {
  applyTileShadowEnabled(cfgTileShadow.checked);
});
cfgAurora.addEventListener("change", () => {
  userSettings.auroraEnabled = cfgAurora.checked;
  saveUserSettings(userSettings);
});
cfgTacview.addEventListener("change", () => {
  userSettings.tacviewAutoExport = cfgTacview.checked;
  tacviewAutoExportInput.checked = cfgTacview.checked;
  saveUserSettings(userSettings);
});
cfgMasterVol.addEventListener("input", () => {
  userSettings.masterVolume = Number(cfgMasterVol.value) / 100;
  (settingsModal.querySelector("#cfgMasterVal") as HTMLElement).textContent = `${cfgMasterVol.value}%`;
  tacticalAudioBus.setMasterVolume(userSettings.masterVolume);
  saveUserSettings(userSettings);
});
cfgMusicVol.addEventListener("input", () => {
  userSettings.musicVolume = Number(cfgMusicVol.value) / 100;
  (settingsModal.querySelector("#cfgMusicVal") as HTMLElement).textContent = `${cfgMusicVol.value}%`;
  tacticalAudioBus.setMusicVolume(userSettings.musicVolume);
  saveUserSettings(userSettings);
});
cfgSfxVol.addEventListener("input", () => {
  userSettings.sfxVolume = Number(cfgSfxVol.value) / 100;
  (settingsModal.querySelector("#cfgSfxVal") as HTMLElement).textContent = `${cfgSfxVol.value}%`;
  tacticalAudioBus.setSfxVolume(userSettings.sfxVolume);
  saveUserSettings(userSettings);
});
cfgMute.addEventListener("change", () => {
  userSettings.muted = cfgMute.checked;
  void tacticalAudioBus.setMuted(userSettings.muted);
  saveUserSettings(userSettings);
});
cfgLanguage.addEventListener("change", () => {
  userSettings.language = cfgLanguage.value === "zh-CN" ? "zh-CN" : "en";
  setLanguage(userSettings.language);
  saveUserSettings(userSettings);
  langToggleBtn.textContent = userSettings.language === "zh-CN" ? "中文" : "EN";
  refreshEpicRiskCopy();
  updateWebGpuUltraStatus();
  refreshLobbyLanguage?.();
});
(settingsModal.querySelector("#cfgResetBtn") as HTMLButtonElement).addEventListener("click", () => {
  Object.assign(userSettings, DEFAULT_USER_SETTINGS);
  saveUserSettings(userSettings);
  setLanguage(userSettings.language);
  tacticalAudioBus.setMasterVolume(userSettings.masterVolume);
  tacticalAudioBus.setMusicVolume(userSettings.musicVolume);
  tacticalAudioBus.setSfxVolume(userSettings.sfxVolume);
  void tacticalAudioBus.setMuted(userSettings.muted);
  sbEpicAcceptRiskInput.checked = false;
  sbEpicRiskBox.hidden = true;
  webGpuEpicInput.checked = false;
  syncSettingsUiFromState();
  updateWebGpuUltraStatus();
  langToggleBtn.textContent = "EN";
  refreshLobbyLanguage?.();
});

const mastheadUtilsHost = (document.querySelector(".masthead-utils") as HTMLElement | null) ?? mastheadFlow;
const projectInfoAnchor = mastheadUtilsHost.querySelector(".project-info");

const langToggleBtn = controlButton(
  userSettings.language === "zh-CN" ? "中文" : "EN",
  () => {
    userSettings.language = userSettings.language === "en" ? "zh-CN" : "en";
    setLanguage(userSettings.language);
    saveUserSettings(userSettings);
    langToggleBtn.textContent = userSettings.language === "zh-CN" ? "中文" : "EN";
    cfgLanguage.value = userSettings.language;
    refreshEpicRiskCopy();
    updateWebGpuUltraStatus();
    refreshLobbyLanguage?.();
  },
  mastheadUtilsHost,
);
langToggleBtn.id = "langToggleBtn";
langToggleBtn.setAttribute("aria-label", "Toggle interface language");

const openSettingsBtn = controlButton(
  "⚙",
  () => {
    syncSettingsUiFromState();
    settingsModal.hidden = false;
    modalManager.open({
      id: "settings",
      element: settingsModal,
      ariaLabel: "Simulation and Audio Settings",
      initialFocus: () => settingsModal.querySelector<HTMLElement>("#cfgGraphicsTier"),
      onClose: closeSettingsModal,
    });
  },
  mastheadUtilsHost,
);
openSettingsBtn.id = "openSettingsBtn";
openSettingsBtn.setAttribute("aria-label", "Settings");

const openHelpBtn = controlButton(
  "?",
  () => {
    helpModal.hidden = false;
    modalManager.open({
      id: "help",
      element: helpModal,
      ariaLabel: "Controls and Tactical Glossary",
      initialFocus: () => helpModal.querySelector<HTMLElement>("#helpCloseBtn"),
      onClose: closeHelpModal,
    });
  },
  mastheadUtilsHost,
);
openHelpBtn.id = "openHelpBtn";
openHelpBtn.setAttribute("aria-label", "Controls and tactical glossary");

if (projectInfoAnchor) {
  mastheadUtilsHost.insertBefore(langToggleBtn, projectInfoAnchor);
  mastheadUtilsHost.insertBefore(openSettingsBtn, projectInfoAnchor);
  mastheadUtilsHost.insertBefore(openHelpBtn, projectInfoAnchor);
}

// Primary Combat Group
const targetButton = controlButton(
  "TARGET: 1",
  () => commandBus.dispatch({ type: "combat/cycle-target" }),
  primaryCombatGroup,
);
const weaponButton = controlButton(
  `WEAPON: ${selectedWeapon}`,
  () => commandBus.dispatch({ type: "combat/cycle-weapon" }),
  primaryCombatGroup,
);
const fireButton = controlButton(
  "LAUNCH SAM",
  () => commandBus.dispatch({ type: "combat/launch-sam" }),
  primaryCombatGroup,
  "primary",
);
const doctrineButton = controlButton(
  "DOCTRINE: SS-L-S",
  () => commandBus.dispatch({ type: "combat/cycle-doctrine" }),
  primaryCombatGroup,
);
const autoButton = controlButton(
  "AUTO FIRE: ON",
  () => commandBus.dispatch({ type: "combat/toggle-auto-fire" }),
  primaryCombatGroup,
);
controlButton(
  "LAUNCH HARPOON",
  () => commandBus.dispatch({ type: "combat/launch-harpoon" }),
  primaryCombatGroup,
);
const surfaceAutoButton = controlButton(
  "SURFACE STRIKE: AUTO",
  () => commandBus.dispatch({ type: "combat/toggle-surface-auto" }),
  primaryCombatGroup,
);

// Sensors & Defense Popover
const radarButton = controlButton(
  "RADAR: ACTIVE",
  () => commandBus.dispatch({ type: "defense/toggle-radar" }),
  sensorsPopover,
);
const searchButton = controlButton(
  "SEARCH: 360 DEG",
  () => commandBus.dispatch({ type: "defense/cycle-search" }),
  sensorsPopover,
);
const slewButton = controlButton(
  "SLEW: SELECTED",
  () => commandBus.dispatch({ type: "defense/slew-selected" }),
  sensorsPopover,
);
const ciwsButton = controlButton(
  "CIWS: AUTO",
  () => commandBus.dispatch({ type: "defense/toggle-ciws" }),
  sensorsPopover,
);
const shipEcmButton = controlButton(
  "SHIP ECM: AUTO",
  () => commandBus.dispatch({ type: "defense/toggle-ship-ecm" }),
  sensorsPopover,
);
const srbocButton = controlButton(
  "SRBOC: AUTO",
  () => commandBus.dispatch({ type: "defense/toggle-srboc" }),
  sensorsPopover,
);

// OPFOR / Sandbox Overrides Popover
const opforRadarButton = controlButton(
  "OPFOR RADAR: ACTIVE",
  () => commandBus.dispatch({ type: "opfor/toggle-radar" }),
  opforPopover,
);
const chaffButton = controlButton(
  "THREAT CHAFF: ON",
  () => commandBus.dispatch({ type: "opfor/toggle-chaff" }),
  opforPopover,
);
const ecmButton = controlButton(
  "OPFOR ECM: ON",
  () => commandBus.dispatch({ type: "opfor/toggle-ecm" }),
  opforPopover,
);
const platformDecoyButton = controlButton(
  "OPFOR DECOYS: AUTO",
  () => commandBus.dispatch({ type: "opfor/toggle-decoys" }),
  opforPopover,
);

function slewSearchToSelected() {
  const track = combatPicture.trackForTarget(selectedTargetId);
  if (!track) {
    log(`SENSOR SLEW INHIBIT / TARGET ${selectedTargetId} UNAVAILABLE`);
    return false;
  }
  const bearing = Math.atan2(
    track.position.x - defender.position.x,
    track.position.z - defender.position.z,
  );
  combatPicture.setSearch(searchWidth, bearing);
  log(
    `SENSOR AXIS / TRACK ${track.id} / ${Math.round(THREE.MathUtils.radToDeg(bearing))} DEG`,
  );
  return true;
}

commandBus.on("sim/toggle-pause", () => {
  if (scenarioBriefingLocked) return;
  running = !running;
  activeGuidanceRuntime?.setPaused(!running);
  refreshScenarioGuidanceUi();
  syncPauseBadge();
});
commandBus.on("sim/set-paused", ({ paused }) => {
  if (scenarioBriefingLocked) return;
  running = !paused;
  activeGuidanceRuntime?.setPaused(!running);
  refreshScenarioGuidanceUi();
  syncPauseBadge();
});
commandBus.on("sim/cycle-speed", () => {
  timeScale = timeScale === 1 ? 2 : timeScale === 2 ? 4 : 1;
  speedButton.textContent = `TIME: ${timeScale}X`;
});
commandBus.on("sim/set-speed", ({ speed }) => {
  timeScale = speed;
  speedButton.textContent = `TIME: ${timeScale}X`;
});
commandBus.on("sim/request-restart", () => {
  restartConfirmModal.hidden = false;
  modalManager.open({
    id: "restart-confirm",
    element: restartConfirmModal,
    ariaLabelledBy: "restartConfirmTitle",
    initialFocus: restartCancelBtn,
    onClose: closeRestartConfirmModal,
  });
});
commandBus.on("sim/confirm-restart", () => {
  location.reload();
});
commandBus.on("sim/open-setup", () => {
  running = false;
  setLobbyActive(true);
  modalManager.open({
    id: "sandbox",
    element: sandbox,
    ariaLabel: "Sandbox Scenario Setup",
    initialFocus: () => sandbox.querySelector<HTMLElement>("#sbScenario") ?? sandbox.querySelector<HTMLElement>("#sbStart"),
    onClose: () => {
      modalManager.close("sandbox");
      setLobbyActive(false);
    },
    closeOnEscape: () => elapsed > 0,
  });
  syncPauseBadge();
});
commandBus.on("sim/end-exercise", () => {
  if (!running || missionEnded) return;
  log("EXERCISE TERMINATED / AAR REQUESTED");
  finishMission(hullIntegrity > 0, "EXERCISE TERMINATED / PARTIAL AAR");
});

commandBus.on("combat/toggle-auto-fire", () => {
  autoFire = !autoFire;
  autoButton.textContent = `AUTO FIRE: ${autoFire ? "ON" : "OFF"}`;
});
commandBus.on("combat/cycle-doctrine", () => {
  doctrine =
    doctrine === "SSLS" ? "SINGLE" : doctrine === "SINGLE" ? "DOUBLE" : "SSLS";
  doctrineButton.textContent = `DOCTRINE: ${doctrine === "SSLS" ? "SS-L-S" : doctrine}`;
  log(
    `ENGAGEMENT DOCTRINE / ${doctrine === "SSLS" ? "SHOOT-SHOOT-LOOK-SHOOT" : doctrine}`,
  );
});
commandBus.on("combat/launch-harpoon", () => planSurfaceStrike(true));
commandBus.on("combat/toggle-surface-auto", () => {
  autoSurfaceStrike = !autoSurfaceStrike;
  surfaceAutoButton.textContent = `SURFACE STRIKE: ${autoSurfaceStrike ? "AUTO" : "HOLD"}`;
  log(
    `SURFACE STRIKE DOCTRINE / ${autoSurfaceStrike ? "AUTO" : "WEAPONS HOLD"}`,
  );
});
commandBus.on("combat/cycle-weapon", () => {
  const weapons = activeShip.launcher.compatibleWeapons;
  selectedWeapon =
    weapons[(weapons.indexOf(selectedWeapon) + 1) % weapons.length];
  weaponButton.textContent = `WEAPON: ${selectedWeapon}`;
  ammoEl.textContent = `RIM ${ammo} / MR ${sm2Ammo} / ER ${sm2erAmmo} / RCS ${rim165Ammo}`;
});
function getActiveFleetRadarOwner() {
  if (!fleetModeEnabled || !fleetIntegration) return undefined;
  const ownerId = cameraController.activeFleetShipId() ?? fleetIntegration.flagshipId;
  return fleetIntegration.force.ships.get(ownerId);
}

function selectRadarTrackById(trackId: string) {
  if (placementMode) return;
  const fleetOwner = getActiveFleetRadarOwner();
  if (fleetOwner) {
    selectedFleetTrackId = trackId;
    targetButton.textContent = `TARGET: ${trackId.slice(-6).toUpperCase()}`;
    const airMatch = airCombat.aircraft.find((a) => a.id === trackId && a.alive);
    if (airMatch) {
      selectedAircraftId = airMatch.id;
    }
    const target = defenseTargetForSource(trackId);
    if (target) {
      const idx = missiles.findIndex((m) => m === target);
      if (idx >= 0) {
        selectedTargetId = idx + 1;
        slewButton.textContent = `SLEW: TRACK ${selectedTargetId}`;
        missiles.forEach(
          (m, i) =>
            (m.mesh.userData.selection.visible =
              i + 1 === selectedTargetId && m.phase !== "destroyed"),
        );
      }
    }
    return;
  }

  if (trackId === "surface-1" || trackId.startsWith("esm-")) {
    log("SURFACE CONTACT SELECTED");
    return;
  }
  const numericId = Number(trackId);
  if (!Number.isFinite(numericId) || numericId <= 0) return;
  const target = missiles[numericId - 1];
  if (!target || target.phase === "destroyed") return;
  selectedTargetId = numericId;
  targetButton.textContent = `TARGET: ${selectedTargetId}`;
  slewButton.textContent = `SLEW: TRACK ${selectedTargetId}`;
  if (target.entity?.kind === "aircraft") {
    selectedAircraftId = target.entity.id;
  }
  missiles.forEach(
    (m, i) =>
      (m.mesh.userData.selection.visible =
        i + 1 === selectedTargetId && m.phase !== "destroyed"),
  );
}

function weaponBasePk(weapon: WeaponType): number {
  return weapon === "RIM-165" ? 0.92 : weapon === "SM-2ER" ? 0.86 : weapon === "SM-2MR" ? 0.82 : 0.76;
}

function estimateSingleShipSamPk(
  weapon: WeaponType,
  range: number,
  target: DefenseTarget,
  track: Track,
): number {
  const profile = weaponProfiles[weapon];
  const center = (profile.minRange + profile.maxRange) * 0.5;
  const halfSpan = Math.max(1, (profile.maxRange - profile.minRange) * 0.5);
  const rangeFactor = 1 - Math.min(0.45, (Math.abs(range - center) / halfSpan) * 0.35);
  const fcFactor = 0.68 + track.solutionQuality * 0.32;
  const speedPenalty = target.velocity.length() > 80 ? 0.88 : 1;
  const raw = weaponBasePk(weapon) * rangeFactor * fcFactor * speedPenalty;
  return Math.round(THREE.MathUtils.clamp(raw, 0.08, 0.96) * 100);
}

interface SamFireControlEvaluation {
  ready: boolean;
  inhibitReason: string | null;
  logMessage: string | null;
  pkPercent: number | null;
  ttiSeconds: number | null;
  inEnvelope: boolean;
  envelopeText: string;
  illuminatorPips: { active: number; effective: number; total: number };
  launcherKind: "mk10" | "vls";
  launcherStatusText: string;
  fleetTrackId?: string;
}

function evaluateSamFireControlReadiness(): SamFireControlEvaluation {
  const directorCount = (defender.userData.directors as THREE.Group[]).length;
  const effectiveIlluminators = effectiveIlluminatorCount(
    maxIlluminators,
    directorCount,
    subsystemHealth("fireControl"),
  );
  const activeIlluminators = illuminators
    .slice(0, effectiveIlluminators)
    .filter((state) => state.target?.illuminated).length;
  const illuminatorPips = {
    active: activeIlluminators,
    effective: effectiveIlluminators,
    total: maxIlluminators,
  };

  let launcherKind: "mk10" | "vls" = "vls";
  let launcherStatusText = "VLS STANDBY";
  const launcherConfig = activeShip.launcher;
  if (launcherConfig.kind === "mk10") {
    launcherKind = "mk10";
    const reloadSec = Math.max(0.1, launcherConfig.reloadSeconds);
    const railParts = mk10Launchers.map((rail) => {
      const label = rail.name === "FORWARD" ? "FWD" : "AFT";
      if (rail.phase === "ready") return `${label}: READY`;
      const phaseElapsed = Math.max(0, elapsed - rail.phaseSince);
      const remaining = Math.max(0, reloadSec - phaseElapsed);
      const pct = Math.round(THREE.MathUtils.clamp(phaseElapsed / reloadSec, 0, 1) * 100);
      return `${label}: ${rail.phase.toUpperCase()} ${pct}% (${remaining.toFixed(1)}s)`;
    });
    launcherStatusText = `MK10 ${railParts.join(" · ")}`;
  } else {
    launcherKind = "vls";
    const fwdCells = vlsCells.filter((c) => c.bank === "FWD");
    const aftCells = vlsCells.filter((c) => c.bank === "AFT");
    const fwdReady = fwdCells.filter((c) => c.phase === "ready").length;
    const aftReady = aftCells.filter((c) => c.phase === "ready").length;
    const fwdDisabled = fwdCells.filter((c) => c.phase === "disabled").length;
    const aftDisabled = aftCells.filter((c) => c.phase === "disabled").length;
    const dmgSuffix = fwdDisabled + aftDisabled > 0 ? ` · ${fwdDisabled + aftDisabled} DMG` : "";
    launcherStatusText = `VLS FWD ${fwdReady}/${fwdCells.length} · AFT ${aftReady}/${aftCells.length}${dmgSuffix}`;
  }

  const profile = weaponProfiles[selectedWeapon];
  const fleetOwner = getActiveFleetRadarOwner();
  if (fleetOwner && selectedFleetTrackId) {
    const track =
      fleetOwner.localTracks.get(selectedFleetTrackId) ??
      fleetOwner.networkTracks.get(selectedFleetTrackId);
    if (!track) {
      return {
        ready: false,
        inhibitReason: "WAIT: NO TRACK",
        logMessage: `LAUNCH INHIBIT / TRACK ${selectedFleetTrackId} LOST`,
        pkPercent: null,
        ttiSeconds: null,
        inEnvelope: false,
        envelopeText: `${selectedWeapon} / NO TRACK`,
        illuminatorPips,
        launcherKind,
        launcherStatusText,
      };
    }
    const range = fleetOwner.position.distanceTo(track.position);
    const inRange = range >= profile.minRange && range <= profile.maxRange;
    const available = fleetOwner.magazines.rounds.get(selectedWeapon) ?? 0;
    const pending = [...fleetOwner.engagements.values()].reduce((s, r) => s + r.pending, 0);
    const ttiSeconds = Math.max(1, Math.round(range / Math.max(1, profile.maxSpeed * 0.72 + track.velocity.length() * 0.5)));
    const pkPercent = Math.round(THREE.MathUtils.clamp(weaponBasePk(selectedWeapon) * (0.65 + track.quality * 0.35), 0.1, 0.95) * 100);
    let inhibitReason: string | null = null;
    let logMessage: string | null = null;
    if (!running) {
      inhibitReason = "WAIT: PAUSED";
      logMessage = "LAUNCH INHIBIT / SIMULATION PAUSED";
    } else if (track.source !== "local-radar" || !track.weaponQuality) {
      inhibitReason = "WAIT: NO FC";
      logMessage = `LAUNCH INHIBIT / ${fleetOwner.definition.name} NEEDS ORGANIC 3D FC`;
    } else if (elapsed - track.updatedAt > 2.2) {
      inhibitReason = "WAIT: STALE";
      logMessage = `LAUNCH INHIBIT / TRACK ${selectedFleetTrackId} STALE`;
    } else if (available <= 0) {
      inhibitReason = "WAIT: MAG EMPTY";
      logMessage = "LAUNCH INHIBIT / MAGAZINE EMPTY";
    } else if ((fleetOwner.subsystemHealth.get("fireControl") ?? 0) < 35) {
      inhibitReason = "WAIT: FC DMG";
      logMessage = "LAUNCH INHIBIT / FIRE CONTROL UNAVAILABLE";
    } else if (pending >= fleetOwner.launcherChannels || pending >= fleetOwner.illuminatorChannels) {
      inhibitReason = `WAIT: CH ${pending}/${fleetOwner.launcherChannels}`;
      logMessage = `LAUNCH INHIBIT / CHANNELS ${pending}/${fleetOwner.launcherChannels}`;
    } else if (range < profile.minRange) {
      inhibitReason = "WAIT: MIN RNG";
      logMessage = `LAUNCH INHIBIT / ${selectedWeapon} INSIDE MIN RANGE`;
    } else if (range > profile.maxRange) {
      inhibitReason = "WAIT: OUT OF RNG";
      logMessage = `LAUNCH INHIBIT / ${selectedWeapon} OUT OF ENVELOPE`;
    }
    const envelopeText = !track.weaponQuality
      ? `${selectedWeapon} / NO 3D SOLUTION`
      : range < profile.minRange
        ? `${selectedWeapon} / INSIDE MIN RANGE`
        : range > profile.maxRange
          ? `${selectedWeapon} / OUT OF ENVELOPE`
          : `${selectedWeapon} / IN RANGE`;
    return {
      ready: inhibitReason === null,
      inhibitReason,
      logMessage,
      pkPercent,
      ttiSeconds,
      inEnvelope: inRange && track.weaponQuality,
      envelopeText,
      illuminatorPips,
      launcherKind,
      launcherStatusText,
      fleetTrackId: selectedFleetTrackId,
    };
  }

  const pending = pendingLauncherRequests();
  const active = interceptors.filter((i) => i.mesh.visible).length + pending.length;
  const track = combatPicture.trackForTarget(selectedTargetId);
  const target = missiles[selectedTargetId - 1];
  const available =
    selectedWeapon === "RIM-67"
      ? ammo
      : selectedWeapon === "SM-2MR"
        ? sm2Ammo
        : selectedWeapon === "RIM-165"
          ? rim165Ammo
          : sm2erAmmo;

  if (!target || target.phase === "destroyed") {
    return {
      ready: false,
      inhibitReason: "WAIT: NO TARGET",
      logMessage: "LAUNCH INHIBIT / TARGET INVALID",
      pkPercent: null,
      ttiSeconds: null,
      inEnvelope: false,
      envelopeText: `${selectedWeapon} / NO TARGET`,
      illuminatorPips,
      launcherKind,
      launcherStatusText,
    };
  }

  const range = target.mesh.position.distanceTo(defender.position);
  const inRange = range >= profile.minRange && range <= profile.maxRange;
  const fireControl = !!track?.altitudeKnown;
  const solutionReady = (track?.solutionQuality ?? 0) >= 0.45;
  const envelopeState = !fireControl
    ? "NO 3D SOLUTION"
    : !solutionReady
      ? `FC BUILD ${Math.round((track?.solutionQuality ?? 0) * 100)}%`
      : range < profile.minRange
        ? "INSIDE MIN RANGE / CIWS"
        : range > profile.maxRange
          ? "OUT OF ENVELOPE"
          : "IN RANGE";
  const ttiSeconds = Math.max(
    1,
    Math.round(range / Math.max(1, profile.maxSpeed * 0.72 + target.velocity.length() * 0.5)),
  );
  const pkPercent = track ? estimateSingleShipSamPk(selectedWeapon, range, target, track) : null;

  let inhibitReason: string | null = null;
  let logMessage: string | null = null;
  if (!running) {
    inhibitReason = "WAIT: PAUSED";
    logMessage = "LAUNCH INHIBIT / SIMULATION PAUSED";
  } else if (elapsed < nextSamLaunch) {
    inhibitReason = "WAIT: CYCLING";
    logMessage = `LAUNCH INHIBIT / ${activeShip.launcher.displayName} LAUNCHER CYCLING`;
  } else if (active >= maxSamChannels) {
    inhibitReason = `WAIT: CH ${active}/${maxSamChannels}`;
    logMessage = `LAUNCH INHIBIT / CHANNELS ${active}/${maxSamChannels}`;
  } else if (available <= 0) {
    inhibitReason = "WAIT: MAG EMPTY";
    logMessage = "LAUNCH INHIBIT / MAGAZINE EMPTY";
  } else if (!track) {
    inhibitReason = "WAIT: NO TRACK";
    logMessage = `LAUNCH INHIBIT / TRACK ${selectedTargetId} LOST`;
  } else if (!track.altitudeKnown) {
    inhibitReason = "WAIT: 2D ONLY";
    logMessage = `LAUNCH INHIBIT / TRACK ${track.id} 2D WARNING ONLY`;
  } else if (track.solutionQuality < 0.45) {
    inhibitReason = `WAIT: FC ${Math.round(track.solutionQuality * 100)}%`;
    logMessage = `LAUNCH INHIBIT / FIRE CONTROL SOLUTION ${Math.round(track.solutionQuality * 100)}%`;
  } else if (track.age > 2.2) {
    inhibitReason = "WAIT: STALE";
    logMessage = `LAUNCH INHIBIT / TRACK ${track.id} STALE`;
  } else {
    const assigned =
      interceptors.filter((i) => i.mesh.visible && i.target === target).length +
      pending.filter((request) => request.target === target).length;
    const required = defensiveShotRequirement(target, track.quality);
    if (assigned >= required) {
      inhibitReason = required === 0 ? "WAIT: LOOK" : `WAIT: SALVO ${assigned}/${required}`;
      logMessage =
        required === 0
          ? "LAUNCH INHIBIT / DOCTRINE LOOK"
          : `LAUNCH INHIBIT / SALVO COMPLETE ${assigned}/${required}`;
    } else if (range < profile.minRange) {
      inhibitReason = "WAIT: MIN RNG";
      logMessage = `LAUNCH INHIBIT / ${selectedWeapon} ENVELOPE ${(profile.minRange / worldUnitsPerKm).toFixed(1)}-${(profile.maxRange / worldUnitsPerKm).toFixed(1)} km`;
    } else if (range > profile.maxRange) {
      inhibitReason = "WAIT: OUT OF RNG";
      logMessage = `LAUNCH INHIBIT / ${selectedWeapon} ENVELOPE ${(profile.minRange / worldUnitsPerKm).toFixed(1)}-${(profile.maxRange / worldUnitsPerKm).toFixed(1)} km`;
    }
  }

  return {
    ready: inhibitReason === null,
    inhibitReason,
    logMessage,
    pkPercent,
    ttiSeconds,
    inEnvelope: fireControl && solutionReady && inRange,
    envelopeText: `${selectedWeapon} / ${envelopeState}`,
    illuminatorPips,
    launcherKind,
    launcherStatusText,
  };
}

const fcShotBadgeEl = document.querySelector<HTMLElement>("#fcShotBadge");
const fcIllumPipsEl = document.querySelector<HTMLElement>("#fcIllumPips");
const fcLauncherStatusEl = document.querySelector<HTMLElement>("#fcLauncherStatus");
let lastFireButtonReady: string | null = null;
let lastFireButtonSubtext: string | null = null;

function renderFireControlUi(fc: SamFireControlEvaluation) {
  const readyAttr = String(fc.ready);
  const subtext = fc.ready
    ? `READY${fc.pkPercent !== null ? ` · PK ${fc.pkPercent}%` : ""}${fc.ttiSeconds !== null ? ` · TTI ${fc.ttiSeconds}s` : ""}`
    : (fc.inhibitReason ?? "WAIT");

  if (lastFireButtonReady !== readyAttr || lastFireButtonSubtext !== subtext) {
    lastFireButtonReady = readyAttr;
    lastFireButtonSubtext = subtext;
    fireButton.setAttribute("aria-label", "LAUNCH SAM");
    fireButton.dataset.fcReady = readyAttr;
    fireButton.innerHTML = `LAUNCH SAM<small class="fc-readiness">${subtext}</small>`;
  }

  if (fcShotBadgeEl) {
    fcShotBadgeEl.dataset.ready = readyAttr;
    fcShotBadgeEl.textContent = subtext;
  }
  if (fcIllumPipsEl) {
    const pips: string[] = [];
    for (let i = 0; i < fc.illuminatorPips.total; i++) {
      if (i >= fc.illuminatorPips.effective) pips.push("×");
      else if (i < fc.illuminatorPips.active) pips.push("●");
      else pips.push("○");
    }
    const nextPipsText = `ILL ${pips.join("")}`;
    if (fcIllumPipsEl.textContent !== nextPipsText) {
      fcIllumPipsEl.textContent = nextPipsText;
    }
  }
  if (fcLauncherStatusEl && fcLauncherStatusEl.textContent !== fc.launcherStatusText) {
    fcLauncherStatusEl.textContent = fc.launcherStatusText;
  }
}

commandBus.on("combat/cycle-target", () => {
  const fleetOwner = getActiveFleetRadarOwner();
  if (fleetOwner) {
    const seen = new Set<string>();
    const fleetTracks = [...fleetOwner.localTracks.values(), ...fleetOwner.networkTracks.values()]
      .filter((t) => {
        if (seen.has(t.targetId)) return false;
        seen.add(t.targetId);
        return true;
      })
      .sort(
        (a, b) =>
          fleetOwner.position.distanceTo(a.position) -
          fleetOwner.position.distanceTo(b.position),
      );
    if (fleetTracks.length > 0) {
      const idx = fleetTracks.findIndex((t) => t.targetId === selectedFleetTrackId);
      const nextTrack = fleetTracks[(idx + 1) % fleetTracks.length];
      selectRadarTrackById(nextTrack.targetId);
      return;
    }
  }

  const live = missiles
    .map((m, i) => ({ m, id: i + 1 }))
    .filter((x) => x.m.phase !== "destroyed");
  if (!live.length) return;
  const current = live.findIndex((x) => x.id === selectedTargetId);
  selectedTargetId = live[(current + 1) % live.length].id;
  targetButton.textContent = `TARGET: ${selectedTargetId}`;
  slewButton.textContent = `SLEW: TRACK ${selectedTargetId}`;
  missiles.forEach(
    (m, i) =>
      (m.mesh.userData.selection.visible =
        i + 1 === selectedTargetId && m.phase !== "destroyed"),
  );
});
commandBus.on("combat/launch-sam", () => {
  const evaluation = evaluateSamFireControlReadiness();
  if (!evaluation.ready) {
    if (evaluation.logMessage) log(evaluation.logMessage);
    return;
  }
  const fleetOwner = getActiveFleetRadarOwner();
  if (fleetOwner && evaluation.fleetTrackId && fleetIntegration) {
    const track = fleetOwner.localTracks.get(evaluation.fleetTrackId);
    if (!track) return;
    const range = fleetOwner.position.distanceTo(track.position);
    const assignment: ForceEngagementAssignment = {
      id: `manual:${fleetOwner.id}:${track.targetId}:${Math.round(elapsed * 100)}`,
      forceTrackId: track.targetId,
      shooterId: fleetOwner.id,
      localTrackId: track.targetId,
      weapon: selectedWeapon,
      requestedShots: 1,
      threatScore: 1,
      estimatedTimeToImpact: Math.max(1, range / Math.max(1, track.velocity.length())),
      assignedAt: elapsed,
      expiresAt: elapsed + 8,
      status: "assigned",
      updatedAt: elapsed,
    };
    registerForceAssignment(fleetIntegration.force, assignment);
    log(`MANUAL ENGAGEMENT / ${fleetOwner.definition.name} / ${selectedWeapon} -> ${track.targetId.toUpperCase()}`);
    return;
  }
  const target = missiles[selectedTargetId - 1];
  if (!target) return;
  if (queueInterceptorLaunch(target, selectedWeapon)) {
    nextSamLaunch = elapsed + 0.12;
    changeAmmo(selectedWeapon, -1);
  }
});

commandBus.on("defense/toggle-radar", () => {
  radarEnabled = !radarEnabled;
  radarButton.textContent = `RADAR: ${radarEnabled ? "ACTIVE" : "SILENT"}`;
  log(radarEnabled ? "RADAR EMISSION RESTORED" : "EMCON / RADAR SILENT");
});
commandBus.on("defense/cycle-search", () => {
  searchWidth = searchWidth === 360 ? 120 : searchWidth === 120 ? 60 : 360;
  const current = combatPicture.getSearchState();
  combatPicture.setSearch(searchWidth, current.bearing);
  if (searchWidth < 360) slewSearchToSelected();
  searchButton.textContent = `SEARCH: ${searchWidth} DEG`;
  const state = combatPicture.getSearchState(),
    primary =
      activeShip.sensors.find((sensor) => sensor.threeDimensional) ??
      activeShip.sensors[0],
    phased = primary.scanMode === "phased-array";
  log(
    phased && searchWidth < 360
      ? `RADAR RESOURCE / ${primary.name} ELECTRONIC SECTOR ${searchWidth} DEG / QUALITY x1.50 / 360 DEG BACKGROUND SEARCH`
      : `RADAR RESOURCE / ${searchWidth} DEG / REVISIT x${state.revisitMultiplier.toFixed(2)}${searchWidth < 360 ? " / QUALITY x1.50" : ""}`,
  );
});
commandBus.on("defense/slew-selected", () => {
  slewSearchToSelected();
  slewButton.textContent = `SLEW: TRACK ${selectedTargetId}`;
});
commandBus.on("defense/toggle-ciws", () => {
  ciwsEnabled = !ciwsEnabled;
  ciwsButton.textContent = `CIWS: ${ciwsEnabled ? "AUTO" : "HOLD"}`;
});
commandBus.on("defense/toggle-ship-ecm", () => {
  shipEcmEnabled = !shipEcmEnabled;
  shipEcmButton.textContent = `SHIP ECM: ${shipEcmEnabled ? "AUTO" : "HOLD"}`;
});
commandBus.on("defense/toggle-srboc", () => {
  srbocEnabled = !srbocEnabled;
  srbocButton.textContent = `SRBOC: ${srbocEnabled ? "AUTO" : "HOLD"}`;
});

commandBus.on("opfor/toggle-radar", () => {
  opforRadarEnabled = !opforRadarEnabled;
  opforRadarButton.textContent = `OPFOR RADAR: ${opforRadarEnabled ? "ACTIVE" : "SILENT"}`;
  log(`OPFOR EMCON / RADAR ${opforRadarEnabled ? "EMITTING" : "SILENT"}`);
});
commandBus.on("opfor/toggle-chaff", () => {
  chaffEnabled = !chaffEnabled;
  chaffButton.textContent = `THREAT CHAFF: ${chaffEnabled ? "ON" : "OFF"}`;
});
commandBus.on("opfor/toggle-ecm", () => {
  ecmEnabled = !ecmEnabled;
  ecmButton.textContent = `OPFOR ECM: ${ecmEnabled ? "ON" : "OFF"}`;
  log(`OPFOR ELECTRONIC WARFARE / ${ecmEnabled ? "ACTIVE" : "SILENT"}`);
});
commandBus.on("opfor/toggle-decoys", () => {
  platformDecoysEnabled = !platformDecoysEnabled;
  platformDecoyButton.textContent = `OPFOR DECOYS: ${platformDecoysEnabled ? "AUTO" : "HOLD"}`;
  log(`OPFOR COUNTERMEASURES / ${platformDecoysEnabled ? "AUTO" : "HOLD"}`);
});

commandBus.on("emcon/select-platform", () => {
  refreshEmconPanel();
});
commandBus.on("emcon/set-mode", ({ platformKey, mode }) => {
  const [kind, id] = platformKey.split(":");
  if (kind === "air" && id) airCombat.setEmconMode(id, mode);
  if (kind === "ship" && id) fleetIntegration?.setShipEmconMode(id, mode, elapsed);
  refreshEmconPanel();
});

commandBus.on("network/toggle", () => {
  tacticalNetworkRuntime.toggle();
});
commandBus.on("network/cycle-filter", () => {
  tacticalNetworkRuntime.cycleFilter();
});
commandBus.on("network/set-mode", ({ mode }) => {
  tacticalNetworkRuntime.setMode(mode);
});

commandBus.on("hud/toggle-left-rail", ({ collapsed }) => {
  leftRailCollapsed = collapsed ?? !leftRailCollapsed;
  syncHudLayoutState();
});
commandBus.on("hud/toggle-right-rail", ({ collapsed }) => {
  rightRailCollapsed = collapsed ?? !rightRailCollapsed;
  syncHudLayoutState();
});
commandBus.on("hud/set-left-tab", ({ tab }) => {
  activeLeftTab = tab;
  syncHudLayoutState();
});
commandBus.on("hud/toggle-popover", ({ popover }) => {
  activePopover = activePopover === popover ? "none" : popover;
  syncHudLayoutState();
});
commandBus.on("hud/set-mobile-drawer", ({ drawer }) => {
  activeMobileDrawer = activeMobileDrawer === drawer ? "none" : drawer;
  syncHudLayoutState();
});

leftRailExpandBtn.addEventListener("click", () =>
  commandBus.dispatch({ type: "hud/toggle-left-rail" }),
);
leftRailCollapseBtn.addEventListener("click", () =>
  commandBus.dispatch({ type: "hud/toggle-left-rail", collapsed: true }),
);
rightRailExpandBtn.addEventListener("click", () =>
  commandBus.dispatch({ type: "hud/toggle-right-rail" }),
);
rightRailCollapseBtn.addEventListener("click", () =>
  commandBus.dispatch({ type: "hud/toggle-right-rail", collapsed: true }),
);
leftDrawer.querySelectorAll<HTMLButtonElement>("[data-left-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.leftTab as LeftRailTab | undefined;
    if (tab) commandBus.dispatch({ type: "hud/set-left-tab", tab });
  });
});
mobileLeftToggle.addEventListener("click", () =>
  commandBus.dispatch({ type: "hud/set-mobile-drawer", drawer: "left" }),
);
mobileRadarToggle.addEventListener("click", () =>
  commandBus.dispatch({ type: "hud/set-mobile-drawer", drawer: "radar" }),
);
mobileFeedToggle.addEventListener("click", () =>
  commandBus.dispatch({ type: "hud/set-mobile-drawer", drawer: "feed" }),
);
mobileHelpToggle.addEventListener("click", () =>
  commandBus.dispatch({ type: "hud/set-mobile-drawer", drawer: "help" }),
);

syncHudLayoutState();
syncPauseBadge();
missiles[0].mesh.userData.selection.visible = true;
function log(s: string) {
  aarEvents.push({ time: elapsed, text: s, category: classifyAarEvent(s) });
  if (/IMPACT|TOTAL BLACKOUT|CRITICAL|HULL BREACH|DISABLED/.test(s)) {
    alertManager.pushCritical(s, s.slice(0, 24));
    tacticalAudioBus.playSfx("impact");
  } else if (/SEA SKIM|SKIMMER|TERMINAL/.test(s)) {
    alertManager.pushCritical(s, "sea-skimmer");
    tacticalAudioBus.playSfx("sea-skimmer");
  } else if (/INTERCEPT|CIWS KILL/.test(s)) {
    alertManager.pushToast(s, "info", "intercept");
    tacticalAudioBus.playSfx("intercept");
  } else if (/LAUNCH/.test(s)) {
    tacticalAudioBus.playSfx("sam-launch");
  } else if (/CHAFF|DECOY|SOFT KILL/.test(s)) {
    tacticalAudioBus.playSfx("chaff");
  } else if (/ILLUMIN|LOCK|FIRE CONTROL/.test(s)) {
    tacticalAudioBus.playSfx("lock-on");
  }
  const d = document.createElement("div");
  d.textContent = s;
  feed.prepend(d);
  while (feed.children.length > 8) {
    const removable = [...feed.children]
      .reverse()
      .find(
        (child) =>
          !/(CORRELATION BREAK|FIRE CONTROL|DOCTRINE LOOK|OODA MANEUVER|ILLUMIN|SEEKER|CHAFF|ECM|DECOY|DAMAGE CONTROL|DAMAGE ISOLATION|TRAPPED|DAMAGED|DEGRADED|CRITICAL|DESTROYED)/.test(
            child.textContent ?? "",
          ),
      );
    (removable ?? feed.lastChild)?.remove();
  }
}
function updateShipManeuver(dt: number) {
  const forward = new THREE.Vector3(1, 0, 0).applyAxisAngle(
      new THREE.Vector3(0, 1, 0),
      defender.rotation.y,
    ),
    tracks = [...combatPicture.tracks.values()]
      .filter((track) => {
        const missile = defenseTargetForSource(track.sourceId);
        return (
          missile &&
          missile.phase !== "destroyed" &&
          track.quality > 0.08 &&
          track.age < 4
        );
      })
      .sort(
        (a, b) =>
          a.position.distanceTo(defender.position) /
            Math.max(
              1,
              defenseTargetForSource(a.sourceId)?.velocity.length() ?? 1,
            ) -
          b.position.distanceTo(defender.position) /
            Math.max(
              1,
              defenseTargetForSource(b.sourceId)?.velocity.length() ?? 1,
            ),
      ),
    threat = tracks[0],
    threatRange = threat?.position.distanceTo(defender.position) ?? Infinity;
  if (elapsed >= nextShipDecision) {
    nextShipDecision = elapsed + activeShip.platform.decisionInterval;
    const previousMode = shipManeuverMode;
    const headingFor = (direction: THREE.Vector3) =>
      Math.atan2(-direction.z, direction.x);
    const headingDelta = (heading: number) =>
      Math.abs(
        Math.atan2(
          Math.sin(heading - defender.rotation.y),
          Math.cos(heading - defender.rotation.y),
        ),
      );
    if (hullIntegrity <= 0) {
      shipManeuverMode = "disabled";
      shipCommandedSpeedKnots = 0;
      shipManeuverThreatId = 0;
    } else if (threat && threatRange < 500) {
      const axis = threat.position
          .clone()
          .sub(defender.position)
          .setY(0)
          .normalize(),
        left = new THREE.Vector3(-axis.z, 0, axis.x),
        right = left.clone().negate(),
        beam = forward.dot(left) >= forward.dot(right) ? left : right;
      shipDesiredHeading = Math.atan2(-beam.z, beam.x);
      shipCommandedSpeedKnots = activeShip.platform.maxSpeedKnots;
      shipManeuverMode = "defensive-beam";
      if (shipManeuverThreatId !== threat.sourceId) {
        shipManeuverThreatId = threat.sourceId;
        log(`OODA MANEUVER / BEAM TRACK ${threat.id} / FULL POWER`);
      }
    } else {
      shipManeuverThreatId = 0;
      const directSurfaceTrack = enemyPlatform
        ? surfacePicture.trackForTarget(1)
        : undefined;
      const surfaceTrack =
        directSurfaceTrack && directSurfaceTrack.quality > 0.08
          ? directSurfaceTrack
          : surfaceEsmCue.valid && surfaceEsmCue.age < 8
            ? surfaceEsmCue
            : undefined;
      if (surfaceTrack && surfaceTrack.age < 8 && surfaceTrack.quality > 0.08) {
        const toTrack = surfaceTrack.position
            .clone()
            .sub(defender.position)
            .setY(0),
          range = toTrack.length(),
          axis = toTrack.normalize(),
          platform = activeShip.platform,
          organicHorizon = radarHorizonWorldUnits(
            activeShip.sensors[0]?.radarHeight ??
              activeShip.platform.significantHeightMeters,
            enemyPlatform?.definition.significantHeightMeters ??
              activeShip.platform.significantHeightMeters,
            worldUnitsPerKm,
          ),
          desiredRange =
            directSurfaceTrack &&
            directSurfaceTrack.quality >=
              (activeShip.surfaceStrike?.requiredTrackQuality ?? 0.5)
              ? platform.standoffRange
              : Math.min(platform.standoffRange, organicHorizon * 0.84);
        if (range > desiredRange + platform.standoffTolerance) {
          shipDesiredHeading = headingFor(axis);
          shipManeuverMode = "close";
        } else if (range < desiredRange - platform.standoffTolerance) {
          shipDesiredHeading = headingFor(axis.multiplyScalar(-1));
          shipManeuverMode = "withdraw";
        } else {
          const left = new THREE.Vector3(-axis.z, 0, axis.x),
            right = left.clone().negate(),
            headings = [headingFor(left), headingFor(right)];
          shipDesiredHeading =
            headingDelta(headings[0]) <= headingDelta(headings[1])
              ? headings[0]
              : headings[1];
          shipManeuverMode = "standoff";
        }
        shipCommandedSpeedKnots = platform.cruiseSpeedKnots;
      } else {
        shipManeuverMode = "patrol";
        shipCommandedSpeedKnots = activeShip.platform.patrolSpeedKnots;
        const flagshipId = fleetIntegration?.flagshipId;
        const waypoint = flagshipId ? activeScenarioSession?.waypointFor(flagshipId, defender.position, 18) : undefined;
        if (waypoint) {
          const offset = waypoint.position.clone().sub(defender.position).setY(0);
          if (offset.lengthSq() > 1) shipDesiredHeading = Math.atan2(-offset.z, offset.x);
          if (waypoint.speed !== undefined) shipCommandedSpeedKnots = waypoint.speed;
          shipManeuverMode = "scenario-route";
        }
      }
    }
    if (
      previousMode !== shipManeuverMode &&
      shipManeuverMode !== "defensive-beam"
    )
      log(
        `OODA MANEUVER / ${shipManeuverMode.toUpperCase()} / ${activeShip.name} / CMD ${shipCommandedSpeedKnots.toFixed(0)} KT`,
      );
  }
  if (oceanValidationMode === "stern") shipCommandedSpeedKnots = activeShip.platform.maxSpeedKnots;
  const propulsion = subsystemHealth("propulsion"),
    designSpeed = activeShip.platform.maxSpeedKnots,
    maximumKnots =
      designSpeed * propulsion * Math.max(0.45, hullIntegrity / 100),
    targetKnots = Math.min(maximumKnots, shipCommandedSpeedKnots),
    speedStep =
      (targetKnots > shipSpeedKnots
        ? activeShip.platform.accelerationKnotsPerSecond
        : activeShip.platform.decelerationKnotsPerSecond) *
      (0.25 + 0.75 * propulsion) *
      dt;
  shipSpeedKnots = THREE.MathUtils.clamp(
    shipSpeedKnots +
      Math.sign(targetKnots - shipSpeedKnots) *
        Math.min(Math.abs(targetKnots - shipSpeedKnots), speedStep),
    0,
    maximumKnots,
  );
  const headingError = Math.atan2(
      Math.sin(shipDesiredHeading - defender.rotation.y),
      Math.cos(shipDesiredHeading - defender.rotation.y),
    ),
    turnRate =
      THREE.MathUtils.degToRad(activeShip.platform.turnRateDeg) *
      (0.35 + (0.65 * shipSpeedKnots) / designSpeed) *
      (0.2 + 0.8 * propulsion);
  defender.rotation.y += THREE.MathUtils.clamp(
    headingError,
    -turnRate * dt,
    turnRate * dt,
  );
  const updatedForward = new THREE.Vector3(1, 0, 0).applyAxisAngle(
    new THREE.Vector3(0, 1, 0),
    defender.rotation.y,
  );
  defender.position.addScaledVector(
    updatedForward,
    shipSpeedKnots * 0.005144 * dt,
  );
  shipWakePosition.copy(defender.position).addScaledVector(updatedForward, -Number(defender.userData.hullLength ?? 70) * 0.46);
  ocean.setVesselWake(shipWakePosition, defender.rotation.y, ultraOceanWakeEnabled ? shipSpeedKnots / designSpeed : 0);
  telemetryBridge.set("shipSpeedKnots", shipSpeedKnots.toFixed(2));
  telemetryBridge.set("oceanWakeStrength", (ultraOceanWakeEnabled ? shipSpeedKnots / designSpeed : 0).toFixed(3));
  telemetryBridge.set("shipManeuverMode", shipManeuverMode);
  telemetryBridge.set("shipCommandedSpeedKnots", shipCommandedSpeedKnots.toFixed(2));
  telemetryBridge.set("shipDesiredHeadingDeg", THREE.MathUtils.radToDeg(shipDesiredHeading).toFixed(2));
}
function updateShipStatus() {
  const active =
      interceptors.filter((i) => i.mesh.visible).length +
      pendingLauncherRequests().length,
    illuminatedMissiles = interceptors.filter(
      (i) => i.mesh.visible && i.illuminated,
    ).length,
    shipClouds = chaffClouds.filter((c) => c.side === "ship").length,
    forward = new THREE.Vector3(1, 0, 0).applyAxisAngle(
      new THREE.Vector3(0, 1, 0),
      defender.rotation.y,
    ),
    heading =
      (THREE.MathUtils.radToDeg(Math.atan2(forward.x, -forward.z)) + 360) % 360,
    directorCount = (defender.userData.directors as THREE.Group[]).length,
    effectiveIlluminators = effectiveIlluminatorCount(
      maxIlluminators,
      directorCount,
      subsystemHealth("fireControl"),
    ),
    activeIlluminators = illuminators
      .slice(0, effectiveIlluminators)
      .filter((state) => state.target?.illuminated).length,
    queue = illuminators
      .slice(0, effectiveIlluminators)
      .map((state) =>
        state.target
          ? `T${String(defenseSourceForTarget(state.target.target)).padStart(2, "0")}`
          : "--",
      )
      .join("/");
  telemetryBridge.set("illuminatorsAvailable", String(effectiveIlluminators));
  telemetryBridge.set("illuminatorsActive", String(activeIlluminators));
  telemetryBridge.set("illuminatedMissiles", String(illuminatedMissiles));
  telemetryBridge.set("illuminationQueue", queue);
  document.querySelector("#shipState")!.textContent =
    `HULL ${Math.round(hullIntegrity)}% / ${shipSpeedKnots.toFixed(0)} KT / HDG ${heading.toFixed(0).padStart(3, "0")} / CH ${active}/${maxSamChannels} / ILL ${activeIlluminators}/${effectiveIlluminators} / SRBOC ${srbocRounds} / CIWS ${ciwsRounds} / ${queue || "--"}`;
}
log("16:42:08  NTU combat system initialized");
log("16:42:11  SURFACE SEARCH RADAR — CONTACTS ACQUIRED");
function updateCamera(dt: number) {
  if (oceanValidationMode === "stern") {
    const forward = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), defender.rotation.y);
    const right = new THREE.Vector3(-forward.z, 0, forward.x);
    const stern = defender.position.clone().addScaledVector(forward, -Number(defender.userData.hullLength ?? 70) * 0.45);
    camera.position.copy(stern).addScaledVector(forward, -82).addScaledVector(right, 43).add(new THREE.Vector3(0, 13, 0));
    camera.lookAt(stern.clone().addScaledVector(forward, -22).add(new THREE.Vector3(0, 1, 0)));
    return;
  }
  if (oceanValidationMode === "splash") {
    oceanValidationSplashPosition.copy(defender.position).add(new THREE.Vector3(-38, 0, 18));
    camera.position.copy(oceanValidationSplashPosition).add(new THREE.Vector3(34, 24, 42));
    camera.lookAt(oceanValidationSplashPosition);
    return;
  }

  cameraController.update(dt, (mode, state) => {
    if (mode.kind === "ship-orbit" && mode.shipId !== "defender" && fleetIntegration) {
      const fleetObservation = fleetIntegration.observation(elapsed);
      const frame = fleetMemberFrame(fleetObservation, mode.shipId);
      if (frame) {
        const member = fleetObservation.members.find((entry) => entry.id === mode.shipId);
        const launch = fleetIntegration
          .recentPhysicalLaunches(12)
          .filter((entry) => entry.shipId === mode.shipId)
          .at(-1);
        if (member) {
          (document.querySelector("#shipBadge") as HTMLElement).textContent = member.hullNumber;
          (document.querySelector("#shipName") as HTMLElement).textContent = member.name;
          (document.querySelector("#shipRole") as HTMLElement).textContent = "PHYSICAL LAUNCH CAMERA";
          document.querySelector("#shipState")!.textContent = launch
            ? `${launch.launcherLabel} / ${launch.launchPoint} / ${launch.weapon} / ORGANIC LAUNCH`
            : `HULL ${member.hull.toFixed(0)}% / ${member.speedKnots.toFixed(0)} KT / LAUNCH CAMERA`;
        }
        return { focus: frame.center.clone().add(new THREE.Vector3(0, 4, 0)) };
      }
    }

    if (mode.kind === "fleet-overview" && fleetIntegration) {
      const frame = fleetCameraFrame(fleetIntegration.observation(elapsed));
      if (frame) {
        return {
          focus: frame.center.clone().add(new THREE.Vector3(0, 5, 0)),
          distOverride: Math.max(state.dist, frame.radius * 2.8),
        };
      }
    }

    if (mode.kind === "aircraft-chase") {
      const targetId = mode.aircraftId ?? selectedAircraftId;
      const selectedAircraft = airCombat.aircraft.find(
        (aircraft) => aircraft.id === targetId && aircraft.alive,
      );
      if (selectedAircraft) {
        const focus = selectedAircraft.position.clone().add(new THREE.Vector3(0, 1.2, 0));
        const forward = selectedAircraft.heading.clone().normalize();
        const right = forward.clone().cross(new THREE.Vector3(0, 1, 0)).normalize();
        const chasePosition = focus
          .clone()
          .addScaledVector(forward, -Math.max(9, state.dist * 0.32))
          .addScaledVector(right, Math.sin(state.az) * state.dist * 0.08)
          .add(new THREE.Vector3(0, 3.5 + Math.sin(state.el) * state.dist * 0.12, 0));
        return {
          focus,
          cameraPosition: chasePosition,
          lookAt: focus.clone().addScaledVector(forward, 12),
        };
      }
    }

    if (mode.kind === "ship-orbit") {
      return { focus: defender.position.clone().add(new THREE.Vector3(0, 9, 0)) };
    }

    if (mode.kind === "air-overview" || mode.kind === "top-down-tactical") {
      const liveAircraft = airCombat.aircraft.filter((aircraft) => aircraft.alive);
      const focus = liveAircraft.length
        ? liveAircraft
            .reduce((center, aircraft) => center.add(aircraft.position), new THREE.Vector3())
            .multiplyScalar(1 / liveAircraft.length)
        : defender.position.clone();
      return { focus };
    }

    if (mode.kind === "enemy-platform" && enemyPlatform) {
      return { focus: enemyPlatform.model.position.clone().add(new THREE.Vector3(0, 10, 0)) };
    }

    if (mode.kind === "missile-chase") {
      if (speculativeDemoMode) {
        const specTel = speculativeRuntime.getTelemetry(elapsed);
        const activeRcsInt = interceptors.find((item) => item.mesh.visible && item.weapon === "RIM-165");
        const activeP105 = missiles.find((item) => item.mesh.visible && item.phase !== "destroyed" && item.threatType === "P-105 Sidestep");
        const activeP98 = missiles.find((item) => item.mesh.visible && item.phase !== "destroyed" && item.threatType === "P-98 Flashveil");
        // Keep hero camera on P-98 + CG-57 until all 3 flashes & dust veil complete!
        if (activeP98 && specTel.flashveilFlashes < 3) {
          return { focus: activeP98.mesh.position.clone().lerp(defender.position.clone().add(new THREE.Vector3(0, 14, 0)), 0.34) };
        }
        if (specTel.flashveilFlashes >= 3 && specTel.flashveilDustClouds > 0 && !activeRcsInt && !activeP105) {
          return { focus: defender.position.clone().add(new THREE.Vector3(0, 14, -28)) };
        }
        if (activeRcsInt && activeP105) {
          const pairDist = activeRcsInt.mesh.position.distanceTo(activeP105.mesh.position);
          if (pairDist < 65) {
            return { focus: activeRcsInt.mesh.position.clone().lerp(activeP105.mesh.position, 0.5) };
          }
          return { focus: activeRcsInt.mesh.position.clone() };
        }
        if (activeP105) return { focus: activeP105.mesh.position.clone() };
        if (activeP98) return { focus: activeP98.mesh.position.clone().lerp(defender.position.clone().add(new THREE.Vector3(0, 14, 0)), 0.32) };
      }
      const clusterFocus = clusterMunitionRuntime.getActiveShowcaseFocus();
      if (clusterFocus) return { focus: clusterFocus };
      const interceptor = interceptors.find((item) => item.mesh.visible);
      const incoming = missiles[(mode.targetId ?? selectedTargetId) - 1];
      const focus =
        interceptor?.mesh.position.clone() ??
        (incoming?.mesh.visible
          ? incoming.mesh.position.clone()
          : defender.position.clone().add(new THREE.Vector3(0, 9, 0)));
      return { focus };
    }

    if (mode.kind === "tactical-midpoint") {
      const track = combatPicture.trackForTarget(selectedTargetId);
      const focus = track
        ? defender.position.clone().lerp(track.position, 0.52)
        : defender.position.clone().add(new THREE.Vector3(0, 8, -80));
      return { focus };
    }

    return { focus: defender.position.clone().add(new THREE.Vector3(0, 9, 0)) };
  });
}
function angleDifference(a: number, b: number) {
  return Math.atan2(Math.sin(a - b), Math.cos(a - b));
}
type MissileForwardAxis = "+Y" | "-Z";
function setMissileAttitude(
  model: THREE.Object3D,
  direction: THREE.Vector3,
  axis: MissileForwardAxis,
  bank: number,
) {
  const previousAttitude = (
      model.userData.attitudeQuaternion as THREE.Quaternion | undefined
    )?.clone(),
    forward = direction.clone().normalize(),
    worldUp = new THREE.Vector3(0, 1, 0),
    previousUp =
      (model.userData.attitudeUp as THREE.Vector3 | undefined)?.clone() ??
      (axis === "+Y" ? new THREE.Vector3(1, 0, 0) : worldUp.clone());
  const projectedWorldUp = worldUp.addScaledVector(
      forward,
      -worldUp.dot(forward),
    ),
    projectedPrevious = previousUp.addScaledVector(
      forward,
      -previousUp.dot(forward),
    );
  let dorsal: THREE.Vector3;
  if (projectedWorldUp.lengthSq() > 0.015) {
    projectedWorldUp.normalize();
    dorsal =
      projectedPrevious.lengthSq() > 0.001
        ? projectedPrevious.normalize().lerp(projectedWorldUp, 0.22).normalize()
        : projectedWorldUp;
  } else if (projectedPrevious.lengthSq() > 0.001)
    dorsal = projectedPrevious.normalize();
  else
    dorsal = new THREE.Vector3(1, 0, 0)
      .addScaledVector(forward, -forward.x)
      .normalize();
  const right = forward.clone().cross(dorsal).normalize();
  dorsal.copy(right).cross(forward).normalize();
  model.userData.attitudeUp = dorsal.clone();
  const basis = new THREE.Matrix4();
  if (axis === "+Y") basis.makeBasis(right, forward, dorsal);
  else basis.makeBasis(right, dorsal, forward.clone().negate());
  model.quaternion.setFromRotationMatrix(basis);
  const localForward =
    axis === "+Y" ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, -1);
  if (bank)
    model.quaternion.multiply(
      new THREE.Quaternion().setFromAxisAngle(localForward, bank),
    );
  const renderedForward = localForward
      .applyQuaternion(model.quaternion)
      .normalize(),
    error = THREE.MathUtils.radToDeg(renderedForward.angleTo(forward)),
    step = previousAttitude
      ? THREE.MathUtils.radToDeg(previousAttitude.angleTo(model.quaternion))
      : 0;
  model.userData.attitudeErrorDeg = error;
  model.userData.attitudeQuaternion = model.quaternion.clone();
  model.userData.maxAttitudeStepDeg = Math.max(
    model.userData.maxAttitudeStepDeg ?? 0,
    step,
  );
  telemetryBridge.set(
    axis === "+Y" ? "interceptorAttitudeError" : "incomingAttitudeError",
    error.toFixed(4),
  );
  telemetryBridge.set(
    axis === "+Y" ? "interceptorAttitudeStep" : "incomingAttitudeStep",
    (model.userData.maxAttitudeStepDeg as number).toFixed(3),
  );
}
function aimLocal(
  model: THREE.Object3D,
  target: THREE.Vector3,
  dt: number,
  yawRate: number,
  pitchRate: number,
) {
  const local = model.parent!.worldToLocal(target.clone()).sub(model.position),
    desiredYaw = Math.atan2(-local.z, local.x),
    yawStep = yawRate * dt;
  model.rotation.y += THREE.MathUtils.clamp(
    angleDifference(desiredYaw, model.rotation.y),
    -yawStep,
    yawStep,
  );
  const pivot = model.userData.elevationPivot as THREE.Group | undefined;
  if (!pivot) return;
  const desiredPitch = THREE.MathUtils.clamp(
      Math.atan2(local.y, Math.hypot(local.x, local.z)),
      THREE.MathUtils.degToRad(-8),
      THREE.MathUtils.degToRad(72),
    ),
    pitchStep = pitchRate * dt;
  pivot.rotation.z += THREE.MathUtils.clamp(
    desiredPitch - pivot.rotation.z,
    -pitchStep,
    pitchStep,
  );
}
function updateShipWeaponVisuals(dt: number) {
  const primaryRadarHealth = subsystemHealth("primaryRadar"),
    secondaryRadarHealth = subsystemHealth("secondaryRadar"),
    fireControlHealth = subsystemHealth("fireControl");
  if (!defender.userData.radar.userData.static && !defender.userData.radarDestroyed)
    defender.userData.radar.rotation.y += dt * 0.8 * primaryRadarHealth;
  if (!defender.userData.radarDestroyed)
    defender.userData.secondaryRadar.rotation.y -=
      dt * 0.5 * secondaryRadarHealth;
  if (!defender.userData.fireControl.userData.static)
    defender.userData.fireControl.rotation.y =
      Math.sin(elapsed * 0.7) * 0.3 * fireControlHealth;
  // Spin Soviet Project 1164 Moskva MR-700 Top Steer & MR-800 Top Pair radars proportional to health!
  if (enemyPlatform && !enemyPlatform.destroyed) {
    const eSteer = enemyPlatform.model.userData.topSteer as THREE.Object3D | undefined;
    const ePair = enemyPlatform.model.userData.topPair as THREE.Object3D | undefined;
    const steerHp = (enemyPlatform.subsystemHealth.get("surface-search") ?? 100) / 100;
    const pairHp = (enemyPlatform.subsystemHealth.get("air-search") ?? 100) / 100;
    if (eSteer && steerHp > 0.05) eSteer.rotation.y += dt * 1.15 * steerHp;
    if (ePair && pairHp > 0.05) ePair.rotation.y -= dt * 0.62 * pairHp;
  }
  const faceConfig = activeShip.fixedSensorFaces,
    faces = fixedSensorFaceHealth(),
    faceModels = defender.userData.sensorFaceModels as
      THREE.Group[] | undefined;
  if (faceConfig && faces && faceModels) {
    faceModels.forEach((model, index) => {
      const material = (model.userData.panel as THREE.Mesh)
          .material as THREE.MeshStandardMaterial,
        health = faces[index];
      material.color
        .copy(new THREE.Color(faceConfig.damagedColor))
        .lerp(new THREE.Color(faceConfig.healthyColor), health);
      material.emissive.setHex(
        health < 0.35 ? faceConfig.criticalEmissive : 0x000000,
      );
      material.emissiveIntensity = (1 - health) * 0.85;
    });
    telemetryBridge.set("sensorFaceHealth", faces
      .map((health) => Math.round(health * 100))
      .join(","));
    telemetryBridge.set("sensorWeakestFace", faceConfig.labels[faces.indexOf(Math.min(...faces))]);
  }
  const directors = defender.userData.directors as THREE.Group[];
  directors.forEach((director, index) => {
    const state = illuminators[index],
      target = state?.target?.target;
    if (target && target.phase !== "destroyed" && fireControlHealth > 0.05)
      aimLocal(
        director,
        target.mesh.position,
        dt,
        THREE.MathUtils.degToRad(55) * (0.25 + 0.75 * fireControlHealth),
        THREE.MathUtils.degToRad(38) * (0.25 + 0.75 * fireControlHealth),
      );
    else {
      const stow = director.userData.stowHeading as number,
        pivot = director.userData.elevationPivot as THREE.Group;
      director.rotation.y += THREE.MathUtils.clamp(
        angleDifference(stow, director.rotation.y),
        -dt * 0.22 * fireControlHealth,
        dt * 0.22 * fireControlHealth,
      );
      pivot.rotation.z = THREE.MathUtils.lerp(
        pivot.rotation.z,
        0,
        Math.min(1, dt * 1.5),
      );
    }
  });
  const ciwsHealth = subsystemHealth("ciws");
  for (const mount of [
    { model: defender.getObjectByName("ciwsFore"), heading: Math.PI / 2 },
    { model: defender.getObjectByName("ciwsAft"), heading: -Math.PI / 2 },
  ]) {
    if (!mount.model) continue;
    const candidate = missiles
      .filter((m) => {
        if (
          m.phase === "destroyed" ||
          !m.mesh.visible ||
          m.mesh.position.distanceTo(defender.position) >= 24
        )
          return false;
        const worldRelative = m.mesh.position.clone().sub(defender.position),
          relative = defender.worldToLocal(m.mesh.position.clone()),
          bearing = Math.atan2(relative.x, relative.z),
          closing = -m.velocity.dot(worldRelative.normalize());
        return (
          closing > 0.5 &&
          Math.abs(angleDifference(bearing, mount.heading)) <=
            THREE.MathUtils.degToRad(105)
        );
      })
      .sort(
        (a, b) =>
          a.mesh.position.distanceTo(defender.position) -
          b.mesh.position.distanceTo(defender.position),
      )[0];
    if (candidate && ciwsHealth > 0.05)
      aimLocal(
        mount.model,
        candidate.mesh.position,
        dt,
        THREE.MathUtils.degToRad(70) * ciwsHealth,
        THREE.MathUtils.degToRad(55) * ciwsHealth,
      );
    else {
      const pivot = mount.model.userData.elevationPivot as
        THREE.Group | undefined;
      if (pivot)
        pivot.rotation.z = THREE.MathUtils.lerp(
          pivot.rotation.z,
          0,
          Math.min(1, dt * 2),
        );
    }
  }
}
function updateShipLights() {
  const lights = defender.userData.navigationLights as THREE.PointLight[],
    bulbs = defender.userData.lightBulbs as THREE.Mesh[],
    pulse = 0.9 + Math.sin(elapsed * 2.6) * 0.1,
    nightBoost = 1 + (activeLightingPreset.shipLightFactor ?? 0) * 2.6;
  lights.forEach(
    (light, index) => (light.intensity = (index < 2 ? 3 : 2.2) * pulse * nightBoost),
  );
  bulbs.forEach((bulb, index) =>
    bulb.scale.setScalar((index < 2 ? 1.15 : 1) * pulse * (1 + (activeLightingPreset.shipLightFactor ?? 0) * 0.3)),
  );
  defenderNocturnalLighting.update(activeLightingPreset.shipLightFactor ?? 0, elapsed);
  const beam = defender.userData.radar.userData.searchBeam as THREE.Mesh,
    material = beam.material as THREE.MeshBasicMaterial,
    health = subsystemHealth("primaryRadar");
  beam.visible =
    !hizVisualComparison &&
    radarEnabled &&
    health > 0.05 &&
    camera.position.distanceTo(defender.position) < 340;
  material.opacity = 0.012 + 0.028 * health;
}
function scheduleIlluminators(candidates: Interceptor[], dt: number) {
  const health = subsystemHealth("fireControl"),
    active = candidates.filter(
      (i) => i.mesh.visible && i.target.phase !== "destroyed" && !i.mesh.userData.launchShipId,
    ),
    directorCount = (defender.userData.directors as THREE.Group[]).length,
    limit = effectiveIlluminatorCount(maxIlluminators, directorCount, health);
  allocateIlluminators({
    states: illuminators,
    candidates: active,
    limit,
    bearing: (interceptor) => {
      const local = defender.worldToLocal(interceptor.target.mesh.position.clone());
      return Math.atan2(-local.z, local.x);
    },
    targetId: (interceptor) => defenseSourceForTarget(interceptor.target),
    onAssignment: (state, id) =>
      log(`FIRE CONTROL / ${activeShip.subsystemLabels.fireControl} ${state.id} / TRACK ${id} / SLEWING`),
  });
  const slewRate = THREE.MathUtils.degToRad(55) * (0.25 + 0.75 * health);
  const capturedTargets = new Map<DefenseTarget, number>();
  for (const [index, state] of illuminators.slice(0, limit).entries()) {
    const interceptor = state.target;
    if (!interceptor) continue;
    const targetLocal = defender.worldToLocal(
        interceptor.target.mesh.position.clone(),
      ),
      desired = Math.atan2(-targetLocal.z, targetLocal.x),
      delta = angleDifference(desired, state.azimuth);
    state.azimuth += THREE.MathUtils.clamp(
      delta,
      -slewRate * dt,
      slewRate * dt,
    );
    const captured = Math.abs(delta) < THREE.MathUtils.degToRad(14);
    if (captured) capturedTargets.set(interceptor.target, index);
    interceptor.illuminated = captured;
    interceptor.illuminationBeam.visible = captured;
  }
  for (const interceptor of active) {
    const directorIndex = capturedTargets.get(interceptor.target);
    if (directorIndex === undefined) continue;
    interceptor.illuminated = true;
    interceptor.illuminationBeam.visible = true;
    const director = (defender.userData.directors as THREE.Group[])[
        directorIndex
      ],
      feed = director.userData.feedTip as THREE.Object3D,
      origin = new THREE.Vector3();
    feed.getWorldPosition(origin);
    interceptor.illuminationBeam.geometry.dispose();
    interceptor.illuminationBeam.geometry =
      new THREE.BufferGeometry().setFromPoints([
        origin,
        interceptor.target.mesh.position.clone(),
      ]);
  }
  for (const interceptor of interceptors)
    if (!interceptor.mesh.userData.launchShipId && !active.includes(interceptor)) {
      interceptor.illuminated = false;
      interceptor.illuminationBeam.visible = false;
    }
  const companionCandidates = candidates.filter(
    (interceptor) => interceptor.mesh.visible && interceptor.target.phase !== "destroyed"
      && !!interceptor.mesh.userData.launchShipId,
  );
  const companionIds = new Set(companionCandidates.map(
    (interceptor) => interceptor.mesh.userData.launchShipId as string,
  ));
  for (const shipId of companionIds) {
    const ship = fleetIntegration?.force.ships.get(shipId);
    if (!ship?.alive) {
      for (const interceptor of companionCandidates) {
        if (interceptor.mesh.userData.launchShipId === shipId) {
          interceptor.illuminated = false;
          interceptor.illuminationBeam.visible = false;
        }
      }
      continue;
    }
    const fireControlHealth = (ship.subsystemHealth.get("fireControl") ?? 0) / 100;
    const directors = (ship.model.userData.directors ?? []) as THREE.Group[];
    const limit = effectiveIlluminatorCount(ship.illuminatorChannels, directors.length, fireControlHealth);
    const assigned = companionCandidates
      .filter((interceptor) => interceptor.mesh.userData.launchShipId === shipId)
      .sort((left, right) => left.mesh.position.distanceTo(left.target.mesh.position)
        - right.mesh.position.distanceTo(right.target.mesh.position))
      .slice(0, limit);
    assigned.forEach((interceptor, index) => {
      const director = directors[index];
      if (!director) return;
      aimLocal(
        director,
        interceptor.target.mesh.position,
        dt,
        THREE.MathUtils.degToRad(55) * (0.25 + 0.75 * fireControlHealth),
        THREE.MathUtils.degToRad(38) * (0.25 + 0.75 * fireControlHealth),
      );
      const targetLocal = ship.model.worldToLocal(interceptor.target.mesh.position.clone());
      const desired = Math.atan2(-targetLocal.z, targetLocal.x);
      const captured = Math.abs(angleDifference(desired, director.rotation.y)) < THREE.MathUtils.degToRad(14);
      interceptor.illuminated = captured;
      interceptor.illuminationBeam.visible = captured;
      if (!captured) return;
      const feed = director.userData.feedTip as THREE.Object3D | undefined;
      const origin = feed?.getWorldPosition(new THREE.Vector3()) ?? ship.position.clone();
      interceptor.illuminationBeam.geometry.dispose();
      interceptor.illuminationBeam.geometry = new THREE.BufferGeometry().setFromPoints([
        origin,
        interceptor.target.mesh.position.clone(),
      ]);
    });
    for (const interceptor of companionCandidates.filter(
      (candidate) => candidate.mesh.userData.launchShipId === shipId && !assigned.includes(candidate),
    )) {
      interceptor.illuminated = false;
      interceptor.illuminationBeam.visible = false;
    }
  }
}
function updateCiws() {
  if (speculativeRuntime.isCiwsBlinded(elapsed)) {
    if (!speculativeCiwsBlindLogged) {
      speculativeCiwsBlindLogged = true;
      log("CIWS HOLD / OPTICAL DIRECTORS BLINDED BY P-98 FLASHVEIL");
    }
    return;
  }
  speculativeCiwsBlindLogged = false;
  const health = subsystemHealth("ciws");
  if (
    !ciwsEnabled ||
    health <= 0.05 ||
    ciwsRounds <= 0 ||
    elapsed - lastCiwsShot < 0.55 / Math.max(0.4, health)
  )
    return;
  const mounts = [
    {
      name: "FORE",
      model: defender.getObjectByName("ciwsFore"),
      heading: Math.PI / 2,
    },
    {
      name: "AFT",
      model: defender.getObjectByName("ciwsAft"),
      heading: -Math.PI / 2,
    },
  ].filter((mount) => mount.model);
  const candidates = allDefenseTargets()
    .filter(
      (m) =>
        m.entity?.kind !== "aircraft" &&
        m.phase !== "destroyed" &&
        m.mesh.position.distanceTo(defender.position) < 15,
    )
    .map((m) => {
      const worldRelative = m.mesh.position.clone().sub(defender.position),
        relative = defender.worldToLocal(m.mesh.position.clone()),
        bearing = Math.atan2(relative.x, relative.z),
        closingSpeed = -m.velocity.dot(worldRelative.clone().normalize()),
        mount = mounts
          .map((x) => ({
            ...x,
            delta: Math.abs(angleDifference(bearing, x.heading)),
          }))
          .sort((a, b) => a.delta - b.delta)[0];
      return { m, bearing, closingSpeed, mount };
    })
    .filter(
      (x) =>
        x.closingSpeed > 0.5 && x.mount.delta <= THREE.MathUtils.degToRad(105),
    )
    .sort(
      (a, b) =>
        a.m.mesh.position.distanceTo(defender.position) / a.closingSpeed -
        b.m.mesh.position.distanceTo(defender.position) / b.closingSpeed,
    );
  const target = candidates[0];
  if (!target) {
    const nearby = allDefenseTargets().filter(
        (m) =>
          m.entity?.kind !== "aircraft" &&
          m.phase !== "destroyed" &&
          m.mesh.position.distanceTo(defender.position) < 15,
      ),
      approaching = nearby.some((m) => {
        const relative = m.mesh.position.clone().sub(defender.position);
        return -m.velocity.dot(relative.normalize()) > 0.5;
      });
    if (nearby.length) {
      lastCiwsShot = elapsed;
      log(
        approaching ? "CIWS HOLD / BLIND SECTOR" : "CIWS HOLD / TARGET OPENING",
      );
    }
    return;
  }
  const range = target.m.mesh.position.distanceTo(defender.position),
    tti = range / target.closingSpeed,
    bursts = Math.max(1, Math.floor(tti / 0.55));
  if (tti < 0.35) {
    lastCiwsShot = elapsed;
    log(
      `CIWS HOLD / WINDOW CLOSED / ${target.m.threatType} / ${tti.toFixed(2)}s / ${target.mount.name}`,
    );
    return;
  }
  const mountModel = defender.getObjectByName(
      target.mount.name === "FORE" ? "ciwsFore" : "ciwsAft",
    ),
    localAim = mountModel?.parent
      ?.worldToLocal(target.m.mesh.position.clone())
      .sub(mountModel.position),
    desiredTraverse = localAim ? Math.atan2(-localAim.z, localAim.x) : 0,
    traverseError = mountModel
      ? angleDifference(desiredTraverse, mountModel.rotation.y)
      : 0;
  if (mountModel)
    mountModel.rotation.y += THREE.MathUtils.clamp(
      traverseError,
      -THREE.MathUtils.degToRad(70) * 0.55 * health,
      THREE.MathUtils.degToRad(70) * 0.55 * health,
    );
  if (Math.abs(traverseError) > THREE.MathUtils.degToRad(12)) {
    lastCiwsShot = elapsed;
    log(
      `CIWS SLEWING / ${target.mount.name} / ${Math.round(THREE.MathUtils.radToDeg(Math.abs(traverseError)))} DEG`,
    );
    return;
  }
  lastCiwsShot = elapsed;
  ciwsRounds = Math.max(0, ciwsRounds - 60);
  const mountOrigin = new THREE.Vector3();
  target.mount.model!.getWorldPosition(mountOrigin);
  mountOrigin.y += 1.2;
  createCiwsTracer(scene, target.m.mesh.position, mountOrigin, 160, { streaks: 7, color: 0xffe48a, spread: 1.4, muzzleFx: true, waterSplash: true });
  tacticalAudioBus.playSfx("ciws-burst");
  const saturation = Math.max(1, candidates.length),
    basePk =
      (Math.max(0.08, 0.46 / saturation) -
        incomingProfiles[target.m.threatType].ciwsPenalty) *
      (0.25 + 0.75 * health),
    singlePk =
      incomingProfiles[target.m.threatType].ciwsPkCap !== undefined
        ? Math.min(incomingProfiles[target.m.threatType].ciwsPkCap!, basePk)
        : Math.max(0.04, basePk),
    windowFactor = Math.min(1.35, 0.75 + bursts * 0.12),
    nightOpticalPenalty = (activeLightingPreset.nightMix ?? 0) > 0.72 ? 0.12 : 0,
    pk = Math.max(0.04, Math.min(0.72, singlePk * windowFactor - nightOpticalPenalty)),
    roll = deterministicProbabilityRoll(
      defenseSourceSeed(defenseSourceForTarget(target.m)),
      elapsed,
      ciwsRounds,
    );
  log(
    `CIWS WINDOW / ${target.m.threatType} / ${tti.toFixed(1)}s / ${bursts} BURSTS / PK ${Math.round(pk * 100)}% / ${target.mount.name}`,
  );
  if (roll < pk) {
    createCiwsAirburst(scene, target.m.mesh.position.clone());
    const destroyed = resolveAirDefenseHit(target.m, 42);
    if (destroyed) {
      target.m.phase = "destroyed";
      target.m.mesh.visible = false;
      destroyMissileVisual(target.m, "intercept");
    } else createExplosion(target.m.mesh.position.clone());
    log(
      `CIWS KILL / ${target.mount.name} / PK ${Math.round(pk * 100)}% / ${ciwsRounds} ROUNDS`,
    );
  } else
    log(
      `CIWS MISS / ${target.mount.name} / PK ${Math.round(pk * 100)}% / ${ciwsRounds} ROUNDS`,
    );
}
function updateHudStatusAndSelection() {
  interceptors.forEach((i) => {
    if (i.mesh.userData.seeker)
      i.mesh.userData.seeker.visible =
        i.weapon === "RIM-67" &&
        !!i.mesh.userData.seekerOn &&
        i.mesh.visible &&
        i.target.phase !== "destroyed" &&
        i.mesh.position.distanceTo(i.target.mesh.position) <
          weaponProfiles[i.weapon].terminalRange;
  });
  const liveMissiles = missiles.filter((m) => m.phase !== "destroyed"),
    live = liveMissiles.length,
    activeAir = liveMissiles.filter(
      (m) =>
        elapsed >= m.launchAt &&
        (!m.platformLaunch || m.platformLaunch.released),
    ),
    engagedTargets = new Set(
      interceptors.filter((i) => i.mesh.visible).map((i) => i.target),
    ).size,
    tracks = [...combatPicture.tracks.values()].filter(
      (track) => defenseTargetForSource(track.sourceId)?.phase !== "destroyed",
    ).length;
  if (enemyPlatform)
    updateRaidCard(
      activeAir.length,
      live - activeAir.length,
      activeAir.length
        ? Math.max(
            ...activeAir.map((m) =>
              m.mesh.position.distanceTo(defender.position),
            ),
          )
        : 0,
    );
  else
    targetState.textContent =
      live > 0
        ? `${live} THREATS / ${tracks} TRACKS / ${engagedTargets} ENGAGED`
        : "AIRSPACE CLEAR";
  if (missiles[selectedTargetId - 1]?.phase === "destroyed") {
    const next = missiles.findIndex((m) => m.phase !== "destroyed");
    if (next >= 0) {
      selectedTargetId = next + 1;
      targetButton.textContent = `TARGET: ${selectedTargetId}`;
    }
  }
  missiles.forEach(
    (m, i) =>
      (m.mesh.userData.selection.visible =
        i + 1 === selectedTargetId &&
        m.phase !== "destroyed" &&
        !!combatPicture.trackForTarget(i + 1)),
  );
}
function updateExplosions(dt: number) {
  for (let index = explosions.length - 1; index >= 0; index--) {
    const e = explosions[index];
    e.age += dt;
    e.core.scale.setScalar(1 + e.age * 3.4);
    e.ring.scale.setScalar(1 + e.age * 5.8);
    e.ring.quaternion.copy(camera.quaternion);
    (e.core.material as THREE.MeshBasicMaterial).opacity = Math.max(
      0,
      0.92 - e.age / 1.45,
    );
    (e.ring.material as THREE.MeshBasicMaterial).opacity = Math.max(
      0,
      0.78 - e.age / 1.15,
    );
    e.light.intensity = Math.max(0, 18 - e.age * 14);
    if (e.age > 1.5) {
      scene.remove(e.core, e.ring, e.light);
      disposeObject3D(e.core);
      disposeObject3D(e.ring);
      explosions.splice(index, 1);
    }
  }
}
function logCombatPictureTransitions() {
  for (const track of combatPicture.tracks.values()) {
    const missile = defenseTargetForSource(track.sourceId);
    if (missile && missile.phase !== "destroyed" && lastTrackClasses.get(track.id) !== track.classification) {
      lastTrackClasses.set(track.id, track.classification);
      log(
        `TRACK ${track.id} ${track.classification.toUpperCase()} · UNCERTAINTY ${(track.uncertainty / 1000).toFixed(1)} km`,
      );
    }
    if (lastAltitudeState.get(track.id) !== track.altitudeKnown) {
      lastAltitudeState.set(track.id, track.altitudeKnown);
      log(
        `TRACK ${track.id} / ${track.altitudeKnown ? `${activeShip.subsystemLabels.primaryRadar} 3D FIRE CONTROL` : `${activeShip.subsystemLabels.secondaryRadar} 2D WARNING ONLY`}`,
      );
    }
  }
}

function buildRadarExtras(
  compatibleWeapons: readonly WeaponType[],
  selectedTrackId: string | null,
): TacticalRadarFrameExtras {
  const weaponColors: Record<string, string> = {
    "SM-2MR": "#d7aa55",
    "SM-2ER": "#8de0a8",
    "RIM-67": "#65cfd0",
    "RIM-165": "#58e0ff",
  };
  const weaponRings: TacticalRadarWeaponRing[] = compatibleWeapons.map((weapon) => ({
    weapon,
    maxRangeWorld: weaponProfiles[weapon].maxRange,
    minRangeWorld: weaponProfiles[weapon].minRange,
    color: weaponColors[weapon] ?? "#65cfd0",
    selected: weapon === selectedWeapon,
  }));
  const activeInterceptors: TacticalRadarInterceptor[] = interceptors
    .filter((i) => i.mesh.visible)
    .map((i, idx) => ({
      id: `int-${idx}`,
      x: i.mesh.position.x,
      z: i.mesh.position.z,
      illuminated: i.illuminated,
    }));
  const aewCoverages: TacticalRadarAewCoverage[] = airCombat.aircraft
    .filter((a) => a.alive && a.definition.role === "aew")
    .map((a) => ({
      id: a.id,
      x: a.position.x,
      z: a.position.z,
      radiusWorld: 26 * worldUnitsPerKm,
      side: a.side,
    }));
  const searchState = combatPicture.getSearchState();
  return {
    selectedTrackId,
    weaponRings,
    interceptors: activeInterceptors,
    aewCoverages,
    searchSector: {
      bearingRad: searchState.bearing,
      widthDeg: searchState.width,
      focused: searchState.focused,
    },
  };
}

function renderRadarDisplay() {
  const radarOwner = getActiveFleetRadarOwner();
  if (radarOwner && fleetIntegration) {
    const extras = buildRadarExtras(
      radarOwner.definition.launcher.compatibleWeapons,
      selectedFleetTrackId,
    );
    const frame = tacticalRadarFrameForShip(
      fleetIntegration.force,
      radarOwner.id,
      elapsed,
      elapsed * 0.8,
      extras,
    );
    if (frame) tacticalRadar.render(frame);
    return;
  }

  const forward = new THREE.Vector3(1, 0, 0).applyAxisAngle(
    new THREE.Vector3(0, 1, 0),
    defender.rotation.y,
  );
  const headingRad = (Math.atan2(forward.x, -forward.z) + Math.PI * 2) % (Math.PI * 2);
  const extras = buildRadarExtras(
    activeShip.launcher.compatibleWeapons,
    String(selectedTargetId),
  );
  const frame = tacticalRadarFrameForSingleShip({
    time: elapsed,
    ownerId: activeShip.id,
    ownerLabel: activeShip.name,
    sensorLabel: activeShip.subsystemLabels.primaryRadar,
    ownerX: defender.position.x,
    ownerZ: defender.position.z,
    ownerHeadingRad: headingRad,
    networkState: radarEnabled ? "LOCAL PICTURE" : "EMCON / RADAR SILENT",
    worldUnitsPerKm,
    scanBearingRad: radarEnabled ? elapsed * 0.8 : undefined,
    airTracks: combatPicture.tracks.values(),
    resolveDefenseTarget: defenseTargetForSource,
    surfaceTrack: surfacePicture.trackForTarget(1),
    hasEnemyPlatform: Boolean(enemyPlatform),
    surfaceEsmCue,
    searchState: combatPicture.getSearchState(),
    selectedTrackId: extras.selectedTrackId,
    weaponRings: extras.weaponRings,
    interceptors: extras.interceptors,
    aewCoverages: extras.aewCoverages,
  });
  tacticalRadar.render(frame);
}
let uiRenderAccumulator = 0;
function surfaceTargetingSolution(
  strike: NonNullable<ShipDefinition["surfaceStrike"]>,
) {
  const direct = surfacePicture.trackForTarget(1);
  if (
    direct &&
    direct.age <= strike.maximumTrackAge &&
    direct.quality >= strike.requiredTrackQuality
  )
    return {
      track: direct,
      passive: false,
      minimumTrackAge: strike.minimumTrackAge,
      fireControlDelay: strike.fireControlDelay,
    };
  const passive = strike.passiveTargeting;
  if (
    passive &&
    surfaceEsmCue.valid &&
    surfaceEsmCue.age <= strike.maximumTrackAge &&
    surfaceEsmCue.quality >= passive.minimumTrackQuality &&
    surfaceEsmCue.uncertainty <= passive.maximumUncertainty
  )
    return {
      track: surfaceEsmCue,
      passive: true,
      minimumTrackAge: passive.minimumTrackAge,
      fireControlDelay: passive.fireControlDelay,
    };
  return null;
}

function planSurfaceStrike(manual = false) {
  const strike = activeShip.surfaceStrike;
  if (!strike || !enemyPlatform || enemyPlatform.destroyed) {
    if (manual) log("SURFACE STRIKE INHIBIT / NO VALID PLATFORM TARGET");
    return false;
  }
  const solution = surfaceTargetingSolution(strike),
    directTrack = surfacePicture.trackForTarget(1);
  if (!solution) {
    if (manual)
      log(
        `SURFACE STRIKE INHIBIT / ${directTrack && directTrack.age > strike.maximumTrackAge ? `STALE TRACK ${directTrack.age.toFixed(1)}s` : `NO QUALIFIED RADAR OR PASSIVE TARGETING SOLUTION`}`,
      );
    return false;
  }
  const { track } = solution;
  if (
    surfaceTrackStableTime < solution.minimumTrackAge ||
    elapsed < surfaceFireControlReadyAt
  ) {
    if (manual) {
      const confirmationRemaining = Math.max(
          0,
          solution.minimumTrackAge - surfaceTrackStableTime,
        ),
        commandRemaining = Number.isFinite(surfaceFireControlReadyAt)
          ? Math.max(0, surfaceFireControlReadyAt - elapsed)
          : confirmationRemaining + solution.fireControlDelay,
        remaining = Math.max(confirmationRemaining, commandRemaining);
      log(
        `SURFACE STRIKE INHIBIT / FIRE CONTROL BUILD / ${Math.max(0, remaining).toFixed(1)}s REMAINING`,
      );
    }
    return false;
  }
  if (elapsed < nextSurfaceAssessment) {
    if (manual)
      log(
        `SURFACE STRIKE INHIBIT / BDA WINDOW / ${(nextSurfaceAssessment - elapsed).toFixed(1)}s REMAINING`,
      );
    return false;
  }
  const range = track.position.distanceTo(defender.position);
  if (range < strike.minRange || range > strike.maxRange) {
    if (manual)
      log(
        `SURFACE STRIKE INHIBIT / RANGE ${(range / worldUnitsPerKm).toFixed(1)} km / ENVELOPE ${(strike.minRange / worldUnitsPerKm).toFixed(1)}-${(strike.maxRange / worldUnitsPerKm).toFixed(1)} km`,
      );
    return false;
  }
  const hardpoints = shipSurfaceHardpoints(defender).filter(
    (hardpoint) => surfaceHardpointState.get(hardpoint.id) === "ready",
  );
  const liveWeapons = surfaceStrikeMissiles.filter(
      (missile) => missile.phase !== "destroyed",
    ).length,
    resolvedWeapons =
      surfaceHits + surfaceSoftKills + surfacePointDefenseKills + surfaceMisses,
    salvoPlan = planSurfaceSalvo({
      availableWeapons: surfaceStrikeAmmo,
      availableHardpoints: hardpoints.length,
      weaponsInFlight: liveWeapons + surfaceLaunchQueue.length,
      maximumWeaponsInFlight: strike.maximumWeaponsInFlight,
      maximumSalvoSize: strike.salvoSize,
      minimumSalvoSize: strike.minimumSalvoSize,
      expectedLeakProbability: strike.expectedLeakProbability,
      targetHullEstimate: strike.targetHullEstimate,
      weaponDamage: strike.damage,
      assessedHits: surfaceHits,
      resolvedWeapons,
      trackQuality: track.quality,
    }),
    count = salvoPlan.count;
  if (count <= 0) {
    if (manual)
      log(
        surfaceStrikeAmmo <= 0 || hardpoints.length <= 0
          ? "SURFACE STRIKE INHIBIT / HARPOON MAGAZINE EMPTY"
          : salvoPlan.remainingCapacity <= 0
            ? `SURFACE STRIKE INHIBIT / ${liveWeapons + surfaceLaunchQueue.length} WEAPONS COMMITTED / AWAIT ASSESSMENT`
            : "SURFACE STRIKE INHIBIT / ASSESSED WEAPONS EFFECT SUFFICIENT",
      );
    return false;
  }
  let launchAt = Math.max(elapsed, nextSurfaceLaunch);
  const firstLaunchAt = launchAt;
  const directFlightTime = range / 5.8;
  const routeTimeAllowance = strike.routeLateralOffset / 18;
  const commonTerminalAt =
    firstLaunchAt + directFlightTime + routeTimeAllowance;
  const lineOfSight = track.position
    .clone()
    .sub(defender.position)
    .setY(0)
    .normalize();
  const routeAxis = new THREE.Vector3(-lineOfSight.z, 0, lineOfSight.x);
  for (let index = 0; index < count; index++) {
    const hardpoint = hardpoints[index];
    surfaceHardpointState.set(hardpoint.id, "reserved");
    surfaceLaunchQueue.push({
      hardpoint,
      launchAt,
      commandPoint: track.position
        .clone()
        .addScaledVector(track.velocity, strike.datalinkLatency),
      commandVelocity: track.velocity.clone(),
      routeOffset: routeAxis
        .clone()
        .multiplyScalar(
          strike.routeLateralOffset *
            (index % 2 === 0 ? 1 : -1) *
            (0.72 + Math.floor(index / 2) * 0.28),
        ),
      plannedArrivalAt:
        commonTerminalAt +
        (count > 1 ? (index / (count - 1) - 0.5) * strike.arrivalWindow : 0),
    });
    launchAt += strike.minimumInterval;
  }
  nextSurfaceLaunch = launchAt;
  nextSurfaceDecision = launchAt + 7;
  surfaceStrikeWave++;
  surfaceRequiredHits = salvoPlan.requiredHits;
  surfacePlanningLeakProbability = salvoPlan.planningLeakProbability;
  log(
    `SURFACE OODA / WAVE ${surfaceStrikeWave} / ${manual ? "MANUAL" : "AUTO"} / ${count} x ${strike.weapon} / ${salvoPlan.requiredHits} HITS REQUIRED / PLEAK ${Math.round(salvoPlan.planningLeakProbability * 100)}% / ROUTE +/-${(strike.routeLateralOffset / worldUnitsPerKm).toFixed(1)} km / TOT WINDOW ${strike.arrivalWindow.toFixed(1)}s / ${solution.passive ? "PASSIVE CUE" : `TRACK ${track.id}`} TQ ${Math.round(track.quality * 100)}% / UNC ${(track.uncertainty / worldUnitsPerKm).toFixed(1)} km / ${(range / worldUnitsPerKm).toFixed(1)} km`,
  );
  return true;
}

function updateSurfaceCombat(
  dt: number,
  primarySensor: string,
  secondarySensor: string,
  aspectHealth: Record<string, (bearing: number) => number>,
) {
  surfacePicture.update(
    elapsed,
    dt,
    radarEnabled && enemyPlatform && !enemyPlatform.destroyed
      ? [
          {
            id: 1,
            position: enemyPlatform.model.position,
            velocity: enemyPlatform.velocity,
            altitude: enemyPlatform.definition.significantHeightMeters,
            rcs: enemyPlatform.definition.radarCrossSection,
            domain: "surface",
          },
        ]
      : [],
    {
      [primarySensor]: subsystemHealth("primaryRadar"),
      [secondarySensor]: subsystemHealth("secondaryRadar"),
    },
    defender.position,
    aspectHealth,
  );
  surfacePicture.drainEvents().forEach((event) => log(`SURFACE ${event}`));
  const track = surfacePicture.trackForTarget(1);
  const strike = activeShip.surfaceStrike;
  surfaceEsmCue.age += dt;
  const esmHealth = subsystemHealth("ecm");
  if (
    enemyPlatform &&
    opforRadarEnabled &&
    esmHealth > 0.04 &&
    elapsed >= surfaceEsmNextScan
  ) {
    const firstCue = !surfaceEsmCue.valid;
    surfaceEsmNextScan = elapsed + THREE.MathUtils.lerp(1.8, 0.9, esmHealth);
    const delta = enemyPlatform.model.position.clone().sub(defender.position),
      trueRange = delta.length(),
      trueBearing = Math.atan2(delta.z, delta.x),
      bearingError = THREE.MathUtils.degToRad(2.5 + (1 - esmHealth) * 5),
      measuredBearing =
        trueBearing + bearingError * Math.sin(elapsed * 0.31 + 1.1),
      measuredRange =
        trueRange *
        (1 + (0.18 + (1 - esmHealth) * 0.2) * Math.sin(elapsed * 0.19));
    surfaceEsmCue.position
      .copy(defender.position)
      .add(
        new THREE.Vector3(
          Math.cos(measuredBearing),
          0,
          Math.sin(measuredBearing),
        ).multiplyScalar(measuredRange),
      );
    surfaceEsmCue.velocity.copy(enemyPlatform.velocity);
    surfaceEsmCue.quality = THREE.MathUtils.clamp(
      0.12 + esmHealth * 0.08,
      0.12,
      0.2,
    );
    surfaceEsmCue.uncertainty = Math.max(
      70,
      trueRange * (0.26 + (1 - esmHealth) * 0.16),
    );
    surfaceEsmCue.age = 0;
    surfaceEsmCue.valid = true;
    if (firstCue)
      log(
        `SURFACE ESM / BEARING CUE / UNC ${(surfaceEsmCue.uncertainty / worldUnitsPerKm).toFixed(1)} km / RADAR EMITTER DETECTED`,
      );
  } else if (!opforRadarEnabled || esmHealth <= 0.04) {
    surfaceEsmCue.valid = false;
  }
  const horizonLimited = track?.horizonLimited ?? null;
  if (horizonLimited !== surfaceTrackHorizonLimited) {
    surfaceTrackHorizonLimited = horizonLimited;
    log(
      horizonLimited === true
        ? "SURFACE RADAR / HORIZON LIMITED / INTERMITTENT CONTACT"
        : horizonLimited === false
          ? "SURFACE RADAR / DIRECT VISIBILITY / TRACK MEASUREMENT"
          : "SURFACE RADAR / TRACK LOST / SEARCHING",
    );
  }
  if (!strike) return;
  const targeting = surfaceTargetingSolution(strike);
  if (targeting) {
    const targetingTrack = targeting.track;
    if (surfaceTrackId !== targetingTrack.id) {
      surfaceTrackId = targetingTrack.id;
      surfaceTrackStableTime = 0;
      surfaceFireControlReadyAt = Infinity;
      surfaceFireControlReadyLogged = false;
      log(
        targeting.passive
          ? `SURFACE PASSIVE CUE / SEARCH AREA BUILD / UNC ${(targetingTrack.uncertainty / worldUnitsPerKm).toFixed(1)} km`
          : `SURFACE TRACK ${targetingTrack.id} / CONTINUITY BUILD`,
      );
    }
    surfaceTrackStableTime += dt;
    if (
      surfaceTrackStableTime >= targeting.minimumTrackAge &&
      !Number.isFinite(surfaceFireControlReadyAt)
    ) {
      surfaceFireControlReadyAt = elapsed + targeting.fireControlDelay;
      log(
        `SURFACE FIRE CONTROL / ${targeting.passive ? "PASSIVE SEARCH BASKET" : `TRACK ${targetingTrack.id} CORRELATED`} / COMMAND DELAY ${targeting.fireControlDelay.toFixed(1)}s`,
      );
    }
    if (
      elapsed >= surfaceFireControlReadyAt &&
      !surfaceFireControlReadyLogged
    ) {
      surfaceFireControlReadyLogged = true;
      log(
        targeting.passive
          ? "SURFACE PASSIVE TARGETING READY / BEARING-ONLY LAUNCH AUTHORIZED"
          : `SURFACE FIRE CONTROL READY / TRACK ${targetingTrack.id}`,
      );
    }
  } else {
    surfaceTrackId = 0;
    surfaceTrackStableTime = 0;
    surfaceFireControlReadyAt = Infinity;
    surfaceFireControlReadyLogged = false;
  }
  if (
    autoSurfaceStrike &&
    elapsed >= nextSurfaceDecision &&
    elapsed >= nextSurfaceAssessment &&
    surfaceLaunchQueue.length === 0 &&
    !surfaceStrikeMissiles.some((missile) => missile.phase !== "destroyed")
  )
    planSurfaceStrike(false);

  for (let index = surfaceLaunchQueue.length - 1; index >= 0; index--) {
    const request = surfaceLaunchQueue[index];
    if (elapsed + 1e-6 < request.launchAt) continue;
    surfaceLaunchQueue.splice(index, 1);
    if (!enemyPlatform || enemyPlatform.destroyed) {
      surfaceHardpointState.set(request.hardpoint.id, "ready");
      continue;
    }
    const strike = activeShip.surfaceStrike!;
    const missile = createSurfaceStrikeMissile(
      surfaceStrikeMissiles.length + 1,
      request.hardpoint,
      enemyPlatform,
      strike,
      request.commandPoint,
      request.commandVelocity,
      request.routeOffset,
      strike.routeJoinRange,
      request.plannedArrivalAt,
      strike.maximumSpeedCompensation,
    );
    surfaceHardpointState.set(request.hardpoint.id, "fired");
    surfaceStrikeAmmo = Math.max(0, surfaceStrikeAmmo - 1);
    surfaceStrikeMissiles.push(missile);
    scene.add(missile.mesh, missile.path);
    const harpOrigin = request.hardpoint.mount.getWorldPosition(new THREE.Vector3());
    const harpDir = request.hardpoint.localDirection
      .clone()
      .applyQuaternion(request.hardpoint.mount.getWorldQuaternion(new THREE.Quaternion()))
      .normalize();
    createVlsLaunchEffect(harpOrigin, harpDir, "harpoon-canister");
    log(
      `${activeShip.name} / ${request.hardpoint.id.toUpperCase()} / ${strike.weapon} SURFACE LAUNCH`,
    );
  }

  for (const missile of surfaceStrikeMissiles) {
    if (missile.phase === "destroyed") continue;
    const guidanceSolution = surfaceTargetingSolution(strike),
      guidanceTrack = guidanceSolution?.track;
    if (
      guidanceTrack &&
      guidanceTrack.age <= strike.maximumTrackAge &&
      guidanceTrack.quality >=
        (guidanceSolution.passive
          ? (strike.passiveTargeting?.minimumTrackQuality ??
            strike.datalinkMinimumQuality)
          : strike.datalinkMinimumQuality) &&
      elapsed >= missile.nextDatalink &&
      !missile.seekerAcquired
    ) {
      missile.commandPoint
        .copy(guidanceTrack.position)
        .addScaledVector(guidanceTrack.velocity, strike.datalinkLatency);
      missile.commandVelocity.copy(guidanceTrack.velocity);
      missile.datalinkValid = true;
      missile.nextDatalink = elapsed + strike.datalinkUpdateInterval;
      if (
        missile.lastDatalinkQuality < 0 ||
        Math.abs(guidanceTrack.quality - missile.lastDatalinkQuality) >= 0.12
      ) {
        log(
          `HARPOON ${missile.id} DATALINK UPDATE / ${missile.target.definition.name} ${guidanceSolution.passive ? "PASSIVE CUE" : `TRACK ${guidanceTrack.id}`} / TQ ${Math.round(guidanceTrack.quality * 100)}%`,
        );
        missile.lastDatalinkQuality = guidanceTrack.quality;
      }
    } else if (
      elapsed >= missile.nextDatalink &&
      !missile.seekerAcquired &&
      missile.datalinkValid
    ) {
      missile.datalinkValid = false;
      missile.nextDatalink = elapsed + strike.datalinkUpdateInterval;
      log(`HARPOON ${missile.id} DATALINK LOST / INERTIAL COAST`);
    }
    deployPlatformDecoy(missile);
    const primaryEvent = updateSurfaceStrikeMissile(
      missile,
      dt,
      elapsed,
      ecmEnabled,
      opforRadarEnabled,
      platformDecoysEnabled
        ? chaffClouds.filter((cloud) => cloud.side === "platform")
        : [],
    );
    const tickEvents = [primaryEvent, ...missile.pendingEvents.splice(0)].filter(
      (entry): entry is NonNullable<typeof entry> => entry !== null,
    );
    for (const event of tickEvents) {
    if (event.kind === "seeker-search")
      log(`RGM-84 HARPOON ${missile.id} ACTIVE SEEKER / SEARCH`);
    else if (event.kind === "seeker-acquired")
      log(
        `RGM-84 HARPOON ${missile.id} TARGET ACQUIRED / ${(event.range / worldUnitsPerKm).toFixed(1)} km / OFF-BORESIGHT ${event.offBoresightDeg.toFixed(1)} DEG`,
      );
    else if (event.kind === "miss") {
      surfaceMisses++;
      nextSurfaceAssessment = Math.max(
        nextSurfaceAssessment,
        elapsed + strike.assessmentDelay,
      );
      log(`HARPOON ${missile.id} MISS / ${event.reason}`);
    } else if (event.kind === "platform-track")
      log(
        `${missile.target.definition.name} INCOMING TRACK / HARPOON ${missile.id} / TQ ${Math.round(event.quality * 100)}% / ${(event.range / worldUnitsPerKm).toFixed(1)} km`,
      );
    else if (event.kind === "point-defense-ready")
      log(
        `${missile.target.definition.name} POINT DEFENSE READY / HARPOON ${missile.id} / TQ ${Math.round(event.quality * 100)}%`,
      );
    else if (event.kind === "point-defense-fire") {
      recordPlatformPointDefenseShot(
        missile.target,
        event.mountId,
        event.origin,
        event.targetBearing,
        event.traverseError,
      );
      createCiwsTracer(scene, missile.mesh.position, event.origin);
      log(
        `${missile.target.definition.name} POINT DEFENSE FIRE / ${String(missile.target.model.userData.lastPointDefenseMount).toUpperCase()} / HARPOON ${missile.id} / SHOT ${event.engagement}/${event.maximumEngagements} / TOF ${event.timeOfFlight.toFixed(2)}s / PK ${Math.round(event.pk * 100)}% / READY BURSTS ${event.engagementsRemaining}`,
      );
    } else if (event.kind === "point-defense-depleted")
      log(
        `${missile.target.definition.name} POINT DEFENSE / MAGAZINE DEPLETED / HARPOON ${missile.id} LEAKER`,
      );
    else if (event.kind === "point-defense-offline")
      log(
        `${missile.target.definition.name} POINT DEFENSE / SYSTEM OFFLINE / HARPOON ${missile.id} LEAKER`,
      );
    else if (event.kind === "penetration")
      log(
        `HARPOON ${missile.id} PENETRATION / ${event.zone} / LOCAL X ${event.localImpact.x.toFixed(1)} Z ${event.localImpact.z.toFixed(1)} / FUSE ${event.fuseDelay.toFixed(2)}s`,
      );
    else if (event.kind === "soft-kill") {
      surfaceSoftKills++;
      nextSurfaceAssessment = Math.max(
        nextSurfaceAssessment,
        elapsed + strike.assessmentDelay,
      );
      log(
        `${missile.target.definition.name} SOFT KILL / HARPOON ${missile.id} / ${event.mode} / PK ${Math.round(event.pk * 100)}%`,
      );
    } else if (event.kind === "point-defense") {
      surfacePointDefenseKills++;
      nextSurfaceAssessment = Math.max(
        nextSurfaceAssessment,
        elapsed + strike.assessmentDelay,
      );
      createExplosion(missile.mesh.position.clone());
      log(
        `${missile.target.definition.name} POINT DEFENSE / HARPOON ${missile.id} KILL / SHOT ${event.engagement}/${event.maximumEngagements} / PK ${Math.round(event.pk * 100)}% / PRIORITY ${event.threatScore.toFixed(0)} / TTI ${Number.isFinite(event.estimatedTimeToImpact) ? `${event.estimatedTimeToImpact.toFixed(1)}s` : "OPENING"} / TRACKS ${event.localTrackDensity}`,
      );
    } else if (event.kind === "point-defense-miss") {
      log(
        `${missile.target.definition.name} POINT DEFENSE / HARPOON ${missile.id} MISS / SHOT ${event.engagement}/${event.maximumEngagements} / PK ${Math.round(event.pk * 100)}% / PRIORITY ${event.threatScore.toFixed(0)} / TTI ${Number.isFinite(event.estimatedTimeToImpact) ? `${event.estimatedTimeToImpact.toFixed(1)}s` : "OPENING"} / TRACKS ${event.localTrackDensity}`,
      );
    } else {
      surfaceHits++;
      nextSurfaceAssessment = Math.max(
        nextSurfaceAssessment,
        elapsed + strike.assessmentDelay,
      );
      createExplosion(
        event.impactPoint.clone().add(new THREE.Vector3(0, 2, 0)),
      );
      createPlatformDamage(
        missile.target,
        event.damage,
        surfaceHits,
        event.localImpact,
      );
      const hullMaterial = missile.target.model.userData
        .hullMaterial as THREE.MeshStandardMaterial;
      hullMaterial?.color.lerp(new THREE.Color(0x302a28), event.damage / 80);
      log(
        `HARPOON ${missile.id} INTERNAL DETONATION / ${event.zone} / ${event.subsystem.toUpperCase()} DAMAGED / CASUALTY ${event.casualtyId} / FIRE ${event.fire.toFixed(1)} / FLOOD ${event.flooding.toFixed(1)} / ${missile.target.definition.name} / EFFECT ASSESSMENT PENDING`,
      );
      if (event.platformDestroyed) {
        surfaceHardKills++;
        log(`SURFACE KILL / ${missile.target.definition.name} DISABLED`);
      }
    }
    if (
      event.kind === "miss" ||
      event.kind === "soft-kill" ||
      event.kind === "point-defense" ||
      event.kind === "penetration" ||
      event.kind === "hit"
    )
      missile.target.incomingTracks.delete(missile.id);
    }
  }
  telemetryBridge.set("surfaceTrackQuality", (track?.quality ?? 0).toFixed(3));
  telemetryBridge.set("surfaceTrackHorizonLimited", String(
    track?.horizonLimited ?? false,
  ));
  telemetryBridge.set("surfaceTrackAge", (track?.age ?? 0).toFixed(2));
  telemetryBridge.set("surfaceTrackUncertainty", String(
    Math.round(track?.uncertainty ?? 0),
  ));
  telemetryBridge.set("surfaceTrackSpeed", (track?.velocity.length() ?? 0).toFixed(4));
  telemetryBridge.set("surfaceTrackStableTime", surfaceTrackStableTime.toFixed(2));
  telemetryBridge.set("surfaceTargetingSource", targeting
    ? targeting.passive
      ? "passive"
      : "radar"
    : "none");
  telemetryBridge.set("surfaceFireControlState", surfaceFireControlReadyLogged
    ? targeting?.passive
      ? "passive-ready"
      : "ready"
    : Number.isFinite(surfaceFireControlReadyAt)
      ? targeting?.passive
        ? "passive-command-delay"
        : "command-delay"
      : "track-build");
  telemetryBridge.set("surfaceStrikeAmmo", String(surfaceStrikeAmmo));
  telemetryBridge.set("surfaceStrikeActive", String(
    surfaceStrikeMissiles.filter((missile) => missile.phase !== "destroyed")
      .length,
  ));
  telemetryBridge.set("surfaceStrikeQueued", String(surfaceLaunchQueue.length));
  telemetryBridge.set("surfaceHits", String(surfaceHits));
  telemetryBridge.set("surfaceSoftKills", String(surfaceSoftKills));
  telemetryBridge.set("surfacePointDefenseKills", String(surfacePointDefenseKills));
  telemetryBridge.set("surfaceMisses", String(surfaceMisses));
  telemetryBridge.set("surfaceProgressiveDamage", surfaceProgressiveDamage.toFixed(2));
  telemetryBridge.set("surfaceAssessmentRemaining", Math.max(
    0,
    nextSurfaceAssessment - elapsed,
  ).toFixed(2));
  telemetryBridge.set("surfaceStrikeWave", String(surfaceStrikeWave));
  telemetryBridge.set("surfaceRequiredHits", String(surfaceRequiredHits));
  telemetryBridge.set("surfacePlanningLeakProbability", surfacePlanningLeakProbability.toFixed(3));
  const surfaceBda = activeShip.surfaceStrike
    ? estimateSurfaceBattleDamage({
        targetHullEstimate: activeShip.surfaceStrike.targetHullEstimate,
        weaponDamage: activeShip.surfaceStrike.damage,
        assessedHits: surfaceHits,
        trackQuality: track?.quality ?? 0,
      })
    : null;
  telemetryBridge.set("surfaceBdaEstimate", surfaceBda
    ? surfaceBda.estimatedRemainingHull.toFixed(1)
    : "0.0");
  telemetryBridge.set("surfaceBdaLower", String(surfaceBda?.lowerPercent ?? 0));
  telemetryBridge.set("surfaceBdaUpper", String(surfaceBda?.upperPercent ?? 0));
  telemetryBridge.set("surfaceBdaDisabledConfidence", (
    surfaceBda?.disabledConfidence ?? 0
  ).toFixed(3));
  const liveSurfaceStrikes = surfaceStrikeMissiles.filter(
    (missile) => missile.phase !== "destroyed",
  );
  telemetryBridge.set("surfaceStrikePhases", liveSurfaceStrikes
    .map((missile) => missile.phase)
    .join(","));
  telemetryBridge.set("surfaceStrikeRanges", liveSurfaceStrikes
    .map((missile) =>
      missile.mesh.position
        .distanceTo(missile.target.model.position)
        .toFixed(1),
    )
    .join(","));
  telemetryBridge.set("surfaceStrikeClosest", liveSurfaceStrikes
    .map((missile) => missile.closestTargetRange.toFixed(1))
    .join(","));
  telemetryBridge.set("surfaceStrikeDatalinks", liveSurfaceStrikes
    .map((missile) =>
      missile.seekerAcquired
        ? "terminal-autonomous"
        : missile.datalinkValid
          ? "valid"
          : "inertial",
    )
    .join(","));
  telemetryBridge.set("surfaceStrikeSeekerAcquired", liveSurfaceStrikes
    .map((missile) => String(missile.seekerAcquired))
    .join(","));
  telemetryBridge.set("surfaceStrikeSeekerStates", liveSurfaceStrikes
    .map((missile) => String(missile.mesh.userData.seekerState ?? "STANDBY"))
    .join(","));
  telemetryBridge.set("surfaceStrikeCommandErrors", liveSurfaceStrikes
    .map((missile) =>
      missile.commandPoint.distanceTo(missile.target.model.position).toFixed(1),
    )
    .join(","));
  telemetryBridge.set("surfaceStrikeRouteOffsets", liveSurfaceStrikes
    .map((missile) => missile.routeOffset.length().toFixed(1))
    .join(","));
  telemetryBridge.set("surfaceStrikeRouteVectors", liveSurfaceStrikes
    .map(
      (missile) =>
        `${missile.routeOffset.x.toFixed(1)}:${missile.routeOffset.z.toFixed(1)}`,
    )
    .join(","));
  telemetryBridge.set("surfaceStrikeArrivalPlans", liveSurfaceStrikes
    .map((missile) => missile.plannedArrivalAt.toFixed(2))
    .join(","));
  telemetryBridge.set("surfaceStrikeTerminalTimes", surfaceStrikeMissiles
    .map((missile) =>
      missile.terminalEnteredAt === null
        ? "pending"
        : missile.terminalEnteredAt.toFixed(2),
    )
    .join(","));
  telemetryBridge.set("surfaceStrikePointDefensePending", liveSurfaceStrikes
    .map((missile) =>
      missile.pendingPointDefense
        ? Math.max(0, missile.pendingPointDefense.resolveAt - elapsed).toFixed(
            2,
          )
        : "none",
    )
    .join(","));
  telemetryBridge.set("surfaceStrikeDetonationsPending", liveSurfaceStrikes
    .map((missile) =>
      missile.pendingDetonation
        ? Math.max(0, missile.pendingDetonation.detonateAt - elapsed).toFixed(2)
        : "none",
    )
    .join(","));
  const platformDefense = enemyPlatform?.definition.survivability.pointDefense;
  const incomingDefenseTracks = liveSurfaceStrikes.map((missile) =>
    missile.target.incomingTracks.get(missile.id),
  );
  telemetryBridge.set("platformIncomingTrackStates", incomingDefenseTracks
    .map((incomingTrack) => {
      if (!incomingTrack || !platformDefense) return "none";
      const valid =
        incomingTrack.quality >= platformDefense.minimumTrackQuality &&
        elapsed - incomingTrack.lastUpdate <= platformDefense.trackMemory;
      if (!valid) return incomingTrack.detectionLogged ? "stale" : "searching";
      return elapsed >= incomingTrack.fireControlReadyAt ? "ready" : "reaction";
    })
    .join(","));
  telemetryBridge.set("platformIncomingTrackQualities", incomingDefenseTracks
    .map((incomingTrack) => (incomingTrack?.quality ?? 0).toFixed(3))
    .join(","));
  telemetryBridge.set("platformIncomingTrackAges", incomingDefenseTracks
    .map((incomingTrack) =>
      Number.isFinite(incomingTrack?.lastUpdate)
        ? Math.max(0, elapsed - incomingTrack!.lastUpdate).toFixed(2)
        : "inf",
    )
    .join(","));
  telemetryBridge.set("platformIncomingTrackEngagements", incomingDefenseTracks
    .map((incomingTrack) =>
      incomingTrack && enemyPlatform
        ? (enemyPlatform.defenseEngagements.get(
            platformDefenseTargetId(incomingTrack.missileId),
          )?.shots ?? 0)
        : 0,
    )
    .join(","));
  telemetryBridge.set("platformIncomingTrackReengagement", incomingDefenseTracks
    .map((incomingTrack) =>
      incomingTrack
        ? Math.max(0, incomingTrack.nextEngagementReadyAt - elapsed).toFixed(2)
        : "0.00",
    )
    .join(","));
  const prioritizedIncomingTracks = enemyPlatform
    ? [...enemyPlatform.incomingTracks.values()]
        .filter((incomingTrack) => incomingTrack.threatScore > 0)
        .sort(
          (left, right) =>
            right.threatScore - left.threatScore ||
            left.missileId - right.missileId,
        )
    : [];
  telemetryBridge.set("platformThreatPriority", prioritizedIncomingTracks
    .map((incomingTrack) => incomingTrack.missileId)
    .join(","));
  telemetryBridge.set("platformThreatScores", prioritizedIncomingTracks
    .map((incomingTrack) => incomingTrack.threatScore.toFixed(1))
    .join(","));
  telemetryBridge.set("platformThreatTtis", prioritizedIncomingTracks
    .map((incomingTrack) =>
      Number.isFinite(incomingTrack.estimatedTimeToImpact)
        ? incomingTrack.estimatedTimeToImpact.toFixed(1)
        : "inf",
    )
    .join(","));
  telemetryBridge.set("platformThreatLocalDensities", prioritizedIncomingTracks
    .map((incomingTrack) => incomingTrack.localTrackDensity)
    .join(","));
  telemetryBridge.set("platformDefenseChannels", (
    enemyPlatform?.pointDefenseChannelReady ?? []
  )
    .map((readyAt) => Math.max(0, readyAt - elapsed).toFixed(2))
    .join(","));
  telemetryBridge.set("platformDefenseEngagementsRemaining", String(
    enemyPlatform?.pointDefenseEngagementsRemaining ?? 0,
  ));
  telemetryBridge.set("platformDefenseDepleted", String(
    enemyPlatform?.pointDefenseDepletedLogged ?? false,
  ));
  const platformPointDefenseCapability = enemyPlatform
    ? pointDefenseCapability(enemyPlatform)
    : null;
  telemetryBridge.set("platformDefenseHealth", (
    (platformPointDefenseCapability?.health ?? 0) * 100
  ).toFixed(0));
  telemetryBridge.set("platformDefenseEffectiveChannels", String(
    platformPointDefenseCapability?.effectiveChannels ?? 0,
  ));
  telemetryBridge.set("platformDefenseReactionMultiplier", (
    platformPointDefenseCapability?.reactionMultiplier ?? 0
  ).toFixed(2));
  telemetryBridge.set("platformDefenseCycleMultiplier", (
    platformPointDefenseCapability?.cycleMultiplier ?? 0
  ).toFixed(2));
  telemetryBridge.set("platformDefenseOffline", String(
    enemyPlatform?.pointDefenseOfflineLogged ?? false,
  ));
  telemetryBridge.set("platformPointDefenseMounts", String(
    enemyPlatform?.slots.pointDefenseMounts.length ?? 0,
  ));
  telemetryBridge.set("platformPointDefenseShots", String(
    enemyPlatform?.model.userData.pointDefenseShots ?? 0,
  ));
  telemetryBridge.set("platformPointDefenseLastMount", String(
    enemyPlatform?.model.userData.lastPointDefenseMount ?? "none",
  ));
  telemetryBridge.set("platformPointDefenseLastBearing", Number(
    enemyPlatform?.model.userData.lastPointDefenseBearing ?? 0,
  ).toFixed(4));
  telemetryBridge.set("platformPointDefenseLastTraverseError", Number(
    enemyPlatform?.model.userData.lastPointDefenseTraverseError ?? 0,
  ).toFixed(4));
  const lastPointDefenseMountId = enemyPlatform?.model.userData
    .lastPointDefenseMount as string | undefined;
  const lastPointDefenseMount = enemyPlatform?.slots.pointDefenseMounts.find(
    (mount) => mount.id === lastPointDefenseMountId,
  );
  telemetryBridge.set("platformPointDefenseLastSectorCenter", Number(
    lastPointDefenseMount?.sectorCenter ?? 0,
  ).toFixed(4));
  telemetryBridge.set("platformPointDefenseLastSectorHalfAngle", Number(
    lastPointDefenseMount?.sectorHalfAngle ?? 0,
  ).toFixed(4));
  telemetryBridge.set("platformPointDefenseLastAlignmentTolerance", Number(
    lastPointDefenseMount?.alignmentTolerance ?? 0,
  ).toFixed(4));
  telemetryBridge.set("platformPointDefenseMountHistory", (
    (enemyPlatform?.model.userData.pointDefenseMountHistory ?? []) as string[]
  ).join(","));
  telemetryBridge.set("platformPointDefenseOriginOffset", Number(
    enemyPlatform?.model.userData.pointDefenseOriginOffset ?? 0,
  ).toFixed(2));
  telemetryBridge.set("platformIncomingTrackCount", String(
    enemyPlatform
      ? [...enemyPlatform.incomingTracks.values()].filter(
          (incomingTrack) => incomingTrack.detectionLogged,
        ).length
      : 0,
  ));
  telemetryBridge.set("platformDecoyRounds", String(enemyPlatform?.decoyRounds ?? 0));
  telemetryBridge.set("platformDecoyClouds", String(
    chaffClouds.filter((cloud) => cloud.side === "platform").length,
  ));
  telemetryBridge.set("platformEcmState", !enemyPlatform
    ? "not-applicable"
    : !ecmEnabled
      ? "hold"
      : (enemyPlatform.subsystemHealth.get("electronic-warfare") ?? 100) <= 5
        ? "failed"
        : "active");
  telemetryBridge.set("platformDecoyState", !enemyPlatform
    ? "not-applicable"
    : !platformDecoysEnabled
      ? "hold"
      : (enemyPlatform.subsystemHealth.get("countermeasures") ?? 100) <= 5
        ? "failed"
        : enemyPlatform.decoyRounds <= 0
          ? "depleted"
          : "auto");
  telemetryBridge.set("platformEcmHealth", String(
    Math.round(enemyPlatform?.subsystemHealth.get("electronic-warfare") ?? 0),
  ));
  telemetryBridge.set("platformCountermeasureHealth", String(
    Math.round(enemyPlatform?.subsystemHealth.get("countermeasures") ?? 0),
  ));
  telemetryBridge.set("platformSubsystemHealth", enemyPlatform
    ? [...enemyPlatform.subsystemHealth.entries()]
        .map(([system, health]) => `${system}:${health.toFixed(1)}`)
        .join(",")
    : "");
  telemetryBridge.set("platformCasualtyCount", String(
    enemyPlatform?.casualties.length ?? 0,
  ));
  telemetryBridge.set("platformCasualties", enemyPlatform
    ? enemyPlatform.casualties
        .map(
          (casualty) =>
            `${casualty.id}:${casualty.zone}:${casualty.fire.toFixed(1)}:${casualty.flooding.toFixed(1)}`,
        )
        .join(",")
    : "");
  telemetryBridge.set("platformDamageControlHealth", String(
    Math.round(enemyPlatform?.subsystemHealth.get("damage-control") ?? 0),
  ));
  telemetryBridge.set("enemyPlatformHull", String(
    Math.round(enemyPlatform?.hullIntegrity ?? 0),
  ));
  telemetryBridge.set("enemyPlatformDestroyed", String(
    enemyPlatform?.destroyed ?? false,
  ));
}
function updateCombat(dt: number) {
  updateCiws();
  updateBoosterDebris(dt);
  updateVlsLaunchEffects(dt);
  updateCountermeasures(dt);
  const primaryDefinition =
      activeShip.sensors.find((sensor) => sensor.threeDimensional) ??
      activeShip.sensors[0],
    primarySensor = primaryDefinition.name,
    secondarySensor =
      activeShip.sensors.find((sensor) => !sensor.threeDimensional)?.name ??
      activeShip.sensors[1]?.name ??
      primarySensor,
    aspectHealth =
      activeShip.fixedSensorFaces?.sensorName === primarySensor
        ? { [primarySensor]: fixedSensorAspectHealth }
        : {};
  combatPicture.update(
    elapsed,
    dt,
    radarEnabled
      ? defenseTargets.observableEntries().map(([id, target]) => ({
          id,
          position: target.mesh.position,
          velocity: target.velocity,
          altitude: target.mesh.position.y * SENSOR_ALTITUDE_METERS_PER_UNIT,
          rcs: target.rcs,
        }))
      : [],
    {
      [primarySensor]: subsystemHealth("primaryRadar"),
      [secondarySensor]: subsystemHealth("secondaryRadar"),
    },
    defender.position,
    aspectHealth,
  );
  fleetIntegration?.updateSensors(
    elapsed,
    dt,
    allDefenseTargets().flatMap((target) => target.entity ? [{
      entity: target.entity,
      altitudeMeters: target.mesh.position.y * SENSOR_ALTITUDE_METERS_PER_UNIT,
    }] : []),
    worldUnitsPerKm,
  );
  fleetIntegration?.updateNetwork(elapsed, link16Input.checked);
  fleetIntegration?.updateAirDefense(elapsed, dt);
  const radarState = combatPicture.getSearchState(),
    primaryTracks = [...combatPicture.tracks.values()].filter((track) =>
      track.sensorContributors.includes(primarySensor),
    ),
    outsideFocus = radarState.focused
      ? primaryTracks.filter(
          (track) =>
            track.age <= primaryDefinition.baseInterval * 2.2 &&
            Math.abs(
              angleDifference(
                Math.atan2(
                  track.position.x - defender.position.x,
                  track.position.z - defender.position.z,
                ),
                radarState.bearing,
              ),
            ) > THREE.MathUtils.degToRad(radarState.width / 2),
        ).length
      : 0;
  telemetryBridge.set("radarScanMode", primaryDefinition.scanMode ?? "mechanical");
  telemetryBridge.set("radarPrimaryTracks", String(primaryTracks.length));
  telemetryBridge.set("radarBackgroundTracks", String(outsideFocus));
  updateSurfaceCombat(dt, primarySensor, secondarySensor, aspectHealth);
  updateShipManeuver(dt);
  fleetIntegration?.setElectronicWarfareEnabled(shipEcmEnabled);
  fleetIntegration?.setCountermeasuresEnabled(srbocEnabled);
  fleetIntegration?.setCiwsEnabled(ciwsEnabled);
  fleetIntegration?.update(elapsed, dt);
  if (fleetIntegration) {
    telemetryBridge.set("fleetShipCount", String(fleetIntegration.force.ships.size));
    telemetryBridge.set("fleetCompanionTargets", fleetIntegration.companionTargets()
      .map((target) => target.id).join("|"));
    telemetryBridge.set("fleetMemberStates", [...fleetIntegration.force.ships.values()]
      .map((ship) => `${ship.id}:${ship.alive ? "alive" : "disabled"}:${ship.hullIntegrity.toFixed(0)}:${ship.position.x.toFixed(1)},${ship.position.z.toFixed(1)}`)
      .join("|"));
    telemetryBridge.set("fleetStationStates", [...fleetIntegration.force.formationState.stations]
      .map(([id, station]) => `${id}:${station.status}:${station.errorDistance.toFixed(1)}`)
      .join("|"));
    telemetryBridge.set("fleetOtc", fleetIntegration.force.commandRoles.get("otc") ?? "");
    telemetryBridge.set("fleetLocalTracks", [...fleetIntegration.force.ships.values()]
      .map((ship) => `${ship.id}:${ship.localTracks.size}`).join("|"));
    telemetryBridge.set("fleetLocalWeaponTracks", [...fleetIntegration.force.ships.values()]
      .map((ship) => `${ship.id}:${[...ship.localTracks.values()].filter((track) => track.weaponQuality).length}`)
      .join("|"));
    telemetryBridge.set("fleetLocalWeaponDetails", [...fleetIntegration.force.ships.values()]
      .flatMap((ship) => [...ship.localTracks.values()].filter((track) => track.weaponQuality)
        .map((track) => `${ship.id}:${track.targetId}:${Math.round(ship.position.distanceTo(track.position))}`))
      .join("|"));
    telemetryBridge.set("fleetPictureSummary", [...fleetIntegration.force.picture.entries()]
      .map(([id, track]) => `${id}:${track.classification}:${Math.round(track.quality * 100)}`)
      .join("|"));
    telemetryBridge.set("fleetNetworkTracks", [...fleetIntegration.force.ships.values()]
      .map((ship) => `${ship.id}:${ship.networkTracks.size}`).join("|"));
    telemetryBridge.set("fleetCommsDoctrine", [...fleetIntegration.force.shipComms.entries()]
      .map(([id, state]) => `${id}:${state.connected ? "connected" : "autonomous"}:${state.doctrineBehavior ?? "networked"}`).join("|"));
    telemetryBridge.set("fleetPictureTracks", String(fleetIntegration.force.picture.size));
    const fleetLink11 = fleetIntegration.networkDiagnostics();
    telemetryBridge.set("fleetLink11Enabled", String(link16Input.checked));
    telemetryBridge.set("fleetLink11Ncs", fleetLink11.netControlStation ?? "");
    telemetryBridge.set("fleetLink11RollCalls", String(fleetLink11.rollCalls));
    telemetryBridge.set("fleetLink11Delivered", String(fleetLink11.delivered));
    telemetryBridge.set("fleetLink11WeaponAuthority", String(
      [...fleetIntegration.force.ships.values()].some((ship) =>
        [...ship.networkTracks.values()].some((track) => track.weaponQuality)),
    ));
    telemetryBridge.set("fleetAawAssignments", [...fleetIntegration.force.assignments.values()]
      .map((assignment) => `${assignment.id}:${assignment.shooterId}:${assignment.weapon}:${assignment.status}`)
      .join("|"));
    telemetryBridge.set("fleetEngagements", [...fleetIntegration.force.engagements.values()]
      .map((record) => `${record.targetId}:${record.status}:${record.weaponsCommitted}`)
      .join("|"));
    telemetryBridge.set("fleetLocalEngagements", [...fleetIntegration.force.ships.values()]
      .map((ship) => `${ship.id}:${ship.engagements.size}`).join("|"));
    telemetryBridge.set("fleetSamMagazines", [...fleetIntegration.force.ships.values()]
      .map((ship) => `${ship.id}:RIM=${ship.magazines.rounds.get("RIM-67") ?? 0},MR=${ship.magazines.rounds.get("SM-2MR") ?? 0},ER=${ship.magazines.rounds.get("SM-2ER") ?? 0}`)
      .join("|"));
    telemetryBridge.set("fleetLauncherPending", fleetIntegration.launcherDiagnostics()
      .map((runtime, index) => `${index}:${runtime.pending}`).join("|"));
    telemetryBridge.set("fleetPhysicalLaunches", interceptors
      .filter((interceptor) => !!interceptor.mesh.userData.launchShipId)
      .map((interceptor) => `${interceptor.mesh.userData.launchShipId}:${interceptor.mesh.userData.launcherLabel}:${interceptor.mesh.userData.launchPoint}:OFFSET=${Number(interceptor.mesh.userData.departureShipDistance ?? -1).toFixed(2)}`)
      .join("|"));
    telemetryBridge.set("fleetRecentPhysicalLaunches", fleetIntegration.recentPhysicalLaunches(120)
      .map((event) => `${event.shipId}:${event.launcherLabel}:${event.launchPoint}:${event.weapon}`)
      .join("|"));
    telemetryBridge.set("fleetElectronicWarfare", fleetIntegration.electronicWarfareDiagnostics()
      .map((state) => `${state.shipId}:ECM=${state.ecmEnabled ? 1 : 0},SRBOC=${state.decoyEnabled ? 1 : 0},R=${state.rounds},D=${state.activeDecoys}`)
      .join("|"));
    const fleetFlagshipId = fleetIntegration.flagshipId;
    const fleetCiwsEvents = fleetIntegration.ciwsDiagnostics();
    const fleetCiwsEnabled = fleetIntegration.isCiwsEnabled();
    const fleetCiwsCapabilities = new Map(
      fleetIntegration.ciwsCapabilityDiagnostics().map((entry) => [entry.shipId, entry]),
    );
    telemetryBridge.set("fleetCiws", [...fleetIntegration.force.ships.values()]
      .filter((ship) => ship.id !== fleetFlagshipId)
      .map((ship) => `${ship.id}:AUTO=${fleetCiwsEnabled ? 1 : 0},R=${ship.magazines.ciws},M=${fleetCiwsCapabilities.get(ship.id)?.physicalMounts ?? 0}/${fleetCiwsCapabilities.get(ship.id)?.declaredMounts ?? 0},E=${fleetCiwsEvents.filter((event) => event.shipId === ship.id).length}`)
      .join("|"));
    telemetryBridge.set("fleetDamage", [...fleetIntegration.force.ships.values()]
      .map((ship) => `${ship.id}:H=${ship.hullIntegrity.toFixed(0)},F=${ship.damageControl.fireIntensity.toFixed(0)},FL=${ship.damageControl.flooding.toFixed(0)},D=${[...ship.subsystemHealth.values()].filter((health) => health < 99.5).length},X=${[...ship.subsystemHealth.values()].filter((health) => health <= 5).length}`)
      .join("|"));
    telemetryBridge.set("fleetSurfaceAssignments", fleetIntegration.surfaceWarfareDiagnostics()
      .map((assignment) => `${assignment.id}:${assignment.shooterId}:${assignment.targetId}:${assignment.requestedWeapons}:${assignment.status}`)
      .join("|"));
  }
  if (activeShip.launcher.kind === "mk10") updateMk10Launchers(dt);
  else updateVlsCells(dt);
  updateExplosions(dt);
  combatPicture.drainEvents().forEach((event) => log(event));
  const activeInterceptors = interceptors.filter((i) => i.mesh.visible),
    pending = pendingLauncherRequests(),
    active = activeInterceptors.length + pending.length,
    assignments = new Map<DefenseTarget, number>();
  activeInterceptors.forEach((i) =>
    assignments.set(i.target, (assignments.get(i.target) ?? 0) + 1),
  );
  pending.forEach((request) =>
    assignments.set(request.target, (assignments.get(request.target) ?? 0) + 1),
  );
  const eligibleDefenseTracks = [...combatPicture.tracks.values()].filter(
    (t) => {
      const missile = defenseTargetForSource(t.sourceId);
      return (
        missile &&
        missile.phase !== "destroyed" &&
        t.altitudeKnown &&
        t.solutionQuality >= 0.45 &&
        t.age < 2.2 &&
        (assignments.get(missile) ?? 0) <
          defensiveShotRequirement(missile, t.quality)
      );
    },
  );
  const defenseTrackBySource = new Map(
      eligibleDefenseTracks.map((track) => [track.sourceId, track]),
    ),
    defenseObservations = eligibleDefenseTracks.map((track) =>
      adaptCombatTrack(track, defenseTargetForSource(track.sourceId)!),
    ),
    defensePlan = planDefenseEngagement({
      origin: defender.position,
      observations: defenseObservations,
      policy: {
        acceptedKinds: ["missile", "aircraft", "ship", "unknown"],
      },
      engagements,
      weapons: [
        { weapon: "RIM-165", rounds: rim165Ammo, envelope: weaponProfiles["RIM-165"] },
        { weapon: "RIM-67", rounds: ammo, envelope: weaponProfiles["RIM-67"] },
        { weapon: "SM-2MR", rounds: sm2Ammo, envelope: weaponProfiles["SM-2MR"] },
        { weapon: "SM-2ER", rounds: sm2erAmmo, envelope: weaponProfiles["SM-2ER"] },
      ],
      scoreObservation: (observation) => {
        const track = defenseTrackBySource.get(observation.id),
          target = track ? defenseTargetForSource(track.sourceId) : undefined;
        return track && target ? missileThreatScore(target, track) : -Infinity;
      },
    }),
    best = defensePlan
      ? defenseTrackBySource.get(defensePlan.observation.id)
      : undefined;
  const terminalSm2 = activeInterceptors
    .filter(
      (i) =>
        i.weapon.startsWith("SM-2") &&
        i.target.phase !== "destroyed" &&
        i.mesh.position.distanceTo(i.target.mesh.position) <
          weaponProfiles[i.weapon].terminalRange,
    )
    .sort(
      (a, b) =>
        a.mesh.position.distanceTo(a.target.mesh.position) -
        b.mesh.position.distanceTo(b.target.mesh.position),
    );
  scheduleIlluminators(terminalSm2, 0.05);
  updateShipStatus();
  logCombatPictureTransitions();
  const fleetOwner = getActiveFleetRadarOwner();
  const fleetTrack = fleetOwner && selectedFleetTrackId
    ? (fleetOwner.localTracks.get(selectedFleetTrackId) ?? fleetOwner.networkTracks.get(selectedFleetTrackId))
    : undefined;
  if (fleetOwner && fleetTrack) {
    const range = fleetOwner.position.distanceTo(fleetTrack.position);
    const profile = weaponProfiles[selectedWeapon];
    const inRange = range >= profile.minRange && range <= profile.maxRange;
    const fcReady = fleetTrack.source === "local-radar" && fleetTrack.weaponQuality;
    const envelopeState = !fcReady
      ? "NO 3D SOLUTION"
      : range < profile.minRange
        ? "INSIDE MIN RANGE / CIWS"
        : range > profile.maxRange
          ? "OUT OF ENVELOPE"
          : "IN RANGE";
    threatName.textContent = `TRACK ${fleetTrack.targetId.slice(-6).toUpperCase()} / ${fleetTrack.classification.toUpperCase()}`;
    threatRange.textContent = `${(range / worldUnitsPerKm).toFixed(1)} km`;
    threatAltitude.textContent = fcReady ? "3D FIRE CONTROL" : "2D / REMOTE TRACK";
    trackQuality.textContent = `TQ ${Math.round(fleetTrack.quality * 100)}% / ${fleetTrack.source.toUpperCase()}`;
    threatTti.textContent = `${Math.max(0, Math.round(range / Math.max(1, fleetTrack.velocity.length())))} s`;
    qualityFill.style.width = `${Math.round(fleetTrack.quality * 100)}%`;
    weaponEnvelope.textContent = `${selectedWeapon} / ${envelopeState}`;
    weaponEnvelope.className = fcReady && inRange ? "in-range" : "out-range";
  } else {
    const selected = missiles[selectedTargetId - 1],
      selectedTrack = combatPicture.trackForTarget(selectedTargetId);
    if (selected && selected.phase !== "destroyed") {
      const range = selected.mesh.position.distanceTo(defender.position),
        profile = weaponProfiles[selectedWeapon],
        inRange = range >= profile.minRange && range <= profile.maxRange,
        fireControl = !!selectedTrack?.altitudeKnown,
        solutionReady = (selectedTrack?.solutionQuality ?? 0) >= 0.45,
        envelopeState = !fireControl
          ? "NO 3D SOLUTION"
          : !solutionReady
            ? `FC BUILD ${Math.round((selectedTrack?.solutionQuality ?? 0) * 100)}%`
            : range < profile.minRange
              ? "INSIDE MIN RANGE / CIWS"
              : range > profile.maxRange
                ? "OUT OF ENVELOPE"
                : "IN RANGE";
      threatName.textContent = `TRACK ${selectedTrack ? String(selectedTrack.id).padStart(2, "0") : "--"} / ${selectedTrack?.classification === "classified" ? selected.threatType : (selectedTrack?.classification.toUpperCase() ?? "PENDING ID")}`;
      threatRange.textContent = `${(range / worldUnitsPerKm).toFixed(1)} km`;
      threatAltitude.textContent = selectedTrack
        ? fireControl
          ? `${Math.round(selectedTrack.altitudeEstimate)} m / +/-${Math.round(selectedTrack.altitudeUncertainty)} m`
          : "2D / ALTITUDE UNKNOWN"
        : "NO DATA";
      trackQuality.textContent = selectedTrack
        ? `TQ ${Math.round(selectedTrack.quality * 100)}% / FC ${Math.round(selectedTrack.solutionQuality * 100)}% ${selectedTrack.solutionTime.toFixed(1)}s / ${selectedTrack.sensorContributors.map((s) => s.replace("AN/", "")).join("+")}`
        : "NO DATA";
      threatTti.textContent = `${Math.max(0, Math.round(range / Math.max(1, selected.velocity.length())))} s`;
      qualityFill.style.width = `${Math.round((selectedTrack?.solutionQuality ?? 0) * 100)}%`;
      weaponEnvelope.textContent = `${selectedWeapon} / ${envelopeState}`;
      weaponEnvelope.className =
        fireControl && solutionReady && inRange ? "in-range" : "out-range";
    }
  }
  if (
    running &&
    autoFire &&
    !fleetModeEnabled &&
    elapsed > 2 &&
    elapsed >= nextSamLaunch &&
    active < maxSamChannels &&
    best &&
    defensePlan
  ) {
    const target = defenseTargetForSource(best.sourceId)!;
    selectedWeapon =
      target.threatType === "P-105 Sidestep" && rim165Ammo > 0
        ? "RIM-165"
        : defensePlan.weapon;
    if (queueInterceptorLaunch(target, selectedWeapon)) {
      nextSamLaunch = elapsed + 0.12;
      changeAmmo(selectedWeapon, -1);
    } else nextSamLaunch = elapsed + 1;
    weaponButton.textContent = `WEAPON: ${selectedWeapon}`;
  }
  interceptors.forEach((i) => {
    if (!i.mesh.visible) return;
    if (i.target.phase === "destroyed") {
      settleEngagement(i, "cancel");
      retireInterceptor(i);
      return;
    }
    const profile = weaponProfiles[i.weapon];
    i.age += dt;
    if (i.age >= profile.boost) separateBooster(i);
    const range = i.mesh.position.distanceTo(i.target.mesh.position),
      speed = Math.max(1, i.velocity.length()),
      expectedInterceptorSpeed = Math.max(speed, profile.maxSpeed * 0.58),
      timeToGo = Math.min(
        4,
        range / (expectedInterceptorSpeed + i.target.velocity.length()),
      ),
      terminal = range < profile.terminalRange,
      trackId = defenseSourceForTarget(i.target);
    i.commandPoint.addScaledVector(i.commandVelocity, dt);
    if (!terminal && elapsed >= i.nextDatalink) {
      const launchShipId = i.mesh.userData.launchShipId as string | undefined,
        launchShip = launchShipId ? fleetIntegration?.force.ships.get(launchShipId) : undefined,
        localTrack = launchShip?.localTracks.get(String(trackId)),
        track = launchShip ? undefined : combatPicture.trackForTarget(trackId),
        trackPosition = localTrack?.position ?? track?.position,
        trackVelocity = localTrack?.velocity ?? track?.velocity,
        trackQuality = localTrack?.quality ?? track?.quality ?? 0,
        trackAge = localTrack ? elapsed - localTrack.updatedAt : track?.age ?? Number.POSITIVE_INFINITY,
        altitudeKnown = localTrack ? true : !!track?.altitudeKnown;
      if (
        trackPosition && trackVelocity && altitudeKnown && trackAge < 2.2 && trackQuality > 0.08
      ) {
        const delay = 0.2 + (1 - trackQuality) * 0.85,
          solution = trackPosition
            .clone()
            .addScaledVector(trackVelocity, delay + timeToGo * 0.65);
        i.commandPoint.lerp(solution, 0.68);
        i.commandVelocity.lerp(trackVelocity, 0.6);
        i.datalinkValid = true;
        i.nextDatalink = elapsed + 0.38 + (1 - trackQuality) * 1.05;
      } else {
        i.datalinkValid = false;
        i.nextDatalink = elapsed + 0.55;
      }
    }
    if (terminal && i.weapon === "RIM-67" && !i.mesh.userData.seekerOn) {
      i.mesh.userData.seekerOn = true;
      i.mesh.userData.seekerOnAt = elapsed;
      i.mesh.userData.handoffError = i.commandPoint.distanceTo(
        i.target.mesh.position,
      );
      log(
        `RIM-67 SEEKER ON / TRACK ${trackId} / ${(range / worldUnitsPerKm).toFixed(1)} km / HANDOFF +/-${(i.mesh.userData.handoffError / worldUnitsPerKm).toFixed(2)} km`,
      );
    }
    const seekerReady =
      i.weapon === "RIM-67" &&
      i.mesh.userData.seekerOn &&
      elapsed - (i.mesh.userData.seekerOnAt ?? elapsed) >= 0.35;
    if (terminal && seekerReady && !i.mesh.userData.seekerAcquired) {
      const lookAngle = i.velocity
          .clone()
          .normalize()
          .angleTo(
            i.target.mesh.position.clone().sub(i.mesh.position).normalize(),
          ),
        fov = THREE.MathUtils.degToRad(32),
        rangeGain = THREE.MathUtils.clamp(
          1 - range / profile.terminalRange,
          0,
          1,
        ),
        handoffPenalty = THREE.MathUtils.clamp(
          (i.mesh.userData.handoffError ?? 0) / (profile.terminalRange * 0.35),
          0,
          0.28,
        ),
        localContacts = missiles.filter(
          (m) =>
            m.phase !== "destroyed" &&
            m !== i.target &&
            m.mesh.position.distanceTo(i.target.mesh.position) < 20,
        ).length,
        competitionPenalty = Math.min(0.24, localContacts * 0.06),
        seaClutterPenalty =
          i.target.mesh.position.y < 1.5 &&
          i.mesh.position.y - i.target.mesh.position.y > 4
            ? 0.12
            : 0,
        aspectAngle = i.target.velocity
          .clone()
          .normalize()
          .angleTo(
            i.mesh.position.clone().sub(i.target.mesh.position).normalize(),
          ),
        aspectRcs = i.target.rcs * (0.62 + 0.38 * Math.sin(aspectAngle)),
        acquisitionPk = THREE.MathUtils.clamp(
          0.58 +
            rangeGain * 0.3 +
            aspectRcs * 0.06 -
            (lookAngle / fov) * 0.18 -
            handoffPenalty -
            competitionPenalty -
            seaClutterPenalty,
          0.2,
          0.96,
        ),
        acquisitionRoll = deterministicProbabilityRoll(
          i.mesh.userData.launchSerial,
          defenseSourceSeed(trackId),
          Math.floor(i.age * 4),
          67,
        );
      if (lookAngle < fov && acquisitionRoll < acquisitionPk) {
        i.mesh.userData.seekerAcquired = true;
        i.mesh.userData.seekerConfidence = 0.35;
        log(
          `RIM-67 SEEKER CAPTURE / TRACK ${trackId} / FOV ${Math.round(THREE.MathUtils.radToDeg(lookAngle))} DEG / PK ${Math.round(acquisitionPk * 100)}% / RCS ${aspectRcs.toFixed(2)} / ${localContacts} COMPETING${seaClutterPenalty ? " / SEA CLUTTER" : ""}`,
        );
      }
    }
    if (terminal && i.weapon === "RIM-67" && i.mesh.userData.seekerAcquired) {
      const lineOfSight = i.target.mesh.position
          .clone()
          .sub(i.mesh.position)
          .normalize(),
        trackingAngle = i.velocity.clone().normalize().angleTo(lineOfSight),
        losRate = i.mesh.userData.lastSeekerLos
          ? i.mesh.userData.lastSeekerLos.angleTo(lineOfSight) /
            Math.max(dt, 0.001)
          : 0;
      i.mesh.userData.lastSeekerLos = lineOfSight.clone();
      const gimbalExceeded =
        trackingAngle > THREE.MathUtils.degToRad(45) ||
        losRate > THREE.MathUtils.degToRad(70);
      if (gimbalExceeded) {
        if (i.mesh.userData.seekerBreakAt === undefined)
          i.mesh.userData.seekerBreakAt = elapsed;
        if (elapsed - i.mesh.userData.seekerBreakAt > 0.65) {
          i.mesh.userData.seekerAcquired = false;
          i.mesh.userData.seekerCoastUntil = elapsed + 0.45;
          i.mesh.userData.seekerBreakAt = undefined;
          log(
            `RIM-67 SEEKER BREAK / TRACK ${trackId} / ${Math.round(THREE.MathUtils.radToDeg(trackingAngle))} DEG / RATE ${Math.round(THREE.MathUtils.radToDeg(losRate))} DPS`,
          );
        }
      } else i.mesh.userData.seekerBreakAt = undefined;
    }
    if (i.mesh.userData.seekerAcquired) {
      if (i.mesh.userData.seekerAimPoint)
        i.mesh.userData.seekerAimPoint.addScaledVector(i.target.velocity, dt);
      if (elapsed >= (i.mesh.userData.nextSeekerUpdate ?? 0)) {
        const noise = Math.min(
            2.2,
            range * (0.006 + (1 - i.target.rcs) * 0.004),
          ),
          seed = defenseSourceSeed(trackId) * 19.3 + Math.floor(elapsed * 8.3);
        i.mesh.userData.seekerAimPoint = i.target.mesh.position
          .clone()
          .add(
            new THREE.Vector3(
              Math.sin(seed) * noise,
              Math.cos(seed * 1.7) * noise * 0.35,
              Math.sin(seed * 2.1) * noise,
            ),
          );
        i.mesh.userData.seekerConfidence = Math.min(
          1,
          (i.mesh.userData.seekerConfidence ?? 0.35) + 0.12,
        );
        i.mesh.userData.nextSeekerUpdate = elapsed + 0.12;
      }
    }
    const seekerCoasting =
      i.weapon === "RIM-67" &&
      !i.mesh.userData.seekerAcquired &&
      elapsed < (i.mesh.userData.seekerCoastUntil ?? 0);
    if (seekerCoasting)
      i.mesh.userData.seekerConfidence = Math.max(
        0.12,
        (i.mesh.userData.seekerConfidence ?? 0.35) - dt * 0.9,
      );
    const nearestChaff = chaffClouds
        .filter(
          (c) =>
            c.age < 12 && c.position.distanceTo(i.target.mesh.position) < 18,
        )
        .sort((a, b) => b.rcs - a.rcs)[0],
      decoyProbability = nearestChaff
        ? nearestChaff.rcs / (nearestChaff.rcs + i.target.rcs)
        : 0,
      decoyCaptured =
        i.weapon.startsWith("SM-2") &&
        terminal &&
        !!nearestChaff &&
        deterministicProbabilityRoll(
          i.mesh.userData.launchSerial,
          defenseSourceSeed(trackId),
          Math.floor(elapsed * 2),
          2,
        ) < decoyProbability,
      ecmStrength =
        ecmEnabled && i.weapon.startsWith("SM-2")
          ? THREE.MathUtils.clamp(range / 320, 0, 0.65)
          : 0,
      ecmOffset = new THREE.Vector3(
        Math.sin(elapsed * 3.1 + defenseSourceSeed(trackId)) * ecmStrength * 4,
        Math.cos(elapsed * 2.7) * ecmStrength,
        Math.sin(elapsed * 2.3 + 1) * ecmStrength * 4,
      );
    i.mesh.userData.ecmStrength = ecmStrength;
    if (
      ecmEnabled &&
      i.weapon.startsWith("SM-2") &&
      terminal &&
      range < 90 &&
      !i.mesh.userData.burnThrough
    ) {
      i.mesh.userData.burnThrough = true;
      log(
        `${i.weapon} ECM BURN-THROUGH / TRACK ${trackId} / ${(range / worldUnitsPerKm).toFixed(1)} km`,
      );
    }
    if (decoyCaptured && !i.mesh.userData.decoyCaptured) {
      i.mesh.userData.decoyCaptured = true;
      log(
        `${i.weapon} DECOY CAPTURE / CHAFF RCS ${nearestChaff.rcs.toFixed(1)}`,
      );
    }
    if (!decoyCaptured) i.mesh.userData.decoyCaptured = false;
    const terminalHoming =
        terminal &&
        (i.weapon === "RIM-67"
          ? !!i.mesh.userData.seekerAcquired || seekerCoasting
          : i.weapon === "RIM-165"
            ? true
            : i.illuminated),
      terminalAim =
        i.weapon === "RIM-67" && i.mesh.userData.seekerAimPoint
          ? i.mesh.userData.seekerAimPoint
          : decoyCaptured && nearestChaff
            ? nearestChaff.position
            : i.target.mesh.position.clone().add(ecmOffset),
      seekerBlend =
        i.weapon === "RIM-67" ? (i.mesh.userData.seekerConfidence ?? 0.35) : 1,
      aim = terminalHoming
        ? i.commandPoint
            .clone()
            .lerp(
              terminalAim
                .clone()
                .addScaledVector(
                  decoyCaptured
                    ? (nearestChaff?.velocity ?? i.target.velocity)
                    : i.target.velocity,
                  i.weapon === "RIM-165"
                    ? Math.min(timeToGo * 0.65, 0.75)
                    : timeToGo * 0.8,
                ),
              seekerBlend,
            )
        : i.commandPoint.clone();
    const seaSkimmer =
        incomingProfiles[i.target.threatType].trajectory === "sea-skimmer",
      estimatedLaunchRange = Math.min(
        profile.maxRange,
        range + i.distanceTraveled,
      ),
      loftFactor = THREE.MathUtils.clamp(
        (estimatedLaunchRange - profile.terminalRange) /
          Math.max(1, profile.maxRange - profile.terminalRange),
        0,
        1,
      );
    if (seaSkimmer) {
      // Against sea skimmers, clear the launcher and pitch toward a shallow forward corridor.
      // Low-altitude threats use a forward corridor instead of an energy-saving loft.
      const launchClearance = THREE.MathUtils.smoothstep(
        i.age,
        0,
        Math.min(0.65, profile.boost * 0.14),
      );
      const lowAltitudeCorridor =
        i.target.mesh.position.y +
        THREE.MathUtils.lerp(3.2, 1.8, launchClearance) +
        loftFactor * 0.5;
      if (range > 28) {
        aim.y = lowAltitudeCorridor;
      } else {
        const directBlend = THREE.MathUtils.smoothstep(range, 10, 28);
        aim.y = THREE.MathUtils.lerp(i.target.mesh.position.y, lowAltitudeCorridor, directBlend);
      }
      if (!i.mesh.userData.trajectoryProfileLogged) {
        i.mesh.userData.trajectoryProfileLogged = true;
        log(
          `${i.weapon} SEA-SKIMMER FORWARD INTERCEPT / ${i.target.threatType} / CRUISE ALT ${Math.round(lowAltitudeCorridor * SENSOR_ALTITUDE_METERS_PER_UNIT)} m`,
        );
      }
    } else if (i.age < profile.boost)
      aim.y = Math.max(aim.y, 20 + loftFactor * 28);
    else if (!terminal) aim.y += Math.min(34, range * 0.16);
    const guidanceDirection = aim.sub(i.mesh.position).normalize(),
      verticalDirection = i.mesh.userData.verticalDirection as
        THREE.Vector3 | undefined,
      verticalBlend = i.mesh.userData.vlsLaunch
        ? THREE.MathUtils.smoothstep(
            i.age,
            i.weapon === "RIM-165" ? 0.04 : seaSkimmer ? 0.06 : 0.78,
            i.weapon === "RIM-165" ? 0.28 : seaSkimmer ? 0.24 : 1.85,
          )
        : 1,
      desired = verticalDirection
        ? verticalDirection
            .clone()
            .lerp(guidanceDirection, verticalBlend)
            .normalize()
        : guidanceDirection,
      current = i.velocity.clone().normalize(),
      turnSign = current.clone().cross(desired).y,
      angle = current.angleTo(desired),
      boosterSeparated = !!i.mesh.userData.boosterSeparated,
      massFactor = boosterSeparated ? 1 : i.weapon === "RIM-165" ? 0.96 : 0.68,
      boostTurnFactor = i.weapon === "RIM-165" ? 22 : seaSkimmer ? 14 : 0.62,
      turnLimit =
        profile.turnRate *
        dt *
        (terminal ? (i.weapon === "RIM-165" ? 3.2 : 2.2) : i.age < profile.boost ? boostTurnFactor : 1) *
        massFactor,
      turnDemand = THREE.MathUtils.clamp(
        angle / Math.max(0.001, turnLimit),
        0,
        1,
      ),
      blend = angle > 0 ? Math.min(1, turnLimit / angle) : 1,
      direction = current.lerp(desired, blend).normalize(),
      rangeFraction = Math.min(1, i.distanceTraveled / profile.maxRange),
      commandedSpeed = profile.maxSpeed * (1 - rangeFraction * 0.1),
      dragLoss = (0.18 + 0.72 * turnDemand) * (terminal ? 1.15 : 1) * (i.weapon === "RIM-165" ? 0.45 : 1) * dt,
      nextSpeed = Math.max(
        profile.maxSpeed * 0.28,
        Math.min(
          commandedSpeed,
          speed + profile.acceleration * massFactor * dt,
        ) - dragLoss,
      ),
      previousPosition = i.mesh.position.clone();
    i.mesh.userData.energy = Math.max(
      0,
      (i.mesh.userData.energy ?? 1) - dragLoss * 0.028,
    );
    i.velocity.copy(direction.multiplyScalar(nextSpeed));
    if (i.weapon === "RIM-165") {
      const targetJinking = Boolean(i.target.mesh.userData.rcsJinkActive);
      const rcsRes = speculativeRuntime.updateRim165Rcs(
        i.mesh,
        desired,
        current,
        i.age,
        targetJinking,
        elapsed,
        dt,
      );
      if (rcsRes.rcsActive) {
        i.velocity.addScaledVector(rcsRes.lateralDivert, dt * 2.2);
      }
      // Zero-Effort-Miss (ZEM) Hit-to-Kill PIF-PAF endgame divert inside 36u
      if (range < 36) {
        const closingTtg = THREE.MathUtils.clamp(range / (nextSpeed + i.target.velocity.length() + 1), 0, 0.25);
        const zemTarget = i.target.mesh.position.clone().addScaledVector(i.target.velocity, closingTtg);
        const zemDir = zemTarget.sub(i.mesh.position).normalize();
        const zemSpeed = Math.max(nextSpeed, profile.maxSpeed * 1.18);
        i.velocity.lerp(zemDir.multiplyScalar(zemSpeed), Math.min(1, dt * 11));
      }
    }
    i.mesh.position.addScaledVector(i.velocity, dt);
    i.distanceTraveled += nextSpeed * dt;
    i.mesh.userData.maxAltitude = Math.max(
      i.mesh.userData.maxAltitude ?? i.mesh.position.y,
      i.mesh.position.y,
    );
    telemetryBridge.set("interceptorMaxAltitude", (
      i.mesh.userData.maxAltitude as number
    ).toFixed(2));
    telemetryBridge.set("interceptorTrajectory", seaSkimmer
      ? "low-altitude"
      : "high-altitude");
    const targetBank = THREE.MathUtils.clamp(turnSign * 12, -0.7, 0.7),
      attitudeBank = THREE.MathUtils.lerp(
        i.mesh.userData.flightBank ?? 0,
        targetBank,
        Math.min(1, dt * 2.8),
      );
    i.mesh.userData.flightBank = attitudeBank;
    setMissileAttitude(i.mesh, direction, "+Y", attitudeBank);
    const closestPoint = new THREE.Vector3();
    new THREE.Line3(previousPosition, i.mesh.position).closestPointToPoint(
      i.target.mesh.position,
      true,
      closestPoint,
    );
    const postRange = i.mesh.position.distanceTo(i.target.mesh.position),
      interceptDistance = Math.min(
        range,
        postRange,
        closestPoint.distanceTo(i.target.mesh.position),
      );
    if (i.history[i.history.length - 1].distanceTo(i.mesh.position) > 2.2) {
      i.history.push(i.mesh.position.clone());
      if (i.history.length > 140) i.history.shift();
      i.guidancePath.geometry.dispose();
      i.guidancePath.geometry = new THREE.BufferGeometry().setFromPoints(
        i.history,
      );
    }
    const needsIllumination = i.weapon.startsWith("SM-2") && terminal,
      seekerConfidence = Math.round(
        (i.mesh.userData.seekerConfidence ?? 0) * 100,
      );
    if (needsIllumination) {
      if (i.illuminated) i.mesh.userData.illuminationLostAt = undefined;
      else if (i.mesh.userData.illuminationLostAt === undefined)
        i.mesh.userData.illuminationLostAt = elapsed;
      if (
        typeof i.mesh.userData.illuminationLostAt === "number" &&
        elapsed - i.mesh.userData.illuminationLostAt > 2.5
      ) {
        settleEngagement(i, "miss");
        retireInterceptor(i);
        log(
          `${i.weapon} MISS / ${activeShip.subsystemLabels.fireControl} ILLUMINATION LOST`,
        );
        return;
      }
    }
    phaseEl.textContent =
      i.age < profile.boost
        ? seaSkimmer
          ? "BOOST / LOW-ALTITUDE PROGRAM TURN"
          : "BOOST / LOFT CLIMB"
        : needsIllumination
          ? i.illuminated
            ? `TERMINAL / ${activeShip.subsystemLabels.fireControl} ILLUMINATION`
            : "TERMINAL / COASTING WITHOUT ILLUMINATION"
          : terminal
            ? i.mesh.userData.seekerAcquired
              ? `TERMINAL / ACTIVE SEEKER ${seekerConfidence}%`
              : seekerCoasting
                ? `TERMINAL / TRACK MEMORY ${seekerConfidence}%`
                : seekerReady
                  ? "TERMINAL / SEEKER SEARCH"
                  : "TERMINAL / SEEKER WARMUP"
            : i.datalinkValid
              ? "MIDCOURSE / DATALINK UPDATE"
              : "MIDCOURSE / INERTIAL COAST";
    if (
      terminal &&
      i.weapon === "RIM-67" &&
      !i.mesh.userData.seekerAcquired &&
      !seekerCoasting &&
      elapsed - (i.mesh.userData.seekerOnAt ?? elapsed) > 3.2
    ) {
      settleEngagement(i, "miss");
      retireInterceptor(i);
      log(`RIM-67 MISS / SEEKER NO CAPTURE / TRACK ${trackId}`);
      return;
    }
    // R09: Roll deterministic seeker-failure once per interceptor during terminal phase.
    if (terminal && !i.mesh.userData.seekerFailureRolled) {
      i.mesh.userData.seekerFailureRolled = true;
      const seekerFail = failureRuntime.rollInstantFailure(
        String(i.mesh.userData.launchShipId ?? activeShip.hullNumber),
        "seeker-failure",
        elapsed,
        `${i.weapon} #${trackId}`,
      );
      if (seekerFail) {
        i.datalinkValid = false;
        i.mesh.userData.seekerAcquired = false;
        log(`FAILURE / ${seekerFail.detail}`);
        settleEngagement(i, "miss");
        retireInterceptor(i);
        return;
      }
    }
    if (interceptDistance < (i.weapon === "RIM-165" ? 4.4 : 2.5)) {
      const id = defenseSourceForTarget(i.target),
        launchShipId = i.mesh.userData.launchShipId as string | undefined,
        rawTrackQuality = launchShipId
          ? fleetIntegration?.force.ships.get(launchShipId)?.localTracks.get(String(id))?.quality ?? 0.1
          : combatPicture.trackForTarget(id)?.quality ?? 0.1,
        dustPenalty = speculativeRuntime.radarDegradationFor(i.target.mesh.position, elapsed),
        trackQualityValue = Math.max(0.08, rawTrackQuality - (i.weapon === "RIM-165" ? dustPenalty * 0.25 : dustPenalty)),
        guidanceQuality =
          i.weapon === "RIM-67"
            ? i.mesh.userData.seekerAcquired
              ? Math.max(0.62, trackQualityValue)
              : 0.15
            : i.weapon === "RIM-165"
              ? Math.max(0.78, trackQualityValue)
              : i.illuminated
                ? Math.max(0.55, trackQualityValue)
                : trackQualityValue,
        targetRcsCfg = i.target.threatType && incomingProfiles[i.target.threatType]?.rcsManeuver,
        rcsEvasionPenalty =
          targetRcsCfg &&
          Boolean(i.target.mesh.userData.rcsJinkActive) &&
          i.weapon !== "RIM-165"
            ? targetRcsCfg.pkPenaltyVsAeroSam
            : 0,
        saturation = allDefenseTargets().filter(
          (m) =>
            m.phase !== "destroyed" &&
            m.mesh.position.distanceTo(i.target.mesh.position) < 35,
        ).length,
        illuminationPenalty = needsIllumination && !i.illuminated ? 0.34 : 0,
        relativeClosing = i.velocity.clone().sub(i.target.velocity),
        lineToTarget = i.target.mesh.position
          .clone()
          .sub(i.mesh.position)
          .normalize(),
        approachCos = relativeClosing.normalize().dot(lineToTarget),
        geometryFactor = i.weapon === "RIM-165" ? 0.88 + 0.12 * Math.max(0, approachCos) : 0.55 + 0.45 * Math.max(0, approachCos),
        energyFactor = 0.86 + 0.14 * (i.mesh.userData.energy ?? 1);
      const pk = Math.max(
        0.08,
        Math.min(
          i.weapon === "RIM-165" ? 0.94 : 0.88,
          (0.48 +
            guidanceQuality * 0.42 -
            saturation * 0.07 +
            (i.weapon === "RIM-165" ? 0.16 : i.weapon === "SM-2MR" ? 0.06 : 0) -
            illuminationPenalty -
            rcsEvasionPenalty) *
            geometryFactor *
            energyFactor,
        ),
      );
      const roll = deterministicProbabilityRoll(
        i.mesh.userData.launchSerial,
        defenseSourceSeed(id),
        i.age,
        i.weapon === "RIM-67" ? 67 : i.weapon === "SM-2MR" ? 2 : i.weapon === "RIM-165" ? 165 : 3,
      );
      retireInterceptor(i);
      if (roll < pk) {
        if (i.weapon === "RIM-165") speculativeRuntime.recordRim165Intercept();
        settleEngagement(i, "hit");
        const destroyed = resolveAirDefenseHit(
          i.target,
          i.weapon === "RIM-165" ? 100 : i.weapon === "RIM-67" ? 74 : 66,
        );
        if (destroyed) {
          i.target.phase = "destroyed";
          if (i.target.entity?.kind !== "aircraft") {
            i.target.mesh.visible = false;
            destroyMissileVisual(i.target, "intercept");
          }
        } else {
          i.target.phase = "inbound";
          createExplosion(i.target.mesh.position.clone());
        }
        phaseEl.textContent = "TERMINAL INTERCEPT";
        log(
          `${i.weapon} INTERCEPT / ${(i.distanceTraveled / worldUnitsPerKm).toFixed(1)} km / PK ${(pk * 100).toFixed(0)}% / GEOM ${(geometryFactor * 100).toFixed(0)}%${needsIllumination ? " / ILLUMINATED" : ""}`,
        );
      } else {
        settleEngagement(i, "miss");
        log(
          `${i.weapon} MISS / PK ${(pk * 100).toFixed(0)}% / GEOM ${(geometryFactor * 100).toFixed(0)}%${illuminationPenalty ? " / NO ILLUMINATOR" : ""}`,
        );
      }
      return;
    }
    if (terminal) {
      const closestEver = Math.min(
          i.mesh.userData.closestApproach ?? Infinity,
          interceptDistance,
        ),
        previousRange = i.mesh.userData.previousTargetRange ?? Infinity;
      i.mesh.userData.closestApproach = closestEver;
      i.mesh.userData.previousTargetRange = postRange;
      if (postRange > previousRange + 0.15 && closestEver < 8) {
        settleEngagement(i, "miss");
        retireInterceptor(i);
        log(
          `${i.weapon} MISS / CPA ${(closestEver / worldUnitsPerKm).toFixed(2)} km`,
        );
        return;
      }
    }
    if (i.distanceTraveled > profile.maxRange) {
      settleEngagement(i, "miss");
      retireInterceptor(i);
      log(
        `${i.weapon} MISS / RANGE EXHAUSTED ${(i.distanceTraveled / worldUnitsPerKm).toFixed(1)} km`,
      );
      return;
    }
  });
  const launchSystemIdle =
    activeShip.launcher.kind === "mk10"
      ? mk10Launchers.every(
          (launcher) =>
            launcher.phase === "ready" || launcherHealth(launcher) <= 0.05,
        )
      : vlsCells.every(
          (cell) =>
            !cell.pending &&
            cell.phase !== "opening" &&
            cell.phase !== "launching" &&
            cell.phase !== "closing",
        );
  // S06: Do not declare premature victory while scenario runtime has pending/deferred threat waves or active duration.
  const hasPendingScenarioWaves = Boolean(
    activeCompiledScenario?.threatWaves.some((wave) =>
      !spawnedScenarioWaveIds.has(wave.id) &&
      (!wave.deferred || (activeScenarioDocument?.triggers ?? []).some((tr) =>
        tr.enabled !== false && tr.actions.some((a) => a.type === "activate-threat-wave" && a.waveId === wave.id)))),
  );
  const scenarioStillActive = Boolean(activeScenarioRuntime && !activeScenarioRuntime.snapshot().ended);
  if (
    !missionEnded &&
    !hasPendingScenarioWaves &&
    !scenarioStillActive &&
    missiles.length > 0 &&
    missiles.every((m) => m.phase === "destroyed") &&
    hullIntegrity > 0 &&
    launchSystemIdle &&
    surfaceLaunchQueue.length === 0 &&
    surfaceStrikeMissiles.every((m) => m.phase === "destroyed") &&
    (!airCombat.enabled || !airCombat.hasActiveCombat())
  ) {
    interceptors.forEach((i) => retireInterceptor(i));
    updateShipStatus();
    if (!enemyPlatform) finishMission(true);
    else if (enemyPlatform.destroyed)
      finishMission(
        true,
        `SURFACE ACTION WON / ${enemyPlatform.definition.name} DISABLED`,
      );
    else if (enemyPlatform.casualties.length > 0) {
      phaseEl.textContent = "DAMAGE ASSESSMENT";
    } else if (platformFirePlan && !platformFirePlan.completed) {
      phaseEl.textContent = platformFirePlan.assessmentPending
        ? "OPFOR BATTLE DAMAGE ASSESSMENT"
        : "OPFOR FIRE PLAN ACTIVE";
    } else if (
      surfaceStrikeAmmo === 0 ||
      !shipSurfaceHardpoints(defender).some(
        (hardpoint) => surfaceHardpointState.get(hardpoint.id) === "ready",
      )
    )
      finishMission(
        false,
        `SURFACE STRIKE FAILED / ${enemyPlatform.definition.name} SURVIVED`,
      );
  }
}
function cancelPendingPlatformLaunch(missile: Missile, reason: string) {
  const launch = missile.platformLaunch;
  if (!launch || launch.released || missile.phase === "destroyed") return false;
  missile.phase = "destroyed";
  missile.mesh.visible = false;
  missile.path.visible = false;
  missile.mesh.userData.seekerLine.visible = false;
  missile.mesh.userData.seekerFov.visible = false;
  launch.reservation.platform.hardpointState.set(
    launch.reservation.hardpoint.id,
    "canceled",
  );
  log(
    `${launch.reservation.platform.definition.name} LAUNCH ABORT / ${launch.reservation.hardpoint.id.toUpperCase()} / ${reason}`,
  );
  return true;
}

function cancelPlatformLaunchesAgainstDisabledShip() {
  return missiles.reduce(
    (count, missile) =>
      count + Number(cancelPendingPlatformLaunch(missile, "TARGET DISABLED")),
    0,
  );
}

function initializePlatformWaveArrivalPlan(missile: Missile) {
  const launch = missile.platformLaunch,
    wave = launch?.reservation.firePlanWave;
  if (!launch || wave === undefined || launch.plannedArrivalAt !== null) return;
  const platform = launch.reservation.platform,
    doctrine = launch.reservation.weaponSlot.salvoDoctrine,
    track = platform.targetTrack;
  if (!doctrine || !track.valid || track.source !== "radar") return;
  const waveMissiles = missiles
      .filter(
        (candidate) =>
          candidate.platformLaunch?.reservation.platform === platform &&
          candidate.platformLaunch.reservation.firePlanWave === wave,
      )
      .sort(
        (a, b) =>
          (a.platformLaunch?.reservation.firePlanOrdinal ?? 0) -
          (b.platformLaunch?.reservation.firePlanOrdinal ?? 0),
      ),
    observedRange = platform.model.position.distanceTo(track.position),
    finalReleaseAt =
      elapsed +
      Math.max(0, waveMissiles.length - 1) * launch.reservation.releaseInterval,
    commonArrivalAt =
      finalReleaseAt +
      observedRange /
        Math.max(0.1, incomingProfiles[missile.threatType].cruiseSpeed);
  for (const [ordinal, waveMissile] of waveMissiles.entries()) {
    const waveLaunch = waveMissile.platformLaunch;
    if (!waveLaunch) continue;
    waveLaunch.plannedArrivalAt =
      commonArrivalAt +
      (waveMissiles.length > 1
        ? (ordinal / (waveMissiles.length - 1)) * doctrine.arrivalWindow
        : 0);
  }
  log(
    `${platform.definition.name} SALVO TIMING / WAVE ${wave} / ${waveMissiles.length} WEAPONS / ARRIVAL WINDOW ${doctrine.arrivalWindow.toFixed(1)}s / TRACK RANGE ${(observedRange / worldUnitsPerKm).toFixed(1)} km`,
  );
}

function updateIncomingMissile(m: Missile, dt: number) {
  if (m.entity) return;
  if (m.phase === "destroyed") {
    m.mesh.userData.seekerLine.visible = false;
    m.mesh.userData.seekerFov.visible = false;
    if (missiles.indexOf(m) + 1 === selectedTargetId) {
      telemetryBridge.set("selectedThreatPhase", "destroyed");
      telemetryBridge.set("platformDatalink", m.platformLaunch?.terminalSeekerAcquired
        ? "terminal-autonomous"
        : m.platformLaunch
          ? "lost"
          : "airborne");
    }
    return;
  }
  const pendingPlatformLaunch = m.platformLaunch;
  if (pendingPlatformLaunch && !pendingPlatformLaunch.released) {
    const platform = pendingPlatformLaunch.reservation.platform,
      weaponSlot = pendingPlatformLaunch.reservation.weaponSlot,
      launcherHealth =
        (platform.subsystemHealth.get(weaponSlot.id) ?? 100) / 100,
      fireControlHealth =
        (platform.subsystemHealth.get(weaponSlot.fireControlSensorId) ?? 100) /
        100,
      targeting = platformTargetingSolution(platform, weaponSlot),
      trackQuality = platform.targetTrack.valid
        ? platform.targetTrack.quality
        : 0,
      trackAge = platform.weaponTrackAge.get(weaponSlot.id) ?? 0,
      effectiveTrackQuality =
        trackQuality * THREE.MathUtils.lerp(0.55, 1, fireControlHealth),
      requiredAge = targeting.requiredAge,
      fireControlReady =
        targeting.qualified &&
        effectiveTrackQuality >= targeting.minimumTrackQuality &&
        trackAge >= requiredAge,
      salvoCommitted = platform.slots.weaponHardpoints.some(
        (hardpoint) =>
          hardpoint.slotId === weaponSlot.id &&
          platform.hardpointState.get(hardpoint.id) === "fired",
      );
    if (platform.destroyed) {
      cancelPendingPlatformLaunch(m, "PLATFORM DISABLED");
      return;
    }
    if (launcherHealth <= 0.05) {
      cancelPendingPlatformLaunch(m, "STRIKE LAUNCHER DISABLED");
      return;
    }
    if (fireControlHealth <= 0.05) {
      cancelPendingPlatformLaunch(m, "FIRE CONTROL DISABLED");
      return;
    }
    if (fireControlReady) {
      m.mesh.userData.platformTrackLostAt = undefined;
    } else if (salvoCommitted) {
      if (m.mesh.userData.platformTrackLostAt === undefined)
        m.mesh.userData.platformTrackLostAt = elapsed;
      if (
        elapsed - m.mesh.userData.platformTrackLostAt >=
        weaponSlot.postCommitTrackLossAbort
      ) {
        cancelPendingPlatformLaunch(m, "FIRE CONTROL TRACK LOST");
        return;
      }
    }
    if (elapsed >= m.launchAt) {
      const earlierReservationPending = missiles.some((candidate) => {
        const launch = candidate.platformLaunch;
        return (
          launch &&
          launch !== pendingPlatformLaunch &&
          !launch.released &&
          launch.reservation.platform === platform &&
          launch.reservation.weaponSlot.id ===
            pendingPlatformLaunch.reservation.weaponSlot.id &&
          launch.reservation.launchAt <
            pendingPlatformLaunch.reservation.launchAt &&
          candidate.phase !== "destroyed"
        );
      });
      if (earlierReservationPending) {
        m.launchAt = elapsed + 0.05;
        m.mesh.visible = false;
        m.path.visible = false;
        m.mesh.userData.seekerLine.visible = false;
        return;
      }
      if (
        !targeting.qualified ||
        effectiveTrackQuality < targeting.minimumTrackQuality ||
        trackAge < requiredAge
      ) {
        if (!m.mesh.userData.platformTrackHoldLogged) {
          m.mesh.userData.platformTrackHoldLogged = true;
          log(
            `${platform.definition.name} TRACK BUILD / ${weaponSlot.displayName} / ${targeting.passive ? "PASSIVE CUE" : "RADAR"} TQ ${Math.round(trackQuality * 100)}% / AGE ${trackAge.toFixed(1)}/${requiredAge.toFixed(1)}s`,
          );
        }
        m.launchAt = elapsed + 0.25;
        m.mesh.visible = false;
        m.path.visible = false;
        m.mesh.userData.seekerLine.visible = false;
        return;
      }
      if (!platform.weaponTrackReadyLogged.has(weaponSlot.id)) {
        platform.weaponTrackReadyLogged.add(weaponSlot.id);
        log(
          `${platform.definition.name} ${targeting.passive ? "PASSIVE TARGETING READY" : "FIRE CONTROL READY"} / ${weaponSlot.displayName} / TQ ${Math.round(trackQuality * 100)}% / TRACK AGE ${trackAge.toFixed(1)}s`,
        );
      }
      const nextRelease =
        platform.weaponSlotNextRelease.get(weaponSlot.id) ?? 0;
      if (elapsed + 1e-6 < nextRelease) {
        m.launchAt = nextRelease;
        m.mesh.visible = false;
        m.path.visible = false;
        m.mesh.userData.seekerLine.visible = false;
        return;
      }
    }
  }
  if (elapsed < m.launchAt) {
    m.mesh.visible = false;
    m.path.visible = false;
    m.mesh.userData.seekerLine.visible = false;
    return;
  }
  m.mesh.visible = true;
  m.path.visible = true;
  m.age += dt;
  const platformLaunch = m.platformLaunch;
  if (platformLaunch && !platformLaunch.released) {
    initializePlatformWaveArrivalPlan(m);
    platformLaunch.released = true;
    platformLaunch.releasedAt = elapsed;
    const platformTrack = platformLaunch.reservation.platform.targetTrack;
    if (platformTrack.valid) {
      platformLaunch.commandPoint
        .copy(platformTrack.position)
        .addScaledVector(
          platformTrack.velocity,
          platformLaunch.reservation.weaponSlot.datalinkLatency,
        );
      platformLaunch.commandVelocity.copy(platformTrack.velocity);
      platformLaunch.datalinkValid = true;
    }
    platformLaunch.nextDatalink = elapsed;
    releasePlatformHardpoint(platformLaunch.reservation);
    createVlsLaunchEffect(
      m.mesh.position,
      reservationDirection(platformLaunch.reservation),
      "bazalt-canister",
    );
    platformLaunch.reservation.platform.model.userData.platformLaunchEffects =
      Number(
        platformLaunch.reservation.platform.model.userData
          .platformLaunchEffects ?? 0,
      ) + 1;
    platformLaunch.reservation.platform.weaponSlotNextRelease.set(
      platformLaunch.reservation.weaponSlot.id,
      elapsed + platformLaunch.reservation.releaseInterval,
    );
    m.mesh.userData.platformDeparturePhase = "TUBE EXIT";
    log(
      `${platformLaunch.reservation.platform.definition.name} / ${platformLaunch.reservation.hardpoint.id.toUpperCase()} / ${m.threatType} CANISTER LAUNCH`,
    );
  }
  if (platformLaunch)
    platformLaunch.commandPoint.addScaledVector(
      platformLaunch.commandVelocity,
      dt,
    );
  const departure = platformLaunch
    ? platformDepartureSolution(
        platformLaunch.reservation,
        m.age,
        m.mesh.position,
        platformLaunch.commandPoint,
        incomingProfiles[m.threatType].cruiseAltitude,
        incomingProfiles[m.threatType].cruiseSpeed,
      )
    : null;
  if (platformLaunch && departure) {
    m.phase = "boost";
    m.velocity.copy(departure.direction.multiplyScalar(departure.speed));
    m.mesh.position.addScaledVector(m.velocity, dt);
    m.bank = THREE.MathUtils.lerp(m.bank, 0, Math.min(1, dt * 4));
    setMissileAttitude(m.mesh, m.velocity, "-Z", m.bank);
    m.mesh.userData.seaMistActive = false;
    m.mesh.userData.platformDeparturePhase = departure.phase;
    m.mesh.userData.seekerState = "SHIP GUIDED / BOOST";
    if (
      m.history.length === 0 ||
      m.mesh.position.distanceTo(m.history[m.history.length - 1]) > 1.2
    ) {
      m.history.push(m.mesh.position.clone());
      m.path.geometry.dispose();
      m.path.geometry = new THREE.BufferGeometry().setFromPoints(m.history);
    }
    if (missiles.indexOf(m) + 1 === selectedTargetId) {
      telemetryBridge.set("selectedThreatKind", m.threatType);
      telemetryBridge.set("selectedThreatPhase", m.phase);
      telemetryBridge.set("selectedThreatAltitude", m.mesh.position.y.toFixed(3));
      telemetryBridge.set("selectedThreatRange", m.mesh.position
        .distanceTo(defender.position)
        .toFixed(2));
      telemetryBridge.set("platformDeparturePhase", String(
        m.mesh.userData.platformDeparturePhase,
      ));
      telemetryBridge.set("platformLaunchSlot", platformLaunch.reservation.hardpoint.id);
    }
    return;
  }
  if (platformLaunch && !platformLaunch.takeoverLogged) {
    platformLaunch.takeoverLogged = true;
    m.mesh.userData.platformDeparturePhase = "MIDCOURSE TAKEOVER";
    log(
      `${m.threatType} MIDCOURSE GUIDANCE TAKEOVER / ${platformLaunch.reservation.platform.definition.name}`,
    );
  }
  if (
    platformLaunch &&
    !platformLaunch.terminalSeekerAcquired &&
    elapsed >= platformLaunch.nextDatalink
  ) {
    const platform = platformLaunch.reservation.platform,
      slot = platformLaunch.reservation.weaponSlot,
      track = platform.targetTrack,
      updateValid =
        !platform.destroyed &&
        track.valid &&
        track.quality >= slot.datalinkMinimumQuality;
    if (updateValid) {
      const solution = track.position
        .clone()
        .addScaledVector(track.velocity, slot.datalinkLatency);
      platformLaunch.commandPoint.lerp(solution, 0.78);
      platformLaunch.commandVelocity.lerp(track.velocity, 0.7);
      if (
        !platformLaunch.datalinkValid ||
        platformLaunch.lastDatalinkQuality < 0 ||
        Math.abs(track.quality - platformLaunch.lastDatalinkQuality) >= 0.12
      )
        log(
          `${m.threatType} PLATFORM DATALINK UPDATE / ${platform.definition.name} / TQ ${Math.round(track.quality * 100)}% / UNC ${(track.uncertainty / worldUnitsPerKm).toFixed(1)} km`,
        );
      platformLaunch.datalinkValid = true;
      platformLaunch.lastDatalinkQuality = track.quality;
    } else if (platformLaunch.datalinkValid) {
      platformLaunch.datalinkValid = false;
      log(
        `${m.threatType} PLATFORM DATALINK LOST / ${platform.definition.name} / INERTIAL COAST`,
      );
    }
    platformLaunch.nextDatalink = elapsed + slot.datalinkUpdateInterval;
  }
  const range = m.mesh.position.distanceTo(defender.position),
    profile = incomingProfiles[m.threatType],
    guidanceRange =
      platformLaunch && !platformLaunch.terminalSeekerAcquired
        ? m.mesh.position.distanceTo(platformLaunch.commandPoint)
        : range,
    terminalFactor = THREE.MathUtils.clamp(
      (profile.terminalAt - guidanceRange) / (profile.terminalAt * 0.72),
      0,
      1,
    ),
    altitudeFactor = profile.terminalDescentAt
      ? THREE.MathUtils.clamp(
          (profile.terminalDescentAt - guidanceRange) /
            Math.max(1, profile.terminalDescentAt - 6),
          0,
          1,
        )
      : terminalFactor;
  m.phase =
    guidanceRange < profile.terminalAt
      ? "terminal"
      : guidanceRange < profile.terminalAt * 1.9
        ? "midcourse"
        : "inbound";
  if (
    platformLaunch &&
    m.phase === "terminal" &&
    m.mesh.userData.platformTerminalEnteredAt === undefined
  )
    m.mesh.userData.platformTerminalEnteredAt = elapsed;
  if (
    chaffEnabled &&
    m.phase === "terminal" &&
    !m.mesh.userData.chaffDeployed &&
    range < profile.terminalAt * 0.72
  )
    deployChaff(m);
  if (m.phase === "terminal" && !m.mesh.userData.seekerOn) {
    m.mesh.userData.seekerOn = true;
    log(
      `${m.threatType} ACTIVE SEEKER SEARCH / NAV ${(guidanceRange / worldUnitsPerKm).toFixed(1)} km`,
    );
    if (m.mesh.userData.terminalAttackMode !== "standard")
      log(
        `${m.threatType} TERMINAL PROFILE / ${String(m.mesh.userData.terminalAttackMode).toUpperCase()}`,
      );
  }
  if (
    platformLaunch &&
    m.mesh.userData.seekerOn &&
    !platformLaunch.terminalSeekerAcquired
  ) {
    const targetDirection = defender.position
        .clone()
        .sub(m.mesh.position)
        .normalize(),
      offBoresight = m.velocity.clone().normalize().angleTo(targetDirection),
      fieldOfView = THREE.MathUtils.degToRad(
        profile.seekerFieldOfViewDeg ?? 55,
      ),
      acquisitionRange =
        profile.terminalAt * (profile.seekerAcquisitionRangeFactor ?? 1.1);
    if (range <= acquisitionRange && offBoresight <= fieldOfView / 2) {
      platformLaunch.terminalSeekerAcquired = true;
      m.mesh.userData.platformGuidanceMode = "ACTIVE HOMING";
      log(
        `${m.threatType} ACTIVE SEEKER TARGET ACQUIRED / ${(range / worldUnitsPerKm).toFixed(1)} km / OFF-BORESIGHT ${THREE.MathUtils.radToDeg(offBoresight).toFixed(1)} DEG`,
      );
    }
  }
  const terminalSeekerValid =
    !platformLaunch || platformLaunch.terminalSeekerAcquired;
  if (
    m.phase === "terminal" &&
    terminalSeekerValid &&
    srbocEnabled &&
    range < 140 &&
    !m.mesh.userData.shipDecoyCloud &&
    (m.mesh.userData.srbocShots ?? 0) < 2 &&
    deployShipChaff(m)
  )
    m.mesh.userData.srbocShots = (m.mesh.userData.srbocShots ?? 0) + 1;
  let commandedAltitude = THREE.MathUtils.lerp(
    profile.cruiseAltitude,
    profile.terminalAltitude,
    altitudeFactor,
  );
  const popUp = profile.popUp,
    popUpActive =
      !!popUp &&
      m.mesh.userData.terminalAttackMode === "pop-up" &&
      m.phase === "terminal" &&
      range < popUp.startRange;
  if (popUpActive && popUp) {
    const popupProgress = THREE.MathUtils.clamp(
      (popUp.startRange - range) / Math.max(1, popUp.startRange - 6),
      0,
      1,
    );
    commandedAltitude = THREE.MathUtils.lerp(
      profile.terminalAltitude,
      popUp.peakAltitude,
      Math.sin(popupProgress * Math.PI),
    );
  }
  const weave = new THREE.Vector3(
    Math.sin(m.age * profile.weave.lateralRate) *
      profile.weave.lateral *
      terminalFactor,
    0,
    Math.cos(m.age * profile.weave.longitudinalRate) *
      profile.weave.longitudinal *
      terminalFactor,
  );
  const availableShipChaff = chaffClouds.filter(
    (c) =>
      c.side === "ship" &&
      c.age < 12 &&
      c.position.distanceTo(defender.position) < 55,
  );
  const ecmHealth = subsystemHealth("ecm"),
    previousDecoy = m.mesh.userData.shipDecoyCloud as ChaffCloud | undefined,
    sjRatio =
      Math.pow(profile.burnThroughRange / Math.max(1, range), 2) /
      Math.max(0.05, ecmHealth),
    sjDb = 10 * Math.log10(sjRatio),
    burnThrough = !shipEcmEnabled || ecmHealth <= 0.05 || sjDb >= 0,
    shipEcmStrength =
      terminalSeekerValid && shipEcmEnabled && !burnThrough
        ? THREE.MathUtils.clamp(-sjDb / 18, 0, 0.8) * ecmHealth
        : 0,
    lockedDecoy =
      previousDecoy && availableShipChaff.includes(previousDecoy)
        ? previousDecoy
        : undefined;
  const evaluated = (m.mesh.userData.evaluatedShipChaff ??=
      new Set<number>()) as Set<number>,
    newClouds = availableShipChaff.filter((c) => !evaluated.has(c.serial)),
    shipChaff =
      lockedDecoy ??
      newClouds.sort(
        (a, b) =>
          b.rcs /
            Math.pow(Math.max(4, b.position.distanceTo(m.mesh.position)), 4) -
          a.rcs /
            Math.pow(Math.max(4, a.position.distanceTo(m.mesh.position)), 4),
      )[0];
  const chaffPower = shipChaff
      ? shipChaff.rcs /
        Math.pow(Math.max(4, shipChaff.position.distanceTo(m.mesh.position)), 4)
      : 0,
    shipPower =
      (activeShip.platform.radarRcs / Math.pow(Math.max(4, range), 4)) *
      (1 - shipEcmStrength * 0.55),
    deceptionPk = shipChaff
      ? THREE.MathUtils.clamp(
          chaffPower / (chaffPower + shipPower) + shipEcmStrength * 0.15,
          0.05,
          0.88,
        )
      : 0,
    captureSeed = shipChaff
      ? Math.sin(
          (missiles.indexOf(m) + 1) * 12.9898 + shipChaff.serial * 78.233,
        ) * 43758.5453
      : 0,
    captureRoll = shipChaff ? captureSeed - Math.floor(captureSeed) : 1,
    capturedNow =
      !burnThrough && !!shipChaff && !lockedDecoy && captureRoll < deceptionPk,
    deceived = !burnThrough && (!!lockedDecoy || capturedNow);
  if (shipChaff && !lockedDecoy) {
    evaluated.add(shipChaff.serial);
    if (!capturedNow)
      log(
        `${m.threatType} CHAFF REJECT / PK ${Math.round(deceptionPk * 100)}% / ROLL ${Math.round(captureRoll * 100)}%`,
      );
  }
  if (burnThrough) {
    m.mesh.userData.shipDecoyCloud = undefined;
    if (shipEcmEnabled && !m.mesh.userData.shipEcmBurnThrough) {
      m.mesh.userData.shipEcmBurnThrough = true;
      log(
        `${m.threatType} SHIP ECM BURN-THROUGH / ${(range / worldUnitsPerKm).toFixed(1)} km`,
      );
    }
  }
  if (deceived && shipChaff && !lockedDecoy) {
    m.mesh.userData.shipDecoyCloud = shipChaff;
    log(
      `${m.threatType} LOCK TRANSFER / SRBOC CHAFF / PK ${Math.round(deceptionPk * 100)}%`,
    );
  }
  m.mesh.userData.shipDecoy = deceived;
  const homeOnJam = profile.homeOnJam,
    homeOnJamActive =
      !!homeOnJam &&
      m.phase === "terminal" &&
      shipEcmEnabled &&
      shipEcmStrength > homeOnJam.minimumJammingStrength &&
      !deceived,
    effectiveEcmStrength = homeOnJamActive
      ? shipEcmStrength * homeOnJam!.residualErrorFactor
      : shipEcmStrength;
  if (homeOnJamActive && !m.mesh.userData.hojLogged) {
    m.mesh.userData.hojLogged = true;
    log(`${m.threatType} HOME-ON-JAM / AN/SLQ-32 EMITTER BEARING`);
  }
  m.mesh.userData.ewState = deceived
    ? "CHAFF LOCK"
    : homeOnJamActive
      ? "HOME-ON-JAM"
      : shipEcmStrength > 0
        ? `J/S +${Math.round(-sjDb)} dB`
        : burnThrough && shipEcmEnabled
          ? `S/J +${Math.round(sjDb)} dB`
          : "CLEAR";
  m.mesh.userData.seekerState =
    m.phase === "terminal"
      ? !terminalSeekerValid
        ? "ACTIVE SEARCH"
        : deceived
          ? "FALSE TARGET"
          : popUpActive
            ? "ACTIVE / POP-UP"
            : "ACTIVE"
      : platformLaunch
        ? platformLaunch.datalinkValid
          ? "SHIP GUIDED"
          : "INERTIAL"
        : "STANDBY";
  const ecmOffset = new THREE.Vector3(
      Math.sin(m.age * 2.1) * effectiveEcmStrength * 8,
      0,
      Math.cos(m.age * 1.7) * effectiveEcmStrength * 8,
    ),
    aimBase =
      platformLaunch && !platformLaunch.terminalSeekerAcquired
        ? platformLaunch.commandPoint
        : deceived && shipChaff
          ? shipChaff.position
          : defender.position.clone().add(ecmOffset),
    aimPoint = aimBase
      .clone()
      .add(m.aimOffset)
      .add(weave)
      .add(new THREE.Vector3(0, commandedAltitude, 0));
  const seekerFov = m.mesh.userData.seekerFov as THREE.Mesh,
    seekerLine = m.mesh.userData.seekerLine as THREE.Line,
    seekerVisible =
      m.phase === "terminal" && missiles.indexOf(m) + 1 === selectedTargetId,
    seekerColor = deceived
      ? 0xffcf55
      : shipEcmStrength > 0
        ? 0x5ee5dc
        : 0xff5b4d;
  seekerFov.visible = seekerVisible;
  seekerLine.visible = seekerVisible;
  (seekerFov.material as THREE.MeshBasicMaterial).color.setHex(seekerColor);
  (seekerLine.material as THREE.LineBasicMaterial).color.setHex(seekerColor);
  if (seekerVisible) {
    seekerLine.geometry.dispose();
    seekerLine.geometry = new THREE.BufferGeometry().setFromPoints([
      m.mesh.position.clone(),
      aimBase.clone().add(new THREE.Vector3(0, commandedAltitude, 0)),
    ]);
  }
  const desired = aimPoint.sub(m.mesh.position).normalize();
  if (deceived) m.mesh.userData.everDecoyed = true;
  const current = m.velocity.clone().normalize();
  const turnSign = current.clone().cross(desired).y;
  const angle = current.angleTo(desired),
    maxTurn =
      THREE.MathUtils.degToRad(profile.turnRate * (1 + terminalFactor * 0.75)) *
      dt;
  const blend = angle > 0 ? Math.min(1, maxTurn / angle) : 1;
  const direction = current.lerp(desired, blend).normalize();
  const arrivalDoctrine = platformLaunch?.reservation.weaponSlot.salvoDoctrine,
    remainingArrivalTime = Math.max(
      0.1,
      (platformLaunch?.plannedArrivalAt ?? elapsed) - elapsed,
    ),
    arrivalSpeedFactor =
      platformLaunch?.plannedArrivalAt !== null &&
      platformLaunch?.plannedArrivalAt !== undefined &&
      terminalFactor < 0.2 &&
      arrivalDoctrine
        ? THREE.MathUtils.clamp(
            guidanceRange /
              remainingArrivalTime /
              Math.max(0.1, profile.cruiseSpeed),
            1 - arrivalDoctrine.maximumSpeedCompensation,
            1 + arrivalDoctrine.maximumSpeedCompensation,
          )
        : 1;
  m.mesh.userData.platformArrivalSpeedFactor = arrivalSpeedFactor;
  m.mesh.userData.platformMaximumSpeedDeviation = Math.max(
    m.mesh.userData.platformMaximumSpeedDeviation ?? 0,
    Math.abs(arrivalSpeedFactor - 1),
  );
  const targetSpeed = THREE.MathUtils.lerp(
    profile.cruiseSpeed * arrivalSpeedFactor,
    profile.terminalSpeed,
    terminalFactor,
  );
  if (profile.flashChaffPrecursor) {
    const owned = speculativeRuntime.updateFlashveil(
      m.mesh,
      m.velocity,
      profile,
      defender.position,
      elapsed,
      dt,
      setMissileAttitude,
      () => {
        m.phase = "destroyed";
        m.mesh.visible = false;
        m.path.visible = false;
        if (m.mesh.userData.seekerFov) m.mesh.userData.seekerFov.visible = false;
        if (m.mesh.userData.seekerLine) m.mesh.userData.seekerLine.visible = false;
      },
    );
    if (owned) {
      if (m.mesh.userData.seekerFov) m.mesh.userData.seekerFov.visible = false;
      if (m.mesh.userData.seekerLine) m.mesh.userData.seekerLine.visible = false;
      if (
        speculativeDemoAutoFireArmed &&
        speculativeDemoWaveSpawned &&
        speculativeRuntime.getTelemetry(elapsed).flashveilFlashes >= 3
      ) {
        autoFire = true;
        speculativeDemoAutoFireArmed = false;
      }
      return;
    }
  }
  const speed = THREE.MathUtils.lerp(
    m.velocity.length(),
    targetSpeed,
    Math.min(1, dt * 0.55),
  );
  m.velocity.copy(direction.multiplyScalar(speed));
  if (profile.rcsManeuver) {
    const intPositions = interceptors
      .filter((item) => item.mesh.visible)
      .map((item) => item.mesh.position);
    const rcsOut = speculativeRuntime.updateP105Rcs(
      m.mesh,
      m.velocity,
      profile,
      defender.position,
      intPositions,
      elapsed,
      dt,
    );
    if (rcsOut.jinkActive) {
      m.velocity.addScaledVector(rcsOut.lateralAccel, dt * 1.15);
    }
  }
  m.mesh.position.addScaledVector(m.velocity, dt);
  if (profile.terminalDescentAt && range < profile.terminalDescentAt) {
    const altitudeCorrection = THREE.MathUtils.clamp(
      commandedAltitude - m.mesh.position.y,
      -dt * 1.2,
      dt * 1.2,
    );
    m.mesh.position.y += altitudeCorrection;
  }
  if (popUpActive && popUp) {
    const climbRate = profile.clusterDispenser ? dt * 9.5 : dt * 1.2;
    const altitudeCorrection = THREE.MathUtils.clamp(
      commandedAltitude - m.mesh.position.y,
      -climbRate,
      climbRate,
    );
    m.mesh.position.y = Math.min(
      popUp.peakAltitude,
      m.mesh.position.y + altitudeCorrection,
    );
    if (m.mesh.position.y >= popUp.peakAltitude)
      m.velocity.y = Math.min(0, m.velocity.y);
  }
  if (profile.clusterDispenser && !m.mesh.userData.clusterDispensed) {
    clusterMunitionRuntime.updateCarrierApproach(m.mesh, popUpActive, elapsed);
    const curShipRange = m.mesh.position.distanceTo(defender.position);
    if (curShipRange <= profile.clusterDispenser.dispenseRange) {
      m.mesh.userData.clusterDispensed = true;
      m.phase = "destroyed"; // empty carrier bus leaves SAM targeting while tumbling into the sea!
      m.path.visible = false;
      if (m.mesh.userData.seekerFov) m.mesh.userData.seekerFov.visible = false;
      if (m.mesh.userData.shockCone) m.mesh.userData.shockCone.visible = false;
      leakers++;
      clusterMunitionRuntime.triggerDispense(
        m.mesh,
        m.mesh.position.clone(),
        m.velocity.clone(),
        profile.clusterDispenser,
      );
      return;
    }
  }
  if (profile.trajectory === "sea-skimmer") {
    const radarAltimeterFloor = Math.max(0.06, profile.terminalAltitude * 0.75);
    if (m.mesh.position.y < radarAltimeterFloor) {
      m.mesh.position.y = radarAltimeterFloor;
      m.velocity.y = Math.max(0, m.velocity.y);
    }
  }
  m.bank = THREE.MathUtils.lerp(
    m.bank,
    THREE.MathUtils.clamp(turnSign * 8, -0.62, 0.62),
    Math.min(1, dt * 2.4),
  );
  setMissileAttitude(m.mesh, m.velocity, "-Z", m.bank);
  m.mesh.userData.seaMistActive =
    profile.trajectory === "sea-skimmer" &&
    m.phase === "terminal" &&
    m.mesh.position.y < 1.25;
  if (m.mesh.userData.shockCone)
    m.mesh.userData.shockCone.visible =
      profile.trajectory === "high-altitude" && m.phase === "terminal";
  if (missiles.indexOf(m) + 1 === selectedTargetId) {
    telemetryBridge.set("selectedThreatKind", m.threatType);
    telemetryBridge.set("selectedThreatPhase", m.phase);
    telemetryBridge.set("selectedThreatAltitude", m.mesh.position.y.toFixed(3));
    telemetryBridge.set("selectedThreatRange", range.toFixed(2));
    telemetryBridge.set("selectedThreatModelLength", String(
      m.mesh.userData.modelLength ?? "legacy",
    ));
    telemetryBridge.set("platformDeparturePhase", String(
      m.mesh.userData.platformDeparturePhase ?? "AIRBORNE",
    ));
    telemetryBridge.set("platformLaunchSlot", m.platformLaunch?.reservation.hardpoint.id ?? "AIRBORNE");
    telemetryBridge.set("platformDatalink", m.platformLaunch
      ? m.platformLaunch.terminalSeekerAcquired
        ? "terminal-autonomous"
        : m.platformLaunch.datalinkValid
          ? "valid"
          : "lost"
      : "airborne");
    telemetryBridge.set("platformCommandError", m.platformLaunch
      ? m.platformLaunch.commandPoint.distanceTo(defender.position).toFixed(2)
      : "0.00");
    telemetryBridge.set("terminalSeekerAcquired", String(
      m.platformLaunch?.terminalSeekerAcquired ??
        (m.phase === "terminal" && !!m.mesh.userData.seekerOn),
    ));
  }
  if (
    m.history.length === 0 ||
    m.mesh.position.distanceTo(m.history[m.history.length - 1]) > 3
  ) {
    m.history.push(m.mesh.position.clone());
    if (m.history.length > 90) m.history.shift();
    m.path.geometry.dispose();
    m.path.geometry = new THREE.BufferGeometry().setFromPoints(m.history);
  }
  const postShipRange = m.mesh.position.distanceTo(defender.position),
    closestShipRange = Math.min(
      m.mesh.userData.closestShipRange ?? Infinity,
      postShipRange,
    );
  m.mesh.userData.closestShipRange = closestShipRange;
  m.mesh.userData.previousShipRange = postShipRange;
  if (
    m.mesh.userData.everDecoyed &&
    postShipRange > closestShipRange + 4 &&
    closestShipRange < profile.terminalAt &&
    closestShipRange > 6
  ) {
    m.phase = "destroyed";
    m.mesh.visible = false;
    log(
      `${m.threatType} SOFT KILL / SRBOC DECOY / CPA ${(closestShipRange / worldUnitsPerKm).toFixed(2)} km`,
    );
    return;
  }
  if (postShipRange < 6) {
    const nearestSam = interceptors
      .filter((i) => i.mesh.visible)
      .reduce(
        (best, i) =>
          Math.min(best, i.mesh.position.distanceTo(m.mesh.position)),
        Infinity,
      );
    m.phase = "destroyed";
    m.mesh.visible = false;
    if (m.platformLaunch) m.mesh.userData.platformImpact = true;
    leakers++;
    hullIntegrity = Math.max(0, hullIntegrity - profile.damage);
    createShipDamage(m.mesh.position, profile.damage);
    applySubsystemDamage(m, profile.damage);
    destroyMissileVisual(m, "impact");
    log(
      `${m.threatType} IMPACT / ${profile.damage}% DAMAGE / SAM ${Number.isFinite(nearestSam) ? (nearestSam / worldUnitsPerKm).toFixed(1) + " km" : "NONE"} / HULL ${hullIntegrity}%`,
    );
    updateShipStatus();
    if (hullIntegrity <= 0) {
      const canceled = cancelPlatformLaunchesAgainstDisabledShip();
      if (canceled > 0)
        log(`OPFOR FIRE PLAN TERMINATED / ${canceled} UNRELEASED WEAPONS`);
      phaseEl.textContent = `${activeShip.name} DISABLED`;
      finishMission(false);
    }
  }
}
function collectTargetMarkerSnapshot(): HudTargetMarkerSnapshot {
  const selected = missiles[selectedTargetId - 1],
    track = combatPicture.trackForTarget(selectedTargetId);
  if (
    !selected ||
    selected.phase === "destroyed" ||
    elapsed < selected.launchAt ||
    !track
  ) {
    return {
      visible: false,
      x: 0,
      y: 0,
      bearingRad: 0,
      offscreen: false,
      rightEdge: false,
      label: "",
    };
  }
  const projected = track.position.clone().project(camera),
    behind = projected.z < -1 || projected.z > 1,
    rawX = (projected.x * 0.5 + 0.5) * innerWidth,
    rawY = (-projected.y * 0.5 + 0.5) * innerHeight,
    margin = innerWidth < 560 ? 28 : 46,
    safeTop = innerWidth < 560 ? 250 : 76,
    safeBottom = innerWidth < 560 ? 220 : 110,
    centerX = innerWidth * 0.5,
    centerY = innerHeight * 0.5,
    angle = Math.atan2(rawY - centerY, rawX - centerX),
    displayX = behind
      ? centerX + Math.cos(angle + Math.PI) * innerWidth
      : centerX + Math.cos(angle) * innerWidth,
    displayY = behind
      ? centerY + Math.sin(angle + Math.PI) * innerHeight
      : centerY + Math.sin(angle) * innerHeight,
    x = Math.max(
      margin,
      Math.min(innerWidth - margin, behind ? displayX : rawX),
    ),
    y = Math.max(
      safeTop,
      Math.min(innerHeight - safeBottom, behind ? displayY : rawY),
    ),
    offscreen =
      behind ||
      rawX < margin ||
      rawX > innerWidth - margin ||
      rawY < safeTop ||
      rawY > innerHeight - safeBottom,
    range = track.position.distanceTo(defender.position),
    tti = Math.max(0, Math.round(range / Math.max(1, track.velocity.length())));
  return {
    visible: true,
    x,
    y,
    bearingRad: Math.atan2(
      (behind ? displayY : rawY) - centerY,
      (behind ? displayX : rawX) - centerX,
    ),
    offscreen,
    rightEdge: x > innerWidth - 180,
    label: `T${String(track.id).padStart(2, "0")} ${track.classification === "classified" ? selected.threatType : track.classification.toUpperCase()} / ${tti}s / ±${(track.uncertainty / 1000).toFixed(1)}km`,
  };
}

function collectHudSnapshot(): HudSnapshot {
  const fc = evaluateSamFireControlReadiness();
  const cecActive = Boolean(
    fleetIntegration?.cecDiagnostics()?.enabled ||
      cecRuntime.network.roster.length ||
      airCombat.group.userData.cecEnabled,
  );
  const aewActiveCount = airCombat.aircraft.filter(
    (aircraft) => aircraft.alive && aircraft.definition.role === "aew",
  ).length;
  const clockText = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(Math.floor(elapsed % 60)).padStart(2, "0")}`;
  const selected = missiles[selectedTargetId - 1];
  const ewStateText = selected?.mesh.userData.ewState ?? "CLEAR";
  const seekerStateText = selected?.mesh.userData.seekerState ?? "STANDBY";
  return {
    masthead: {
      phaseText: phaseEl.textContent ?? "TRACKING",
      paused: !running || scenarioBriefingLocked,
      clockText,
      timeScale,
      cecActive,
      aewActiveCount,
    },
    shipCard: {
      badge: activeShip.hullNumber,
      name: activeShip.name,
      role: activeShip.role,
      hullIntegrity,
      speedKnots: shipSpeedKnots,
      headingDeg: (THREE.MathUtils.radToDeg(defender.rotation.y) + 360) % 360,
      activeChannels: interceptors.filter((i) => i.mesh.visible).length + pendingLauncherRequests().length,
      maxChannels: maxSamChannels,
      activeIlluminators: fc.illuminatorPips.active,
      effectiveIlluminators: fc.illuminatorPips.effective,
      srbocRounds,
      ciwsRounds,
      illuminationQueue: "",
      shipStateText: document.querySelector("#shipState")?.textContent ?? "",
    },
    raidCard: {
      indexLabel: enemyPlatform ? "SFC" : "AIR",
      title: raidTitle.textContent ?? "RAID STATUS",
      targetCountText: targetCount.textContent ?? "",
      targetStateText: targetState.textContent ?? "",
      opforFireState: targetState.getAttribute("data-opfor-fire-state") ?? "",
    },
    threat: {
      hasTarget: Boolean(selected && selected.phase !== "destroyed"),
      selectedTargetId,
      threatNameText: threatName.textContent ?? "",
      rangeKmText: threatRange.textContent ?? "",
      altitudeText: threatAltitude.textContent ?? "",
      trackQualityText: trackQuality.textContent ?? "",
      ttiText: threatTti.textContent ?? "",
      solutionQualityPct: parseFloat(qualityFill.style.width || "0") || 0,
      seekerStateText,
      seekerClass: seekerStateText === "FALSE TARGET" ? "ew-warning" : "",
      ewStateText,
      ewClass:
        ewStateText === "ECM JAMMED"
          ? "ew-active"
          : ewStateText === "CHAFF LOCK"
            ? "ew-warning"
            : "",
    },
    fireControl: {
      selectedWeapon,
      ammoRim67: ammo,
      ammoSm2Mr: sm2Ammo,
      ammoSm2Er: sm2erAmmo,
      ammoText: ammoEl.textContent ?? "",
      envelopeText: fc.envelopeText,
      inEnvelope: fc.inEnvelope,
      ready: fc.ready,
      inhibitReason: fc.inhibitReason,
      pkPercent: fc.pkPercent,
      ttiSeconds: fc.ttiSeconds,
      launcherKind: fc.launcherKind,
      launcherStatusText: fc.launcherStatusText,
      illuminatorPips: fc.illuminatorPips,
    },
    subsystems: subsystemList.map((s) => ({
      id: s.id,
      health: s.health,
      badge: s.health <= 5 ? "FAIL" : s.health < 65 ? "DEG" : s.health < 99.5 ? "DMG" : "NOM",
    })),
    airPicture: {
      enabled: airCombat.enabled,
      blueLive: airCombat.aircraft.filter((a) => a.alive && a.side === "blue").length,
      redLive: airCombat.aircraft.filter((a) => a.alive && a.side === "red").length,
      activeMissiles: 0,
      chaff: 0,
      flares: 0,
      smoking: 0,
      burning: 0,
      rows: [],
    },
    emcon: {
      rosterKey: lastEmconRosterKey,
      platforms: [],
      selectedKey: emconPlatform.value,
      stateText: emconState.textContent ?? "--",
      detailText: emconDetail.textContent ?? "",
      mode: null,
    },
  };
}

const hudStore = new HudStore(collectHudSnapshot());
hudStore.subscribeMarker((marker, prev) => {
  applyTargetMarkerTransform(targetMarker, targetMarkerLabel, marker, prev);
});
hudStore.select(
  (s) => s.threat,
  (threat) => {
    if (seekerState.textContent !== threat.seekerStateText) {
      seekerState.textContent = threat.seekerStateText;
    }
    if (ewState.textContent !== threat.ewStateText) {
      ewState.textContent = threat.ewStateText;
    }
    if (seekerState.className !== threat.seekerClass) {
      seekerState.className = threat.seekerClass;
    }
    if (ewState.className !== threat.ewClass) {
      ewState.className = threat.ewClass;
    }
  },
);
hudStore.select(
  (s) => s.masthead,
  (masthead) => {
    if (masthead.clockText !== lastClockText) {
      clockEl.textContent = masthead.clockText;
      lastClockText = masthead.clockText;
    }
    const nextCecAewText = `CEC ${masthead.cecActive ? "ON" : "OFF"} / AEW ${masthead.aewActiveCount}`;
    if (cecAewPill.textContent !== nextCecAewText) {
      cecAewPill.textContent = nextCecAewText;
    }
    cecAewPill.dataset.active = String(masthead.cecActive || masthead.aewActiveCount > 0);
  },
);

const uiScheduler = new UiScheduler({
  store: hudStore,
  telemetryBridge,
  collectHudSnapshot,
  collectTargetMarker: collectTargetMarkerSnapshot,
  renderRadar: renderRadarDisplay,
  onHudTick: () => {
    updateHudStatusAndSelection();
    updateAirStatusPanel();
    refreshEmconPanel();
    renderFireControlUi(evaluateSamFireControlReadiness());
    syncPauseBadge();
  },
});
function tick(now: number) {
  // S08/S10: Clamp rawDt >= 0 (never negative backlog) and keep UNCLAMPED rawDt for real sim-rate reporting.
  const rawDt = Math.max(0, (now - last) / 1000);
  const realDt = Math.min(rawDt, 0.1);
  last = now;
  if (running && !scenarioBriefingLocked) {
    const fixedStep = 0.05;
    const maximumSubsteps = timeScale <= 4 ? 12 : timeScale <= 8 ? 18 : timeScale <= 16 ? 26 : 38;
    simAccumulator = Math.min(simAccumulator + realDt * timeScale, fixedStep * maximumSubsteps);
    let substeps = 0;
    while (simAccumulator >= fixedStep && running && !scenarioBriefingLocked && substeps < maximumSubsteps) {
      elapsed += 0.05;
      updateActiveScenarioSystems();
      const allRedShips: Array<[string | undefined, EnemyPlatformInstance]> = enemyPlatformsById.size > 0
        ? [...enemyPlatformsById.entries()]
        : enemyPlatform
          ? [[activeScenarioSession?.surfacePlatform()?.id, enemyPlatform]]
          : [];
      for (const [redShipId, redInst] of allRedShips) {
        const redSpawn = activeScenarioSession?.surfacePlatform(redShipId);
        // A04: Let Acommander approachPoint steer the Red flagship when active & not scripted.
        const redDocForce = redShipId ? activeScenarioDocument?.forces.find((f) => f.id === redShipId) : undefined;
        const redCmdOrder = redInst === enemyPlatform && redDocForce?.aiControl !== "scripted"
          ? airCombat.acommanderOrderFor("red-surface-ship", elapsed)
          : undefined;
        const redWaypoint = redCmdOrder?.approachPoint
          ? new THREE.Vector3(redCmdOrder.approachPoint[0], 0, redCmdOrder.approachPoint[2])
          : redSpawn
            ? activeScenarioSession?.waypointFor(redSpawn.id, redInst.model.position, 18)?.position
            : undefined;
        const defenderVelocity = new THREE.Vector3(1, 0, 0)
          .applyAxisAngle(new THREE.Vector3(0, 1, 0), defender.rotation.y)
          .multiplyScalar(shipSpeedKnots * 0.005144);
        const platformUpdate = updateEnemyPlatform(
          redInst,
          elapsed,
          0.05,
          defender.position,
          defenderVelocity,
          activeShip.platform.significantHeightMeters,
          activeShip.platform.radarRcs,
          opforRadarEnabled,
          radarEnabled,
          redWaypoint,
          worldUnitsPerKm,
        );
        if (platformUpdate.maneuverChanged)
          log(
            `OODA MANEUVER / ${platformUpdate.maneuverMode.toUpperCase()} / ${redInst.definition.name} / CMD ${redInst.commandedSpeedKnots.toFixed(0)} KT`,
          );
        for (const event of platformUpdate.damageEvents) {
          if (event.kind === "casualty-contained") {
            log(
              `${redInst.definition.name} DAMAGE CONTROL / CASUALTY ${event.casualtyId} / ${event.zone} / CONTAINED`,
            );
            continue;
          }
          surfaceProgressiveDamage += event.hullDamage;
          if (activeShip.surfaceStrike)
            nextSurfaceAssessment = Math.max(
              nextSurfaceAssessment,
              elapsed + activeShip.surfaceStrike.assessmentDelay,
            );
          log(
            `${redInst.definition.name} PROGRESSIVE DAMAGE / CASUALTY ${event.casualtyId} / ${event.zone} / FIRE ${event.fire.toFixed(1)} / FLOOD ${event.flooding.toFixed(1)} / DELTA ${event.hullDamage.toFixed(2)}`,
          );
          if (event.platformDestroyed) {
            surfaceHardKills++;
            log(
              `SURFACE KILL / ${redInst.definition.name} DISABLED BY PROGRESSIVE DAMAGE`,
            );
          }
        }
      }
      if (airCombat.enabled) {
        const airContext = airScenarioContext();
        airCombat.update(elapsed, 0.05, airContext);
        const link16Cue = airCombat
          .tacticalCuesFor("blue-surface-ship")
          .filter(
            (track) =>
              elapsed - track.lastUpdate <= (track.source === "link11" ? 24 : 8) &&
              track.quality >= (track.source === "link11" ? 0.12 : 0.22) &&
              track.classification !== "ship",
          )
          .sort((left, right) => right.quality - left.quality)[0];
        if (link16Cue) {
          const bearing = Math.atan2(
            link16Cue.position.x - defender.position.x,
            link16Cue.position.z - defender.position.z,
          );
          combatPicture.setSearch(90, bearing);
          airCombat.recordCueSearchUse("blue-surface-ship", link16Cue, elapsed);
        }
        synchronizeAirDefenseTargets();
        for (const event of airCombat.drainEvents()) {
          log(`AIR OODA / ${event.text}`);
          if (event.kind === "launch" && event.side && event.platformId && event.launchId && event.weaponId && event.launcherId && event.targetTrackId)
          {
            scenarioLaunchCounts.set(event.side, (scenarioLaunchCounts.get(event.side) ?? 0) + 1);
            const launchAircraft = airCombat.aircraft.find((aircraft) => aircraft.id === event.platformId);
            activeObjectiveRuntime?.recordLaunch({
              time:elapsed, side:event.side, platformId:event.platformId,
              formationId:launchAircraft?.formationId, weaponId:event.weaponId,
              targetTrackId:event.targetTrackId,
            });
            observeScenarioGuidance({
              type:"weapon-launch",
              side:event.side,
              platformId:event.platformId,
              launchId:event.launchId,
              weaponId:event.weaponId,
              launcherId:event.launcherId,
              targetTrackId:event.targetTrackId,
              releaseSource:"air-hardpoint",
              physicalRelease:true,
            });
            dynamicScore.accent(event.side);
          }
        }
      }
      updateCombat(0.05);
      if (!scenarioBlueAirTrackObserved && [...combatPicture.tracks.values()].some((track) => defenseTargetForSource(track.sourceId)?.entity?.kind === "aircraft")) {
        scenarioBlueAirTrackObserved = true;
        observeScenarioGuidance({ type:"confirmed-track", side:"blue", classification:"aircraft" });
      }
      if (!scenarioBlueShipTrackObserved && [...combatPicture.tracks.values()].some((track) => defenseTargetForSource(track.sourceId)?.entity?.kind === "ship")) {
        scenarioBlueShipTrackObserved = true;
        observeScenarioGuidance({ type:"confirmed-track", side:"blue", classification:"ship" });
      }
      if (!scenarioBlueMissileTrackObserved && [...combatPicture.tracks.values()].some((track) => defenseTargetForSource(track.sourceId)?.entity?.kind === "missile")) {
        scenarioBlueMissileTrackObserved = true;
        observeScenarioGuidance({ type:"confirmed-track", side:"blue", classification:"missile" });
      }
      missiles.forEach((m) => updateIncomingMissile(m, 0.05));
      updatePlatformFirePlan();
      const acmdObs = airCombat.acommanderObservation(elapsed);
      telemetryBridge.set("acommanderMode", acmdObs.mode);
      telemetryBridge.set("acommanderWeightsLoaded", String(acmdObs.weightsLoaded));
      telemetryBridge.set("acommanderDecisions", String(acmdObs.decisionCount));
      telemetryBridge.set("acommanderDegraded", String(acmdObs.degraded));
      telemetryBridge.set("acommanderFocusTarget", acmdObs.focusTargetId ?? "");
      telemetryBridge.set("acommanderJointTot", acmdObs.jointArrivalAt !== null ? acmdObs.jointArrivalAt.toFixed(1) : "");
      telemetryBridge.set("acommanderActiveOrders", String(acmdObs.activeOrders.length));
      captureAarSnapshot();
      simAccumulator -= 0.05;
      substeps++;
    }
    const instantaneousRate = rawDt > 0 ? (substeps * fixedStep) / rawDt : measuredSimulationRate;
    measuredSimulationRate += (instantaneousRate - measuredSimulationRate) * Math.min(1, realDt * 2);
    const rateLimited = measuredSimulationRate < timeScale * .88;
    telemetryBridge.set("requestedSimulationRate", timeScale.toFixed(0));
    telemetryBridge.set("actualSimulationRate", measuredSimulationRate.toFixed(2));
    telemetryBridge.set("simRateLimited", String(rateLimited));
    if (rateLimited) telemetryBridge.set("simulationStatus", `SIM RATE LIMITED / ${timeScale}X REQUEST / ${measuredSimulationRate.toFixed(1)}X ACTUAL`);
    else telemetryBridge.set("simulationStatus", undefined);
    const activeMissiles = missiles.filter(
        (m) =>
          m.phase !== "destroyed" &&
          elapsed >= m.launchAt &&
          (!m.platformLaunch || m.platformLaunch.released),
      ),
      live = activeMissiles.length,
      distances = activeMissiles.map((m) =>
        m.mesh.position.distanceTo(defender.position),
      );
    updateRaidCard(
      live,
      missiles.filter((m) => m.phase !== "destroyed").length - live,
      distances.length ? Math.max(...distances) : 0,
    );
  }
  if (telemetryBridge.shouldCollect(now)) {
  if (enemyPlatform) {
    const states = [...enemyPlatform.hardpointState.values()];
    telemetryBridge.set("enemyPlatform", enemyPlatform.definition.id);
    telemetryBridge.set("surfaceRangeKm", (
      enemyPlatform.model.position.distanceTo(defender.position) /
      worldUnitsPerKm
    ).toFixed(2));
    telemetryBridge.set("enemyPlatformReady", String(
      states.filter((state) => state === "ready").length,
    ));
    telemetryBridge.set("enemyPlatformReserved", String(
      states.filter((state) => state === "reserved").length,
    ));
    telemetryBridge.set("enemyPlatformFired", String(
      states.filter((state) => state === "fired").length,
    ));
    telemetryBridge.set("enemyPlatformLaunchEffects", String(
      enemyPlatform.model.userData.platformLaunchEffects ?? 0,
    ));
    const releasedPlatformWeapons = missiles
      .filter((missile) => missile.platformLaunch?.released)
      .sort(
        (a, b) =>
          (a.platformLaunch!.releasedAt ?? Infinity) -
          (b.platformLaunch!.releasedAt ?? Infinity),
      );
    telemetryBridge.set("enemyPlatformFiredOrder", releasedPlatformWeapons
      .map((missile) => missile.platformLaunch!.reservation.hardpoint.id)
      .join(","));
    telemetryBridge.set("enemyPlatformReleaseTimes", releasedPlatformWeapons
      .map((missile) => missile.platformLaunch!.releasedAt?.toFixed(2) ?? "")
      .join(","));
    const timedPlatformWeapons = missiles
      .filter(
        (missile) =>
          missile.platformLaunch?.reservation.firePlanWave !== undefined,
      )
      .sort(
        (a, b) =>
          (a.platformLaunch!.reservation.firePlanWave ?? 0) -
            (b.platformLaunch!.reservation.firePlanWave ?? 0) ||
          (a.platformLaunch!.reservation.firePlanOrdinal ?? 0) -
            (b.platformLaunch!.reservation.firePlanOrdinal ?? 0),
      );
    telemetryBridge.set("enemyPlatformArrivalPlans", timedPlatformWeapons
      .map(
        (missile) =>
          missile.platformLaunch!.plannedArrivalAt?.toFixed(2) ?? "pending",
      )
      .join(","));
    telemetryBridge.set("enemyPlatformTerminalTimes", timedPlatformWeapons
      .map((missile) =>
        typeof missile.mesh.userData.platformTerminalEnteredAt === "number"
          ? missile.mesh.userData.platformTerminalEnteredAt.toFixed(2)
          : "pending",
      )
      .join(","));
    telemetryBridge.set("enemyPlatformSpeedDeviations", timedPlatformWeapons
      .map((missile) =>
        Number(
          missile.mesh.userData.platformMaximumSpeedDeviation ?? 0,
        ).toFixed(3),
      )
      .join(","));
    telemetryBridge.set("enemyPlatformCanceled", String(
      states.filter((state) => state === "canceled").length,
    ));
    telemetryBridge.set("enemyPlatformReleasedInFlight", String(
      missiles.filter(
        (missile) =>
          missile.platformLaunch?.released && missile.phase !== "destroyed",
      ).length,
    ));
    telemetryBridge.set("enemyPlatformTrackLossHold", Math.max(
      0,
      ...missiles.map((missile) => {
        const lostAt = missile.mesh.userData.platformTrackLostAt;
        return typeof lostAt === "number" && !missile.platformLaunch?.released
          ? elapsed - lostAt
          : 0;
      }),
    ).toFixed(2));
    const platformAssessment = platformFirePlan
      ? (platformFirePlan.lastAssessment ??
        assessPlatformFirePlan(platformFirePlan))
      : null;
    telemetryBridge.set("enemyPlatformFirePlanWave", String(
      platformFirePlan?.wave ?? 0,
    ));
    telemetryBridge.set("enemyPlatformAuthorized", String(
      platformFirePlan?.authorizedWeapons ?? 0,
    ));
    telemetryBridge.set("enemyPlatformCommitted", String(
      platformFirePlan?.committedWeapons ?? 0,
    ));
    telemetryBridge.set("enemyPlatformAssessedHits", String(
      platformAssessment?.assessedHitCredit.toFixed(3) ?? "0.000",
    ));
    telemetryBridge.set("enemyPlatformActualHits", String(
      platformAssessment?.actualHits ?? 0,
    ));
    telemetryBridge.set("enemyPlatformBdaTrackQuality", String(
      platformAssessment?.observationTrackQuality.toFixed(3) ?? "0.000",
    ));
    telemetryBridge.set("enemyPlatformHitCreditFactor", String(
      platformAssessment?.hitCreditFactor.toFixed(3) ?? "0.000",
    ));
    telemetryBridge.set("enemyPlatformResolvedWeapons", String(
      platformAssessment?.resolvedWeapons ?? 0,
    ));
    telemetryBridge.set("enemyPlatformAssessmentPending", platformFirePlan?.assessmentPending
        ? Math.max(0, platformFirePlan.assessmentReadyAt - elapsed).toFixed(2)
        : "0.00");
    telemetryBridge.set("enemyPlatformFirePlanComplete", platformFirePlan?.completed
      ? "true"
      : "false");
    telemetryBridge.set("enemyPlatformSensorQuality", Math.max(
      0,
      ...[...enemyPlatform.sensorState.values()].map((state) => state.quality),
    ).toFixed(3));
    telemetryBridge.set("enemyPlatformTrackAge", Math.max(
      0,
      ...enemyPlatform.weaponTrackAge.values(),
    ).toFixed(2));
    telemetryBridge.set("enemyPlatformTargetTrackQuality", enemyPlatform.targetTrack.quality.toFixed(3));
    telemetryBridge.set("enemyPlatformTargetTrackSource", enemyPlatform.targetTrack.source);
    telemetryBridge.set("enemyPlatformTargetTrackUncertainty", enemyPlatform.targetTrack.uncertainty.toFixed(2));
    telemetryBridge.set("opforRadar", opforRadarEnabled ? "active" : "silent");
    telemetryBridge.set("enemyPlatformHardpoints", String(
      enemyPlatform.slots.weaponHardpoints.length,
    ));
    telemetryBridge.set("enemyPlatformCoversVisible", String(
      enemyPlatform.slots.weaponHardpoints.filter(
        (hardpoint) => hardpoint.cover?.visible !== false,
      ).length,
    ));
    telemetryBridge.set("enemyPlatformSpeedKnots", enemyPlatform.speedKnots.toFixed(2));
    telemetryBridge.set("enemyPlatformVelocity", enemyPlatform.velocity
      .length()
      .toFixed(4));
    telemetryBridge.set("enemyPlatformManeuverMode", enemyPlatform.maneuverMode);
    telemetryBridge.set("enemyPlatformCommandedSpeedKnots", enemyPlatform.commandedSpeedKnots.toFixed(2));
    telemetryBridge.set("enemyPlatformDesiredHeadingDeg", THREE.MathUtils.radToDeg(
      enemyPlatform.desiredHeading,
    ).toFixed(2));
    telemetryBridge.set("shipHull", hullIntegrity.toFixed(2));
  } else {
    telemetryBridge.set("enemyPlatform", "AIRBORNE");
    telemetryBridge.set("surfaceRangeKm", "not-applicable");
    telemetryBridge.set("enemyPlatformReady", "0");
    telemetryBridge.set("enemyPlatformReserved", "0");
    telemetryBridge.set("enemyPlatformFired", "0");
    telemetryBridge.set("enemyPlatformLaunchEffects", "0");
    telemetryBridge.set("enemyPlatformFiredOrder", "");
    telemetryBridge.set("enemyPlatformReleaseTimes", "");
    telemetryBridge.set("enemyPlatformArrivalPlans", "");
    telemetryBridge.set("enemyPlatformTerminalTimes", "");
    telemetryBridge.set("enemyPlatformSpeedDeviations", "");
    telemetryBridge.set("enemyPlatformCanceled", "0");
    telemetryBridge.set("enemyPlatformReleasedInFlight", "0");
    telemetryBridge.set("enemyPlatformTrackLossHold", "0.00");
    telemetryBridge.set("enemyPlatformFirePlanWave", "0");
    telemetryBridge.set("enemyPlatformAuthorized", "0");
    telemetryBridge.set("enemyPlatformCommitted", "0");
    telemetryBridge.set("enemyPlatformAssessedHits", "0");
    telemetryBridge.set("enemyPlatformActualHits", "0");
    telemetryBridge.set("enemyPlatformBdaTrackQuality", "0.000");
    telemetryBridge.set("enemyPlatformHitCreditFactor", "0.000");
    telemetryBridge.set("enemyPlatformResolvedWeapons", "0");
    telemetryBridge.set("enemyPlatformAssessmentPending", "0.00");
    telemetryBridge.set("enemyPlatformFirePlanComplete", "false");
    telemetryBridge.set("shipHull", hullIntegrity.toFixed(2));
    telemetryBridge.set("enemyPlatformSensorQuality", "0.000");
    telemetryBridge.set("enemyPlatformTrackAge", "0.00");
    telemetryBridge.set("enemyPlatformTargetTrackQuality", "0.000");
    telemetryBridge.set("enemyPlatformTargetTrackSource", "none");
    telemetryBridge.set("enemyPlatformTargetTrackUncertainty", "0.00");
    telemetryBridge.set("opforRadar", "not-applicable");
    telemetryBridge.set("enemyPlatformHardpoints", "0");
    telemetryBridge.set("enemyPlatformCoversVisible", "0");
    telemetryBridge.set("enemyPlatformSpeedKnots", "0.00");
    telemetryBridge.set("enemyPlatformVelocity", "0.0000");
    telemetryBridge.set("enemyPlatformManeuverMode", "not-applicable");
    telemetryBridge.set("enemyPlatformCommandedSpeedKnots", "0.00");
    telemetryBridge.set("enemyPlatformDesiredHeadingDeg", "0.00");
  }
  telemetryBridge.set("surfaceEsmCue", surfaceEsmCue.valid ? "valid" : "none");
  const air = airCombat.diagnostics();
  const airVisuals = airCombat.visualDiagnostics();
  telemetryBridge.set("airCombatEnabled", String(airCombat.enabled));
  telemetryBridge.set("advancedAirAiEnabled", String(advancedAirAiInput.checked));
  telemetryBridge.set("advancedAirAiUpdates", String(air.advancedFlightUpdates));
  telemetryBridge.set("advancedAirAiStates", air.advancedFlightStates
    .map((state) =>
      `${state.id}:${state.angleOfAttackDeg.toFixed(2)}:${state.loadFactor.toFixed(2)}:${state.specificEnergy.toFixed(2)}:${state.specificExcessPower.toFixed(2)}:${state.controlMode}:${state.updates}`,
    )
    .join("|"));
  telemetryBridge.set("advancedAirStoreStates", air.advancedFlightStates
    .map((state) =>
      `${state.id}:${state.externalStoresMassKg.toFixed(0)}:` +
      `${state.grossMassRatio.toFixed(3)}:${state.effectiveStallSpeed.toFixed(3)}:` +
      `${state.thrustAcceleration.toFixed(3)}:` +
      `${state.parasiteDragAcceleration.toFixed(3)}:` +
      `${state.inducedDragAcceleration.toFixed(3)}`)
    .join("|"));
  telemetryBridge.set("advancedAirTacticalStates", air.tacticalStates
    .map((state) =>
      `${state.id}:${state.mode}:${state.supportedWeaponId ?? "none"}:${state.bfmShotWindowSeconds.toFixed(2)}`,
    )
    .join("|"));
  telemetryBridge.set("advancedAirFormationRoles", air.tacticalStates
    .map((state) =>
      `${state.id}:${state.formationRole}:C${state.formationCommandSlot}:${state.formationTrackNumber ?? "none"}`,
    )
    .join("|"));
  telemetryBridge.set("advancedAirThreatStates", air.tacticalStates
    .map((state) =>
      `${state.id}:${state.threatPhase}:${state.actualTurnRateDeg.toFixed(2)}:${state.maximumTurnRateDeg.toFixed(2)}:${state.threatBeamRadialDot.toFixed(3)}:${state.minimumThreatBeamRadialDot.toFixed(3)}`,
    )
    .join("|"));
  telemetryBridge.set("advancedAirLaunchZones", air.tacticalStates
    .filter((state) => state.launchZone)
    .map((state) => {
      const zone = state.launchZone!;
      return `${state.id}:${zone.range.toFixed(1)}:${zone.rMin.toFixed(1)}:${zone.rNe.toFixed(1)}:${zone.rTr.toFixed(1)}:${zone.rMax.toFixed(1)}`;
    })
    .join("|"));
  telemetryBridge.set("advancedAirPerceptionUpdates", String(air.perceptionUpdates));
  telemetryBridge.set("advancedAirMissionUpdates", String(air.missionPlanningUpdates));
  telemetryBridge.set("advancedAirMissionPlans", air.missionPlanningStates
    .map((state) =>
      `${state.id}:${state.assignedMission}:${state.order}:${state.phase}:${state.reason}:${state.updates}`,
    )
    .join("|"));
  telemetryBridge.set("advancedAirMissionDiagnostics", JSON.stringify(
    air.missionPlanningStates,
  ));
  telemetryBridge.set("advancedAirPilotUpdates", String(air.pilotUpdates));
  telemetryBridge.set("advancedAirPilotStates", air.pilotStates
    .map((state) =>
      `${state.id}:${state.skill}:${state.stress.toFixed(3)}:${state.fatigue.toFixed(3)}:${state.taskSaturation.toFixed(3)}:${state.gToleranceAvailable.toFixed(2)}:${state.reactionRemaining.toFixed(2)}:${state.controlPrecision.toFixed(3)}:${state.updates}`,
    )
    .join("|"));
  telemetryBridge.set("advancedAirPerceivedContacts", air.perceivedContacts
    .flatMap((aircraft) => aircraft.contacts.map((contact) =>
      `${aircraft.id}:${contact.trackNumber}:${contact.source}:${contact.classification}:${contact.quality.toFixed(2)}:${contact.uncertainty.toFixed(1)}:${contact.weaponAuthorization ? "weapon" : "cue"}`,
    ))
    .join("|"));
  telemetryBridge.set("highQualityEnvironment", String(highQualityEnvironmentEnabled));
  auroraRuntime.writeDiagnostics(telemetryCanvasProxy);
  tacticalNetworkRuntime.writeDiagnostics(telemetryCanvasProxy);
  telemetryBridge.set("environmentCloudCount", String(highQualityEnvironmentEnabled ? highQualityEnvironment.cloudCount : 0));
  telemetryBridge.set("environmentFogVolumeCount", String(highQualityEnvironmentEnabled ? highQualityEnvironment.fogVolumeCount : 0));
  telemetryBridge.set("environmentSunIntensity", sun.intensity.toFixed(2));
  telemetryBridge.set("environmentSunAltitudeDeg", activeLightingPreset.sunAltitudeDeg.toFixed(1));
  telemetryBridge.set("environmentTimeOfDay", activeLightingPreset.id);
  telemetryBridge.set("environmentExposure", renderer.toneMappingExposure.toFixed(2));
  telemetryBridge.set("environmentShadowMode", isNativeWebGpu && tileShadowController?.enabled ? (isEpicObservatory && tileShadowController.tilesLabel === "4x4" ? "TILE_PCF_8K_4X4" : "TILE_PCF_4K_2X2") : (renderer.shadowMap.type === THREE.PCFSoftShadowMap || renderer.shadowMap.type === THREE.PCFShadowMap) ? "PCF_SOFT" : "OTHER");
  telemetryBridge.set("environmentAoMode", isNativeWebGpu ? (nativePostPipeline?.ssgiEnabled ? (isEpicObservatory ? "NATIVE_SSGI_RECURRENT_0.75X_4X16_SSR" : "NATIVE_SSGI_RECURRENT_0.5X") : "NATIVE_GTAO_HALF_RES_16") : aoPass?.enabled ? (aoPass.aoMode === "gtao-denoised" ? "GTAO_DENOISED" : "SSAO") : "OFF");
  telemetryBridge.set("environmentIndirectLighting", bouncedLightEnvironment && scene.environment === bouncedLightEnvironment ? "PMREM_MULTI_BOUNCE" : isNativeWebGpu ? "NATIVE_CLUSTERED_PBR" : "OFF");
  telemetryBridge.set("environmentGodRays", (isNativeWebGpu || cinematicAtmospherePass?.enabled) ? "RADIAL_COLOR_OCCLUSION_28" : "OFF");
  telemetryBridge.set("environmentColorGrade", (isNativeWebGpu || cinematicAtmospherePass?.enabled) ? "CINEMATIC_OCEAN_LUT_16" : "OFF");
  const nativeActive = isNativeWebGpu && webGpuUltraStatus === "active";
  const epicActive = nativeActive && isEpicObservatory;
  const tileLabel = nativeActive && tileShadowController
    ? tileShadowController.enabled
      ? (tileShadowController.tilesLabel === "4x4" ? "TILE_4X4_8192_FOLLOW" : "TILE_2X2_4096_FOLLOW")
      : "SINGLE_2048"
    : "OFF";
  const reflModeLabel = nativeActive
    ? (ocean.getPlanarReflectionsEnabled()
      ? (nativePostPipeline && nativePostPipeline.upscalerMode === "cdi-ndlss"
        ? `PLANAR_${nativePostPipeline.cdiNdlssBudget.planarScale.toFixed(2)}X_EVERY${nativePostPipeline.cdiNdlssBudget.planarInterval}F`
        : epicActive ? "PLANAR_0.75X_5TAP_SKY_LUT" : "PLANAR_0.5X_SKY_LUT")
      : "SKY_LUT_ONLY")
    : "OFF";
  telemetryBridge.set("graphicsTier", bootedRenderer.activeTier);
  telemetryBridge.set("webGpuEpicObservatory", epicActive ? "active" : "off");
  telemetryBridge.set("webGpuHighBase", nativeActive && isHighWebGpu ? "active" : "off");
  telemetryBridge.set("webGpuEpicRiskAccepted", String(userSettings.epicRiskAccepted || bootedRenderer.epicRiskAccepted));
  telemetryBridge.set("webGpuEpicRiskGate", bootedRenderer.epicRiskGatePending ? "pending" : "clear");
  telemetryBridge.set("webGpuEpicWarnings", bootedRenderer.epicCapabilityWarnings.join(",") || "none");
  telemetryBridge.set("webGpuUltraRequested", String(bootedRenderer.requestedTier === "webgpu-ultra" || bootedRenderer.requestedTier === "webgpu-epic" || webGpuUltraInput.checked || webGpuEpicInput.checked));
  telemetryBridge.set("webGpuUltraStatus", webGpuUltraStatus);
  telemetryBridge.set("webGpuUltraBackend", nativeActive ? "WEBGPU_NATIVE" : "WEBGL2");
  telemetryBridge.set("webGpuUltraAdapter", webGpuUltraAdapter);
  telemetryBridge.set("webGpuUltraError", webGpuUltraError);
  telemetryBridge.set("webGpuUltraCloudDetail", nativeActive ? (epicActive ? "STORAGE_FBM_256_ZERO_READBACK" : "STORAGE_FBM_128_ZERO_READBACK") : "OFF");
  telemetryBridge.set("webGpuUltraDepth", nativeActive ? "OPAQUE_LAYER_DEPTH_NATIVE" : "OFF");
  telemetryBridge.set("webGpuUltraCloudVolume", nativeActive ? (epicActive ? "STORAGE3D_128X48X128_ZERO_READBACK" : "STORAGE3D_64X32X64_ZERO_READBACK") : "OFF");
  telemetryBridge.set("webGpuUltraTemporal", nativeActive && nativePostPipeline ? `NATIVE_${nativePostPipeline.upscalerMode.toUpperCase()}_${nativePostPipeline.internalScale.toFixed(2)}X` : "OFF");
  telemetryBridge.set("webGpuUpscaler", nativeActive && nativePostPipeline ? nativePostPipeline.upscalerMode : "off");
  telemetryBridge.set("webGpuUltraInternalScale", nativeActive && nativePostPipeline ? nativePostPipeline.internalScale.toFixed(2) : "1.00");
  telemetryBridge.set("webGpuUltraInternalRes", nativeActive && nativePostPipeline ? `${nativePostPipeline.internalWidth}x${nativePostPipeline.internalHeight}` : "0x0");
  telemetryBridge.set("webGpuUltraOutputRes", nativeActive && nativePostPipeline ? `${nativePostPipeline.outputWidth}x${nativePostPipeline.outputHeight}` : "0x0");
  telemetryBridge.set("webGpuUltraScaleClamped", nativeActive && nativePostPipeline ? String(nativePostPipeline.scaleClamped) : "false");
  telemetryBridge.set("webGpuEpicCine", epicActive && nativePostPipeline?.epicCinematographyEnabled ? "on" : "off");
  telemetryBridge.set("webGpuEpicGodrays3d", epicActive && nativePostPipeline?.godrays3dEnabled ? "on" : "off");
  telemetryBridge.set("webGpuEpicSsrMode", nativeActive && nativePostPipeline ? (nativePostPipeline.stochasticSsrEnabled ? "STOCHASTIC_GGX_DENOISED" : nativePostPipeline.ssrEnabled ? "MIRROR_SSR" : "OFF") : "OFF");
  telemetryBridge.set("webGpuEpicOit", epicActive && nativePostPipeline?.oitEnabled ? "on" : "off");
  telemetryBridge.set("webGpuSoftParticles", nativeActive ? "on" : "off");
  telemetryBridge.set("webGpuMultiBounceSsgi", epicActive && nativePostPipeline?.multiBounceSsgiEnabled ? "on" : "off");
  telemetryBridge.set("webGpuCdiNdlss", nativeActive && nativePostPipeline?.cdiNdlssSrAvailable ? (nativePostPipeline.upscalerMode === "cdi-ndlss" ? "active" : "standby") : "off");
  telemetryBridge.set("webGpuCdiNdlssVer", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssVersion : "none");
  telemetryBridge.set("webGpuCdiNdlssGen", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssGen : "3");
  telemetryBridge.set("webGpuCdiNdlssParams", nativeActive && nativePostPipeline ? String(nativePostPipeline.cdiNdlssParamCount) : "0");
  telemetryBridge.set("webGpuCdiNdlssWeights", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssSrWeightsSource : "none");
  telemetryBridge.set("webGpuCdiNdlssRr", nativeActive && nativePostPipeline?.cdiNdlssRrActive ? "on" : "off");
  telemetryBridge.set("webGpuCdiNdlssTaau", nativeActive && nativePostPipeline ? (nativePostPipeline.cdiNdlssNeuralTaauActive ? "neural" : nativePostPipeline.upscalerMode === "cdi-ndlss" ? "taau-fallback" : "off") : "off");
  telemetryBridge.set("webGpuCdiNdlssStyle", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssStyle : "enhanced");
  telemetryBridge.set("webGpuCdiNdlssTier", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssBudget.tier : "OFF");
  telemetryBridge.set("webGpuCdiNdlssDrs", nativeActive && nativePostPipeline?.cdiNdlssDrsEnabled ? "on" : "off");
  telemetryBridge.set("webGpuCdiNdlssFg", (epicActive || (nativeActive && isHighWebGpu)) && nativePostPipeline?.cdiNdlssFgEnabled ? "on" : "off");
  telemetryBridge.set("webGpuCdiNdlssFgMode", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssFgMode : "off");
  telemetryBridge.set("webGpuCdiNdlssFgBackend", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssFgBackend : "off");
  telemetryBridge.set("webGpuCdiNdlssFgCuts", nativeActive && nativePostPipeline ? String(nativePostPipeline.cdiNdlssFgCuts) : "0");
  telemetryBridge.set("webGpuCdiNdlssFgRealFrames", nativeActive && nativePostPipeline ? String(nativePostPipeline.cdiNdlssFgRealFrames) : "0");
  telemetryBridge.set("webGpuCdiNdlssFgGenFrames", nativeActive && nativePostPipeline ? String(nativePostPipeline.cdiNdlssFgGenFrames) : "0");
  telemetryBridge.set("webGpuUltraSsgi", nativeActive && nativePostPipeline ? (nativePostPipeline.ssgiEnabled ? (epicActive ? (nativePostPipeline.epicCinematographyEnabled ? "SSGI_RECURRENT_1.0X_4X16_SSR" : "SSGI_RECURRENT_0.75X_4X16_SSR") : "SSGI_RECURRENT_0.5X") : "GTAO_FALLBACK") : "OFF");
  telemetryBridge.set("webGpuUltraTileShadow", tileLabel);
  telemetryBridge.set("webGpuUltraShadowRes", nativeActive && tileShadowController ? tileShadowController.effectiveResolution : "2048x2048");
  telemetryBridge.set("webGpuF16", nativeActive && webGpuUltraResult ? String(webGpuUltraResult.features.shaderF16Enabled) : "false");
  telemetryBridge.set("webGpuSubgroups", nativeActive && webGpuUltraResult ? String(webGpuUltraResult.features.subgroupsEnabled) : "false");
  telemetryBridge.set("webGpuTimestampQuery", nativeActive && webGpuUltraResult ? String(webGpuUltraResult.features.timestampQueryEnabled) : "false");
  telemetryBridge.set("webGpuBundleGroup", staticBundleGroup ? `ON_V${staticBundleGroup.version}` : "OFF");
  telemetryBridge.set("webGpuIndirectParticles", nativeActive && webGpuUltraResult ? String(webGpuUltraResult.particles.usesIndirectDraw) : "false");
  if (webGpuProfiler) {
    telemetryBridge.set("gpuFrameMs", webGpuProfiler.snapshot.frameMs.toFixed(3));
    telemetryBridge.set("gpuFroxelMs", webGpuProfiler.snapshot.froxelMs.toFixed(3));
    telemetryBridge.set("gpuHizMs", webGpuProfiler.snapshot.hizMs.toFixed(3));
    telemetryBridge.set("gpuParticlesMs", (webGpuProfiler.snapshot.particlesPhysicsMs + webGpuProfiler.snapshot.particlesCompactMs).toFixed(3));
    telemetryBridge.set("gpuNdlssSrMs", webGpuProfiler.snapshot.ndlssSrMs.toFixed(3));
    telemetryBridge.set("gpuNdlssFgMs", webGpuProfiler.snapshot.ndlssFgMs.toFixed(3));
    telemetryBridge.set("gpuFps", webGpuProfiler.snapshot.fps.toFixed(1));
  }
  telemetryBridge.set("webGpuUltraCloudShadows", nativeActive ? "VOLUME_PROJECTED_3_LAYER" : "OFF");
  telemetryBridge.set("webGpuUltraFroxel", nativeActive && nativePostPipeline?.froxelEnabled ? (epicActive ? "STORAGE3D_160X90X64_32_LIGHT" : "STORAGE3D_120X68X48_24_LIGHT") : "OFF");
  telemetryBridge.set("webGpuUltraFroxelSpace", nativeActive ? "WORLD_LOG_STORAGE3D_ZERO_READBACK" : "OFF");
  telemetryBridge.set("webGpuUltraFroxelUpdates", String(froxelUpdateCount));
  telemetryBridge.set("webGpuUltraFroxelLights", String(froxelLightCount));
  telemetryBridge.set("webGpuUltraFroxelDominant", froxelDominantLight);
  telemetryBridge.set("webGpuUltraLighting", nativeActive ? "NATIVE_CLUSTERED_LIGHTING" : "WEBGL2_FORWARD");
  telemetryBridge.set("webGpuUltraClustered", nativeActive ? "NATIVE_CLUSTERED_1024_32_24_64" : "OFF");
  telemetryBridge.set("webGpuUltraClusteredLights", String(clusteredLightCount));
  telemetryBridge.set("webGpuUltraOcean", nativeActive && ultraOceanFftEnabled ? (epicActive ? "FFT_16X128_3CASCADE_TSL_ZERO_READBACK" : "FFT_16X64_TSL_ZERO_READBACK") : "GERSTNER");
  telemetryBridge.set("webGpuUltraOceanCompute", nativeActive && ultraOceanFftEnabled ? "COMPUTE_RADIX2_ZERO_READBACK" : "OFF");
  telemetryBridge.set("webGpuUltraWaterRefl", reflModeLabel);
  telemetryBridge.set("webGpuUltraAtmosphere", nativeActive && brunetonAtmosphereEnabled ? webGpuUltraResult?.atmosphere.backend ?? "OFF" : "OFF");
  telemetryBridge.set("webGpuUltraCelestialSky", nativeActive && webGpuUltraResult ? webGpuUltraResult.celestialSky.backend : "OFF");
  telemetryBridge.set("webGpuUltraHiZ", nativeActive ? "MIN_MAX_DEPTH_STORAGE_ZERO_READBACK" : "OFF");
  telemetryBridge.set("webGpuUltraHiZLevels", nativeActive ? String(webGpuUltraResult?.hiz.levels ?? 0) : "0");
  telemetryBridge.set("webGpuUltraHiZConsumers", nativeActive ? String(nativePostPipeline?.hizConsumersCount ?? 0) : "0");
  telemetryBridge.set("webGpuCdiNdlss", nativeActive && nativePostPipeline?.cdiNdlssSrAvailable ? (nativePostPipeline.upscalerMode === "cdi-ndlss" ? "active" : "standby") : "off");
  telemetryBridge.set("webGpuCdiNdlssVer", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssVersion : "none");
  telemetryBridge.set("webGpuCdiNdlssGen", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssGen : "3");
  telemetryBridge.set("webGpuCdiNdlssParams", nativeActive && nativePostPipeline ? String(nativePostPipeline.cdiNdlssParamCount) : "0");
  telemetryBridge.set("webGpuCdiNdlssWeights", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssSrWeightsSource : "none");
  telemetryBridge.set("webGpuCdiNdlssRr", nativeActive && nativePostPipeline?.cdiNdlssRrActive ? "on" : "off");
  telemetryBridge.set("webGpuCdiNdlssTaau", nativeActive && nativePostPipeline ? (nativePostPipeline.cdiNdlssNeuralTaauActive ? "neural" : nativePostPipeline.upscalerMode === "cdi-ndlss" ? "taau-fallback" : "off") : "off");
  telemetryBridge.set("webGpuCdiNdlssStyle", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssStyle : "enhanced");
  telemetryBridge.set("webGpuCdiNdlssTier", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssBudget.tier : "OFF");
  telemetryBridge.set("webGpuCdiNdlssDrs", nativeActive && nativePostPipeline?.cdiNdlssDrsEnabled ? "on" : "off");
  telemetryBridge.set("webGpuCdiNdlssFg", (epicActive || (nativeActive && isHighWebGpu)) && nativePostPipeline?.cdiNdlssFgEnabled ? "on" : "off");
  telemetryBridge.set("webGpuCdiNdlssFgMode", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssFgMode : "off");
  telemetryBridge.set("webGpuCdiNdlssFgBackend", nativeActive && nativePostPipeline ? nativePostPipeline.cdiNdlssFgBackend : "off");
  telemetryBridge.set("webGpuCdiNdlssFgCuts", nativeActive && nativePostPipeline ? String(nativePostPipeline.cdiNdlssFgCuts) : "0");
  telemetryBridge.set("webGpuCdiNdlssFgRealFrames", nativeActive && nativePostPipeline ? String(nativePostPipeline.cdiNdlssFgRealFrames) : "0");
  telemetryBridge.set("webGpuCdiNdlssFgGenFrames", nativeActive && nativePostPipeline ? String(nativePostPipeline.cdiNdlssFgGenFrames) : "0");
  telemetryBridge.set("webGpuRenderedFrames", String(webGpuRenderedFrames));
  telemetryBridge.set("highQualityOcean", String(highQualityEnvironmentEnabled));
  telemetryBridge.setMany({
    ...cameraController.getTelemetry(),
    scenicUiHidden: String(scenicUiHidden),
  });
  telemetryBridge.set("pureAirCombat", String(pureAirCombatStart));
  telemetryBridge.set("aircraftTotal", String(air.aircraft));
  telemetryBridge.set("aircraftLive", String(air.live));
  telemetryBridge.set("aircraftBlueLive", String(air.blueLive));
  telemetryBridge.set("aircraftRedLive", String(air.redLive));
  telemetryBridge.set("airWeaponsLaunched", String(air.launches));
  telemetryBridge.set("airWeaponsActive", String(air.activeMissiles));
  telemetryBridge.set("airCombatHits", String(air.hits));
  telemetryBridge.set("airCombatKills", String(air.kills));
  telemetryBridge.set("aircraftSmoking", String(airVisuals.smoking));
  telemetryBridge.set("aircraftBurning", String(airVisuals.burning));
  telemetryBridge.set("aircraftCrashed", String(airVisuals.crashed));
  telemetryBridge.set("airChaff", String(air.chaff));
  telemetryBridge.set("airFlares", String(air.flares));
  telemetryBridge.set("airMissileWarnings", String(air.missileWarnings));
  telemetryBridge.set("airEcmDetections", String(air.ecmDetections));
  telemetryBridge.set("airStandardDamageApplications", String(
    air.standardDamageApplications,
  ));
  telemetryBridge.set("ksrMaximumSpeed", air.ksrMaximumSpeed.toFixed(2));
  const airDefenseTracks = [...combatPicture.tracks.values()].filter(
      (track) =>
        defenseTargetForSource(track.sourceId)?.entity?.kind === "missile",
    ).length,
    airDefenseAircraftTracks = [...combatPicture.tracks.values()].filter(
      (track) =>
        defenseTargetForSource(track.sourceId)?.entity?.kind === "aircraft",
    ).length,
    airDefenseMissileTracks = [...combatPicture.tracks.values()].filter(
      (track) =>
        defenseTargetForSource(track.sourceId)?.entity?.kind === "missile",
    ).length,
    airDefenseSamLaunches = interceptors.filter(
      (interceptor) => interceptor.target.entity,
    );
  telemetryBridge.set("shipAirMissileTracks", String(airDefenseTracks));
  telemetryBridge.set("shipAirAircraftTracks", String(airDefenseAircraftTracks));
  telemetryBridge.set("shipAirWeaponTracks", String(airDefenseMissileTracks));
  telemetryBridge.set("shipAirMissileTrackStates", [...combatPicture.tracks.values()]
    .filter((track) => defenseTargetForSource(track.sourceId)?.entity?.kind === "missile")
    .map((track) => `${track.sourceId}:${track.quality.toFixed(2)}:${track.solutionQuality.toFixed(2)}:${track.altitudeKnown ? "3d" : "2d"}:${track.age.toFixed(2)}`)
    .join("|"));
  telemetryBridge.set("mk10LauncherStates", mk10Launchers
    .map((launcher) => `${launcher.name}:${launcher.phase}:${launcher.pending ? defenseSourceForTarget(launcher.pending.target) : "none"}`)
    .join("|"));
  telemetryBridge.set("shipAirMissileKills", String(airDefenseHardKills.size));
  telemetryBridge.set("airDefenseLegacyRegistrations", String(
    missiles.filter((target) => target.entity).length,
  ));
  telemetryBridge.set("airDefenseLegacyFields", String(
    [...airDefenseTargets.values()].reduce(
      (count, target) =>
        count +
        [
          "age",
          "history",
          "path",
          "speedFactor",
          "launchAt",
          "aimOffset",
          "bank",
          "externalAirEntityId",
          "externalAirCategory",
          "externalAirMissileId",
          "externalDisplayName",
        ].filter((field) => field in target).length,
      0,
    ),
  ));
  telemetryBridge.set("airDefenseMissingEntityRefs", String(
    [...airDefenseTargets.values()].filter((target) => !target.entity).length,
  ));
  telemetryBridge.set("airDefenseNonTargetableEntities", String(
    [...airDefenseTargets.values()].filter(
      (target) => typeof target.entity?.applyDamage !== "function",
    ).length,
  ));
  telemetryBridge.set("airDefenseAmbiguousKindFields", String(
    allDefenseTargets().filter((target) => "kind" in target).length,
  ));
  telemetryBridge.set("shipSamShots", String(airDefenseSamLaunches.length));
  telemetryBridge.set("airDefenseLaunchers", airDefenseSamLaunches
    .map(
      (interceptor) =>
        `${interceptor.mesh.userData.launcherLabel}/${interceptor.mesh.userData.launchPoint}`,
    )
    .join("|"));
  telemetryBridge.set("airDefenseTargetCategories", airDefenseSamLaunches
    .map((interceptor) => interceptor.target.entity?.kind)
    .join("|"));
  telemetryBridge.set("airDefenseTargetNames", airDefenseSamLaunches
    .map((interceptor) => interceptor.target.displayName)
    .join("|"));
  telemetryBridge.set("shipInterceptorVisuals", airDefenseSamLaunches
    .map((interceptor) => `${interceptor.weapon}:${interceptor.mesh.userData.weaponVisualId ?? "missing"}:${interceptor.mesh.userData.forwardAxis ?? "missing"}`)
    .join("|"));
  telemetryBridge.set("shipInterceptorBoostersSeparated", String(
    airDefenseSamLaunches.filter((interceptor) => interceptor.mesh.userData.boosterSeparated).length,
  ));
  telemetryBridge.set("threatVisuals", missiles
    .filter((missile) => missile.mesh.visible)
    .map((missile) => `${missile.threatType}:${missile.mesh.userData.weaponVisualId ?? "missing"}:${missile.mesh.userData.forwardAxis ?? "missing"}`)
    .join("|"));
  const latestAar = aarSnapshots[aarSnapshots.length - 1];
  telemetryBridge.set("aarAircraftCount", String(latestAar?.aircraft.length ?? 0));
  telemetryBridge.set("aarAirWeaponCount", String(latestAar?.airWeapons.length ?? 0));
  telemetryBridge.set("aarAirDecoyCount", String(latestAar?.airDecoys.length ?? 0));
  telemetryBridge.set("aarAewCommandCount", String(latestAar?.aewCommands?.length ?? 0));
  telemetryBridge.set("aarDecisionAuditCount", String(latestAar?.decisions?.length ?? 0));
  telemetryBridge.set("aarDecisionAudits", (latestAar?.decisions ?? [])
    .map((decision) => `${decision.platformId}:${decision.commsState}:${decision.action}:${decision.trackSource}:${decision.targetId ?? "none"}:${decision.bestTrackId ?? "none"}:${decision.weaponAuthority ? "weapon" : "cue"}:${decision.reason.replace(/[|:]/g, "-")}`)
    .join("|"));
  telemetryBridge.set("scenarioAarEvents", aarEvents
    .filter((event) => /SPACE WEATHER|COMMS WINDOW|LOST COMMS|TRACK CONFLICT|SCENARIO OBJECTIVE|SCENARIO GUIDANCE/.test(event.text))
    .map((event) => `${event.time.toFixed(1)}:${event.text}`)
    .join("|"));
  telemetryBridge.set("fleetNetworkAarEvents", aarEvents
    .filter((event) => /^FLEET LINK11 (POLL|TRANSMIT|DELIVER|DROP)/.test(event.text))
    .map((event) => `${event.time.toFixed(1)}:${event.text}`)
    .join("|"));
  telemetryBridge.set("airMissionStates", airCombat.aircraft
    .map((aircraft) => `${aircraft.id}:${aircraft.mission}`)
    .join(","));
  const link16Diagnostics = airCombat.link16Diagnostics();
  const link11Diagnostics = airCombat.link11Diagnostics();
  telemetryBridge.set("link11Queued", String(link11Diagnostics.queued));
  telemetryBridge.set("link11Transmitted", String(link11Diagnostics.transmitted));
  telemetryBridge.set("link11Delivered", String(link11Diagnostics.delivered));
  telemetryBridge.set("link11MeanDelay", link11Diagnostics.meanDelay.toFixed(3));
  telemetryBridge.set("link11RollCalls", String(link11Diagnostics.rollCalls));
  telemetryBridge.set("link11Ncs", link11Diagnostics.netControlStation ?? "");
  telemetryBridge.set("link11CycleSeconds", String(link11Diagnostics.cycleSeconds));
  telemetryBridge.set("link11Participants", airCombat.link11Participants().join("|"));
  telemetryBridge.set("aewCommandStates", airCombat.aewCommands(elapsed)
    .map(command=>`${command.participantId}:${command.controllerId}:${command.mode}:${command.controllerTrackId}:${command.quality.toFixed(2)}:${command.uncertainty.toFixed(1)}`)
    .join("|"));
  telemetryBridge.set("aewEventLog", airCombat.events
    .filter(event=>/AEW COMMAND RECEIVED|E-2C Hawkeye DETECT|Tu-126 Moss DETECT/.test(event.text))
    .map(event=>`${event.time.toFixed(2)}:${event.text}`).join("|"));
  telemetryBridge.set("link16Queued", String(link16Diagnostics.queued));
  telemetryBridge.set("link16Transmitted", String(link16Diagnostics.transmitted));
  telemetryBridge.set("link16Delivered", String(link16Diagnostics.delivered));
  telemetryBridge.set("link16DroppedCapacity", String(link16Diagnostics.droppedCapacity));
  telemetryBridge.set("link16DroppedLink", String(link16Diagnostics.droppedLink));
  telemetryBridge.set("link16DroppedDuplicate", String(link16Diagnostics.droppedDuplicate));
  telemetryBridge.set("link16MeanDelay", link16Diagnostics.meanDelay.toFixed(3));
  telemetryBridge.set("link16AircraftTracks", String(
    airCombat.aircraft.reduce(
      (total, aircraft) => total + aircraft.networkTracks.size,
      0,
    ),
  ));
  telemetryBridge.set("datalinkEra", datalinkEraInput.value);
  telemetryBridge.set("link16Enabled", String(link16Input.checked));
  telemetryBridge.set("cecAvailable", String(
    DATALINK_ERAS[datalinkEraInput.value as DatalinkEra].cecAvailable,
  ));
  const cecFleet = fleetIntegration?.cecDiagnostics();
  const cecRoster = cecRuntime.network.roster.map((participant) => participant.id);
  const cecAirTracks = (airCombat.group.userData.cecTracks as readonly { id:string; targetId:string; contributors?:readonly string[]; quality?:number; engagementQuality?:string; fusionAge?:number }[] | undefined) ?? [];
  const cecTracks = [...(cecFleet?.tracks ?? []), ...cecAirTracks].filter((track, index, all) => all.findIndex((candidate) => candidate.id === track.id) === index);
  telemetryBridge.set("cecState", cecFleet?.enabled || cecRoster.length || cecAirTracks.length ? "ACTIVE" : "OFF");
  telemetryBridge.set("cecParticipants", (cecFleet?.roster?.length ? cecFleet.roster : cecRoster).join("|"));
  telemetryBridge.set("cecTrackIds", cecTracks.map((track) => track.id).join("|"));
  telemetryBridge.set("cecTrackContributors", cecTracks.map((track) => `${track.id}:${(track.contributors ?? []).join("+")}`).join("|"));
  telemetryBridge.set("cecTrackAges", cecTracks.map((track) => { const view = track as { id:string; age?:number; fusionAge?:number }; return `${view.id}:${(view.age ?? view.fusionAge ?? 0).toFixed(2)}`; }).join("|"));
  telemetryBridge.set("cecEnabled", String(Boolean(airCombat.group.userData.cecEnabled)));
  telemetryBridge.set("cecMeasurementCount", String((airCombat.group.userData.cecMeasurementCount as number | undefined) ?? cecRuntime.measurements.length));
  telemetryBridge.set("cecPendingMessages", String((airCombat.group.userData.cecPendingMessages as number | undefined) ?? cecRuntime.network.pending));
  telemetryBridge.set("cecAirState", String(airCombat.group.userData.cecState ?? "unknown"));
  telemetryBridge.set("link16Participants", airCombat.link16Participants().join("|"));
  telemetryBridge.set("link16TrackStates", airCombat.aircraft
    .map((aircraft) => `${aircraft.id}:${aircraft.networkTracks.size}`)
    .join("|"));
  telemetryBridge.set("link16ShipCues", String(
    airCombat.link16CuesFor("blue-surface-ship").length,
  ));
  writeSovietAirDiagnostics(
    telemetryBridge.datasetSink,
    airCombat,
    elapsed,
    sovietCommandEraInput.value,
    sovietCommandInput.checked,
  );
  const networkObservation = airCombat.tacticalNetworkObservation(elapsed);
  telemetryBridge.set("datalinkDecisionLog", networkObservation.decisions
    .map((decision) => `${decision.time.toFixed(2)}:${decision.network}:${decision.kind}:${decision.participantId}:${decision.trackId}`)
    .join("|"));
  telemetryBridge.set("aarDatalinkNodes", String(latestAar?.datalink?.nodes.length ?? 0));
  telemetryBridge.set("aarDatalinkTracks", String(latestAar?.datalink?.tracks.length ?? 0));
  telemetryBridge.set("aarSovietC2Nodes", String(latestAar?.sovietC2?.nodes.length ?? 0));
  telemetryBridge.set("aarSovietC2Commands", String(latestAar?.sovietC2?.gciCommands.length ?? 0));
  telemetryBridge.set("aarSovietC2Areas", String(latestAar?.sovietC2?.maritimeAreas.length ?? 0));
  telemetryBridge.set("aarSovietC2Orders", String(latestAar?.sovietC2?.fleetOrders.length ?? 0));
  telemetryBridge.set("aarSovietC2Salvos", String(latestAar?.sovietC2?.salvoAssignments.length ?? 0));
  telemetryBridge.set("aarSovietC2Events", String(
    aarEvents.filter((event) => /SOVIET (?:C2|GCI COMMAND|STRATEGIC TARGET-AREA CUE|FLEET MISSION ORDER|SALVO RELEASE PLAN)/.test(event.text)).length,
  ));
  telemetryBridge.set("aarDatalinkEvents", String(
    aarEvents.filter((event) => /LINK1[16] (?:POLL|TRANSMIT|DELIVER|DROP|CUE|ORGANIC)/.test(event.text)).length,
  ));
  telemetryBridge.set("aircraftShipRangesKm", airCombat.aircraft
    .map(
      (aircraft) =>
        `${aircraft.id}:${(aircraft.position.distanceTo(defender.position) / worldUnitsPerKm).toFixed(1)}`,
    )
    .join("|"));
  telemetryBridge.set("airThrustStates", airCombat.aircraft
    .map(
      (aircraft) =>
        `${aircraft.id}:${aircraft.thrustMode}:${aircraft.afterburnerRemaining.toFixed(1)}:${aircraft.infraredSignature.toFixed(2)}`,
    )
    .join("|"));
  telemetryBridge.set("airThrustEventLog", airCombat.events
    .filter((event) => event.kind === "maneuver" && event.text.includes("THRUST"))
    .map((event) => `${event.time.toFixed(2)}:${event.text}`)
    .join("|"));
  telemetryBridge.set("passiveSensorStates", airCombat.aircraft
    .map((aircraft) => `${aircraft.id}:${aircraft.emconMode}:IRST=${aircraft.definition.passiveSensors?.irst ? "ON" : "OFF"}:ESM=${aircraft.definition.passiveSensors?.esm ? "ON" : "OFF"}:TRACKS=${aircraft.passiveTracks.size}`)
    .join("|"));
  telemetryBridge.set("passiveTrackCount", String(airCombat.aircraft.reduce((count, aircraft) => count + aircraft.passiveTracks.size, 0)));
  telemetryBridge.set("advancedAirManeuverLog", airCombat.events
    .filter((event) => event.kind === "maneuver" && event.text.includes(" BVR "))
    .map((event) => `${event.time.toFixed(2)}:${event.text}`)
    .join("|"));
  telemetryBridge.set("airEscortAssignments", airCombat.aircraft
    .filter((aircraft) => aircraft.mission === "escort")
    .map((aircraft) => `${aircraft.id}->${aircraft.protectedId ?? "none"}`)
    .join(","));
  telemetryBridge.set("airFormationStates", airCombat.aircraft
    .map(
      (aircraft) =>
        `${aircraft.id}:${aircraft.formationStatus}:${Number.isFinite(aircraft.formationError) ? aircraft.formationError.toFixed(1) : "lost"}`,
    )
    .join(","));
  telemetryBridge.set("airShipHits", String(airShipHits));
  telemetryBridge.set("airShipDamage", airShipDamage.toFixed(1));
  telemetryBridge.set("airWeaponLaunchLog", airCombat.events
    .filter((event) => event.kind === "launch")
    .map((event) => event.text)
    .join("|"));
  telemetryBridge.set("airWeaponLaunchAssignments", airCombat.events
    .filter((event) => event.kind === "launch")
    .map((event) =>
      `${event.launchId ?? "unknown"}:${event.entityId ?? "unknown"}:` +
      `${event.weaponId ?? "unknown"}:${event.targetTrackId ?? "unknown"}`)
    .join("|"));
  telemetryBridge.set("airSeekerEventLog", airCombat.events
    .filter(
      (event) =>
        (event.kind === "detect" && event.text.includes("SEEKER ACQUIRED")) ||
        event.kind === "guidance",
    )
    .map((event) => event.text)
    .join("|"));
  telemetryBridge.set("airWeaponHitLog", airCombat.events
    .filter((event) => event.kind === "hit" || event.kind === "kill")
    .map((event) => event.text)
    .join("|"));
  telemetryBridge.set("airDamageEventLog", airCombat.events
    .filter((event) => event.kind === "damage")
    .map((event) => event.text)
    .join("|"));
  telemetryBridge.set("advancedAirDamageStates", airCombat
    .damageManagementDiagnostics()
    .map((entry) =>
      `${entry.aircraftId}:${entry.mode}:${entry.trimYawDeg.toFixed(2)}:` +
      `${entry.maximumBankDeg.toFixed(1)}:${entry.maximumLoadFactor.toFixed(2)}:` +
      `${entry.fuelLeakPerSecond.toFixed(3)}:${entry.radarOperational}`)
    .join("|"));
  telemetryBridge.set("airReleaseAuthorizationLog", airCombat.events
    .filter((event) => event.text.includes("RELEASE AUTHORIZED"))
    .map((event) => event.text)
    .join("|"));
  telemetryBridge.set("airCountermeasureEventLog", airCombat.events
    .filter((event) => event.kind === "countermeasure")
    .map((event) => `${event.time.toFixed(2)}:${event.text}`)
    .join("|"));
  telemetryBridge.set("shipSrbocRounds", String(srbocRounds));
  telemetryBridge.set("shipSrbocRoundsInFlight", String(srbocRoundsInFlight.length));
  telemetryBridge.set("shipChaffClouds", String(
    chaffClouds.filter((cloud) => cloud.side === "ship").length,
  ));
  telemetryBridge.set("airHardpointStates", airCombat.aircraft
    .flatMap((aircraft) =>
      aircraft.hardpoints.map(
        (hardpoint) =>
          `${aircraft.id}:${hardpoint.id}:${hardpoint.state}:${hardpoint.weaponId ?? "none"}`,
      ),
    )
    .join("|"));
  telemetryBridge.set("airWeaponReleaseAges", airCombat.missiles
    .map(
      (missile) =>
        `${missile.id}:${missile.releaseAge.toFixed(2)}:${missile.ignitionDelay.toFixed(2)}`,
    )
    .join("|"));
  const airStates = airCombat.aircraft.map(
    (aircraft) =>
      `${aircraft.id}:${aircraft.state}:${aircraft.position.y.toFixed(1)}:${aircraft.velocity.length().toFixed(1)}`,
  );
  telemetryBridge.set("aircraftStates", airStates.join(","));
  telemetryBridge.set("airWeaponPhases", airCombat.missiles
    .map(
      (missile) =>
        `${missile.definition.name}:${missile.phase}:${missile.seekerAcquired}`,
    )
    .join(","));
  telemetryBridge.set("airWeaponKinematics", airCombat.missiles
    .map((missile) =>
      [missile.id, missile.definition.id, missile.phase,
        missile.age.toFixed(1), missile.position.y.toFixed(1),
        missile.maximumAltitude.toFixed(1), missile.velocity.length().toFixed(2),
        missile.launchRange.toFixed(1), missile.launchRtr.toFixed(1),
        missile.launchRmax.toFixed(1), missile.seekerAcquired ? "ACTIVE" : "COMMAND"].join(":"),
    )
    .join("|"));
  telemetryBridge.set("surfaceEsmCueQuality", surfaceEsmCue.quality.toFixed(3));
  telemetryBridge.set("surfaceEsmCueAge", Number.isFinite(surfaceEsmCue.age)
    ? surfaceEsmCue.age.toFixed(2)
    : "infinity");
  }
  if (oceanValidationMode === "splash" && !oceanValidationSplashTriggered && elapsed >= 4) {
    oceanValidationSplashPosition.copy(defender.position).add(new THREE.Vector3(-38, 0, 18));
    addOceanSplash(oceanValidationSplashPosition, 1.8);
    oceanValidationSplashTriggered = true;
    telemetryBridge.set("oceanValidationSplash", "triggered");
  }
  if (particleValidationMode && !particleValidationTriggered && elapsed >= 4) {
    const position = defender.position.clone().add(new THREE.Vector3(-12, 0.2, 12));
    if (particleValidationMode === "spray") addOceanSplash(position, 2.2);
    else if (particleValidationMode === "debris") webGpuUltraResult?.particles?.emit({
      kind: "debris", position: position.clone().setY(8),
      velocity: new THREE.Vector3(0.4, 0, -0.2), count: 680, energy: 5.8, seed: 41,
    });
    else if (particleValidationMode === "chaff") webGpuUltraResult?.particles?.emit({
      kind: "chaff", position: position.clone().setY(18),
      velocity: new THREE.Vector3(0.7, 0.1, -0.25), count: 1600, energy: 0.8, seed: 57,
    });
    particleValidationTriggered = true;
    telemetryBridge.set("particleValidation", particleValidationMode);
  }
  if (clusteredLightingValidation && !clusteredValidationTriggered && elapsed >= 4) {
    createExplosion(defender.localToWorld(new THREE.Vector3(-5, 10, 6)));
    clusteredValidationTriggered = true;
    telemetryBridge.set("clusteredValidation", "explosion");
  }
  const gpuParticleRuntime = webGpuUltraResult?.particles;
  if (isNativeWebGpu && webGpuUltraStatus === "active" && gpuParticlesEnabled && gpuParticleRuntime && bootedRenderer.webgpuRenderer) {
    const phyTimer = webGpuProfiler?.particlesTimer;
    if (phyTimer) {
      try { phyTimer.begin(); } catch { /* ignore */ }
    }
    const compactTimer = webGpuProfiler?.createPassTimer("particlesCompact") ?? null;
    gpuParticleRuntime.update(bootedRenderer.webgpuRenderer, realDt, elapsed, compactTimer);
    if (phyTimer) {
      void phyTimer.end().then((res) => {
        if (res && Number.isFinite(res.delta)) webGpuProfiler?.recordParticlesPhysicsMs(res.delta);
      }).catch(() => { /* ignore */ });
    }
    const particleDiagnostics = gpuParticleRuntime.diagnostics();
    telemetryBridge.set("webGpuParticles", `STORAGE_${gpuParticleRuntime.capacity}_ZERO_READBACK`);
    telemetryBridge.set("webGpuParticleActive", String(particleDiagnostics.active));
    telemetryBridge.set("webGpuParticleEmitted", String(particleDiagnostics.emitted));
    telemetryBridge.set("webGpuParticleUpdates", String(particleDiagnostics.updates));
    telemetryBridge.set("webGpuParticlePath", particleDiagnostics.path);
  } else telemetryBridge.set("webGpuParticles", "OFF");
  // Advance continuous 24-hour dynamic time-of-day system
  const todStep = timeOfDayController.advance(running ? realDt : 0);
  if (todStep.changed) {
    applyDynamicLightingFrame(todStep.preset, false);
  }
  const nightOpticalPenaltyVal = (activeLightingPreset.nightMix ?? 0) > 0.72 ? 0.12 : 0;
  telemetryBridge.set("timeOfDayHour", timeOfDayController.getHour().toFixed(2));
  telemetryBridge.set("timeOfDayPhase", activeLightingPreset.phaseLabel ?? "GOLDEN");
  telemetryBridge.set("timeOfDayFlowRate", String(timeOfDayController.getFlowRate()));
  telemetryBridge.set("sunAltitudeDeg", activeLightingPreset.sunAltitudeDeg.toFixed(1));
  telemetryBridge.set("moonAltitudeDeg", (activeLightingPreset.moonAltitudeDeg ?? -20).toFixed(1));
  telemetryBridge.set("shadowCaster", activeLightingPreset.shadowCaster ?? "sun");
  telemetryBridge.set("dynamicSkyUpdates", String(webGpuUltraResult?.dynamicSky.getUpdateCount() ?? 0));
  telemetryBridge.set("dynamicIblActive", String(dynamicIblActive));
  telemetryBridge.set("shipNocturnalFactor", (activeLightingPreset.shipLightFactor ?? 0).toFixed(2));
  telemetryBridge.set("nightOpticalPenalty", nightOpticalPenaltyVal.toFixed(2));
  ocean.update(elapsed, camera.position);
  highQualityEnvironment.update(elapsed, camera.position);
  auroraRuntime.update(elapsed, camera.position);
  arcticCoastBackdrop.update(elapsed);
  tacticalNetworkRuntime.update(elapsed);
  const ewPulse = defender.userData.ewPulse as THREE.Group | undefined,
    ewThreat = missiles.some((m) => m.mesh.visible && m.phase === "terminal"),
    ecmHealth = subsystemHealth("ecm");
  if (ewPulse) {
    ewPulse.visible = shipEcmEnabled && ecmHealth > 0.05 && ewThreat;
    ewPulse.children.forEach((ring, index) => {
      const phase = (elapsed * 0.72 + index / 3) % 1,
        material = (ring as THREE.Mesh).material;
      if (material instanceof THREE.MeshBasicMaterial) {
        ring.scale.setScalar(0.55 + phase * 0.8);
        material.opacity = 0.2 * (1 - phase) * ecmHealth;
      }
    });
  }
  let activeThreatParticles = 0;
  missiles.forEach((m, index) => {
    if (!m.mesh.visible) return;
    const selection = m.mesh.userData.selection as THREE.Mesh | undefined;
    if (selection?.visible) {
      const parentWorld = m.mesh.getWorldQuaternion(new THREE.Quaternion());
      selection.quaternion.copy(
        parentWorld.invert().multiply(camera.quaternion),
      );
    }
    const pulse = 0.88 + Math.sin(elapsed * 19 + index * 1.7) * 0.12;
    const particleTrail = m.mesh.userData.particleTrail as
      ThreatParticleTrail | undefined;
    if (particleTrail) {
      updateThreatParticleTrail(
        particleTrail,
        elapsed + index * 0.17,
        0.9 + pulse * 0.12,
        !!m.mesh.userData.seaMistActive,
      );
      activeThreatParticles += m.mesh.userData.particleCount ?? 0;
    }
    const shock = m.mesh.userData.shockCone as THREE.Mesh | undefined;
    if (shock)
      (shock.material as THREE.MeshBasicMaterial).opacity =
        0.09 + pulse * 0.035;
  });
  telemetryBridge.set("activeThreatParticles", String(activeThreatParticles));
  telemetryBridge.set("simulationElapsed", elapsed.toFixed(3));
  updateShipWeaponVisuals(realDt);
  updateCamera(realDt);
  nightSubjectFill.update(camera);
  if (isNativeWebGpu && webGpuUltraStatus === "active" && webGpuUltraResult && elapsed - lastFroxelUpdateAt >= 0.08) {
    lastFroxelUpdateAt = elapsed;
    const activePointLights: THREE.PointLight[] = [];
    scene.traverseVisible((obj) => {
      if (obj instanceof THREE.PointLight && obj.intensity > 0.05 && activePointLights.length < 24) {
        activePointLights.push(obj);
      }
    });
    clusteredLightCount = activePointLights.length;
    froxelLightCount = activePointLights.length;
    froxelDominantLight = activePointLights[0]
      ? `${activePointLights[0].color.getHexString()}:${activePointLights[0].intensity.toFixed(2)}`
      : "none";
    webGpuUltraResult.froxel.update(
      camera,
      activePointLights,
      elapsed,
      activeLightingPreset.shadowLightDirection ?? activeLightingPreset.sunDirection,
      webGpuProfiler?.createPassTimer("froxel") ?? null,
      {
        sunColorHex: activeLightingPreset.shadowCaster === "moon"
          ? (activeLightingPreset.moonColor ?? 0xbdd8f5)
          : activeLightingPreset.sunColor,
        ambientColorHex: activeLightingPreset.ambientSkyColor,
        mistScale: activeLightingPreset.fogMistScale ?? 1.0,
        nightMix: activeLightingPreset.nightMix,
      },
    );
    froxelUpdateCount++;
  }
  const godRayLightDir = activeLightingPreset.shadowLightDirection ?? activeLightingPreset.sunDirection;
  const sunWorldPoint = camera.position
    .clone()
    .addScaledVector(godRayLightDir, camera.far * 0.72);
  const sunScreen = sunWorldPoint.project(camera);
  const sunScreenX = sunScreen.x * 0.5 + 0.5;
  const sunScreenY = sunScreen.y * 0.5 + 0.5;
  const sunVisible = sunScreen.z > -1 && sunScreen.z < 1 &&
    sunScreen.x > -1.25 && sunScreen.x < 1.25 && sunScreen.y > -1.25 && sunScreen.y < 1.25;
  const godRayBase = activeLightingPreset.shadowCaster === "moon" ? 0.28 : 0.72;
  const sunElev = activeLightingPreset.sunDirection.y;
  const is3dGodrays = Boolean(nativePostPipeline?.godrays3dEnabled);
  const godrayElevStrength = sunElev <= 0.02 || activeLightingPreset.shadowCaster === "moon"
    ? 0
    : sunElev < 0.36
      ? THREE.MathUtils.lerp(0.38, 0.58, THREE.MathUtils.smoothstep(sunElev, 0.02, 0.16)) *
        (1.0 - THREE.MathUtils.smoothstep(sunElev, 0.22, 0.36) * 0.48)
      : THREE.MathUtils.lerp(0.30, 0.12, THREE.MathUtils.smoothstep(sunElev, 0.36, 0.78));
  const godRayStrength = !highQualityEnvironmentEnabled || auroraRuntime.active
    ? 0
    : is3dGodrays
      ? godrayElevStrength
      : sunVisible
        ? godRayBase
        : 0;
  const followedMissile = cameraController.mode.kind === "missile-chase" &&
    (interceptors.some((item) => item.mesh.visible) || missiles.some((item) => item.mesh.visible));
  if (cinematicAtmospherePass) {
    cinematicAtmospherePass.uniforms.sunPosition.value.set(sunScreenX, sunScreenY);
    cinematicAtmospherePass.uniforms.godRayStrength.value = godRayStrength;
    cinematicAtmospherePass.uniforms.chromaticAberration.value = followedMissile ? 0.72 : 0;
  }
  if (nativePostPipeline) {
    nativePostPipeline.uSunPosition.value.set(sunScreenX, sunScreenY);
    nativePostPipeline.uGodRayStrength.value = godRayStrength;
    nativePostPipeline.uGodRayColor.value.copy(sun.color);
    nativePostPipeline.uChromaticAberration.value = followedMissile ? 0.72 : 0;
  }
  telemetryBridge.set("environmentSunScreen", `${sunScreen.x.toFixed(3)},${sunScreen.y.toFixed(3)},${sunScreen.z.toFixed(3)}`);
  telemetryBridge.set("environmentGodRayStrength", godRayStrength.toFixed(2));
  telemetryBridge.set("environmentSunVisible", String(sunVisible));
  const assetDetailQuality = isEpicObservatory
    ? "epic"
    : webGpuUltraInput.checked
      ? "ultra"
      : highQualityEnvironmentEnabled
        ? "high"
        : "low";
  updateRegisteredAssetDetailLods(scene, camera.position, assetDetailQuality, isEpicObservatory ? 2.0 : 1.0);
  telemetryBridge.set("assetDetailQuality", assetDetailQuality);
  updateShipLights();
  const animateFunnelExhaust = (shipObj: THREE.Object3D | null | undefined, speedKt: number) => {
    const puffs = shipObj?.userData.smokePuffs as THREE.Mesh[] | undefined;
    const origins = shipObj?.userData.funnelOrigins as THREE.Vector3[] | undefined;
    if (!puffs?.length || !origins?.length) return;
    const drift = 2.6 + speedKt * 0.22;
    puffs.forEach((puff, index) => {
      const origin = origins[index % origins.length];
      const life = (elapsed * 0.28 + index / puffs.length) % 1;
      puff.position.set(
        origin.x - life * drift,
        origin.y + life * (3.8 + speedKt * 0.04),
        origin.z + Math.sin(index * 2.1 + life * 4) * (0.25 + life * 0.65),
      );
      if (shipObj) {
        const invShipQ = shipObj.getWorldQuaternion(new THREE.Quaternion()).invert();
        puff.quaternion.copy(invShipQ).multiply(camera.quaternion);
      }
      puff.scale.setScalar(0.55 + life * 1.9);
      (puff.material as THREE.MeshBasicMaterial).opacity = 0.085 * (1 - life);
    });
  };
  animateFunnelExhaust(defender, shipSpeedKnots);
  animateFunnelExhaust(enemyPlatform?.model, enemyPlatform?.speedKnots ?? 0);
  if (defender.userData.flag) {
    const flagMesh = defender.userData.flag as THREE.Mesh;
    const flagPositions = flagMesh.geometry.attributes
      .position as THREE.BufferAttribute;
    const halfW = ((flagMesh.geometry as THREE.PlaneGeometry).parameters?.width ?? 2.6) * 0.5;
    for (let i = 0; i < flagPositions.count; i++) {
      const x = flagPositions.getX(i),
        y = flagPositions.getY(i),
        // Pin hoist edge (+halfW) strictly to mast gaff (displacement = 0); wave flows toward fly (-halfW)!
        free = THREE.MathUtils.clamp((halfW - x) / (halfW * 2), 0, 1);
      flagPositions.setZ(
        i,
        Math.sin(elapsed * 5.2 + x * 2.6 + y * 0.7) * 0.28 * free * free,
      );
    }
    flagPositions.needsUpdate = true;
  }
  shipDamageEffects.forEach((effect) => {
    effect.fire.scale.setScalar(
      0.8 + Math.sin(elapsed * 13 + effect.seed) * 0.22,
    );
    effect.light.intensity = 3.5 + Math.sin(elapsed * 17 + effect.seed) * 1.5;
    effect.smoke.forEach((puff, index) => {
      const life =
        (elapsed * 0.28 + index / effect.smoke.length + effect.seed) % 1;
      puff.position.set(
        -life * 2,
        1 + life * 9,
        Math.sin(effect.seed + index * 1.7) * 0.7,
      );
      puff.scale.setScalar(0.5 + life * 2.4);
      (puff.material as THREE.MeshBasicMaterial).opacity = 0.32 * (1 - life);
    });
  });
  if (damagePreviewParam && !damagePreviewApplied && running && ["light", "heavy", "destroyed"].includes(damagePreviewParam)) {
    damagePreviewApplied = true;
    defenderDamageController.applyPreset(damagePreviewParam, elapsed + 4.2);
    if (damagePreviewParam === "destroyed") hullIntegrity = 0;
    else if (damagePreviewParam === "heavy") hullIntegrity = 38;
    else if (damagePreviewParam === "light") hullIntegrity = 76;
  }
  if (!damagePreviewApplied) {
    const defenderSubHealth = new Map<string, number>(
      subsystemList.map((s) => [s.id, s.health]),
    );
    const hullLost = Math.max(0, 100 - hullIntegrity);
    defenderDamageController.syncDamageState({
      hullIntegrity,
      fireIntensity: Math.min(100, hullLost * 0.95 + defenderDamageController.breachCount * 10),
      flooding: Math.min(100, hullLost * 0.85),
      destroyed: hullIntegrity <= 0,
      subsystemHealth: defenderSubHealth,
      sensorFaceHealth: fixedSensorFaceHealth() ?? undefined,
    });
  }
  defenderDamageController.update(elapsed, running ? realDt : 0, {
    speedKnots: shipSpeedKnots,
    headingRad: defender.rotation.y,
    baseY: 0,
  });
  if (enemyPlatform && enemyPlatformDamageController) {
    const eHullLost = Math.max(0, 100 - enemyPlatform.hullIntegrity);
    enemyPlatformDamageController.syncDamageState({
      hullIntegrity: enemyPlatform.hullIntegrity,
      fireIntensity: Math.min(100, eHullLost * 0.95 + enemyPlatformDamageController.breachCount * 10),
      flooding: Math.min(100, eHullLost * 0.85),
      destroyed: enemyPlatform.destroyed,
      subsystemHealth: enemyPlatform.subsystemHealth,
    });
    enemyPlatformDamageController.update(elapsed, running ? realDt : 0, {
      speedKnots: enemyPlatform.speedKnots,
      headingRad: enemyPlatform.model.rotation.y,
      baseY: 0,
    });
  }
  telemetryBridge.set("shipDamageBreaches", String(defenderDamageController.breachCount));
  telemetryBridge.set("shipDamageStage", defenderDamageController.stage);
  telemetryBridge.set("shipListDeg", defenderDamageController.listDeg.toFixed(1));
  telemetryBridge.set("enemyDamageBreaches", String(enemyPlatformDamageController?.breachCount ?? 0));
  if (running) {
    clusterMunitionRuntime.update(realDt);
    speculativeRuntime.updateEffects(realDt, camera.position);
    flashveilDazzleOverlay.style.opacity = speculativeRuntime.getDazzleIntensity().toFixed(3);
  }
  const specTel = speculativeRuntime.getTelemetry(elapsed);
  telemetryBridge.set("flashveilFlashes", String(specTel.flashveilFlashes));
  telemetryBridge.set("flashveilStage", specTel.flashveilStage);
  telemetryBridge.set("flashveilDustClouds", String(specTel.flashveilDustClouds));
  telemetryBridge.set("flashveilCiwsBlinded", String(specTel.flashveilCiwsBlinded));
  telemetryBridge.set("flashveilRadarVeilActive", String(specTel.flashveilRadarVeilActive));
  telemetryBridge.set("p105RcsBursts", String(specTel.p105RcsBursts));
  telemetryBridge.set("rim165RcsBursts", String(specTel.rim165RcsBursts));
  telemetryBridge.set("rim165Intercepts", String(specTel.rim165Intercepts));
  telemetryBridge.set("clusterStage", clusterMunitionRuntime.getStage());
  telemetryBridge.set("clusterActiveSubmunitions", String(clusterMunitionRuntime.getActiveSubmunitionCount()));
  telemetryBridge.set("clusterActiveJets", String(clusterMunitionRuntime.getActiveJetCount()));
  telemetryBridge.set("clusterCiwsKills", String(clusterMunitionRuntime.getCiwsKills()));
  telemetryBridge.set("clusterTotalImpacts", String(clusterMunitionRuntime.getTotalImpacts()));
  telemetryBridge.set("clusterSubsystemsHit", String(clusterSubsystemsHitCount));
  uiScheduler.tick(now, realDt);
  if (isNativeWebGpu && nativePostPipeline) {
    tagOpaqueHullLayers(scene);
    tileShadowController?.update(activeLightingPreset.sunDirection, defender.position);
    if (godraySun) {
      godraySun.position.copy(sun.position);
      godraySun.target.position.copy(sun.target.position);
      godraySun.target.updateMatrixWorld();
    }
    if (!webGpuFrameInFlight) {
      webGpuFrameInFlight = true;
      nativePostPipeline.setCamera(camera);
      const rTimer = webGpuProfiler?.renderTimer;
      if (rTimer) {
        try { rTimer.begin(); } catch { /* ignore */ }
      }
      const stepIsReal = activeCdiNdlssFgEnabled ? fgSubFrameIdx === 0 : true;
      const fgTimer = activeCdiNdlssFgEnabled ? (webGpuProfiler?.createPassTimer("ndlssFg") ?? null) : null;
      const srTimer = nativePostPipeline.upscalerMode === "cdi-ndlss"
        ? (webGpuProfiler?.createPassTimer("ndlssSr") ?? null)
        : null;
      void nativePostPipeline.renderFrameAsync(stepIsReal, fgTimer, srTimer, activeCdiNdlssFgEnabled ? fgSubFrameIdx : 0)
        .then((frameInfo) => {
          if (activeCdiNdlssFgEnabled) {
            fgSubFrameIdx = frameInfo.nextSubFrameIdx ?? 0;
          } else {
            fgSubFrameIdx = 0;
          }
          if (rTimer) {
            void rTimer.end().then((res) => {
              if (res && Number.isFinite(res.delta)) {
                webGpuProfiler?.recordRenderMs(res.delta);
                if (frameInfo.didRenderReal && nativePostPipeline?.stepSmartDrs(res.delta, performance.now())) {
                  syncCdiNdlssLinkedSubsystems();
                  syncUpscalerControls();
                }
              }
            }).catch(() => { /* ignore */ });
          }
          if (frameInfo.didRenderReal) {
            nativePostPipeline?.updateHiZ(webGpuProfiler?.createPassTimer("hiz") ?? null);
          }
          webGpuRenderedFrames++;
          webGpuProfiler?.recordFpsTick(performance.now());
          if (webGpuProfiler && webGpuUltraResult) {
            webGpuProfiler.updateHud({
              upscaler: nativePostPipeline!.upscalerMode,
              internalScale: nativePostPipeline!.internalScale,
              isEpic: isEpicObservatory,
              activePreset: upscalerSelectionToPresetId(
                nativePostPipeline!.upscalerMode,
                nativePostPipeline!.requestedScale,
                isEpicObservatory,
                nativePostPipeline!.cdiNdlssDrsEnabled,
              ),
              scaleClamped: nativePostPipeline!.scaleClamped,
              internalWidth: nativePostPipeline!.internalWidth,
              internalHeight: nativePostPipeline!.internalHeight,
              outputWidth: nativePostPipeline!.outputWidth,
              outputHeight: nativePostPipeline!.outputHeight,
              epicCineEnabled: nativePostPipeline!.epicCinematographyEnabled,
              godrays3dEnabled: nativePostPipeline!.godrays3dEnabled,
              stochasticSsrEnabled: nativePostPipeline!.stochasticSsrEnabled,
              oitEnabled: nativePostPipeline!.oitEnabled,
              multiBounceSsgiEnabled: nativePostPipeline!.multiBounceSsgiEnabled,
              cdiNdlssSrWeights: nativePostPipeline!.cdiNdlssSrWeightsSource,
              cdiNdlssDrsEnabled: nativePostPipeline!.cdiNdlssDrsEnabled,
              cdiNdlssFgEnabled: nativePostPipeline!.cdiNdlssFgEnabled,
              cdiNdlssFgMode: nativePostPipeline!.cdiNdlssFgMode,
              cdiNdlssVersion: nativePostPipeline!.cdiNdlssVersion,
              cdiNdlssFgRealFrames: nativePostPipeline!.cdiNdlssFgRealFrames,
              cdiNdlssFgGenFrames: nativePostPipeline!.cdiNdlssFgGenFrames,
              cdiNdlssFgCuts: nativePostPipeline!.cdiNdlssFgCuts,
              ssgiEnabled: nativePostPipeline!.ssgiEnabled,
              ssgiSupported: nativePostPipeline!.ssgiSupported,
              tileShadowEnabled: Boolean(tileShadowController?.enabled),
              shadowResolution: tileShadowController?.effectiveResolution ?? "2048x2048",
              shadowGridLabel: tileShadowController?.tilesLabel ?? "2x2",
              tierLabel: isEpicObservatory ? "WEBGPU EPIC • OBSERVATORY" : "WEBGPU PROFILER",
              froxelLabel: isEpicObservatory ? "160x90x64 (32L)" : "120x68x48",
              ssgiLabel: nativePostPipeline!.upscalerMode === "cdi-ndlss"
                ? `ON (${nativePostPipeline!.cdiNdlssBudget.ssgiScale.toFixed(2)}x ${nativePostPipeline!.cdiNdlssBudget.ssgiSlices}x${nativePostPipeline!.cdiNdlssBudget.ssgiSteps})`
                : isEpicObservatory
                  ? (nativePostPipeline!.epicCinematographyEnabled ? "ON (1.0x 4x16) + 2B-GI" : "ON (0.75x 4x16) + 2B-GI")
                  : "ON (RECURRENT 0.5x)",
              waterReflEnabled: ocean.getPlanarReflectionsEnabled(),
              waterReflMode: ocean.getPlanarReflectionsEnabled()
                ? (nativePostPipeline!.upscalerMode === "cdi-ndlss"
                  ? `PLANAR_${nativePostPipeline!.cdiNdlssBudget.planarScale.toFixed(2)}X_EVERY${nativePostPipeline!.cdiNdlssBudget.planarInterval}F`
                  : isEpicObservatory ? "PLANAR_0.75X_5TAP_SKY_LUT" : "PLANAR_0.5X_SKY_LUT")
                : "SKY_LUT_ONLY",
              features: webGpuUltraResult.features,
              adapterName: webGpuUltraAdapter,
              indirectParticlesActive: webGpuUltraResult.particles.diagnostics().active,
              indirectEnabled: webGpuUltraResult.particles.usesIndirectDraw,
              bundleGroupActive: Boolean(staticBundleGroup),
              bundleGroupVersion: staticBundleGroup?.version ?? 0,
              onSelectUpscaler: (mode) => applyUpscalerMode(mode),
              onSelectPreset: (preset) => applyUpscalerPreset(preset),
              onToggleCine: () => applyEpicCinematography(!nativePostPipeline!.epicCinematographyEnabled),
              onToggleGodrays3d: () => applyGodrays3dEnabled(!nativePostPipeline!.godrays3dEnabled),
              onToggleSsrMode: () => applyStochasticSsrEnabled(!nativePostPipeline!.stochasticSsrEnabled),
              onToggleCdiNdlssFg: () => {
                const cycle: Record<CdiNdlssFgMode, CdiNdlssFgMode> = { off: "2x", "2x": "3x", "3x": "4x", "4x": "off" };
                applyCdiNdlssFgMode(cycle[activeCdiNdlssFgMode]);
              },
              onToggleSsgi: () => applySsgiEnabled(!nativePostPipeline!.ssgiEnabled),
              onToggleTileShadow: () => applyTileShadowEnabled(!Boolean(tileShadowController?.enabled)),
              onToggleWaterRefl: () => applyWaterReflEnabled(!ocean.getPlanarReflectionsEnabled()),
            });
          }
        })
        .catch((err) => {
          console.error("Native WebGPU frame error:", err);
        })
        .finally(() => {
          webGpuFrameInFlight = false;
        });
    }
  } else if (composer) {
    composer.render();
  }
  telemetryBridge.flush(now);
  requestAnimationFrame(tick);
}
telemetryBridge.flush(performance.now(), true);
requestAnimationFrame(tick);
addEventListener("resize", () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  composer?.setSize(innerWidth, innerHeight);
  if (cinematicAtmospherePass) cinematicAtmospherePass.uniforms.resolution.value.set(innerWidth, innerHeight);
  if (nativePostPipeline && webGpuUltraResult) {
    nativePostPipeline.uResolution.value.set(innerWidth, innerHeight);
    nativePostPipeline.refreshResolutionLimits();
    syncUpscalerControls();
    void webGpuUltraResult.recreateHiZ(
      Math.max(1, Math.round(innerWidth * displayPixelRatio)),
      Math.max(1, Math.round(innerHeight * displayPixelRatio)),
      camera.near,
      camera.far,
    ).then((next) => {
      nativePostPipeline?.setHiZTexture(next.texture);
    });
  }
  ocean.resize(innerWidth, innerHeight);
  if (aoPass) aoPass.enabled = highQualityEnvironmentEnabled || innerWidth > 720;
  if (innerWidth < 1200 || innerHeight < 620) {
    leftRailCollapsed = true;
    rightRailCollapsed = true;
    syncHudLayoutState();
  }
  telemetryBridge.set("ssaoEnabled", String(aoPass?.enabled ?? false));
  telemetryBridge.flush(performance.now(), true);
});
function cycleAircraft(
  currentId: string | null,
  side?: "blue" | "red",
) {
  const candidates = airCombat.aircraft.filter(
    (aircraft) => aircraft.alive && (!side || aircraft.side === side),
  );
  if (!candidates.length) return null;
  const currentIndex = candidates.findIndex(
    (aircraft) => aircraft.id === currentId,
  );
  return candidates[(currentIndex + 1) % candidates.length].id;
}

function isAnyModalOpen(): boolean {
  return (
    scenarioBriefingLocked ||
    modalManager.hasAnyOpen() ||
    sandbox.style.display !== "none" ||
    resultPanel.style.display !== "none" ||
    !restartConfirmModal.hidden ||
    Boolean(document.querySelector(".scenario-import-preview"))
  );
}

function isBlockingModalOpen(): boolean {
  return (
    scenarioBriefingLocked ||
    modalManager.isOpen("aar") ||
    modalManager.isOpen("restart-confirm") ||
    modalManager.isOpen("import-preview") ||
    resultPanel.style.display !== "none" ||
    !restartConfirmModal.hidden ||
    Boolean(document.querySelector(".scenario-import-preview"))
  );
}

function collectPickCandidates(): PickCandidate[] {
  const candidates: PickCandidate[] = [
    { object: defender, entity: { kind: "ship", shipId: activeShip.id }, worldRadius: 12 },
  ];
  if (fleetIntegration) {
    for (const ship of fleetIntegration.force.ships.values()) {
      if (!ship.alive || ship.id === fleetIntegration.flagshipId) continue;
      candidates.push({ object: ship.model, entity: { kind: "ship", shipId: ship.id }, worldRadius: 10 });
    }
  }
  if (enemyPlatform && !enemyPlatform.destroyed) {
    candidates.push({ object: enemyPlatform.model, entity: { kind: "enemy-platform" }, worldRadius: 12 });
  }
  for (const aircraft of airCombat.aircraft) {
    if (!aircraft.alive) continue;
    candidates.push({
      object: aircraft.model,
      entity: { kind: "aircraft", aircraftId: aircraft.id, side: aircraft.side },
      worldRadius: 4.5,
    });
  }
  missiles.forEach((m, idx) => {
    if (m.phase !== "destroyed" && m.mesh.visible) {
      candidates.push({ object: m.mesh, entity: { kind: "missile", targetId: idx + 1 }, worldRadius: 3.5 });
    }
  });
  return candidates;
}

function handleViewportPick(entity: PickEntity) {
  if (entity.kind === "missile") {
    selectRadarTrackById(String(entity.targetId));
    return;
  }
  if (entity.kind === "aircraft") {
    selectedAircraftId = entity.aircraftId;
    cameraController.setMode({
      kind: "aircraft-chase",
      aircraftId: entity.aircraftId,
      side: entity.side,
    });
    return;
  }
  if (entity.kind === "enemy-platform") {
    cameraController.setMode({ kind: "enemy-platform" });
    return;
  }
  if (entity.kind === "ship") {
    const isFlagship = entity.shipId === activeShip.id || entity.shipId === fleetIntegration?.flagshipId;
    cameraController.setMode({
      kind: "ship-orbit",
      shipId: isFlagship ? "defender" : entity.shipId,
    });
  }
}

createActionMap({
  canvas,
  cameraController,
  isScenarioBriefingLocked: () => scenarioBriefingLocked,
  isBlockingModalOpen,
  isAnyModalOpen,
  onEscape: () => {
    if (scenicUiHidden) {
      setScenicUiHidden(false);
      return true;
    }
    if (!flowMoreMenu.hidden) {
      closeFlowMoreMenu();
      return true;
    }
    if (!lobbyToolsMenu.hidden) {
      lobbyToolsMenu.hidden = true;
      lobbyToolsBtn.setAttribute("aria-expanded", "false");
      return true;
    }
    if (placementMode) {
      placementMode = false;
      document.body.classList.remove("lobby-radar-pick");
      pickShip.textContent = "SET SHIP ON RADAR";
      pickPlacement.textContent = "SET CENTER ON RADAR";
      return true;
    }
    if (activePopover !== "none") {
      commandBus.dispatch({ type: "hud/toggle-popover", popover: "none" });
      return true;
    }
    if (activeMobileDrawer !== "none") {
      commandBus.dispatch({ type: "hud/set-mobile-drawer", drawer: "none" });
      return true;
    }
    return false;
  },
  onTogglePause: () => commandBus.dispatch({ type: "sim/toggle-pause" }),
  onToggleGpuProfiler: () => webGpuProfiler?.toggleOverlay(),
  onToggleFreeCam: toggleFreeCam,
  onToggleScenicUi: () => setScenicUiHidden(!scenicUiHidden),
  onRequestRestart: () => commandBus.dispatch({ type: "sim/request-restart" }),
  onCameraKey: (key) => {
    const keyLower = key.toLowerCase();
    if (key === "1") { cameraController.setMode({ kind: "ship-orbit", shipId: "defender" }); triggerSceneCutAll(); }
    else if (key === "2") { cameraController.setMode({ kind: "tactical-standoff" }); triggerSceneCutAll(); }
    else if (key === "3") { cameraController.setMode({ kind: "tactical-midpoint" }); triggerSceneCutAll(); }
    else if (key === "4") { cameraController.setMode({ kind: "missile-chase", targetId: selectedTargetId }); triggerSceneCutAll(); }
    else if (key === "5" && enemyPlatform) { cameraController.setMode({ kind: "enemy-platform" }); triggerSceneCutAll(); }
    else if (key === "6") {
      selectedAircraftId = cycleAircraft(selectedAircraftId);
      cameraController.setMode({ kind: "aircraft-chase", aircraftId: selectedAircraftId });
      triggerSceneCutAll();
    } else if (key === "7") {
      selectedAircraftId = cycleAircraft(selectedAircraftId, "blue");
      cameraController.setMode({ kind: "aircraft-chase", aircraftId: selectedAircraftId, side: "blue" });
      triggerSceneCutAll();
    } else if (key === "8") {
      selectedAircraftId = cycleAircraft(selectedAircraftId, "red");
      cameraController.setMode({ kind: "aircraft-chase", aircraftId: selectedAircraftId, side: "red" });
      triggerSceneCutAll();
    } else if (key === "9") {
      selectedAircraftId = null;
      cameraController.setMode({ kind: "air-overview" });
      triggerSceneCutAll();
    } else if (key === "0" && fleetIntegration) {
      cameraController.toggleFleetOverview(true);
      triggerSceneCutAll();
    } else if (keyLower === "l" && fleetIntegration) {
      const recent = fleetIntegration.recentPhysicalLaunches(12);
      const launchShipId = recent.at(-1)?.shipId ?? null;
      if (launchShipId) {
        cameraController.setMode({ kind: "ship-orbit", shipId: launchShipId });
        triggerSceneCutAll();
      }
    } else if (keyLower === "c") {
      cameraController.toggleAutoOrbit();
    } else if (keyLower === "t") {
      cameraController.setMode({ kind: "top-down-tactical" });
      triggerSceneCutAll();
    } else if (keyLower === "f") {
      const selected = missiles[selectedTargetId - 1];
      const selectedAircraft = airCombat.aircraft.find((a) => a.id === selectedAircraftId && a.alive);
      cameraController.focusSelected({
        selectedAircraftId,
        selectedAircraftSide: selectedAircraft?.side,
        selectedTargetId,
        hasVisibleSelectedMissile: Boolean(selected && selected.phase !== "destroyed" && selected.mesh.visible),
        hasSelectedTrack: Boolean(combatPicture.trackForTarget(selectedTargetId)),
      });
      triggerSceneCutAll();
    }
    syncFreeCamButton();
  },
  onCycleNetwork: () => {
    // Handled by tactical-network-runtime window listener
  },
  onCycleTarget: () => commandBus.dispatch({ type: "combat/cycle-target" }),
  onLaunchSam: () => commandBus.dispatch({ type: "combat/launch-sam" }),
  onPick: (clientX, clientY) => {
    const picked = viewportPicker.pick(clientX, clientY, canvas, camera, collectPickCandidates());
    if (picked) handleViewportPick(picked);
  },
});
