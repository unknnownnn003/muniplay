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
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}
