/** The picture is cropped to a square and shrunk to this many pixels before it is sent: small to store, sharp at every size we show. */
export const AVATAR_PIXELS = 256;
/** Largest file a person may choose. It is only decoded in their own browser, then replaced by the small version. */
export const MAX_CHOSEN_BYTES = 15 * 1024 * 1024;
const QUALITY = 0.86;

/** The biggest square that fits in a picture, centred. Pure, so it can be tested without a browser. */
export function centerSquare(
  width: number,
  height: number,
): { x: number; y: number; size: number } {
  const size = Math.min(width, height);
  return { x: Math.floor((width - size) / 2), y: Math.floor((height - size) / 2), size };
}

/** What to tell a person about a file we cannot use. Null when it is fine to try. */
export function problemWith(file: { type: string; size: number }): string | null {
  if (!file.type.startsWith('image/')) return 'Choose a picture (a JPEG or PNG photo works best).';
  if (file.size > MAX_CHOSEN_BYTES) return 'That picture is too large. Choose one under 15 MB.';
  return null;
}

/**
 * Turns whatever picture a person chose into what the server wants: a square JPEG, 256 pixels wide, as base64. It is cropped from
 * the centre, turned the right way up (phone photos carry a rotation note), and a transparent background becomes white.
 * Everything happens in the browser; nothing is sent until this has succeeded.
 */
export async function prepareAvatar(file: File): Promise<{ dataBase64: string; preview: Blob }> {
  const problem = problemWith(file);
  if (problem) throw new Error(problem);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('That picture could not be read. Try a JPEG or PNG.');
  }
  try {
    const { x, y, size } = centerSquare(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = AVATAR_PIXELS;
    canvas.height = AVATAR_PIXELS;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot prepare the picture.');
    ctx.fillStyle = '#ffffff'; // a JPEG has no transparency
    ctx.fillRect(0, 0, AVATAR_PIXELS, AVATAR_PIXELS);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, x, y, size, size, 0, 0, AVATAR_PIXELS, AVATAR_PIXELS);
    const preview = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('The picture could not be prepared.'))),
        'image/jpeg',
        QUALITY,
      ),
    );
    return { dataBase64: await blobToBase64(preview), preview };
  } finally {
    bitmap.close();
  }
}

function blobToBase64(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(new Error('The picture could not be read.'));
    r.readAsDataURL(b);
  });
}
