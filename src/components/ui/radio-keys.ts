import type { KeyboardEvent } from "react";

/**
 * Arrow-key movement for a role="radiogroup" of native buttons (the ARIA radio pattern):
 * Right/Down go to the next enabled radio, Left/Up to the previous, Home/End to the ends.
 * The new radio is focused and clicked, so its onClick selects it. Pair with a roving
 * tabindex (0 on the checked radio, -1 on the rest) via `rovingTabIndex`.
 *
 * The event is stopped so the global transport shortcuts (arrow keys seek) never see it.
 */
export function onRadioGroupKeyDown(e: KeyboardEvent<HTMLElement>) {
  const radios = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]:not(:disabled)'));
  if (radios.length === 0) return;
  const i = radios.indexOf(document.activeElement as HTMLButtonElement);
  let next: number;
  switch (e.key) {
    case "ArrowRight":
    case "ArrowDown":
      next = (i + 1) % radios.length;
      break;
    case "ArrowLeft":
    case "ArrowUp":
      next = (i - 1 + radios.length) % radios.length;
      break;
    case "Home":
      next = 0;
      break;
    case "End":
      next = radios.length - 1;
      break;
    default:
      return;
  }
  e.preventDefault();
  e.stopPropagation();
  radios[next].focus();
  radios[next].click();
}

/**
 * tabIndex for one radio in a roving group: the checked radio is the Tab stop; if none is
 * checked (or the checked one is disabled), the first enabled radio is.
 */
export function rovingTabIndex<T>(items: readonly T[], index: number, isChecked: (t: T) => boolean, isDisabled: (t: T) => boolean): 0 | -1 {
  const checked = items.findIndex((t) => isChecked(t) && !isDisabled(t));
  const stop = checked >= 0 ? checked : items.findIndex((t) => !isDisabled(t));
  return index === stop ? 0 : -1;
}
