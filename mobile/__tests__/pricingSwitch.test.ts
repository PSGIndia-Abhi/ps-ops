const mockGet = jest.fn();
jest.mock('../src/api/httpClient', () => ({ httpClient: { get: (...a: unknown[]) => mockGet(...a) } }));

import { loadPricingMaster } from '../src/crm/pricing';

const master = (quotation_pricing?: string) => ({
  data: {
    settings: { quotation_pricing, site_types: [{ code: 'floor', name: 'Floor' }], manpower_month: 80000 },
    services: [{ id: 's1', is_active: true, rate: { is_termite: false, plan_id: 'p1' } }],
    segments: [{ code: 'office', services: [{ service_id: 's1' }] }],
  },
});

test("the Pricing Master prices quotations only while its switch is on; a segment's services are always known", async () => {
  mockGet.mockResolvedValueOnce(master('MASTER'));
  const on = await loadPricingMaster();
  expect(on.on).toBe(true);
  expect(on.rates.s1).toEqual({ isTermite: false, planId: 'p1' });
  for (const value of ['MANUAL', undefined]) {
    mockGet.mockResolvedValueOnce(master(value));
    const off = await loadPricingMaster();
    expect(off.on).toBe(false);
    expect(off.rates).toEqual({});
    expect(off.segmentServices).toEqual({ office: ['s1'] });
  }
});
