import { state } from "./state";

let rerender: () => void = () => {};

export function onNavigate(fn: () => void): void {
  rerender = fn;
}

export function goMenu(): void {
  history.pushState({}, "", state.tableToken ? `/t/${state.tableToken}` : "/menu");
  document.body.classList.remove("is-status");
  rerender();
  scrollTo({ top: 0 });
}

export function goOrder(id: string): void {
  history.pushState({}, "", `/order/${id}`);
  rerender();
  scrollTo({ top: 0 });
}
