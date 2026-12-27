const REMOTE_API_ORIGIN = 'https://beverage-empire-dxla7iqyya-de.a.run.app';

export function getApiBase() {
  const host = window.location.hostname || '';
  if (host.endsWith('.github.io')) {
    return REMOTE_API_ORIGIN;
  }
  return '';
}

export function apiUrl(path) {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${getApiBase()}${normalized}`;
}

// Resolve catalog image paths cleanly on both Cloud Run (/ or /site/) and GitHub Pages (/Beverage-Empire/site/).
export function resolveSiteAsset(assetPath) {
  if (!assetPath) return '';
  if (/^https?:\/\//i.test(assetPath) || assetPath.startsWith('data:')) {
    return assetPath;
  }
  if (assetPath.startsWith('/site/')) {
    return assetPath.slice('/site/'.length);
  }
  return assetPath.replace(/^\/+/, '');
}
