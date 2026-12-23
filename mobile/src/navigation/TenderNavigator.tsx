import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { createBottomTabNavigator, type BottomTabBarButtonProps, type BottomTabNavigationOptions } from '@react-navigation/bottom-tabs';
import { createNativeStackNavigator, type NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { DocumentIcon, HomeIcon, PersonIcon, PlusIcon } from '../components/icons';
import { useCrmTheme } from '../crm/theme';
import { CheckIcon } from '../crm/ui/crmIcons';
import { radii, shadows } from '../theme';
import { salesTabIcon } from './salesTabIcon';
import type { TenderStackParamList, TenderTabParamList } from '../tenders/navigation';
import { TenderAccessProvider, useTenderAccess } from '../tenders/TenderAccessContext';
import { TenderDetailScreen } from '../tenders/screens/TenderDetailScreen';
import { TenderFormScreen } from '../tenders/screens/TenderFormScreen';
import { TenderHomeScreen } from '../tenders/screens/TenderHomeScreen';
import { TenderListScreen, TenderResultsScreen } from '../tenders/screens/TenderListScreen';
import { TenderProfileScreen } from '../tenders/screens/TenderProfileScreen';
import { TenderStageScreen } from '../tenders/screens/TenderStageScreen';
import { TenderSubmitScreen } from '../tenders/screens/TenderSubmitScreen';

const Tab = createBottomTabNavigator<TenderTabParamList>();
const Stack = createNativeStackNavigator<TenderStackParamList>();

const BASE_HEIGHT = 66;
const BASE_PADDING_BOTTOM = 6;

// The same coloured tab icons as Task Management and the Leads apps (salesTabIcon.tsx).
const homeIcon = salesTabIcon(HomeIcon);
const tendersIcon = salesTabIcon(DocumentIcon, 'accent');
const resultsIcon = salesTabIcon(CheckIcon, 'success');
const profileIcon = salesTabIcon(PersonIcon, 'info');

/** Tab label with a small dot under the open one (as in TaskNavigator). */
function TabLabel({ focused, color, children }: { focused: boolean; color: string; children: string }) {
  return (
    <View style={styles.labelWrap}>
      <Text style={[styles.labelText, { color }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.2}>{children}</Text>
      <View style={[styles.activeDot, { backgroundColor: focused ? color : 'transparent' }]} />
    </View>
  );
}
const tabLabel = (props: { focused: boolean; color: string; children: string }) => <TabLabel {...props} />;

/** The "+" and "Profile" slots never show a screen of their own - a tap opens the form / profile. */
function Placeholder() {
  return <View collapsable={false} />;
}

/** The same raised red "+" as Task Management's New Task, for the tender person's New Tender. */
function RaisedNewTenderButton({ onPress, onLongPress, accessibilityState, testID }: BottomTabBarButtonProps) {
  const theme = useCrmTheme();
  return (
    <View style={styles.raisedSlot}>
      <View style={[styles.raisedHalo, { backgroundColor: theme.crestRed }]} pointerEvents="none" />
      <Pressable
        onPress={onPress}
        onLongPress={onLongPress}
        accessibilityRole="button"
        accessibilityLabel="New Tender"
        accessibilityState={accessibilityState}
        testID={testID}
        style={({ pressed }) => [styles.raisedCircle, { backgroundColor: theme.crestRed, borderColor: theme.surface }, pressed && styles.pressed]}
      >
        <PlusIcon size={26} color={theme.textOnPrimary} />
      </Pressable>
      <Text style={[styles.raisedLabel, { color: theme.textSecondary }]}>New Tender</Text>
    </View>
  );
}

function TenderTabs() {
  const theme = useCrmTheme();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<TenderStackParamList>>();
  const { access } = useTenderAccess();
  // The Tender app's own profile (TenderProfileScreen, on this app's stack).
  const openProfile = () => (navigation as unknown as NavigationProp<{ Profile: undefined }>).navigate('Profile');

  const screenOptions: BottomTabNavigationOptions = {
    headerShown: false,
    tabBarActiveTintColor: theme.primary,
    tabBarInactiveTintColor: theme.textMuted,
    sceneStyle: { backgroundColor: theme.background },
    tabBarStyle: {
      backgroundColor: theme.surface,
      borderTopColor: theme.border,
      height: BASE_HEIGHT + insets.bottom,
      paddingBottom: BASE_PADDING_BOTTOM + insets.bottom,
      paddingTop: 6,
    },
    tabBarLabel: tabLabel,
  };

  return (
    <Tab.Navigator screenOptions={screenOptions}>
      <Tab.Screen name="Home" component={TenderHomeScreen} options={{ tabBarIcon: homeIcon }} />
      <Tab.Screen name="Tenders" component={TenderListScreen} options={{ tabBarIcon: tendersIcon }} />
      {!!access?.canCreate && (
        <Tab.Screen
          name="NewTenderTab"
          component={Placeholder}
          options={{ title: 'New Tender', tabBarLabel: () => null, tabBarButton: RaisedNewTenderButton }}
          listeners={() => ({
            tabPress: (event) => {
              event.preventDefault();
              navigation.navigate('TenderForm');
            },
          })}
        />
      )}
      <Tab.Screen name="Results" component={TenderResultsScreen} options={{ tabBarIcon: resultsIcon }} />
      <Tab.Screen
        name="Me"
        component={Placeholder}
        options={{ title: 'Profile', tabBarIcon: profileIcon }}
        listeners={() => ({
          tabPress: (event) => {
            event.preventDefault();
            // Always the profile itself; switching apps is the avatar on Tender Home.
            openProfile();
          },
        })}
      />
    </Tab.Navigator>
  );
}

/**
 * The Tender app (tenders/): the tender person enters tenders and sends them to the PA; the PA
 * works them through to the result; the MD watches. RoleTabs mounts it - the only app of a Tender
 * Executive, and one switch away for the MD and the PA. Same bottom bar as the other apps.
 */
export function TenderNavigator() {
  const theme = useCrmTheme();
  return (
    <TenderAccessProvider>
      <Stack.Navigator screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.background } }}>
        <Stack.Screen name="TenderTabs" component={TenderTabs} />
        <Stack.Screen name="TenderDetail" component={TenderDetailScreen} />
        <Stack.Screen name="TenderForm" component={TenderFormScreen} options={{ animation: 'slide_from_bottom' }} />
        <Stack.Screen name="TenderSubmit" component={TenderSubmitScreen} />
        <Stack.Screen name="TenderStage" component={TenderStageScreen} options={{ animation: 'slide_from_bottom' }} />
        <Stack.Screen name="Profile" component={TenderProfileScreen} />
      </Stack.Navigator>
    </TenderAccessProvider>
  );
}

const styles = StyleSheet.create({
  raisedSlot: { flex: 1, alignItems: 'center' },
  // Soft glow ring around the raised "+".
  raisedHalo: { position: 'absolute', bottom: 14, width: 74, height: 74, borderRadius: 37, opacity: 0.14 },
  labelWrap: { alignItems: 'center' },
  labelText: { fontSize: 11, fontWeight: '600' },
  activeDot: { width: 5, height: 5, borderRadius: 3, marginTop: 2 },
  raisedCircle: {
    position: 'absolute',
    bottom: 22,
    width: 58,
    height: 58,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 4,
    ...shadows.raised,
  },
  raisedLabel: { position: 'absolute', bottom: 2, fontSize: 11, fontWeight: '600' },
  pressed: { opacity: 0.9 },
});
