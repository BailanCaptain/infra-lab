const interactive =
  'input, textarea, select, button, a, [contenteditable="true"], [role="button"], [role="slider"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="radio"]';

export function isInteractiveOrEditableTarget(el: EventTarget | null): boolean {
  return (
    el instanceof Element &&
    ((el instanceof HTMLElement && el.isContentEditable) || el.closest(interactive) !== null)
  );
}
