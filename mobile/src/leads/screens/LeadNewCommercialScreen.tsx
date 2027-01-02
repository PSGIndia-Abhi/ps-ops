import React from 'react';
import { CommonActions, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { CrmNewCommercialLeadScreen } from '../../crm/screens/CrmNewCommercialLeadScreen';
import * as api from '../api';
import type { LeadStackParamList } from '../navigation';
import { needsQuotation } from '../Temperature';
import { useMe } from '../ui';

/**
 * New Lead for the Lead Management roles: the production commercial form (industry, designation,
 * services, GPS location, photos). Segment "Residential" turns it into the residential form -
 * residential leads are added here too now. A saved lead opens on its details page; one kept on the phone for lack of a
 * connection has no server id yet, so the form just closes (the CRM outbox sends it later).
 *
 * A Hot / Warm lead of their own goes straight to its quotation, which cannot be left until it is
 * saved (closing the app is not stopped); then the lead's page shows.
 */
export function LeadNewCommercialScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<LeadStackParamList>>();
  const { persona, myId, myIdNum } = useMe();
  const openSaved = async (leadId: string) => {
    // The server says what the closing date made it, and who has it.
    const lead = persona === 'telecaller' ? null : await api.getLead(leadId).catch(() => null);
    const holder = lead?.salesEmployeeId || lead?.telecallerId;
    if (!lead || !needsQuotation(lead) || (holder && String(holder) !== myId)) return navigation.replace('LeadDetail', { leadId });
    // The lead's page with the quotation over it, in place of this form.
    navigation.dispatch((state) =>
      CommonActions.reset({
        ...state,
        routes: [
          ...state.routes.slice(0, -1),
          { name: 'LeadDetail', params: { leadId } },
          // Held until the quotation is saved (Hot / Warm must get one).
          { name: 'LeadQuoteBuild', params: { leadId, name: lead.companyName, mustQuote: lead.temperature === 'HOT' ? 'HOT' : 'WARM' } },
        ],
        index: state.routes.length,
      }),
    );
  };
  return (
    <CrmNewCommercialLeadScreen
      commercialOnly
      // The sales manager decides who the lead goes to: a sales executive, a telecaller, or themselves.
      assign={persona === 'sales_manager' ? { myId: myIdNum } : undefined}
      // Already a lead (or a customer): open it, and the follow-up is added there.
      onOpenExisting={(leadId) => navigation.replace('LeadDetail', { leadId })}
      onCreated={(lead) => (lead.pendingSync ? navigation.goBack() : openSaved(lead.id))}
    />
  );
}
