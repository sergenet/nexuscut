const GA4_RESERVED_ATTRIBUTION_KEYS = new Set(['source', 'medium', 'campaign']);

export function trackEvent(eventName: string, parameters: Record<string, string | number | boolean | undefined> = {}) {
  if (typeof window === 'undefined') return;
  const gtag = (window as typeof window & { gtag?: (...args: unknown[]) => void }).gtag;
  if (typeof gtag !== 'function') return;
  // GA4 treats event parameters named `source`, `medium`, or `campaign` as
  // session traffic-attribution overrides (creating bogus "Unassigned" sessions).
  const safeParams: Record<string, string | number | boolean | undefined> = {};
  for (const [key, value] of Object.entries(parameters)) {
    safeParams[GA4_RESERVED_ATTRIBUTION_KEYS.has(key) ? `event_${key}` : key] = value;
  }
  gtag('event', eventName, safeParams);
}
