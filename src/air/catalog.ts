import { createA6Model, createF14Model, createMig29Model, createTu16Model } from "./models";
import { AEW_PLATFORM_DEFINITIONS } from "./aew/catalog.js";
import { MIG29A_MODEL_STATIONS, TU16K_MODEL_STATIONS } from "./model-assets/soviet/index.js";
import { A6E_STRIKE_STATIONS } from "./model-assets/us/a6e-stations.js";
import { F14A_WEAPON_STATIONS } from "./model-assets/us/f14a-stations.js";
import type { AirPlatformDefinition, AirPlatformId, AirWeaponDefinition, AirWeaponId } from "./types";
import type { PassiveSensorSuite } from "../sensors/passive-types.js";

// Game-scaled filter settings; deliberately absent on older/non-PD sensors.
export const AIR_RADAR_DOPPLER_PROFILES = {
  "AN/AWG-9": { notchHalfWidth: .6, minimumFactor: .25, minimumLookDownDeg: 2 },
  "N019 Rubin": { notchHalfWidth: .6, minimumFactor: .25, minimumLookDownDeg: 2 },
};

const f14Passive: PassiveSensorSuite = { irst:{id:"AN/AAX-1",kind:"irst",range:520,fieldOfViewDeg:60,updateInterval:1.2,bearingPrecisionDeg:2.5,rangeEstimateError:.3,minimumSignal:.04,detects:["aircraft","missile"]}, esm:{id:"AN/ALR-45",kind:"esm",range:1800,fieldOfViewDeg:360,updateInterval:.7,bearingPrecisionDeg:4,rangeEstimateError:.55,minimumSignal:.02,detects:["aircraft","ship","missile"]} };
const migPassive: PassiveSensorSuite = { irst:{id:"OEPS-29",kind:"irst",range:380,fieldOfViewDeg:45,updateInterval:1.1,bearingPrecisionDeg:3,rangeEstimateError:.35,minimumSignal:.05,detects:["aircraft","missile"]}, esm:{id:"SPO-15",kind:"esm",range:1250,fieldOfViewDeg:360,updateInterval:1,bearingPrecisionDeg:5,rangeEstimateError:.6,minimumSignal:.025,detects:["aircraft","ship","missile"]} };
const a6Passive: PassiveSensorSuite = { esm:{id:"AN/ALR-67",kind:"esm",range:1050,fieldOfViewDeg:360,updateInterval:1.2,bearingPrecisionDeg:6,rangeEstimateError:.65,minimumSignal:.03,detects:["aircraft","ship","missile"]} };

export const AIR_WEAPONS: Readonly<Record<AirWeaponId, AirWeaponDefinition>> = {
  "AGM-45A": { id:"AGM-45A", name:"AGM-45A Shrike", targets:["ship"], guidance:"anti-radiation", minRange:18, maxRange:260, speed:8.5, boostSeconds:2.5, maxTurnRateDeg:10, seekerRange:120, seekerFovDeg:70, datalinkInterval:1, damage:18, proximityRadius:5, countermeasureResistance:.5, massKg:177, dragIndex:.02, shipDefenseTemplate:"RGM-84 Harpoon", airToAirFlight:{sustainSeconds:7,coastDragPerSecond:.032,minimumSpeedFactor:.48,maximumFlightSeconds:75,loftAltitude:38,loftTransitionRange:115} },
  "AGM-88A": { id:"AGM-88A", name:"AGM-88A HARM", targets:["ship"], guidance:"anti-radiation", minRange:20, maxRange:520, speed:9.2, boostSeconds:2.8, maxTurnRateDeg:13, seekerRange:180, seekerFovDeg:90, datalinkInterval:.6, damage:28, proximityRadius:6, countermeasureResistance:.68, massKg:360, dragIndex:.024, shipDefenseTemplate:"RGM-84 Harpoon", airToAirFlight:{sustainSeconds:14,coastDragPerSecond:.018,minimumSpeedFactor:.55,maximumFlightSeconds:125,loftAltitude:95,loftTransitionRange:260} },
  "Kh-31P-C": { id:"Kh-31P-C", name:"Kh-31P-C (late Soviet concept)", targets:["ship"], guidance:"anti-radiation", minRange:24, maxRange:420, speed:10.8, boostSeconds:3.2, maxTurnRateDeg:12, seekerRange:155, seekerFovDeg:78, datalinkInterval:.8, damage:26, proximityRadius:6, countermeasureResistance:.62, massKg:600, dragIndex:.03, shipDefenseTemplate:"Kh-22", airToAirFlight:{sustainSeconds:11,coastDragPerSecond:.023,minimumSpeedFactor:.5,maximumFlightSeconds:100,loftAltitude:62,loftTransitionRange:210}, antiShipFlight:{boostAltitude:18,cruiseAltitude:6,terminalAltitude:.8,boostSpeedFactor:.8,cruiseSpeedFactor:.98,terminalTurnFactor:1.4} },
  "AIM-54A": { id:"AIM-54A", name:"AIM-54A Phoenix", targets:["aircraft"], guidance:"active-radar", midcourseSupport:"launch-platform-only", cecMidcourseUpdates:false, minRange:12, maxRange:1380, speed:19, boostSeconds:6, maxTurnRateDeg:17, seekerRange:170, seekerFovDeg:55, datalinkInterval:0.8, damage:72, proximityRadius:5, countermeasureResistance:0.72, massKg:460, dragIndex:.035, shipDefenseTemplate:"Kh-22", airToAirFlight:{sustainSeconds:24,coastDragPerSecond:.009,minimumSpeedFactor:.38,maximumFlightSeconds:110,loftAltitude:210,loftTransitionRange:360} },
  "AIM-54X-CEC": { id:"AIM-54X-CEC", name:"AIM-54X CEC Phoenix (hypothetical)", targets:["aircraft"], guidance:"active-radar", midcourseSupport:"cec-network-native", cecMidcourseUpdates:true, minRange:12, maxRange:1450, speed:19, boostSeconds:6, maxTurnRateDeg:17, seekerRange:170, seekerFovDeg:55, datalinkInterval:0.8, damage:72, proximityRadius:5, countermeasureResistance:0.72, massKg:460, dragIndex:.035, shipDefenseTemplate:"Kh-22", airToAirFlight:{sustainSeconds:24,coastDragPerSecond:.009,minimumSpeedFactor:.38,maximumFlightSeconds:110,loftAltitude:210,loftTransitionRange:360} },
  "AIM-7F": { id:"AIM-7F", name:"AIM-7F Sparrow", targets:["aircraft"], guidance:"semi-active-radar", minRange:5, maxRange:460, speed:15, boostSeconds:4, maxTurnRateDeg:24, seekerRange:36, seekerFovDeg:42, datalinkInterval:0.4, damage:64, proximityRadius:4, countermeasureResistance:0.58, massKg:230, dragIndex:.018, shipDefenseTemplate:"Kh-22", airToAirFlight:{sustainSeconds:10,coastDragPerSecond:.018,minimumSpeedFactor:.42,maximumFlightSeconds:55,loftAltitude:125,loftTransitionRange:170} },
  "AIM-9B": { id:"AIM-9B", name:"AIM-9B Sidewinder", targets:["aircraft"], guidance:"infrared", sunGlintHalfAngleDeg:24, rearAspectOnly:true, minRange:2, maxRange:80, speed:10.5, boostSeconds:2.4, maxTurnRateDeg:26, seekerRange:32, seekerFovDeg:30, datalinkInterval:0.25, damage:44, proximityRadius:2.8, countermeasureResistance:0.22, massKg:70, dragIndex:.009, shipDefenseTemplate:"Kh-22", airToAirFlight:{sustainSeconds:3,coastDragPerSecond:.042,minimumSpeedFactor:.42,maximumFlightSeconds:20,loftAltitude:0,loftTransitionRange:0} },
  "AIM-9E": { id:"AIM-9E", name:"AIM-9E Sidewinder", targets:["aircraft"], guidance:"infrared", sunGlintHalfAngleDeg:15, rearAspectOnly:true, minRange:2, maxRange:98, speed:11.2, boostSeconds:2.7, maxTurnRateDeg:32, seekerRange:40, seekerFovDeg:38, datalinkInterval:0.22, damage:50, proximityRadius:3.1, countermeasureResistance:0.35, massKg:74, dragIndex:.0085, shipDefenseTemplate:"Kh-22", airToAirFlight:{sustainSeconds:3.4,coastDragPerSecond:.036,minimumSpeedFactor:.44,maximumFlightSeconds:24,loftAltitude:0,loftTransitionRange:0} },
  "AIM-9L": { id:"AIM-9L", name:"AIM-9L Sidewinder", targets:["aircraft"], guidance:"infrared", sunGlintHalfAngleDeg:5, rearAspectOnly:false, minRange:2, maxRange:115, speed:12, boostSeconds:3, maxTurnRateDeg:42, seekerRange:52, seekerFovDeg:48, datalinkInterval:0.2, damage:58, proximityRadius:3.5, countermeasureResistance:0.52, massKg:86, dragIndex:.008, shipDefenseTemplate:"Kh-22", airToAirFlight:{sustainSeconds:4,coastDragPerSecond:.032,minimumSpeedFactor:.45,maximumFlightSeconds:28,loftAltitude:0,loftTransitionRange:0} },
  "R-27R": { id:"R-27R", name:"R-27R Alamo-A", targets:["aircraft"], guidance:"semi-active-radar", minRange:6, maxRange:590, speed:14.5, boostSeconds:5, maxTurnRateDeg:25, seekerRange:42, seekerFovDeg:44, datalinkInterval:0.45, damage:66, proximityRadius:4.2, countermeasureResistance:0.6, massKg:253, dragIndex:.02, shipDefenseTemplate:"Kh-22", airToAirFlight:{sustainSeconds:12,coastDragPerSecond:.017,minimumSpeedFactor:.4,maximumFlightSeconds:62,loftAltitude:145,loftTransitionRange:210} },
  "R-73": { id:"R-73", name:"R-73 Archer", targets:["aircraft"], guidance:"infrared", sunGlintHalfAngleDeg:6, rearAspectOnly:false, minRange:1.5, maxRange:135, speed:11.5, boostSeconds:3.2, maxTurnRateDeg:48, seekerRange:58, seekerFovDeg:62, datalinkInterval:0.2, damage:56, proximityRadius:3.5, countermeasureResistance:0.56, massKg:105, dragIndex:.009, shipDefenseTemplate:"Kh-22", airToAirFlight:{sustainSeconds:4.5,coastDragPerSecond:.03,minimumSpeedFactor:.44,maximumFlightSeconds:30,loftAltitude:0,loftTransitionRange:0} },
  "KSR-5": { id:"KSR-5", name:"KSR-5 Kingfish", targets:["ship"], guidance:"anti-ship-radar", minRange:180, maxRange:3000, speed:10.4, boostSeconds:8, maxTurnRateDeg:7, seekerRange:125, seekerFovDeg:50, datalinkInterval:1.2, damage:48, proximityRadius:8, countermeasureResistance:0.66, massKg:3900, dragIndex:.095, shipDefenseTemplate:"Kh-22", antiShipFlight:{boostAltitude:92,cruiseAltitude:6,terminalAltitude:.8,boostSpeedFactor:.72,cruiseSpeedFactor:.94,terminalTurnFactor:1.8} },
  "AGM-84A": { id:"AGM-84A", name:"AGM-84A Harpoon", targets:["ship"], guidance:"anti-ship-radar", minRange:25, maxRange:430, speed:6.2, boostSeconds:3, maxTurnRateDeg:12, seekerRange:115, seekerFovDeg:50, datalinkInterval:1, damage:22, proximityRadius:6, countermeasureResistance:0.64, massKg:690, dragIndex:.035, shipDefenseTemplate:"RGM-84 Harpoon", antiShipFlight:{boostAltitude:4.5,cruiseAltitude:.9,terminalAltitude:.12,boostSpeedFactor:.72,cruiseSpeedFactor:.94,terminalTurnFactor:1.8} },
};

const emptyLoadout = (): Record<AirWeaponId, number> => ({"AIM-54A":0,"AIM-54X-CEC":0,"AIM-7F":0,"AIM-9B":0,"AIM-9E":0,"AIM-9L":0,"R-27R":0,"R-73":0,"AGM-45A":0,"AGM-88A":0,"Kh-31P-C":0,"KSR-5":0,"AGM-84A":0});
const f14Thrust = {militarySpeedFactor:1.38,militaryAccelerationFactor:1,militaryFuelMultiplier:1.65,militaryInfraredMultiplier:1.3,afterburnerAvailable:true,afterburnerSpeedFactor:2.25,afterburnerAccelerationFactor:1.72,afterburnerFuelMultiplier:4.6,afterburnerInfraredMultiplier:2.7,afterburnerSeconds:150};
const mig29Thrust = {militarySpeedFactor:1.34,militaryAccelerationFactor:1.08,militaryFuelMultiplier:1.72,militaryInfraredMultiplier:1.38,afterburnerAvailable:true,afterburnerSpeedFactor:2.11,afterburnerAccelerationFactor:1.9,afterburnerFuelMultiplier:5.1,afterburnerInfraredMultiplier:3,afterburnerSeconds:105};
const bomberThrust = {militarySpeedFactor:1.27,militaryAccelerationFactor:1,militaryFuelMultiplier:1.55,militaryInfraredMultiplier:1.22,afterburnerAvailable:false,afterburnerSpeedFactor:1.27,afterburnerAccelerationFactor:1,afterburnerFuelMultiplier:1.55,afterburnerInfraredMultiplier:1.22,afterburnerSeconds:0};
const attackThrust = {...bomberThrust,militarySpeedFactor:1.42,militaryFuelMultiplier:1.7,militaryInfraredMultiplier:1.32,afterburnerSpeedFactor:1.42};
const f14Aerodynamics = {referenceMassKg:22000,wingAreaM2:52.5,zeroLiftDragCoefficient:.024,inducedDragFactor:.055,liftCurveSlopePerDeg:.098,criticalAngleOfAttackDeg:20,controlResponseSeconds:.5,engineSpoolUpSeconds:4.2,engineSpoolDownSeconds:3.1};
const tu16Aerodynamics = {referenceMassKg:76000,wingAreaM2:164.7,zeroLiftDragCoefficient:.03,inducedDragFactor:.068,liftCurveSlopePerDeg:.075,criticalAngleOfAttackDeg:13,controlResponseSeconds:1.4,engineSpoolUpSeconds:7.2,engineSpoolDownSeconds:5.8};
const a6Aerodynamics = {referenceMassKg:15500,wingAreaM2:49.1,zeroLiftDragCoefficient:.031,inducedDragFactor:.064,liftCurveSlopePerDeg:.09,criticalAngleOfAttackDeg:17,controlResponseSeconds:.72,engineSpoolUpSeconds:5.3,engineSpoolDownSeconds:4.1};
const mig29Aerodynamics = {referenceMassKg:14500,wingAreaM2:38,zeroLiftDragCoefficient:.023,inducedDragFactor:.052,liftCurveSlopePerDeg:.106,criticalAngleOfAttackDeg:24,controlResponseSeconds:.38,engineSpoolUpSeconds:3.4,engineSpoolDownSeconds:2.7};
const fighterHardpoints = F14A_WEAPON_STATIONS.map((station) => {
  if (station.family === "tunnel") {
    return {
      id: station.id,
      position: station.position,
      compatibleWeapons: ["AIM-54A", "AIM-54X-CEC", "AIM-7F"] as const,
      releaseDelay: 0.2,
      ignitionDelay: 0.14,
    };
  }
  if (station.id.endsWith("outer")) {
    return {
      id: station.id,
      position: station.position,
      compatibleWeapons: ["AIM-9L", "AIM-9E", "AIM-9B"] as const,
      releaseDelay: 0.18,
      ignitionDelay: 0.12,
    };
  }
  return {
    id: station.id,
    position: station.position,
    compatibleWeapons: ["AIM-54A", "AIM-54X-CEC", "AIM-7F"] as const,
    releaseDelay: 0.22,
    ignitionDelay: 0.16,
  };
});
const badgerHardpoints = TU16K_MODEL_STATIONS.map((station) => ({
  id:station.id,
  position:station.position,
  compatibleWeapons:["KSR-5"] as const,
  releaseDelay:.65,
  ignitionDelay:.8,
}));
const intruderHardpoints = A6E_STRIKE_STATIONS.map((station) => ({
  id: station.id,
  position: station.position,
  compatibleWeapons: ["AGM-84A", "AGM-45A", "AGM-88A"] as const,
  releaseDelay: 0.35,
  ignitionDelay: 0.3,
}));
const fulcrumHardpoints = MIG29A_MODEL_STATIONS.map((station) => {
  if (station.stationClass === "outer-rail") return {
    id:station.id,
    position:station.position,
    compatibleWeapons:["R-73"] as const,
    releaseDelay:.16,
    ignitionDelay:.1,
  };
  if (station.stationClass === "middle-pylon") return {
    id:station.id,
    position:station.position,
    compatibleWeapons:["R-27R","R-73"] as const,
    releaseDelay:.2,
    ignitionDelay:.14,
  };
  return {
    id:station.id,
    position:station.position,
    compatibleWeapons:["R-27R", "Kh-31P-C"] as const,
    releaseDelay:.22,
    ignitionDelay:.15,
  };
});
// Optional pulse-Doppler entries below use game tuning, not measured radar bandwidths.
export const AIR_PLATFORM_DEFINITIONS: readonly AirPlatformDefinition[] = [
  { id:"F-14A", name:"F-14A Tomcat", nation:"United States", role:"Fleet air defense", mission:"cap", radarCrossSection:8, infraredSignature:1.1, flight:{cruiseSpeed:5.1,maxSpeed:11.5,stallSpeed:2.1,acceleration:1.1,drag:0.018,maxLoadFactor:7.5,maxRollRateDeg:120,maxPitchRateDeg:28,fuelSeconds:900,aerodynamics:f14Aerodynamics,thrust:f14Thrust}, sensor:{pulseDoppler:AIR_RADAR_DOPPLER_PROFILES["AN/AWG-9"],name:"AN/AWG-9",range:1750,updateInterval:0.8,fieldOfViewDeg:120,precision:0.88}, datalink:{link16:true,minimumEra:"jtids-transition",terminalName:"JTIDS Class 2",terminalReliability:0.96,timeSyncQuality:0.97}, ecm:{strength:0.56,burnThroughRange:35}, countermeasures:{chaff:30,flares:30,program:{chaffBurst:2,flareBurst:2,interval:0.18,cooldown:5,triggerTti:20}}, loadout:{...emptyLoadout(),"AIM-54A":4,"AIM-7F":2,"AIM-9L":2}, fireControlChannels:{datalink:6,illumination:1}, hardpoints:fighterHardpoints, buildModel:createF14Model, shipDefenseTemplate:"Kh-22" },
  { id:"TU-16K", name:"Tu-16K Badger-G", nation:"Soviet Union", role:"Maritime strike", mission:"anti-ship", radarCrossSection:28, infraredSignature:1.35, flight:{cruiseSpeed:4.2,maxSpeed:5.4,stallSpeed:1.8,acceleration:0.45,drag:0.022,maxLoadFactor:2.5,maxRollRateDeg:38,maxPitchRateDeg:10,fuelSeconds:1300,aerodynamics:tu16Aerodynamics,thrust:bomberThrust}, sensor:{name:"Rubin-1K",range:2600,updateInterval:1.5,fieldOfViewDeg:100,precision:0.7}, ecm:{strength:0.68,burnThroughRange:48}, countermeasures:{chaff:42,flares:18,program:{chaffBurst:4,flareBurst:2,interval:0.14,cooldown:4.5,triggerTti:26}}, loadout:{...emptyLoadout(),"KSR-5":1}, fireControlChannels:{datalink:1,illumination:0}, hardpoints:badgerHardpoints, buildModel:createTu16Model, shipDefenseTemplate:"Kh-22" },
  { id:"A-6E", name:"A-6E Intruder", nation:"United States", role:"All-weather strike", mission:"anti-ship", radarCrossSection:7, infraredSignature:1, flight:{cruiseSpeed:3.8,maxSpeed:5.5,stallSpeed:1.7,acceleration:0.62,drag:0.021,maxLoadFactor:6.5,maxRollRateDeg:95,maxPitchRateDeg:23,fuelSeconds:950,aerodynamics:a6Aerodynamics,thrust:attackThrust}, sensor:{name:"AN/APQ-148",range:1200,updateInterval:1.2,fieldOfViewDeg:100,precision:0.78}, datalink:{link16:true,minimumEra:"link16-modernized",terminalName:"JTIDS Integration",terminalReliability:0.92,timeSyncQuality:0.95}, ecm:{strength:0.52,burnThroughRange:28}, countermeasures:{chaff:24,flares:24,program:{chaffBurst:2,flareBurst:2,interval:0.2,cooldown:5,triggerTti:18}}, loadout:{...emptyLoadout(),"AGM-84A":2}, fireControlChannels:{datalink:2,illumination:0}, hardpoints:intruderHardpoints, buildModel:createA6Model, shipDefenseTemplate:"Kh-22" },
  { id:"MIG-29A", name:"MiG-29A Fulcrum-A", nation:"Soviet Union", role:"Front-line fighter", mission:"intercept", radarCrossSection:5.2, infraredSignature:1.2, flight:{cruiseSpeed:5.3,maxSpeed:11.2,stallSpeed:2,acceleration:1.18,drag:0.018,maxLoadFactor:9,maxRollRateDeg:150,maxPitchRateDeg:34,fuelSeconds:720,aerodynamics:mig29Aerodynamics,thrust:mig29Thrust}, sensor:{pulseDoppler:AIR_RADAR_DOPPLER_PROFILES["N019 Rubin"],name:"N019 Rubin",range:285,updateInterval:0.9,fieldOfViewDeg:110,precision:0.8}, ecm:{strength:0.46,burnThroughRange:30}, countermeasures:{chaff:30,flares:30,program:{chaffBurst:2,flareBurst:3,interval:0.16,cooldown:4.5,triggerTti:18}}, loadout:{...emptyLoadout(),"R-27R":4,"R-73":2}, fireControlChannels:{datalink:0,illumination:1}, hardpoints:fulcrumHardpoints, buildModel:createMig29Model, shipDefenseTemplate:"Kh-22" },
  { id:"MIG-29A-SEAD", name:"MiG-29A SEAD (late Soviet concept)", nation:"Soviet Union", role:"Anti-radiation escort", mission:"sead", radarCrossSection:5.4, infraredSignature:1.25, flight:{cruiseSpeed:5.3,maxSpeed:11.2,stallSpeed:2,acceleration:1.18,drag:0.018,maxLoadFactor:9,maxRollRateDeg:150,maxPitchRateDeg:34,fuelSeconds:700,aerodynamics:mig29Aerodynamics,thrust:mig29Thrust}, sensor:{pulseDoppler:AIR_RADAR_DOPPLER_PROFILES["N019 Rubin"],name:"N019 Rubin",range:285,updateInterval:0.9,fieldOfViewDeg:110,precision:0.8}, passiveSensors: migPassive, ecm:{strength:0.46,burnThroughRange:30}, countermeasures:{chaff:30,flares:30,program:{chaffBurst:2,flareBurst:3,interval:0.16,cooldown:4.5,triggerTti:18}}, loadout:{...emptyLoadout(),"Kh-31P-C":2,"R-73":2}, fireControlChannels:{datalink:0,illumination:1}, hardpoints:fulcrumHardpoints, buildModel:createMig29Model, shipDefenseTemplate:"Kh-22" },
  ...AEW_PLATFORM_DEFINITIONS,
];
const AIR_PLATFORM_TACTICAL_ROLES = {
  "F-14A": "fighter", "TU-16K": "bomber", "A-6E": "attack",
  "MIG-29A": "fighter", "MIG-29A-SEAD": "fighter", "E-2C": "aew", "TU-126": "aew",
} satisfies Record<AirPlatformId, NonNullable<AirPlatformDefinition["tacticalRole"]>>;
export const AIR_PLATFORM_BY_ID = Object.fromEntries(AIR_PLATFORM_DEFINITIONS.map(d=>[
  d.id, { ...d, passiveSensors: d.id === "F-14A" ? f14Passive : d.id === "A-6E" ? a6Passive : (d.id === "MIG-29A" || d.id === "MIG-29A-SEAD") ? migPassive : undefined, tacticalRole: AIR_PLATFORM_TACTICAL_ROLES[d.id] },
])) as unknown as Record<AirPlatformId,AirPlatformDefinition>;
