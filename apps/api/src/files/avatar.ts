import { DomainError } from '../common/domain-error.js';
import { checkUpload } from './upload-policy.js';

/** What the app sends is a 256 pixel square JPEG of well under 100 KB; this is the most the server will keep. */
export const AVATAR_MAX_BYTES = 256 * 1024;
/** A small file can still decode into an enormous image and freeze the browser of everyone who sees it, so the size in pixels is capped too. */
export const AVATAR_MIN_PIXELS = 32;
export const AVATAR_MAX_PIXELS = 1024;

const refuse = (code: string, message: string) => new DomainError(code, 422, message);

/** Width and height, read from the file's own header (no decoding). Null if it is not a PNG or JPEG laid out as expected. */
export function imageSize(b: Buffer): { width: number; height: number } | null {
  // PNG: 8-byte signature, then the IHDR chunk holds width and height as 32-bit numbers
  if (b.length >= 24 && b.readUInt32BE(0) === 0x89504e47 && b.toString('latin1', 12, 16) === 'IHDR')
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  // JPEG: walk the segments until a "start of frame" marker, which holds height then width as 16-bit numbers
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const m = b[i + 1]!;
      if (m === 0xff) {
        i++;
        continue;
      }
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd9)) {
        i += 2; // markers with no length
        continue;
      }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
        return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}

/**
 * Checks a profile picture sent as base64 and returns what to store. The CONTENT decides what it is (PNG or JPEG), never the name
 * or the type the browser claims, and its size in pixels is read from its own header.
 */
export function checkAvatar(dataBase64: string): {
  mime: 'image/png' | 'image/jpeg';
  content: Buffer;
} {
  const content = Buffer.from(dataBase64, 'base64');
  if (content.length === 0) throw refuse('EMPTY_FILE', 'The picture is empty');
  if (content.length > AVATAR_MAX_BYTES)
    throw refuse('FILE_TOO_LARGE', 'The picture is too large. Keep it under 256 KB');
  // the shared upload check wants a name whose extension agrees with the content, so give it the right one
  const looksPng = content.length > 4 && content.readUInt32BE(0) === 0x89504e47;
  const ok = checkUpload('image', {
    name: looksPng ? 'avatar.png' : 'avatar.jpg',
    size: content.length,
    content,
  });
  if (ok.mime !== 'image/png' && ok.mime !== 'image/jpeg')
    throw refuse('TYPE_NOT_ALLOWED', 'Use a PNG or JPEG picture');
  const size = imageSize(content);
  if (!size) throw refuse('BAD_IMAGE', 'That picture could not be read. Try another one');
  if (
    size.width < AVATAR_MIN_PIXELS ||
    size.height < AVATAR_MIN_PIXELS ||
    size.width > AVATAR_MAX_PIXELS ||
    size.height > AVATAR_MAX_PIXELS
  )
    throw refuse(
      'IMAGE_DIMENSIONS',
      `The picture must be between ${AVATAR_MIN_PIXELS} and ${AVATAR_MAX_PIXELS} pixels on each side`,
    );
  return { mime: ok.mime, content };
}
