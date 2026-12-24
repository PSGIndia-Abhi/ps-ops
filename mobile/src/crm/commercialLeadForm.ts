import { currentDesignations } from './contactDesignations';
import { leadSourceLabel } from './leadSources';
import type { Option } from './types';
import type { ExtraContact } from './validation';

/**
 * Fixed lists and remark helpers for the commercial lead form.
 *
 * The server keeps one contact per lead and has no field for a typed "Other" source, so those
 * are written into the remarks (notes) in a fixed shape, and read back from it when a lead is
 * edited:
 *
 *   Source: <typed source>          <- first line, only when the source is Other
 *   <the remarks>
 *   Other contacts:                 <- last block, only when there are extra contacts
 *   - Name | Designation | Phone | Alternate | Email
 */

/**
 * The Designation dropdown: the Contact Designations master's titles (see contactDesignations),
 * then "Other" - always last, with a box to type the title.
 */
export function designationOptions(): Option<string>[] {
  return [...currentDesignations(), 'Other'].map(d => ({ value: d, label: d }));
}

/** The dropdown value for a stored designation: a listed one, or 'Other' with the text typed. */
export function splitDesignation(stored: string | null | undefined): { designation: string; designationOther: string } {
  const raw = (stored ?? '').trim();
  if (!raw) return { designation: '', designationOther: '' };
  const listed = currentDesignations().find(d => d.toLowerCase() === raw.toLowerCase());
  return listed ? { designation: listed, designationOther: '' } : { designation: 'Other', designationOther: raw };
}

/** What is saved for a designation choice. */
export const designationText = (designation: string, other: string) =>
  (designation === 'Other' ? other : designation).trim();

/** Every source choice with its name. 'referral' / 'other' are codes the server always accepts. */
const ALL_SOURCE_OPTIONS: Option<string>[] = [
  { value: 'cold_call', label: 'Cold call' },
  { value: 'referral', label: 'Referral' },
  { value: 'telecall', label: 'Telecall' },
  { value: 'other', label: 'Other' },
];
/**
 * The sources offered on the form: Cold call, Referral, Telecall. "Other" is no longer offered (a
 * Cold lead still saves as 'other', and an older lead with it keeps it when edited).
 */
export const SOURCE_OPTIONS: Option<string>[] = ALL_SOURCE_OPTIONS.filter(o => o.value !== 'other');

const squash = (s: string) => s.toLowerCase().replace(/[^a-z]/g, '');
const IS_COLD_CALL = (s: string) => squash(s).startsWith('coldcall');
const IS_TELECALL = (s: string) => squash(s).startsWith('telecall');

/** A stored source as the form's choice: one of the four, or the lead's own older source as it is. */
export function sourceChoice(stored: string | null | undefined): string | null {
  const raw = (stored ?? '').trim();
  if (!raw) return null;
  if (IS_COLD_CALL(raw)) return 'cold_call';
  if (IS_TELECALL(raw)) return 'telecall';
  if (squash(raw) === 'referral') return 'referral';
  if (squash(raw) === 'other') return 'other';
  return raw;
}

/**
 * What is sent for a choice. Cold call / Telecall must be names in the lead source master: the
 * master's own spelling is used when it has one ("Cold Call", "Tele-calling").
 */
export function sourceToSave(choice: string, masterNames: string[] | null): string {
  const names = masterNames ?? [];
  if (choice === 'cold_call') return names.find(IS_COLD_CALL) ?? 'Cold call';
  if (choice === 'telecall') return names.find(IS_TELECALL) ?? 'Telecall';
  return choice;
}

/** How a choice reads on screen. */
export const sourceChoiceLabel = (choice: string | null) =>
  ALL_SOURCE_OPTIONS.find(o => o.value === choice)?.label ?? leadSourceLabel(choice);

const SOURCE_PREFIX = 'Source: ';
const CONTACTS_HEAD = 'Other contacts:';

export const emptyContact = (): ExtraContact => ({
  name: '',
  designation: '',
  designationOther: '',
  phone: '',
  alternatePhone: '',
  email: '',
});

/** The notes as saved: the typed source, the remarks, then the extra contacts. */
export function composeRemarks(remarks: string, sourceOther: string, contacts: ExtraContact[]): string {
  const parts: string[] = [];
  if (sourceOther.trim()) parts.push(`${SOURCE_PREFIX}${sourceOther.trim()}`);
  if (remarks.trim()) parts.push(remarks.trim());
  if (contacts.length) {
    const clean = (s: string) => s.replace(/[|\n]/g, ' ').trim();
    parts.push(
      [
        CONTACTS_HEAD,
        ...contacts.map(c =>
          `- ${[c.name, designationText(c.designation, c.designationOther), c.phone, c.alternatePhone, c.email].map(clean).join(' | ')}`,
        ),
      ].join('\n'),
    );
  }
  return parts.join('\n');
}

/** The other way round, for editing a saved lead. */
export function splitRemarks(notes: string | null | undefined, sourceIsOther: boolean) {
  let text = (notes ?? '').replace(/\r/g, '');
  let sourceOther = '';
  const contacts: ExtraContact[] = [];

  if (sourceIsOther && text.startsWith(SOURCE_PREFIX)) {
    const end = text.indexOf('\n');
    sourceOther = (end < 0 ? text : text.slice(0, end)).slice(SOURCE_PREFIX.length).trim();
    text = end < 0 ? '' : text.slice(end + 1);
  }

  const at = text.startsWith(CONTACTS_HEAD) ? 0 : text.lastIndexOf(`\n${CONTACTS_HEAD}`);
  if (at >= 0) {
    const block = text.slice(at).replace(/^\n/, '').split('\n').slice(1);
    const rows = block.filter(l => l.startsWith('- '));
    // Only taken apart when every line has the saved shape; otherwise the text stays in the remarks.
    if (rows.length && rows.length === block.filter(l => l.trim()).length) {
      for (const row of rows) {
        const [name = '', designation = '', phone = '', alternatePhone = '', email = ''] = row.slice(2).split(' | ');
        contacts.push({ name, ...splitDesignation(designation), phone, alternatePhone, email });
      }
      text = text.slice(0, at);
    }
  }
  return { remarks: text.trim(), sourceOther, contacts };
}
