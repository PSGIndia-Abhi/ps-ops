import React, { useMemo } from 'react';
import { FlatList, RefreshControl, Text, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { HomeIcon } from '../../components/icons';
import { formatINR } from '../../crm/format';
import { useLeads } from '../../crm/LeadsContext';
import { useCrmStyles, type CrmTheme } from '../../crm/theme';
import { CrmEmptyState } from '../../crm/ui/CrmScreen';
import { spacing, typography } from '../../theme';
import type { LeadStackParamList } from '../navigation';
import { ResidentialLeadRow } from '../ResidentialLeadList';
import { residentialItems } from '../residentialStats';
import { LeadListSkeleton } from '../skeletons';
import { LeadScreen, LeadTopBar as TopBar } from '../ui';

const factory = (t: CrmTheme) => ({
  list: { padding: spacing.lg, paddingBottom: spacing.xxl, flexGrow: 1 },
  total: { ...typography.captionMedium, color: t.textSecondary, marginBottom: spacing.sm },
});

/** The residential leads behind a Performance tile (Leads added, Converted, Collected, To collect). */
export function ResidentialItemsScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<LeadStackParamList>>();
  const { metric, label, from, to, who, name, periodLabel } = useRoute<RouteProp<LeadStackParamList, 'LeadResidentialItems'>>().params;
  const { styles, theme } = useCrmStyles(factory);
  const { leads, loading, refreshing, refresh } = useLeads();
  const rows = useMemo(() => residentialItems(leads, metric, from, to, who), [leads, metric, from, to, who]);
  const money = metric === 'collected' || metric === 'pending';
  const sum = rows.reduce((n, l) => n + (l.amount || 0), 0);

  return (
    <LeadScreen edges={['top', 'bottom']}>
      <TopBar title={`Residential · ${label}`} subtitle={`${name} · ${periodLabel}`} onBack={() => navigation.goBack()} />
      <FlatList
        data={loading ? [] : rows}
        keyExtractor={(l) => l.id}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={theme.primary} colors={[theme.primary]} />}
        ListHeaderComponent={
          !loading && rows.length > 0 ? (
            <View>
              <Text style={styles.total}>
                {rows.length === 1 ? '1 lead' : `${rows.length} leads`}
                {money ? ` · ${formatINR(sum)}` : ''}
              </Text>
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          loading ? (
            <LeadListSkeleton count={4} />
          ) : (
            <CrmEmptyState title="Nothing here" subtitle="No residential leads for this number in the period." icon={<HomeIcon size={30} color={theme.textMuted} />} />
          )
        }
        renderItem={({ item }) => <ResidentialLeadRow lead={item} />}
      />
    </LeadScreen>
  );
}
