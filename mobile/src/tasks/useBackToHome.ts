import { useCallback } from 'react';
import { BackHandler } from 'react-native';
import { useFocusEffect, useNavigation, type NavigationProp } from '@react-navigation/native';
import type { TaskStackParamList } from './navigation';

/**
 * Task Management has no bottom bar: Tasks and Calendar open full screen from Home's tiles. While
 * one of them is showing, the phone's Back button returns to Home (instead of leaving the app).
 */
export function useBackToHome(): () => void {
  const navigation = useNavigation<NavigationProp<TaskStackParamList>>();
  const goHome = useCallback(() => navigation.navigate('TaskTabs', { screen: 'Home' }), [navigation]);
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        goHome();
        return true;
      });
      return () => sub.remove();
    }, [goHome]),
  );
  return goHome;
}
