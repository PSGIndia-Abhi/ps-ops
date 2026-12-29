import React from 'react';
import { TextInput } from 'react-native';
import renderer, { act, type ReactTestRenderer } from 'react-test-renderer';

// The quotation page with a pretend server: priced by the Pricing Master; it can be closed at any time.
const mockGoBack = jest.fn();
let mockParams: Record<string, unknown> = {};
const mockCalculate = jest.fn();
const mockGenerate = jest.fn();
let mockLead: Record<string, unknown> = {};

jest.mock('react-native-blob-util', () => ({ __esModule: true, default: { fs: { dirs: {} } } }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({ goBack: mockGoBack, navigate: jest.fn() }),
  useRoute: () => ({ params: mockParams }),
  useFocusEffect: (cb: () => void) => require('react').useEffect(cb, [cb]),
}));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));
jest.mock('../src/auth/AuthContext', () => ({ useAuth: () => ({ session: { userId: '7' }, user: { id: 7, role: 'Sales Executive' } }) }));
jest.mock('../src/leads/quoteDraft', () => ({ quoteDraftKey: () => 'k', loadQuoteDraft: async () => null, saveQuoteDraft: jest.fn(), clearQuoteDraft: jest.fn() }));
jest.mock('../src/leads/api', () => ({ getLead: async () => mockLead }));
jest.mock('../src/crm/pricing', () => ({
  ...jest.requireActual('../src/crm/pricing'),
  loadPricingMaster: async () => ({
    rates: { s1: { isTermite: false, planId: 'weekly' } },
    segmentServices: {},
    siteTypes: [],
    infestationLevels: [{ code: 'LOW', name: 'Low', extraPct: 0 }],
    manpowerMonth: 20000,
  }),
  calculatePrice: (input: unknown) => mockCalculate(input),
}));
jest.mock('../src/leads/quotation', () => ({
  ...jest.requireActual('../src/leads/quotation'),
  generateQuotation: (...args: unknown[]) => mockGenerate(...args),
  getQuoteMaster: async () => ({
    services: [{ id: 's1', name: 'Cockroach', servicePrice: 999, prices: [], treatments: [{ defense_area: 'Kitchen', material_used: 'Gel', treatment_area: 'All', frequency: 'Monthly Once' }] }],
    plans: [
      { id: 'monthly', name: 'Monthly Once', billing: 'MONTHLY', visits_per_month: 1, sort_order: 1 },
      { id: 'weekly', name: 'Weekly Once', billing: 'MONTHLY', visits_per_month: 4, sort_order: 2 },
    ],
    clauses: [],
    maxDiscount: null,
  }),
}));

import { LeadQuoteBuilderScreen } from '../src/leads/screens/LeadQuoteBuilderScreen';
import { SendQuotationDialog } from '../src/leads/QuotationDialogs';
import { LeadButton } from '../src/leads/ui';

const answer = (input: { technicians: number; lines: { service_id: string; area: number; visits: number }[] }) => {
  const lines = input.lines.map((l) => ({ service_id: l.service_id, is_termite: false, price_per_visit: input.technicians ? 0 : l.area / 10, price: input.technicians ? 0 : (l.area / 10) * l.visits }));
  const services = lines.reduce((a, l) => a + l.price, 0);
  return { lines, technicians: input.technicians, monthly: { services_total: services, billing: input.technicians ? input.technicians * 20000 : services }, approval: 'SALES', reasons: [] };
};
const settle = () => act(async () => { await jest.advanceTimersByTimeAsync(1500); });
const open = async () => {
  let page!: ReactTestRenderer;
  await act(async () => { page = renderer.create(<LeadQuoteBuilderScreen />); });
  await settle();
  return page;
};
const field = (page: ReactTestRenderer, label: string) =>
  page.root.findAll((n) => n.props.label === label && 'onChangeText' in n.props && n.type !== TextInput)[0];
const press = (page: ReactTestRenderer, label: string) => act(async () => { page.root.findAllByType(LeadButton).find((b) => b.props.label === label)!.props.onPress(); });

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockParams = { leadId: 'L1', name: 'Acme' };
  mockLead = { id: 'L1', companyName: 'Acme', address: 'MG Road', phone: '9', stage: 'QUALIFIED', services: ['s1'], serviceAreas: { s1: 5000 }, manpower: null };
  mockCalculate.mockImplementation(async (i) => answer(i));
  mockGenerate.mockResolvedValue({ id: 'q1', number: 'Q-1', fileName: 'q.pdf' });
});
afterEach(() => jest.useRealTimers());

test('the sq ft from the lead fills in the price and is saved with the quotation', async () => {
  const page = await open();
  expect(mockCalculate.mock.calls[0][0].lines).toEqual([{ service_id: 's1', area: 5000, visits: 4, billing: 'MONTHLY' }]);
  expect(field(page, 'Rate / service *').props).toMatchObject({ value: '500', editable: false });
  expect(field(page, 'Price / month *').props).toMatchObject({ value: '2000', editable: false });
  expect(field(page, 'Package amount').props).toMatchObject({ value: '2000', editable: false });

  await press(page, 'Save');
  await act(async () => { page.root.findByType(SendQuotationDialog).props.onSend('AMC'); });
  const content = mockGenerate.mock.calls[0][1];
  expect(content.pricing).toMatchObject({ mode: 'PACKAGE', amount: 2000, billing: 'MONTHLY' });
  expect(content.calculator).toEqual({ technicians: 0, infestation: 'LOW', lines: [{ service_id: 's1', area: 5000, visits: 4, billing: 'MONTHLY' }] });
  await act(async () => page.unmount());
});

test('no sq ft: no price and no saving until it is typed; a new area changes the price', async () => {
  mockLead = { ...mockLead, serviceAreas: {} };
  const page = await open();
  expect(mockCalculate).not.toHaveBeenCalled();
  expect(field(page, 'Rate / service *').props.value).toBe('');
  await press(page, 'Save');
  expect(page.root.findAllByType(SendQuotationDialog)).toHaveLength(0);
  await act(async () => { field(page, 'Area (sq ft) *').props.onChangeText('1000'); });
  await settle();
  expect(field(page, 'Price / month *').props.value).toBe('400');
  await act(async () => page.unmount());
});

test('manpower: one monthly price for everything, no sq ft asked', async () => {
  mockLead = { ...mockLead, serviceAreas: {}, manpower: 2 };
  const page = await open();
  expect(field(page, 'Area (sq ft) *')).toBeUndefined();
  expect(field(page, 'Package amount').props.value).toBe('40000');
  await press(page, 'Save');
  expect(page.root.findAllByType(SendQuotationDialog)).toHaveLength(1);
  await act(async () => page.unmount());
});

test('it can be closed without saving', async () => {
  const page = await open();
  await act(async () => { page.root.findAll((n) => n.props.accessibilityLabel === 'Close' && n.props.onPress)[0].props.onPress(); });
  expect(mockGoBack).toHaveBeenCalledTimes(1);
  expect(mockGenerate).not.toHaveBeenCalled();
  await act(async () => page.unmount());
});
