import { areaOf, areasFor, MANPOWER_SITE, siteArea, validateCommercialLead, type CommercialLeadFormValues } from '../src/crm/validation';
import { needsQuotation } from '../src/leads/Temperature';
import { isCold, leadActions } from '../src/leads/stage';
import type { PipelineLead } from '../src/leads/types';

const lead = (over: Partial<PipelineLead>) =>
  ({ id: '1', stage: 'QUALIFIED', createdById: '7', salesEmployeeId: '7', telecallerId: null, providerId: null, ...over }) as unknown as PipelineLead;

describe('expected closing date', () => {
  test('is needed on a new lead, today or later, and not checked otherwise', () => {
    const v = {
      industryType: 'it', services: ['1'], phone: '', email: '', gstNumber: '', pincode: '', companyName: '', customerName: '',
      address: '', alternatePhone: '', designation: '', sourceOther: '',
    } as unknown as CommercialLeadFormValues;
    const problem = (date: string, closingFrom?: string) =>
      validateCommercialLead({ ...v, expectedClosingDate: date }, true, { closingFrom }).expectedClosingDate;
    expect(problem('', '2026-12-29')).toBeDefined();
    expect(problem('2026-12-28', '2026-12-29')).toBeDefined();
    expect(problem('2026-12-29', '2026-12-29')).toBeUndefined();
    expect(problem('')).toBeUndefined();
  });

  test('Hot and Warm leads need a quotation; a Cold one gets none until it is opened again', () => {
    expect(needsQuotation(lead({ temperature: 'HOT' }))).toBe(true);
    expect(needsQuotation(lead({ temperature: 'WARM' }))).toBe(true);
    expect(needsQuotation(lead({ temperature: 'COLD' }))).toBe(false);
    expect(needsQuotation(lead({ temperature: 'HOT', stage: 'QUOTATION_SENT' }))).toBe(false);
    expect(isCold(lead({ temperature: 'COLD', temperaturePicked: 'HOT' }))).toBe(true); // cooled by itself
    expect(leadActions(lead({ temperature: 'WARM' }), 'sales', '7')).toContain('quote');
    expect(leadActions(lead({ temperature: 'COLD' }), 'sales', '7')).not.toContain('quote');
  });
});

test('a new lead needs its site type and the sq ft of the site, or the manpower instead', () => {
  const base = {
    industryType: 'it', services: ['1', '2'], phone: '', email: '', gstNumber: '', pincode: '', companyName: '', customerName: '',
    address: '', alternatePhone: '', designation: '', sourceOther: '', siteType: '', manpower: '', serviceAreas: {},
  } as unknown as CommercialLeadFormValues;
  const check = (over: Partial<CommercialLeadFormValues>, site?: { hasTypes: boolean; areaFor: string[] }) => {
    const e = validateCommercialLead({ ...base, ...over }, true, { site });
    return [!!e.siteType, !!e.serviceAreas];
  };
  const site = { hasTypes: true, areaFor: ['1', '2'] };
  expect(check({}, site)).toEqual([true, true]);
  expect(check({ siteType: 'FLOOR', serviceAreas: areasFor('0', ['1', '2']) }, site)).toEqual([false, true]);
  expect(check({ siteType: 'FLOOR', serviceAreas: areasFor('500', ['1', '2']) }, site)).toEqual([false, false]);
  // Typed before the second service was ticked: that one gets the site's sq ft too.
  expect(check({ siteType: 'FLOOR', serviceAreas: { 1: '500' } }, site)).toEqual([false, false]);
  expect([areaOf({ 1: '500' }, '2'), areaOf({ 1: 500, 2: 900 }, '1'), siteArea({ 1: 500, 2: 900 }), siteArea({})]).toEqual(['500', '500', '900', '']);
  expect(check({ manpower: '2' }, site)).toEqual([false, false]);
  expect(check({ siteType: MANPOWER_SITE }, site)).toEqual([false, false]); // its number is asked instead
  const number = (over: Partial<CommercialLeadFormValues>, manpowerAsked = true) =>
    validateCommercialLead({ ...base, ...over }, true, { manpowerAsked }).manpower;
  expect(number({ siteType: MANPOWER_SITE })).toBe('Enter the number of manpower.');
  expect(number({ siteType: MANPOWER_SITE, manpower: '0' })).toBeTruthy();
  expect(number({ siteType: MANPOWER_SITE, manpower: '2' })).toBeUndefined();
  expect(number({ siteType: 'FLOOR' })).toBeUndefined();
  expect(number({ siteType: MANPOWER_SITE }, false)).toBeUndefined(); // the choices are not on the form
  expect(check({}, { hasTypes: false, areaFor: [] })).toEqual([false, false]);
  expect(check({})).toEqual([false, false]); // an edit
});
