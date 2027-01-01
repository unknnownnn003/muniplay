export function createButton(props: {
  label?: string;
  variant?: 'ghost';
  iconSvg?: string;
  className?: string;
  onClick: () => void;
}): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = ['btn', props.variant && 'btn-ghost', props.className].filter(Boolean).join(' ');
  if (props.iconSvg) {
    const icon = document.createElement('span');
    icon.style.display = 'inline-flex';
    icon.style.alignItems = 'center';
    icon.innerHTML = props.iconSvg;
    button.append(icon);
  }
  if (props.label) {
    const label = document.createElement('span');
    label.className = 'btn-label';
    label.textContent = props.label;
    button.append(label);
  }
  button.addEventListener('click', props.onClick);
  return button;
}

export function setButtonLabel(button: HTMLButtonElement, label: string): void {
  const text = button.querySelector<HTMLSpanElement>('.btn-label');
  (text ?? button).textContent = label;
}

/** Safari before 15.4 has no modal dialogs. The panel's own layout still covers the page there. */
export function showModal(dialog: HTMLDialogElement): void {
  if (dialog.showModal) dialog.showModal();
  else dialog.setAttribute('open', '');
}

export function closeModal(dialog: HTMLDialogElement): void {
  if (dialog.close) dialog.close();
  else dialog.removeAttribute('open');
}

export function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.decoding = 'async';
    image.onload = () => resolve(image.naturalWidth > 0 && image.naturalHeight > 0 ? image : null);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/** Downloads a Blob safely on desktop and iOS Safari (keeping the Object URL alive across confirmation sheets). */
export function saveOverviewBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  link.style.display = 'none';
  const parent = typeof document !== 'undefined' ? document.body : null;
  parent?.append(link);
  try {
    link.click();
  } finally {
    link.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function sanitizeExportFilename(title: string, difficultyLabel?: string): string {
  const clean = (part: string) => part.replace(/[\\/:*?"<>|]/g, '_').trim();
  const base = clean(title) || 'chart';
  const diff = difficultyLabel ? clean(difficultyLabel) : '';
  return `${diff ? `${base} - ${diff}` : base}.png`;
}
