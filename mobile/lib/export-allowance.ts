import { Platform } from 'react-native';
import { accountHeaders } from './account';

export type ExportAllowance = {
  authenticated: boolean;
  /** True when the answer came from the signed-in account, not the install. */
  account?: boolean;
  planTier: string;
  isPro: boolean;
  /** 'stripe' when the plan was bought on the website, 'revenuecat' in the app. */
  billingSource?: string | null;
  used: number;
  /** null for paid plans, which have no monthly cap */
  limit: number | null;
  /** null for paid plans */
  remaining: number | null;
  canExport: boolean;
  maxHeight: number;
  resetAt: string;
};

export const apiBase = () =>
  Platform.OS === 'web' ? '' : (process.env.EXPO_PUBLIC_API_BASE_URL || 'https://nexuscut.io').replace(/\/$/, '');

/**
 * What this install may still export, read before a render starts.
 *
 * The render API is the authority; this only exists so the editor can show the
 * remaining allowance and the resolution cap up front instead of surfacing the
 * limit as a failure after the render.
 */
export async function fetchExportAllowance(): Promise<ExportAllowance | null> {
  try {
    const response = await fetch(`${apiBase()}/api/export-allowance`, {
      method: 'GET',
      headers: await accountHeaders(),
    });
    if (!response.ok) return null;
    return (await response.json()) as ExportAllowance;
  } catch (error) {
    console.warn('Could not read export allowance', error);
    return null;
  }
}
