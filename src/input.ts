const TYPABLE_INPUT_TYPES = new Set([
  "email",
  "number",
  "password",
  "search",
  "tel",
  "text",
  "url",
]);

const INTERACTIVE_ROLES = new Set(["button", "checkbox", "radio", "slider", "switch", "tab"]);

export function isTypingTarget(event: KeyboardEvent): boolean {
  if (event.isComposing) return true;
  const target = event.target;
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target instanceof HTMLInputElement) return TYPABLE_INPUT_TYPES.has(target.type);
  return target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement;
}

export function isInteractiveControlTarget(event: KeyboardEvent): boolean {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return false;
  if (
    target instanceof HTMLButtonElement ||
    target instanceof HTMLAnchorElement ||
    target instanceof HTMLDetailsElement ||
    target.tagName === "SUMMARY"
  ) {
    return true;
  }
  if (target instanceof HTMLInputElement && !TYPABLE_INPUT_TYPES.has(target.type)) {
    return true;
  }
  const role = target.getAttribute("role");
  return role !== null && INTERACTIVE_ROLES.has(role);
}
