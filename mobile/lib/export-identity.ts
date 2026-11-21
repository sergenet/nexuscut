import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomId } from './random-id';

const STORAGE_KEY = 'nexuscut.export.identity';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let cached: string | null = null;

/**
 * A stable, anonymous identifier for this install.
 *
 * The render API keeps a free monthly export allowance per identity. Native
 * requests carry no cookies, so without this every export arrived as a brand-new
 * guest and the 10-export free cap could never be reached.
 *
 * Not a tracking id: it exists only to count exports, and it is cleared with the
 * app's data.
 */
export async function getExportIdentity(): Promise<string> {
  if (cached) return cached;

  try {
    const stored = await AsyncStorage.getItem(STORAGE_KEY);
    if (stored && UUID_RE.test(stored)) {
      cached = stored;
      return stored;
    }
  } catch (error) {
    console.warn('Could not read export identity', error);
  }

  const fresh = randomId();
  cached = fresh;
  try {
    await AsyncStorage.setItem(STORAGE_KEY, fresh);
  } catch (error) {
    console.warn('Could not persist export identity', error);
  }
  return fresh;
}
