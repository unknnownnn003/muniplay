interface MuniPlayHost {
  saveFile(name: string, type: string, base64: string): void;
}

/** Downloads a file, or opens the system save dialog in the Android app, whose WebView cannot download. */
export async function saveFile(name: string, blob: Blob, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  const host = (window as { MuniPlayHost?: MuniPlayHost }).MuniPlayHost;
  if (host) {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    if (!signal?.aborted) host.saveFile(name, blob.type, dataUrl.slice(dataUrl.indexOf(',') + 1));
    return;
  }
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
