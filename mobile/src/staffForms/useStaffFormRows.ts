import type React from 'react';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import { useRawRole } from '../auth/role';
import { BriefcaseIcon, UsersIcon } from '../components/icons';
import type { AuthenticatedStackParamList } from '../navigation/types';

export interface StaffFormRow {
  key: 'reference' | 'lead';
  label: string;
  hint: string;
  Icon: React.ComponentType<{ size?: number; color?: string }>;
  open: () => void;
}

/**
 * The two rows every staff login's More / Profile screen shows: "Employee reference" (refer
 * someone for a job) and "New lead" (bring a new customer). Empty for a client login.
 * The forms are app-only for now - nothing is sent anywhere yet (see StaffFormScreens).
 */
/** Hidden for now in every login (REFER section disappears when this returns no rows). Set to true to show it again. */
const SHOW_STAFF_FORMS = false;

export function useStaffFormRows(): StaffFormRow[] {
  const navigation = useNavigation<NavigationProp<AuthenticatedStackParamList>>();
  const rawRole = useRawRole();
  if (!SHOW_STAFF_FORMS) return [];
  if (rawRole && rawRole.toLowerCase().trim() === 'client') return [];
  return [
    {
      key: 'reference',
      label: 'Employee reference',
      hint: 'Refer someone for work',
      Icon: UsersIcon,
      open: () => navigation.navigate('StaffEmployeeReference'),
    },
    {
      key: 'lead',
      label: 'New lead',
      hint: 'Bring a new customer to the company',
      Icon: BriefcaseIcon,
      open: () => navigation.navigate('StaffNewLead'),
    },
  ];
}
