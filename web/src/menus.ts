const VIEWPORT_MARGIN = 4;

const menus = [...document.querySelectorAll<HTMLElement>(".menu")];

export function closeMenus(): void {
  for (const menu of menus) menu.hidden = true;
}

export function isMenuOpen(): boolean {
  return menus.some((menu) => !menu.hidden);
}

export function openMenu(menu: HTMLElement, anchor: Element): void {
  closeMenus();
  menu.hidden = false;
  const { bottom, left } = anchor.getBoundingClientRect();
  const rightmostLeft = window.innerWidth - menu.offsetWidth - VIEWPORT_MARGIN;
  menu.style.top = `${bottom + 2}px`;
  menu.style.left = `${Math.max(VIEWPORT_MARGIN, Math.min(left, rightmostLeft))}px`;
  menu.querySelector<HTMLButtonElement>("button:enabled")?.focus();
}
