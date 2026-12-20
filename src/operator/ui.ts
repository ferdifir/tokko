import type { QualityPreference } from '../runtime/performance';
import type { QualityTier } from '../config/types';
import type { CameraConfig, CameraShotId, Product, ResolvedOffer, StoreConfig, StoreInfoTopic } from '../config/types';
import { formatIDR, resolveAssetUrl } from '../config/assets';
import { usableProductImage } from '../commerce/approval';
import type { BasketView } from '../commerce/basket';
import type { StoreInfoAnswer } from '../commerce/catalog';

export interface UiCallbacks {
  onShot: (id: CameraShotId, manual: boolean) => void;
  onAutoToggle: () => void;
  onSoundToggle: () => void;
  onPauseToggle: () => void;
  onQualityToggle: () => void;
  onDiagnosticsExport: () => void;
  onVisitor: () => void;
  onLike: () => void;
  onGift: () => void;
  onPromo: () => void;
  onPhone: () => void;
  onDelivery: () => void;
  onInfo: () => void;
  onComment: (q: string) => void;
  onWsToggle: () => void;
  onForceSku: (sku: string) => void;
  onSkip: () => void;
  onClearQueue: () => void;
  onPanic: () => void;
  onTakeover: () => void;
  onReviewPrice: () => void;
  onPin: (sku: string | null) => void;
  onReportSave: () => void;
  onReportExport: (format: 'json' | 'csv') => void;
  onReportReset: () => void;
  onAiEnable: (endpoint: string, token: string, cap: number) => boolean;
  onAiDisable: () => void;
}

function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Elemen UI #${id} tidak ditemukan`);
  return node as T;
}

export class OperatorUi {
  readonly stage: HTMLElement;
  readonly world: HTMLElement;
  private panelOpen = false;
  private uiTimer = 0;
  private noticeTimer = 0;
  private readonly directorActivity = el<HTMLParagraphElement>('directorActivity');
  private readonly likePulse = el<HTMLSpanElement>('likePulse');
  private readonly notice = el<HTMLDivElement>('interactionNotice');
  private readonly skuSelect = el<HTMLSelectElement>('skuSelect');
  private readonly demoControls = el<HTMLDivElement>('demoControls');
  private readonly aiSetup = el<HTMLDetailsElement>('aiSetup');
  private readonly aiState = el<HTMLSpanElement>('aiState');
  private readonly aiError = el<HTMLParagraphElement>('aiError');
  private readonly aiForm = el<HTMLFormElement>('aiForm');
  private readonly aiOffBtn = el<HTMLButtonElement>('aiOffBtn');
  private readonly linkDetails = el<HTMLDivElement>('linkDetails');
  private readonly linkLog = el<HTMLPreElement>('linkLog');
  private readonly linkLogLines: string[] = [];
  private readonly shotLabel = el<HTMLSpanElement>('shotLabel');
  private readonly caption = el<HTMLDivElement>('caption');
  private readonly speakerEl = el<HTMLDivElement>('speaker');
  private readonly lineEl = el<HTMLDivElement>('line');
  private readonly product = el<HTMLDivElement>('product');
  private readonly commerceCard = el<HTMLElement>('commerceCard');
  private readonly photoPlaceholder = el<HTMLElement>('photoPlaceholder');
  private readonly productImage = el<HTMLImageElement>('productImage');
  private readonly productName = el<HTMLElement>('productName');
  private readonly packEl = el<HTMLElement>('pack');
  private readonly priceEl = el<HTMLElement>('price');
  private readonly storeInfoEl = el<HTMLElement>('storeInfo');
  private readonly menuPanel = el<HTMLDivElement>('menuPanel');
  private readonly menuBtn = el<HTMLButtonElement>('menuBtn');
  private readonly autoBtn = el<HTMLButtonElement>('autoBtn');
  private readonly soundBtn = el<HTMLButtonElement>('soundBtn');
  private readonly pauseBtn = el<HTMLButtonElement>('pauseBtn');
  private readonly qualityBtn = el<HTMLButtonElement>('qualityBtn');
  private readonly wsBtn = el<HTMLButtonElement>('wsBtn');
  private readonly linkStatus = el<HTMLDivElement>('linkStatus');
  private readonly cameraButtons = el<HTMLDivElement>('cameraButtons');
  private readonly commentInput = el<HTMLInputElement>('commentInput');
  private readonly controls = el<HTMLDivElement>('controls');
  private readonly startHint = el<HTMLDivElement>('startHint');
  private readonly loadEl = el<HTMLDivElement>('load');
  private readonly listeners = new AbortController();
  private fallbackIndex = 0;
  private readonly errorEl = el<HTMLDivElement>('error');
  private readonly statusEl = el<HTMLDivElement>('status');

  /** Optional catalog lookup for multi-item offer lines (filled by Runtime). */
  productLookup: Map<string, Product> | null = null;

  constructor(
    private readonly store: StoreConfig,
    private readonly callbacks: UiCallbacks,
  ) {
    this.stage = el<HTMLElement>('stage');
    this.world = el<HTMLElement>('world');
    this.applyStoreInfoCard(store.storeInfo);
    for (const cam of store.cameras) this.addCameraButton(cam);
    this.wire();
  }

  private applyStoreInfoCard(info: StoreConfig['storeInfo']): void {
    const parts = info.address.split(',').map((s) => s.trim()).filter(Boolean);
    const head = parts[0] ?? info.address;
    const rest = parts.slice(1);
    const addrEl = this.storeInfoEl.querySelector('.infoAddr');
    const descEl = this.storeInfoEl.querySelector('.infoDesc');
    const timeEl = this.storeInfoEl.querySelector('.infoTime');
    const phoneEl = this.storeInfoEl.querySelector('.infoPhone');
    if (addrEl) addrEl.textContent = head;
    if (descEl) {
      descEl.textContent = '';
      rest.forEach((line, i) => {
        if (i > 0) descEl.appendChild(document.createElement('br'));
        descEl.appendChild(document.createTextNode(line));
      });
    }
    if (timeEl) {
      timeEl.textContent = '';
      const m = info.hoursDisplay.match(/^(.*?)(\d.*)$/);
      if (m) {
        timeEl.appendChild(document.createTextNode(m[1]!.trim() + ' '));
        timeEl.appendChild(document.createElement('br'));
        timeEl.appendChild(document.createTextNode(m[2]!));
      } else {
        timeEl.textContent = info.hoursDisplay;
      }
    }
    if (phoneEl) phoneEl.textContent = info.contact;
  }

  private addCameraButton(cam: CameraConfig): void {
    const labels: Record<string, string> = {
      wide: 'Wide', cctv: 'CCTV', cashier: 'Kasir', shelf: 'Rak', door: 'Pintu',
      storage: 'Gudang', product: 'Produk', dialogue: 'Dialog',
    };
    const b = document.createElement('button');
    b.textContent = labels[cam.id] ?? cam.id;
    b.type = 'button';
    b.dataset.shot = cam.id;
    b.addEventListener('click', () => this.callbacks.onShot(cam.id, true));
    this.cameraButtons.appendChild(b);
  }

  private wire(): void {
    this.menuBtn.onclick = () => this.togglePanel();
    this.autoBtn.onclick = () => {
      this.callbacks.onAutoToggle();
      this.closePanel();
    };
    this.soundBtn.onclick = () => {
      this.callbacks.onSoundToggle();
      this.showControls();
    };
    this.pauseBtn.onclick = () => this.callbacks.onPauseToggle();
    this.qualityBtn.onclick = () => this.callbacks.onQualityToggle();
    el<HTMLButtonElement>('diagnosticsDownloadBtn').onclick = () => this.callbacks.onDiagnosticsExport();
    el<HTMLButtonElement>('fallbackReload').onclick = () => window.location.reload();
    el<HTMLButtonElement>('fullBtn').onclick = async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await this.stage.requestFullscreen();
      } catch {
        this.linkStatus.textContent = 'Fullscreen tidak didukung browser ini.';
      }
    };
    el<HTMLButtonElement>('cleanBtn').onclick = () => {
      document.body.classList.add('clean');
      this.panelOpen = false;
      this.closePanel();
    };
    el<HTMLButtonElement>('visitorBtn').onclick = () => {
      this.closePanel();
      this.callbacks.onVisitor();
    };
    el<HTMLButtonElement>('demoLikeBtn').onclick = () => {
      this.closePanel();
      this.callbacks.onLike();
    };
    el<HTMLButtonElement>('demoGiftBtn').onclick = () => {
      this.closePanel();
      this.callbacks.onGift();
    };
    el<HTMLButtonElement>('promoBtn').onclick = () => {
      this.closePanel();
      this.callbacks.onPromo();
    };
    el<HTMLButtonElement>('infoBtn').onclick = () => {
      this.closePanel();
      this.callbacks.onInfo();
    };
    el<HTMLButtonElement>('phoneBtn').onclick = () => {
      this.closePanel();
      this.callbacks.onPhone();
    };
    el<HTMLButtonElement>('deliveryBtn').onclick = () => {
      this.closePanel();
      this.callbacks.onDelivery();
    };
    this.wsBtn.onclick = () => this.callbacks.onWsToggle();
    el<HTMLButtonElement>('forceSkuBtn').onclick = () => {
      this.closePanel();
      this.callbacks.onForceSku(this.skuSelect.value);
    };
    el<HTMLButtonElement>('skipBtn').onclick = () => this.callbacks.onSkip();
    el<HTMLButtonElement>('clearQueueBtn').onclick = () => this.callbacks.onClearQueue();
    el<HTMLButtonElement>('panicBtn').onclick = () => {
      this.closePanel();
      this.controls.classList.add('hide');
      this.callbacks.onPanic();
    };
    el<HTMLButtonElement>('takeoverBtn').onclick = () => {
      this.closePanel();
      document.body.classList.add('clean');
      this.callbacks.onTakeover();
    };
    el<HTMLButtonElement>('priceReviewBtn').onclick = () => {
      if (window.confirm('Sudah meninjau harga, tanggal berlaku, dan foto pada katalog ini?')) this.callbacks.onReviewPrice();
    };
    el<HTMLButtonElement>('pinBtn').onclick = () => {
      if (window.confirm('SKU yang dipilih sudah dipin secara manual di fitur belanja LIVE?')) this.callbacks.onPin(this.skuSelect.value);
    };
    el<HTMLButtonElement>('unpinBtn').onclick = () => this.callbacks.onPin(null);
    el<HTMLButtonElement>('reportSaveBtn').onclick = () => {
      if (window.confirm('Ubah penyimpanan laporan agregat di perangkat ini?')) this.callbacks.onReportSave();
    };
    el<HTMLButtonElement>('reportJsonBtn').onclick = () => {
      if (window.confirm('Unduh laporan agregat sebagai JSON?')) this.callbacks.onReportExport('json');
    };
    el<HTMLButtonElement>('reportCsvBtn').onclick = () => {
      if (window.confirm('Unduh laporan agregat sebagai CSV?')) this.callbacks.onReportExport('csv');
    };
    el<HTMLButtonElement>('reportResetBtn').onclick = () => {
      if (window.confirm('Hapus laporan agregat sesi dan arsip perangkat?')) this.callbacks.onReportReset();
    };
    this.aiSetup.addEventListener('toggle', () => {
      if (!this.aiSetup.open) {
        el<HTMLInputElement>('aiToken').value = '';
        this.setAiError('');
      }
    });
    this.aiForm.onsubmit = (event) => {
      event.preventDefault();
      const token = el<HTMLInputElement>('aiToken');
      const enabled = this.callbacks.onAiEnable(
        el<HTMLInputElement>('aiUrl').value, token.value, el<HTMLInputElement>('aiLimit').valueAsNumber,
      );
      token.value = '';
      if (enabled) {
        this.aiForm.reset();
        this.closePanel();
      }
    };
    this.aiOffBtn.onclick = () => this.callbacks.onAiDisable();
    el<HTMLFormElement>('commentBox').onsubmit = (e) => {
      e.preventDefault();
      const q = this.commentInput.value.trim();
      if (q) {
        this.closePanel();
        this.callbacks.onComment(q);
        this.commentInput.value = '';
      }
    };
    this.world.addEventListener('pointerdown', () => {
      if (document.body.classList.contains('clean')) document.body.classList.remove('clean');
      this.showControls();
      if (this.panelOpen) this.closePanel();
    });
    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, select, button')) return;
      if (e.key === ' ') {
        e.preventDefault();
        this.showControls();
      }
      const i = Number(e.key) - 1;
      const ids = this.store.cameras.map((c) => c.id);
      if (i >= 0 && i < ids.length) this.callbacks.onShot(ids[i]!, true);
    }, { signal: this.listeners.signal });
  }

  setShotLabel(shot: CameraShotId, directed = false): void {
    const meta: Record<string, { num: string; name: string }> = {
      wide: { num: '01', name: 'WIDE' }, cctv: { num: '02', name: 'CCTV' },
      cashier: { num: '03', name: 'KASIR' }, shelf: { num: '04', name: 'ETALASE' },
      door: { num: '05', name: 'PINTU' }, storage: { num: '06', name: 'GUDANG' },
      product: { num: '07', name: 'PRODUK' }, dialogue: { num: '08', name: 'DIALOG' },
    };
    const m = meta[shot] ?? { num: '01', name: 'WIDE' };
    this.shotLabel.textContent = directed ? 'CAM · TRACKING' : `CAM ${m.num} · ${m.name}`;
    document.querySelectorAll<HTMLElement>('[data-shot]').forEach((e) => e.classList.toggle('active', !directed && e.dataset.shot === shot));
  }

  showCaption(speaker: string, text: string): void {
    this.speakerEl.textContent = speaker;
    this.lineEl.textContent = text;
    this.caption.classList.add('visible');
  }

  hideCaption(): void {
    this.caption.classList.remove('visible');
  }

  showProduct(product: Product, offer: ResolvedOffer | null | undefined, confirmed: boolean): void {
    const image = usableProductImage(product);
    this.productImage.hidden = !image;
    this.photoPlaceholder.hidden = !!image;
    if (image) this.productImage.src = resolveAssetUrl(image);
    else this.productImage.removeAttribute('src');
    this.productImage.alt = `Foto referensi ${product.name}`;
    this.productName.textContent = product.name;
    this.packEl.textContent = product.pack;
    this.priceEl.textContent = formatIDR(product.priceIDR);
    const items = offer?.items ?? [];
    const totalEl = this.product.querySelector('.productTotal');
    const moreEl = this.product.querySelector('.productMore');
    const multi = items.length > 1 || items.some((i) => i.quantity > 1);
    if (totalEl instanceof HTMLElement) {
      totalEl.textContent = multi ? `Total ${formatIDR(offer!.totalIDR)}${offer?.remainderIDR !== undefined ? ` · sisa ${formatIDR(offer.remainderIDR)}` : ''}` : '';
      totalEl.style.display = multi ? '' : 'none';
    }
    const baseLabel = this.product.querySelector('.productBaseLabel');
    if (baseLabel instanceof HTMLElement) {
      baseLabel.hidden = confirmed;
      baseLabel.textContent = product.priceIDR === product.sourcePriceIDR ? 'Harga referensi pricelist' : 'Harga referensi';
    }
    if (moreEl instanceof HTMLElement) {
      const extra = items.length - 1;
      const lines = extra > 0
        ? items.slice(1).map((i) => {
          const p = this.productLookup?.get(i.skuId);
          return `${i.quantity > 1 ? `${i.quantity}× ` : ''}${p ? `${p.name} ${p.pack}` : i.skuId} ${formatIDR(i.priceIDR)}`;
        })
        : [];
      moreEl.textContent = lines.join(' · ');
      moreEl.style.display = lines.length ? '' : 'none';
    }
    this.product.classList.add('visible');
  }

  showCommerce(title: string, message: string, basket?: BasketView, confirmed = false): void {
    el<HTMLElement>('commerceTitle').textContent = title;
    el<HTMLElement>('commerceMessage').textContent = message;
    const list = el<HTMLUListElement>('basketItems');
    list.replaceChildren();
    for (const { product, quantity } of basket?.items ?? []) {
      const line = document.createElement('li');
      line.textContent = `${quantity} × ${product.name} ${product.pack} · ${formatIDR(product.priceIDR * quantity)}`;
      list.append(line);
    }
    list.hidden = list.childElementCount === 0;
    const subtotal = el<HTMLElement>('basketSubtotal');
    subtotal.hidden = !basket;
    subtotal.textContent = basket
      ? `Subtotal${confirmed ? '' : ' referensi'} ${formatIDR(basket.subtotal)}` : '';
    this.commerceCard.hidden = false;
  }

  clearCommerce(): void {
    this.commerceCard.hidden = true;
    el<HTMLUListElement>('basketItems').replaceChildren();
  }

  setCommerceSettings(price: string, canReview: boolean, pin: string, canPin: boolean, pinned: boolean): void {
    el<HTMLElement>('priceReviewStatus').textContent = price;
    el<HTMLButtonElement>('priceReviewBtn').disabled = !canReview;
    el<HTMLElement>('pinStatus').textContent = pin;
    el<HTMLButtonElement>('pinBtn').disabled = !canPin;
    el<HTMLButtonElement>('unpinBtn').disabled = !pinned;
  }

  setReportSummary(summary: string, saved: boolean): void {
    el<HTMLElement>('reportSummary').textContent = summary;
    el<HTMLButtonElement>('reportSaveBtn').textContent = saved ? 'Hapus arsip perangkat' : 'Simpan agregat di perangkat';
  }

  setCommerceStatus(text: string): void {
    el<HTMLElement>('commerceOperatorStatus').textContent = text;
  }

  downloadReport(content: string, format: 'json' | 'csv', filename = 'tokko-laporan'): void {
    const url = URL.createObjectURL(new Blob([content], { type: format === 'json' ? 'application/json' : 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filename}.${format}`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  clearProduct(): void {
    this.product.classList.remove('visible');
  }

  showStoreInfo(_answer: StoreInfoAnswer, topic: StoreInfoTopic): void {
    this.clearProduct();
    this.storeInfoEl.dataset.topic = topic;
    this.storeInfoEl.classList.add('visible');
  }

  clearStoreInfo(): void {
    this.storeInfoEl.classList.remove('visible');
  }

  showControls(): void {
    this.controls.classList.remove('hide');
    window.clearTimeout(this.uiTimer);
    this.uiTimer = window.setTimeout(() => {
      if (!this.panelOpen) this.controls.classList.add('hide');
    }, 4500);
  }

  closePanel(): void {
    this.panelOpen = false;
    this.menuPanel.hidden = true;
    this.aiSetup.open = false;
    el<HTMLInputElement>('aiToken').value = '';
    this.menuBtn.setAttribute('aria-expanded', 'false');
    this.showControls();
  }

  togglePanel(): void {
    if (this.panelOpen) {
      this.closePanel();
      return;
    }
    this.panelOpen = true;
    this.menuPanel.hidden = false;
    this.menuBtn.setAttribute('aria-expanded', String(this.panelOpen));
    this.showControls();
  }

  setAutoUi(auto: boolean): void {
    this.autoBtn.classList.toggle('active', auto);
    this.autoBtn.textContent = auto ? 'AUTO' : 'MANUAL';
  }

  setSoundUi(on: boolean): void {
    this.soundBtn.textContent = on ? 'Suara aktif' : 'Suara mati';
    this.soundBtn.classList.toggle('active', on);
  }

  setPausedUi(paused: boolean): void {
    this.pauseBtn.textContent = paused ? 'Lanjut scene' : 'Jeda scene';
  }

  setQualityUi(preference: QualityPreference, tier: QualityTier): void {
    const label = { low: 'Ringan', medium: 'Sedang', high: 'Tinggi' }[tier];
    this.qualityBtn.textContent = preference === 'auto' ? `Grafis: Otomatis (${label})` : `Grafis: ${label}`;
  }

  setDiagnostics(message: string): void {
    el<HTMLElement>('diagnosticsStatus').textContent = message;
  }

  setWsUi(enabled: boolean): void {
    this.wsBtn.textContent = enabled ? 'LinkTok: putuskan' : 'LinkTok: hubungkan';
    this.demoControls.hidden = enabled;
  }

  setLinkDetails(text: string): void {
    this.linkDetails.textContent = text;
  }

  appendLinkLog(level: 'info' | 'warn', message: string): void {
    const stamp = new Date().toLocaleTimeString('id-ID', { hour12: false });
    this.linkLogLines.push(`${stamp} ${level === 'warn' ? '!' : '-'} ${message}`);
    if (this.linkLogLines.length > 40) this.linkLogLines.shift();
    this.linkLog.textContent = this.linkLogLines.join('\n');
    this.linkLog.scrollTop = this.linkLog.scrollHeight;
  }

  setAiError(message: string): void {
    this.aiError.textContent = message;
    this.aiError.hidden = !message;
  }

  setAiUi(enabled: boolean, text: string): void {
    this.aiState.textContent = `· ${text}`;
    this.aiForm.hidden = enabled;
    this.aiOffBtn.hidden = !enabled;
  }

  setProducts(products: Product[]): void {
    for (const product of products) {
      this.skuSelect.add(new Option(`${product.name} · ${product.pack}`, product.id));
    }
  }

  setDirectorActivity(message: string): void {
    this.directorActivity.textContent = message;
    this.directorActivity.hidden = !message;
  }

  showAudiencePulse(kind: 'like' | 'gift'): void {
    this.likePulse.textContent = kind === 'like' ? '♥' : '🎁';
    this.likePulse.getAnimations().forEach((animation) => animation.cancel());
    this.likePulse.animate([
      { opacity: 0, transform: 'translateY(12px) scale(.75)' },
      { opacity: 1, transform: 'translateY(0) scale(1.15)', offset: .24 },
      { opacity: 0, transform: 'translateY(-65px) scale(1)', offset: 1 },
    ], { duration: 1250, easing: 'ease-out' });
  }

  showNotice(text: string): void {
    this.notice.textContent = text;
    this.notice.hidden = false;
    window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => this.clearNotice(), 2500);
  }

  clearNotice(): void {
    window.clearTimeout(this.noticeTimer);
    this.notice.hidden = true;
    this.notice.textContent = '';
  }

  setStatusText(text: string): void {
    this.linkStatus.textContent = text;
  }

  setDemoStatus(text: string): void {
    const last = this.statusEl.lastChild;
    if (last) last.textContent = text;
  }

  hideLoad(): void {
    this.loadEl.style.display = 'none';
  }

  fadeStartHint(): void {
    this.startHint.style.opacity = '0';
  }

  showFallback(message: string): void {
    this.hideLoad();
    this.closePanel();
    this.errorEl.style.display = 'grid';
    el<HTMLElement>('fallbackMessage').textContent = message;
    const products = [...(this.productLookup?.values() ?? [])].filter((product) => product.available !== false);
    const next = el<HTMLButtonElement>('fallbackNext');
    const render = (): void => {
      const product = products[this.fallbackIndex];
      const image = el<HTMLImageElement>('fallbackPhoto');
      const path = product && usableProductImage(product);
      image.hidden = !path;
      if (path) image.src = resolveAssetUrl(path);
      else image.removeAttribute('src');
      image.alt = product?.name ?? '';
      el<HTMLElement>('fallbackProduct').textContent = product
        ? `${product.name} · ${product.pack} · Harga referensi ${formatIDR(product.priceIDR)}` : '';
    };
    next.hidden = products.length < 2;
    next.onclick = () => {
      this.fallbackIndex = (this.fallbackIndex + 1) % products.length;
      render();
    };
    this.fallbackIndex = 0;
    el<HTMLElement>('fallbackStore').textContent = `${this.store.storeInfo.address} · ${this.store.storeInfo.hoursDisplay}`;
    el<HTMLElement>('fallbackCatalog').hidden = false;
    render();
  }

  hideFallback(): void {
    this.errorEl.style.display = 'none';
    el<HTMLImageElement>('fallbackPhoto').removeAttribute('src');
    el<HTMLButtonElement>('fallbackNext').onclick = null;
  }

  hidePanel(): void {
    this.panelOpen = false;
    this.menuPanel.hidden = true;
  }

  dispose(): void {
    this.listeners.abort();
    window.clearTimeout(this.uiTimer);
    this.clearNotice();
  }
}
