import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, Dimensions, Image } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { PAID_PLANS } from '../lib/plans';

const { width } = Dimensions.get('window');

export default function PricingPage() {
  const router = useRouter();

  return (
    <View style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={24} color="#fff" />
          <Image source={require('../assets/logo.png')} style={{ width: 28, height: 28, borderRadius: 7 }} />
          <Text style={styles.logoText}>NexusCut</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.heroSection}>
          <Text style={styles.heroTitle}>Simple pricing. <Text style={styles.highlight}>Powerful results.</Text></Text>
          <Text style={styles.heroSubtitle}>
            The same plans as nexuscut.io. One account and one subscription work in the app and on the website.
          </Text>
        </View>

        <View style={styles.pricingGrid}>
          {/* Free Tier */}
          <View style={styles.pricingCard}>
            <Text style={styles.planName}>Free</Text>
            <Text style={styles.planPrice}>$0</Text>
            <Text style={styles.planSub}>Perfect for new creators</Text>
            <View style={styles.featuresList}>
              <FeatureItem text="Web Video Editor Access" />
              <FeatureItem text="Standard Auto-Captions" />
              <FeatureItem text="Fast exports at 540p" />
              <FeatureItem text="High-quality exports up to 720p" />
              <FeatureItem text="10 Exports / Month" />
              <FeatureItem text="No watermark" />
            </View>
            <TouchableOpacity style={styles.ctaBtnOutline} onPress={() => router.push('/editor')}>
              <Text style={styles.ctaTextOutline}>Start Free</Text>
            </TouchableOpacity>
          </View>

          {PAID_PLANS.map(plan => (
            <View key={plan.id} style={[styles.pricingCard, plan.popular && styles.popularCard]}>
              {plan.popular && (
                <View style={styles.popularBadge}>
                  <Text style={styles.popularBadgeText}>MOST POPULAR</Text>
                </View>
              )}
              <Text style={styles.planName}>{plan.name}</Text>
              <View style={styles.priceRow}>
                <Text style={styles.planPrice}>{plan.price}</Text>
                <Text style={styles.priceInterval}>{plan.period}</Text>
              </View>
              <Text style={styles.planSub}>{plan.description}</Text>
              {plan.trialDays ? (
                <Text style={styles.trialText}>Starts with a {plan.trialDays}-day free trial</Text>
              ) : null}
              <View style={styles.featuresList}>
                {plan.features.map(feature => (
                  <FeatureItem key={feature} text={feature} />
                ))}
              </View>
              <TouchableOpacity
                style={plan.popular ? styles.ctaBtnPrimary : styles.ctaBtnOutline}
                onPress={() => router.push(`/paywall?tier=${plan.id}`)}
              >
                <Text style={plan.popular ? styles.ctaTextPrimary : styles.ctaTextOutline}>
                  {plan.trialDays ? `Start ${plan.name} Trial` : `Choose ${plan.name}`}
                </Text>
              </TouchableOpacity>
            </View>
          ))}
        </View>

        {/* Guarantee Section */}
        <View style={styles.guaranteeSection}>
          <Ionicons name="shield-checkmark" size={32} color="#00E0FF" />
          <Text style={styles.guaranteeText}>
            Cancel anytime • No hidden fees • 7-day refund policy{'\n'}
            Bought on the website? Sign in with the same email — your plan is already here.
          </Text>
        </View>

      </ScrollView>
    </View>
  );
}

function FeatureItem({ text }: { text: string }) {
  return (
    <View style={styles.featureItem}>
      <Ionicons name="checkmark" size={20} color="#00E0FF" />
      <Text style={styles.featureText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0F0F0F' },
  header: { flexDirection: 'row', alignItems: 'center', padding: 24, borderBottomWidth: 1, borderColor: '#1A1A1A' },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  logoText: { color: '#fff', fontSize: 24, fontWeight: '900', letterSpacing: -0.5 },
  scrollContent: { flexGrow: 1, alignItems: 'center', paddingBottom: 64, paddingHorizontal: 24 },
  heroSection: { paddingVertical: 60, alignItems: 'center' },
  heroTitle: { color: '#fff', fontSize: width > 768 ? 48 : 36, fontWeight: '900', textAlign: 'center', marginBottom: 16 },
  highlight: { color: '#00E0FF' },
  heroSubtitle: { color: '#a1a1aa', fontSize: 18, textAlign: 'center', lineHeight: 26 },
  pricingGrid: { flexDirection: width > 768 ? 'row' : 'column', flexWrap: 'wrap', justifyContent: 'center', gap: 24, width: '100%', maxWidth: 1240 },
  pricingCard: { flexGrow: 1, flexBasis: width > 768 ? 270 : undefined, width: width > 768 ? undefined : '100%', backgroundColor: '#1A1A1A', borderRadius: 16, padding: 32, borderWidth: 1, borderColor: '#27272a', position: 'relative' },
  popularCard: { borderColor: '#00E0FF', backgroundColor: '#162128' },
  popularBadge: { position: 'absolute', top: -12, alignSelf: 'center', backgroundColor: '#00E0FF', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12 },
  popularBadgeText: { color: '#000', fontSize: 12, fontWeight: 'bold' },
  planName: { color: '#fff', fontSize: 24, fontWeight: 'bold', marginBottom: 8 },
  priceRow: { flexDirection: 'row', alignItems: 'baseline', marginBottom: 8 },
  planPrice: { color: '#fff', fontSize: 48, fontWeight: '900' },
  priceInterval: { fontSize: 18, color: '#a1a1aa', marginLeft: 4 },
  planSub: { color: '#a1a1aa', fontSize: 14, marginBottom: 8 },
  trialText: { color: '#34d399', fontSize: 13, fontWeight: '700', marginBottom: 16 },
  featuresList: { gap: 14, marginBottom: 28, marginTop: 12, flex: 1 },
  featureItem: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  featureText: { color: '#fff', fontSize: 15, flex: 1, lineHeight: 21 },
  ctaBtnOutline: { borderWidth: 1, borderColor: '#333', paddingVertical: 16, borderRadius: 8, alignItems: 'center' },
  ctaTextOutline: { color: '#fff', fontSize: 16, fontWeight: 'bold' },
  ctaBtnPrimary: { backgroundColor: '#00E0FF', paddingVertical: 16, borderRadius: 8, alignItems: 'center' },
  ctaTextPrimary: { color: '#000', fontSize: 16, fontWeight: 'bold' },
  guaranteeSection: { flexDirection: 'row', alignItems: 'center', gap: 16, marginTop: 64, backgroundColor: '#1A1A1A', padding: 24, borderRadius: 12, borderWidth: 1, borderColor: '#27272a', maxWidth: 1100 },
  guaranteeText: { color: '#fff', fontSize: 16, fontWeight: '600', flex: 1, lineHeight: 23 }
});
