import { describe, expect, it } from 'vitest';
import { normalizeWhatsAppPhone, whatsappUrl } from './whatsapp';

describe('WhatsApp URL helper', () => {
  it('normalizes local Nigerian and international phone numbers', () => {
    expect(normalizeWhatsAppPhone('0803 123 4567')).toBe('2348031234567');
    expect(normalizeWhatsAppPhone('+234 803 123 4567')).toBe('2348031234567');
    expect(normalizeWhatsAppPhone('2348099988877')).toBe('2348099988877');
    expect(normalizeWhatsAppPhone(null)).toBe('');
  });

  it('builds encoded wa.me URLs with or without recipient phone', () => {
    expect(whatsappUrl('08031234567', 'Hello Barakah!')).toBe(
      'https://wa.me/2348031234567?text=Hello%20Barakah!',
    );
    expect(whatsappUrl(null, 'Receipt RCP-0001')).toBe('https://wa.me/?text=Receipt%20RCP-0001');
  });
});
