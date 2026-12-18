import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as StoreReview from 'expo-store-review';

const STORAGE_KEY = 'nexuscut.store_review.v1';
const MIN_EXPORTS_BEFORE_PROMPT = 2;
const COOLDOWN_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
const MAX_PROMPTS = 3;

type ReviewState = {
  successCount: number;
  promptCount: number;
  lastPromptAt: number;
};

async function loadState(): Promise<ReviewState> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return { successCount: 0, promptCount: 0, lastPromptAt: 0 };
    const parsed = JSON.parse(raw) as Partial<ReviewState>;
    return {
      successCount: Number(parsed.successCount) || 0,
      promptCount: Number(parsed.promptCount) || 0,
      lastPromptAt: Number(parsed.lastPromptAt) || 0,
    };
  } catch {
    return { successCount: 0, promptCount: 0, lastPromptAt: 0 };
  }
}

async function saveState(state: ReviewState): Promise<void> {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Non-critical; ignore storage errors.
  }
}

/**
 * Records a successful video export and, once the user has experienced clear
 * value (2+ completed exports, 90-day cooldown), requests the native 1-tap
 * iOS / Android in-app review sheet. Never throws or blocks the editor.
 */
export async function recordExportAndMaybeRequestReview(delayMs = 600): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    const state = await loadState();
    const nextCount = state.successCount + 1;
    const now = Date.now();
    const eligible =
      nextCount >= MIN_EXPORTS_BEFORE_PROMPT &&
      state.promptCount < MAX_PROMPTS &&
      now - state.lastPromptAt >= COOLDOWN_MS;

    if (!eligible) {
      await saveState({ ...state, successCount: nextCount });
      return;
    }

    const available = await StoreReview.isAvailableAsync();
    if (!available) {
      await saveState({ ...state, successCount: nextCount });
      return;
    }

    await saveState({
      successCount: nextCount,
      promptCount: state.promptCount + 1,
      lastPromptAt: now,
    });

    setTimeout(() => {
      StoreReview.requestReview().catch(() => {});
    }, delayMs);
  } catch {
    // Review prompts must never interrupt normal app usage.
  }
}
