import { CoreError } from './values';

function imageType(
  bytes: Uint8Array,
): { type: string; extension: string } | null {
  const is = (prefix: number[]) =>
    prefix.every((value, i) => bytes[i] === value);
  const word = (offset: number, length: number) =>
    String.fromCharCode(...bytes.subarray(offset, offset + length));
  if (is([137, 80, 78, 71, 13, 10, 26, 10]))
    return { type: 'image/png', extension: 'png' };
  if (is([255, 216, 255])) return { type: 'image/jpeg', extension: 'jpg' };
  if (word(0, 6) === 'GIF87a' || word(0, 6) === 'GIF89a')
    return { type: 'image/gif', extension: 'gif' };
  if (word(0, 4) === 'RIFF' && word(8, 4) === 'WEBP')
    return { type: 'image/webp', extension: 'webp' };
  if (word(4, 4) === 'ftyp' && ['avif', 'avis'].includes(word(8, 4)))
    return { type: 'image/avif', extension: 'avif' };
  return null;
}
export async function formData(request: Request): Promise<FormData> {
  try {
    return await request.formData();
  } catch {
    throw new CoreError('Submit a valid form.');
  }
}

export async function uploadedImage(file: File | string | null) {
  if (!file || typeof file === 'string')
    throw new CoreError('Choose an image file.');
  if (!file.size || file.size > 5 * 1024 * 1024)
    throw new CoreError('Choose an image up to 5 MB.', 413);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const image = imageType(bytes);
  if (
    !image ||
    (file.type &&
      file.type !== 'application/octet-stream' &&
      file.type !== image.type)
  ) {
    throw new CoreError('Use a PNG, JPEG, GIF, WebP or AVIF image.', 415);
  }
  return { bytes, ...image };
}
