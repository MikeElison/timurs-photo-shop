export const LICENCE_DRAFT_VERSION = '1';
export const licenceNames = { personal: 'Personal', commercial: 'Commercial' } as const;
export type LicenceKind = keyof typeof licenceNames;

export const licenceDraftNotice = 'Proposed terms for review. A test purchase grants no right to use the photograph.';

const permissions: Record<LicenceKind, string> = {
  personal: 'You may display the photograph at home or on your personal devices, make prints for your own use, and share a reduced-size image on your own non-commercial social accounts. A print shop may use the file solely to make your prints. Business, paid, promotional and fundraising uses require separate permission.',
  commercial: 'One purchasing business or sole trader may use the photograph on its own website and social accounts, in advertising, presentations, newsletters and printed promotional materials. Staff and contractors may use the file for that business’s permitted uses. Use for an agency’s client requires a licence in the client’s name. Products for resale and use in logos or trade marks require separate permission.',
};

const sharedTerms = [
  'The licence covers the photograph named in your receipt. It is non-exclusive and worldwide, with no fixed end date while you comply with its terms. Copyright remains with the copyright owner. You may crop, resize or adjust colour for the permitted uses.',
  'Keep the original file private, except when sharing it for a permitted use with a print provider, member of staff or contractor as applicable. Redistributing the original, offering the image as stock or sublicensing requires separate permission. Respect the photographer’s authorship. Avoid unlawful use and any suggestion of endorsement without permission. Credit Timurs Photography where practical.',
  'The licence covers copyright in the photograph. Check any permissions your use needs from people depicted or other rights holders. Ask the shop about available releases before using the image in advertising. Your statutory rights are unaffected.',
];

export function licenceDraftTitle(kind: LicenceKind) {
  return `${licenceNames[kind]} licence · Draft ${LICENCE_DRAFT_VERSION} (test only)`;
}

export function licenceDraftParagraphs(kind: LicenceKind) {
  return [permissions[kind], ...sharedTerms];
}

export function licenceSnapshot(kind: LicenceKind) {
  return [licenceDraftTitle(kind), licenceDraftNotice, ...licenceDraftParagraphs(kind)].join('\n\n');
}
