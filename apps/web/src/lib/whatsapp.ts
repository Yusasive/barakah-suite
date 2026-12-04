/**
 * Normalises a stored phone number to international digits (defaulting Nigerian local `0...`
 * numbers to `234...`) and builds a `wa.me` share URL with pre-filled text.
 */
export function normalizeWhatsAppPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const digits = phone.replace(/[^\d]/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length === 11) {
    return `234${digits.slice(1)}`;
  }
  return digits;
}

export function whatsappUrl(phone: string | null | undefined, message: string): string {
  const num = normalizeWhatsAppPhone(phone);
  const text = encodeURIComponent(message);
  return num ? `https://wa.me/${num}?text=${text}` : `https://wa.me/?text=${text}`;
}
