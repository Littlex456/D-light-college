export interface UploadedAttachmentPayload {
  name: string;
  mimeType: string;
  data: string;
}

export async function readFileAsAttachment(
  file: File,
  maxBytes = 3 * 1024 * 1024
): Promise<UploadedAttachmentPayload> {
  if (file.size > maxBytes) {
    throw new Error(`File "${file.name}" exceeds the ${(maxBytes / (1024 * 1024)).toFixed(1)} MB limit.`);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(';base64,') ? result.split(';base64,')[1] : result;
      if (!base64) {
        reject(new Error('Could not read file content.'));
        return;
      }
      resolve({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        data: base64,
      });
    };
    reader.onerror = () => reject(new Error('Unable to read the selected file.'));
    reader.readAsDataURL(file);
  });
}

export async function downloadAuthenticatedFile(
  url: string,
  token: string | null,
  fallbackFilename: string
): Promise<void> {
  const response = await fetch(url, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
  if (!response.ok) {
    const errPayload = await response.json().catch(() => ({}));
    throw new Error(errPayload?.error || 'Unable to download file.');
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = fallbackFilename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
