/**
 * Contact extraction shared by every discovery engine.
 *
 * The rules used to be copy-pasted into the Tavily and Exa clients, which meant
 * a fix to one silently left the other wrong. They live here now.
 */

export interface ExtractedContacts {
  emails: string[];
  phones: string[];
}

export function extractPhoneNumbers(text: string): string[] {
  const phones: Set<string> = new Set();
  if (!text) return [];

  const nigerianRegex = /(?:\+?234|0)[789][01]\d{8}\b/g;
  let match: RegExpExecArray | null;
  while ((match = nigerianRegex.exec(text)) !== null) {
    let clean = match[0].replace(/\D/g, '');
    if (clean.startsWith('0')) clean = '234' + clean.slice(1);
    phones.add(clean);
  }

  const spacedRegex = /(?:\+?234\s*|0)[789][01]\d(?:\s*|-)\d{3}(?:\s*|-)\d{4}/g;
  while ((match = spacedRegex.exec(text)) !== null) {
    let clean = match[0].replace(/\D/g, '');
    if (clean.startsWith('0')) clean = '234' + clean.slice(1);
    phones.add(clean);
  }

  return Array.from(phones);
}

export function extractEmails(text: string): string[] {
  const emails: Set<string> = new Set();
  if (!text) return [];

  const emailRegex = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}\b/g;
  let match: RegExpExecArray | null;
  while ((match = emailRegex.exec(text)) !== null) {
    const email = match[0].toLowerCase().replace(/[.,;:]+$/, '');
    if (email.endsWith('.png') || email.endsWith('.jpg') || email.endsWith('.webp')) continue;
    if (email.includes('sentry') || email.includes('example.com')) continue;
    emails.add(email);
  }

  return Array.from(emails);
}

export function extractContact(text: string): ExtractedContacts {
  return { emails: extractEmails(text), phones: extractPhoneNumbers(text) };
}

export function getDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
