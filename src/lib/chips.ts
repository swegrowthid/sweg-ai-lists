/** On phones the chip row scrolls sideways, so a filter set from the URL can sit
 *  off screen. Scrolls only the row: `scrollIntoView` would also move the page. */
export function revealPressedChip(row: HTMLElement | null): void {
  const chip = row?.querySelector<HTMLElement>('.chip[aria-pressed="true"]');
  if (!row || !chip || row.scrollWidth <= row.clientWidth) return;
  const offset = chip.getBoundingClientRect().left - row.getBoundingClientRect().left;
  row.scrollLeft += offset - (row.clientWidth - chip.offsetWidth) / 2;
}
