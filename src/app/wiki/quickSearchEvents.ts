export const OPEN_QUICK_SEARCH_EVENT = "wiki:open-quick-search";

export interface OpenQuickSearchDetail {
  query?: string | undefined;
  origin?: HTMLElement | null | undefined;
}

export function requestOpenQuickSearch(detail: OpenQuickSearchDetail = {}): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<OpenQuickSearchDetail>(OPEN_QUICK_SEARCH_EVENT, { detail }));
}

export function isQuickSearchShortcut(event: {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}): boolean {
  return (
    (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k"
  );
}
