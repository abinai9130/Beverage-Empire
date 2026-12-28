import type { DrinkCustomization } from './types';

const REMOTE_API_ORIGIN = 'https://beverage-empire-dxla7iqyya-de.a.run.app';

export function getApiBase(): string {
  const host = window.location.hostname || '';
  if (host.endsWith('.github.io')) {
    return REMOTE_API_ORIGIN;
  }
  return '';
}

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${getApiBase()}${normalized}`;
}

export function resolveSiteAsset(assetPath?: string): string {
  if (!assetPath) return '';
  if (/^https?:\/\//i.test(assetPath) || assetPath.startsWith('data:')) {
    return assetPath;
  }
  if (assetPath.startsWith('/site/')) {
    return assetPath.slice('/site/'.length);
  }
  return assetPath.replace(/^\/+/, '');
}

export function money(amount: number): string {
  return `₹${Number(amount || 0).toLocaleString('en-IN')}`;
}

export const DEFAULT_CUSTOMIZATION: DrinkCustomization = {
  size: 'Regular',
  sweetness: 'Regular',
  milk: 'Whole',
  ice: 'Regular',
};

export const CUSTOMIZATION_OPTIONS: {
  size: DrinkCustomization['size'][];
  sweetness: DrinkCustomization['sweetness'][];
  milk: DrinkCustomization['milk'][];
  ice: DrinkCustomization['ice'][];
} = {
  size: ['Regular', 'Large'],
  sweetness: ['Regular', 'Less Sugar', 'Unsweetened'],
  milk: ['Whole', 'Oat', 'Almond', 'None'],
  ice: ['Regular', 'Less Ice', 'No Ice'],
};

export function formatPrefs(pref?: Partial<DrinkCustomization>): string {
  if (!pref || typeof pref !== 'object') return '';
  return (['size', 'milk', 'sweetness', 'ice'] as const)
    .map((k) => pref[k])
    .filter((v): v is NonNullable<typeof v> => Boolean(v) && v !== 'Whole' && v !== 'Regular')
    .join(' · ');
}

export function formatTimestamp(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  }
  if (typeof value === 'object') {
    const secs = (value as { _seconds?: number; seconds?: number })._seconds ?? (value as { seconds?: number }).seconds;
    if (typeof secs === 'number') {
      return new Date(secs * 1000).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
    }
  }
  return '';
}

export function orderTimeMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'string') {
    const d = Date.parse(value);
    return Number.isNaN(d) ? 0 : d;
  }
  if (typeof value === 'object') {
    const secs = (value as { _seconds?: number; seconds?: number })._seconds ?? (value as { seconds?: number }).seconds;
    if (typeof secs === 'number') return secs * 1000;
  }
  return 0;
}
