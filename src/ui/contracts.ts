export type NetworkViewMode = "off" | "all" | "link11" | "link16" | "cec" | "soviet";

export type EmconMode = "active" | "emcon" | "passive-only";

export type LeftRailTab = "emcon" | "network";

export type HudPopoverKind = "none" | "sensors" | "opfor";

export type MobileDrawerKind = "none" | "left" | "right" | "radar" | "feed" | "help";

export type SubsystemStatusBadge = "NOM" | "DMG" | "DEG" | "FAIL";

export type UiCommand =
  | { type: "sim/toggle-pause" }
  | { type: "sim/set-paused"; paused: boolean }
  | { type: "sim/cycle-speed" }
  | { type: "sim/set-speed"; speed: number }
  | { type: "sim/request-restart" }
  | { type: "sim/confirm-restart" }
  | { type: "sim/open-setup" }
  | { type: "sim/end-exercise" }
  | { type: "combat/cycle-target" }
  | { type: "combat/cycle-weapon" }
  | { type: "combat/launch-sam" }
  | { type: "combat/toggle-auto-fire" }
  | { type: "combat/cycle-doctrine" }
  | { type: "combat/launch-harpoon" }
  | { type: "combat/toggle-surface-auto" }
  | { type: "defense/toggle-radar" }
  | { type: "defense/cycle-search" }
  | { type: "defense/slew-selected" }
  | { type: "defense/toggle-ciws" }
  | { type: "defense/toggle-ship-ecm" }
  | { type: "defense/toggle-srboc" }
  | { type: "opfor/toggle-radar" }
  | { type: "opfor/toggle-chaff" }
  | { type: "opfor/toggle-ecm" }
  | { type: "opfor/toggle-decoys" }
  | { type: "emcon/select-platform"; platformKey: string }
  | { type: "emcon/set-mode"; platformKey: string; mode: EmconMode }
  | { type: "network/toggle" }
  | { type: "network/cycle-filter" }
  | { type: "network/set-mode"; mode: NetworkViewMode }
  | { type: "hud/toggle-left-rail"; collapsed?: boolean }
  | { type: "hud/toggle-right-rail"; collapsed?: boolean }
  | { type: "hud/set-left-tab"; tab: LeftRailTab }
  | { type: "hud/toggle-popover"; popover: HudPopoverKind }
  | { type: "hud/set-mobile-drawer"; drawer: MobileDrawerKind };

export type UiCommandType = UiCommand["type"];
