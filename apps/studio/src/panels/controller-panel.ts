import {
  type AirKeyAction,
  BrokenithmWebSocketAdapter,
  HID_CONTROLLER_PROFILES,
  type InputHub,
  type KeyboardBindingConfig,
  type SerialProtocolMode,
  WebHidControllerAdapter,
  WebSerialControllerAdapter,
  WebUsbControllerAdapter,
} from '@muniplay/player';
import type { StudioState, StudioStore } from '../store.js';
import {
  type SegmentedControl,
  type SwitchControl,
  createButton,
  createSection,
  createSegmented,
  createSelect,
  createSwitch,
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

  private readonly touchDeckSwitch: SwitchControl;
  private readonly inputRateSeg: SegmentedControl<number>;
  private readonly laneCells: HTMLButtonElement[] = [];
  private readonly airButtons = new Map<AirKeyAction, HTMLButtonElement>();
  private readonly remapStatusEl: HTMLDivElement;

  private readonly wsUrlInput: HTMLInputElement;
  private readonly wsStatusDot: HTMLSpanElement;
  private readonly wsStatusText: HTMLSpanElement;
  private readonly wsConnectBtn: HTMLButtonElement;

  private readonly hidStatusDot: HTMLSpanElement;
  private readonly hidStatusText: HTMLSpanElement;
  private readonly usbStatusDot: HTMLSpanElement;
  private readonly usbStatusText: HTMLSpanElement;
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

  private listeningTarget: { kind: 'lane'; lane: number } | { kind: 'air'; action: AirKeyAction } | null = null;

  constructor(private readonly store: StudioStore) {
    this.element = document.createElement('div');
    this.element.className = 'drawer-panel';
    this.element.dataset.panel = 'input';
    this.element.setAttribute('role', 'tabpanel');

    const s = store.getState();

    // =========================================================================
    // 1. Virtual Touch Deck & Polling Rate
    // =========================================================================
    const deckSec = createSection('Touch Deck & Polling', '60 / 120 HZ');

    this.touchDeckSwitch = createSwitch({
      label: 'Optical 16x2 Touch Deck + IR Wings',
      description: 'Dock multi-touch slider strip below the 16:9 stage',
      checked: s.touchDeckVisible,
      testId: 'input-touch-deck-toggle',
      onChange: (v) => this.store.setTouchDeckVisible(v),
    });

    const rateRow = document.createElement('div');
    rateRow.className = 'ctrl-row';
    const rateLbl = document.createElement('span');
    rateLbl.className = 'ctrl-label';
    rateLbl.textContent = 'AirInput Polling Rate';
    this.inputRateSeg = createSegmented<number>({
      ariaLabel: 'Input polling rate',
      value: s.playOptions.inputRateHz,
      testId: 'input-rate-seg',
      options: [
        { value: 60, label: '60 Hz', tone: 'accent' },
        { value: 120, label: '120 Hz', tone: 'accent' },
      ],
      onChange: (hz) => this.store.setPlayOptions({ inputRateHz: hz === 120 ? 120 : 60 }),
    });
    rateRow.appendChild(rateLbl);
    rateRow.appendChild(this.inputRateSeg.element);

    deckSec.section.appendChild(this.touchDeckSwitch.element);
    deckSec.section.appendChild(rateRow);
    this.element.appendChild(deckSec.section);

    // =========================================================================
    // 2. Interactive 16-Lane + Air Keyboard Remapper
    // =========================================================================
    const kbSec = createSection('Keyboard Visualizer & Remapper', '16 LANES + AIR');

    this.remapStatusEl = document.createElement('div');
    this.remapStatusEl.className = 'ctrl-desc';
    this.remapStatusEl.textContent = 'Click any lane or Air action, then press a key to rebind (Esc cancels).';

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

    const airActions: ReadonlyArray<{ action: AirKeyAction; label: string }> = [
      { action: 'hold-raise', label: 'Air Hold' },
      { action: 'pulse-action', label: 'Air Action' },
      { action: 'step-up', label: 'IR Step Up' },
      { action: 'step-down', label: 'IR Step Down' },
    ];

    for (const a of airActions) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-ghost';
      btn.style.justifyContent = 'space-between';
      btn.dataset.testid = `keybind-air-${a.action}`;
      btn.addEventListener('click', () => this.startListening({ kind: 'air', action: a.action }));
      this.airButtons.set(a.action, btn);
      airRow.appendChild(btn);
    }

    const kbFooter = document.createElement('div');
    kbFooter.style.display = 'flex';
    kbFooter.style.justifyContent = 'flex-end';
    kbFooter.appendChild(
      createButton({
        label: 'Reset Default Keybinds',
        variant: 'ghost',
        testId: 'keybind-reset-btn',
        onClick: () => {
          this.stopListening();
          this.store.resetKeyboardBindings();
        },
      }),
    );

    kbSec.section.appendChild(this.remapStatusEl);
    kbSec.section.appendChild(grid);
    kbSec.section.appendChild(airRow);
    kbSec.section.appendChild(kbFooter);
    this.element.appendChild(kbSec.section);

    // =========================================================================
    // 3. Hardware Controller Connectors
    // =========================================================================
    const hwSec = createSection('Hardware Controllers', 'WS / HID / USB / SERIAL');

    // --- Brokenithm WebSocket ---
    const wsCard = document.createElement('div');
    wsCard.className = 'controller-card';
    const wsTop = document.createElement('div');
    wsTop.className = 'ctrl-row';
    const wsTitle = document.createElement('span');
    wsTitle.className = 'ctrl-label';
    wsTitle.textContent = 'Brokenithm WebSocket';
    const wsBadge = document.createElement('span');
    wsBadge.style.display = 'inline-flex';
    wsBadge.style.alignItems = 'center';
    wsBadge.style.gap = '6px';
    wsBadge.className = 'section-tag';
    this.wsStatusDot = document.createElement('span');
    this.wsStatusDot.className = 'status-dot';
    this.wsStatusText = document.createElement('span');
    this.wsStatusText.textContent = 'Disconnected';
    wsBadge.appendChild(this.wsStatusDot);
    wsBadge.appendChild(this.wsStatusText);
    wsTop.appendChild(wsTitle);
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
      label: 'Connect',
      variant: 'primary',
      testId: 'brokenithm-connect-btn',
      onClick: () => this.toggleBrokenithm(),
    });
    wsRow.appendChild(this.wsUrlInput);
    wsRow.appendChild(this.wsConnectBtn);
    wsCard.appendChild(wsTop);
    wsCard.appendChild(wsRow);

    // --- WebHID (Tasoller / Yuancon) ---
    const hasHid = typeof navigator !== 'undefined' && 'hid' in navigator;
    const hidCard = document.createElement('div');
    hidCard.className = 'controller-card';
    const hidTop = document.createElement('div');
    hidTop.className = 'ctrl-row';
    const hidTitle = document.createElement('span');
    hidTitle.className = 'ctrl-label';
    hidTitle.textContent = 'WebHID (Tasoller / Yuancon)';
    const hidBadge = document.createElement('span');
    hidBadge.style.display = 'inline-flex';
    hidBadge.style.alignItems = 'center';
    hidBadge.style.gap = '6px';
    hidBadge.className = 'section-tag';
    this.hidStatusDot = document.createElement('span');
    this.hidStatusDot.className = 'status-dot';
    this.hidStatusDot.dataset.state = hasHid ? 'idle' : 'unsupported';
    this.hidStatusText = document.createElement('span');
    this.hidStatusText.textContent = hasHid ? 'Ready' : 'Unavailable';
    hidBadge.appendChild(this.hidStatusDot);
    hidBadge.appendChild(this.hidStatusText);
    hidTop.appendChild(hidTitle);
    hidTop.appendChild(hidBadge);

    const hidProfileSelect = createSelect<'tasoller' | 'yuancon' | 'generic'>({
      label: 'Profile',
      options: [
        { value: 'tasoller', label: 'Tasoller (HID)' },
        { value: 'yuancon', label: 'Yuancon CHUNITHM' },
        { value: 'generic', label: 'Generic 32-Cell' },
      ],
      value: this.hidProfileKey,
      onChange: (k) => {
        this.hidProfileKey = k;
        this.hidAdapter?.setProfile(HID_CONTROLLER_PROFILES[k]);
      },
    });
    const hidBtn = createButton({
      label: 'Connect HID',
      variant: 'ghost',
      onClick: () => void this.toggleHid(),
    });
    hidBtn.disabled = !hasHid;
    hidProfileSelect.element.appendChild(hidBtn);
    hidCard.appendChild(hidTop);
    hidCard.appendChild(hidProfileSelect.element);

    // --- WebUSB (Tasoller Bulk/Interrupt) ---
    const hasUsb = typeof navigator !== 'undefined' && 'usb' in navigator;
    const usbCard = document.createElement('div');
    usbCard.className = 'controller-card';
    const usbRow = document.createElement('div');
    usbRow.className = 'ctrl-row';
    const usbLeft = document.createElement('div');
    usbLeft.className = 'ctrl-label-wrap';
    const usbTitle = document.createElement('span');
    usbTitle.className = 'ctrl-label';
    usbTitle.textContent = 'WebUSB (Tasoller Bulk)';
    const usbSub = document.createElement('span');
    usbSub.className = 'section-tag';
    usbSub.style.display = 'inline-flex';
    usbSub.style.alignItems = 'center';
    usbSub.style.gap = '6px';
    this.usbStatusDot = document.createElement('span');
    this.usbStatusDot.className = 'status-dot';
    this.usbStatusDot.dataset.state = hasUsb ? 'idle' : 'unsupported';
    this.usbStatusText = document.createElement('span');
    this.usbStatusText.textContent = hasUsb ? 'Ready' : 'Unavailable';
    usbSub.appendChild(this.usbStatusDot);
    usbSub.appendChild(this.usbStatusText);
    usbLeft.appendChild(usbTitle);
    usbLeft.appendChild(usbSub);

    const usbBtn = createButton({
      label: 'Connect USB',
      variant: 'ghost',
      onClick: () => void this.toggleUsb(),
    });
    usbBtn.disabled = !hasUsb;
    usbRow.appendChild(usbLeft);
    usbRow.appendChild(usbBtn);
    usbCard.appendChild(usbRow);

    // --- WebSerial (SEGA Slider / OpeNITHM) ---
    const hasSerial = typeof navigator !== 'undefined' && 'serial' in navigator;
    const serialCard = document.createElement('div');
    serialCard.className = 'controller-card';
    const serialTop = document.createElement('div');
    serialTop.className = 'ctrl-row';
    const serialTitle = document.createElement('span');
    serialTitle.className = 'ctrl-label';
    serialTitle.textContent = 'WebSerial (SEGA / OpeNITHM)';
    const serialBadge = document.createElement('span');
    serialBadge.style.display = 'inline-flex';
    serialBadge.style.alignItems = 'center';
    serialBadge.style.gap = '6px';
    serialBadge.className = 'section-tag';
    this.serialStatusDot = document.createElement('span');
    this.serialStatusDot.className = 'status-dot';
    this.serialStatusDot.dataset.state = hasSerial ? 'idle' : 'unsupported';
    this.serialStatusText = document.createElement('span');
    this.serialStatusText.textContent = hasSerial ? 'Ready' : 'Unavailable';
    serialBadge.appendChild(this.serialStatusDot);
    serialBadge.appendChild(this.serialStatusText);
    serialTop.appendChild(serialTitle);
    serialTop.appendChild(serialBadge);

    const serialSelect = createSelect<SerialProtocolMode>({
      label: 'Protocol',
      options: [
        { value: 'sega-slider', label: 'SEGA Slider' },
        { value: 'openithm', label: 'OpeNITHM' },
      ],
      value: this.serialProtocol,
      onChange: (p) => {
        this.serialProtocol = p;
      },
    });
    const serialBtn = createButton({
      label: 'Connect Port',
      variant: 'ghost',
      onClick: () => void this.toggleSerial(),
    });
    serialBtn.disabled = !hasSerial;
    serialSelect.element.appendChild(serialBtn);
    serialCard.appendChild(serialTop);
    serialCard.appendChild(serialSelect.element);

    this.monitorEl = document.createElement('div');
    this.monitorEl.className = 'verify-badge';
    this.monitorEl.textContent = 'Ground: 0x00000000 · Air IR: 000000 · Slots: 0';

    hwSec.section.appendChild(wsCard);
    hwSec.section.appendChild(hidCard);
    hwSec.section.appendChild(usbCard);
    hwSec.section.appendChild(serialCard);
    hwSec.section.appendChild(this.monitorEl);
    this.element.appendChild(hwSec.section);

    this.syncState(s);
  }

  attachInputHub(hub: InputHub): void {
    this.hub = hub;
  }

  isListeningForKey(): boolean {
    return this.listeningTarget !== null;
  }

  syncState(state: StudioState): void {
    this.touchDeckSwitch.setChecked(state.touchDeckVisible);
    this.inputRateSeg.setValue(state.playOptions.inputRateHz);
    this.wsUrlInput.value = state.brokenithmUrl;
    this.renderKeybindLabels(state.keyboardBindings);
  }

  updateLiveMonitor(groundMask: number, airMask: number): void {
    const hex = (groundMask >>> 0).toString(16).toUpperCase().padStart(8, '0');
    const airBin = (airMask & 0x3f).toString(2).padStart(6, '0');
    const slots = this.hub ? this.hub.getAdapterIds().length : 0;
    this.monitorEl.textContent = `Ground: 0x${hex} · Air IR: ${airBin} · Adapters: ${slots}`;
  }

  dispose(): void {
    this.stopListening();
    this.wsAdapter?.dispose();
    this.hidAdapter?.dispose();
    this.usbAdapter?.dispose();
    this.serialAdapter?.dispose();
  }

  private renderKeybindLabels(bindings: KeyboardBindingConfig): void {
    // Find primary single-lane key for each lane 0..15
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

    const actionLabels: Record<AirKeyAction, string> = {
      'hold-raise': 'Air Hold',
      'pulse-action': 'Air Action',
      'step-up': 'IR Step Up',
      'step-down': 'IR Step Down',
    };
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
      btn.innerHTML = `<span>${actionLabels[action]}</span><span class="kbd-hint">${k}</span>`;
    }
  }

  private startListening(
    target: { kind: 'lane'; lane: number } | { kind: 'air'; action: AirKeyAction },
  ): void {
    this.stopListening();
    this.listeningTarget = target;
    this.remapStatusEl.textContent =
      target.kind === 'lane'
        ? `Listening for Lane ${target.lane + 1} key... (press Esc to cancel)`
        : `Listening for ${target.action} key... (press Esc to cancel)`;
    this.renderKeybindLabels(this.store.getState().keyboardBindings);
    window.addEventListener('keydown', this.onCaptureKey, true);
  }

  private stopListening(): void {
    this.listeningTarget = null;
    window.removeEventListener('keydown', this.onCaptureKey, true);
    this.remapStatusEl.textContent =
      'Click any lane or Air action, then press a key to rebind (Esc cancels).';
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
      // Remove previous single-lane binding for this lane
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
      this.wsConnectBtn.textContent = 'Connect';
      this.wsStatusDot.dataset.state = 'idle';
      this.wsStatusText.textContent = 'Disconnected';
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
          this.wsStatusText.textContent = status.charAt(0).toUpperCase() + status.slice(1);
          this.wsConnectBtn.textContent = status === 'disconnected' ? 'Connect' : 'Disconnect';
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
      this.hidStatusText.textContent = 'Disconnected';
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
        this.hidStatusText.textContent = dev.productName || 'Connected';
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
      this.usbStatusText.textContent = 'Disconnected';
      return;
    }
    try {
      if (!this.usbAdapter) {
        this.usbAdapter = new WebUsbControllerAdapter(this.hub);
      }
      await this.usbAdapter.requestAndConnect();
      this.usbStatusDot.dataset.state = 'connected';
      this.usbStatusText.textContent = 'Connected';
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
      this.serialStatusText.textContent = 'Disconnected';
      return;
    }
    try {
      this.serialAdapter?.dispose();
      this.serialAdapter = new WebSerialControllerAdapter(this.hub, {
        protocol: this.serialProtocol,
      });
      await this.serialAdapter.requestAndConnect();
      this.serialStatusDot.dataset.state = 'connected';
      this.serialStatusText.textContent = `Connected (${this.serialProtocol})`;
    } catch (err) {
      this.serialStatusDot.dataset.state = 'unsupported';
      this.serialStatusText.textContent = (err as Error).message.slice(0, 32);
    }
  }
}
