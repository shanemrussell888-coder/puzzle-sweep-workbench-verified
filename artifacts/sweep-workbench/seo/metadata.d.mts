export const SITE_NAME: string;
export const SITE_ORIGIN: string;
export const IMAGE_ALT: string;
export function normalizeBase(base?: string): string;
export function getPageMetadata(pathname: string): { title: string; description: string; path: string; robots: string };
export function renderMetadata(pathname: string, base?: string): string;
export function applyMetadata(html: string, pathname: string, base?: string): string;
