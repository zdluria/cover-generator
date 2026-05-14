/**
 * Cover spread canvas renderer.
 * Professional layout: Hebrew title top-third, proper spine sizing,
 * selectable ornaments, wrap area indicators, RTL support.
 */

const PHI = 1.618033988749895;

class CoverCanvas {
    constructor(canvasEl) {
        this.canvas = canvasEl;
        this.ctx = canvasEl.getContext('2d');
        this.spread = null;
        this.content = {};
        this.zoom = 1.0;
        this.dpi = 72;
        this.frontImage = null;
        this.backImage = null;
        this.spineImage = null;
        this.wrapImage = null;
        this.wrapNoSpineImage = null;
        this.showGuides = true;
        this.elements = [];
        this.formElements = [];
        this.interaction = null;
        // Per-slot image adjustments (including pan/zoom)
        this.frontImageAdj = { brightness: 100, contrast: 100, saturate: 100, shadows: 0, blackPoint: 0, panX: 0, panY: 0, imageZoom: 1 };
        this.backImageAdj = { brightness: 100, contrast: 100, saturate: 100, shadows: 0, blackPoint: 0, panX: 0, panY: 0, imageZoom: 1 };
        this.spineImageAdj = { brightness: 100, contrast: 100, saturate: 100, shadows: 0, blackPoint: 0, panX: 0, panY: 0, imageZoom: 1 };
        this.wrapImageAdj = { brightness: 100, contrast: 100, saturate: 100, shadows: 0, blackPoint: 0, panX: 0, panY: 0, imageZoom: 1 };
        this.wrapNoSpineImageAdj = { brightness: 100, contrast: 100, saturate: 100, shadows: 0, blackPoint: 0, panX: 0, panY: 0, imageZoom: 1 };
    }

    setSpread(s) { this.spread = s; this.resize(); this.draw(); }
    setContent(c) { this.content = c; this.draw(); }
    setFrontImage(img) { this.frontImage = img; this.draw(); }
    setBackImage(img) { this.backImage = img; this.draw(); }
    setSpineImage(img) { this.spineImage = img; this.draw(); }
    setWrapImage(img) { this.wrapImage = img; this.draw(); }
    setWrapNoSpineImage(img) { this.wrapNoSpineImage = img; this.draw(); }
    setElements(els) { this.elements = els; this.draw(); }
    setFormElements(els) { this.formElements = els; this.draw(); }
    setInteraction(interaction) { this.interaction = interaction; }

    setZoom(z) {
        this.zoom = Math.max(0.25, Math.min(3.0, z));
        this.resize(); this.draw();
        return this.zoom;
    }

    fitToContainer() {
        if (!this.spread) return this.zoom;
        const p = this.canvas.parentElement;
        const sw = this.spread.spread_width * this.dpi;
        const sh = this.spread.spread_height * this.dpi;
        this.zoom = Math.min((p.clientWidth - 48) / sw, (p.clientHeight - 48) / sh, 2.0);
        this.resize(); this.draw();
        return this.zoom;
    }

    resize() {
        if (!this.spread) return;
        const sw = this.spread.spread_width * this.dpi * this.zoom;
        const sh = this.spread.spread_height * this.dpi * this.zoom;
        const r = window.devicePixelRatio || 1;
        this.canvas.width = sw * r;
        this.canvas.height = sh * r;
        this.canvas.style.width = `${sw}px`;
        this.canvas.style.height = `${sh}px`;
        this.ctx.setTransform(r * this.zoom, 0, 0, r * this.zoom, 0, 0);
    }

    px(inches) { return inches * this.dpi; }

    draw() {
        if (!this.spread) return;
        const ctx = this.ctx;
        const s = this.spread;
        const sw = this.px(s.spread_width);
        const sh = this.px(s.spread_height);

        ctx.clearRect(0, 0, sw, sh);

        // Background
        ctx.fillStyle = this.content.bg_color || '#0e1526';
        ctx.fillRect(0, 0, sw, sh);

        const bleed = this.px(s.bleed);
        const wrap = this.px(s.wrap || 0);
        const trimW = this.px(s.trim_width);
        const trimH = this.px(s.trim_height);
        const spineW = this.px(s.spine_width);
        const safety = this.px(s.safety_margin);

        const backX = this.px(s.back_cover_x);
        const spineX = this.px(s.spine_x);
        const frontX = this.px(s.front_cover_x);
        const topTrim = bleed + wrap;
        const bottomTrim = topTrim + trimH;

        const textColor = this.content.text_color || '#d4af37';
        const accentColor = this.content.accent_color || textColor;
        const spineTextColor = this.content.spine_text_color || '#d4af37';
        const bgColor = this.content.bg_color || '#0e1526';
        const mutedColor = this._blendColor(textColor, bgColor, 0.7);
        const ornament = this.content.ornament || 'diamond-rule';

        // Per-field colors (fall back to global text/accent)
        const hebrewTitleColor = this.content.hebrew_title_color || accentColor;
        const titleColor = this.content.title_color || textColor;
        const subtitleColor = this.content.subtitle_color || mutedColor;
        const authorColor = this.content.author_color || textColor;
        const backTitleColor = this.content.back_title_color || textColor;
        const backTextColor = this.content.back_text_color || mutedColor;
        const backHebrewColor = this.content.back_hebrew_color || accentColor;

        // Cover images (aspect-ratio preserving cover-fit)
        // Full wrap (with spine) — covers entire spread
        if (this.wrapImage) { this._drawSlotImage(ctx, this.wrapImage, 0, 0, sw, sh, this.wrapImageAdj); }
        // Full wrap (without spine) — covers back + front but leaves spine area for spine color/image
        if (this.wrapNoSpineImage) {
            this._drawSlotImage(ctx, this.wrapNoSpineImage, 0, 0, spineX, sh, this.wrapNoSpineImageAdj);
            this._drawSlotImage(ctx, this.wrapNoSpineImage, frontX, 0, sw - frontX, sh, this.wrapNoSpineImageAdj);
        }
        // Individual back/front covers
        if (this.backImage) { this._drawSlotImage(ctx, this.backImage, 0, 0, spineX, sh, this.backImageAdj); }
        if (this.frontImage) { this._drawSlotImage(ctx, this.frontImage, frontX, 0, sw - frontX, sh, this.frontImageAdj); }

        // ─── Spine Band & Fill ────────────────────────────────
        // Skip spine color fill when a full-wrap-with-spine image covers the spine
        const spineColor = this.content.spine_color || '#0a0f1a';
        const wrapCoversSpine = !!this.wrapImage;

        if (!wrapCoversSpine) {
            const bandEnabled = this.content.spine_band_enabled;
            const bandLeft = bandEnabled ? this.px(this.content.spine_band_left || 0.5) : 0;
            const bandRight = bandEnabled ? this.px(this.content.spine_band_right || 0.5) : 0;
            const bandGradient = this.content.spine_band_gradient !== false;

            if (bandEnabled && (bandLeft > 0 || bandRight > 0)) {
                const bgColor = this.content.bg_color || '#0e1526';
                if (bandLeft > 0) {
                    if (bandGradient) {
                        const grad = ctx.createLinearGradient(spineX - bandLeft, 0, spineX, 0);
                        grad.addColorStop(0, bgColor);
                        grad.addColorStop(1, spineColor);
                        ctx.fillStyle = grad;
                    } else {
                        ctx.fillStyle = spineColor;
                    }
                    ctx.fillRect(spineX - bandLeft, 0, bandLeft, sh);
                }
                if (bandRight > 0) {
                    if (bandGradient) {
                        const grad = ctx.createLinearGradient(spineX + spineW, 0, spineX + spineW + bandRight, 0);
                        grad.addColorStop(0, spineColor);
                        grad.addColorStop(1, bgColor);
                        ctx.fillStyle = grad;
                    } else {
                        ctx.fillStyle = spineColor;
                    }
                    ctx.fillRect(spineX + spineW, 0, bandRight, sh);
                }
            }

            // Core spine fill
            ctx.fillStyle = spineColor;
            ctx.fillRect(spineX, 0, spineW, sh);

            // Spine image (rendered on top of spine fill)
            if (this.spineImage) {
                this._drawSlotImage(ctx, this.spineImage, spineX, 0, spineW, sh, this.spineImageAdj);
            }
        }

        if (!wrapCoversSpine) {
            ctx.strokeStyle = this._alpha(accentColor, 0.2);
            ctx.lineWidth = 0.3;
            ctx.beginPath();
            ctx.moveTo(spineX, topTrim); ctx.lineTo(spineX, bottomTrim);
            ctx.moveTo(spineX + spineW, topTrim); ctx.lineTo(spineX + spineW, bottomTrim);
            ctx.stroke();
        }

        // ─── Freeform images/shapes/fades draw below text (above slot images) ───
        if (this.elements && this.elements.length > 0) {
            const belowText = this.elements
                .filter(e => e.type === 'fade' || e.type === 'image' || e.type === 'shape')
                .sort((a, b) => a.zIndex - b.zIndex);
            for (const el of belowText) {
                if (!el.visible) continue;
                this.drawElement(ctx, el);
            }
        }

        // ─── Front cover border ─────────────────────────────
        if (!this.frontImage && !this.wrapImage && !this.wrapNoSpineImage) {
            this._decorativeBorder(ctx, frontX, topTrim, trimW, trimH, accentColor, safety * 0.4);
        }

        const frontCX = frontX + trimW / 2;
        const frontSafeL = frontX + safety;
        const frontSafeW = trimW - 2 * safety;
        const contentH = trimH - 2 * safety;
        const contentTop = topTrim + safety;

        // ─── Ornament ───────────────────────────────────────
        const ornY = contentTop + contentH * 0.28;
        const ornW = Math.min(frontSafeW * 0.4, this.px(2.2));
        this._drawOrnament(ctx, ornament, frontCX, ornY, ornW, accentColor);

        // ─── Author ornament (small, above author position) ──
        const authorText = this.content.author || '';
        const authorSize = (this.content.author_size || 13) * this.dpi / 72;
        if (authorText) {
            const authorY = bottomTrim - safety - authorSize * 2;
            const aOrnW = Math.min(frontSafeW * 0.18, this.px(0.9));
            this._drawOrnament(ctx, ornament, frontCX, authorY - authorSize * 1.2, aOrnW, mutedColor, 0.3);
        }

        // ─── Spine text (auto-sized, independent en/he controls) ──
        const spineWidthIn = s.spine_width;
        if (spineW > this.px(0.35)) {
            const autoTitlePt = this._calcSpineSize(spineWidthIn, 'title');
            const spineEngSize = (this.content.spine_size > 0 ? this.content.spine_size : autoTitlePt) * this.dpi / 72;
            const spineHebSize = ((this.content.spine_hebrew_size > 0 ? this.content.spine_hebrew_size : autoTitlePt) * 1.05) * this.dpi / 72;
            const spineCX = spineX + spineW / 2;
            const spineCY = topTrim + trimH / 2;

            const spineEngColor = spineTextColor;
            const spineHebColor = this.content.spine_hebrew_color || spineTextColor;
            const spineEngOpacity = this.content.spine_opacity != null ? this.content.spine_opacity : 1;
            const spineHebOpacity = this.content.spine_hebrew_opacity != null ? this.content.spine_hebrew_opacity : 1;
            const spineEngWeight = this.content.spine_weight || 400;
            const spineEngItalic = this.content.spine_italic ? 'italic ' : '';
            const spineHebWeight = this.content.spine_hebrew_weight || 700;
            const spineHebItalic = this.content.spine_hebrew_italic ? 'italic ' : '';

            // Shared offset moves everything; per-language offsets are additive
            const spineOffX = (this.content.spine_offset_x || 0) * this.dpi / 72;
            const spineOffY = (this.content.spine_offset_y || 0) * this.dpi / 72;
            // Per-language offsets (in rotated coordinate space: X=along spine, Y=across)
            const engOffX = (this.content.spine_eng_offset_x || 0) * this.dpi / 72;
            const engOffY = (this.content.spine_eng_offset_y || 0) * this.dpi / 72;
            const hebOffX = (this.content.spine_heb_offset_x || 0) * this.dpi / 72;
            const hebOffY = (this.content.spine_heb_offset_y || 0) * this.dpi / 72;

            ctx.save();
            ctx.translate(spineCX + spineOffY, spineCY + spineOffX);
            ctx.rotate(-Math.PI / 2);

            const spineLangMode = this.content.spine_lang_mode || 'auto';
            let spineText = this.content.spine_text || '';
            let spineHebrew = this.content.spine_hebrew || '';
            if (spineLangMode === 'english_only') spineHebrew = '';
            else if (spineLangMode === 'hebrew_only') spineText = '';

            // Tracking (letter spacing) — pt → px, applied as gap between glyphs.
            // Separator gets no tracking (single glyph).
            const spineEngLs = (this.content.spine_letterspacing || 0) * this.dpi / 72;
            const spineHebLs = (this.content.spine_hebrew_letterspacing || 0) * this.dpi / 72;
            const measureTracked = (str, ls) => {
                if (!str) return 0;
                const chars = [...str];
                let w = 0;
                for (const ch of chars) w += ctx.measureText(ch).width;
                return w + ls * Math.max(0, chars.length - 1);
            };
            // Draws chars left-to-right starting at xStart. For RTL scripts pass
            // a pre-reversed string (visual order); we explicitly use ltr here so
            // the browser doesn't bidi-reorder our manual placement.
            const drawTracked = (str, xStart, y, ls) => {
                if (!str) return 0;
                const chars = [...str];
                let x = xStart;
                for (let i = 0; i < chars.length; i++) {
                    ctx.fillText(chars[i], x, y);
                    x += ctx.measureText(chars[i]).width + (i < chars.length - 1 ? ls : 0);
                }
                return x - xStart;
            };

            // Em-box centering for the canvas preview — robust for any font/text
            // pair (the canvas's native 'middle' baseline always centers the
            // rendered glyphs on the rotation origin). The PDF generator uses
            // probe-based optical centering via PIL for typographic correctness;
            // the proof-mode alignment ticks below show the per-language probe
            // offsets so the user can see and nudge cross-script alignment.
            ctx.textBaseline = 'middle';

            const spineEngFont = this.content.spine_font || '"EB Garamond", Georgia, serif';
            const spineHebFont = this.content.spine_hebrew_font || '"Frank Ruhl Libre", serif';

            if (spineText && spineHebrew) {
                // Separator config
                const sepMap = { bullet: '\u2022', dash: '\u2014', dot: '\u00B7', pipe: '|', diamond: '\u25C6', star: '\u2726', fleur: '\u269B', none: '' };
                const sepChar = sepMap[this.content.spine_separator || 'bullet'] ?? '\u2022';
                const gapPx = (this.content.spine_separator_gap != null ? this.content.spine_separator_gap : 10) * this.dpi / 72;
                const sepFontSize = ((this.content.spine_separator_size || 9)) * this.dpi / 72;

                // Measure widths for composite layout (with tracking)
                ctx.font = `${spineEngItalic}${spineEngWeight} ${spineEngSize}px ${spineEngFont}`;
                const engTw = measureTracked(spineText, spineEngLs);

                let sepTw = 0;
                if (sepChar) {
                    ctx.font = `400 ${sepFontSize}px ${spineEngFont}`;
                    sepTw = ctx.measureText(sepChar).width + gapPx * 2;
                } else {
                    sepTw = gapPx; // just gap, no symbol
                }

                // Hebrew rendered manually char-by-char in visual order (reversed),
                // so we measure on the same reversed string to keep widths in sync.
                ctx.font = `${spineHebItalic}${spineHebWeight} ${spineHebSize}px ${spineHebFont}`;
                const hebVisual = [...spineHebrew].reverse().join('');
                const hebTw = measureTracked(hebVisual, spineHebLs);

                const totalW = engTw + sepTw + hebTw;
                let x = -totalW / 2;

                // Draw English (textBaseline='middle' centers em-box on y=0;
                // per-language offset nudges across the spine)
                ctx.globalAlpha = spineEngOpacity;
                ctx.fillStyle = spineEngColor;
                ctx.font = `${spineEngItalic}${spineEngWeight} ${spineEngSize}px ${spineEngFont}`;
                ctx.textAlign = 'left';
                ctx.direction = 'ltr';
                drawTracked(spineText, x + engOffX, engOffY, spineEngLs);

                if (sepChar) {
                    ctx.font = `400 ${sepFontSize}px ${spineEngFont}`;
                    ctx.fillText(sepChar, x + engTw + gapPx, 0);
                }

                ctx.globalAlpha = spineHebOpacity;
                ctx.fillStyle = spineHebColor;
                ctx.font = `${spineHebItalic}${spineHebWeight} ${spineHebSize}px ${spineHebFont}`;
                drawTracked(hebVisual, x + engTw + sepTw + hebOffX, hebOffY, spineHebLs);
                ctx.globalAlpha = 1;

                this._spineLayout = {
                    spineCX, spineCY, spineX, spineW, topTrim, bottomTrim,
                    spineOffX, spineOffY,
                    eng: { off: engOffY },
                    heb: { off: hebOffY },
                };
            } else if (spineText) {
                ctx.globalAlpha = spineEngOpacity;
                ctx.fillStyle = spineEngColor;
                ctx.font = `${spineEngItalic}${spineEngWeight} ${spineEngSize}px ${spineEngFont}`;
                ctx.textAlign = 'left';
                ctx.direction = 'ltr';
                const engW = measureTracked(spineText, spineEngLs);
                drawTracked(spineText, -engW / 2 + engOffX, engOffY, spineEngLs);
                ctx.globalAlpha = 1;
                this._spineLayout = {
                    spineCX, spineCY, spineX, spineW, topTrim, bottomTrim,
                    spineOffX, spineOffY,
                    eng: { off: engOffY },
                };
            } else if (spineHebrew) {
                ctx.globalAlpha = spineHebOpacity;
                ctx.fillStyle = spineHebColor;
                ctx.font = `${spineHebItalic}${spineHebWeight} ${spineHebSize}px ${spineHebFont}`;
                ctx.textAlign = 'left';
                ctx.direction = 'ltr';
                const hebVisual1 = [...spineHebrew].reverse().join('');
                const hebW = measureTracked(hebVisual1, spineHebLs);
                drawTracked(hebVisual1, -hebW / 2 + hebOffX, hebOffY, spineHebLs);
                ctx.globalAlpha = 1;
                this._spineLayout = {
                    spineCX, spineCY, spineX, spineW, topTrim, bottomTrim,
                    spineOffX, spineOffY,
                    heb: { off: hebOffY },
                };
            } else {
                this._spineLayout = null;
            }

            ctx.restore();

            // Spine rules
            const rm = Math.min(18, trimH * 0.03);
            ctx.strokeStyle = this._alpha(accentColor, 0.3);
            ctx.lineWidth = 0.3;
            ctx.beginPath();
            ctx.moveTo(spineX + 3, topTrim + rm); ctx.lineTo(spineX + spineW - 3, topTrim + rm);
            ctx.moveTo(spineX + 3, bottomTrim - rm); ctx.lineTo(spineX + spineW - 3, bottomTrim - rm);
            ctx.stroke();
        }

        // ─── Back cover ─────────────────────────────────────
        const backCX = backX + trimW / 2;
        const backSafeL = backX + safety;
        const backSafeW = trimW - 2 * safety;

        if (!this.backImage && !this.wrapImage && !this.wrapNoSpineImage) {
            this._decorativeBorder(ctx, backX, topTrim, trimW, trimH, accentColor, safety * 0.4);
        }

        const backGoldenY = topTrim + safety + (trimH - 2 * safety) / PHI;

        // Back cover ornament (below back title)
        const backTitle = this.content.back_title || '';
        const btSize = (this.content.back_title_size || 18) * this.dpi / 72;
        if (backTitle) {
            this._drawOrnament(ctx, ornament, backCX, backGoldenY - btSize * 0.2,
                              Math.min(backSafeW * 0.3, this.px(1.5)), accentColor, 0.3);
        }

        // Barcode area
        if (this.content.show_barcode_area) {
            const bc = s.barcode;
            const bcW = this.px(bc.width);
            const bcH = this.px(bc.height);
            const bcX = spineX - this.px(bc.offset_from_spine) - bcW;
            const bcY = bottomTrim - safety * 0.7 - bcH;
            ctx.fillStyle = '#ffffff';
            ctx.strokeStyle = '#dddddd';
            ctx.lineWidth = 0.5;
            this._roundRect(ctx, bcX, bcY, bcW, bcH, 3);
            ctx.fillStyle = this.content.isbn ? '#333' : '#999';
            ctx.font = this.content.isbn ? '8px Inter, sans-serif' : '7px Inter, sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(this.content.isbn || 'BARCODE / ISBN', bcX + bcW / 2, bcY + bcH / 2);
        }

        // ─── Form-driven Elements (text from content form) ──────
        if (this.formElements && this.formElements.length > 0) {
            const sorted = [...this.formElements].sort((a, b) => a.zIndex - b.zIndex);
            for (const el of sorted) {
                if (!el.visible) continue;
                this.drawElement(ctx, el);
            }
        }

        // ─── Freeform text draws above form text ──────────────────
        if (this.elements && this.elements.length > 0) {
            const aboveText = this.elements
                .filter(e => e.type === 'text')
                .sort((a, b) => a.zIndex - b.zIndex);
            for (const el of aboveText) {
                if (!el.visible) continue;
                this.drawElement(ctx, el);
            }
        }

        // Proof guides
        if (this.showGuides) this._drawGuides(s);

        // Snap guides (drawn above proof guides but below selection handles)
        if (this.interaction) this.interaction.drawSnapGuides(ctx);

        // Selection UI (drawn last, on top of everything)
        if (this.interaction) this.interaction.drawSelectionUI(ctx);
    }

    // ─── Coordinate Conversion ─────────────────────────────

    screenToInches(sx, sy) {
        const rect = this.canvas.getBoundingClientRect();
        const scale = this.dpi * this.zoom;
        return { x: (sx - rect.left) / scale, y: (sy - rect.top) / scale };
    }

    inchesToScreen(ix, iy) {
        const rect = this.canvas.getBoundingClientRect();
        const scale = this.dpi * this.zoom;
        return { x: ix * scale + rect.left, y: iy * scale + rect.top };
    }

    // ─── Slot Hit Testing (for pan/zoom on placed images) ──────

    hitTestSlot(ix, iy) {
        if (!this.spread) return null;
        const s = this.spread;
        const bleed = s.bleed;
        const wrap = s.wrap || 0;
        const trimW = s.trim_width;
        const trimH = s.trim_height;
        const spineX = s.spine_x;
        const spineW = s.spine_width;
        const frontX = s.front_cover_x;
        const backX = this.px(s.back_cover_x);
        const topTrim = bleed + wrap;

        // Check wrap first (covers entire spread)
        if (this.wrapImage) return 'wrap';
        if (this.wrapNoSpineImage) {
            if (ix < spineX || ix > spineX + spineW) return 'wrap_no_spine';
        }
        // Front cover area
        if (this.frontImage && ix >= frontX && ix <= s.spread_width &&
            iy >= 0 && iy <= s.spread_height) return 'front';
        // Back cover area
        if (this.backImage && ix >= 0 && ix <= spineX &&
            iy >= 0 && iy <= s.spread_height) return 'back';
        // Spine area
        if (this.spineImage && ix >= spineX && ix <= spineX + spineW) return 'spine';

        return null;
    }

    // ─── Slot Bounds (inches) ───────────────────────────────────

    getSlotBounds(slot) {
        if (!this.spread) return null;
        const s = this.spread;
        switch (slot) {
            case 'front': return { x: s.front_cover_x, y: 0, width: s.spread_width - s.front_cover_x, height: s.spread_height };
            case 'back': return { x: 0, y: 0, width: s.spine_x, height: s.spread_height };
            case 'spine': return { x: s.spine_x, y: 0, width: s.spine_width, height: s.spread_height };
            case 'wrap': return { x: 0, y: 0, width: s.spread_width, height: s.spread_height };
            case 'wrap_no_spine': return { x: 0, y: 0, width: s.spread_width, height: s.spread_height };
            default: return null;
        }
    }

    // ─── Element Renderer ────────────────────────────────────

    drawElement(ctx, el) {
        ctx.save();
        ctx.globalAlpha = el.opacity != null ? el.opacity : 1;

        const px = this.dpi; // 1 inch = dpi canvas units (transform already applied)
        const ex = el.x * px;
        const ey = el.y * px;
        const ew = el.width * px;
        const eh = el.height * px;

        // Apply rotation around element center
        if (el.rotation) {
            const cx = ex + ew / 2;
            const cy = ey + eh / 2;
            ctx.translate(cx, cy);
            ctx.rotate(el.rotation * Math.PI / 180);
            ctx.translate(-cx, -cy);
        }

        switch (el.type) {
            case 'text':
                this._drawTextElement(ctx, el, ex, ey, ew, eh);
                break;
            case 'image':
                this._drawImageElement(ctx, el, ex, ey, ew, eh);
                break;
            case 'shape':
                this._drawShapeElement(ctx, el, ex, ey, ew, eh);
                break;
            case 'fade':
                this._drawFadeElement(ctx, el, ex, ey, ew, eh);
                break;
        }

        ctx.restore();
    }

    _drawTextElement(ctx, el, x, y, w, h) {
        const fontSize = (el.fontSize || 12) * this.dpi / 72;
        const weight = el.fontWeight || 400;
        const family = el.fontFamily || '"EB Garamond", Georgia, serif';
        ctx.font = `${weight} ${fontSize}px ${family}`;
        ctx.fillStyle = el.color || '#ffffff';
        ctx.textBaseline = 'top';

        if (el.rtl) ctx.direction = 'rtl';

        // Alignment
        let textX;
        if (el.align === 'center') {
            ctx.textAlign = 'center';
            textX = x + w / 2;
        } else if (el.align === 'right') {
            ctx.textAlign = 'right';
            textX = x + w;
        } else {
            ctx.textAlign = 'left';
            textX = x;
        }

        let text = el.text || '';
        if (el.uppercase) text = text.toUpperCase();

        // Letter spacing via thin spaces
        if (el.letterSpacing && el.letterSpacing > 0) {
            text = text.split('').join('\u2009');
        }

        // Word wrap
        const lineHeight = fontSize * (el.lineHeight || 1.3);
        this._wrapText(ctx, text, textX, y, w, lineHeight);

        if (el.rtl) ctx.direction = 'ltr';
    }

    _drawImageElement(ctx, el, x, y, w, h) {
        if (!el.src || !el._imgObj) {
            // Draw placeholder
            ctx.fillStyle = '#333333';
            ctx.fillRect(x, y, w, h);
            ctx.strokeStyle = '#666666';
            ctx.lineWidth = 0.5;
            ctx.strokeRect(x, y, w, h);
            ctx.fillStyle = '#999999';
            ctx.font = '8px Inter, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(el.filename || 'Image', x + w / 2, y + h / 2);
            return;
        }

        // Build CSS filter string from adjustments
        const filters = [];
        if (el.brightness != null && el.brightness !== 100) filters.push(`brightness(${el.brightness}%)`);
        if (el.contrast != null && el.contrast !== 100) filters.push(`contrast(${el.contrast}%)`);
        if (el.saturate != null && el.saturate !== 100) filters.push(`saturate(${el.saturate}%)`);
        // Shadows: negative darkens midtones, positive lifts them
        if (el.shadows != null && el.shadows !== 0) {
            // Map shadows -100..100 to brightness tweak on midtones
            const shadowBright = 100 + el.shadows * 0.15;
            filters.push(`brightness(${shadowBright}%)`);
        }
        if (filters.length > 0) ctx.filter = filters.join(' ');

        const img = el._imgObj;

        // Edge-extend wrap effect: before drawing the main image, stretch the
        // image's edge pixels to fill the spread area outside the element bounds.
        // This lets a front-cover image "bleed" across the spine + back without
        // actually distorting the cover's content.
        if (el.extendEdges && this.spread) {
            const spreadW = this.spread.spread_width * this.dpi;
            const spreadH = this.spread.spread_height * this.dpi;
            if (x > 0)              ctx.drawImage(img, 0,              0, 1, img.height, 0,     y, x,              h);                 // left strip
            if (x + w < spreadW)    ctx.drawImage(img, img.width - 1,  0, 1, img.height, x + w, y, spreadW - x - w, h);                // right strip
            if (y > 0)              ctx.drawImage(img, 0,              0, img.width, 1, x,     0, w,               y);                 // top strip
            if (y + h < spreadH)    ctx.drawImage(img, 0, img.height - 1, img.width, 1, x, y + h, w,               spreadH - y - h);   // bottom strip
            // Corners: use the corner pixel stretched across the corner block
            if (x > 0 && y > 0)                         ctx.drawImage(img, 0,             0,              1, 1, 0,     0,     x,               y);                 // TL
            if (x + w < spreadW && y > 0)               ctx.drawImage(img, img.width - 1, 0,              1, 1, x + w, 0,     spreadW - x - w, y);                 // TR
            if (x > 0 && y + h < spreadH)               ctx.drawImage(img, 0,             img.height - 1, 1, 1, 0,     y + h, x,               spreadH - y - h);   // BL
            if (x + w < spreadW && y + h < spreadH)     ctx.drawImage(img, img.width - 1, img.height - 1, 1, 1, x + w, y + h, spreadW - x - w, spreadH - y - h);   // BR
        }

        if (el.fit === 'fill') {
            ctx.drawImage(img, x, y, w, h);
        } else if (el.fit === 'contain') {
            const scale = Math.min(w / img.width, h / img.height);
            const dw = img.width * scale;
            const dh = img.height * scale;
            ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
        } else {
            // cover
            const scale = Math.max(w / img.width, h / img.height);
            const dw = img.width * scale;
            const dh = img.height * scale;
            ctx.save();
            ctx.beginPath();
            ctx.rect(x, y, w, h);
            ctx.clip();
            ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
            ctx.restore();
        }

        // Reset filter
        ctx.filter = 'none';

        // Black point: overlay a semi-transparent black rect
        if (el.blackPoint != null && el.blackPoint > 0) {
            const bpAlpha = el.blackPoint / 200;
            ctx.save();
            ctx.globalAlpha = bpAlpha;
            ctx.fillStyle = '#000000';
            ctx.fillRect(x, y, w, h);
            ctx.restore();
        }
    }

    _drawShapeElement(ctx, el, x, y, w, h) {
        ctx.fillStyle = el.fillColor || 'transparent';
        ctx.strokeStyle = el.strokeColor || 'transparent';
        ctx.lineWidth = el.strokeWidth || 0;

        if (el.shapeType === 'ellipse') {
            ctx.beginPath();
            ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
            if (el.fillColor && el.fillColor !== 'transparent') ctx.fill();
            if (el.strokeWidth > 0 && el.strokeColor !== 'transparent') ctx.stroke();
        } else {
            // rect
            if (el.cornerRadius > 0) {
                this._roundRect(ctx, x, y, w, h, el.cornerRadius);
            } else {
                if (el.fillColor && el.fillColor !== 'transparent') ctx.fillRect(x, y, w, h);
                if (el.strokeWidth > 0 && el.strokeColor !== 'transparent') ctx.strokeRect(x, y, w, h);
            }
        }
    }

    // ─── Fade Element Renderer ─────────────────────────────

    _drawFadeElement(ctx, el, x, y, w, h) {
        const mode = el.fadeMode || 'bottom-up';
        const fadeScaleX = (el.fadeScaleX != null ? el.fadeScaleX : 100) / 100;
        const fadeScaleY = (el.fadeScaleY != null ? el.fadeScaleY : 100) / 100;
        const color = el.fadeColor || '#000000';
        const spread = (el.fadeSpread != null ? el.fadeSpread : 50) / 100; // 0-1
        const start = (el.fadeStart != null ? el.fadeStart : 0) / 100; // 0-1, solid portion before gradient
        const density = (el.fadeDensity != null ? el.fadeDensity : 80) / 100; // 0-1

        // Parse hex color to rgb components
        const r = parseInt(color.slice(1, 3), 16) || 0;
        const g = parseInt(color.slice(3, 5), 16) || 0;
        const b = parseInt(color.slice(5, 7), 16) || 0;

        ctx.save();

        if (mode === 'solid') {
            // Simple solid color fill — no gradient
            ctx.fillStyle = `rgba(${r},${g},${b},${density})`;
            ctx.fillRect(x, y, w, h);

        } else if (mode === 'bottom-up') {
            // Solid block at bottom, then gradient fading upward
            const solidH = h * start;
            const gradH = h * spread;
            // Draw solid portion at bottom
            if (solidH > 0) {
                ctx.fillStyle = `rgba(${r},${g},${b},${density})`;
                ctx.fillRect(x, y + h - solidH, w, solidH);
            }
            // Draw gradient above the solid portion
            if (gradH > 0) {
                const gradBottom = y + h - solidH;
                const gradTop = gradBottom - gradH;
                const grad = ctx.createLinearGradient(x, gradBottom, x, gradTop);
                grad.addColorStop(0, `rgba(${r},${g},${b},${density})`);
                grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
                ctx.fillStyle = grad;
                ctx.fillRect(x, gradTop, w, gradH);
            }

        } else if (mode === 'band') {
            // Horizontal band: solid core in center, fade edges, with start extending the core
            const startExtend = h * start * 0.5; // extra solid on each side
            const fadeEdge = h * spread * 0.5; // fade distance on each side
            const baseBandCore = h * (1 - spread) * 0.5; // base solid core height
            const bandCore = baseBandCore + startExtend * 2; // expanded core
            const cy = y + h / 2;
            const coreTop = cy - bandCore / 2;
            const coreBot = cy + bandCore / 2;

            // Top fade-in
            if (fadeEdge > 0) {
                const gradTop = ctx.createLinearGradient(x, coreTop - fadeEdge, x, coreTop);
                gradTop.addColorStop(0, `rgba(${r},${g},${b},0)`);
                gradTop.addColorStop(1, `rgba(${r},${g},${b},${density})`);
                ctx.fillStyle = gradTop;
                ctx.fillRect(x, coreTop - fadeEdge, w, fadeEdge);
            }
            // Core
            ctx.fillStyle = `rgba(${r},${g},${b},${density})`;
            ctx.fillRect(x, coreTop, w, bandCore);
            // Bottom fade-out
            if (fadeEdge > 0) {
                const gradBot = ctx.createLinearGradient(x, coreBot, x, coreBot + fadeEdge);
                gradBot.addColorStop(0, `rgba(${r},${g},${b},${density})`);
                gradBot.addColorStop(1, `rgba(${r},${g},${b},0)`);
                ctx.fillStyle = gradBot;
                ctx.fillRect(x, coreBot, w, fadeEdge);
            }

        } else if (mode === 'glow-rect' || mode === 'radial-oval') {
            // Radial oval: horizontal elliptical gradient from center outward.
            // spread controls how much of the bounding box is transparent edge (0=all solid, 100=all gradient)
            // start controls a solid core in the center (0=no core, 100=mostly solid)
            const cx = x + w / 2;
            const cy = y + h / 2;

            // Draw a circular radial gradient, then scale to create
            // a horizontal ellipse (wider than tall).
            // Use the smaller dimension (height) as the base radius,
            // then stretch X beyond the natural w/h ratio for a wide oval.
            const radius = Math.min(w, h) / 2;

            const coreStop = start * 0.8;
            const fadeStart = coreStop;
            const fadeEnd = Math.min(1.0, coreStop + spread);

            const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
            grad.addColorStop(0, `rgba(${r},${g},${b},${density})`);
            if (fadeStart > 0) {
                grad.addColorStop(Math.min(fadeStart, 0.99), `rgba(${r},${g},${b},${density})`);
            }
            grad.addColorStop(Math.min(fadeEnd, 1.0), `rgba(${r},${g},${b},0)`);
            if (fadeEnd < 1.0) {
                grad.addColorStop(1.0, `rgba(${r},${g},${b},0)`);
            }

            ctx.save();
            ctx.translate(cx, cy);
            const scaleX = (w / 2) / radius;  // fill width
            const scaleY = (h / 2) / radius;  // fill height
            ctx.scale(scaleX * fadeScaleX, scaleY * fadeScaleY);
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(0, 0, radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();

        } else if (mode === 'radial-vertical') {
            // Vertical oval: tall and narrow, ideal for spine fades
            const cx = x + w / 2;
            const cy = y + h / 2;
            const radius = Math.min(w, h) / 2;

            const coreStop = start * 0.8;
            const fadeStart = coreStop;
            const fadeEnd = Math.min(1.0, coreStop + spread);

            const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, radius);
            grad.addColorStop(0, `rgba(${r},${g},${b},${density})`);
            if (fadeStart > 0) {
                grad.addColorStop(Math.min(fadeStart, 0.99), `rgba(${r},${g},${b},${density})`);
            }
            grad.addColorStop(Math.min(fadeEnd, 1.0), `rgba(${r},${g},${b},0)`);
            if (fadeEnd < 1.0) {
                grad.addColorStop(1.0, `rgba(${r},${g},${b},0)`);
            }

            ctx.save();
            ctx.translate(cx, cy);
            const scaleX = (w / 2) / radius;
            const scaleY = (h / 2) / radius;
            ctx.scale(scaleX * fadeScaleX, scaleY * fadeScaleY);
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(0, 0, radius, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();

        } else if (mode === 'nameplate') {
            // Nameplate: rectangular solid core with feathered edges on all sides.
            // Same core_stop/fade_end semantics as radial modes, but rectangular.
            // Rendered to offscreen canvas for per-pixel alpha control.
            const coreStop = start * 0.8;
            const fadeEnd = Math.min(1.0, coreStop + spread);

            const dpr = window.devicePixelRatio || 1;
            const offW = Math.max(4, Math.round(w * dpr));
            const offH = Math.max(4, Math.round(h * dpr));
            const offCanvas = document.createElement('canvas');
            offCanvas.width = offW;
            offCanvas.height = offH;
            const offCtx = offCanvas.getContext('2d');
            const imgData = offCtx.createImageData(offW, offH);
            const data = imgData.data;

            const halfW = offW / 2;
            const halfH = offH / 2;

            for (let py = 0; py < offH; py++) {
                const ty = 1.0 - Math.min(py, offH - 1 - py) / Math.max(halfH, 1);
                for (let px = 0; px < offW; px++) {
                    const tx = 1.0 - Math.min(px, offW - 1 - px) / Math.max(halfW, 1);
                    const t = Math.max(tx, ty); // closest edge dominates

                    let a;
                    if (t <= coreStop) {
                        a = density;
                    } else if (t >= fadeEnd) {
                        a = 0;
                    } else {
                        const frac = (t - coreStop) / (fadeEnd - coreStop || 1);
                        a = density * (1.0 - frac);
                    }

                    const idx = (py * offW + px) * 4;
                    data[idx] = r;
                    data[idx + 1] = g;
                    data[idx + 2] = b;
                    data[idx + 3] = Math.round(a * 255);
                }
            }

            offCtx.putImageData(imgData, 0, 0);
            ctx.drawImage(offCanvas, x, y, w, h);
        }

        ctx.restore();
    }

    // ─── Auto spine sizing ──────────────────────────────────

    _calcSpineSize(spineWidthIn, role) {
        const usable = (spineWidthIn - 0.25) * 72;
        if (usable <= 0) return 0;
        if (role === 'title') return Math.min(Math.max(Math.round(usable * 0.45), 7), 16);
        return Math.min(Math.max(Math.round(usable * 0.35), 6), 12);
    }

    // ─── Ornament Renderer ──────────────────────────────────

    _drawOrnament(ctx, style, cx, cy, width, color, thickness) {
        thickness = thickness || 0.5;
        const half = width / 2;
        ctx.save();
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = thickness;

        if (style === 'diamond-rule') {
            ctx.beginPath(); ctx.moveTo(cx - half, cy); ctx.lineTo(cx + half, cy); ctx.stroke();
            const d = 2.8;
            ctx.beginPath();
            ctx.moveTo(cx, cy - d); ctx.lineTo(cx + d, cy); ctx.lineTo(cx, cy + d); ctx.lineTo(cx - d, cy);
            ctx.closePath(); ctx.fill();
            ctx.beginPath(); ctx.arc(cx - half, cy, 1, 0, Math.PI * 2); ctx.arc(cx + half, cy, 1, 0, Math.PI * 2); ctx.fill();

        } else if (style === 'double-rule') {
            ctx.lineWidth = thickness * 0.7;
            ctx.beginPath();
            ctx.moveTo(cx - half, cy - 1.5); ctx.lineTo(cx + half, cy - 1.5);
            ctx.moveTo(cx - half, cy + 1.5); ctx.lineTo(cx + half, cy + 1.5);
            ctx.stroke();

        } else if (style === 'fleuron') {
            const lw = half * 0.6;
            ctx.beginPath();
            ctx.moveTo(cx - half, cy); ctx.lineTo(cx - half + lw, cy);
            ctx.moveTo(cx + half - lw, cy); ctx.lineTo(cx + half, cy);
            ctx.stroke();
            ctx.font = '12px serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText('\u2766', cx, cy);

        } else if (style === 'dots') {
            const sp = 8;
            ctx.beginPath();
            for (let i = -1; i <= 1; i++) ctx.arc(cx + i * sp, cy, 1.8, 0, Math.PI * 2);
            ctx.fill();

        } else if (style === 'wave') {
            ctx.lineWidth = thickness * 0.8;
            ctx.beginPath();
            const steps = 40, amp = 2.5;
            for (let i = 0; i <= steps; i++) {
                const px = cx - half + (width * i / steps);
                const py = cy + amp * Math.sin(i * Math.PI * 4 / steps);
                i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
            }
            ctx.stroke();

        } else if (style === 'stars') {
            ctx.font = '7px serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText('\u2727', cx - 12, cy);
            ctx.fillText('\u2726', cx, cy);
            ctx.fillText('\u2727', cx + 12, cy);

        } else if (style === 'simple-rule') {
            ctx.beginPath(); ctx.moveTo(cx - half, cy); ctx.lineTo(cx + half, cy); ctx.stroke();
        }
        // 'none' draws nothing

        ctx.restore();
    }

    // ─── Decorative Border ──────────────────────────────────

    _decorativeBorder(ctx, x, y, w, h, color, inset) {
        ctx.save();
        ctx.strokeStyle = this._alpha(color, 0.25);
        ctx.lineWidth = 0.5;
        ctx.strokeRect(x + inset, y + inset, w - 2 * inset, h - 2 * inset);
        ctx.strokeStyle = this._alpha(color, 0.12);
        ctx.lineWidth = 0.25;
        ctx.strokeRect(x + inset + 3, y + inset + 3, w - 2 * (inset + 3), h - 2 * (inset + 3));
        ctx.restore();
    }

    // ─── Proof Guides ───────────────────────────────────────

    _drawGuides(s) {
        const ctx = this.ctx;
        const bleed = this.px(s.bleed);
        const wrap = this.px(s.wrap || 0);
        const trimW = this.px(s.trim_width);
        const trimH = this.px(s.trim_height);
        const spineW = this.px(s.spine_width);
        const safety = this.px(s.safety_margin);
        const sw = this.px(s.spread_width);
        const sh = this.px(s.spread_height);
        const backX = this.px(s.back_cover_x);
        const spineX = this.px(s.spine_x);
        const frontX = this.px(s.front_cover_x);
        const topTrim = bleed + wrap;
        const bottomTrim = topTrim + trimH;

        // Bleed/wrap tint — all four edges
        const edgeInset = bleed + wrap;  // bleed for paperback, wrap for hardcover
        ctx.fillStyle = 'rgba(255,80,80,0.18)';
        ctx.fillRect(0, 0, sw, topTrim);                    // top
        ctx.fillRect(0, bottomTrim, sw, sh - bottomTrim);   // bottom
        ctx.fillRect(0, topTrim, edgeInset, trimH);          // left
        ctx.fillRect(sw - edgeInset, topTrim, edgeInset, trimH); // right

        // Bleed/wrap labels
        ctx.fillStyle = 'rgba(255,100,100,0.7)';
        ctx.font = '5px Inter, sans-serif';
        const edgeLabel = wrap > 0 ? 'WRAP' : 'BLEED (0.125")';
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillText(edgeLabel, sw / 2, 2);
        ctx.textBaseline = 'bottom';
        ctx.fillText(edgeLabel, sw / 2, sh - 2);

        // Wrap area labels (all four sides for hardcover)
        if (wrap > 0) {
            const wrapIn = s.wrap || 0;
            ctx.fillStyle = 'rgba(120,120,255,0.6)';
            ctx.font = '5px Inter, sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(`WRAP (${wrapIn}")`, sw / 2, topTrim - wrap / 2);
            ctx.fillText(`WRAP (${wrapIn}")`, sw / 2, bottomTrim + wrap / 2);
            ctx.save();
            ctx.translate(edgeInset / 2, topTrim + trimH / 2);
            ctx.rotate(-Math.PI / 2);
            ctx.fillText(`WRAP (${wrapIn}")`, 0, 0);
            ctx.restore();
            ctx.save();
            ctx.translate(sw - edgeInset / 2, topTrim + trimH / 2);
            ctx.rotate(Math.PI / 2);
            ctx.fillText(`WRAP (${wrapIn}")`, 0, 0);
            ctx.restore();
        }

        // Trim lines
        ctx.strokeStyle = 'rgba(0,220,220,0.8)';
        ctx.lineWidth = 0.7;
        ctx.setLineDash([6, 3]);
        [backX, spineX, spineX + spineW, frontX + trimW].forEach(x => {
            ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, sh); ctx.stroke();
        });
        ctx.beginPath();
        ctx.moveTo(0, topTrim); ctx.lineTo(sw, topTrim);
        ctx.moveTo(0, bottomTrim); ctx.lineTo(sw, bottomTrim);
        ctx.stroke();

        // Spine band extent guides
        if (this.content.spine_band_enabled) {
            const bL = this.px(this.content.spine_band_left || 0.5);
            const bR = this.px(this.content.spine_band_right || 0.5);
            ctx.strokeStyle = 'rgba(180,120,255,0.75)';
            ctx.lineWidth = 0.6;
            ctx.setLineDash([4, 4]);
            if (bL > 0) {
                ctx.beginPath(); ctx.moveTo(spineX - bL, topTrim); ctx.lineTo(spineX - bL, bottomTrim); ctx.stroke();
            }
            if (bR > 0) {
                ctx.beginPath(); ctx.moveTo(spineX + spineW + bR, topTrim); ctx.lineTo(spineX + spineW + bR, bottomTrim); ctx.stroke();
            }
            // Label
            ctx.fillStyle = 'rgba(180,120,255,0.65)';
            ctx.font = '4.5px Inter, sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
            ctx.fillText('SPINE BAND', spineX + spineW / 2, topTrim - 2);
        }

        // Safety margins
        ctx.strokeStyle = 'rgba(255,80,120,0.6)';
        ctx.lineWidth = 0.7;
        ctx.setLineDash([3, 3]);
        ctx.strokeRect(backX + safety, topTrim + safety, trimW - 2 * safety, trimH - 2 * safety);
        ctx.strokeRect(frontX + safety, topTrim + safety, trimW - 2 * safety, trimH - 2 * safety);
        ctx.setLineDash([]);

        // Safety labels
        ctx.fillStyle = 'rgba(255,80,120,0.55)';
        ctx.font = '4.5px Inter, sans-serif';
        ctx.textAlign = 'left'; ctx.textBaseline = 'top';
        ctx.fillText('SAFETY (0.625")', backX + safety + 2, topTrim + safety + 2);
        ctx.fillText('SAFETY (0.625")', frontX + safety + 2, topTrim + safety + 2);

        // Zone labels
        ctx.fillStyle = 'rgba(0,220,220,0.5)';
        ctx.font = '7px Inter, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        ctx.fillText('BACK COVER', backX + trimW / 2, topTrim + 5);
        ctx.fillText('FRONT COVER', frontX + trimW / 2, topTrim + 5);
        if (spineW > 12) {
            ctx.save();
            ctx.translate(spineX + spineW / 2, topTrim + trimH / 2);
            ctx.rotate(-Math.PI / 2);
            ctx.fillText('SPINE', 0, -4);
            ctx.restore();
        }

        // ─── Spine alignment markers (cross-script centering aid) ──────────
        // Cyan vertical = true geometric center of the spine (where text *should* land
        // when all 6 offsets are 0). Orange vertical = effective text center after
        // offsets are applied (matches what spineCX + spineOffY gives the renderer).
        // The horizontal ticks show each language's optical baseline so the user can
        // see when Hebrew and English are vertically aligned in spine-reading order.
        if (spineW > 6) {
            const spineCenterX = spineX + spineW / 2;
            const spineCenterY = topTrim + trimH / 2;
            // True center
            ctx.strokeStyle = 'rgba(0,220,220,0.55)';
            ctx.lineWidth = 0.4;
            ctx.setLineDash([2, 3]);
            ctx.beginPath();
            ctx.moveTo(spineCenterX, topTrim); ctx.lineTo(spineCenterX, bottomTrim);
            ctx.stroke();
            // Effective center (after offsets) — only if non-zero so the lines don't blur together when nothing is off
            const layout = this._spineLayout;
            if (layout && (layout.spineOffY !== 0 || layout.spineOffX !== 0)) {
                ctx.strokeStyle = 'rgba(255,165,0,0.7)';
                ctx.beginPath();
                ctx.moveTo(spineCenterX + layout.spineOffY, topTrim);
                ctx.lineTo(spineCenterX + layout.spineOffY, bottomTrim);
                ctx.stroke();
            }
            ctx.setLineDash([]);

            // Per-language horizontal baselines (only when both English+Hebrew render).
            // After c.rotate(-π/2) on the spine, "y on spine" maps to world-X. So a
            // horizontal tick across the spine at world-X = spineCX + spineOffY + (engBaseY+engOff)
            // shows where the English block's optical center sits.
            if (layout && layout.eng && layout.heb) {
                const engX = spineCenterX + layout.spineOffY + layout.eng.off;
                const hebX = spineCenterX + layout.spineOffY + layout.heb.off;
                const tickHalf = Math.min(spineW * 0.45, 30);
                // English tick (cyan)
                ctx.strokeStyle = 'rgba(0,220,220,0.85)';
                ctx.lineWidth = 0.6;
                ctx.beginPath();
                ctx.moveTo(engX, spineCenterY - tickHalf); ctx.lineTo(engX, spineCenterY + tickHalf);
                ctx.stroke();
                // Hebrew tick (yellow)
                ctx.strokeStyle = 'rgba(255,210,40,0.85)';
                ctx.beginPath();
                ctx.moveTo(hebX, spineCenterY - tickHalf); ctx.lineTo(hebX, spineCenterY + tickHalf);
                ctx.stroke();
                // If they differ visibly, label the gap
                const gap = hebX - engX;
                if (Math.abs(gap) > 0.5) {
                    ctx.fillStyle = 'rgba(255,210,40,0.9)';
                    ctx.font = '5px Inter, sans-serif';
                    ctx.textAlign = 'center'; ctx.textBaseline = 'top';
                    const gapPt = (gap / this.dpi * 72).toFixed(1);
                    ctx.fillText(`Δ ${gapPt}pt`, (engX + hebX) / 2, spineCenterY + tickHalf + 2);
                }
            }
        }

        // Spine text safety zone (1/8" = 0.125" each side)
        const spineTextMargin = this.px(0.125);
        if (spineW > spineTextMargin * 2 + 2) {
            ctx.strokeStyle = 'rgba(255,200,50,0.65)';
            ctx.lineWidth = 0.5;
            ctx.setLineDash([2, 2]);
            const stLeft = spineX + spineTextMargin;
            const stRight = spineX + spineW - spineTextMargin;
            ctx.beginPath();
            ctx.moveTo(stLeft, topTrim); ctx.lineTo(stLeft, bottomTrim);
            ctx.moveTo(stRight, topTrim); ctx.lineTo(stRight, bottomTrim);
            ctx.stroke();
            ctx.setLineDash([]);

            // Spine text safe area label
            ctx.fillStyle = 'rgba(255,200,50,0.55)';
            ctx.font = '3.5px Inter, sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
            ctx.fillText('TEXT SAFE', spineX + spineW / 2, bottomTrim - 5);

            // Spine max text size info
            const maxTextPt = Math.floor((s.spine_width - 0.25) * 72);
            if (maxTextPt > 0) {
                ctx.fillStyle = 'rgba(255,255,255,0.4)';
                ctx.font = '3.5px Inter, sans-serif';
                ctx.fillText(`max ~${maxTextPt}pt`, spineX + spineW / 2, bottomTrim - 9);
            }
        }

        // Variance warning zone (0.125" tint along spine fold lines)
        const varianceW = this.px(0.125);
        ctx.fillStyle = 'rgba(255,165,0,0.15)';
        ctx.fillRect(spineX - varianceW, topTrim, varianceW, trimH);
        ctx.fillRect(spineX + spineW, topTrim, varianceW, trimH);

        // Dimensions
        ctx.fillStyle = 'rgba(255,255,255,0.45)';
        ctx.font = '6px "SF Mono", Menlo, monospace';
        ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
        ctx.fillText(`${s.spread_width.toFixed(3)}" \u00d7 ${s.spread_height.toFixed(3)}"`, 4, sh - 3);
        ctx.textAlign = 'center';
        ctx.fillText(`spine: ${s.spine_width.toFixed(3)}"`, spineX + spineW / 2, bottomTrim - 3);
    }

    // ─── Slot Image Renderer (cover-fit with adjustments) ────

    _drawSlotImage(ctx, img, x, y, w, h, adj) {
        if (!img) return;
        try {
            ctx.save();
            // Clip to target zone
            ctx.beginPath();
            ctx.rect(x, y, w, h);
            ctx.clip();

            // Apply image adjustments via CSS filter
            if (adj) {
                const filters = [];
                if (adj.brightness != null && adj.brightness !== 100) filters.push(`brightness(${adj.brightness}%)`);
                if (adj.contrast != null && adj.contrast !== 100) filters.push(`contrast(${adj.contrast}%)`);
                if (adj.saturate != null && adj.saturate !== 100) filters.push(`saturate(${adj.saturate}%)`);
                if (adj.shadows != null && adj.shadows !== 0) {
                    filters.push(`brightness(${100 + adj.shadows * 0.15}%)`);
                }
                if (filters.length > 0) ctx.filter = filters.join(' ');
            }

            // Cover-fit: scale to fill, center within zone, apply pan/zoom
            const baseScale = Math.max(w / img.width, h / img.height);
            const imgZoom = (adj && adj.imageZoom) ? adj.imageZoom : 1;
            const scale = baseScale * imgZoom;
            const dw = img.width * scale;
            const dh = img.height * scale;
            const panX = (adj && adj.panX) ? adj.panX : 0;
            const panY = (adj && adj.panY) ? adj.panY : 0;
            ctx.drawImage(img, x + (w - dw) / 2 + panX, y + (h - dh) / 2 + panY, dw, dh);

            ctx.filter = 'none';

            // Black point overlay
            if (adj && adj.blackPoint > 0) {
                ctx.globalAlpha = adj.blackPoint / 200;
                ctx.fillStyle = '#000000';
                ctx.fillRect(x, y, w, h);
            }

            ctx.restore();
        } catch(e) {}
    }

    // ─── Utility ────────────────────────────────────────────

    _wrapText(ctx, text, x, y, maxW, lh) {
        for (const para of text.split('\n')) {
            if (!para.trim()) { y += lh * 0.5; continue; }
            let line = '';
            for (const word of para.split(/\s+/)) {
                const test = line ? line + ' ' + word : word;
                if (ctx.measureText(test).width > maxW && line) {
                    ctx.fillText(line, x, y); line = word; y += lh;
                } else { line = test; }
            }
            if (line) { ctx.fillText(line, x, y); y += lh; }
        }
        return y;
    }

    _roundRect(ctx, x, y, w, h, r) {
        ctx.beginPath();
        ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y);
        ctx.quadraticCurveTo(x + w, y, x + w, y + r); ctx.lineTo(x + w, y + h - r);
        ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h); ctx.lineTo(x + r, y + h);
        ctx.quadraticCurveTo(x, y + h, x, y + h - r); ctx.lineTo(x, y + r);
        ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
        ctx.fill(); ctx.stroke();
    }

    _alpha(hex, a) {
        if (!hex || hex.length < 7) return `rgba(200,200,200,${a})`;
        return `rgba(${parseInt(hex.slice(1,3),16)},${parseInt(hex.slice(3,5),16)},${parseInt(hex.slice(5,7),16)},${a})`;
    }

    _blendColor(fg, bg, r) {
        if (!fg || fg.length < 7 || !bg || bg.length < 7) return fg || '#888';
        const p = h => [parseInt(h.slice(1,3),16), parseInt(h.slice(3,5),16), parseInt(h.slice(5,7),16)];
        const [fr,fg_,fb] = p(fg), [br,bg_,bb] = p(bg);
        const b = (a,c) => Math.round(a * r + c * (1 - r));
        return `rgb(${b(fr,br)},${b(fg_,bg_)},${b(fb,bb)})`;
    }
}
