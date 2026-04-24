/**
 * Image Cropper — pan/zoom crop tool for cover images.
 * Shows image in a modal with a crop region matching the target aspect ratio.
 * Exports cropped result as a blob for upload.
 *
 * Features:
 *  - Scroll-to-zoom (centered on cursor)
 *  - Drag to pan
 *  - Corner handles to resize image
 *  - Image adjustment sliders (brightness, contrast, etc.)
 */

class ImageCropper {
    constructor() {
        this._build();
        this._bindEvents();
        this.resolve = null;
        this.img = null;
        this.scale = 1;
        this.minScale = 0.01;
        this.maxScale = 10;
        this.offsetX = 0;
        this.offsetY = 0;
        this.dragging = false;
        this.dragStart = { x: 0, y: 0 };
        this.resizing = false;
        this.resizeHandle = null;
        this.resizeStart = null;
        this.aspectRatio = 2 / 3;
        // Image adjustments
        this.adjustments = { brightness: 100, contrast: 100, saturate: 100, shadows: 0, blackPoint: 0 };
    }

    _build() {
        this.overlay = document.createElement('div');
        this.overlay.className = 'crop-overlay';
        this.overlay.innerHTML = `
            <div class="crop-modal">
                <div class="crop-header">
                    <h3>Crop & Position Image</h3>
                    <div class="crop-header-right">
                        <span class="crop-hint">Scroll to zoom · Drag to pan · Drag corners to resize</span>
                        <button class="crop-close" title="Cancel">&times;</button>
                    </div>
                </div>
                <div class="crop-body">
                    <div class="crop-viewport">
                        <canvas class="crop-canvas"></canvas>
                        <div class="crop-region"></div>
                    </div>
                </div>
                <div class="crop-adjustments">
                    <div class="crop-adj-row">
                        <label>Brightness</label>
                        <input type="range" class="crop-adj-brightness" min="0" max="200" value="100">
                        <span class="crop-adj-val" data-for="brightness">100</span>
                    </div>
                    <div class="crop-adj-row">
                        <label>Contrast</label>
                        <input type="range" class="crop-adj-contrast" min="0" max="200" value="100">
                        <span class="crop-adj-val" data-for="contrast">100</span>
                    </div>
                    <div class="crop-adj-row">
                        <label>Saturation</label>
                        <input type="range" class="crop-adj-saturate" min="0" max="200" value="100">
                        <span class="crop-adj-val" data-for="saturate">100</span>
                    </div>
                    <div class="crop-adj-row">
                        <label>Shadows</label>
                        <input type="range" class="crop-adj-shadows" min="-100" max="100" value="0">
                        <span class="crop-adj-val" data-for="shadows">0</span>
                    </div>
                    <div class="crop-adj-row">
                        <label>Black Point</label>
                        <input type="range" class="crop-adj-blackpoint" min="0" max="100" value="0">
                        <span class="crop-adj-val" data-for="blackpoint">0</span>
                    </div>
                    <button class="btn btn-ghost btn-sm crop-adj-reset">Reset</button>
                </div>
                <div class="crop-toolbar">
                    <div class="crop-zoom-controls">
                        <button class="btn btn-icon crop-zoom-out" title="Zoom out">&minus;</button>
                        <input type="range" class="crop-zoom-slider" min="1" max="1000" value="100">
                        <button class="btn btn-icon crop-zoom-in" title="Zoom in">+</button>
                        <span class="crop-zoom-label">100%</span>
                        <button class="btn btn-secondary crop-fit" title="Fit image">Fit</button>
                        <button class="btn btn-secondary crop-fill" title="Fill crop area">Fill</button>
                    </div>
                    <div class="crop-actions">
                        <select class="input crop-target-select">
                            <option value="front">Front Cover</option>
                            <option value="back">Back Cover</option>
                            <option value="spine">Spine Only</option>
                            <option value="wrap">Full Wrap (with spine)</option>
                            <option value="wrap_no_spine">Full Wrap (without spine)</option>
                        </select>
                        <button class="btn btn-ghost crop-cancel">Cancel</button>
                        <button class="btn btn-primary crop-apply">Apply Crop</button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(this.overlay);
        this.overlay.hidden = true;

        this.canvas = this.overlay.querySelector('.crop-canvas');
        this.ctx = this.canvas.getContext('2d');
        this.viewport = this.overlay.querySelector('.crop-viewport');
        this.region = this.overlay.querySelector('.crop-region');
        this.slider = this.overlay.querySelector('.crop-zoom-slider');
        this.zoomLabel = this.overlay.querySelector('.crop-zoom-label');
        this.targetSelect = this.overlay.querySelector('.crop-target-select');
    }

    _bindEvents() {
        const vp = this.viewport;

        // Mousedown — check for corner handle hit first, then pan drag
        vp.addEventListener('mousedown', e => {
            if (e.button !== 0) return;
            e.preventDefault();

            const rect = this.canvas.getBoundingClientRect();
            const mx = e.clientX - rect.left;
            const my = e.clientY - rect.top;

            // Check corner handles
            const handle = this._hitHandle(mx, my);
            if (handle) {
                this.resizing = true;
                this.resizeHandle = handle;
                this.resizeStart = {
                    mx: e.clientX, my: e.clientY,
                    scale: this.scale,
                    offsetX: this.offsetX, offsetY: this.offsetY,
                };
                vp.style.cursor = handle.cursor;
                return;
            }

            // Pan drag
            this.dragging = true;
            this.dragStart = { x: e.clientX - this.offsetX, y: e.clientY - this.offsetY };
            vp.style.cursor = 'grabbing';
        });

        window.addEventListener('mousemove', e => {
            if (this.resizing && this.resizeStart) {
                this._handleResize(e);
                return;
            }
            if (this.dragging) {
                this.offsetX = e.clientX - this.dragStart.x;
                this.offsetY = e.clientY - this.dragStart.y;
                this._draw();
                return;
            }

            // Update cursor on hover over handles
            if (!this.dragging && !this.resizing && this.overlay.hidden === false) {
                const rect = this.canvas.getBoundingClientRect();
                const mx = e.clientX - rect.left;
                const my = e.clientY - rect.top;
                if (mx >= 0 && my >= 0 && mx <= rect.width && my <= rect.height) {
                    const handle = this._hitHandle(mx, my);
                    vp.style.cursor = handle ? handle.cursor : 'grab';
                }
            }
        });

        window.addEventListener('mouseup', () => {
            if (this.resizing) {
                this.resizing = false;
                this.resizeHandle = null;
                this.resizeStart = null;
            }
            this.dragging = false;
            if (this.viewport) this.viewport.style.cursor = 'grab';
        });

        // Scroll zoom — centered on cursor, proportional to scroll amount
        vp.addEventListener('wheel', e => {
            e.preventDefault();
            // Normalize deltaY: trackpads send small values (~1-4), mice send larger (~100)
            let delta = e.deltaY;
            if (e.deltaMode === 1) delta *= 16;   // line mode
            // Clamp to avoid huge jumps; scale proportionally
            delta = Math.max(-60, Math.min(60, delta));
            const factor = 1 - delta * 0.002;     // ~0.88–1.12 range, smooth
            const newScale = Math.max(this.minScale, Math.min(this.maxScale, this.scale * factor));
            if (newScale === this.scale) return;

            // Zoom centered on cursor
            const rect = this.canvas.getBoundingClientRect();
            const mx = e.clientX - rect.left;
            const my = e.clientY - rect.top;

            this.offsetX = mx - (mx - this.offsetX) * (newScale / this.scale);
            this.offsetY = my - (my - this.offsetY) * (newScale / this.scale);
            this.scale = newScale;

            this._syncSlider();
            this._draw();
        }, { passive: false });

        // Slider
        this.slider.addEventListener('input', () => {
            const newScale = parseInt(this.slider.value) / 100;
            this._zoomToCenter(newScale);
        });

        // Zoom buttons
        this.overlay.querySelector('.crop-zoom-out').addEventListener('click', () => {
            this._zoomToCenter(this.scale * 0.9);
        });
        this.overlay.querySelector('.crop-zoom-in').addEventListener('click', () => {
            this._zoomToCenter(this.scale * 1.1);
        });
        this.overlay.querySelector('.crop-fit').addEventListener('click', () => this._fitImage());
        this.overlay.querySelector('.crop-fill').addEventListener('click', () => this._fillCrop());

        // Apply / Cancel
        this.overlay.querySelector('.crop-apply').addEventListener('click', () => this._apply());
        this.overlay.querySelector('.crop-cancel').addEventListener('click', () => this._cancel());
        this.overlay.querySelector('.crop-close').addEventListener('click', () => this._cancel());

        // Target select changes aspect ratio
        this.targetSelect.addEventListener('change', () => this._updateRegion());

        // Image adjustment sliders
        const adjMap = [
            { sel: '.crop-adj-brightness', prop: 'brightness' },
            { sel: '.crop-adj-contrast', prop: 'contrast' },
            { sel: '.crop-adj-saturate', prop: 'saturate' },
            { sel: '.crop-adj-shadows', prop: 'shadows' },
            { sel: '.crop-adj-blackpoint', prop: 'blackPoint' },
        ];
        adjMap.forEach(({ sel, prop }) => {
            const slider = this.overlay.querySelector(sel);
            slider.addEventListener('input', () => {
                this.adjustments[prop] = parseFloat(slider.value);
                const valEl = slider.nextElementSibling;
                if (valEl) valEl.textContent = slider.value;
                this._draw();
            });
        });

        this.overlay.querySelector('.crop-adj-reset').addEventListener('click', () => {
            this.adjustments = { brightness: 100, contrast: 100, saturate: 100, shadows: 0, blackPoint: 0 };
            this.overlay.querySelector('.crop-adj-brightness').value = 100;
            this.overlay.querySelector('.crop-adj-contrast').value = 100;
            this.overlay.querySelector('.crop-adj-saturate').value = 100;
            this.overlay.querySelector('.crop-adj-shadows').value = 0;
            this.overlay.querySelector('.crop-adj-blackpoint').value = 0;
            this.overlay.querySelectorAll('.crop-adj-val').forEach(el => {
                el.textContent = el.dataset.for === 'shadows' || el.dataset.for === 'blackpoint' ? '0' : '100';
            });
            this._draw();
        });
    }

    // ─── Corner handle hit detection ────────────────────────

    _getHandles() {
        if (!this.img) return [];
        const iw = this.img.width * this.scale;
        const ih = this.img.height * this.scale;
        const x = this.offsetX;
        const y = this.offsetY;
        return [
            { id: 'tl', x: x,      y: y,      cursor: 'nwse-resize' },
            { id: 'tr', x: x + iw, y: y,      cursor: 'nesw-resize' },
            { id: 'bl', x: x,      y: y + ih, cursor: 'nesw-resize' },
            { id: 'br', x: x + iw, y: y + ih, cursor: 'nwse-resize' },
        ];
    }

    _getVisibleHandles() {
        // Clamp handles to canvas edges so they're always visible/draggable
        const cw = this.canvas.width;
        const ch = this.canvas.height;
        const margin = 14;
        return this._getHandles().map(h => ({
            ...h,
            vx: Math.max(margin, Math.min(cw - margin, h.x)),
            vy: Math.max(margin, Math.min(ch - margin, h.y)),
        }));
    }

    _hitHandle(mx, my) {
        const r = 16; // hit radius
        for (const h of this._getVisibleHandles()) {
            if (Math.abs(mx - h.vx) < r && Math.abs(my - h.vy) < r) return h;
        }
        return null;
    }

    _handleResize(e) {
        const rs = this.resizeStart;
        const dx = e.clientX - rs.mx;
        const dy = e.clientY - rs.my;
        const handle = this.resizeHandle.id;

        // Determine the scale change from drag distance
        // Use the diagonal distance for proportional scaling
        let scaleDelta;
        if (handle === 'br') scaleDelta = (dx + dy) / 2;
        else if (handle === 'bl') scaleDelta = (-dx + dy) / 2;
        else if (handle === 'tr') scaleDelta = (dx - dy) / 2;
        else scaleDelta = (-dx - dy) / 2;

        const sensitivity = 0.003; // pixels of drag per unit scale change
        const newScale = Math.max(this.minScale, Math.min(this.maxScale,
            rs.scale * (1 + scaleDelta * sensitivity)));

        // Anchor the opposite corner in place
        const iw = this.img.width;
        const ih = this.img.height;

        if (handle === 'tl') {
            // Anchor bottom-right
            const anchorX = rs.offsetX + iw * rs.scale;
            const anchorY = rs.offsetY + ih * rs.scale;
            this.offsetX = anchorX - iw * newScale;
            this.offsetY = anchorY - ih * newScale;
        } else if (handle === 'tr') {
            // Anchor bottom-left
            const anchorY = rs.offsetY + ih * rs.scale;
            this.offsetX = rs.offsetX;
            this.offsetY = anchorY - ih * newScale;
        } else if (handle === 'bl') {
            // Anchor top-right
            const anchorX = rs.offsetX + iw * rs.scale;
            this.offsetX = anchorX - iw * newScale;
            this.offsetY = rs.offsetY;
        } else {
            // br — anchor top-left
            this.offsetX = rs.offsetX;
            this.offsetY = rs.offsetY;
        }

        this.scale = newScale;
        this._syncSlider();
        this._draw();
    }

    // ─── Zoom helpers ───────────────────────────────────────

    _syncSlider() {
        this.slider.value = Math.round(this.scale * 100);
        this.zoomLabel.textContent = Math.round(this.scale * 100) + '%';
    }

    _zoomToCenter(newScale) {
        newScale = Math.max(this.minScale, Math.min(this.maxScale, newScale));
        // Zoom centered on crop region center
        const cr = this.cropRegion;
        const cx = cr.x + cr.w / 2;
        const cy = cr.y + cr.h / 2;
        this.offsetX = cx - (cx - this.offsetX) * (newScale / this.scale);
        this.offsetY = cy - (cy - this.offsetY) * (newScale / this.scale);
        this.scale = newScale;
        this._syncSlider();
        this._draw();
    }

    // ─── Public API ─────────────────────────────────────────

    /**
     * Open the cropper with an image.
     * @param {HTMLImageElement|string} imgOrUrl
     * @param {Object} opts - { target, spread }
     * @returns {Promise<{blob, target, adjustments}|null>}
     */
    open(imgOrUrl, opts = {}) {
        return new Promise((resolve) => {
            this.resolve = resolve;
            this.overlay.hidden = false;

            const target = opts.target || 'front';
            this.targetSelect.value = target;
            this.spread = opts.spread || null;

            // Reset adjustments
            this.adjustments = { brightness: 100, contrast: 100, saturate: 100, shadows: 0, blackPoint: 0 };
            this.overlay.querySelector('.crop-adj-brightness').value = 100;
            this.overlay.querySelector('.crop-adj-contrast').value = 100;
            this.overlay.querySelector('.crop-adj-saturate').value = 100;
            this.overlay.querySelector('.crop-adj-shadows').value = 0;
            this.overlay.querySelector('.crop-adj-blackpoint').value = 0;
            this.overlay.querySelectorAll('.crop-adj-val').forEach(el => {
                el.textContent = el.dataset.for === 'shadows' || el.dataset.for === 'blackpoint' ? '0' : '100';
            });

            if (typeof imgOrUrl === 'string') {
                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => { this.img = img; this._init(); };
                img.onerror = () => { this._cancel(); };
                img.src = imgOrUrl;
            } else {
                this.img = imgOrUrl;
                this._init();
            }
        });
    }

    _init() {
        const maxW = Math.min(window.innerWidth - 80, 900);
        const maxH = Math.min(window.innerHeight - 200, 700);
        this.viewport.style.width = maxW + 'px';
        this.viewport.style.height = maxH + 'px';
        this.canvas.width = maxW;
        this.canvas.height = maxH;

        this._updateRegion();
        this._fillCrop();
    }

    _getAspectRatio() {
        if (this.spread) {
            const target = this.targetSelect.value;
            const s = this.spread;
            if (target === 'wrap' || target === 'wrap_no_spine') {
                return s.spread_width / s.spread_height;
            }
            if (target === 'spine') {
                return s.spine_width / s.spread_height;
            }
            // front/back: match actual slot dimensions on canvas
            const slotW = (target === 'front')
                ? s.spread_width - s.front_cover_x
                : s.spine_x;
            return slotW / s.spread_height;
        }
        return 2 / 3;
    }

    _updateRegion() {
        const ar = this._getAspectRatio();
        const vw = this.canvas.width;
        const vh = this.canvas.height;

        let rw, rh;
        if (ar > vw / vh) {
            rw = vw * 0.7;
            rh = rw / ar;
        } else {
            rh = vh * 0.7;
            rw = rh * ar;
        }

        this.cropRegion = {
            x: (vw - rw) / 2,
            y: (vh - rh) / 2,
            w: rw,
            h: rh,
        };

        this.region.style.left = this.cropRegion.x + 'px';
        this.region.style.top = this.cropRegion.y + 'px';
        this.region.style.width = this.cropRegion.w + 'px';
        this.region.style.height = this.cropRegion.h + 'px';

        this._draw();
    }

    _fitImage() {
        if (!this.img) return;
        const vw = this.canvas.width;
        const vh = this.canvas.height;
        const s = Math.min(vw / this.img.width, vh / this.img.height);
        this.scale = s;
        this.offsetX = (vw - this.img.width * s) / 2;
        this.offsetY = (vh - this.img.height * s) / 2;
        this._syncSlider();
        this._draw();
    }

    _fillCrop() {
        if (!this.img) return;
        const cr = this.cropRegion;
        const s = Math.max(cr.w / this.img.width, cr.h / this.img.height);
        this.scale = s;
        this.offsetX = cr.x + (cr.w - this.img.width * s) / 2;
        this.offsetY = cr.y + (cr.h - this.img.height * s) / 2;
        this._syncSlider();
        this._draw();
    }

    // ─── Rendering ──────────────────────────────────────────

    _draw() {
        const ctx = this.ctx;
        const w = this.canvas.width;
        const h = this.canvas.height;
        const cr = this.cropRegion;

        ctx.clearRect(0, 0, w, h);

        // Dark background
        ctx.fillStyle = '#0a0e14';
        ctx.fillRect(0, 0, w, h);

        // Draw image with adjustments
        if (this.img) {
            ctx.save();
            const adj = this.adjustments;
            const filters = [];
            if (adj.brightness !== 100) filters.push(`brightness(${adj.brightness}%)`);
            if (adj.contrast !== 100) filters.push(`contrast(${adj.contrast}%)`);
            if (adj.saturate !== 100) filters.push(`saturate(${adj.saturate}%)`);
            if (adj.shadows !== 0) filters.push(`brightness(${100 + adj.shadows * 0.15}%)`);
            if (filters.length > 0) ctx.filter = filters.join(' ');

            const iw = this.img.width * this.scale;
            const ih = this.img.height * this.scale;
            ctx.drawImage(this.img, this.offsetX, this.offsetY, iw, ih);
            ctx.filter = 'none';

            // Black point overlay
            if (adj.blackPoint > 0) {
                ctx.globalAlpha = adj.blackPoint / 200;
                ctx.fillStyle = '#000000';
                ctx.fillRect(this.offsetX, this.offsetY, iw, ih);
                ctx.globalAlpha = 1;
            }
            ctx.restore();
        }

        // Darken outside crop region
        ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
        ctx.fillRect(0, 0, w, cr.y);
        ctx.fillRect(0, cr.y + cr.h, w, h - cr.y - cr.h);
        ctx.fillRect(0, cr.y, cr.x, cr.h);
        ctx.fillRect(cr.x + cr.w, cr.y, w - cr.x - cr.w, cr.h);

        // Crop border
        ctx.strokeStyle = 'rgba(212, 175, 55, 0.8)';
        ctx.lineWidth = 2;
        ctx.strokeRect(cr.x, cr.y, cr.w, cr.h);

        // Corner handles (drawn on top of overlay so always visible)
        if (this.img) {
            this._drawHandles(ctx);
        }

        // Rule of thirds
        ctx.strokeStyle = 'rgba(212, 175, 55, 0.2)';
        ctx.lineWidth = 1;
        for (let i = 1; i < 3; i++) {
            const x = cr.x + (cr.w * i / 3);
            const y = cr.y + (cr.h * i / 3);
            ctx.beginPath();
            ctx.moveTo(x, cr.y); ctx.lineTo(x, cr.y + cr.h);
            ctx.stroke();
            ctx.beginPath();
            ctx.moveTo(cr.x, y); ctx.lineTo(cr.x + cr.w, y);
            ctx.stroke();
        }

        // ─── Safety / Trim / Wrap Guides ─────────────────────
        if (this.spread) {
            this._drawSpreadGuides(ctx, cr);
        }
    }

    _drawSpreadGuides(ctx, cr) {
        const s = this.spread;
        const target = this.targetSelect.value;
        const bleed = s.bleed;
        const safety = s.safety_margin;
        const wrap = s.wrap || 0;

        // Physical dimensions matching actual slot area on canvas
        let physW, physH;
        if (target === 'wrap' || target === 'wrap_no_spine') {
            physW = s.spread_width;
            physH = s.spread_height;
        } else if (target === 'spine') {
            physW = s.spine_width;
            physH = s.spread_height;
        } else if (target === 'front') {
            physW = s.spread_width - s.front_cover_x;
            physH = s.spread_height;
        } else {
            // back
            physW = s.spine_x;
            physH = s.spread_height;
        }

        const scaleX = cr.w / physW;
        const scaleY = cr.h / physH;

        // Helper: draw a dashed rect inside the crop region
        const drawGuideRect = (insetL, insetT, insetR, insetB, color, lineWidth, dash) => {
            const x = cr.x + insetL * scaleX;
            const y = cr.y + insetT * scaleY;
            const w = cr.w - (insetL + insetR) * scaleX;
            const h = cr.h - (insetT + insetB) * scaleY;
            ctx.save();
            ctx.strokeStyle = color;
            ctx.lineWidth = lineWidth;
            if (dash) ctx.setLineDash(dash);
            ctx.strokeRect(x, y, w, h);
            ctx.setLineDash([]);
            ctx.restore();
        };

        const drawLabel = (text, x, y, color) => {
            ctx.save();
            ctx.fillStyle = color;
            ctx.font = '10px Inter, system-ui, sans-serif';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.fillText(text, x, y);
            ctx.restore();
        };

        // Helper: fill a strip
        const fillStrip = (x, y, w, h, color) => {
            ctx.save();
            ctx.fillStyle = color;
            ctx.fillRect(x, y, w, h);
            ctx.restore();
        };

        if (target === 'front' || target === 'back') {
            // Front: left edge = spine fold (no bleed/wrap), right/top/bottom have wrap+bleed
            // Back: right edge = spine fold (no bleed/wrap), left/top/bottom have wrap+bleed
            const isFront = target === 'front';
            const edgeOuter = wrap + bleed; // total margin on outer/top/bottom edges
            const topEdge = bleed + wrap;   // distance from top of physH to trim top
            const bottomEdge = bleed + wrap;
            const outerEdge = wrap + bleed; // distance from outer edge to trim
            // Spine side has no bleed/wrap

            // Insets from crop edges to trim boundary
            const trimInsetL = isFront ? 0 : outerEdge;
            const trimInsetR = isFront ? outerEdge : 0;
            const trimInsetT = topEdge;
            const trimInsetB = bottomEdge;

            // ── Bleed tint (outermost edge) ──
            const bleedColor = 'rgba(255,80,80,0.15)';
            // Top bleed strip
            fillStrip(cr.x, cr.y, cr.w, bleed * scaleY, bleedColor);
            // Bottom bleed strip
            fillStrip(cr.x, cr.y + cr.h - bleed * scaleY, cr.w, bleed * scaleY, bleedColor);
            // Outer side bleed strip (right for front, left for back)
            if (isFront) {
                fillStrip(cr.x + cr.w - bleed * scaleX, cr.y + bleed * scaleY,
                    bleed * scaleX, cr.h - 2 * bleed * scaleY, bleedColor);
            } else {
                fillStrip(cr.x, cr.y + bleed * scaleY,
                    bleed * scaleX, cr.h - 2 * bleed * scaleY, bleedColor);
            }

            // ── Wrap tint (between bleed and trim, if hardcover) ──
            if (wrap > 0) {
                const wrapColor = 'rgba(120,120,255,0.12)';
                // Top wrap strip (below bleed)
                fillStrip(cr.x, cr.y + bleed * scaleY, cr.w, wrap * scaleY, wrapColor);
                // Bottom wrap strip (above bleed)
                fillStrip(cr.x, cr.y + cr.h - (bleed + wrap) * scaleY, cr.w, wrap * scaleY, wrapColor);
                // Outer side wrap strip
                if (isFront) {
                    fillStrip(cr.x + cr.w - (bleed + wrap) * scaleX, cr.y + (bleed + wrap) * scaleY,
                        wrap * scaleX, cr.h - 2 * (bleed + wrap) * scaleY, wrapColor);
                } else {
                    fillStrip(cr.x + bleed * scaleX, cr.y + (bleed + wrap) * scaleY,
                        wrap * scaleX, cr.h - 2 * (bleed + wrap) * scaleY, wrapColor);
                }

                // Wrap labels
                const wrapLabelColor = 'rgba(120,120,255,0.55)';
                if (isFront) {
                    drawLabel('WRAP', cr.x + cr.w - (bleed + wrap * 0.8) * scaleX, cr.y + (bleed + 2) * scaleY + 3, wrapLabelColor);
                } else {
                    drawLabel('WRAP', cr.x + (bleed + 2) * scaleX, cr.y + (bleed + 2) * scaleY + 3, wrapLabelColor);
                }
            }

            // ── Trim line ──
            drawGuideRect(trimInsetL, trimInsetT, trimInsetR, trimInsetB,
                'rgba(0,220,220,0.7)', 1.5, [6, 3]);
            drawLabel('TRIM', cr.x + trimInsetL * scaleX + 3, cr.y + trimInsetT * scaleY + 3, 'rgba(0,220,220,0.6)');

            // ── Safety margin ──
            drawGuideRect(trimInsetL + safety, trimInsetT + safety, trimInsetR + safety, trimInsetB + safety,
                'rgba(255,80,120,0.6)', 1, [4, 3]);
            drawLabel('SAFETY', cr.x + (trimInsetL + safety) * scaleX + 3, cr.y + (trimInsetT + safety) * scaleY + 3, 'rgba(255,80,120,0.5)');

            // ── Spine edge indicator ──
            ctx.save();
            ctx.strokeStyle = 'rgba(180,120,255,0.6)';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([5, 3]);
            const spineEdgeX = isFront ? cr.x : cr.x + cr.w;
            ctx.beginPath();
            ctx.moveTo(spineEdgeX, cr.y + trimInsetT * scaleY);
            ctx.lineTo(spineEdgeX, cr.y + cr.h - trimInsetB * scaleY);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();
            // Spine label
            if (isFront) {
                ctx.save();
                ctx.fillStyle = 'rgba(180,120,255,0.5)';
                ctx.font = '10px Inter, system-ui, sans-serif';
                ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
                ctx.fillText('SPINE \u2192', cr.x + 3, cr.y + cr.h / 2);
                ctx.restore();
            } else {
                ctx.save();
                ctx.fillStyle = 'rgba(180,120,255,0.5)';
                ctx.font = '10px Inter, system-ui, sans-serif';
                ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
                ctx.fillText('\u2190 SPINE', cr.x + cr.w - 3, cr.y + cr.h / 2);
                ctx.restore();
            }

            // ── Variance warning zone (0.125" along spine fold) ──
            const varianceW = 0.125;
            ctx.save();
            ctx.fillStyle = 'rgba(255,165,0,0.12)';
            if (isFront) {
                ctx.fillRect(cr.x, cr.y + trimInsetT * scaleY, varianceW * scaleX, (physH - trimInsetT - trimInsetB) * scaleY);
            } else {
                ctx.fillRect(cr.x + cr.w - varianceW * scaleX, cr.y + trimInsetT * scaleY, varianceW * scaleX, (physH - trimInsetT - trimInsetB) * scaleY);
            }
            ctx.restore();

        } else if (target === 'wrap' || target === 'wrap_no_spine') {
            // Full spread: bleed around outside, spine in center
            // Outer trim (bleed inset)
            drawGuideRect(bleed, bleed + wrap, bleed, bleed + wrap,
                'rgba(0,220,220,0.7)', 1.5, [6, 3]);

            // Spine lines
            const spineL = s.spine_x;
            const spineR = spineL + s.spine_width;
            ctx.save();
            ctx.strokeStyle = 'rgba(180,120,255,0.7)';
            ctx.lineWidth = 1.5;
            ctx.setLineDash([5, 3]);
            const slx = cr.x + spineL * scaleX;
            const srx = cr.x + spineR * scaleX;
            ctx.beginPath();
            ctx.moveTo(slx, cr.y); ctx.lineTo(slx, cr.y + cr.h);
            ctx.moveTo(srx, cr.y); ctx.lineTo(srx, cr.y + cr.h);
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();

            // Safety on back cover
            const backSafeL = bleed + safety;
            const backSafeT = bleed + wrap + safety;
            drawGuideRect(backSafeL, backSafeT, physW - s.spine_x + safety, backSafeT,
                'rgba(255,80,120,0.5)', 1, [4, 3]);

            // Safety on front cover
            const frontSafeR = bleed + safety;
            drawGuideRect(s.front_cover_x + safety, backSafeT, frontSafeR, backSafeT,
                'rgba(255,80,120,0.5)', 1, [4, 3]);

            // Bleed tint
            ctx.save();
            ctx.fillStyle = 'rgba(255,80,80,0.12)';
            const bx = bleed * scaleX;
            const by = (bleed + wrap) * scaleY;
            ctx.fillRect(cr.x, cr.y, cr.w, by);
            ctx.fillRect(cr.x, cr.y + cr.h - by, cr.w, by);
            ctx.fillRect(cr.x, cr.y + by, bx, cr.h - 2 * by);
            ctx.fillRect(cr.x + cr.w - bx, cr.y + by, bx, cr.h - 2 * by);
            ctx.restore();

            // Wrap tint (if hardcover)
            if (wrap > 0) {
                const wrapColor = 'rgba(120,120,255,0.12)';
                // Top wrap strip (below bleed)
                fillStrip(cr.x + bx, cr.y + bleed * scaleY, cr.w - 2 * bx, wrap * scaleY, wrapColor);
                // Bottom wrap strip (above bleed)
                fillStrip(cr.x + bx, cr.y + cr.h - (bleed + wrap) * scaleY, cr.w - 2 * bx, wrap * scaleY, wrapColor);

                drawLabel('WRAP', cr.x + cr.w / 2 - 15, cr.y + bleed * scaleY + 3, 'rgba(120,120,255,0.55)');
            }

            drawLabel('BACK', cr.x + (bleed + safety) * scaleX + 3, cr.y + (bleed + wrap + safety) * scaleY + 3, 'rgba(0,220,220,0.5)');
            drawLabel('FRONT', cr.x + (s.front_cover_x + safety) * scaleX + 3, cr.y + (bleed + wrap + safety) * scaleY + 3, 'rgba(0,220,220,0.5)');
            drawLabel('SPINE', cr.x + (spineL + 0.02) * scaleX, cr.y + cr.h / 2, 'rgba(180,120,255,0.5)');

        } else if (target === 'spine') {
            // Spine: just show text safety zone
            const textMargin = 0.125;
            drawGuideRect(textMargin, bleed + wrap, textMargin, bleed + wrap,
                'rgba(255,200,50,0.6)', 1, [4, 3]);
            drawLabel('TEXT SAFE', cr.x + textMargin * scaleX + 3, cr.y + (bleed + wrap) * scaleY + 3, 'rgba(255,200,50,0.5)');
        }
    }

    _drawHandles(ctx) {
        const handles = this._getVisibleHandles();
        const size = 8;
        ctx.fillStyle = 'rgba(212, 175, 55, 0.95)';
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.7)';
        ctx.lineWidth = 2;
        for (const h of handles) {
            ctx.beginPath();
            ctx.rect(h.vx - size, h.vy - size, size * 2, size * 2);
            ctx.fill();
            ctx.stroke();
        }
    }

    // ─── Apply / Cancel ─────────────────────────────────────

    _apply() {
        if (!this.img || !this.cropRegion) return;
        const cr = this.cropRegion;

        const sx = (cr.x - this.offsetX) / this.scale;
        const sy = (cr.y - this.offsetY) / this.scale;
        const sw = cr.w / this.scale;
        const sh = cr.h / this.scale;

        const target = this.targetSelect.value;
        const minW = (target === 'wrap' || target === 'wrap_no_spine') ? 4000
                   : target === 'spine' ? 600 : 1800;
        const outputW = Math.max(Math.round(sw), minW);
        const outputH = Math.round(outputW * (cr.h / cr.w));

        const outCanvas = document.createElement('canvas');
        outCanvas.width = outputW;
        outCanvas.height = outputH;
        const outCtx = outCanvas.getContext('2d');

        // Apply adjustments to exported image
        const adj = this.adjustments;
        const filters = [];
        if (adj.brightness !== 100) filters.push(`brightness(${adj.brightness}%)`);
        if (adj.contrast !== 100) filters.push(`contrast(${adj.contrast}%)`);
        if (adj.saturate !== 100) filters.push(`saturate(${adj.saturate}%)`);
        if (adj.shadows !== 0) filters.push(`brightness(${100 + adj.shadows * 0.15}%)`);
        if (filters.length > 0) outCtx.filter = filters.join(' ');

        outCtx.drawImage(this.img, sx, sy, sw, sh, 0, 0, outputW, outputH);
        outCtx.filter = 'none';

        if (adj.blackPoint > 0) {
            outCtx.globalAlpha = adj.blackPoint / 200;
            outCtx.fillStyle = '#000000';
            outCtx.fillRect(0, 0, outputW, outputH);
            outCtx.globalAlpha = 1;
        }

        outCanvas.toBlob((blob) => {
            this.overlay.hidden = true;
            if (this.resolve) {
                this.resolve({
                    blob,
                    target: this.targetSelect.value,
                    adjustments: { ...this.adjustments },
                });
            }
        }, 'image/jpeg', 0.95);
    }

    _cancel() {
        this.overlay.hidden = true;
        if (this.resolve) this.resolve(null);
    }
}
