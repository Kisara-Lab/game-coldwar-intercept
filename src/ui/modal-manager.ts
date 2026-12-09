export interface ManagedModalOptions {
  id: string;
  element: HTMLElement;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  initialFocus?: HTMLElement | (() => HTMLElement | null);
  onClose?: () => void;
  closeOnEscape?: boolean | (() => boolean);
  closeOnBackdrop?: boolean;
  restoreFocus?: boolean;
}

interface StackEntry {
  options: ManagedModalOptions;
  previousFocus: HTMLElement | null;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function isElementVisible(el: HTMLElement): boolean {
  if (el.hidden) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  return el.getClientRects().length > 0;
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => isElementVisible(el) && el.tabIndex >= 0,
  );
}

export class ModalManager {
  private readonly stack: StackEntry[] = [];
  private readonly abortController = new AbortController();
  private readonly isExternalLockActive?: () => boolean;

  constructor(options?: { isExternalLockActive?: () => boolean }) {
    this.isExternalLockActive = options?.isExternalLockActive;

    document.addEventListener(
      "keydown",
      (event) => {
        if (this.isExternalLockActive?.()) return;
        const top = this.stack[this.stack.length - 1];
        if (!top) return;

        if (event.key === "Escape") {
          const allowEscape =
            typeof top.options.closeOnEscape === "function"
              ? top.options.closeOnEscape()
              : top.options.closeOnEscape !== false;
          if (!allowEscape) return;
          event.preventDefault();
          event.stopPropagation();
          if (top.options.onClose) {
            top.options.onClose();
          } else {
            this.close(top.options.id);
          }
          return;
        }

        if (event.key === "Tab") {
          const focusables = getFocusableElements(top.options.element);
          if (focusables.length === 0) {
            event.preventDefault();
            top.options.element.focus();
            return;
          }
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          const active = document.activeElement as HTMLElement | null;

          if (event.shiftKey) {
            if (!active || active === first || !top.options.element.contains(active)) {
              event.preventDefault();
              last.focus();
            }
          } else if (!active || active === last || !top.options.element.contains(active)) {
            event.preventDefault();
            first.focus();
          }
        }
      },
      { capture: true, signal: this.abortController.signal },
    );

    document.addEventListener(
      "pointerdown",
      (event) => {
        if (this.isExternalLockActive?.()) return;
        const top = this.stack[this.stack.length - 1];
        if (!top || !top.options.closeOnBackdrop) return;
        if (event.target === top.options.element) {
          if (top.options.onClose) {
            top.options.onClose();
          } else {
            this.close(top.options.id);
          }
        }
      },
      { capture: true, signal: this.abortController.signal },
    );
  }

  open(options: ManagedModalOptions): void {
    const existingIndex = this.stack.findIndex((entry) => entry.options.id === options.id);
    if (existingIndex >= 0) {
      const [existing] = this.stack.splice(existingIndex, 1);
      existing.options = options;
      this.stack.push(existing);
    } else {
      const previousFocus =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      this.stack.push({ options, previousFocus });
    }

    const { element, ariaLabel, ariaLabelledBy, initialFocus } = options;
    if (!element.hasAttribute("role")) {
      element.setAttribute("role", "dialog");
    }
    element.setAttribute("aria-modal", "true");
    if (ariaLabel && !element.hasAttribute("aria-label") && !element.hasAttribute("aria-labelledby")) {
      element.setAttribute("aria-label", ariaLabel);
    }
    if (ariaLabelledBy && !element.hasAttribute("aria-labelledby")) {
      element.setAttribute("aria-labelledby", ariaLabelledBy);
    }

    // Ensure container can receive fallback focus if no child is focusable
    if (!element.hasAttribute("tabindex")) {
      element.setAttribute("tabindex", "-1");
    }

    if (this.isExternalLockActive?.()) return;

    const target =
      typeof initialFocus === "function"
        ? initialFocus()
        : initialFocus ?? getFocusableElements(element)[0] ?? element;
    if (target && isElementVisible(target)) {
      target.focus({ preventScroll: true });
    } else if (isElementVisible(element)) {
      element.focus({ preventScroll: true });
    }
  }

  close(id: string): void {
    const index = this.stack.findIndex((entry) => entry.options.id === id);
    if (index < 0) return;
    const [removed] = this.stack.splice(index, 1);
    const shouldRestore = removed.options.restoreFocus !== false;
    if (shouldRestore && !this.isExternalLockActive?.()) {
      const prev = removed.previousFocus;
      if (prev && prev.isConnected && isElementVisible(prev)) {
        prev.focus({ preventScroll: true });
      }
    }
  }

  isOpen(id?: string): boolean {
    if (id === undefined) return this.stack.length > 0;
    return this.stack.some((entry) => entry.options.id === id);
  }

  hasAnyOpen(): boolean {
    return this.stack.length > 0;
  }

  topId(): string | null {
    return this.stack.length > 0 ? this.stack[this.stack.length - 1].options.id : null;
  }

  dispose(): void {
    this.abortController.abort();
    this.stack.length = 0;
  }
}
