/**
 * The paid plans sold on nexuscut.io, mirrored in the app.
 *
 * Keep this in step with `src/app/pricing/page.tsx`: the website and the mobile
 * apps sell the same subscriptions against one account, so the tiers, prices
 * shown on marketing screens, and App Store / Play product ids must agree.
 */
export type PaidTier = 'creator' | 'pro' | 'agency';

export type PaidPlan = {
  id: PaidTier;
  name: string;
  price: string;
  period: string;
  description: string;
  features: string[];
  popular: boolean;
  /** Trial offered on the website; store products mirror it where configured. */
  trialDays?: number;
  /** App Store / Google Play subscription product id. */
  storeProductId: string;
};

export const PAID_PLANS: PaidPlan[] = [
  {
    id: 'creator',
    name: 'Creator',
    price: '$12',
    period: '/mo',
    description: 'For consistent content creators',
    features: [
      'Everything in Free',
      'Unlimited 1080p exports',
      'Access to all standard editor tools',
      'Standard export queue',
      'Priority access to new creator features',
    ],
    popular: true,
    storeProductId: 'com.sergenet.nexuscut.creator.monthly',
  },
  {
    id: 'pro',
    name: 'Pro',
    price: '$29',
    period: '/mo',
    description: 'For creators publishing at a serious pace',
    features: [
      'Everything in Creator',
      'Growth Mode: scored hooks, pacing, vertical edit, and Retention Focus captions',
      'Nexus ScriptCut: edit video by deleting transcript words',
      'Filler-word and repeated-phrase suggestions',
      'Priority export queue',
      'Brand Kit: caption colors, custom font, and logo watermark',
    ],
    popular: false,
    trialDays: 7,
    storeProductId: 'com.sergenet.nexuscut.pro.monthly',
  },
  {
    id: 'agency',
    name: 'Agency',
    price: '$49',
    period: '/mo',
    description: 'For freelancers and small client studios',
    features: [
      'Everything in Pro',
      'Five switchable client Brand Kits',
      'Agency-priority export queue',
      'Commercial client-use rights',
      'Client-specific colors, fonts, and optional logos',
    ],
    popular: false,
    trialDays: 7,
    storeProductId: 'com.sergenet.nexuscut.agency.monthly',
  },
];

export const PAID_TIERS: PaidTier[] = PAID_PLANS.map(plan => plan.id);

export function isPaidTier(value: unknown): value is PaidTier {
  return value === 'creator' || value === 'pro' || value === 'agency';
}

export function planForTier(tier: PaidTier): PaidPlan {
  return PAID_PLANS.find(plan => plan.id === tier) ?? PAID_PLANS[1];
}

export function planNameForTier(tier: string | null | undefined): string {
  if (tier === 'free') return 'Free';
  return isPaidTier(tier) ? planForTier(tier).name : 'Free';
}
