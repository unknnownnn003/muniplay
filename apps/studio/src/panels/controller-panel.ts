import {
  type AirKeyAction,
  BrokenithmWebSocketAdapter,
  HID_CONTROLLER_PROFILES,
  type InputHub,
  type KeyboardBindingConfig,
  type SerialProtocolMode,
  type TouchContactStats,
  WebHidControllerAdapter,
  WebSerialControllerAdapter,
  WebUsbControllerAdapter,
} from '@muniplay/player';
import { type StudioLocale, t } from '../i18n/index.js';
import type { StudioState, StudioStore } from '../store.js';
import {
  type SegmentedControl,
  type SelectControl,
  type SwitchControl,
  createButton,
  createSection,
  createSegmented,
  createSelect,
  createSwitch,
  setButtonLabel,
} from '../ui/primitives.js';

function shortKeyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  switch (code) {
    case 'Comma':
      return ',';
    case 'Period':
      return '.';
    case 'Slash':
      return '/';
    case 'Semicolon':
      return ';';
    case 'Space':
      return 'SPC';
    case 'ArrowUp':
      return '↑';
    case 'ArrowDown':
      return '↓';
    case 'ShiftLeft':
      return 'LSH';
    case 'ShiftRight':
      return 'RSH';
    default:
      return code.slice(0, 4).toUpperCase();
  }
}

export class ControllerPanel {
  readonly element: HTMLDivElement;
  readonly touchTestSurface: HTMLDivElement;
  private readonly touchTestTitle: HTMLHeadingElement;
  private readonly touchTestStatsEl: HTMLOutputElement;
  private touchStats: TouchContactStats = { current: 0, peak: 0, interruptions: 0 };

  private locale: StudioLocale;
  private readonly hasHid = typeof navigator !== 'undefined' && 'hid' in navigator;
  private readonly hasUsb = typeof navigator !== 'undefined' && 'usb' in navigator;
  private readonly hasSerial = typeof navigator !== 'undefined' && 'serial' in navigator;

  private readonly deckSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };
  private readonly kbSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };
  private readonly hwSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };

  private readonly touchDeckSwitch: SwitchControl;
  private readonly rateLblEl: HTMLSpanElement;
  private readonly inputRateSeg: SegmentedControl<number>;
  private readonly laneCells: HTMLButtonElement[] = [];
  private readonly airButtons = new Map<AirKeyAction, HTMLButtonElement>();
  private readonly remapStatusEl: HTMLDivElement;
  private readonly resetKbBtn: HTMLButtonElement;

  private readonly wsTitleEl: HTMLSpanElement;
  private readonly wsUrlInput: HTMLInputElement;
  private readonly wsStatusDot: HTMLSpanElement;
  private readonly wsStatusText: HTMLSpanElement;
  private readonly wsConnectBtn: HTMLButtonElement;

  private readonly hidTitleEl: HTMLSpanElement;
  private readonly hidProfileSelect: SelectControl<'tasoller' | 'yuancon' | 'generic'>;
  private readonly hidBtn: HTMLButtonElement;
  private readonly hidStatusDot: HTMLSpanElement;
  private readonly hidStatusText: HTMLSpanElement;

  private readonly usbTitleEl: HTMLSpanElement;
  private readonly usbBtn: HTMLButtonElement;
  private readonly usbStatusDot: HTMLSpanElement;
  private readonly usbStatusText: HTMLSpanElement;

  private readonly serialTitleEl: HTMLSpanElement;
  private readonly serialSelect: SelectControl<SerialProtocolMode>;
  private readonly serialBtn: HTMLButtonElement;
  private readonly serialStatusDot: HTMLSpanElement;
  private readonly serialStatusText: HTMLSpanElement;

  private readonly monitorEl: HTMLDivElement;

  private hub: InputHub | null = null;
  private wsAdapter: BrokenithmWebSocketAdapter | null = null;
  private hidAdapter: WebHidControllerAdapter | null = null;
  private usbAdapter: WebUsbControllerAdapter | null = null;
  private serialAdapter: WebSerialControllerAdapter | null = null;

  private hidProfileKey: 'tasoller' | 'yuancon' | 'generic' = 'tasoller';
  private serialProtocol: SerialProtocolMode = 'sega-slider';

  private listeningTarget:
    | { kind: 'lane'; lane: number }
    | { kind: 'air'; action: AirKeyAction }
    | null = null;

  constructor(private readonly store: StudioStore) {
    this.element = document.createElement('div');
    this.element.className = 'drawer-panel';
    this.element.dataset.panel = 'input';
    this.element.setAttribute('role', 'tabpanel');

    const s = store.getState();
    this.locale = s.locale;

    const touchTest = createSection(t(this.locale, 'inpTouchTestTitle'));
    this.touchTestTitle = touchTest.titleEl;
    this.touchTestSurface = document.createElement('div');
    this.touchTestSurface.className = 'touch-test-surface';
    this.touchTestSurface.dataset.testid = 'touch-test-surface';
    this.touchTestSurface.textContent = t(this.locale, 'inpTouchTestPrompt');
    this.touchTestStatsEl = document.createElement('output');
    this.touchTestStatsEl.className = 'ctrl-desc mono';
    this.touchTestStatsEl.dataset.testid = 'touch-test-stats';
    this.updateTouchStats(this.touchStats);
    touchTest.section.append(this.touchTestSurface, this.touchTestStatsEl);
    this.element.append(touchTest.section);

    // =========================================================================
    // 1. Virtual Touch Deck & Polling Rate
    // =========================================================================
    const deckSec = createSection(t(this.locale, 'inpSecDeckTitle'), t(this.locale, 'inpSecDeckTag'));
    this.deckSecHead = deckSec;

    this.touchDeckSwitch = createSwitch({
      label: t(this.locale, 'inpTouchDeckLabel'),
      description: t(this.locale, 'inpTouchDeckDesc'),
      checked: s.touchDeckVisible,
      testId: 'input-touch-deck-toggle',
      onChange: (v) => this.store.setTouchDeckVisible(v),
    });

    const rateRow = document.createElement('div');
    rateRow.className = 'ctrl-row';
    this.rateLblEl = document.createElement('span');
    this.rateLblEl.className = 'ctrl-label';
    this.rateLblEl.textContent = t(this.locale, 'inpPollingRateLabel');
    this.inputRateSeg = createSegmented<number>({
      ariaLabel: t(this.locale, 'inpPollingRateAria'),
      value: s.playOptions.inputRateHz,
      testId: 'input-rate-seg',
      options: [
        { value: 60, label: '60 Hz', tone: 'accent' },
        { value: 120, label: '120 Hz', tone: 'accent' },
      ],
      onChange: (hz) => this.store.setPlayOptions({ inputRateHz: hz === 120 ? 120 : 60 }),
    });
    rateRow.appendChild(this.rateLblEl);
    rateRow.appendChild(this.inputRateSeg.element);

    deckSec.section.appendChild(this.touchDeckSwitch.element);
    deckSec.section.appendChild(rateRow);
    this.element.appendChild(deckSec.section);

    // =========================================================================
    // 2. Interactive 16-Lane + Air Keyboard Remapper
    // =========================================================================
    const kbSec = createSection(t(this.locale, 'inpSecKbTitle'), t(this.locale, 'inpSecKbTag'));
    this.kbSecHead = kbSec;

    this.remapStatusEl = document.createElement('div');
    this.remapStatusEl.className = 'ctrl-desc';
    this.remapStatusEl.textContent = t(this.locale, 'inpRemapIdle');

    const grid = document.createElement('div');
    grid.className = 'keybind-grid-16';
    for (let lane = 0; lane < 16; lane++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'keybind-cell';
      btn.dataset.lane = String(lane);
      btn.dataset.testid = `keybind-lane-${lane}`;

      const lSpan = document.createElement('span');
      lSpan.className = 'keybind-lane';
      lSpan.textContent = `L${String(lane + 1).padStart(2, '0')}`;
      const kSpan = document.createElement('span');
      kSpan.className = 'keybind-key';
      kSpan.textContent = '—';

      btn.appendChild(lSpan);
      btn.appendChild(kSpan);
      btn.addEventListener('click', () => this.startListening({ kind: 'lane', lane }));
      this.laneCells.push(btn);
      grid.appendChild(btn);
    }

    const airRow = document.createElement('div');
    airRow.style.display = 'grid';
    airRow.style.gridTemplateColumns = 'repeat(2, 1fr)';
    airRow.style.gap = '6px';

    const airActions: readonly AirKeyAction[] = [
      'hold-raise',
      'pulse-action',
      'step-up',
      'step-down',
    ];

    for (const action of airActions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-ghost';
      btn.style.justifyContent = 'space-between';
      btn.dataset.testid = `keybind-air-${action}`;
      btn.addEventListener('click', () => this.startListening({ kind: 'air', action }));
      this.airButtons.set(action, btn);
      airRow.appendChild(btn);
    }

    const kbFooter = document.createElement('div');
    kbFooter.style.display = 'flex';
    kbFooter.style.justifyContent = 'flex-end';
    this.resetKbBtn = createButton({
      label: t(this.locale, 'inpResetKeybindsBtn'),
      variant: 'ghost',
      testId: 'keybind-reset-btn',
      onClick: () => {
        this.stopListening();
        this.store.resetKeyboardBindings();
      },
    });
    kbFooter.appendChild(this.resetKbBtn);

    kbSec.section.appendChild(this.remapStatusEl);
    kbSec.section.appendChild(grid);
    kbSec.section.appendChild(airRow);
    kbSec.section.appendChild(kbFooter);
    this.element.appendChild(kbSec.section);

    // =========================================================================
    // 3. Hardware Controller Connectors
    // =========================================================================
    const hwSec = createSection(t(this.locale, 'inpSecHwTitle'), t(this.locale, 'inpSecHwTag'));
    this.hwSecHead = hwSec;

    // --- Brokenithm WebSocket ---
    const wsCard = document.createElement('div');
    wsCard.className = 'controller-card';
    const wsTop = document.createElement('div');
    wsTop.className = 'ctrl-row';
    this.wsTitleEl = document.createElement('span');
    this.wsTitleEl.className = 'ctrl-label';
    this.wsTitleEl.textContent = t(this.locale, 'inpWsTitle');
    const wsBadge = document.createElement('span');
    wsBadge.style.display = 'inline-flex';
    wsBadge.style.alignItems = 'center';
    wsBadge.style.gap = '6px';
    wsBadge.className = 'section-tag';
    this.wsStatusDot = document.createElement('span');
    this.wsStatusDot.className = 'status-dot';
    this.wsStatusText = document.createElement('span');
    this.wsStatusText.textContent = t(this.locale, 'inpStatusDisconnected');
    wsBadge.appendChild(this.wsStatusDot);
    wsBadge.appendChild(this.wsStatusText);
    wsTop.appendChild(this.wsTitleEl);
    wsTop.appendChild(wsBadge);

    const wsRow = document.createElement('div');
    wsRow.style.display = 'flex';
    wsRow.style.gap = '6px';
    this.wsUrlInput = document.createElement('input');
    this.wsUrlInput.type = 'text';
    this.wsUrlInput.className = 'text-input mono';
    this.wsUrlInput.style.flex = '1 1 auto';
    this.wsUrlInput.value = s.brokenithmUrl;
    this.wsUrlInput.placeholder = 'ws://localhost:1606';
    this.wsUrlInput.dataset.testid = 'brokenithm-url-input';
    this.wsUrlInput.addEventListener('change', () => {
      this.store.setBrokenithmUrl(this.wsUrlInput.value.trim() || 'ws://localhost:1606');
    });

    this.wsConnectBtn = createButton({
      label: t(this.locale, 'inpConnectBtn'),
      variant: 'primary',
      testId: 'brokenithm-connect-btn',
      onClick: () => this.toggleBrokenithm(),
    });
    wsRow.appendChild(this.wsUrlInput);
    wsRow.appendChild(this.wsConnectBtn);
    wsCard.appendChild(wsTop);
    wsCard.appendChild(wsRow);

    // --- WebHID (Tasoller / Yuancon) ---
    const hidCard = document.createElement('div');
    hidCard.className = 'controller-card';
    const hidTop = document.createElement('div');
    hidTop.className = 'ctrl-row';
    this.hidTitleEl = document.createElement('span');
    this.hidTitleEl.className = 'ctrl-label';
    this.hidTitleEl.textContent = t(this.locale, 'inpHidTitle');
    const hidBadge = document.createElement('span');
    hidBadge.style.display = 'inline-flex';
    hidBadge.style.alignItems = 'center';
    hidBadge.style.gap = '6px';
    hidBadge.className = 'section-tag';
    this.hidStatusDot = document.createElement('span');
    this.hidStatusDot.className = 'status-dot';
    this.hidStatusDot.dataset.state = this.hasHid ? 'idle' : 'unsupported';
    this.hidStatusText = document.createElement('span');
    this.hidStatusText.textContent = this.hasHid
      ? t(this.locale, 'inpStatusReady')
      : t(this.locale, 'inpStatusUnavailable');
    hidBadge.appendChild(this.hidStatusDot);
    hidBadge.appendChild(this.hidStatusText);
    hidTop.appendChild(this.hidTitleEl);
    hidTop.appendChild(hidBadge);

    this.hidProfileSelect = createSelect<'tasoller' | 'yuancon' | 'generic'>({
      label: t(this.locale, 'inpHidProfileLabel'),
      options: [
        { value: 'tasoller', label: 'Tasoller (HID)' },
        { value: 'yuancon', label: 'Yuancon CHUNITHM' },
        { value: 'generic', label: t(this.locale, 'inpHidProfileGeneric') },
      ],
      value: this.hidProfileKey,
      onChange: (k) => {
        this.hidProfileKey = k;
        this.hidAdapter?.setProfile(HID_CONTROLLER_PROFILES[k]);
      },
    });
    this.hidBtn = createButton({
      label: t(this.locale, 'inpHidConnectBtn'),
      variant: 'ghost',
      onClick: () => void this.toggleHid(),
    });
    this.hidBtn.disabled = !this.hasHid;
    this.hidProfileSelect.element.appendChild(this.hidBtn);
    hidCard.appendChild(hidTop);
    hidCard.appendChild(this.hidProfileSelect.element);

    // --- WebUSB (Tasoller Bulk/Interrupt) ---
    const usbCard = document.createElement('div');
    usbCard.className = 'controller-card';
    const usbRow = document.createElement('div');
    usbRow.className = 'ctrl-row';
    const usbLeft = document.createElement('div');
    usbLeft.className = 'ctrl-label-wrap';
    this.usbTitleEl = document.createElement('span');
    this.usbTitleEl.className = 'ctrl-label';
    this.usbTitleEl.textContent = t(this.locale, 'inpUsbTitle');
    const usbSub = document.createElement('span');
    usbSub.className = 'section-tag';
    usbSub.style.display = 'inline-flex';
    usbSub.style.alignItems = 'center';
    usbSub.style.gap = '6px';
    this.usbStatusDot = document.createElement('span');
    this.usbStatusDot.className = 'status-dot';
    this.usbStatusDot.dataset.state = this.hasUsb ? 'idle' : 'unsupported';
    this.usbStatusText = document.createElement('span');
    this.usbStatusText.textContent = this.hasUsb
      ? t(this.locale, 'inpStatusReady')
      : t(this.locale, 'inpStatusUnavailable');
    usbSub.appendChild(this.usbStatusDot);
    usbSub.appendChild(this.usbStatusText);
    usbLeft.appendChild(this.usbTitleEl);
    usbLeft.appendChild(usbSub);

    this.usbBtn = createButton({
      label: t(this.locale, 'inpUsbConnectBtn'),
      variant: 'ghost',
      onClick: () => void this.toggleUsb(),
    });
    this.usbBtn.disabled = !this.hasUsb;
    usbRow.appendChild(usbLeft);
    usbRow.appendChild(this.usbBtn);
    usbCard.appendChild(usbRow);

    // --- WebSerial (SEGA Slider / OpeNITHM) ---
    const serialCard = document.createElement('div');
    serialCard.className = 'controller-card';
    const serialTop = document.createElement('div');
    serialTop.className = 'ctrl-row';
    this.serialTitleEl = document.createElement('span');
    this.serialTitleEl.className = 'ctrl-label';
    this.serialTitleEl.textContent = t(this.locale, 'inpSerialTitle');
    const serialBadge = document.createElement('span');
    serialBadge.style.display = 'inline-flex';
    serialBadge.style.alignItems = 'center';
    serialBadge.style.gap = '6px';
    serialBadge.className = 'section-tag';
    this.serialStatusDot = document.createElement('span');
    this.serialStatusDot.className = 'status-dot';
    this.serialStatusDot.dataset.state = this.hasSerial ? 'idle' : 'unsupported';
    this.serialStatusText = document.createElement('span');
    this.serialStatusText.textContent = this.hasSerial
      ? t(this.locale, 'inpStatusReady')
      : t(this.locale, 'inpStatusUnavailable');
    serialBadge.appendChild(this.serialStatusDot);
    serialBadge.appendChild(this.serialStatusText);
    serialTop.appendChild(this.serialTitleEl);
    serialTop.appendChild(serialBadge);

    this.serialSelect = createSelect<SerialProtocolMode>({
      label: t(this.locale, 'inpSerialProtocolLabel'),
      options: [
        { value: 'sega-slider', label: 'SEGA Slider' },
        { value: 'openithm', label: 'OpeNITHM' },
      ],
      value: this.serialProtocol,
      onChange: (p) => {
        this.serialProtocol = p;
      },
    });
    this.serialBtn = createButton({
      label: t(this.locale, 'inpSerialConnectBtn'),
      variant: 'ghost',
      onClick: () => void this.toggleSerial(),
    });
    this.serialBtn.disabled = !this.hasSerial;
    this.serialSelect.element.appendChild(this.serialBtn);
    serialCard.appendChild(serialTop);
    serialCard.appendChild(this.serialSelect.element);

    this.monitorEl = document.createElement('div');
    this.monitorEl.className = 'verify-badge';
    this.monitorEl.textContent = t(this.locale, 'inpMonitorFmt', {
      hex: '00000000',
      air: '000000',
      slots: 0,
    });

    hwSec.section.appendChild(wsCard);
    hwSec.section.appendChild(hidCard);
    hwSec.section.appendChild(usbCard);
    hwSec.section.appendChild(serialCard);
    hwSec.section.appendChild(this.monitorEl);
    this.element.appendChild(hwSec.section);

    this.syncState(s);
  }

  private getAirActionLabel(action: AirKeyAction): string {
    switch (action) {
      case 'hold-raise':
        return t(this.locale, 'inpAirHold');
      case 'pulse-action':
        return t(this.locale, 'inpAirAction');
      case 'step-up':
        return t(this.locale, 'inpIrStepUp');
      case 'step-down':
        return t(this.locale, 'inpIrStepDown');
    }
  }

  private applyLocale(): void {
    const loc = this.locale;
    this.touchTestTitle.textContent = t(loc, 'inpTouchTestTitle');
    this.touchTestSurface.textContent = t(loc, 'inpTouchTestPrompt');
    this.updateTouchStats(this.touchStats);
    this.deckSecHead.titleEl.textContent = t(loc, 'inpSecDeckTitle');
    if (this.deckSecHead.tagEl) this.deckSecHead.tagEl.textContent = t(loc, 'inpSecDeckTag');
    this.touchDeckSwitch.setCopy(t(loc, 'inpTouchDeckLabel'), t(loc, 'inpTouchDeckDesc'));
    this.rateLblEl.textContent = t(loc, 'inpPollingRateLabel');
    this.inputRateSeg.setLabels([], t(loc, 'inpPollingRateAria'));

    this.kbSecHead.titleEl.textContent = t(loc, 'inpSecKbTitle');
    if (this.kbSecHead.tagEl) this.kbSecHead.tagEl.textContent = t(loc, 'inpSecKbTag');
    if (!this.listeningTarget) {
      this.remapStatusEl.textContent = t(loc, 'inpRemapIdle');
    }
    setButtonLabel(this.resetKbBtn, t(loc, 'inpResetKeybindsBtn'));

    this.hwSecHead.titleEl.textContent = t(loc, 'inpSecHwTitle');
    if (this.hwSecHead.tagEl) this.hwSecHead.tagEl.textContent = t(loc, 'inpSecHwTag');
    this.wsTitleEl.textContent = t(loc, 'inpWsTitle');
    if (!this.wsAdapter) {
      this.wsStatusText.textContent = t(loc, 'inpStatusDisconnected');
      setButtonLabel(this.wsConnectBtn, t(loc, 'inpConnectBtn'));
    } else {
      setButtonLabel(this.wsConnectBtn, t(loc, 'inpDisconnectBtn'));
    }

    this.hidTitleEl.textContent = t(loc, 'inpHidTitle');
    this.hidProfileSelect.setCopy(t(loc, 'inpHidProfileLabel'));
    this.hidProfileSelect.setOptions([
      { value: 'tasoller', label: 'Tasoller (HID)' },
      { value: 'yuancon', label: 'Yuancon CHUNITHM' },
      { value: 'generic', label: t(loc, 'inpHidProfileGeneric') },
    ]);
    setButtonLabel(this.hidBtn, t(loc, 'inpHidConnectBtn'));
    if (!this.hidAdapter?.getDevice()) {
      this.hidStatusText.textContent = this.hasHid
        ? t(loc, 'inpStatusReady')
        : t(loc, 'inpStatusUnavailable');
    }

    this.usbTitleEl.textContent = t(loc, 'inpUsbTitle');
    setButtonLabel(this.usbBtn, t(loc, 'inpUsbConnectBtn'));
    if (!this.usbAdapter?.getDevice()) {
      this.usbStatusText.textContent = this.hasUsb
        ? t(loc, 'inpStatusReady')
        : t(loc, 'inpStatusUnavailable');
    }

    this.serialTitleEl.textContent = t(loc, 'inpSerialTitle');
    this.serialSelect.setCopy(t(loc, 'inpSerialProtocolLabel'));
    setButtonLabel(this.serialBtn, t(loc, 'inpSerialConnectBtn'));
    if (!this.serialAdapter?.getPort()) {
      this.serialStatusText.textContent = this.hasSerial
        ? t(loc, 'inpStatusReady')
        : t(loc, 'inpStatusUnavailable');
    }
  }

  attachInputHub(hub: InputHub): void {
    this.hub = hub;
  }

  isListeningForKey(): boolean {
    return this.listeningTarget !== null;
  }

  syncState(state: StudioState): void {
    if (state.locale !== this.locale) {
      this.locale = state.locale;
      this.applyLocale();
    }
    this.touchDeckSwitch.setChecked(state.touchDeckVisible);
    this.inputRateSeg.setValue(state.playOptions.inputRateHz);
    this.wsUrlInput.value = state.brokenithmUrl;
    this.renderKeybindLabels(state.keyboardBindings);
  }

  updateTouchStats(stats: TouchContactStats): void {
    this.touchStats = stats;
    this.touchTestStatsEl.textContent = t(this.locale, 'inpTouchTestStats', { ...stats });
  }

  updateLiveMonitor(groundMask: number, airMask: number): void {
    const hex = (groundMask >>> 0).toString(16).toUpperCase().padStart(8, '0');
    const airBin = (airMask & 0x3f).toString(2).padStart(6, '0');
    const slots = this.hub ? this.hub.getAdapterIds().length : 0;
    this.monitorEl.textContent = t(this.locale, 'inpMonitorFmt', { hex, air: airBin, slots });
  }

  dispose(): void {
    this.stopListening();
    this.wsAdapter?.dispose();
    this.hidAdapter?.dispose();
    this.usbAdapter?.dispose();
    this.serialAdapter?.dispose();
  }

  private renderKeybindLabels(bindings: KeyboardBindingConfig): void {
    const laneKeys = new Array<string>(16).fill('—');
    for (const [code, b] of Object.entries(bindings.lanes)) {
      if (b.lanes.length === 1) {
        const l = b.lanes[0];
        if (l >= 0 && l < 16 && laneKeys[l] === '—') {
          laneKeys[l] = shortKeyLabel(code);
        }
      }
    }
    for (let lane = 0; lane < 16; lane++) {
      const cell = this.laneCells[lane];
      const keySpan = cell.querySelector('.keybind-key');
      if (keySpan) keySpan.textContent = laneKeys[lane];
      cell.dataset.listening = String(
        this.listeningTarget?.kind === 'lane' && this.listeningTarget.lane === lane,
      );
    }

    const actionKeys = new Map<AirKeyAction, string>();
    for (const [code, action] of Object.entries(bindings.air)) {
      if (!actionKeys.has(action)) {
        actionKeys.set(action, shortKeyLabel(code));
      }
    }

    for (const [action, btn] of this.airButtons) {
      const listening =
        this.listeningTarget?.kind === 'air' && this.listeningTarget.action === action;
      btn.dataset.active = String(listening);
      const k = listening ? '...' : (actionKeys.get(action) ?? '—');
      btn.innerHTML = `<span>${this.getAirActionLabel(action)}</span><span class="kbd-hint">${k}</span>`;
    }
  }

  private startListening(
    target: { kind: 'lane'; lane: number } | { kind: 'air'; action: AirKeyAction },
  ): void {
    this.stopListening();
    this.listeningTarget = target;
    this.remapStatusEl.textContent =
      target.kind === 'lane'
        ? t(this.locale, 'inpRemapListeningLane', { lane: target.lane + 1 })
        : t(this.locale, 'inpRemapListeningAir', { action: this.getAirActionLabel(target.action) });
    this.renderKeybindLabels(this.store.getState().keyboardBindings);
    window.addEventListener('keydown', this.onCaptureKey, true);
  }

  private stopListening(): void {
    this.listeningTarget = null;
    window.removeEventListener('keydown', this.onCaptureKey, true);
    this.remapStatusEl.textContent = t(this.locale, 'inpRemapIdle');
    this.renderKeybindLabels(this.store.getState().keyboardBindings);
  }

  private readonly onCaptureKey = (ev: KeyboardEvent): void => {
    if (!this.listeningTarget) return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();

    if (ev.code === 'Escape') {
      this.stopListening();
      return;
    }

    const cur = this.store.getState().keyboardBindings;
    const nextLanes = { ...cur.lanes };
    const nextAir = { ...cur.air };

    if (this.listeningTarget.kind === 'lane') {
      const lane = this.listeningTarget.lane;
      for (const [code, b] of Object.entries(nextLanes)) {
        if (b.lanes.length === 1 && b.lanes[0] === lane) {
          delete nextLanes[code];
        }
      }
      delete nextAir[ev.code];
      nextLanes[ev.code] = { lanes: [lane], row: lane % 2 === 0 ? 0 : 1 };
    } else {
      const action = this.listeningTarget.action;
      for (const [code, act] of Object.entries(nextAir)) {
        if (act === action) delete nextAir[code];
      }
      delete nextLanes[ev.code];
      nextAir[ev.code] = action;
    }

    this.store.setKeyboardBindings({ lanes: nextLanes, air: nextAir });
    this.stopListening();
  };

  private toggleBrokenithm(): void {
    if (!this.hub) return;
    if (this.wsAdapter) {
      const adapter = this.wsAdapter;
      this.wsAdapter = null;
      adapter.dispose();
      setButtonLabel(this.wsConnectBtn, t(this.locale, 'inpConnectBtn'));
      this.wsStatusDot.dataset.state = 'idle';
      this.wsStatusText.textContent = t(this.locale, 'inpStatusDisconnected');
      return;
    }

    const url = this.wsUrlInput.value.trim() || 'ws://localhost:1606';
    this.store.setBrokenithmUrl(url);
    try {
      this.wsAdapter = new BrokenithmWebSocketAdapter(this.hub, {
        url,
        reconnectMs: 0,
        onStatusChange: (status) => {
          this.wsStatusDot.dataset.state = status;
          this.wsStatusText.textContent =
            status === 'connected'
              ? t(this.locale, 'inpStatusConnected')
              : status === 'connecting'
                ? t(this.locale, 'inpStatusConnecting')
                : t(this.locale, 'inpStatusDisconnected');
          setButtonLabel(
            this.wsConnectBtn,
            status === 'disconnected'
              ? t(this.locale, 'inpConnectBtn')
              : t(this.locale, 'inpDisconnectBtn'),
          );
          if (status === 'disconnected' && this.wsAdapter) {
            const adapter = this.wsAdapter;
            this.wsAdapter = null;
            adapter.dispose();
          }
        },
      });
      this.wsAdapter.connect();
    } catch (err) {
      this.wsAdapter = null;
      this.wsStatusDot.dataset.state = 'unsupported';
      this.wsStatusText.textContent = (err as Error).message;
    }
  }

  private async toggleHid(): Promise<void> {
    if (!this.hub) return;
    if (this.hidAdapter?.getDevice()) {
      await this.hidAdapter.disconnect();
      this.hidStatusDot.dataset.state = 'idle';
      this.hidStatusText.textContent = t(this.locale, 'inpStatusDisconnected');
      return;
    }
    try {
      if (!this.hidAdapter) {
        this.hidAdapter = new WebHidControllerAdapter(this.hub, {
          profile: HID_CONTROLLER_PROFILES[this.hidProfileKey],
        });
      }
      this.hidAdapter.setProfile(HID_CONTROLLER_PROFILES[this.hidProfileKey]);
      const dev = await this.hidAdapter.requestAndConnect();
      if (dev) {
        this.hidStatusDot.dataset.state = 'connected';
        this.hidStatusText.textContent = dev.productName || t(this.locale, 'inpStatusConnected');
      }
    } catch (err) {
      this.hidStatusDot.dataset.state = 'unsupported';
      this.hidStatusText.textContent = (err as Error).message.slice(0, 32);
    }
  }

  private async toggleUsb(): Promise<void> {
    if (!this.hub) return;
    if (this.usbAdapter?.getDevice()) {
      await this.usbAdapter.disconnect();
      this.usbStatusDot.dataset.state = 'idle';
      this.usbStatusText.textContent = t(this.locale, 'inpStatusDisconnected');
      return;
    }
    try {
      if (!this.usbAdapter) {
        this.usbAdapter = new WebUsbControllerAdapter(this.hub);
      }
      await this.usbAdapter.requestAndConnect();
      this.usbStatusDot.dataset.state = 'connected';
      this.usbStatusText.textContent = t(this.locale, 'inpStatusConnected');
    } catch (err) {
      this.usbStatusDot.dataset.state = 'unsupported';
      this.usbStatusText.textContent = (err as Error).message.slice(0, 32);
    }
  }

  private async toggleSerial(): Promise<void> {
    if (!this.hub) return;
    if (this.serialAdapter?.getPort()) {
      await this.serialAdapter.disconnect();
      this.serialStatusDot.dataset.state = 'idle';
      this.serialStatusText.textContent = t(this.locale, 'inpStatusDisconnected');
      return;
    }
    try {
      this.serialAdapter?.dispose();
      this.serialAdapter = new WebSerialControllerAdapter(this.hub, {
        protocol: this.serialProtocol,
      });
      await this.serialAdapter.requestAndConnect();
      this.serialStatusDot.dataset.state = 'connected';
      this.serialStatusText.textContent = `${t(this.locale, 'inpStatusConnected')} (${this.serialProtocol})`;
    } catch (err) {
      this.serialStatusDot.dataset.state = 'unsupported';
      this.serialStatusText.textContent = (err as Error).message.slice(0, 32);
    }
  }
}
