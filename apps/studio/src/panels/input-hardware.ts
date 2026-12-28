import {
  BrokenithmWebSocketAdapter, HID_CONTROLLER_PROFILES,
  WebHidControllerAdapter, WebSerialControllerAdapter, WebUsbControllerAdapter,
  type InputHub, type SerialProtocolMode,
} from '@muniplay/player';
import { t, type I18nKey, type StudioLocale } from '../i18n/index.js';
import type { StudioState, StudioStore } from '../store.js';
import { createButton, createSelect, setButtonLabel } from '../ui/primitives.js';

type ConnectionState = 'idle' | 'connecting' | 'connected' | 'disconnecting' | 'disconnected' | 'failed' | 'cancelled' | 'lost';
const STATUS_KEYS: Record<ConnectionState, I18nKey> = {
  idle: 'inpStatusDisconnected',
  connecting: 'inpStatusConnecting',
  connected: 'inpStatusConnected',
  disconnecting: 'inpStatusDisconnecting',
  disconnected: 'inpStatusDisconnected',
  failed: 'inpStatusFailed',
  cancelled: 'inpStatusCancelled',
  lost: 'inpStatusLost',
};

interface Connection {
  connect(): Promise<boolean>;
  disconnect(): Promise<void>;
  dispose(): void;
}

interface ConnectionCard {
  title: HTMLElement;
  titleKey: I18nKey;
  message: HTMLElement;
  action: HTMLButtonElement;
  supported: boolean;
  field?: HTMLInputElement | HTMLSelectElement;
  state: ConnectionState;
  connection: Connection | null;
  error?: string;
}

const DEFAULT_URL = 'ws://localhost:1606';

export class InputHardware {
  readonly element = document.createElement('details');
  readonly heading = document.createElement('summary');
  readonly diagnostics = document.createElement('details');
  private readonly diagnosticsTitle = document.createElement('summary');
  private readonly monitor = document.createElement('div');
  private readonly errorDetails = document.createElement('div');
  private readonly check = document.createElement('div');
  private readonly checkHint = document.createElement('div');
  private readonly groundLabel = document.createElement('span');
  private readonly airLabel = document.createElement('span');
  private readonly airLamp = document.createElement('span');
  private readonly lamps: DOMTokenList[] = [];
  private readonly airLampClasses = this.airLamp.classList;
  private readonly wsUrl = document.createElement('input');
  private readonly hidProfile;
  private readonly serialMode;
  private readonly wsCard: ConnectionCard;
  private readonly hidCard: ConnectionCard;
  private readonly usbCard: ConnectionCard;
  private readonly serialCard: ConnectionCard;
  private readonly cards: ConnectionCard[];
  private locale: StudioLocale;
  private hub: InputHub | null = null;
  private ws: BrokenithmWebSocketAdapter | null = null;
  private groundMask = 0;
  private airMask = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private visible = false;

  constructor(private readonly store: StudioStore, diagnosticsControls: HTMLElement) {
    this.locale = store.getState().locale;
    this.element.className = 'panel-section hardware-input';
    this.element.append(this.heading);

    this.wsUrl.type = 'text';
    this.wsUrl.className = 'text-input mono';
    this.wsUrl.dataset.testid = 'brokenithm-url-input';
    this.wsUrl.placeholder = DEFAULT_URL;
    this.wsUrl.addEventListener('change', () => this.store.setBrokenithmUrl(this.wsUrl.value.trim() || DEFAULT_URL));
    this.wsCard = this.makeCard('inpWsTitle', 'WebSocket', 'brokenithm-connect-btn',
      typeof WebSocket !== 'undefined', () => this.toggleBrokenithm(), this.wsUrl);

    this.hidProfile = createSelect({
      label: '', options: [], value: 'tasoller' as 'tasoller' | 'yuancon' | 'generic', onChange: () => {},
    });
    this.hidCard = this.makeCard('inpHidTitle', 'HID', 'webhid-connect-btn', 'hid' in navigator, () => {
      void this.toggle(this.hidCard, (hub, onDisconnect) => {
        const adapter = new WebHidControllerAdapter(hub, {
          profile: HID_CONTROLLER_PROFILES[this.hidProfile.selectEl.value as keyof typeof HID_CONTROLLER_PROFILES],
          onDisconnect,
        });
        return {
          connect: async () => !!await adapter.requestAndConnect(),
          disconnect: () => adapter.disconnect(), dispose: () => adapter.dispose(),
        };
      });
    }, this.hidProfile.selectEl);

    this.usbCard = this.makeCard('inpUsbTitle', 'USB Bulk', 'webusb-connect-btn', 'usb' in navigator, () => {
      void this.toggle(this.usbCard, (hub, onDisconnect) => {
        const adapter = new WebUsbControllerAdapter(hub, { onDisconnect });
        return {
          connect: async () => !!await adapter.requestAndConnect(),
          disconnect: () => adapter.disconnect(), dispose: () => adapter.dispose(),
        };
      });
    });

    this.serialMode = createSelect({
      label: '', value: 'sega-slider' as SerialProtocolMode,
      options: [{ value: 'sega-slider', label: 'SEGA Slider' }, { value: 'openithm', label: 'OpeNITHM' }],
      onChange: () => {},
    });
    this.serialCard = this.makeCard('inpSerialTitle', 'Serial', 'webserial-connect-btn', 'serial' in navigator, () => {
      void this.toggle(this.serialCard, (hub, onDisconnect) => {
        const adapter = new WebSerialControllerAdapter(hub, {
          protocol: this.serialMode.selectEl.value as SerialProtocolMode, onDisconnect,
        });
        return {
          connect: async () => !!await adapter.requestAndConnect(),
          disconnect: () => adapter.disconnect(), dispose: () => adapter.dispose(),
        };
      });
    }, this.serialMode.selectEl);
    this.cards = [this.wsCard, this.hidCard, this.usbCard, this.serialCard];

    this.check.className = 'controller-check';
    this.checkHint.className = 'ctrl-desc';
    const ground = document.createElement('div');
    ground.className = 'controller-lamps';
    ground.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 16; i++) {
      const lamp = document.createElement('span');
      lamp.className = 'controller-lamp';
      ground.append(lamp);
      this.lamps.push(lamp.classList);
    }
    this.airLamp.className = 'controller-lamp';
    this.airLamp.setAttribute('aria-hidden', 'true');
    this.check.append(this.checkHint, this.groundLabel, ground, this.airLabel, this.airLamp);
    this.monitor.className = 'verify-badge';
    this.errorDetails.className = 'ctrl-desc';
    this.diagnostics.className = 'setting-details';
    this.diagnostics.append(this.diagnosticsTitle, diagnosticsControls, this.monitor, this.errorDetails);
    this.element.append(this.check, this.diagnostics);

    this.element.addEventListener('toggle', () => this.syncDiagnostics());
    this.diagnostics.addEventListener('toggle', () => this.syncDiagnostics());
    this.applyLocale();
    this.sync(store.getState(), false);
  }

  attachInputHub(hub: InputHub): void {
    this.hub = hub;
  }

  sync(state: StudioState, visible: boolean): void {
    if (this.locale !== state.locale) {
      this.locale = state.locale;
      this.applyLocale();
    }
    if (document.activeElement !== this.wsUrl) this.wsUrl.value = state.brokenithmUrl;
    if (this.visible !== visible) {
      this.visible = visible;
      this.syncDiagnostics();
    }
  }

  updateLiveMonitor(groundMask: number, airMask: number): void {
    if (this.groundMask !== groundMask) {
      this.groundMask = groundMask;
      for (let i = 0; i < 16; i++) this.lamps[i].toggle('is-lit', (groundMask >>> (2 * i) & 3) !== 0);
    }
    if (this.airMask !== airMask) {
      this.airMask = airMask;
      this.airLampClasses.toggle('is-lit', airMask !== 0);
    }
  }

  dispose(): void {
    this.visible = false;
    this.syncDiagnostics();
    const ws = this.ws;
    this.ws = null;
    ws?.dispose();
    for (const card of this.cards) {
      const connection = card.connection;
      card.connection = null;
      if (card.state !== 'connecting') connection?.dispose();
    }
  }

  private makeCard(
    titleKey: I18nKey, transport: string, testId: string, supported: boolean,
    onClick: () => void, field?: HTMLInputElement | HTMLSelectElement,
  ): ConnectionCard {
    const element = document.createElement('div');
    element.className = 'controller-card';
    const heading = document.createElement('div');
    heading.className = 'controller-heading';
    const title = document.createElement('span');
    title.className = 'ctrl-label';
    const interfaceLabel = document.createElement('span');
    interfaceLabel.className = 'ctrl-desc';
    interfaceLabel.textContent = transport;
    heading.append(title, interfaceLabel);
    const message = document.createElement('div');
    message.className = 'ctrl-desc';
    message.setAttribute('role', 'status');
    message.dataset.testid = testId.replace('-btn', '-status');
    const action = createButton({ variant: 'ghost', testId, onClick });
    const controls = document.createElement('div');
    controls.className = 'controller-actions';
    if (field) controls.append(field);
    controls.append(action);
    element.append(heading, controls, message);
    this.element.append(element);
    return { title, titleKey, message, action, supported, field, state: 'idle', connection: null };
  }

  private applyLocale(): void {
    const loc = this.locale;
    this.heading.textContent = t(loc, 'inpSecHwTitle');
    this.diagnosticsTitle.textContent = t(loc, 'inpDiagnostics');
    this.wsUrl.setAttribute('aria-label', t(loc, 'inpWsAddress'));
    const hidProfile = this.hidProfile.selectEl.value || 'tasoller';
    this.hidProfile.setOptions([
      { value: 'tasoller', label: 'Tasoller' },
      { value: 'yuancon', label: t(loc, 'inpYuancon') },
      { value: 'generic', label: t(loc, 'inpHidProfileGeneric') },
    ]);
    this.hidProfile.selectEl.value = hidProfile;
    this.hidProfile.setCopy(t(loc, 'inpControllerModel'));
    this.serialMode.setCopy(t(loc, 'inpControllerModel'));
    this.checkHint.textContent = t(loc, 'inpVerifyController');
    this.groundLabel.textContent = t(loc, 'inpSlider');
    this.airLabel.textContent = 'AIR';
    for (const card of this.cards) {
      card.title.textContent = t(loc, card.titleKey);
      this.paintCard(card);
    }
    this.renderDiagnostics();
  }

  private paintCard(card: ConnectionCard): void {
    const state = card.state;
    const connected = state === 'connected';
    const pending = state === 'connecting' || state === 'disconnecting';
    card.action.disabled = !card.supported || pending;
    setButtonLabel(card.action, t(this.locale, connected ? 'inpDisconnectBtn' : 'inpConnectBtn'));
    card.action.setAttribute('aria-label', `${card.action.textContent} ${card.title.textContent}`);
    if (card.field) card.field.disabled = !card.supported || connected || pending;
    card.message.textContent = !card.supported ? t(this.locale, 'inpStatusUnavailable')
      : state === 'idle' ? ''
      : t(this.locale, state === 'failed' && card === this.wsCard ? 'inpWsFailed' : STATUS_KEYS[state]);
    card.message.hidden = !card.message.textContent;
    this.check.hidden = !this.cards.some(entry => entry.state === 'connected');
  }

  private setStatus(card: ConnectionCard, state: ConnectionState, error?: unknown): void {
    card.state = state;
    card.error = error instanceof Error ? error.message : error === undefined ? undefined : String(error);
    this.paintCard(card);
    this.renderDiagnostics();
  }

  private async toggle(card: ConnectionCard, create: (hub: InputHub, onDisconnect: () => void) => Connection): Promise<void> {
    if (!this.hub || card.action.disabled) return;
    if (card.connection) {
      const connection = card.connection;
      card.connection = null;
      this.setStatus(card, 'disconnecting');
      try {
        await connection.disconnect();
      } finally {
        connection.dispose();
        this.setStatus(card, 'disconnected');
      }
      return;
    }
    const connection = create(this.hub, () => {
      if (card.connection !== connection) return;
      card.connection = null;
      connection.dispose();
      this.setStatus(card, 'lost');
    });
    card.connection = connection;
    this.setStatus(card, 'connecting');
    let state: ConnectionState = 'cancelled';
    let failure: unknown;
    try {
      if (await connection.connect()) state = 'connected';
    } catch (error) {
      if (!(error instanceof DOMException && (error.name === 'NotFoundError' || error.name === 'AbortError'))) {
        state = 'failed';
        failure = error;
      }
    }
    if (card.connection !== connection) {
      connection.dispose();
      return;
    }
    if (state !== 'connected') {
      card.connection = null;
      connection.dispose();
    }
    this.setStatus(card, state, failure);
  }

  private toggleBrokenithm(): void {
    const card = this.wsCard;
    if (!this.hub || card.action.disabled) return;
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.dispose();
      this.setStatus(card, 'disconnected');
      return;
    }

    const url = this.wsUrl.value.trim() || DEFAULT_URL;
    this.store.setBrokenithmUrl(url);
    const ws = new BrokenithmWebSocketAdapter(this.hub, {
      url, reconnectMs: 0,
      onStatusChange: status => {
        if (this.ws !== ws) return;
        if (status !== 'disconnected') {
          this.setStatus(card, status);
        } else {
          this.ws = null;
          ws.dispose();
          this.setStatus(card, card.state === 'connected' ? 'lost' : 'failed');
        }
      },
    });
    this.ws = ws;
    try {
      ws.connect();
    } catch (error) {
      this.ws = null;
      ws.dispose();
      this.setStatus(card, 'failed', error);
    }
  }

  private syncDiagnostics(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    if (!this.visible || !this.element.open || !this.diagnostics.open) return;
    this.renderDiagnostics();
    this.timer = setInterval(() => this.renderDiagnostics(), 250);
  }

  private renderDiagnostics(): void {
    if (!this.visible || !this.element.open || !this.diagnostics.open) return;
    const hex = (this.groundMask >>> 0).toString(16).toUpperCase().padStart(8, '0');
    const air = (this.airMask & 0x3f).toString(2).padStart(6, '0');
    this.monitor.textContent = t(this.locale, 'inpMonitorFmt', { hex, air });
    this.errorDetails.textContent = this.cards.filter(card => card.error)
      .map(card => `${card.title.textContent} · ${card.error}`).join('\n');
    this.errorDetails.hidden = !this.errorDetails.textContent;
  }
}
