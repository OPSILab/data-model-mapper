// The page asked before the Keycloak login, opened again after it instead of the home page. Kept in sessionStorage:
// the login leaves the GUI. Only paths of the GUI ("/..."), never another site.

const STORAGE_KEY = 'dmm.returnUrl';

export function saveReturnUrl(url: string): void {
  try {
    if (isAppPath(url) && url !== '/' && !url.startsWith('/login')) sessionStorage.setItem(STORAGE_KEY, url);
  } catch {
    // storage not available: back to the home page after the login
  }
}

/** The saved page (removed), or "/". */
export function takeReturnUrl(): string {
  try {
    const url = sessionStorage.getItem(STORAGE_KEY);
    sessionStorage.removeItem(STORAGE_KEY);
    return url && isAppPath(url) ? url : '/';
  } catch {
    return '/';
  }
}

// "/x" yes; "//other.site", "/\\other.site", "https://..." no
function isAppPath(url: string): boolean {
  return typeof url === 'string' && url.startsWith('/') && !url.startsWith('//') && !url.startsWith('/\\');
}
