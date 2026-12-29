import React from 'react';
import renderer, { act } from 'react-test-renderer';

// After a new lead is saved: one closing soon goes to its quotation, any other to its page.
const mockNav = { goBack: jest.fn(), replace: jest.fn(), dispatch: jest.fn() };
let mockPersona = 'sales';
let mockLead: Record<string, unknown> | null = null;
let mockSaved: (lead: { id: string; pendingSync?: boolean }) => void | Promise<void>;

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNav,
  CommonActions: { reset: (state: unknown) => ({ type: 'RESET', payload: state }) },
}));
jest.mock('../src/crm/screens/CrmNewCommercialLeadScreen', () => ({
  CrmNewCommercialLeadScreen: (p: { onCreated: typeof mockSaved }) => {
    mockSaved = p.onCreated;
    return null;
  },
}));
jest.mock('../src/leads/ui', () => ({ useMe: () => ({ persona: mockPersona, myId: '7', myIdNum: 7 }) }));
jest.mock('../src/leads/api', () => ({ getLead: async () => { if (!mockLead) throw new Error('offline'); return mockLead; } }));

import { LeadNewCommercialScreen } from '../src/leads/screens/LeadNewCommercialScreen';

const save = async (lead: Record<string, unknown> | null, extra: { persona?: string; pendingSync?: boolean } = {}) => {
  jest.clearAllMocks();
  mockPersona = extra.persona ?? 'sales';
  mockLead = lead && { id: 'L1', companyName: 'Acme', stage: 'QUALIFIED', salesEmployeeId: '7', ...lead };
  await act(async () => { renderer.create(<LeadNewCommercialScreen />); });
  await act(async () => { await mockSaved({ id: 'L1', pendingSync: extra.pendingSync }); });
};

test('Hot and Warm leads of their own open the quotation over the lead page', async () => {
  for (const temperature of ['HOT', 'WARM']) {
    await save({ temperature });
    expect(mockNav.replace).not.toHaveBeenCalled();
    const { payload } = mockNav.dispatch.mock.calls[0][0]({ index: 1, routes: [{ name: 'LeadTabs' }, { name: 'LeadNew' }] });
    expect(payload.routes.map((r: { name: string }) => r.name)).toEqual(['LeadTabs', 'LeadDetail', 'LeadQuoteBuild']);
    expect(payload.index).toBe(2);
    expect(payload.routes[2].params).toEqual({ leadId: 'L1', name: 'Acme' });
  }
});

test('Cold, given to someone else, a telecaller, or not readable: the lead page', async () => {
  await save({ temperature: 'COLD' });
  expect(mockNav.replace).toHaveBeenCalledWith('LeadDetail', { leadId: 'L1' });
  await save({ temperature: 'HOT', salesEmployeeId: '9' }, { persona: 'sales_manager' });
  expect(mockNav.replace).toHaveBeenCalled();
  await save({ temperature: 'HOT' }, { persona: 'telecaller' });
  expect(mockNav.replace).toHaveBeenCalled();
  await save(null);
  expect(mockNav.replace).toHaveBeenCalled();
  expect(mockNav.dispatch).not.toHaveBeenCalled();
});

test('saved on the phone only (no connection): the form just closes', async () => {
  await save({ temperature: 'HOT' }, { pendingSync: true });
  expect(mockNav.goBack).toHaveBeenCalled();
});
