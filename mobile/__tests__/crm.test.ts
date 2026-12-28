import { formatINR, initialsOf } from '../src/crm/format';
import { computeCommercialAchievements, computeMonthlyAchievements } from '../src/crm/stats';
import { confirmationMessage, findLeadByPhone, leadMapUrl, newClientRef, suggestReferences, whatsappUrl } from '../src/crm/leadHelpers';
import { outboxToLead } from '../src/crm/outbox';
import { friendlyPaymentMessage } from '../src/crm/payment';
import { getGreeting } from '../src/utils/date';
import { getHouseTypes, getPlans, getPrice, getServices, type ServiceMasterRow } from '../src/crm/serviceMaster';
import { computeLeadStats } from '../src/crm/stats';
import { isCommercial, type Lead } from '../src/crm/types';
import { canSwitchToSales } from '../src/auth/role';
import { cleanGst, cleanPhoneInput, normalizePhone, parseAmount, phoneError, pincodeIn, validateCommercialLead, validateExtraContact, validateLead, type CommercialLeadFormValues, type LeadFormValues } from '../src/crm/validation';
import { composeRemarks, emptyContact, sourceChoice, sourceToSave, splitDesignation, splitRemarks } from '../src/crm/commercialLeadForm';

describe('formatINR', () => {
  it('uses Indian digit grouping', () => {
    expect(formatINR(0)).toBe('₹0');
    expect(formatINR(950)).toBe('₹950');
    expect(formatINR(4500)).toBe('₹4,500');
    expect(formatINR(24500)).toBe('₹24,500');
    expect(formatINR(123456)).toBe('₹1,23,456');
    expect(formatINR(1234567)).toBe('₹12,34,567');
  });
});

describe('getGreeting', () => {
  const at = (h: number, m = 0) => new Date(2026, 8, 19, h, m);
  it('follows the time of day, including night', () => {
    expect(getGreeting(at(5))).toBe('Good morning');
    expect(getGreeting(at(11, 59))).toBe('Good morning');
    expect(getGreeting(at(12))).toBe('Good afternoon');
    expect(getGreeting(at(16, 59))).toBe('Good afternoon');
    expect(getGreeting(at(17))).toBe('Good evening');
    expect(getGreeting(at(20, 59))).toBe('Good evening');
    expect(getGreeting(at(21))).toBe('Good night');
    expect(getGreeting(at(22))).toBe('Good night');
    expect(getGreeting(at(0))).toBe('Good night');
    expect(getGreeting(at(4, 59))).toBe('Good night');
  });
});

describe('friendlyPaymentMessage', () => {
  it('never shows raw JSON from Razorpay', () => {
    const raw =
      '{"error":{"code":"BAD_REQUEST_ERROR","description":"Payment Failed","source":"customer","step":"payment_authentication"}}';
    expect(friendlyPaymentMessage(raw)).toBe('The payment did not go through. Please try again.');
  });

  it('keeps a real human sentence, even one wrapped in JSON', () => {
    expect(friendlyPaymentMessage('Your card was declined by the bank')).toBe('Your card was declined by the bank');
    expect(friendlyPaymentMessage('{"error":{"description":"Insufficient funds in the account"}}')).toBe(
      'Insufficient funds in the account',
    );
  });

  it('falls back for empty or unreadable input', () => {
    expect(friendlyPaymentMessage(undefined)).toBe('The payment did not go through. Please try again.');
    expect(friendlyPaymentMessage('{not valid json')).toBe('The payment did not go through. Please try again.');
  });
});

describe('initialsOf', () => {
  it('takes first and last initial', () => {
    expect(initialsOf('Rajesh Kumar')).toBe('RK');
    expect(initialsOf('  suresh ')).toBe('S');
    expect(initialsOf('')).toBe('?');
  });
});

// The rows the backend serves from crm_services + crm_service_prices.
const MASTER: ServiceMasterRow[] = [
  { service: 'Cockroach Services', houseType: '1 BHK', plan: 'One Time', price: 2000 },
  { service: 'Cockroach Services', houseType: '2 BHK', plan: 'One Time', price: 2500 },
  { service: 'Cockroach Services', houseType: '1 BHK', plan: 'Annual AMC', price: 4000 },
  { service: 'Cockroach Services', houseType: '2 BHK', plan: 'Annual AMC', price: 5000 },
  { service: 'Bedbugs Services', houseType: '1 BHK', plan: '2 Service', price: 4000 },
  { service: 'Bedbugs Services', houseType: '2 BHK', plan: '2 Service with Steam', price: 7000 },
];

describe('service master helpers', () => {
  it('lists services and house types from the fetched rows', () => {
    expect(getServices(MASTER)).toEqual(['Cockroach Services', 'Bedbugs Services']);
    expect(getHouseTypes(MASTER)).toEqual(['1 BHK', '2 BHK']);
  });

  it('offers plans that depend on the selected service', () => {
    expect(getPlans(MASTER, 'Cockroach Services')).toEqual(['One Time', 'Annual AMC']);
    expect(getPlans(MASTER, 'Bedbugs Services')).toEqual(['2 Service', '2 Service with Steam']);
    expect(getPlans(MASTER, null)).toEqual([]);
  });

  it('prices a service + house type + plan combination', () => {
    expect(getPrice(MASTER, 'Cockroach Services', '2 BHK', 'Annual AMC')).toBe(5000);
    expect(getPrice(MASTER, 'Bedbugs Services', '2 BHK', '2 Service with Steam')).toBe(7000);
  });

  it('returns null for an incomplete, unpriced or mismatched selection', () => {
    expect(getPrice(MASTER, 'Cockroach Services', '1 BHK', null)).toBeNull();
    expect(getPrice(MASTER, 'Cockroach Services', '1 BHK', '2 Service')).toBeNull();
    expect(getPrice(MASTER, 'Bedbugs Services', '1 BHK', '2 Service with Steam')).toBeNull();
    expect(getPrice([], 'Cockroach Services', '1 BHK', 'One Time')).toBeNull();
  });
});

describe('computeLeadStats', () => {
  const now = new Date('2026-09-19T12:00:00');
  const lead = (over: Partial<Lead>): Lead => ({
    id: 'x',
    customerName: 'Test',
    phone: '9876543210',
    email: '',
    houseType: '2 BHK',
    service: 'Cockroach Services',
    plan: 'Annual AMC',
    amount: 5000,
    coupon: '',
    location: '',
    source: null,
    referenceBy: '',
    notes: '',
    paymentMethod: 'cash',
    paymentStatus: 'paid',
    leadStatus: 'new',
    createdAt: '2026-09-19T09:00:00',
    ...over,
  });

  it('counts todays leads and totals paid vs pending money', () => {
    const leads = [
      lead({ id: 'a', createdAt: '2026-09-19T09:00:00', paymentStatus: 'paid', amount: 5000 }),
      lead({ id: 'b', createdAt: '2026-09-19T10:00:00', paymentStatus: 'pending', amount: 8000 }),
      lead({ id: 'c', createdAt: '2026-09-18T10:00:00', paymentStatus: 'paid', amount: 2000 }),
    ];
    expect(computeLeadStats(leads, now)).toEqual({ todaysLeads: 2, paidTotal: 7000, pendingTotal: 8000 });
  });

  it('is all zeros with no leads', () => {
    expect(computeLeadStats([], now)).toEqual({ todaysLeads: 0, paidTotal: 0, pendingTotal: 0 });
  });
});

describe('validateLead', () => {
  const valid: LeadFormValues = {
    customerName: 'Rajesh Kumar',
    phone: '98765 43210',
    email: '',
    houseType: '2 BHK',
    service: 'Cockroach Services',
    plan: 'Annual AMC',
    amount: '5000',
    location: '',
    referenceBy: '',
    notes: '',
  };

  it('accepts a complete lead (optional fields may be empty)', () => {
    expect(validateLead(valid)).toEqual({});
  });

  it('requires name, phone, house type, service, plan and a positive amount', () => {
    const errors = validateLead({
      ...valid,
      customerName: ' ',
      phone: '',
      houseType: null,
      service: null,
      plan: null,
      amount: '0',
    });
    expect(Object.keys(errors).sort()).toEqual(['amount', 'customerName', 'houseType', 'phone', 'plan', 'service']);
  });

  it('email is optional but must look like an email when given', () => {
    expect(validateLead({ ...valid, email: 'a@b.com' })).toEqual({});
    expect(validateLead({ ...valid, email: 'not-an-email' }).email).toMatch(/email looks incomplete/);
  });

  it('rejects a phone that is not 10 digits', () => {
    expect(validateLead({ ...valid, phone: '12345' }).phone).toMatch(/10-digit/);
  });

  it('normalizes phone and amount text', () => {
    expect(normalizePhone('98765 43210')).toBe('9876543210');
    expect(parseAmount('4,500')).toBe(4500);
    expect(parseAmount('abc')).toBe(0);
  });
});

describe('cleanPhoneInput / phoneError', () => {
  it('keeps digits only and at most 10 of them', () => {
    expect(cleanPhoneInput('98765 43210')).toBe('9876543210');
    expect(cleanPhoneInput('98a76b54321099')).toBe('9876543210');
    expect(cleanPhoneInput('')).toBe('');
  });

  it('drops +91 and a leading 0 as they come from contacts or WhatsApp', () => {
    expect(cleanPhoneInput('+91 98765 43210')).toBe('9876543210');
    expect(cleanPhoneInput('919876543210')).toBe('9876543210');
    expect(cleanPhoneInput('098765 43210')).toBe('9876543210');
  });

  it('does not mistake a real number that starts with 91 for a country code', () => {
    expect(cleanPhoneInput('9123456789')).toBe('9123456789');
  });

  it('explains what is wrong in plain words', () => {
    expect(phoneError('')).toMatch(/Enter the customer/);
    expect(phoneError('12345')).toMatch(/10-digit/);
    expect(phoneError('1234567890')).toMatch(/start with 6, 7, 8 or 9/);
    expect(phoneError('9876543210')).toBeUndefined();
  });
});

describe('leadMapUrl', () => {
  const at = { latitude: 12.92, longitude: 77.58 };
  it('opens the saved position only when the lead is where the executive was', () => {
    expect(leadMapUrl({ ...at, location: 'Jayanagar 560070', execLocation: 'Jayanagar 560070' })).toContain('query=12.92,77.58');
    expect(leadMapUrl({ ...at, location: 'Whitefield 560066', execLocation: 'Jayanagar 560070' })).toContain('query=Whitefield%20560066');
  });
  it('keeps the position for an older lead, and uses the address when there is none', () => {
    expect(leadMapUrl({ ...at, location: 'Whitefield', execLocation: '' })).toContain('query=12.92,77.58');
    expect(leadMapUrl({ latitude: null, longitude: null, location: 'Whitefield', execLocation: '' })).toContain('query=Whitefield');
  });
});

describe('leadHelpers', () => {
  const mk = (over: Partial<Lead>): Lead => ({
    id: 'x', customerName: 'Meera Iyer', phone: '9811122233', email: '', houseType: '2 BHK', service: 'Cockroach Services',
    plan: 'Annual AMC', amount: 4000, coupon: '', location: '', source: null, referenceBy: '', notes: '',
    paymentMethod: 'cash', paymentStatus: 'paid', leadStatus: 'new', createdAt: '2026-09-20T10:00:00Z', ...over,
  });

  it('finds an existing lead by phone, in any format', () => {
    const leads = [mk({ id: 'a', phone: '9811122233' }), mk({ id: 'b', phone: '9000000000' })];
    expect(findLeadByPhone(leads, '98111 22233')?.id).toBe('a');
    expect(findLeadByPhone(leads, '9811122234')).toBeUndefined();
    expect(findLeadByPhone(leads, '98111')).toBeUndefined();
  });

  it('suggests earlier references, most used first, filtered by what is typed', () => {
    const leads = [
      mk({ referenceBy: 'Suresh' }), mk({ referenceBy: 'suresh' }), mk({ referenceBy: 'Anita' }),
      mk({ referenceBy: '' }), mk({ referenceBy: 'Sunita' }),
    ];
    expect(suggestReferences(leads, '')).toEqual(['Suresh', 'Anita', 'Sunita']);
    expect(suggestReferences(leads, 'su')).toEqual(['Suresh', 'Sunita']);
    expect(suggestReferences(leads, 'Suresh')).toEqual([]);
  });

  it('writes a friendly WhatsApp confirmation', () => {
    const text = confirmationMessage(mk({ paymentStatus: 'pending' }));
    expect(text).toContain('Hello Meera');
    expect(text).toContain('Cockroach Services (Annual AMC)');
    expect(text).toContain('Amount: ₹4,000');
    expect(confirmationMessage(mk({ paymentStatus: 'paid' }))).toContain('Payment received: ₹4,000');
    expect(whatsappUrl('98111 22233', 'Hi there')).toBe('https://wa.me/919811122233?text=Hi%20there');
  });

  it('makes client references that fit the server column and differ every time', () => {
    const a = newClientRef();
    const b = newClientRef();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^APP-[A-Za-z0-9-]{8,36}$/);
    expect(a.length).toBeLessThanOrEqual(40);
  });
});

describe('outbox', () => {
  it('shows a queued lead as pending and unsent, and never as paid online', () => {
    const lead = outboxToLead({
      clientRef: 'APP-1', createdAt: '2026-09-20T10:00:00Z',
      input: { customerName: 'A', phone: '9811122233', email: '', houseType: '2 BHK', service: 'S', plan: 'P', amount: 100, coupon: '', location: '', source: null, referenceBy: '', notes: '', paymentMethod: 'online', paymentStatus: 'paid', leadStatus: 'new' },
    });
    expect(lead.id).toBe('local-APP-1');
    expect(lead.pendingSync).toBe(true);
    expect(lead.paymentStatus).toBe('pending');
  });
});

describe('computeMonthlyAchievements', () => {
  const now = new Date('2026-09-21T12:00:00');
  const mk = (over: Partial<Lead>): Lead => ({
    id: 'x', customerName: 'A', phone: '9811122233', email: '', houseType: '2 BHK', service: 'S', plan: 'P', amount: 1000,
    coupon: '', location: '', source: null, referenceBy: '', notes: '', paymentMethod: 'cash', paymentStatus: 'pending',
    leadStatus: 'new', createdAt: '2026-09-10T10:00:00', ...over,
  });

  it('counts only this month, and works out money collected', () => {
    const leads = [
      mk({ amount: 4000, paymentStatus: 'paid', leadStatus: 'converted' }),
      mk({ amount: 6000 }),
      mk({ amount: 5000, paymentStatus: 'paid', createdAt: '2026-08-30T10:00:00' }),
    ];
    const a = computeMonthlyAchievements(leads, now);
    expect(a.monthLeads).toBe(2);
    expect(a.paidLeads).toBe(1);
    expect(a.convertedLeads).toBe(1);
    expect(a.collected).toBe(4000);
    expect(a.totalValue).toBe(10000);
    expect(a.collectedPercent).toBe(40);
    expect(a.paidPercent).toBe(50);
  });

  it('is all zeros (no divide-by-zero) when nothing was added this month', () => {
    expect(computeMonthlyAchievements([], now)).toEqual({
      monthLeads: 0, paidLeads: 0, convertedLeads: 0, collected: 0, totalValue: 0, collectedPercent: 0, paidPercent: 0,
    });
  });
});

describe('commercial leads', () => {
  const good: CommercialLeadFormValues = {
    industryType: 'builder',
    companyName: 'Skyline Builders',
    address: '',
    customerName: 'Ramesh Kumar',
    designation: '',
    designationOther: '',
    phone: '9876543210',
    alternatePhone: '',
    email: 'ramesh@skyline.com',
    gstNumber: '',
    source: 'google',
    sourceOther: '',
    referenceBy: '',
    temperature: null,
    services: ['gpc', 'rodent_control'],
    amount: '150000',
    pincode: '560068',
    notes: '',
  };

  it('accepts a complete form and needs no service, plan or payment', () => {
    expect(validateCommercialLead(good, true)).toEqual({});
    expect(validateCommercialLead({ ...good, alternatePhone: '9988776655', email: 'ramesh@skyline.com' }, true)).toEqual({});
  });

  it('requires industry, company, contact person, phone, pincode, source and a service - not a quote', () => {
    const errors = validateCommercialLead(
      { ...good, industryType: null, customerName: '', companyName: ' ', phone: '', pincode: '', source: null, services: [], amount: '0' },
      true,
    );
    expect(Object.keys(errors).sort()).toEqual([
      'companyName', 'customerName', 'industryType', 'phone', 'pincode', 'services', 'source',
    ]);
  });

  it('takes a 6-digit pincode not starting with 0, and finds one in an address', () => {
    expect(validateCommercialLead({ ...good, pincode: '56006' }, true).pincode).toBeDefined();
    expect(validateCommercialLead({ ...good, pincode: '060068' }, true).pincode).toBeDefined();
    expect(pincodeIn('Begur, Bengaluru, Karnataka 560068, India')).toBe('560068');
    expect(pincodeIn('Phone 9876543210, no pincode')).toBe('');
  });

  it('needs a typed address only when the location could not be read', () => {
    expect(validateCommercialLead(good, true).address).toBeUndefined();
    expect(validateCommercialLead(good, false).address).toBeDefined();
    expect(validateCommercialLead({ ...good, address: 'Whitefield, Bengaluru' }, false)).toEqual({});
  });

  it('lets only Managing Director and Personal Assistant switch to the Sales app', () => {
    expect(canSwitchToSales('Managing Director')).toBe(true);
    expect(canSwitchToSales(' personal assistant ')).toBe(true);
    expect(canSwitchToSales('Sales Head')).toBe(false);
    expect(canSwitchToSales('sales')).toBe(false);
    expect(canSwitchToSales(null)).toBe(false);
  });

  it('checks the optional alternate number and email only when filled in', () => {
    expect(validateCommercialLead({ ...good, alternatePhone: '12345' }, true).alternatePhone).toBeDefined();
    expect(validateCommercialLead({ ...good, alternatePhone: good.phone }, true).alternatePhone).toBeDefined();
    expect(validateCommercialLead({ ...good, email: 'ramesh@' }, true).email).toBeDefined();
  });

  it('keeps a queued commercial lead and its photos together until it is sent', () => {
    const photos = [{ ref: 'APP-photo-1', uri: 'file:///a.jpg', name: 'a.jpg', type: 'image/jpeg' }];
    const lead = outboxToLead({
      clientRef: 'APP-2', createdAt: '2026-10-05T10:00:00Z', photos,
      input: { leadType: 'commercial', companyName: 'Skyline Builders', alternatePhone: '', customerName: 'Ramesh', phone: '9876543210', email: '', houseType: '', service: '', plan: '', amount: 150000, coupon: '', location: 'Whitefield', source: 'google', referenceBy: '', notes: '', paymentMethod: 'other', paymentStatus: 'pending', leadStatus: 'new' },
    });
    expect(isCommercial(lead)).toBe(true);
    expect(lead.localPhotos).toEqual(photos);
    expect(lead.pendingSync).toBe(true);
  });

  it('treats a lead with no type (saved before commercial leads existed) as consumer', () => {
    expect(isCommercial({})).toBe(false);
    expect(isCommercial({ leadType: 'consumer' })).toBe(false);
  });

  it('writes a WhatsApp message about the enquiry, not a service or payment', () => {
    const message = confirmationMessage({ leadType: 'commercial', companyName: 'Skyline Builders', customerName: 'Ramesh Kumar' } as Lead);
    expect(message).toContain('Hello Ramesh');
    expect(message).toContain('Skyline Builders');
    expect(message).not.toMatch(/Payment|Amount/);
  });
});

describe('computeCommercialAchievements', () => {
  const now = new Date(2026, 9, 5, 12);
  const lead = (over: Partial<Lead>): Lead =>
    ({ leadType: 'commercial', amount: 1000, leadStatus: 'new', createdAt: new Date(2026, 9, 2).toISOString(), ...over } as Lead);

  it('counts this month only: leads, converted, still new and the value quoted', () => {
    const a = computeCommercialAchievements(
      [
        lead({ amount: 150000, leadStatus: 'converted' }),
        lead({ amount: 10000 }),
        lead({ amount: 5000, leadStatus: 'contacted' }),
        lead({ amount: 2000, leadStatus: 'lost' }),
        lead({ amount: 99999, createdAt: new Date(2026, 8, 20).toISOString() }),
      ],
      now,
    );
    expect(a).toEqual({ monthLeads: 4, convertedLeads: 1, newLeads: 1, quoted: 167000, convertedPercent: 25 });
  });

  it('is all zeros (no divide-by-zero) when nothing was added this month', () => {
    expect(computeCommercialAchievements([], now)).toEqual({
      monthLeads: 0, convertedLeads: 0, newLeads: 0, quoted: 0, convertedPercent: 0,
    });
  });
});

describe('commercial lead form: temperature, designation, sources, contacts', () => {
  const base: CommercialLeadFormValues = {
    industryType: 'builder', companyName: 'Skyline Builders', address: '', customerName: 'Ramesh Kumar',
    designation: '', designationOther: '', phone: '9876543210', alternatePhone: '', email: 'ramesh@skyline.com',
    source: 'cold_call', sourceOther: '', referenceBy: '', temperature: null, services: ['gpc'], amount: '',
    pincode: '560068', notes: '', gstNumber: '',
  };

  it('leaves the GST number optional, but checks one that is typed', () => {
    expect(cleanGst(' 29aafcb 0465j1zk ')).toBe('29AAFCB0465J1ZK');
    expect(validateCommercialLead({ ...base, gstNumber: '29AAFCB0465J1ZK' }, true)).toEqual({});
    expect(validateCommercialLead({ ...base, gstNumber: '29AAFCB0465J1Z' }, true).gstNumber).toBeDefined();
    expect(validateCommercialLead({ ...base, gstNumber: '29AAFCB0465J1ZM' }, true).gstNumber).toBeDefined();
  });

  it('leaves the email optional, but checks one that is typed', () => {
    expect(validateCommercialLead({ ...base, email: '' }, true).email).toBeUndefined();
    expect(validateCommercialLead({ ...base, email: 'name@' }, true).email).toBeDefined();
  });

  it('asks Hot / Warm / Cold only when told to', () => {
    expect(validateCommercialLead(base, true).temperature).toBeUndefined();
    expect(validateCommercialLead(base, true, { askTemperature: true }).temperature).toBeDefined();
    expect(validateCommercialLead({ ...base, temperature: 'WARM' }, true, { askTemperature: true })).toEqual({});
  });

  it('needs the typed text for an Other designation or source', () => {
    expect(validateCommercialLead({ ...base, designation: 'Other' }, true).designationOther).toBeDefined();
    expect(validateCommercialLead({ ...base, source: 'other' }, true).sourceOther).toBeDefined();
    expect(validateCommercialLead({ ...base, designation: 'Other', designationOther: 'Estate head', source: 'other', sourceOther: 'Expo' }, true)).toEqual({});
  });

  it('asks a Cold lead for the basics only - no source or services', () => {
    const cold = { ...base, temperature: 'COLD' as const, source: null, services: [] };
    expect(validateCommercialLead(cold, true, { askTemperature: true, basic: true })).toEqual({});
    expect(Object.keys(validateCommercialLead(cold, true, { askTemperature: true })).sort()).toEqual(['services', 'source']);
  });

  it('needs at least one photo on a new lead, a Cold one too - not checked on an edit', () => {
    const cold = { ...base, temperature: 'COLD' as const, source: null, services: [] };
    expect(validateCommercialLead(base, true, { photoCount: 0 }).photos).toBeDefined();
    expect(validateCommercialLead(cold, true, { askTemperature: true, basic: true, photoCount: 0 }).photos).toBeDefined();
    expect(validateCommercialLead(cold, true, { askTemperature: true, basic: true, photoCount: 1 })).toEqual({});
    expect(validateCommercialLead(base, true)).toEqual({});
  });

  it('needs the contract end date once a service provider is named', () => {
    expect(validateCommercialLead(base, true, { competitorName: 'ABC Pest', competitorEnd: null }).competitorEnd).toBeDefined();
    expect(validateCommercialLead(base, true, { competitorName: 'ABC Pest', competitorEnd: '2027-03-31' })).toEqual({});
    expect(validateCommercialLead(base, true, { competitorName: ' ', competitorEnd: null })).toEqual({});
  });

  it('checks an extra contact: name and phone needed, email optional', () => {
    const c = { ...emptyContact(), name: 'Suresh', phone: '9123456780' };
    expect(validateExtraContact(c)).toEqual({});
    expect(Object.keys(validateExtraContact(emptyContact())).sort()).toEqual(['name', 'phone']);
    expect(validateExtraContact({ ...c, email: 'bad' }).email).toBeDefined();
  });

  it('saves Cold call / Telecall in the master spelling, referral and other as codes', () => {
    expect(sourceToSave('cold_call', ['Cold Call', 'Website'])).toBe('Cold Call');
    expect(sourceToSave('telecall', ['Tele-calling'])).toBe('Tele-calling');
    expect(sourceToSave('telecall', null)).toBe('Telecall');
    expect(sourceToSave('referral', ['Referral'])).toBe('referral');
    expect(sourceChoice('Cold Call')).toBe('cold_call');
    expect(sourceChoice('referral')).toBe('referral');
    expect(sourceChoice('Google')).toBe('Google');
  });

  it('splits a stored designation into the dropdown and the typed text', () => {
    expect(splitDesignation('facility manager')).toEqual({ designation: 'Facility Manager', designationOther: '' });
    expect(splitDesignation('Estate head')).toEqual({ designation: 'Other', designationOther: 'Estate head' });
    expect(splitDesignation('')).toEqual({ designation: '', designationOther: '' });
  });

  it('keeps the typed source and extra contacts in the remarks, and reads them back', () => {
    const contacts = [
      { name: 'Suresh', designation: 'Purchase Manager', designationOther: '', phone: '9123456780', alternatePhone: '', email: 's@x.com' },
      { name: 'Anita', designation: 'Other', designationOther: 'Estate head', phone: '9000000001', alternatePhone: '9000000002', email: '' },
    ];
    const notes = composeRemarks('Wants a visit on Monday', 'Expo stall', contacts);
    expect(notes).toBe(
      'Source: Expo stall\nWants a visit on Monday\nOther contacts:\n- Suresh | Purchase Manager | 9123456780 |  | s@x.com\n- Anita | Estate head | 9000000001 | 9000000002 | ',
    );
    expect(splitRemarks(notes, true)).toEqual({ remarks: 'Wants a visit on Monday', sourceOther: 'Expo stall', contacts });
    expect(splitRemarks('Just a note', false)).toEqual({ remarks: 'Just a note', sourceOther: '', contacts: [] });
    expect(composeRemarks('', '', [])).toBe('');
  });
});
