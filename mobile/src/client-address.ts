export type AddressParts = { street: string; city: string; state: string; zip: string };
export const stateCodes = [
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA',
  'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA',
  'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY',
  'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX',
  'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY',
];

export function parseClientAddress(address: string): AddressParts {
  const [street = '', ...remainder] = address.split(',');
  const location = remainder.join(',').trim();
  const locationParts = location.split(',').map(part => part.trim()).filter(Boolean);
  let city = '';
  let region = '';
  if (locationParts.length >= 2) {
    city = locationParts[0];
    region = locationParts.slice(1).join(' ');
  } else {
    const match = location.match(/^(.*?)\s+([A-Za-z]{2})\s+([0-9-]{5,10})$/);
    if (match) { city = match[1]; region = `${match[2]} ${match[3]}`; }
    else city = location;
  }
  const match = region.match(/^([A-Za-z]{2})\s*(.*)$/);
  return { street: street.trim(), city, state: match ? match[1].toUpperCase() : '', zip: match ? match[2].trim() : '' };
}

export function formatClientAddress(parts: AddressParts) {
  const locality = [parts.city.trim(), [parts.state.trim().toUpperCase(), parts.zip.trim()].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return [parts.street.trim(), locality].filter(Boolean).join(', ');
}

export function saveClientAddress(parts: AddressParts, original = '', label = 'Address') {
  const previous = parseClientAddress(original);
  if (original.trim() && (Object.keys(previous) as (keyof AddressParts)[]).every(key => parts[key] === previous[key])) return original.trim();
  if (!parts.street.trim() || !parts.city.trim() || !stateCodes.includes(parts.state)) {
    throw new Error(`${label}: enter a street address, city, and state.`);
  }
  if (parts.zip.trim() && !/^[0-9]{5}(-[0-9]{4})?$/.test(parts.zip.trim())) {
    throw new Error(`${label}: enter a 5-digit ZIP Code or ZIP+4, or leave ZIP Code blank.`);
  }
  return formatClientAddress(parts);
}
