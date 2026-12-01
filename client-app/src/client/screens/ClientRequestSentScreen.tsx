import React from 'react';
import { BackHandler, Pressable, ScrollView, Text, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { BriefcaseIcon, CalendarIcon, CheckCircleIcon, CloseIcon, InboxIcon, PinIcon, UsersIcon } from '../../components/icons';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { formatDate } from '../format';
import type { ClientStackParamList } from '../navigation';

/**
 * Shown right after a service request is sent (web: PortalRequestSent): a big tick, a summary of
 * what was asked for, what happens next, and buttons to My requests or a new request.
 */

const factory = (t: CrmTheme) => {
  const ink = t.isDark ? '#E6E7EA' : '#1B1C1F';
  const sub = t.isDark ? '#A3A7AE' : '#5E6470';
  const card = t.isDark ? t.surface : '#FFFFFF';
  const line = t.isDark ? 'rgba(255,255,255,0.08)' : '#ECEFF4';
  const blue = t.isDark ? '#A8C7FA' : '#0B57D0';
  return {
    screen: { flex: 1, backgroundColor: t.isDark ? t.background : '#F6F8FC' },
    body: { paddingHorizontal: 20 },
    topBar: { height: 52, paddingHorizontal: 12, justifyContent: 'center' as const },
    close: { width: 40, height: 40, borderRadius: 20, alignItems: 'center' as const, justifyContent: 'center' as const },
    hero: { alignItems: 'center' as const, paddingTop: 4, paddingBottom: 8 },
    title: { fontSize: 23, fontWeight: '800' as const, color: ink, marginTop: 18, textAlign: 'center' as const },
    sub: { fontSize: 15, color: sub, marginTop: 6, textAlign: 'center' as const, lineHeight: 21 },
    card: { marginTop: 18, padding: 18, borderRadius: 22, backgroundColor: card, borderWidth: 1, borderColor: line },
    cardTitle: { fontSize: 15.5, fontWeight: '700' as const, color: ink, marginBottom: 4 },
    row: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: 12, paddingVertical: 9 },
    rowText: { flex: 1, fontSize: 14.5, color: ink, lineHeight: 20 },
    stepNum: { width: 30, height: 30, borderRadius: 15, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: t.isDark ? 'rgba(168,199,250,0.14)' : '#EEF3FE' },
    stepTitle: { fontSize: 14.5, fontWeight: '700' as const, color: ink },
    stepText: { fontSize: 13, color: sub, marginTop: 1, lineHeight: 18 },
    actions: { gap: 10, marginTop: 24 },
    primary: { height: 52, borderRadius: 26, alignItems: 'center' as const, justifyContent: 'center' as const, backgroundColor: blue },
    primaryText: { fontSize: 15.5, fontWeight: '700' as const, color: t.isDark ? '#0B1B3A' : '#FFFFFF' },
    ghost: { height: 52, borderRadius: 26, alignItems: 'center' as const, justifyContent: 'center' as const, borderWidth: 1.5, borderColor: t.isDark ? 'rgba(168,199,250,0.35)' : '#A9C4F5' },
    ghostText: { fontSize: 15.5, fontWeight: '700' as const, color: blue },
    pressed: { opacity: 0.75 },
  };
};

function BigTick() {
  return (
    <Svg width={96} height={96} viewBox="0 0 96 96">
      <Defs>
        <LinearGradient id="sentTick" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#34C3A0" />
          <Stop offset="1" stopColor="#12936F" />
        </LinearGradient>
      </Defs>
      <Circle cx={48} cy={48} r={46} fill="#34C3A0" opacity={0.14} />
      <Circle cx={48} cy={48} r={34} fill="url(#sentTick)" />
      <Path d="M34 49l9.5 9.5L63 39" stroke="#FFFFFF" strokeWidth={6} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}

export function ClientRequestSentScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<ClientStackParamList>>();
  const { params } = useRoute<RouteProp<ClientStackParamList, 'ClientRequestSent'>>();
  const { styles, theme } = useCrmStyles(factory);
  const insets = useSafeAreaInsets();
  const blue = theme.isDark ? '#A8C7FA' : '#0B57D0';

  // The phone's back button goes to My requests (not to the empty form). popTo goes BACK to that
  // screen; navigate() would not (React Navigation 7) and back would never leave this page.
  const toMine = React.useCallback(() => navigation.popTo('ClientRequestService', { tab: 'mine', at: Date.now() }), [navigation]);
  const toHome = () => navigation.popTo('ClientHome');
  useFocusEffect(
    React.useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        toMine();
        return true;
      });
      return () => sub.remove();
    }, [toMine]),
  );

  const when = `${params.date ? formatDate(params.date, { weekday: 'short', day: 'numeric', month: 'short' }) : 'Any date'} · ${params.slot || 'Any time'}`;
  const next = [
    { Icon: InboxIcon, title: 'We review your request', text: 'Our team checks the services and the outlet.' },
    { Icon: UsersIcon, title: 'We schedule the visit', text: 'A technician is assigned for your preferred date and time.' },
    { Icon: BriefcaseIcon, title: 'You track it in Jobs', text: 'The job shows there once it is assigned.' },
  ];

  return (
    <View style={[styles.screen, { paddingTop: insets.top }]}>
      <View style={styles.topBar}>
        <Pressable onPress={toHome} hitSlop={10} style={({ pressed }) => [styles.close, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Close, back to Home">
          <CloseIcon size={20} color={theme.textPrimary} />
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: Math.max(insets.bottom, 16) + 16 }]}>
        <View style={styles.hero}>
          <BigTick />
          <Text style={styles.title}>Your request has been sent</Text>
          <Text style={styles.sub}>Thank you. Our team will confirm and schedule it shortly.</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>You asked for</Text>
          {params.services.map((s) => (
            <View key={s} style={styles.row}>
              <CheckCircleIcon size={18} color="#1E8E3E" />
              <Text style={styles.rowText}>{s}</Text>
            </View>
          ))}
          {!!params.outlet && (
            <View style={styles.row}>
              <PinIcon size={18} color={theme.textMuted} />
              <Text style={styles.rowText}>{params.outlet}</Text>
            </View>
          )}
          <View style={styles.row}>
            <CalendarIcon size={18} color={theme.textMuted} />
            <Text style={styles.rowText}>{when}</Text>
          </View>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>What happens next</Text>
          {next.map((n) => (
            <View key={n.title} style={styles.row}>
              <View style={styles.stepNum}>
                <n.Icon size={15} color={blue} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.stepTitle}>{n.title}</Text>
                <Text style={styles.stepText}>{n.text}</Text>
              </View>
            </View>
          ))}
        </View>

        <View style={styles.actions}>
          <Pressable onPress={toMine} style={({ pressed }) => [styles.primary, pressed && styles.pressed]} accessibilityRole="button">
            <Text style={styles.primaryText}>View my requests</Text>
          </Pressable>
          <Pressable onPress={() => navigation.popTo('ClientRequestService', { tab: 'new', at: Date.now() })} style={({ pressed }) => [styles.ghost, pressed && styles.pressed]} accessibilityRole="button">
            <Text style={styles.ghostText}>Request another service</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}
