import type { CameraController } from "../camera/camera-controller";
import { isInteractiveControlTarget, isTypingTarget } from "../input";
import { isClickGesture } from "./picking";

export interface ActionMapOptions {
  canvas: HTMLCanvasElement;
  cameraController: CameraController;
  isScenarioBriefingLocked: () => boolean;
  isBlockingModalOpen: () => boolean;
  isAnyModalOpen: () => boolean;
  onEscape?: () => boolean;
  onTogglePause: () => void;
  onRequestRestart: () => void;
  onCameraKey: (key: string) => void;
  onCycleNetwork: (shiftKey: boolean) => void;
  onCycleTarget: (direction: -1 | 1) => void;
  onLaunchSam: () => void;
  onToggleGpuProfiler?: () => void;
  onToggleFreeCam?: () => void;
  onToggleScenicUi?: () => void;
  onPick: (clientX: number, clientY: number) => void;
}

interface PointerState {
  x: number;
  y: number;
  downX: number;
  downY: number;
  button: number;
}

export function createActionMap(options: ActionMapOptions): { dispose(): void } {
  const abortController = new AbortController();
  const { signal } = abortController;
  const pointers = new Map<number, PointerState>();

  const releasePointer = (pointerId: number) => {
    pointers.delete(pointerId);
    try {
      if (options.canvas.hasPointerCapture(pointerId)) {
        options.canvas.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore if pointer already released by browser
    }
  };

  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") {
        if (options.isScenarioBriefingLocked()) return;
        if (options.onEscape?.()) {
          event.preventDefault();
          return;
        }
        return;
      }

      if (isTypingTarget(event)) return;

      if (event.code === "Space") {
        if (isInteractiveControlTarget(event) || options.isScenarioBriefingLocked()) return;
        event.preventDefault();
        options.onTogglePause();
        return;
      }

      const keyLower = event.key.toLowerCase();

      if (keyLower === "r" && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (options.isAnyModalOpen()) return;
        event.preventDefault();
        options.onRequestRestart();
        return;
      }

      if (keyLower === "n" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (options.isBlockingModalOpen()) return;
        options.onCycleNetwork(event.shiftKey);
        return;
      }

      if (keyLower === "p" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (options.isBlockingModalOpen()) return;
        options.onToggleGpuProfiler?.();
        return;
      }

      if (keyLower === "h" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (options.isBlockingModalOpen()) return;
        event.preventDefault();
        options.onToggleScenicUi?.();
        return;
      }

      if (keyLower === "v" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (options.isBlockingModalOpen()) return;
        event.preventDefault();
        options.onToggleFreeCam?.();
        return;
      }

      if (keyLower === "r" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        if (options.isBlockingModalOpen()) return;
        options.cameraController.resetFreeLook();
        return;
      }

      if (options.cameraController.isFreeCam() && !options.isBlockingModalOpen()) {
        if (event.key === "Shift") {
          options.cameraController.setFlyKey("boost", true);
        } else if (keyLower === "w" && !event.ctrlKey && !event.metaKey && !event.altKey) {
          options.cameraController.setFlyKey("forward", true);
          return;
        } else if (keyLower === "s" && !event.ctrlKey && !event.metaKey && !event.altKey) {
          options.cameraController.setFlyKey("backward", true);
          return;
        } else if (keyLower === "a" && !event.ctrlKey && !event.metaKey && !event.altKey) {
          options.cameraController.setFlyKey("left", true);
          return;
        } else if (keyLower === "d" && !event.ctrlKey && !event.metaKey && !event.altKey) {
          options.cameraController.setFlyKey("right", true);
          return;
        } else if (keyLower === "e" && !event.ctrlKey && !event.metaKey && !event.altKey) {
          options.cameraController.setFlyKey("up", true);
          return;
        } else if (keyLower === "q" && !event.ctrlKey && !event.metaKey && !event.altKey) {
          options.cameraController.setFlyKey("down", true);
          return;
        } else if (event.key === "PageUp") {
          event.preventDefault();
          options.cameraController.setFlyKey("up", true);
          return;
        } else if (event.key === "PageDown") {
          event.preventDefault();
          options.cameraController.setFlyKey("down", true);
          return;
        }
      }

      if (
        (event.key >= "0" && event.key <= "9") ||
        keyLower === "l" ||
        keyLower === "c" ||
        keyLower === "f" ||
        keyLower === "t"
      ) {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (options.isBlockingModalOpen()) return;
        options.onCameraKey(event.key);
        return;
      }

      if (event.key === "[" || event.key === "]") {
        if (options.isAnyModalOpen()) return;
        options.onCycleTarget(event.key === "[" ? -1 : 1);
        return;
      }

      if (event.key === "Enter") {
        if (isInteractiveControlTarget(event) || options.isAnyModalOpen()) return;
        event.preventDefault();
        options.onLaunchSam();
      }
    },
    { signal },
  );

  options.canvas.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
      if (event.button === 1) {
        event.preventDefault();
      }
      pointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
        downX: event.clientX,
        downY: event.clientY,
        button: event.button,
      });
      try {
        options.canvas.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic events in tests may not have an active pointerId
      }
    },
    { signal },
  );

  window.addEventListener(
    "pointermove",
    (event) => {
      const current = pointers.get(event.pointerId);
      if (!current) return;

      if (pointers.size === 1) {
        const dx = event.clientX - current.x;
        const dy = event.clientY - current.y;
        current.x = event.clientX;
        current.y = event.clientY;
        if (current.button === 0) {
          options.cameraController.orbit(dx, dy);
        } else if (current.button === 2) {
          if (event.shiftKey) {
            options.cameraController.pan(dx, dy);
          } else {
            options.cameraController.freeLook(dx, dy);
          }
        } else if (current.button === 1) {
          options.cameraController.pan(dx, dy);
        }
        return;
      }

      if (pointers.size === 2) {
        const entries = [...pointers.entries()];
        const otherEntry = entries.find(([id]) => id !== event.pointerId);
        if (!otherEntry) return;
        const other = otherEntry[1];

        const prevDist = Math.hypot(current.x - other.x, current.y - other.y);
        const prevMidX = (current.x + other.x) * 0.5;
        const prevMidY = (current.y + other.y) * 0.5;

        current.x = event.clientX;
        current.y = event.clientY;

        const nextDist = Math.hypot(current.x - other.x, current.y - other.y);
        const nextMidX = (current.x + other.x) * 0.5;
        const nextMidY = (current.y + other.y) * 0.5;

        if (prevDist > 4 && nextDist > 4) {
          options.cameraController.zoomBy(prevDist / nextDist);
        }
        options.cameraController.pan(nextMidX - prevMidX, nextMidY - prevMidY);
      }
    },
    { signal },
  );

  window.addEventListener(
    "pointerup",
    (event) => {
      const current = pointers.get(event.pointerId);
      const wasSinglePointer = pointers.size === 1;
      releasePointer(event.pointerId);
      if (
        current &&
        wasSinglePointer &&
        event.button === 0 &&
        isClickGesture(current.downX, current.downY, event.clientX, event.clientY)
      ) {
        options.onPick(event.clientX, event.clientY);
      }
    },
    { signal },
  );

  window.addEventListener(
    "pointercancel",
    (event) => {
      releasePointer(event.pointerId);
    },
    { signal },
  );

  options.canvas.addEventListener(
    "contextmenu",
    (event) => {
      event.preventDefault();
    },
    { signal },
  );

  options.canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      let delta = event.deltaY;
      if (event.deltaMode === 1) {
        delta *= 16;
      } else if (event.deltaMode === 2) {
        delta *= window.innerHeight || 800;
      }
      const sensitivity = event.ctrlKey ? 0.006 : 0.0018;
      options.cameraController.zoomBy(Math.exp(delta * sensitivity));
    },
    { passive: false, signal },
  );

  window.addEventListener(
    "keyup",
    (event) => {
      const keyLower = event.key.toLowerCase();
      if (event.key === "Shift") options.cameraController.setFlyKey("boost", false);
      else if (keyLower === "w") options.cameraController.setFlyKey("forward", false);
      else if (keyLower === "s") options.cameraController.setFlyKey("backward", false);
      else if (keyLower === "a") options.cameraController.setFlyKey("left", false);
      else if (keyLower === "d") options.cameraController.setFlyKey("right", false);
      else if (keyLower === "e" || event.key === "PageUp") options.cameraController.setFlyKey("up", false);
      else if (keyLower === "q" || event.key === "PageDown") options.cameraController.setFlyKey("down", false);
    },
    { signal },
  );

  window.addEventListener(
    "blur",
    () => {
      options.cameraController.clearFlyKeys();
    },
    { signal },
  );

  return {
    dispose(): void {
      pointers.clear();
      options.cameraController.clearFlyKeys();
      abortController.abort();
    },
  };
}
