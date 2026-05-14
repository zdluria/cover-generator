/**
 * Cover Maker — main application logic.
 * Wires UI controls to Flask API and canvas preview.
 */

document.addEventListener('DOMContentLoaded', async () => {
    const canvas = new CoverCanvas(document.getElementById('cover-canvas'));
    const cropper = new ImageCropper();
    let currentSpread = null;
    let autoSaveTimer;
    let _suppressAutoSave = false;

    // ─── Font CSS Mapping & Favorites ────────────────────────────────
    const FONT_CSS_MAP = {
        // English
        'EBGaramond': '"EB Garamond", Georgia, serif',
        'CormorantGaramond': '"Cormorant Garamond", Georgia, serif',
        'Cormorant': '"Cormorant", Georgia, serif',
        'PlayfairDisplay': '"Playfair Display", Georgia, serif',
        'Cinzel': '"Cinzel", Georgia, serif',
        'BodoniModa': '"Bodoni Moda", Georgia, serif',
        'Lora': '"Lora", Georgia, serif',
        'LibreBaskerville': '"Libre Baskerville", Georgia, serif',
        'Spectral': '"Spectral", Georgia, serif',
        'Merriweather': '"Merriweather", Georgia, serif',
        'AbrilFatface': '"Abril Fatface", Georgia, serif',
        'Fraunces': '"Fraunces", Georgia, serif',
        'DMSerifDisplay': '"DM Serif Display", Georgia, serif',
        // Hebrew
        'FrankRuhlLibre': '"Frank Ruhl Libre", "Frank Ruehl CLM", serif',
        'DavidLibre': '"David Libre", serif',
        'SuezOne': '"Suez One", serif',
        'NotoSerifHebrew': '"Noto Serif Hebrew", serif',
        'NotoRashiHebrew': '"Noto Rashi Hebrew", serif',
        'Bellefair': '"Bellefair", serif',
        'SecularOne': '"Secular One", sans-serif',
        'Heebo': '"Heebo", sans-serif',
        'Assistant': '"Assistant", sans-serif',
        'Rubik': '"Rubik", sans-serif',
        'Alef': '"Alef", sans-serif',
        'MiriamLibre': '"Miriam Libre", serif',
    };
    // ─── Font categories ──────────────────────────────────────────
    const FONT_CATEGORIES_EN = {
        'Script / Handwriting': [
            'GreatVibes', 'Allura', 'PetitFormalScript', 'Sacramento',
            'DancingScript', 'Parisienne', 'PinyonScript', 'AlexBrush',
            'Italianno', 'Tangerine', 'Satisfy',
        ],
        'Display / Decorative': [
            'AbrilFatface', 'Cinzel', 'BodoniModa', 'DMSerifDisplay',
            'PlayfairDisplay', 'Fraunces', 'Bellefair',
        ],
        'Serif': [
            'EBGaramond', 'CormorantGaramond', 'Cormorant', 'CormorantInfant',
            'LibreBaskerville', 'Lora', 'Merriweather', 'Spectral',
            'Cardo',
        ],
        'Sans-Serif': [
            'Assistant', 'Heebo', 'Rubik', 'SecularOne',
        ],
    };
    const FONT_CATEGORIES_HE = {
        'Serif': [
            'FrankRuhlLibre', 'DavidLibre', 'SuezOne', 'NotoSerifHebrew',
            'NotoRashiHebrew', 'Bellefair', 'MiriamLibre',
        ],
        'Sans-Serif': [
            'SecularOne', 'Heebo', 'Assistant', 'Rubik', 'Alef',
        ],
        'Traditional': [
            'TaameyDavidCLM', 'TaameyFrankCLM', 'KeterYG',
            'EzraSIL', 'Mekorot',
        ],
    };
    // Flat lists for backwards compat (font preview panel, etc.)
    const FAVORITE_FONTS_EN = Object.values(FONT_CATEGORIES_EN).flat();
    const FAVORITE_FONTS_HE = Object.values(FONT_CATEGORIES_HE).flat();
    // Sample text for font preview
    const PREVIEW_TEXT_EN = 'Tehillim Psalms';
    const PREVIEW_TEXT_HE = 'תהלים ספר';
    function fontCSS(fontId) {
        return FONT_CSS_MAP[fontId] || `"${_fontIdToDisplay(fontId)}", serif`;
    }
    function _fontIdToDisplay(fontId) {
        // Convert CamelCase ID to display name: "GreatVibes" → "Great Vibes"
        return fontId.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2');
    }
    function fontDisplayName(fontId) {
        const css = FONT_CSS_MAP[fontId];
        return css ? css.split(',')[0].replace(/"/g, '') : _fontIdToDisplay(fontId);
    }

    // ─── Element Properties Panel ──────────────────────────────────
    const elPropsBar = document.getElementById('element-props');
    const propName = document.getElementById('prop-el-name');
    const propX = document.getElementById('prop-x');
    const propY = document.getElementById('prop-y');
    const propW = document.getElementById('prop-w');
    const propH = document.getElementById('prop-h');
    const propRot = document.getElementById('prop-rot');
    const propOpacity = document.getElementById('prop-opacity');
    const propDelete = document.getElementById('prop-delete');

    const propSnapGroup = document.getElementById('prop-snap-group');
    const imageAdjPanel = document.getElementById('image-adjustments');
    const adjBrightness = document.getElementById('adj-brightness');
    const adjContrast = document.getElementById('adj-contrast');
    const adjSaturate = document.getElementById('adj-saturate');
    const adjShadows = document.getElementById('adj-shadows');
    const adjBlackpoint = document.getElementById('adj-blackpoint');
    const adjReset = document.getElementById('adj-reset');

    function showElementProps(el) {
        if (!el) {
            elPropsBar.hidden = true;
            propSnapGroup.hidden = true;
            imageAdjPanel.hidden = true;
            return;
        }
        elPropsBar.hidden = false;
        propName.textContent = el.name || el.type;
        propX.value = el.x.toFixed(2);
        propY.value = el.y.toFixed(2);
        propW.value = el.width.toFixed(2);
        propH.value = el.height.toFixed(2);
        propRot.value = Math.round(el.rotation || 0);
        propOpacity.value = el.opacity != null ? el.opacity : 1;

        // Show snap buttons only for image elements
        const isImage = el.type === 'image';
        propSnapGroup.hidden = !isImage;
        imageAdjPanel.hidden = !isImage;

        // Show inline text/color editor only when a text element is selected.
        // This is the "re-edit text after click-out" affordance — select the
        // text box again and you can change its content right from the bar.
        const isText = el.type === 'text';
        const textGroup = document.getElementById('prop-text-group');
        if (textGroup) {
            textGroup.hidden = !isText;
            if (isText) {
                document.getElementById('prop-text').value = el.text || '';
                document.getElementById('prop-text-color').value = el.color || '#000000';
            }
        }

        if (isImage) {
            adjBrightness.value = el.brightness != null ? el.brightness : 100;
            adjContrast.value = el.contrast != null ? el.contrast : 100;
            adjSaturate.value = el.saturate != null ? el.saturate : 100;
            adjShadows.value = el.shadows != null ? el.shadows : 0;
            adjBlackpoint.value = el.blackPoint != null ? el.blackPoint : 0;
            document.getElementById('adj-brightness-val').textContent = adjBrightness.value;
            document.getElementById('adj-contrast-val').textContent = adjContrast.value;
            document.getElementById('adj-saturate-val').textContent = adjSaturate.value;
            document.getElementById('adj-shadows-val').textContent = adjShadows.value;
            document.getElementById('adj-blackpoint-val').textContent = adjBlackpoint.value;
        }
    }

    // Property inputs update the selected element
    [propX, propY, propW, propH, propRot, propOpacity].forEach(input => {
        input.addEventListener('input', () => {
            const el = interaction.selectedElement;
            if (!el) return;
            el.x = parseFloat(propX.value) || 0;
            el.y = parseFloat(propY.value) || 0;
            el.width = Math.max(0.1, parseFloat(propW.value) || 0.1);
            el.height = Math.max(0.1, parseFloat(propH.value) || 0.1);
            el.rotation = parseFloat(propRot.value) || 0;
            el.opacity = parseFloat(propOpacity.value);
            canvas.draw();
        });
    });

    propDelete.addEventListener('click', () => {
        const el = interaction.selectedElement;
        if (!el) return;
        deleteElement(el);
        interaction.selectedElement = null;
        showElementProps(null);
        canvas.draw();
        scheduleAutoSave();
    });

    // ─── Snap Buttons ──────────────────────────────────────────────
    document.getElementById('prop-snap-spine').addEventListener('click', () => {
        const el = interaction.selectedElement;
        if (!el || !currentSpread) return;
        const s = currentSpread;
        const bandEnabled = document.getElementById('spine-band-enabled').checked;
        const bandLeft = bandEnabled ? (parseFloat(val('spine-band-left')) || 0.5) : 0;
        const bandRight = bandEnabled ? (parseFloat(val('spine-band-right')) || 0.5) : 0;
        el.x = s.spine_x - bandLeft;
        el.y = 0;
        el.width = s.spine_width + bandLeft + bandRight;
        el.height = s.spread_height;
        el.rotation = 0;
        el.fit = 'cover';
        // Place below front/back images but above background (zIndex 1)
        el.zIndex = 1;
        showElementProps(el);
        canvas.draw();
    });

    document.getElementById('prop-snap-front').addEventListener('click', () => {
        const el = interaction.selectedElement;
        if (!el || !currentSpread) return;
        const s = currentSpread;
        el.x = s.front_cover_x;
        el.y = 0;
        el.width = s.spread_width - s.front_cover_x; // front cover to right edge (includes bleed)
        el.height = s.spread_height;
        el.rotation = 0;
        el.fit = 'cover';
        showElementProps(el);
        canvas.draw();
    });

    document.getElementById('prop-snap-back').addEventListener('click', () => {
        const el = interaction.selectedElement;
        if (!el || !currentSpread) return;
        const s = currentSpread;
        el.x = 0;
        el.y = 0;
        el.width = s.spine_x; // left edge to spine start (includes bleed)
        el.height = s.spread_height;
        el.rotation = 0;
        el.fit = 'cover';
        showElementProps(el);
        canvas.draw();
    });

    // ─── Inline text/color editing (props bar) ─────────────────────
    // Lets the user re-edit text content + color after the box has been
    // clicked off and re-selected. Without this, once a text element was
    // deselected there was no way to change its content again from the UI.
    const propTextInput = document.getElementById('prop-text');
    const propTextColor = document.getElementById('prop-text-color');
    if (propTextInput) {
        propTextInput.addEventListener('input', () => {
            const el = interaction.selectedElement;
            if (!el || el.type !== 'text') return;
            el.text = propTextInput.value;
            canvas.draw();
            scheduleAutoSave();
        });
    }
    if (propTextColor) {
        propTextColor.addEventListener('input', () => {
            const el = interaction.selectedElement;
            if (!el || el.type !== 'text') return;
            el.color = propTextColor.value;
            canvas.draw();
            scheduleAutoSave();
        });
    }

    // ─── Layer Controls ────────────────────────────────────────────
    // Peer scope = same type, so images shuffle among images (stay below text)
    // and freeform text shuffles among text (stays above form text).
    function _peers(el) {
        return canvas.elements.filter(e => e.type === el.type);
    }
    function moveLayer(op) {
        const el = interaction.selectedElement;
        if (!el) return;
        const peers = _peers(el).sort((a, b) => a.zIndex - b.zIndex);
        if (peers.length < 2) return;
        const i = peers.indexOf(el);
        if (op === 'front')    { el.zIndex = peers[peers.length - 1].zIndex + 1; }
        else if (op === 'back') { el.zIndex = peers[0].zIndex - 1; }
        else if (op === 'forward' && i < peers.length - 1) {
            const nxt = peers[i + 1];
            [el.zIndex, nxt.zIndex] = [nxt.zIndex, el.zIndex];
        } else if (op === 'backward' && i > 0) {
            const prv = peers[i - 1];
            [el.zIndex, prv.zIndex] = [prv.zIndex, el.zIndex];
        }
        canvas.draw();
    }
    document.getElementById('prop-layer-front').addEventListener('click',    () => moveLayer('front'));
    document.getElementById('prop-layer-forward').addEventListener('click',  () => moveLayer('forward'));
    document.getElementById('prop-layer-backward').addEventListener('click', () => moveLayer('backward'));
    document.getElementById('prop-layer-back').addEventListener('click',     () => moveLayer('back'));

    // ─── Image Adjustment Sliders ──────────────────────────────────
    const adjSliders = [
        { input: adjBrightness, valEl: 'adj-brightness-val', prop: 'brightness' },
        { input: adjContrast, valEl: 'adj-contrast-val', prop: 'contrast' },
        { input: adjSaturate, valEl: 'adj-saturate-val', prop: 'saturate' },
        { input: adjShadows, valEl: 'adj-shadows-val', prop: 'shadows' },
        { input: adjBlackpoint, valEl: 'adj-blackpoint-val', prop: 'blackPoint' },
    ];
    adjSliders.forEach(({ input, valEl, prop }) => {
        input.addEventListener('input', () => {
            const el = interaction.selectedElement;
            if (!el || el.type !== 'image') return;
            el[prop] = parseFloat(input.value);
            document.getElementById(valEl).textContent = input.value;
            canvas.draw();
        });
    });

    adjReset.addEventListener('click', () => {
        const el = interaction.selectedElement;
        if (!el || el.type !== 'image') return;
        el.brightness = 100;
        el.contrast = 100;
        el.saturate = 100;
        el.shadows = 0;
        el.blackPoint = 0;
        showElementProps(el);
        canvas.draw();
    });

    // ─── Color Compliance Validation ───────────────────────────────
    function rgbToCmyk(r, g, b) {
        const r1 = r / 255, g1 = g / 255, b1 = b / 255;
        const k = 1 - Math.max(r1, g1, b1);
        if (k === 1) return [0, 0, 0, 100];
        const c = Math.round((1 - r1 - k) / (1 - k) * 100);
        const m = Math.round((1 - g1 - k) / (1 - k) * 100);
        const y = Math.round((1 - b1 - k) / (1 - k) * 100);
        return [c, m, y, Math.round(k * 100)];
    }

    function validateColor(hex) {
        if (!hex || hex.length < 7) return [];
        const r = parseInt(hex.slice(1, 3), 16);
        const g = parseInt(hex.slice(3, 5), 16);
        const b = parseInt(hex.slice(5, 7), 16);
        const warnings = [];
        const cmyk = rgbToCmyk(r, g, b);
        // Check for very light tints (< 20% of any channel)
        const nonZero = cmyk.filter(v => v > 0);
        if (nonZero.length > 0) {
            const minTint = Math.min(...nonZero);
            if (minTint < 20) {
                warnings.push('Tint below 20% may print inconsistently');
            }
        }
        // Check TAC (Total Area Coverage) for rich blacks
        const tac = cmyk[0] + cmyk[1] + cmyk[2] + cmyk[3];
        if (tac > 270) {
            warnings.push(`TAC ${tac}% exceeds 270% limit`);
        }
        return { cmyk, warnings, tac };
    }

    function updateColorInfo() {
        const infoEl = document.getElementById('color-info');
        if (!infoEl) return;
        const colorInputs = [
            { id: 'bg-color', label: 'BG' },
            { id: 'text-color', label: 'Text' },
            { id: 'accent-color', label: 'Accent' },
            { id: 'spine-color', label: 'Spine' },
            { id: 'spine-text-color', label: 'Spine Text' },
        ];
        let html = '';
        for (const ci of colorInputs) {
            const hex = val(ci.id);
            if (!hex || hex.length < 7) continue;
            const result = validateColor(hex);
            const [c, m, y, k] = result.cmyk;
            let line = `<span class="color-cmyk">${ci.label}: C${c} M${m} Y${y} K${k}</span>`;
            if (result.warnings.length > 0) {
                line += ` <span class="color-warn">${result.warnings.join('; ')}</span>`;
            }
            html += line + '<br>';
        }
        infoEl.innerHTML = html;
    }

    // ─── Hex ↔ Color picker sync ────────────────────────────────
    const globalColorIds = ['bg-color', 'text-color', 'accent-color', 'spine-color', 'spine-text-color'];
    globalColorIds.forEach(id => {
        const picker = document.getElementById(id);
        const hex = document.getElementById(id + '-hex');
        if (picker) {
            picker.addEventListener('input', () => {
                if (hex) hex.value = picker.value;
                updateColorInfo();
            });
            picker.addEventListener('change', () => {
                if (hex) hex.value = picker.value;
                updateColorInfo();
            });
        }
        if (hex) {
            hex.addEventListener('input', () => {
                const v = hex.value.trim();
                if (/^#[0-9a-fA-F]{6}$/.test(v)) {
                    picker.value = v;
                    picker.dispatchEvent(new Event('input', { bubbles: true }));
                }
            });
            // Select all on focus for easy copy/paste
            hex.addEventListener('focus', () => hex.select());
        }
    });

    // ─── Per-field color pickers ────────────────────────────────
    const fieldColorIds = [
        'hebrew-title-color', 'title-color', 'subtitle-color', 'author-color',
        'back-title-color', 'back-text-color', 'back-hebrew-color',
        'spine-hebrew-color',
    ];
    // Track which per-field colors have been manually changed
    const fieldColorChanged = {};
    fieldColorIds.forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener('input', () => {
            fieldColorChanged[id] = true;
            updateContent();
        });
    });
    // When global Text color changes, propagate to all per-field colors not manually set
    document.getElementById('text-color').addEventListener('input', () => {
        const globalColor = val('text-color');
        fieldColorIds.forEach(id => {
            if (!fieldColorChanged[id]) {
                const el = document.getElementById(id);
                if (el) el.value = globalColor;
            }
        });
    });

    // ─── Form Element Position Cache (preserves drag overrides) ─────
    const formElementPositions = {};

    // Removes an element from whichever underlying array holds it (formElements
    // are the layout-driven texts; canvas.elements are freeform). Used by both
    // the props-bar X button and the keyboard Delete handler so they stay in
    // sync.
    function deleteElement(el) {
        if (!el) return;
        const fIdx = canvas.formElements.indexOf(el);
        if (fIdx !== -1) canvas.formElements.splice(fIdx, 1);
        const eIdx = canvas.elements.indexOf(el);
        if (eIdx !== -1) canvas.elements.splice(eIdx, 1);
        // Also drop any fade-list bookkeeping
        const faIdx = fadeElements.indexOf(el);
        if (faIdx !== -1) fadeElements.splice(faIdx, 1);
    }

    // Set up freeform canvas interaction
    const interaction = new InteractionManager(document.getElementById('cover-canvas'), {
        getElements: () => [...canvas.formElements, ...canvas.elements],
        onDelete: (el) => {
            deleteElement(el);
            canvas.draw();
            scheduleAutoSave();
        },
        getSpread: () => currentSpread,
        getDpi: () => canvas.dpi,
        getZoom: () => canvas.zoom,
        onChange: (el) => {
            // Store position overrides for layout elements
            if (el && el._layout && el.name) {
                formElementPositions[el.name] = {
                    x: el.x, y: el.y, width: el.width, height: el.height,
                    rotation: el.rotation,
                };
            }
            canvas.draw();
            showElementProps(interaction.selectedElement);
            scheduleAutoSave();
        },
        onSelect: (el) => {
            showElementProps(el);
        },
        hitTestSlot: (ix, iy) => canvas.hitTestSlot(ix, iy),
        getSlotBounds: (slot) => canvas.getSlotBounds(slot),
        onSlotPan: (slot, dx, dy) => {
            const slotAdj = { front: 'frontImageAdj', back: 'backImageAdj', spine: 'spineImageAdj',
                              wrap: 'wrapImageAdj', wrap_no_spine: 'wrapNoSpineImageAdj' };
            const adj = canvas[slotAdj[slot]];
            if (!adj) return;
            adj.panX = (adj.panX || 0) + dx;
            adj.panY = (adj.panY || 0) + dy;
            canvas.draw();
        },
        onSlotZoom: (slot, factor) => {
            const slotAdj = { front: 'frontImageAdj', back: 'backImageAdj', spine: 'spineImageAdj',
                              wrap: 'wrapImageAdj', wrap_no_spine: 'wrapNoSpineImageAdj' };
            const adj = canvas[slotAdj[slot]];
            if (!adj) return;
            adj.imageZoom = Math.max(0.5, Math.min(5, (adj.imageZoom || 1) * factor));
            canvas.draw();
        },
    });
    canvas.setInteraction(interaction);

    // ─── Add Element Buttons ──────────────────────────────────────
    document.getElementById('btn-add-text').addEventListener('click', () => {
        if (!currentSpread) return;
        const s = currentSpread;
        const frontX = s.front_cover_x;
        const trimW = s.trim_width;
        const topTrim = s.bleed + (s.wrap || 0);
        const el = createTextElement({
            name: 'New Text',
            text: 'Text',
            x: frontX + trimW * 0.2,
            y: topTrim + s.trim_height * 0.4,
            width: trimW * 0.6,
            height: 0.5,
            fontSize: 18,
            color: '#000000',
            zIndex: canvas.elements.length,
        });
        canvas.elements.push(el);
        interaction.selectedElement = el;
        showElementProps(el);
        canvas.draw();
        scheduleAutoSave();
    });

    document.getElementById('btn-add-shape').addEventListener('click', () => {
        if (!currentSpread) return;
        const s = currentSpread;
        const frontX = s.front_cover_x;
        const topTrim = s.bleed + (s.wrap || 0);
        const el = createShapeElement({
            name: 'Rectangle',
            x: frontX + s.trim_width * 0.2,
            y: topTrim + s.trim_height * 0.3,
            width: s.trim_width * 0.6,
            height: s.trim_height * 0.3,
            fillColor: 'rgba(212,175,55,0.15)',
            strokeColor: '#d4af37',
            strokeWidth: 1,
            zIndex: canvas.elements.length,
        });
        canvas.elements.push(el);
        interaction.selectedElement = el;
        showElementProps(el);
        canvas.draw();
        scheduleAutoSave();
    });

    // Placement picker modal — resolves to 'front' | 'back' | 'spine' | 'wrap' or null
    function pickPlacement() {
        return new Promise(resolve => {
            const modal = document.getElementById('placement-modal');
            const close = () => {
                modal.hidden = true;
                modal.querySelectorAll('[data-placement]').forEach(b => b.onclick = null);
                modal.querySelector('#placement-modal-close').onclick = null;
                modal.querySelector('.modal-backdrop').onclick = null;
            };
            modal.querySelectorAll('[data-placement]').forEach(btn => {
                btn.onclick = () => { const v = btn.dataset.placement; close(); resolve(v); };
            });
            modal.querySelector('#placement-modal-close').onclick = () => { close(); resolve(null); };
            modal.querySelector('.modal-backdrop').onclick = () => { close(); resolve(null); };
            modal.hidden = false;
        });
    }

    // Size/position for a freeform image element based on placement choice.
    // `extendEdges` tells the renderer to fill the area outside these bounds by
    // stretching the image's edge pixels — used for the "wrap-extend" mode where
    // the real image stays on the front cover but spine + back are filled as bleed.
    function placementGeometry(placement, s) {
        if (placement === 'back')        return { x: 0,                y: 0, width: s.spine_x,                        height: s.spread_height, zIndex: 1, extendEdges: false };
        if (placement === 'spine')       return { x: s.spine_x,        y: 0, width: s.spine_width,                    height: s.spread_height, zIndex: 1, extendEdges: false };
        if (placement === 'wrap')        return { x: 0,                y: 0, width: s.spread_width,                   height: s.spread_height, zIndex: 0, extendEdges: false };
        if (placement === 'wrap-extend') return { x: s.front_cover_x,  y: 0, width: s.spread_width - s.front_cover_x, height: s.spread_height, zIndex: 0, extendEdges: true };
        return                                  { x: s.front_cover_x,  y: 0, width: s.spread_width - s.front_cover_x, height: s.spread_height, zIndex: 1, extendEdges: false };  // front
    }

    document.getElementById('btn-add-image').addEventListener('click', () => {
        if (!currentSpread) return;
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/*';
        input.addEventListener('change', async () => {
            if (!input.files.length) return;

            const placement = await pickPlacement();
            if (!placement) return;  // user cancelled

            const fd = new FormData();
            fd.append('file', input.files[0]);
            try {
                const r = await (await fetch('/api/upload-image', { method: 'POST', body: fd })).json();
                if (r.error) { alert(r.error); return; }

                if (r.ppi_warning) {
                    showStatus(r.ppi_warning, 'error');
                }

                const s = currentSpread;
                const geom = placementGeometry(placement, s);
                const el = createImageElement({
                    name: input.files[0].name.replace(/\.[^.]+$/, ''),
                    src: r.url,
                    filename: r.filename,
                    x: geom.x,
                    y: geom.y,
                    width: geom.width,
                    height: geom.height,
                    fit: 'cover',
                    zIndex: geom.zIndex,
                    extendEdges: geom.extendEdges,
                });

                const img = new Image();
                img.crossOrigin = 'anonymous';
                img.onload = () => {
                    el._imgObj = img;
                    canvas.elements.push(el);
                    interaction.selectedElement = el;
                    showElementProps(el);
                    canvas.draw();
                    scheduleAutoSave();
                };
                img.src = r.url;
            } catch (err) { alert('Upload failed: ' + err.message); }
        });
        input.click();
    });

    // ─── Lock toggle (disable hit-testing so two-finger scroll pans the preview) ───
    const lockBtn = document.getElementById('btn-lock-canvas');
    const lockLabel = document.getElementById('lock-canvas-label');
    lockBtn.addEventListener('click', () => {
        interaction.locked = !interaction.locked;
        lockLabel.textContent = interaction.locked ? 'Locked' : 'Unlocked';
        lockBtn.classList.toggle('btn-active', interaction.locked);
        lockBtn.title = interaction.locked
            ? 'Canvas locked — click to unlock and edit'
            : 'Lock the canvas so two-finger scroll pans the preview without moving images';
        // Drop any in-flight selection state when locking
        if (interaction.locked) {
            interaction.selectedElements = [];
            interaction.selectedSlot = null;
            showElementProps(null);
            canvas.draw();
        }
    });

    // ─── Reset Layout Positions ─────────────────────────────────
    document.getElementById('btn-to-elements').addEventListener('click', () => {
        // Clear cached position overrides to reset all text to default positions
        Object.keys(formElementPositions).forEach(k => delete formElementPositions[k]);
        updateContent();
    });

    // ─── Fade Overlays ──────────────────────────────────────────
    const fadeElements = [];
    const fadeListEl = document.getElementById('fade-list');

    function addFadeOverlay(props = {}) {
        if (!currentSpread) return;

        const el = createFadeElement({
            name: `Fade ${fadeElements.length + 1}`,
            fadeColor: '#ffffff',
            fadeSpread: 50,
            fadeDensity: 80,
            opacity: 0.8,
            zIndex: canvas.elements.length,
            ...props,
        });

        // If position wasn't provided via props, auto-position based on target/mode
        if (props.x == null) {
            repositionFade(el, el.fadeMode);
        }

        fadeElements.push(el);
        canvas.elements.push(el);
        renderFadeControls();
        canvas.draw();
        scheduleAutoSave();
        return el;
    }

    function removeFadeOverlay(idx) {
        const el = fadeElements[idx];
        fadeElements.splice(idx, 1);
        const ci = canvas.elements.indexOf(el);
        if (ci !== -1) canvas.elements.splice(ci, 1);
        // Deselect if this fade was selected
        if (interaction.selectedElements.includes(el)) {
            interaction.selectedElements = interaction.selectedElements.filter(e => e !== el);
            showElementProps(interaction.selectedElement);
        }
        renderFadeControls();
        canvas.draw();
    }

    function renderFadeControls() {
        fadeListEl.innerHTML = fadeElements.map((el, i) => `
            <div class="fade-item" data-fade-idx="${i}">
                <div class="fade-item-header">
                    <select class="input" data-fade-prop="fadeMode" style="font-size:11px;height:26px">
                        <option value="solid" ${el.fadeMode === 'solid' ? 'selected' : ''}>Solid Fill</option>
                        <option value="bottom-up" ${el.fadeMode === 'bottom-up' ? 'selected' : ''}>Bottom-Up Fade</option>
                        <option value="band" ${el.fadeMode === 'band' ? 'selected' : ''}>Soft Band</option>
                        <option value="radial-oval" ${(el.fadeMode === 'radial-oval' || el.fadeMode === 'glow-rect') ? 'selected' : ''}>Radial Oval</option>
                        <option value="radial-vertical" ${el.fadeMode === 'radial-vertical' ? 'selected' : ''}>Vertical Oval (Spine)</option>
                        <option value="nameplate" ${el.fadeMode === 'nameplate' ? 'selected' : ''}>Nameplate</option>
                    </select>
                    <input type="color" class="input-color-sm" value="${el.fadeColor}" data-fade-prop="fadeColor" title="Fade color">
                    <button class="fade-eyedropper-btn" data-fade-idx="${i}" title="Pick color from canvas">
                        <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><path d="M13.4 2.6a2 2 0 00-2.8 0L9.2 4l-.7-.7a1 1 0 00-1.4 0l-.4.4a1 1 0 000 1.4l.7.7-5.1 5.1a1 1 0 00-.3.5l-.8 3a.5.5 0 00.6.6l3-.8a1 1 0 00.5-.3l5.1-5.1.7.7a1 1 0 001.4 0l.4-.4a1 1 0 000-1.4L12 7.4l1.4-1.4a2 2 0 000-2.8z" stroke="currentColor" stroke-width="1.2"/></svg>
                    </button>
                    <button class="fade-remove-btn" title="Remove fade" data-fade-remove="${i}">&times;</button>
                </div>
                <div class="fade-item-row">
                    <label>Target</label>
                    <select class="input fade-target-select" data-fade-prop="fadeTarget" style="font-size:10px;height:24px;flex:1">
                        <option value="front" ${el.fadeTarget === 'front' ? 'selected' : ''}>Front Cover</option>
                        <option value="back" ${el.fadeTarget === 'back' ? 'selected' : ''}>Back Cover</option>
                        <option value="spine" ${el.fadeTarget === 'spine' ? 'selected' : ''}>Spine Only</option>
                        <option value="wrap" ${el.fadeTarget === 'wrap' ? 'selected' : ''}>Full Wrap (with spine)</option>
                        <option value="wrap_no_spine" ${el.fadeTarget === 'wrap_no_spine' ? 'selected' : ''}>Full Wrap (no spine)</option>
                    </select>
                </div>
                <div class="fade-item-row">
                    <label>Start</label>
                    <input type="range" min="0" max="80" value="${el.fadeStart || 0}" data-fade-prop="fadeStart">
                    <span class="fade-val">${el.fadeStart || 0}</span>
                </div>
                <div class="fade-item-row">
                    <label>Spread</label>
                    <input type="range" min="5" max="100" value="${el.fadeSpread}" data-fade-prop="fadeSpread">
                    <span class="fade-val">${el.fadeSpread}</span>
                </div>
                <div class="fade-item-row">
                    <label>Density</label>
                    <input type="range" min="5" max="100" value="${el.fadeDensity}" data-fade-prop="fadeDensity">
                    <span class="fade-val">${el.fadeDensity}</span>
                </div>
                <div class="fade-item-row">
                    <label>Opacity</label>
                    <input type="range" min="0" max="100" value="${Math.round((el.opacity || 1) * 100)}" data-fade-prop="opacity">
                    <span class="fade-val">${Math.round((el.opacity || 1) * 100)}</span>
                </div>
                <div class="fade-item-row" style="${['radial-oval','glow-rect','radial-vertical','nameplate'].includes(el.fadeMode) ? '' : 'display:none'}">
                    <label>Scale X</label>
                    <input type="range" min="10" max="200" value="${el.fadeScaleX || 100}" data-fade-prop="fadeScaleX">
                    <span class="fade-val">${el.fadeScaleX || 100}</span>
                </div>
                <div class="fade-item-row" style="${['radial-oval','glow-rect','radial-vertical','nameplate'].includes(el.fadeMode) ? '' : 'display:none'}">
                    <label>Scale Y</label>
                    <input type="range" min="10" max="200" value="${el.fadeScaleY || 100}" data-fade-prop="fadeScaleY">
                    <span class="fade-val">${el.fadeScaleY || 100}</span>
                </div>
            </div>
        `).join('');

        // Wire events
        fadeListEl.querySelectorAll('.fade-item').forEach(item => {
            const idx = parseInt(item.dataset.fadeIdx);
            const el = fadeElements[idx];
            if (!el) return;

            // Click on fade item header to select it on canvas
            item.querySelector('.fade-item-header').addEventListener('click', e => {
                if (e.target.closest('select, input, button')) return; // don't interfere with controls
                interaction.selectedElements = [el];
                interaction.opts.onSelect(el);
                canvas.draw();
            });

            // Mode change
            item.querySelector('select[data-fade-prop="fadeMode"]').addEventListener('change', e => {
                el.fadeMode = e.target.value;
                repositionFade(el, e.target.value);
                // Show/hide scale sliders for oval/nameplate modes
                const showScale = ['radial-oval','glow-rect','radial-vertical','nameplate'].includes(e.target.value);
                item.querySelectorAll('[data-fade-prop="fadeScaleX"], [data-fade-prop="fadeScaleY"]').forEach(s => {
                    s.closest('.fade-item-row').style.display = showScale ? '' : 'none';
                });
                canvas.draw();
            });

            // Color
            item.querySelector('[data-fade-prop="fadeColor"]').addEventListener('input', e => {
                el.fadeColor = e.target.value;
                canvas.draw();
            });

            // Target dropdown
            item.querySelector('select[data-fade-prop="fadeTarget"]').addEventListener('change', e => {
                el.fadeTarget = e.target.value;
                repositionFade(el, el.fadeMode);
                canvas.draw();
            });

            // Eyedropper
            item.querySelector('.fade-eyedropper-btn').addEventListener('click', () => {
                startEyedropper(idx);
            });

            // Sliders
            item.querySelectorAll('input[type="range"]').forEach(slider => {
                slider.addEventListener('input', () => {
                    const prop = slider.dataset.fadeProp;
                    const v = parseFloat(slider.value);
                    if (prop === 'opacity') {
                        el.opacity = v / 100;
                    } else {
                        el[prop] = v;
                    }
                    slider.nextElementSibling.textContent = Math.round(v);
                    canvas.draw();
                });
            });

            // Remove
            const removeBtn = item.querySelector('.fade-remove-btn');
            if (removeBtn) removeBtn.addEventListener('click', () => removeFadeOverlay(idx));
        });
    }

    // ─── Eyedropper (pick color from canvas) ────────────────────
    let eyedropperFadeIdx = null;
    let eyedropperActive = false;

    function startEyedropper(fadeIdx) {
        eyedropperFadeIdx = fadeIdx;
        eyedropperActive = true;
        document.getElementById('cover-canvas').style.cursor = 'crosshair';
    }

    document.getElementById('cover-canvas').addEventListener('click', e => {
        if (!eyedropperActive || eyedropperFadeIdx == null) return;
        e.stopPropagation();

        const rect = canvas.canvas.getBoundingClientRect();
        const r = window.devicePixelRatio || 1;
        const cx = (e.clientX - rect.left) * r;
        const cy = (e.clientY - rect.top) * r;

        // Temporarily hide fades to sample the underlying image/background
        const fadesToHide = fadeElements.filter(f => f.visible !== false);
        fadesToHide.forEach(f => f.visible = false);
        const guidesWere = canvas.showGuides;
        canvas.showGuides = false;
        canvas.draw();

        const pixel = canvas.ctx.getImageData(cx, cy, 1, 1).data;

        fadesToHide.forEach(f => f.visible = true);
        canvas.showGuides = guidesWere;
        canvas.draw();

        const hex = '#' + [pixel[0], pixel[1], pixel[2]].map(v => v.toString(16).padStart(2, '0')).join('');

        const el = fadeElements[eyedropperFadeIdx];
        if (el) {
            el.fadeColor = hex;
            renderFadeControls();
            canvas.draw();
        }

        eyedropperActive = false;
        eyedropperFadeIdx = null;
        document.getElementById('cover-canvas').style.cursor = '';
    }, true);

    function repositionFade(el, mode) {
        if (!currentSpread) return;
        const s = currentSpread;
        const bleed = s.bleed;
        const wrap = s.wrap || 0;
        const trimW = s.trim_width;
        const trimH = s.trim_height;
        const spineX = s.spine_x;
        const spineW = s.spine_width;
        const frontX = s.front_cover_x;
        const backX = s.back_cover_x;
        const topTrim = bleed + wrap;
        const target = el.fadeTarget || 'front';

        // Determine x/width based on target zone
        let tx, tw, ty, th;
        if (target === 'front') {
            tx = frontX; tw = trimW + (wrap || 0) + bleed; // front cover to right edge (include bleed)
        } else if (target === 'back') {
            tx = 0; tw = spineX; // left edge to spine (include bleed)
        } else if (target === 'spine') {
            tx = spineX; tw = spineW;
        } else if (target === 'wrap') {
            tx = 0; tw = s.spread_width; // entire spread including bleeds
        } else if (target === 'wrap_no_spine') {
            // Back + front, skip spine — we'll position on back side; user can add second fade for front
            tx = 0; tw = s.spread_width;
        } else {
            tx = 0; tw = s.spread_width;
        }

        ty = (target === 'wrap' || target === 'wrap_no_spine') ? 0 : topTrim;
        th = (target === 'wrap' || target === 'wrap_no_spine') ? s.spread_height : trimH;

        if (mode === 'band') {
            el.x = tx; el.y = ty + th * 0.3;
            el.width = tw; el.height = th * 0.4;
        } else if (mode === 'radial-vertical') {
            el.x = tx; el.y = ty;
            el.width = tw; el.height = th;
        } else if (mode === 'radial-oval' || mode === 'glow-rect') {
            el.x = tx; el.y = ty;
            el.width = tw; el.height = th;
        } else {
            el.x = tx; el.y = ty;
            el.width = tw; el.height = th;
        }
    }

    document.getElementById('btn-add-fade').addEventListener('click', () => addFadeOverlay());

    let fonts = [];
    let frontImageFilename = null;
    let backImageFilename = null;
    let spineImageFilename = null;
    let wrapImageFilename = null;
    let wrapNoSpineImageFilename = null;
    let frontOriginalUrl = null;
    let backOriginalUrl = null;
    let spineOriginalUrl = null;
    let wrapOriginalUrl = null;
    let wrapNoSpineOriginalUrl = null;
    let spineOverride = null;  // Set by Lulu template import, cleared on manual spec change

    // Maps a slot name to its "remembered original URL" var so the Edit button
    // can re-open the cropper with the source image instead of the already-
    // cropped output. Reset alongside the filename trackers.
    function getSlotOriginalUrl(slot) {
        return { front: frontOriginalUrl, back: backOriginalUrl,
                 spine: spineOriginalUrl, wrap: wrapOriginalUrl,
                 wrap_no_spine: wrapNoSpineOriginalUrl }[slot] || null;
    }
    function setSlotOriginalUrl(slot, url) {
        if (slot === 'front') frontOriginalUrl = url;
        else if (slot === 'back') backOriginalUrl = url;
        else if (slot === 'spine') spineOriginalUrl = url;
        else if (slot === 'wrap') wrapOriginalUrl = url;
        else if (slot === 'wrap_no_spine') wrapNoSpineOriginalUrl = url;
    }

    // ─── Wire up Import Lulu Template early (before async init) ────
    const templateFileInput = document.getElementById('template-file-input');
    const templateStatus = document.getElementById('template-status');

    document.getElementById('btn-import-template').addEventListener('click', (e) => {
        e.stopPropagation();
        templateFileInput.click();
    });

    templateFileInput.addEventListener('change', async () => {
        const file = templateFileInput.files[0];
        if (!file) return;
        templateFileInput.value = '';  // reset so same file can be re-selected

        templateStatus.textContent = 'Parsing...';
        templateStatus.className = 'template-status';

        const fd = new FormData();
        fd.append('file', file);

        try {
            const resp = await fetch('/api/upload-template', { method: 'POST', body: fd });
            const result = await resp.json();
            if (result.error) {
                templateStatus.textContent = result.error;
                templateStatus.className = 'template-status error';
                return;
            }

            // Auto-populate form fields
            if (result.trim_name) {
                // Handle × vs x in trim name
                const trimSelect = document.getElementById('trim-size');
                let matched = false;
                for (const opt of trimSelect.options) {
                    if (opt.value.replace(/×/g, 'x') === result.trim_name.replace(/×/g, 'x')) {
                        trimSelect.value = opt.value;
                        matched = true;
                        break;
                    }
                }
                if (!matched) trimSelect.value = result.trim_name;
            }
            if (result.page_count) document.getElementById('page-count').value = result.page_count;
            if (result.binding) document.getElementById('binding').value = result.binding;
            if (result.paper_type) document.getElementById('paper-type').value = result.paper_type;

            // Use Lulu's exact spine width
            if (result.spine_width) spineOverride = result.spine_width;

            await recalculate();

            // Programmatically setting .value above does NOT fire 'change'
            // events, so the normal input handlers (which call scheduleAutoSave)
            // never run. Without this explicit call, the new page count /
            // binding / paper type / spineOverride get rendered into the
            // current session but never persisted to the project file — on
            // reload, the project reverts to the old values.
            scheduleAutoSave();

            let statusText = `${result.trim_name || 'Unknown'}, ${result.page_count}pp, ${result.binding}, spine ${result.spine_width}"`;
            if (result.paper_type_confident === false) {
                statusText += ' (paper type is a guess)';
            }
            templateStatus.textContent = statusText;
            templateStatus.className = 'template-status success';
        } catch (e) {
            templateStatus.textContent = 'Upload failed: ' + e.message;
            templateStatus.className = 'template-status error';
        }
    });

    // ─── Initialize ─────────────────────────────────────────────────
    const [trimSizes, paperTypes, fontData] = await Promise.all([
        fetchJSON('/api/trim-sizes'),
        fetchJSON('/api/paper-types'),
        fetchJSON('/api/fonts'),
    ]);

    fonts = fontData.fonts || [];

    // Merge server-provided CSS map into FONT_CSS_MAP (fills in any fonts not hardcoded)
    const FONT_STYLES_MAP = {};
    if (fontData.css_map) {
        Object.entries(fontData.css_map).forEach(([id, cssFamily]) => {
            if (!FONT_CSS_MAP[id]) FONT_CSS_MAP[id] = cssFamily;
        });
    }
    if (fontData.styles_map) {
        Object.assign(FONT_STYLES_MAP, fontData.styles_map);
    }

    // Preload all local fonts so they're available for canvas rendering.
    // Canvas ctx.font does NOT trigger @font-face downloads — fonts must be
    // explicitly loaded first via the document.fonts API.
    if (document.fonts && fontData.css_map) {
        const loadPromises = [];
        for (const [id, cssFamily] of Object.entries(fontData.css_map)) {
            const family = cssFamily.split(',')[0].trim(); // e.g. '"Great Vibes"'
            const styles = fontData.styles_map?.[id];
            const weights = styles?.weights || [400];
            for (const w of weights) {
                loadPromises.push(document.fonts.load(`${w} 16px ${family}`).catch(() => {}));
                if (styles?.italic) {
                    loadPromises.push(document.fonts.load(`italic ${w} 16px ${family}`).catch(() => {}));
                }
            }
        }
        // Don't await — let fonts load in parallel while UI initializes.
        // Redraw canvas once all fonts are ready.
        Promise.all(loadPromises).then(() => {
            console.log(`[Fonts] Preloaded ${loadPromises.length} font variants`);
            if (canvas) canvas.draw();
        });
    }

    // Force-load a font family into document.fonts so the canvas can paint with
    // it. Canvas ctx.font silently falls back when @font-face hasn't been
    // fetched, and once a frame is drawn it doesn't re-render — so any font
    // change *must* await the load before redrawing or the user sees no change.
    async function ensureFontLoaded(fontId) {
        if (!fontId || !document.fonts) return;
        const cssFamily = FONT_CSS_MAP[fontId] || `"${_fontIdToDisplay(fontId)}", serif`;
        const family = cssFamily.split(',')[0].trim();
        const styles = FONT_STYLES_MAP[fontId];
        const weights = styles?.weights?.length ? styles.weights : [400, 700];
        const loads = [];
        for (const w of weights) {
            loads.push(document.fonts.load(`${w} 16px ${family}`).catch(() => {}));
            if (styles?.italic) {
                loads.push(document.fonts.load(`italic ${w} 16px ${family}`).catch(() => {}));
            }
        }
        try { await Promise.all(loads); } catch (_) {}
    }

    // Update a weight <select> and italic checkbox based on a font's available styles
    function updateFontStyleControls(fontId, weightSelectId, italicCheckboxId) {
        const styles = FONT_STYLES_MAP[fontId];
        const weightSelect = document.getElementById(weightSelectId);
        const italicCheckbox = document.getElementById(italicCheckboxId);
        if (!weightSelect) return;

        const currentWeight = weightSelect.value;
        // Show/hide weight options based on available weights
        Array.from(weightSelect.options).forEach(opt => {
            if (styles) {
                opt.disabled = !styles.weights.includes(parseInt(opt.value));
                opt.style.display = opt.disabled ? 'none' : '';
            } else {
                // Unknown font (system font) — show all
                opt.disabled = false;
                opt.style.display = '';
            }
        });
        // If current selection is no longer available, snap to nearest
        if (styles && !styles.weights.includes(parseInt(currentWeight))) {
            const nearest = styles.weights.reduce((a, b) =>
                Math.abs(b - parseInt(currentWeight)) < Math.abs(a - parseInt(currentWeight)) ? b : a
            );
            weightSelect.value = nearest;
        }

        // Update italic checkbox
        if (italicCheckbox && styles) {
            const weight = parseInt(weightSelect.value);
            const italicAvailable = (weight >= 600) ? styles.boldItalic : styles.italic;
            italicCheckbox.disabled = !italicAvailable;
            if (!italicAvailable) italicCheckbox.checked = false;
            italicCheckbox.parentElement.style.opacity = italicAvailable ? '1' : '0.4';
        } else if (italicCheckbox && !styles) {
            italicCheckbox.disabled = false;
            italicCheckbox.parentElement.style.opacity = '1';
        }
    }

    // Populate trim size dropdown
    const trimSelect = document.getElementById('trim-size');
    trimSizes.forEach(ts => {
        const opt = document.createElement('option');
        opt.value = ts.name;
        opt.textContent = ts.name;
        if (ts.name.includes('US Trade') || ts.name.includes('6×9')) opt.selected = true;
        trimSelect.appendChild(opt);
    });

    // Populate paper type dropdown
    const paperSelect = document.getElementById('paper-type');
    paperTypes.forEach(pt => {
        const opt = document.createElement('option');
        opt.value = pt.id;
        opt.textContent = `${pt.label} (${pt.thickness}"/page)`;
        paperSelect.appendChild(opt);
    });

    // Populate font dropdowns organized by style category
    function populateFontSelect(select, allFonts) {
        const defaultFont = select.dataset.default || 'EBGaramond';
        const lang = select.dataset.lang || 'en';
        const categories = lang === 'he' ? FONT_CATEGORIES_HE : FONT_CATEGORIES_EN;

        const categorized = new Set();

        // Add each category as an optgroup
        Object.entries(categories).forEach(([label, fontIds]) => {
            const group = document.createElement('optgroup');
            group.label = label;
            fontIds.forEach(f => {
                if (!allFonts.includes(f)) return; // skip if not installed
                const opt = document.createElement('option');
                opt.value = f;
                opt.textContent = fontDisplayName(f);
                if (f === defaultFont) opt.selected = true;
                group.appendChild(opt);
                categorized.add(f);
            });
            if (group.children.length > 0) select.appendChild(group);
        });

        // "Other" group for any remaining uncategorized fonts
        const otherFonts = allFonts.filter(f => !categorized.has(f));
        if (otherFonts.length > 0) {
            const otherGroup = document.createElement('optgroup');
            otherGroup.label = 'Other';
            otherFonts.forEach(f => {
                const opt = document.createElement('option');
                opt.value = f;
                opt.textContent = fontDisplayName(f);
                if (f === defaultFont) opt.selected = true;
                otherGroup.appendChild(opt);
            });
            select.appendChild(otherGroup);
        }
    }
    document.querySelectorAll('.font-select').forEach(s => populateFontSelect(s, fonts));

    // Wire spine font selects to update weight/italic controls
    const _spineStylePairs = [
        { font: 'spine-font', weight: 'spine-weight', italic: 'spine-italic' },
        { font: 'spine-hebrew-font', weight: 'spine-hebrew-weight', italic: 'spine-hebrew-italic' },
    ];
    _spineStylePairs.forEach(({ font, weight, italic }) => {
        const fontSelect = document.getElementById(font);
        const weightSelect = document.getElementById(weight);
        if (fontSelect) {
            fontSelect.addEventListener('change', () => updateFontStyleControls(fontSelect.value, weight, italic));
            // Also update when weight changes (to re-check italic availability)
            if (weightSelect) weightSelect.addEventListener('change', () => updateFontStyleControls(fontSelect.value, weight, italic));
        }
    });

    // Wire font size sliders to display values
    document.querySelectorAll('.font-size-slider').forEach(slider => {
        const valSpan = slider.nextElementSibling;
        if (valSpan && valSpan.classList.contains('font-size-val')) {
            slider.addEventListener('input', () => { valSpan.textContent = slider.value; });
        }
    });
    // Wire spacing sliders to display values
    document.querySelectorAll('.spacing-slider').forEach(slider => {
        const valSpan = slider.nextElementSibling;
        if (valSpan && valSpan.classList.contains('spacing-val')) {
            slider.addEventListener('input', () => { valSpan.textContent = slider.value; });
        }
    });

    // ─── Spine offset numeric inputs (two-way sync) + Reset button + readout ───
    document.querySelectorAll('.spine-offset-num').forEach(num => {
        const slider = document.getElementById(num.dataset.target);
        if (!slider) return;
        // num → slider
        num.addEventListener('input', () => {
            const v = num.value === '' ? 0 : parseInt(num.value, 10);
            if (Number.isNaN(v)) return;
            const min = parseInt(slider.min, 10), max = parseInt(slider.max, 10);
            const clamped = Math.max(min, Math.min(max, v));
            slider.value = clamped;
            slider.dispatchEvent(new Event('input', { bubbles: true }));
        });
        // slider → num
        slider.addEventListener('input', () => {
            if (document.activeElement !== num) num.value = slider.value;
        });
    });

    function updateSpineOffsetReadout() {
        const readout = document.getElementById('spine-offset-readout');
        if (!readout) return;
        const v = id => parseInt(document.getElementById(id).value, 10) || 0;
        const sx = v('spine-offset-x'), sy = v('spine-offset-y');
        const ex = v('spine-eng-offset-x'), ey = v('spine-eng-offset-y');
        const hx = v('spine-heb-offset-x'), hy = v('spine-heb-offset-y');
        const fmt = n => (n > 0 ? `+${n}` : `${n}`);
        readout.innerHTML =
            `Eng: X ${fmt(sx + ex)}pt, Y ${fmt(sy + ey)}pt<br>` +
            `Heb: X ${fmt(sx + hx)}pt, Y ${fmt(sy + hy)}pt`;
    }
    ['spine-offset-x','spine-offset-y','spine-eng-offset-x','spine-eng-offset-y','spine-heb-offset-x','spine-heb-offset-y']
        .forEach(id => document.getElementById(id).addEventListener('input', updateSpineOffsetReadout));
    updateSpineOffsetReadout();

    document.getElementById('btn-spine-center').addEventListener('click', () => {
        ['spine-offset-x','spine-offset-y','spine-eng-offset-x','spine-eng-offset-y','spine-heb-offset-x','spine-heb-offset-y']
            .forEach(id => {
                const el = document.getElementById(id);
                el.value = 0;
                el.dispatchEvent(new Event('input', { bubbles: true }));
            });
        document.querySelectorAll('.spine-offset-num').forEach(n => { n.value = 0; });
        updateSpineOffsetReadout();
        showStatus('Spine offsets reset to center', 'success');
    });

    // ─── Zoom (must be before recalculate) ─────────────────────
    const zoomLabel = document.getElementById('zoom-level');
    function setZoomLabel(z) { zoomLabel.textContent = `${Math.round(z * 100)}%`; }

    document.getElementById('zoom-in').addEventListener('click', () => setZoomLabel(canvas.setZoom(canvas.zoom + 0.1)));
    document.getElementById('zoom-out').addEventListener('click', () => setZoomLabel(canvas.setZoom(canvas.zoom - 0.1)));
    document.getElementById('zoom-fit').addEventListener('click', () => setZoomLabel(canvas.fitToContainer()));
    window.addEventListener('resize', () => setZoomLabel(canvas.fitToContainer()));

    // Sidebar collapse toggles. Hiding a panel widens .panel-preview;
    // a fitToContainer() then re-centers the cover at the natural fit zoom.
    function toggleSidebar(panelSelector, btn, expandedGlyph, collapsedGlyph) {
        const panel = document.querySelector(panelSelector);
        if (!panel) return;
        panel.classList.toggle('collapsed');
        const collapsed = panel.classList.contains('collapsed');
        btn.textContent = collapsed ? collapsedGlyph : expandedGlyph;
        btn.title = collapsed ? 'Expand panel' : 'Collapse panel';
        // Wait for layout to settle, then refit
        requestAnimationFrame(() => setZoomLabel(canvas.fitToContainer()));
    }
    const leftBtn  = document.getElementById('toggle-left-panel');
    const rightBtn = document.getElementById('toggle-right-panel');
    leftBtn.addEventListener('click',  () => toggleSidebar('.panel-settings', leftBtn,  '«', '»'));
    rightBtn.addEventListener('click', () => toggleSidebar('.panel-content',  rightBtn, '»', '«'));

    // Load saved config first (populates form fields before recalculate reads them)
    let savedConfig = null;
    try {
        savedConfig = await fetchJSON('/api/load-config');
        if (savedConfig && Object.keys(savedConfig).length > 0) {
            // Apply form values only (no image/fade restoration yet — need currentSpread)
            Object.entries(savedConfig).forEach(([key, value]) => {
                if (key.startsWith('_')) return;
                const el = document.getElementById(key);
                if (!el) return;
                if (el.type === 'checkbox') el.checked = value;
                else el.value = value;
            });
            const _sbc = document.getElementById('spine-band-controls');
            if (_sbc) _sbc.hidden = !document.getElementById('spine-band-enabled').checked;
        }
    } catch (e) {}

    // Initialize spine font style controls (after config restore so correct font is selected)
    _spineStylePairs.forEach(({ font, weight, italic }) => {
        const fontSelect = document.getElementById(font);
        if (fontSelect) updateFontStyleControls(fontSelect.value, weight, italic);
    });

    // Initial calculation (uses restored form values for trim size, page count, etc.)
    await recalculate();

    // Now apply full config (images, fades, adjustments — currentSpread is set)
    if (savedConfig && Object.keys(savedConfig).length > 0) {
        _suppressAutoSave = true;
        applyConfig(savedConfig);
        // applyConfig may restore a Lulu spineOverride; rerun the calc so the
        // spread reflects it. Without this re-calc the override sits in the
        // session variable but never reaches the spread/canvas geometry.
        if (spineOverride) await recalculate();
        updateContent();
        _suppressAutoSave = false;
    }

    updateColorInfo();
    requestAnimationFrame(() => canvas.fitToContainer());

    // ─── All input IDs that affect the preview ──────────────────
    const specInputs = ['trim-size', 'page-count', 'paper-type', 'binding'];
    const contentInputs = [
        'bg-color', 'text-color', 'accent-color', 'spine-color', 'spine-text-color',
        'hebrew-title', 'hebrew-title-size', 'hebrew-font', 'hebrew-title-color',
        'hebrew-title-letterspacing', 'hebrew-title-lineheight', 'hebrew-title-opacity',
        'title', 'title-font', 'title-size', 'title-color',
        'title-letterspacing', 'title-lineheight', 'title-opacity',
        'subtitle', 'subtitle-font', 'subtitle-size', 'subtitle-color',
        'subtitle-letterspacing', 'subtitle-lineheight', 'subtitle-opacity',
        'author', 'author-font', 'author-size', 'author-color',
        'author-letterspacing', 'author-lineheight', 'author-opacity',
        'spine-text', 'spine-hebrew', 'spine-font', 'spine-hebrew-font', 'spine-size',
        'spine-hebrew-size', 'spine-hebrew-color', 'spine-opacity', 'spine-hebrew-opacity',
        'spine-weight', 'spine-hebrew-weight',
        'spine-offset-x', 'spine-offset-y',
        'spine-eng-offset-x', 'spine-eng-offset-y',
        'spine-heb-offset-x', 'spine-heb-offset-y',
        'spine-separator', 'spine-separator-gap', 'spine-separator-size',
        'spine-lang-mode',
        'spine-letterspacing', 'spine-hebrew-letterspacing',
        'back-title', 'back-title-font', 'back-title-size', 'back-title-color',
        'back-title-letterspacing', 'back-title-lineheight', 'back-title-opacity',
        'back-text', 'back-text-font', 'back-text-size', 'back-text-color',
        'back-text-letterspacing', 'back-text-lineheight', 'back-text-opacity',
        'back-hebrew', 'back-hebrew-font', 'back-hebrew-size', 'back-hebrew-color',
        'back-hebrew-letterspacing', 'back-hebrew-lineheight', 'back-hebrew-opacity',
        'isbn',
        'ornament',
        'spine-band-left', 'spine-band-right',
    ];
    // All content inputs update immediately (canvas redraw is fast).
    // Only spec inputs (page count, trim size, etc.) are debounced since they
    // trigger a full recalculate.
    const specSet = new Set(specInputs);
    const allInputs = [...specInputs, ...contentInputs];

    let debounceTimer;

    allInputs.forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        const isFontSelect = el.classList && el.classList.contains('font-select');
        const handler = () => {
            if (specSet.has(id)) {
                spineOverride = null;  // Manual spec change clears Lulu override
                clearTimeout(debounceTimer);
                debounceTimer = setTimeout(() => recalculate(), 120);
            } else if (isFontSelect) {
                // Load the chosen font before redrawing — canvas needs the
                // @font-face fetched into document.fonts or it paints with a
                // fallback and never updates (canvas frames don't reflow).
                ensureFontLoaded(el.value).then(() => updateContent());
                // Also update immediately so other content (text, sizes) reflects;
                // the post-load updateContent will repaint with the loaded font.
                updateContent();
            } else {
                updateContent();
            }
        };
        el.addEventListener('input', handler);
        el.addEventListener('change', handler);
    });

    document.getElementById('proof-mode').addEventListener('change', e => {
        canvas.showGuides = e.target.checked;
        canvas.draw();
    });

    document.getElementById('show-barcode').addEventListener('change', () => updateContent());

    // ─── Spine Band Toggle ────────────────────────────────────────
    const spineBandEnabled = document.getElementById('spine-band-enabled');
    const spineBandControls = document.getElementById('spine-band-controls');
    spineBandEnabled.addEventListener('change', () => {
        spineBandControls.hidden = !spineBandEnabled.checked;
        updateContent();
    });
    ['spine-band-left', 'spine-band-right', 'spine-band-gradient'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.addEventListener('input', () => updateContent());
            el.addEventListener('change', () => updateContent());
        }
    });

    // ─── Image Upload ───────────────────────────────────────────
    setupUpload('front', (filename, url, origUrl) => {
        frontImageFilename = filename;
        if (origUrl) frontOriginalUrl = origUrl;
        const img = new Image();
        img.onload = () => { canvas.setFrontImage(img); scheduleAutoSave(); };
        img.src = url;
        document.getElementById('front-image-edit').hidden = false;
    });
    setupUpload('back', (filename, url, origUrl) => {
        backImageFilename = filename;
        if (origUrl) backOriginalUrl = origUrl;
        const img = new Image();
        img.onload = () => { canvas.setBackImage(img); scheduleAutoSave(); };
        img.src = url;
        document.getElementById('back-image-edit').hidden = false;
    });

    document.getElementById('front-image-clear').addEventListener('click', e => {
        e.stopPropagation();
        frontImageFilename = null;
        frontOriginalUrl = null;
        canvas.setFrontImage(null);
        canvas.frontImageAdj = { brightness: 100, contrast: 100, saturate: 100, shadows: 0, blackPoint: 0, panX: 0, panY: 0, imageZoom: 1 };
        document.getElementById('front-image-preview').hidden = true;
        document.getElementById('front-image-clear').hidden = true;
        document.getElementById('front-image-edit').hidden = true;
        document.getElementById('front-upload-content').hidden = false;
        document.getElementById('front-slot-adj').hidden = true;
        scheduleAutoSave();
    });
    document.getElementById('back-image-clear').addEventListener('click', e => {
        e.stopPropagation();
        backImageFilename = null;
        backOriginalUrl = null;
        canvas.setBackImage(null);
        canvas.backImageAdj = { brightness: 100, contrast: 100, saturate: 100, shadows: 0, blackPoint: 0, panX: 0, panY: 0, imageZoom: 1 };
        document.getElementById('back-image-preview').hidden = true;
        document.getElementById('back-image-clear').hidden = true;
        document.getElementById('back-image-edit').hidden = true;
        document.getElementById('back-upload-content').hidden = false;
        document.getElementById('back-slot-adj').hidden = true;
        scheduleAutoSave();
    });

    // ─── Edit Crop Buttons ───────────────────────────────────
    document.getElementById('front-image-edit').addEventListener('click', async (e) => {
        e.stopPropagation();
        const srcUrl = frontOriginalUrl || document.getElementById('front-image-preview').src;
        if (!srcUrl) return;
        try {
            const result = await cropper.open(srcUrl, { target: 'front', spread: currentSpread });
            if (result && result.blob) {
                const cropped = await uploadCroppedBlob(result.blob);
                if (cropped) {
                    frontImageFilename = cropped.filename;
                    document.getElementById('front-image-preview').src = cropped.url;
                    if (result.adjustments) {
                        canvas.frontImageAdj = { ...canvas.frontImageAdj, ...result.adjustments };
                    }
                    const img = new Image();
                    img.onload = () => { canvas.setFrontImage(img); scheduleAutoSave(); };
                    img.src = cropped.url;
                }
            }
        } catch (err) { /* user cancelled */ }
    });
    document.getElementById('back-image-edit').addEventListener('click', async (e) => {
        e.stopPropagation();
        const srcUrl = backOriginalUrl || document.getElementById('back-image-preview').src;
        if (!srcUrl) return;
        try {
            const result = await cropper.open(srcUrl, { target: 'back', spread: currentSpread });
            if (result && result.blob) {
                const cropped = await uploadCroppedBlob(result.blob);
                if (cropped) {
                    backImageFilename = cropped.filename;
                    document.getElementById('back-image-preview').src = cropped.url;
                    if (result.adjustments) {
                        canvas.backImageAdj = { ...canvas.backImageAdj, ...result.adjustments };
                    }
                    const img = new Image();
                    img.onload = () => { canvas.setBackImage(img); scheduleAutoSave(); };
                    img.src = cropped.url;
                }
            }
        } catch (err) { /* user cancelled */ }
    });

    // Edit + Clear buttons for the spread-image slots (wrap / spine / wrap_no_spine).
    // The cropper is re-opened with the remembered source URL so the user can re-crop
    // and/or re-tweak color sliders; the merged adjustments are pushed back to the
    // panel sliders so they reflect what was applied.
    ['wrap', 'spine', 'wrap_no_spine'].forEach(slot => {
        const editBtn = document.getElementById(`${slot}-image-edit`);
        const clearBtn = document.getElementById(`${slot}-image-clear`);
        const adjKey = { wrap: 'wrapImageAdj', spine: 'spineImageAdj',
                         wrap_no_spine: 'wrapNoSpineImageAdj' }[slot];
        const setterFn = { wrap: 'setWrapImage', spine: 'setSpineImage',
                           wrap_no_spine: 'setWrapNoSpineImage' }[slot];

        if (editBtn) {
            editBtn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const srcUrl = getSlotOriginalUrl(slot);
                if (!srcUrl) {
                    showStatus('No source image stored for this slot — re-upload via "Add Image".', 'error');
                    return;
                }
                try {
                    const result = await cropper.open(srcUrl, { target: slot, spread: currentSpread });
                    if (result && result.blob) {
                        const cropped = await uploadCroppedBlob(result.blob);
                        if (cropped) {
                            applyImageToTarget(slot, cropped.filename, cropped.url,
                                               result.adjustments || null, srcUrl);
                        }
                    }
                } catch (err) { /* user cancelled */ }
            });
        }

        if (clearBtn) {
            clearBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (slot === 'wrap') wrapImageFilename = null;
                else if (slot === 'spine') spineImageFilename = null;
                else wrapNoSpineImageFilename = null;
                setSlotOriginalUrl(slot, null);
                canvas[adjKey] = { brightness: 100, contrast: 100, saturate: 100, shadows: 0,
                                   blackPoint: 0, panX: 0, panY: 0, imageZoom: 1 };
                canvas[setterFn](null);
                hideSpreadSlot(slot);
                scheduleAutoSave();
            });
        }
    });

    // ─── Slot Image Adjustment Sliders ──────────────────────
    // Maps a slot name (matching the `data-slot` attribute) to the canvas
    // adjustment property. Used by every slot-adj surface — keep in sync if
    // you ever add a new slot type.
    const SLOT_TO_ADJ = {
        front: 'frontImageAdj',
        back: 'backImageAdj',
        spine: 'spineImageAdj',
        wrap: 'wrapImageAdj',
        wrap_no_spine: 'wrapNoSpineImageAdj',
    };
    document.querySelectorAll('.slot-adjustments input[type="range"]').forEach(input => {
        input.addEventListener('input', () => {
            const slot = input.dataset.slot;
            const prop = input.dataset.prop;
            const adjKey = SLOT_TO_ADJ[slot];
            if (!adjKey || !canvas[adjKey]) return;
            canvas[adjKey][prop] = parseFloat(input.value);
            input.nextElementSibling.textContent = input.value;
            canvas.draw();
            scheduleAutoSave();
        });
    });

    const _adjDefaults = { brightness: 100, contrast: 100, saturate: 100, shadows: 0, blackPoint: 0, panX: 0, panY: 0, imageZoom: 1 };
    document.querySelectorAll('.slot-adj-reset').forEach(btn => {
        btn.addEventListener('click', () => {
            const slot = btn.dataset.slot;
            const adjKey = SLOT_TO_ADJ[slot];
            if (!adjKey) return;
            canvas[adjKey] = { ..._adjDefaults };
            const panel = document.getElementById(`${slot}-slot-adj`);
            if (panel) {
                panel.querySelectorAll('input[type="range"]').forEach(inp => {
                    const prop = inp.dataset.prop;
                    const def = _adjDefaults[prop] != null ? _adjDefaults[prop] : 0;
                    inp.value = def;
                    inp.nextElementSibling.textContent = def;
                });
            }
            canvas.draw();
            scheduleAutoSave();
        });
    });

    // ─── Generate PDF ───────────────────────────────────────────
    document.getElementById('btn-generate').addEventListener('click', () => generatePDF());

    // ─── Project Save / Load ────────────────────────────────────
    let currentProjectName = '';
    const projectSelect = document.getElementById('project-select');
    const btnDeleteProject = document.getElementById('btn-delete-project');

    async function refreshProjectList() {
        const projects = await fetchJSON('/api/projects');
        projectSelect.innerHTML = '<option value="">Projects...</option><option value="__new__">+ New Project</option>';
        projects.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p.name;
            opt.textContent = p.name;
            if (p.name === currentProjectName) opt.selected = true;
            projectSelect.appendChild(opt);
        });
        btnDeleteProject.disabled = !currentProjectName;
    }

    function resetToDefaults() {
        // Reset all form fields to their HTML default values
        document.querySelectorAll('.panel-content input, .panel-content textarea, .panel-content select').forEach(el => {
            if (el.type === 'checkbox') el.checked = el.defaultChecked;
            else if (el.type === 'color') el.value = el.defaultValue;
            else if (el.tagName === 'SELECT') {
                // Prefer the configured data-default (font selects use this), otherwise the
                // first <option marked selected> in the markup, otherwise selectedIndex 0.
                const ddef = el.dataset.default;
                if (ddef && [...el.options].some(o => o.value === ddef)) {
                    el.value = ddef;
                } else {
                    const marked = [...el.options].find(o => o.defaultSelected);
                    if (marked) el.value = marked.value;
                    else el.selectedIndex = 0;
                }
            }
            else el.value = el.defaultValue;
        });
        // Sync display values
        document.querySelectorAll('.font-size-slider').forEach(slider => {
            const s = slider.nextElementSibling;
            if (s && s.classList.contains('font-size-val')) s.textContent = slider.value;
        });
        document.querySelectorAll('.spacing-slider').forEach(slider => {
            const s = slider.nextElementSibling;
            if (s && s.classList.contains('spacing-val')) s.textContent = slider.value;
        });
        document.querySelectorAll('.spine-offset-num').forEach(num => {
            const slider = document.getElementById(num.dataset.target);
            if (slider) num.value = slider.value;
        });
        if (typeof updateSpineOffsetReadout === 'function') updateSpineOffsetReadout();
        globalColorIds.forEach(id => {
            const picker = document.getElementById(id);
            const hex = document.getElementById(id + '-hex');
            if (picker && hex) hex.value = picker.value;
        });
        // Clear all images
        [
            { file: 'front', img: 'frontImage', adj: 'frontImageAdj' },
            { file: 'back', img: 'backImage', adj: 'backImageAdj' },
            { file: 'spine', img: 'spineImage', adj: 'spineImageAdj' },
            { file: 'wrap', img: 'wrapImage', adj: 'wrapImageAdj' },
            { file: 'wrap_no_spine', img: 'wrapNoSpineImage', adj: 'wrapNoSpineImageAdj' },
        ].forEach(({ file, img, adj }) => {
            const setFn = 'set' + img.charAt(0).toUpperCase() + img.slice(1);
            canvas[setFn](null);
            canvas[adj] = { brightness: 100, contrast: 100, saturate: 100, shadows: 0, blackPoint: 0, panX: 0, panY: 0, imageZoom: 1 };
        });
        frontImageFilename = null;
        backImageFilename = null;
        spineImageFilename = null;
        wrapImageFilename = null;
        wrapNoSpineImageFilename = null;
        frontOriginalUrl = null;
        backOriginalUrl = null;
        spineOriginalUrl = null;
        wrapOriginalUrl = null;
        wrapNoSpineOriginalUrl = null;
        // Clear any Lulu-template spine override carried over from a previous
        // project; the new project's applyConfig will restore it from
        // _spineOverride if needed.
        spineOverride = null;
        // Reset image upload UI
        ['front', 'back'].forEach(prefix => {
            const preview = document.getElementById(`${prefix}-image-preview`);
            const clear = document.getElementById(`${prefix}-image-clear`);
            const edit = document.getElementById(`${prefix}-image-edit`);
            const content = document.getElementById(`${prefix}-upload-content`);
            const adj = document.getElementById(`${prefix}-slot-adj`);
            if (preview) preview.hidden = true;
            if (clear) clear.hidden = true;
            if (edit) edit.hidden = true;
            if (content) content.hidden = false;
            if (adj) adj.hidden = true;
        });
        // Hide the spread-images section + all three blocks
        ['wrap', 'spine', 'wrap_no_spine'].forEach(slot => {
            const block = document.getElementById(`${slot}-slot-block`);
            if (block) block.hidden = true;
        });
        const _sis = document.getElementById('spread-images-section');
        if (_sis) _sis.hidden = true;
        // Clear position overrides
        Object.keys(formElementPositions).forEach(k => delete formElementPositions[k]);
        // Clear fades
        fadeElements.forEach(el => {
            const ci = canvas.elements.indexOf(el);
            if (ci !== -1) canvas.elements.splice(ci, 1);
        });
        fadeElements.length = 0;
        renderFadeControls();
        // Clear freeform elements
        canvas.elements.length = 0;
        // Spine band controls
        const sbc = document.getElementById('spine-band-controls');
        if (sbc) sbc.hidden = !document.getElementById('spine-band-enabled').checked;
    }

    projectSelect.addEventListener('change', async () => {
        const val = projectSelect.value;
        if (val === '__new__') {
            // Reset to "Projects..." so it doesn't stay on "+ New"
            projectSelect.value = currentProjectName || '';
            const name = prompt('Project name:');
            if (!name) return;
            // Reset everything to defaults first
            _suppressAutoSave = true;
            resetToDefaults();
            currentProjectName = name;
            await recalculate();
            _suppressAutoSave = false;
            // Save the clean defaults as the new project
            await fetchJSON('/api/projects/save', { method: 'POST', body: { project_name: name, config: gatherConfig() } });
            await refreshProjectList();
            showStatus(`Created "${name}"`, 'success');
        } else if (val) {
            const config = await fetchJSON('/api/projects/load', { method: 'POST', body: { name: val } });
            if (config && !config.error) {
                currentProjectName = val;
                _suppressAutoSave = true;
                applyConfig(config);
                await recalculate();
                _suppressAutoSave = false;
                await refreshProjectList();
                showStatus(`Loaded "${val}"`, 'success');
            }
        }
    });

    document.getElementById('btn-save-project').addEventListener('click', async () => {
        let name = currentProjectName;
        if (!name) {
            name = prompt('Project name:');
            if (!name) return;
        }
        currentProjectName = name;
        await fetchJSON('/api/projects/save', { method: 'POST', body: { project_name: name, config: gatherConfig() } });
        await refreshProjectList();
        showStatus(`Saved "${name}"`, 'success');
    });

    document.getElementById('btn-save-config-now').addEventListener('click', async () => {
        try {
            const config = gatherConfig();
            await fetchJSON('/api/save-config', { method: 'POST', body: config });
            if (currentProjectName) {
                await fetchJSON('/api/projects/save', { method: 'POST', body: { project_name: currentProjectName, config } });
            }
            showStatus('All settings saved', 'success');
        } catch (e) {
            showStatus('Save failed: ' + e.message, 'error');
        }
    });

    btnDeleteProject.addEventListener('click', async () => {
        if (!currentProjectName) return;
        if (!confirm(`Delete project "${currentProjectName}"?`)) return;
        await fetchJSON('/api/projects/delete', { method: 'POST', body: { name: currentProjectName } });
        currentProjectName = '';
        _suppressAutoSave = true;
        resetToDefaults();
        await recalculate();
        _suppressAutoSave = false;
        await refreshProjectList();
        showStatus('Project deleted', 'success');
    });

    await refreshProjectList();
    // If current config has a project name, restore it
    try {
        const config = await fetchJSON('/api/load-config');
        if (config && config._project_name) {
            currentProjectName = config._project_name;
            await refreshProjectList();
        }
    } catch (e) {}

    // ─── Style Templates ────────────────────────────────────────
    // A template is a partial config keyed by `kind`. Server holds the canonical
    // field list per kind (TEMPLATE_FIELDS below mirrors it for client-side filtering).
    const TEMPLATE_FIELDS = {
        'spine-only': [
            'spine-text', 'spine-hebrew',
            'spine-font', 'spine-hebrew-font',
            'spine-text-color', 'spine-text-color-hex',
            'spine-hebrew-color', 'spine-hebrew-color-hex',
            'spine-size', 'spine-hebrew-size',
            'spine-weight', 'spine-hebrew-weight',
            'spine-italic', 'spine-hebrew-italic',
            'spine-opacity', 'spine-hebrew-opacity',
            'spine-offset-x', 'spine-offset-y',
            'spine-eng-offset-x', 'spine-eng-offset-y',
            'spine-heb-offset-x', 'spine-heb-offset-y',
            'spine-separator', 'spine-separator-size', 'spine-separator-gap',
            'spine-lang-mode',
            'spine-letterspacing', 'spine-hebrew-letterspacing',
        ],
        'effects': ['_fades', '_elements'],
    };

    // Text fields each kind should clear before applying its own values, so a
    // 'spine-only' template produces a cover with truly only spine text.
    const TEMPLATE_WIPE_TEXT = {
        'spine-only': [
            'title', 'subtitle', 'author', 'hebrew-title',
            'back-title', 'back-text', 'back-hebrew', 'isbn',
        ],
    };

    const templateSelect = document.getElementById('template-select');

    async function refreshTemplateList() {
        const templates = await fetchJSON('/api/templates/list');
        templateSelect.innerHTML = '<option value="">Templates...</option>';
        // Group by kind for clarity
        const byKind = templates.reduce((acc, t) => { (acc[t.kind] = acc[t.kind] || []).push(t); return acc; }, {});
        Object.keys(byKind).sort().forEach(kind => {
            const grp = document.createElement('optgroup');
            grp.label = kind;
            byKind[kind].forEach(t => {
                const opt = document.createElement('option');
                opt.value = t.filename;
                opt.dataset.kind = t.kind;
                opt.textContent = t.builtin ? `${t.name} ★` : t.name;
                grp.appendChild(opt);
            });
            templateSelect.appendChild(grp);
        });
    }

    function pickTemplateFields(config, kind) {
        const keys = TEMPLATE_FIELDS[kind] || [];
        const out = {};
        keys.forEach(k => { if (config[k] !== undefined) out[k] = config[k]; });
        return out;
    }

    // Apply a template as a SURGICAL OVERLAY — only the fields listed for the
    // template's kind are touched. Images, project state, and other settings
    // not in the template's field group are left alone.
    function applyTemplate(template) {
        const kind = template.kind;
        const fields = template.fields || {};
        const wipeFields = TEMPLATE_WIPE_TEXT[kind] || [];

        // For text templates that wipe other fields, ask for confirmation if
        // any of those fields currently have content.
        if (wipeFields.length) {
            const hasContent = wipeFields.some(id => {
                const el = document.getElementById(id);
                return el && (el.value || '').trim() !== '';
            });
            if (hasContent) {
                const ok = confirm(
                    `Apply "${template.name}"? This will clear the front and back cover text ` +
                    `(title, subtitle, author, etc.) and replace the spine settings with the template's.`
                );
                if (!ok) return;
            }
        }

        _suppressAutoSave = true;

        if (kind === 'effects') {
            // Effects templates own the fades + freeform-element layers, so
            // clearing them first matches the user's expectation that the
            // template fully defines the effects state.
            fadeElements.forEach(el => {
                const ci = canvas.elements.indexOf(el);
                if (ci !== -1) canvas.elements.splice(ci, 1);
            });
            fadeElements.length = 0;
            canvas.elements.length = 0;
            renderFadeControls();
            if (Array.isArray(fields._fades)) {
                fields._fades.forEach(f => addFadeOverlay(f));
            }
            if (Array.isArray(fields._elements)) {
                fields._elements.forEach(props => {
                    let el;
                    if (props.type === 'image') {
                        el = createImageElement(props);
                        if (props.filename) {
                            const img = new Image();
                            img.crossOrigin = 'anonymous';
                            img.onload = () => { el._imgObj = img; canvas.draw(); };
                            img.src = props.src || `/uploads/${props.filename}`;
                            el.src = img.src;
                        }
                    } else if (props.type === 'text') {
                        el = createTextElement(props);
                    } else if (props.type === 'shape') {
                        el = createShapeElement(props);
                    }
                    if (el) canvas.elements.push(el);
                });
            }
        } else {
            // Text-style templates (spine-only, etc.): set just the listed
            // form fields and let the existing input listeners propagate.
            const allowedKeys = TEMPLATE_FIELDS[kind] || Object.keys(fields);

            // Wipe non-template text fields first so the cover ends up showing
            // only what the template provides.
            wipeFields.forEach(id => {
                const el = document.getElementById(id);
                if (!el) return;
                if (el.type === 'checkbox') el.checked = false;
                else el.value = '';
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            });

            Object.keys(fields).forEach(key => {
                if (!allowedKeys.includes(key)) return;
                const el = document.getElementById(key);
                if (!el) return;
                if (el.type === 'checkbox') el.checked = !!fields[key];
                else el.value = fields[key];
                // Sync paired hex input next to color pickers
                if (el.type === 'color') {
                    const hex = document.getElementById(key + '-hex');
                    if (hex) hex.value = fields[key];
                }
                // Update slider value labels
                const ns = el.nextElementSibling;
                if (ns && (ns.classList.contains('spacing-val') || ns.classList.contains('font-size-val'))) {
                    ns.textContent = fields[key];
                }
                // Fire input/change so dependent UI (live preview, etc.) updates
                el.dispatchEvent(new Event('input', { bubbles: true }));
                el.dispatchEvent(new Event('change', { bubbles: true }));
            });
        }

        canvas.draw();
        recalculate().then(() => { _suppressAutoSave = false; scheduleAutoSave(); });
    }

    templateSelect.addEventListener('change', async () => {
        const filename = templateSelect.value;
        templateSelect.value = '';  // reset so re-selecting the same one works
        if (!filename) return;
        const tpl = await fetchJSON('/api/templates/load', { method: 'POST', body: { filename } });
        if (tpl && !tpl.error) {
            applyTemplate(tpl);
            showStatus(`Applied template "${tpl.name}"`, 'success');
        }
    });

    document.getElementById('btn-save-spine-template').addEventListener('click', async () => {
        const name = prompt('Spine template name:');
        if (!name) return;
        const fields = pickTemplateFields(gatherConfig(), 'spine-only');
        const r = await fetchJSON('/api/templates/save', {
            method: 'POST',
            body: { name, kind: 'spine-only', fields },
        });
        if (r && !r.error) {
            await refreshTemplateList();
            showStatus(`Saved spine template "${name}"`, 'success');
        } else {
            showStatus(`Save failed: ${r && r.error}`, 'error');
        }
    });

    document.getElementById('btn-save-effects-template').addEventListener('click', async () => {
        const name = prompt('Effects template name:');
        if (!name) return;
        const fields = pickTemplateFields(gatherConfig(), 'effects');
        const r = await fetchJSON('/api/templates/save', {
            method: 'POST',
            body: { name, kind: 'effects', fields },
        });
        if (r && !r.error) {
            await refreshTemplateList();
            showStatus(`Saved effects template "${name}"`, 'success');
        } else {
            showStatus(`Save failed: ${r && r.error}`, 'error');
        }
    });

    await refreshTemplateList();

    // ─── iTerm ──────────────────────────────────────────────────
    document.getElementById('btn-iterm').addEventListener('click', async () => {
        await fetchJSON('/api/open-iterm', { method: 'POST' });
    });

    // ─── Tab Switching (Designer / Fonts) ──────────────────────
    // NOTE: Must be before any await calls that could fail
    const appMain = document.querySelector('.app-main');
    const pageFonts = document.getElementById('page-fonts');
    let fontsRendered = false;

    document.querySelectorAll('.header-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            document.querySelectorAll('.header-tab').forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            const target = tab.dataset.tab;
            if (target === 'fonts') {
                appMain.hidden = true;
                pageFonts.hidden = false;
                if (!fontsRendered) { renderFontsPage(); fontsRendered = true; }
            } else {
                appMain.hidden = false;
                pageFonts.hidden = true;
            }
        });
    });

    const builtinSet = new Set([...FAVORITE_FONTS_EN, ...FAVORITE_FONTS_HE]);

    function renderFontCard(id, sampleText, dir) {
        const css = fontCSS(id).replace(/"/g, "'");
        const name = fontDisplayName(id);
        const isBuiltin = builtinSet.has(id);
        const dirAttr = dir === 'rtl' ? ';direction:rtl' : '';
        return `<div class="font-card" data-font-id="${id}">
            <div class="font-card-name">${esc(name)}</div>
            <div class="font-card-sample" style="font-family:${css}${dirAttr}">${esc(sampleText)}</div>
            <div class="font-card-sample-lg" style="font-family:${css}${dirAttr}">${esc(sampleText)}</div>
            ${!isBuiltin ? `<div class="font-card-actions"><button class="font-card-delete" data-family="${id}">remove</button></div>` : ''}
        </div>`;
    }

    function renderFontsPage() {
        const enText = document.getElementById('font-preview-text-en').value || PREVIEW_TEXT_EN;
        const heText = document.getElementById('font-preview-text-he').value || PREVIEW_TEXT_HE;

        const enList = document.getElementById('font-list-en');
        const heList = document.getElementById('font-list-he');

        // Built-in favorites
        let enHTML = FAVORITE_FONTS_EN.map(id => renderFontCard(id, enText, 'ltr')).join('');
        let heHTML = FAVORITE_FONTS_HE.map(id => renderFontCard(id, heText, 'rtl')).join('');

        // Uploaded / extra fonts (not in favorites)
        const extraFonts = fonts.filter(f => !builtinSet.has(f));
        if (extraFonts.length > 0) {
            extraFonts.forEach(id => {
                // Show in both columns with appropriate sample text
                enHTML += renderFontCard(id, enText, 'ltr');
                heHTML += renderFontCard(id, heText, 'rtl');
            });
        }

        enList.innerHTML = enHTML;
        heList.innerHTML = heHTML;

        // Wire up delete buttons
        document.querySelectorAll('.font-card-delete').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                const familyId = btn.dataset.family;
                if (!confirm(`Remove font "${fontDisplayName(familyId)}"?`)) return;
                const result = await fetchJSON('/api/delete-font', {
                    method: 'POST', body: { family_id: familyId }
                });
                if (result.all_fonts) {
                    fonts = result.all_fonts;
                    delete FONT_CSS_MAP[familyId];
                    refreshAllFontSelects();
                    renderFontsPage();
                    showStatus(`Font removed`, 'success');
                }
            });
        });
    }

    function refreshAllFontSelects() {
        document.querySelectorAll('.font-select').forEach(s => {
            const currentVal = s.value;
            s.innerHTML = '';
            populateFontSelect(s, fonts);
            // Restore selection if still available
            if ([...s.options].some(o => o.value === currentVal)) {
                s.value = currentVal;
            }
        });
    }

    // Re-render when preview text changes
    ['font-preview-text-en', 'font-preview-text-he'].forEach(id => {
        document.getElementById(id).addEventListener('input', () => {
            fontsRendered = false;
            renderFontsPage();
            fontsRendered = true;
        });
    });

    // ─── Font Upload ─────────────────────────────────────────────
    const fontUploadZone = document.getElementById('font-upload-zone');
    const fontFileInput = document.getElementById('font-file-input');
    const fontUploadStatus = document.getElementById('font-upload-status');
    const fontBrowseLink = document.getElementById('font-upload-browse');

    fontBrowseLink.addEventListener('click', (e) => {
        e.preventDefault();
        fontFileInput.click();
    });
    fontUploadZone.addEventListener('click', (e) => {
        if (e.target === fontBrowseLink) return;
        fontFileInput.click();
    });

    // Drag and drop
    fontUploadZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        fontUploadZone.classList.add('drag-over');
    });
    fontUploadZone.addEventListener('dragleave', () => {
        fontUploadZone.classList.remove('drag-over');
    });
    fontUploadZone.addEventListener('drop', (e) => {
        e.preventDefault();
        fontUploadZone.classList.remove('drag-over');
        const files = [...e.dataTransfer.files].filter(f =>
            f.name.toLowerCase().endsWith('.ttf') || f.name.toLowerCase().endsWith('.otf')
        );
        if (files.length) uploadFonts(files);
    });
    fontFileInput.addEventListener('change', () => {
        if (fontFileInput.files.length) uploadFonts([...fontFileInput.files]);
        fontFileInput.value = '';
    });

    async function uploadFonts(files) {
        fontUploadStatus.hidden = false;
        fontUploadStatus.textContent = `Uploading ${files.length} file${files.length > 1 ? 's' : ''}...`;

        const formData = new FormData();
        files.forEach(f => formData.append('files', f));

        try {
            const resp = await fetch('/api/upload-font', { method: 'POST', body: formData });
            const result = await resp.json();
            if (result.error) {
                fontUploadStatus.textContent = result.error;
                return;
            }

            // Inject @font-face rules for new families
            if (result.new_families) {
                const style = document.createElement('style');
                const rules = result.new_families.map(f => f.css_rules.join('\n')).join('\n');
                style.textContent = rules;
                document.head.appendChild(style);

                // Update FONT_CSS_MAP/styles_map and preload so the canvas can
                // paint with these fonts as soon as the user selects them.
                result.new_families.forEach(f => {
                    if (!FONT_CSS_MAP[f.id]) FONT_CSS_MAP[f.id] = f.css_family;
                    if (f.available_weights) {
                        FONT_STYLES_MAP[f.id] = {
                            weights: f.available_weights,
                            italic: !!f.has_italic,
                            boldItalic: !!f.has_bold_italic,
                        };
                    }
                });
                if (document.fonts) {
                    Promise.all(result.new_families.map(f => ensureFontLoaded(f.id)))
                        .then(() => { if (canvas) canvas.draw(); });
                }
            }

            // Update global fonts list and refresh all selects
            if (result.all_fonts) {
                fonts = result.all_fonts;
                refreshAllFontSelects();
            }

            // Re-render font browser
            renderFontsPage();

            const names = result.new_families ? result.new_families.map(f => f.display_name).join(', ') : '';
            fontUploadStatus.textContent = `Added: ${names}`;
            setTimeout(() => { fontUploadStatus.hidden = true; }, 3000);
            showStatus(`Font${result.new_families.length > 1 ? 's' : ''} uploaded`, 'success');
        } catch (err) {
            fontUploadStatus.textContent = 'Upload failed: ' + err.message;
        }
    }

    // ─── Shopify ────────────────────────────────────────────────
    try {
        const shopifyStatus = await fetchJSON('/api/shopify/status');
        updateShopifyUI(shopifyStatus.configured);
    } catch (e) { updateShopifyUI(false); }

    document.getElementById('btn-shopify-connect').addEventListener('click', async () => {
        const url = val('shopify-url'), token = val('shopify-token');
        if (!url || !token) return;
        const r = await fetchJSON('/api/shopify/configure', { method: 'POST', body: { store_domain: url, storefront_token: token } });
        updateShopifyUI(r.configured);
    });
    document.getElementById('btn-shopify-search').addEventListener('click', searchShopify);
    document.getElementById('shopify-search').addEventListener('keydown', e => { if (e.key === 'Enter') searchShopify(); });
    document.getElementById('modal-close').addEventListener('click', () => { document.getElementById('shopify-modal').hidden = true; });
    document.querySelector('.modal-backdrop').addEventListener('click', () => { document.getElementById('shopify-modal').hidden = true; });

    // ─── Core Functions ─────────────────────────────────────────

    async function recalculate() {
        const calcBody = {
            trim_size: val('trim-size'),
            page_count: parseInt(val('page-count')) || 200,
            paper_type: val('paper-type'),
            binding: val('binding'),
        };
        if (spineOverride) calcBody.spine_override = spineOverride;
        currentSpread = await fetchJSON('/api/calculate', {
            method: 'POST',
            body: calcBody,
        });

        document.getElementById('info-spine').textContent = `${currentSpread.spine_width.toFixed(3)}"`;
        // Spine text guidance: max text height = (spine_width - 0.25") * 72pt
        const maxSpineTextPt = Math.floor((currentSpread.spine_width - 0.25) * 72);
        const spineTextEl = document.getElementById('info-spine-text');
        if (maxSpineTextPt > 0) {
            spineTextEl.textContent = `${maxSpineTextPt}pt`;
            spineTextEl.style.color = '';
        } else {
            spineTextEl.textContent = 'Too narrow';
            spineTextEl.style.color = 'var(--danger, #f85149)';
        }
        document.getElementById('info-spread').textContent = `${currentSpread.spread_width.toFixed(3)}" \u00d7 ${currentSpread.spread_height.toFixed(3)}"`;
        document.getElementById('info-trim').textContent = `${currentSpread.trim_width}" \u00d7 ${currentSpread.trim_height}"`;
        document.getElementById('preview-dimensions').textContent =
            `${currentSpread.spread_width.toFixed(3)}" \u00d7 ${currentSpread.spread_height.toFixed(3)}" \u00b7 ${currentSpread.page_count}pp \u00b7 spine ${currentSpread.spine_width.toFixed(3)}"`;

        canvas.setSpread(currentSpread);
        updateContent();
        setZoomLabel(canvas.fitToContainer());
    }

    function updateContent() {
        const contentData = {
            hebrew_title: val('hebrew-title'),
            hebrew_title_size: parseInt(val('hebrew-title-size')) || 54,
            hebrew_title_color: val('hebrew-title-color'),
            hebrew_title_font: fontCSS(val('hebrew-font')),
            hebrew_title_letterspacing: parseFloat(val('hebrew-title-letterspacing')) || 0,
            hebrew_title_lineheight: parseFloat(val('hebrew-title-lineheight')) || 1.3,
            hebrew_title_opacity: parseFloat(val('hebrew-title-opacity')),
            title: val('title'),
            title_size: parseInt(val('title-size')) || 42,
            title_color: val('title-color'),
            title_font: fontCSS(val('title-font')),
            title_letterspacing: parseFloat(val('title-letterspacing')) || 0,
            title_lineheight: parseFloat(val('title-lineheight')) || 1.2,
            title_opacity: parseFloat(val('title-opacity')),
            subtitle: val('subtitle'),
            subtitle_size: parseInt(val('subtitle-size')) || 16,
            subtitle_color: val('subtitle-color'),
            subtitle_font: fontCSS(val('subtitle-font')),
            subtitle_letterspacing: parseFloat(val('subtitle-letterspacing')) || 0,
            subtitle_lineheight: parseFloat(val('subtitle-lineheight')) || 1.5,
            subtitle_opacity: parseFloat(val('subtitle-opacity')),
            author: val('author'),
            author_size: parseInt(val('author-size')) || 14,
            author_color: val('author-color'),
            author_font: fontCSS(val('author-font')),
            author_letterspacing: parseFloat(val('author-letterspacing')) || 3,
            author_lineheight: parseFloat(val('author-lineheight')) || 1.3,
            author_opacity: parseFloat(val('author-opacity')),
            spine_text: val('spine-text'),
            spine_hebrew: val('spine-hebrew'),
            spine_size: parseInt(val('spine-size')) || 9,
            spine_hebrew_size: parseInt(val('spine-hebrew-size')) || 9,
            spine_font: fontCSS(val('spine-font')),
            spine_hebrew_font: fontCSS(val('spine-hebrew-font')),
            spine_hebrew_color: val('spine-hebrew-color'),
            spine_weight: parseInt(val('spine-weight')) || 400,
            spine_italic: document.getElementById('spine-italic').checked,
            spine_hebrew_weight: parseInt(val('spine-hebrew-weight')) || 700,
            spine_hebrew_italic: document.getElementById('spine-hebrew-italic').checked,
            spine_opacity: parseFloat(val('spine-opacity')) / 100,
            spine_hebrew_opacity: parseFloat(val('spine-hebrew-opacity')) / 100,
            spine_offset_x: parseInt(val('spine-offset-x')) || 0,
            spine_offset_y: parseInt(val('spine-offset-y')) || 0,
            spine_eng_offset_x: parseInt(val('spine-eng-offset-x')) || 0,
            spine_eng_offset_y: parseInt(val('spine-eng-offset-y')) || 0,
            spine_heb_offset_x: parseInt(val('spine-heb-offset-x')) || 0,
            spine_heb_offset_y: parseInt(val('spine-heb-offset-y')) || 0,
            spine_separator: val('spine-separator'),
            spine_separator_gap: parseInt(val('spine-separator-gap')) || 10,
            spine_separator_size: parseInt(val('spine-separator-size')) || 9,
            spine_lang_mode: val('spine-lang-mode') || 'auto',
            spine_letterspacing: parseFloat(val('spine-letterspacing')) || 0,
            spine_hebrew_letterspacing: parseFloat(val('spine-hebrew-letterspacing')) || 0,
            back_title: val('back-title'),
            back_title_size: parseInt(val('back-title-size')) || 18,
            back_title_color: val('back-title-color'),
            back_title_font: fontCSS(val('back-title-font')),
            back_title_letterspacing: parseFloat(val('back-title-letterspacing')) || 0,
            back_title_lineheight: parseFloat(val('back-title-lineheight')) || 1.3,
            back_title_opacity: parseFloat(val('back-title-opacity')),
            back_text: val('back-text'),
            back_text_size: parseInt(val('back-text-size')) || 10,
            back_text_color: val('back-text-color'),
            back_text_font: fontCSS(val('back-text-font')),
            back_text_letterspacing: parseFloat(val('back-text-letterspacing')) || 0,
            back_text_lineheight: parseFloat(val('back-text-lineheight')) || 1.65,
            back_text_opacity: parseFloat(val('back-text-opacity')),
            back_hebrew: val('back-hebrew'),
            back_hebrew_size: parseInt(val('back-hebrew-size')) || 13,
            back_hebrew_color: val('back-hebrew-color'),
            back_hebrew_font: fontCSS(val('back-hebrew-font')),
            back_hebrew_letterspacing: parseFloat(val('back-hebrew-letterspacing')) || 0,
            back_hebrew_lineheight: parseFloat(val('back-hebrew-lineheight')) || 1.8,
            back_hebrew_opacity: parseFloat(val('back-hebrew-opacity')),
            isbn: val('isbn'),
            ornament: val('ornament'),
            show_barcode_area: document.getElementById('show-barcode').checked,
            bg_color: val('bg-color'),
            text_color: val('text-color'),
            accent_color: val('accent-color'),
            spine_color: val('spine-color'),
            spine_text_color: val('spine-text-color'),
            spine_band_enabled: document.getElementById('spine-band-enabled').checked,
            spine_band_left: parseFloat(val('spine-band-left')) || 0.5,
            spine_band_right: parseFloat(val('spine-band-right')) || 0.5,
            spine_band_gradient: document.getElementById('spine-band-gradient').checked,
        };
        canvas.content = contentData;
        scheduleAutoSave();

        // Build form-driven elements and apply cached position overrides
        if (currentSpread) {
            const els = buildDefaultElements(currentSpread, contentData);
            for (const el of els) {
                const cached = formElementPositions[el.name];
                if (cached) {
                    el.x = cached.x;
                    el.y = cached.y;
                    el.width = cached.width;
                    el.height = cached.height;
                    if (cached.rotation) el.rotation = cached.rotation;
                }
            }
            canvas.formElements = els;
        }
        canvas.draw();
    }

    // Build the request payload shared by both /api/generate-pdf and
    // /api/preview-print. Anything sent to the server about the current cover
    // state is here, so previews stay byte-for-byte aligned with downloads.
    function buildCoverPayload() {
        return {
                trim_size: val('trim-size'),
                page_count: parseInt(val('page-count')) || 200,
                paper_type: val('paper-type'),
                binding: val('binding'),
                spine_override: spineOverride || undefined,
                // Content
                hebrew_title: val('hebrew-title'),
                hebrew_title_size: parseInt(val('hebrew-title-size')) || 54,
                hebrew_font: val('hebrew-font'),
                hebrew_title_letterspacing: parseFloat(val('hebrew-title-letterspacing')) || 0,
                hebrew_title_lineheight: parseFloat(val('hebrew-title-lineheight')) || 1.3,
                hebrew_title_opacity: parseFloat(val('hebrew-title-opacity')),
                title: val('title'),
                title_font: val('title-font'),
                title_size: parseInt(val('title-size')) || 42,
                title_letterspacing: parseFloat(val('title-letterspacing')) || 0,
                title_lineheight: parseFloat(val('title-lineheight')) || 1.2,
                title_opacity: parseFloat(val('title-opacity')),
                subtitle: val('subtitle'),
                subtitle_font: val('subtitle-font'),
                subtitle_size: parseInt(val('subtitle-size')) || 16,
                subtitle_letterspacing: parseFloat(val('subtitle-letterspacing')) || 0,
                subtitle_lineheight: parseFloat(val('subtitle-lineheight')) || 1.5,
                subtitle_opacity: parseFloat(val('subtitle-opacity')),
                author: val('author'),
                author_font: val('author-font'),
                author_size: parseInt(val('author-size')) || 14,
                author_letterspacing: parseFloat(val('author-letterspacing')) || 3,
                author_lineheight: parseFloat(val('author-lineheight')) || 1.3,
                author_opacity: parseFloat(val('author-opacity')),
                spine_text: val('spine-text'),
                spine_hebrew: val('spine-hebrew'),
                spine_font: val('spine-font'),
                spine_hebrew_font: val('spine-hebrew-font'),
                spine_size: parseInt(val('spine-size')) || 9,
                spine_hebrew_size: parseInt(val('spine-hebrew-size')) || 9,
                spine_hebrew_color: val('spine-hebrew-color'),
                spine_weight: parseInt(val('spine-weight')) || 400,
                spine_italic: document.getElementById('spine-italic').checked,
                spine_hebrew_weight: parseInt(val('spine-hebrew-weight')) || 700,
                spine_hebrew_italic: document.getElementById('spine-hebrew-italic').checked,
                spine_opacity: parseFloat(val('spine-opacity')) / 100,
                spine_hebrew_opacity: parseFloat(val('spine-hebrew-opacity')) / 100,
                spine_offset_x: parseInt(val('spine-offset-x')) || 0,
                spine_offset_y: parseInt(val('spine-offset-y')) || 0,
                spine_eng_offset_x: parseInt(val('spine-eng-offset-x')) || 0,
                spine_eng_offset_y: parseInt(val('spine-eng-offset-y')) || 0,
                spine_heb_offset_x: parseInt(val('spine-heb-offset-x')) || 0,
                spine_heb_offset_y: parseInt(val('spine-heb-offset-y')) || 0,
                spine_separator: val('spine-separator'),
                spine_separator_gap: parseInt(val('spine-separator-gap')) || 10,
                spine_separator_size: parseInt(val('spine-separator-size')) || 9,
                spine_lang_mode: val('spine-lang-mode') || 'auto',
                spine_letterspacing: parseFloat(val('spine-letterspacing')) || 0,
                spine_hebrew_letterspacing: parseFloat(val('spine-hebrew-letterspacing')) || 0,
                back_title: val('back-title'),
                back_title_font: val('back-title-font'),
                back_title_size: parseInt(val('back-title-size')) || 18,
                back_title_letterspacing: parseFloat(val('back-title-letterspacing')) || 0,
                back_title_lineheight: parseFloat(val('back-title-lineheight')) || 1.3,
                back_title_opacity: parseFloat(val('back-title-opacity')),
                back_text: val('back-text'),
                back_text_font: val('back-text-font'),
                back_text_size: parseInt(val('back-text-size')) || 10,
                back_text_letterspacing: parseFloat(val('back-text-letterspacing')) || 0,
                back_text_lineheight: parseFloat(val('back-text-lineheight')) || 1.65,
                back_text_opacity: parseFloat(val('back-text-opacity')),
                back_hebrew: val('back-hebrew'),
                back_hebrew_font: val('back-hebrew-font'),
                back_hebrew_size: parseInt(val('back-hebrew-size')) || 13,
                back_hebrew_letterspacing: parseFloat(val('back-hebrew-letterspacing')) || 0,
                back_hebrew_lineheight: parseFloat(val('back-hebrew-lineheight')) || 1.8,
                back_hebrew_opacity: parseFloat(val('back-hebrew-opacity')),
                isbn: val('isbn'),
                ornament: val('ornament'),
                show_barcode_area: document.getElementById('show-barcode').checked,
                // Colors
                bg_color: val('bg-color'),
                text_color: val('text-color'),
                accent_color: val('accent-color'),
                spine_color: val('spine-color'),
                spine_text_color: val('spine-text-color'),
                // Per-field colors
                hebrew_title_color: val('hebrew-title-color'),
                title_color: val('title-color'),
                subtitle_color: val('subtitle-color'),
                author_color: val('author-color'),
                back_title_color: val('back-title-color'),
                back_text_color: val('back-text-color'),
                back_hebrew_color: val('back-hebrew-color'),
                // Spine band
                spine_band_enabled: document.getElementById('spine-band-enabled').checked,
                spine_band_left: parseFloat(val('spine-band-left')) || 0.5,
                spine_band_right: parseFloat(val('spine-band-right')) || 0.5,
                spine_band_gradient: document.getElementById('spine-band-gradient').checked,
                // Options
                cover_image: frontImageFilename,
                back_image: backImageFilename,
                spine_image: spineImageFilename,
                wrap_image: wrapImageFilename,
                wrap_no_spine_image: wrapNoSpineImageFilename,
                // Image adjustments for slot images
                front_image_adj: canvas.frontImageAdj,
                back_image_adj: canvas.backImageAdj,
                spine_image_adj: canvas.spineImageAdj,
                wrap_image_adj: canvas.wrapImageAdj,
                wrap_no_spine_image_adj: canvas.wrapNoSpineImageAdj,
                // Fade overlays
                fades: fadeElements.filter(f => f.visible !== false).map(el => ({
                    fadeMode: el.fadeMode, fadeColor: el.fadeColor,
                    fadeSpread: el.fadeSpread, fadeStart: el.fadeStart,
                    fadeDensity: el.fadeDensity, fadeTarget: el.fadeTarget,
                    fadeScaleX: el.fadeScaleX, fadeScaleY: el.fadeScaleY,
                    x: el.x, y: el.y, width: el.width, height: el.height,
                    opacity: el.opacity,
                })),
                // Freeform image/shape/text elements (added via the Image/Shape/Text toolbar buttons)
                elements: canvas.elements.filter(e => e.type !== 'fade' && e.visible !== false).map(serializeFreeformElement),
                // Text position overrides (from canvas drag/resize)
                element_positions: Object.keys(formElementPositions).length > 0 ? formElementPositions : null,
            };
    }

    async function generatePDF() {
        const statusEl = document.getElementById('generate-status');
        statusEl.hidden = false;
        statusEl.className = 'status-message loading';
        statusEl.textContent = 'Generating PDF...';

        try {
            const data = buildCoverPayload();
            const result = await fetchJSON('/api/generate-pdf', { method: 'POST', body: data });

            statusEl.className = 'status-message success';
            statusEl.innerHTML = `PDF generated! <a href="${result.url}" target="_blank" style="color: #56d364; text-decoration: underline;">Download</a>`;

            await fetchJSON('/api/open-pdf', { method: 'POST', body: { filename: result.filename } });
        } catch (err) {
            statusEl.className = 'status-message error';
            statusEl.textContent = `Error: ${err.message}`;
        }
    }

    // ─── Print Preview Modal ────────────────────────────────────
    // Two variants share the same modal:
    //  - /api/preview-print: rasterize the actual PDF (what's in the file).
    //  - /api/preview-soft-proof: round-trip RGB→CMYK(GRACoL)→RGB so saturated
    //    colors get compressed to the printable gamut — closer to what Lulu's
    //    press will actually produce.
    async function previewPrint(endpoint, label) {
        const modal = document.getElementById('preview-print-modal');
        const loading = document.getElementById('preview-print-loading');
        const imgEl = document.getElementById('preview-print-image');
        const dlLink = document.getElementById('preview-print-download');
        const infoEl = document.getElementById('preview-print-spread-info');
        modal.hidden = false;
        loading.hidden = false;
        loading.className = 'status-message loading';
        loading.textContent = `Generating ${label}…`;
        imgEl.hidden = true;
        imgEl.src = '';
        dlLink.href = '#';
        infoEl.textContent = '';

        try {
            const data = buildCoverPayload();
            const result = await fetchJSON(endpoint, { method: 'POST', body: data });
            if (result.error) throw new Error(result.error);
            imgEl.onload = () => {
                loading.hidden = true;
                imgEl.hidden = false;
            };
            imgEl.src = result.png_url + `?t=${Date.now()}`;  // cache-bust
            dlLink.href = result.pdf_url;
            if (result.spread) {
                const s = result.spread;
                let info = `${s.spread_width.toFixed(3)}" × ${s.spread_height.toFixed(3)}" · spine ${s.spine_width.toFixed(3)}"`;
                if (result.soft_proof_profile) {
                    info += ` · proof: ${result.soft_proof_profile}`;
                }
                infoEl.textContent = info;
            }
        } catch (err) {
            loading.className = 'status-message error';
            loading.textContent = `Preview failed: ${err.message}`;
        }
    }

    document.getElementById('btn-preview-print').addEventListener('click',
        () => previewPrint('/api/preview-print', 'print preview'));
    document.getElementById('btn-soft-proof').addEventListener('click',
        () => previewPrint('/api/preview-soft-proof', 'CMYK soft-proof'));
    document.getElementById('preview-print-close').addEventListener('click', () => {
        document.getElementById('preview-print-modal').hidden = true;
    });
    document.querySelector('#preview-print-modal .modal-backdrop').addEventListener('click', () => {
        document.getElementById('preview-print-modal').hidden = true;
    });

    // ─── Flat exports ───────────────────────────────────────────
    // Bypass Lulu's per-glyph reprocessing by sending them a single rasterized
    // image instead of layered vector content. We round-trip through our normal
    // PDF generator first so every text/effect renders consistently, then
    // rasterize the result with pdftoppm and wrap it back into a PDF.
    async function exportFlat(endpoint, body, label) {
        const statusEl = document.getElementById('generate-status');
        statusEl.hidden = false;
        statusEl.className = 'status-message loading';
        statusEl.textContent = `Rendering ${label}…`;
        try {
            const data = Object.assign(buildCoverPayload(), body || {});
            const result = await fetchJSON(endpoint, { method: 'POST', body: data });
            if (result.error) throw new Error(result.error);
            statusEl.className = 'status-message success';
            const sz = result.raster_size
                ? ` (${result.raster_size[0]}×${result.raster_size[1]}px @ ${result.raster_dpi} DPI)`
                : '';
            statusEl.innerHTML = `${label} ready${sz} — <a href="${result.url}" target="_blank" style="color:#56d364;text-decoration:underline">Download</a>`;
        } catch (err) {
            statusEl.className = 'status-message error';
            statusEl.textContent = `Error: ${err.message}`;
        }
    }
    // Fine Art quality preset: 600 DPI + lossless PNG-inside-PDF (or sRGB
    // TIFF/PNG at 600 DPI for the image exports). The checkbox is a single
    // source of truth — all three flat-export buttons read it.
    function fineArtOpts(format) {
        const fineArt = document.getElementById('opt-fine-art-quality')?.checked;
        const dpi = fineArt ? 600 : 300;
        const body = { flatten_dpi: dpi };
        if (format) body.flat_format = format;
        if (fineArt) body.fine_art = true;
        return body;
    }
    document.getElementById('btn-export-flat-pdf').addEventListener('click', () => {
        const fa = document.getElementById('opt-fine-art-quality')?.checked;
        exportFlat('/api/export-flat-pdf', fineArtOpts(), fa ? 'fine-art flat PDF' : 'flat PDF');
    });
    document.getElementById('btn-export-flat-png').addEventListener('click', () => {
        const fa = document.getElementById('opt-fine-art-quality')?.checked;
        exportFlat('/api/export-image', fineArtOpts('png'), fa ? 'fine-art PNG' : 'flat PNG');
    });
    document.getElementById('btn-export-flat-tiff').addEventListener('click', () => {
        const fa = document.getElementById('opt-fine-art-quality')?.checked;
        exportFlat('/api/export-image', fineArtOpts('tiff'), fa ? 'fine-art TIFF' : 'sRGB TIFF');
    });

    // ─── Shopify ────────────────────────────────────────────────

    function updateShopifyUI(configured) {
        const dot = document.getElementById('shopify-status-dot');
        document.getElementById('shopify-unconfigured').hidden = configured;
        document.getElementById('shopify-configured').hidden = !configured;
        dot.classList.toggle('connected', configured);
        dot.title = configured ? 'Connected' : 'Not configured';
    }

    async function searchShopify() {
        const query = val('shopify-search');
        if (!query) return;
        const results = document.getElementById('shopify-results');
        results.innerHTML = '<div style="color:var(--text-muted);text-align:center;padding:12px">Searching...</div>';
        try {
            const products = await fetchJSON(`/api/shopify/search?q=${encodeURIComponent(query)}`);
            if (products.error) { results.innerHTML = `<div style="color:var(--danger);padding:12px">${products.error}</div>`; return; }
            results.innerHTML = '';
            products.forEach(p => {
                const div = document.createElement('div');
                div.className = 'shopify-product';
                const imgSrc = p.images.length > 0 ? (p.images[0].url || p.images[0].src) : '';
                div.innerHTML = `${imgSrc ? `<img src="${imgSrc}" alt="">` : ''}<div class="shopify-product-info"><div class="shopify-product-title">${esc(p.title)}</div><div class="shopify-product-meta">${p.images.length} images</div></div>`;
                div.addEventListener('click', () => showProductImages(p));
                results.appendChild(div);
            });
        } catch (err) {
            results.innerHTML = `<div style="color:var(--danger);padding:12px">Error: ${err.message}</div>`;
        }
    }

    async function showProductImages(product) {
        const modal = document.getElementById('shopify-modal');
        const body = document.getElementById('modal-images');
        body.innerHTML = '';
        modal.hidden = false;
        product.images.forEach(img => {
            const div = document.createElement('div');
            div.className = 'modal-image';
            const imgUrl = img.url || img.src;
            div.innerHTML = `<img src="${imgUrl}" alt="${esc(img.alt || '')}"><div class="modal-image-size">${img.width || '?'} × ${img.height || '?'}</div>`;
            div.addEventListener('click', async () => {
                modal.hidden = true;
                // Download from Shopify
                const r = await fetchJSON('/api/shopify/download-image', { method: 'POST', body: { url: imgUrl } });
                if (!r.filename) return;

                // Open cropper — let user choose target (front/back/wrap)
                const result = await cropper.open(r.url, {
                    target: 'front',
                    spread: currentSpread,
                });

                const target = result ? result.target : 'front';
                const adjustments = result ? result.adjustments : null;
                let finalFilename, finalUrl;

                if (result && result.blob) {
                    const cropped = await uploadCroppedBlob(result.blob);
                    if (cropped) {
                        finalFilename = cropped.filename;
                        finalUrl = cropped.url;
                    }
                }

                // Fallback to original if crop cancelled or failed
                if (!finalFilename) {
                    finalFilename = r.filename;
                    finalUrl = r.url;
                }

                // Apply to the chosen target. Pass the source URL so the Edit
                // button on this slot can re-open the cropper on the original
                // (uncropped) image later.
                applyImageToTarget(target, finalFilename, finalUrl, adjustments, r.url);
            });
            body.appendChild(div);
        });
    }

    function applyImageToTarget(target, filename, url, adjustments, originalUrl) {
        const imgEl = new Image();
        imgEl.crossOrigin = 'anonymous';

        // Map target to canvas slot
        const slotMap = {
            front: { file: 'frontImageFilename', adj: 'frontImageAdj', set: 'setFrontImage' },
            back: { file: 'backImageFilename', adj: 'backImageAdj', set: 'setBackImage' },
            spine: { file: 'spineImageFilename', adj: 'spineImageAdj', set: 'setSpineImage' },
            wrap: { file: 'wrapImageFilename', adj: 'wrapImageAdj', set: 'setWrapImage' },
            wrap_no_spine: { file: 'wrapNoSpineImageFilename', adj: 'wrapNoSpineImageAdj', set: 'setWrapNoSpineImage' },
        };
        const slot = slotMap[target];
        if (!slot) return;

        // Store filename
        if (target === 'front') frontImageFilename = filename;
        else if (target === 'back') backImageFilename = filename;
        else if (target === 'spine') spineImageFilename = filename;
        else if (target === 'wrap') wrapImageFilename = filename;
        else if (target === 'wrap_no_spine') wrapNoSpineImageFilename = filename;

        // Remember the pre-crop URL so the Edit button can re-open the cropper
        // with the source image, not the already-cropped output.
        if (originalUrl) setSlotOriginalUrl(target, originalUrl);

        // Apply adjustments
        if (adjustments) canvas[slot.adj] = { ...canvas[slot.adj], ...adjustments };

        imgEl.onload = () => {
            canvas[slot.set](imgEl);

            // Update UI for targets that have upload zones (front/back)
            const preview = document.getElementById(`${target}-image-preview`);
            const clearBtn = document.getElementById(`${target}-image-clear`);
            const content = document.getElementById(`${target}-upload-content`);
            const adjPanel = document.getElementById(`${target}-slot-adj`);
            if (preview) { preview.src = url; preview.hidden = false; }
            if (clearBtn) clearBtn.hidden = false;
            const editBtn = document.getElementById(`${target}-image-edit`);
            if (editBtn) editBtn.hidden = false;
            if (content) content.hidden = true;
            if (adjPanel) adjPanel.hidden = false;

            // For spread-image slots (wrap/spine/wrap_no_spine) reveal their
            // block + parent section, then mirror the merged canvas[slot.adj]
            // values onto the panel sliders so the user can see/tweak them.
            revealSpreadSlot(target);
            syncSlotAdjUI(target);

            scheduleAutoSave();
        };
        imgEl.src = url;
    }

    function revealSpreadSlot(slot) {
        if (slot !== 'wrap' && slot !== 'spine' && slot !== 'wrap_no_spine') return;
        const section = document.getElementById('spread-images-section');
        const block = document.getElementById(`${slot}-slot-block`);
        if (section) section.hidden = false;
        if (block) block.hidden = false;
    }

    function hideSpreadSlot(slot) {
        const block = document.getElementById(`${slot}-slot-block`);
        if (block) block.hidden = true;
        // Hide the parent section if all three spread blocks are hidden
        const anyVisible = ['wrap', 'spine', 'wrap_no_spine'].some(s => {
            const b = document.getElementById(`${s}-slot-block`);
            return b && !b.hidden;
        });
        const section = document.getElementById('spread-images-section');
        if (section) section.hidden = !anyVisible;
    }

    // Push canvas[slot.adj] values onto the slot-adj slider UI for one slot.
    // Use this whenever the adjustment state changes outside the sliders
    // (project load, cropper roundtrip, etc.) so the UI stays in sync.
    function syncSlotAdjUI(slot) {
        const adjKey = { front: 'frontImageAdj', back: 'backImageAdj',
                         spine: 'spineImageAdj', wrap: 'wrapImageAdj',
                         wrap_no_spine: 'wrapNoSpineImageAdj' }[slot];
        if (!adjKey || !canvas[adjKey]) return;
        const panel = document.getElementById(`${slot}-slot-adj`);
        if (!panel) return;
        panel.querySelectorAll('input[type="range"]').forEach(inp => {
            const prop = inp.dataset.prop;
            if (prop in canvas[adjKey]) {
                inp.value = canvas[adjKey][prop];
                if (inp.nextElementSibling) {
                    inp.nextElementSibling.textContent = inp.value;
                }
            }
        });
    }

    // ─── Upload Helper ──────────────────────────────────────────

    function setupUpload(prefix, onUploaded) {
        const zone = document.getElementById(`${prefix}-upload-zone`);
        const input = document.getElementById(`${prefix}-image-input`);
        const preview = document.getElementById(`${prefix}-image-preview`);
        const clearBtn = document.getElementById(`${prefix}-image-clear`);
        const content = document.getElementById(`${prefix}-upload-content`);

        zone.addEventListener('click', (e) => {
            // Don't trigger file picker when clicking edit/clear buttons
            if (e.target.closest('.btn-edit-crop') || e.target.closest('.btn-clear')) return;
            input.value = '';  // Reset so change event fires even for re-uploads
            input.click();
        });
        zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drag-over'); });
        zone.addEventListener('dragleave', () => zone.classList.remove('drag-over'));
        zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('drag-over'); if (e.dataTransfer.files.length) upload(e.dataTransfer.files[0]); });
        input.addEventListener('change', () => { if (input.files.length) upload(input.files[0]); });

        async function upload(file) {
            // First upload the original file
            const fd = new FormData();
            fd.append('file', file);
            try {
                const r = await (await fetch('/api/upload-image', { method: 'POST', body: fd })).json();
                if (r.error) { alert(r.error); return; }

                // Open cropper with the uploaded image
                const result = await cropper.open(r.url, {
                    target: prefix,
                    spread: currentSpread,
                });

                // Determine the actual target from the cropper (user may change it)
                const actualTarget = result ? result.target : prefix;

                let finalFilename, finalUrl;
                if (result && result.blob) {
                    const cropped = await uploadCroppedBlob(result.blob);
                    if (cropped) {
                        finalFilename = cropped.filename;
                        finalUrl = cropped.url;
                    }
                }

                if (!finalFilename) {
                    finalFilename = r.filename;
                    finalUrl = r.url;
                }

                // If the user changed target (e.g. to 'wrap'), route correctly
                if (actualTarget !== prefix) {
                    applyImageToTarget(actualTarget, finalFilename, finalUrl);
                    return;
                }

                // Apply image adjustments from cropper if any
                if (result && result.adjustments) {
                    const slot = prefix === 'front' ? 'frontImageAdj' : 'backImageAdj';
                    canvas[slot] = { ...canvas[slot], ...result.adjustments };
                }

                preview.src = finalUrl;
                preview.hidden = false;
                clearBtn.hidden = false;
                content.hidden = true;
                // Show edit button and slot adjustment panel
                const editBtn = document.getElementById(`${prefix}-image-edit`);
                if (editBtn) editBtn.hidden = false;
                const adjPanel = document.getElementById(`${prefix}-slot-adj`);
                if (adjPanel) adjPanel.hidden = false;
                onUploaded(finalFilename, finalUrl, r.url);
            } catch (err) { alert('Upload failed: ' + err.message); }
        }
    }

    async function uploadCroppedBlob(blob) {
        const fd = new FormData();
        fd.append('file', blob, 'cropped.jpg');
        try {
            const resp = await fetch('/api/upload-cropped', { method: 'POST', body: fd });
            const r = await resp.json();
            if (r.error) return null;
            return r;
        } catch { return null; }
    }

    // ─── Config ─────────────────────────────────────────────────

    // Serialize a freeform image/text/shape element for the server.
    // Skips runtime-only props (loaded image object, DOM refs).
    function serializeFreeformElement(el) {
        const out = {
            type: el.type, name: el.name,
            x: el.x, y: el.y, width: el.width, height: el.height,
            rotation: el.rotation || 0, opacity: el.opacity != null ? el.opacity : 1,
            zIndex: el.zIndex || 0,
        };
        if (el.type === 'image') {
            Object.assign(out, {
                filename: el.filename, src: el.src, fit: el.fit || 'cover',
                brightness: el.brightness, contrast: el.contrast, saturate: el.saturate,
                shadows: el.shadows, blackPoint: el.blackPoint,
                extendEdges: !!el.extendEdges,
            });
        } else if (el.type === 'text') {
            Object.assign(out, {
                text: el.text, fontFamily: el.fontFamily, fontSize: el.fontSize,
                fontWeight: el.fontWeight, color: el.color, align: el.align,
                rtl: !!el.rtl, letterSpacing: el.letterSpacing || 0,
                lineHeight: el.lineHeight || 1.3, uppercase: !!el.uppercase,
            });
        } else if (el.type === 'shape') {
            Object.assign(out, {
                shapeType: el.shapeType, fillColor: el.fillColor,
                strokeColor: el.strokeColor, strokeWidth: el.strokeWidth,
                cornerRadius: el.cornerRadius,
            });
        }
        return out;
    }

    function gatherConfig() {
        const config = {};
        allInputs.forEach(id => { config[id] = val(id); });
        // Spacing sliders
        document.querySelectorAll('.spacing-slider').forEach(slider => {
            if (slider.id) config[slider.id] = slider.value;
        });
        config['proof-mode'] = document.getElementById('proof-mode').checked;
        config['show-barcode'] = document.getElementById('show-barcode').checked;
        config['spine-band-enabled'] = document.getElementById('spine-band-enabled').checked;
        config['spine-band-gradient'] = document.getElementById('spine-band-gradient').checked;
        config['spine-italic'] = document.getElementById('spine-italic').checked;
        config['spine-hebrew-italic'] = document.getElementById('spine-hebrew-italic').checked;
        // Lulu's exact spine width (set when a Lulu template is imported). Saved
        // so the next session reopens with the same spread geometry the template
        // was generated for — without this, the spread reverts to our formula
        // which can differ by ~0.030" and shift the spine off the template guides.
        if (spineOverride) config['_spineOverride'] = spineOverride;
        // Hebrew fields
        config['hebrew-title'] = val('hebrew-title');
        config['spine-hebrew'] = val('spine-hebrew');
        config['back-hebrew'] = val('back-hebrew');
        // Images
        if (frontImageFilename) config['front-image'] = frontImageFilename;
        if (backImageFilename) config['back-image'] = backImageFilename;
        if (spineImageFilename) config['spine-image'] = spineImageFilename;
        if (wrapImageFilename) config['wrap-image'] = wrapImageFilename;
        if (wrapNoSpineImageFilename) config['wrap-no-spine-image'] = wrapNoSpineImageFilename;
        // Image adjustments
        config['_frontImageAdj'] = canvas.frontImageAdj;
        config['_backImageAdj'] = canvas.backImageAdj;
        config['_spineImageAdj'] = canvas.spineImageAdj;
        config['_wrapImageAdj'] = canvas.wrapImageAdj;
        config['_wrapNoSpineImageAdj'] = canvas.wrapNoSpineImageAdj;
        // Element position overrides
        if (Object.keys(formElementPositions).length > 0) {
            config['_formElementPositions'] = formElementPositions;
        }
        // Fade overlays
        if (fadeElements.length > 0) {
            config['_fades'] = fadeElements.map(el => ({
                fadeMode: el.fadeMode, fadeColor: el.fadeColor,
                fadeSpread: el.fadeSpread, fadeStart: el.fadeStart, fadeDensity: el.fadeDensity,
                fadeTarget: el.fadeTarget,
                fadeScaleX: el.fadeScaleX, fadeScaleY: el.fadeScaleY,
                x: el.x, y: el.y, width: el.width, height: el.height,
                opacity: el.opacity,
            }));
        }
        // Freeform elements (image/text/shape)
        const freeform = canvas.elements.filter(e => e.type !== 'fade');
        if (freeform.length > 0) {
            config['_elements'] = freeform.map(serializeFreeformElement);
        }
        return config;
    }

    function applyConfig(config) {
        // Start clean: reset everything, then apply loaded config on top
        resetToDefaults();

        Object.entries(config).forEach(([key, value]) => {
            if (key.startsWith('_')) return; // skip internal keys
            const el = document.getElementById(key);
            if (!el) return;
            if (el.type === 'checkbox') el.checked = !!value;
            else if (el.tagName === 'SELECT' && (value === '' || value == null)) {
                // Empty saved value for a select → keep the (data-default) value
                // resetToDefaults set, instead of clearing the select
                return;
            }
            else el.value = value;
        });
        // Restore Lulu's exact spine width override if the project carries one.
        // The next recalculate() call will read this and use it instead of our
        // formula-derived spine width — keeping the spine aligned with whatever
        // Lulu template was imported into this project.
        spineOverride = config['_spineOverride'] || null;
        // Sync spine band controls visibility
        const _sbc2 = document.getElementById('spine-band-controls');
        if (_sbc2) _sbc2.hidden = !document.getElementById('spine-band-enabled').checked;
        // Sync color hex inputs with color pickers
        globalColorIds.forEach(id => {
            const picker = document.getElementById(id);
            const hex = document.getElementById(id + '-hex');
            if (picker && hex) hex.value = picker.value;
        });
        // Sync spacing slider display values
        document.querySelectorAll('.spacing-slider').forEach(slider => {
            const valSpan = slider.nextElementSibling;
            if (valSpan && valSpan.classList.contains('spacing-val')) {
                valSpan.textContent = slider.value;
            }
        });
        // Sync spine-offset numeric inputs to their target sliders + refresh readout
        document.querySelectorAll('.spine-offset-num').forEach(num => {
            const slider = document.getElementById(num.dataset.target);
            if (slider) num.value = slider.value;
        });
        if (typeof updateSpineOffsetReadout === 'function') updateSpineOffsetReadout();
        // Sync font size display values
        document.querySelectorAll('.font-size-slider').forEach(slider => {
            const valSpan = slider.nextElementSibling;
            if (valSpan && valSpan.classList.contains('font-size-val')) {
                valSpan.textContent = slider.value;
            }
        });
        // Update spine font style controls for loaded config
        _spineStylePairs.forEach(({ font, weight, italic }) => {
            const fontSelect = document.getElementById(font);
            if (fontSelect) updateFontStyleControls(fontSelect.value, weight, italic);
        });
        // Restore image adjustments
        if (config['_frontImageAdj']) canvas.frontImageAdj = config['_frontImageAdj'];
        if (config['_backImageAdj']) canvas.backImageAdj = config['_backImageAdj'];
        if (config['_spineImageAdj']) canvas.spineImageAdj = config['_spineImageAdj'];
        if (config['_wrapImageAdj']) canvas.wrapImageAdj = config['_wrapImageAdj'];
        if (config['_wrapNoSpineImageAdj']) canvas.wrapNoSpineImageAdj = config['_wrapNoSpineImageAdj'];

        // Restore uploaded images
        const imageSlots = [
            { key: 'front-image', target: 'front' },
            { key: 'back-image', target: 'back' },
            { key: 'spine-image', target: 'spine' },
            { key: 'wrap-image', target: 'wrap' },
            { key: 'wrap-no-spine-image', target: 'wrap_no_spine' },
        ];
        imageSlots.forEach(({ key, target }) => {
            const filename = config[key];
            if (filename) {
                applyImageToTarget(target, filename, `/uploads/${filename}`);
            }
        });

        // Sync slot adjustment slider UI values for every slot we now support.
        // syncSlotAdjUI also no-ops cleanly when the panel doesn't exist (e.g.
        // a slot block that's currently hidden because no image is loaded).
        ['front', 'back', 'spine', 'wrap', 'wrap_no_spine'].forEach(syncSlotAdjUI);
        // Restore element position overrides
        if (config['_formElementPositions']) {
            Object.assign(formElementPositions, config['_formElementPositions']);
        }
        // Restore fade overlays
        if (config['_fades'] && Array.isArray(config['_fades'])) {
            config['_fades'].forEach(f => addFadeOverlay(f));
        }
        // Restore freeform image/text/shape elements
        if (config['_elements'] && Array.isArray(config['_elements'])) {
            config['_elements'].forEach(props => {
                let el;
                if (props.type === 'image') {
                    el = createImageElement(props);
                    if (props.filename) {
                        const img = new Image();
                        img.crossOrigin = 'anonymous';
                        img.onload = () => { el._imgObj = img; canvas.draw(); };
                        img.src = props.src || `/uploads/${props.filename}`;
                        el.src = img.src;
                    }
                } else if (props.type === 'text') {
                    el = createTextElement(props);
                } else if (props.type === 'shape') {
                    el = createShapeElement(props);
                }
                if (el) canvas.elements.push(el);
            });
        }
    }

    // ─── Auto-save (debounced, 2 seconds after last change) ──────
    function scheduleAutoSave() {
        if (_suppressAutoSave) return;
        clearTimeout(autoSaveTimer);
        autoSaveTimer = setTimeout(async () => {
            try {
                const config = gatherConfig();
                await fetchJSON('/api/save-config', { method: 'POST', body: config });
                if (currentProjectName) {
                    await fetchJSON('/api/projects/save', { method: 'POST', body: { project_name: currentProjectName, config } });
                }
                showSaveIndicator();
            } catch (e) {}
        }, 2000);
    }

    function showSaveIndicator() {
        const badge = document.getElementById('autosave-badge');
        if (!badge) return;
        badge.textContent = 'Saved';
        badge.classList.add('visible');
        setTimeout(() => badge.classList.remove('visible'), 1500);
    }

    // ─── Utilities ──────────────────────────────────────────────

    function val(id) { const el = document.getElementById(id); return el ? el.value : ''; }

    async function fetchJSON(url, opts = {}) {
        const o = { headers: {} };
        if (opts.method) o.method = opts.method;
        if (opts.body) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opts.body); }
        return (await fetch(url, o)).json();
    }

    function showStatus(msg, type) {
        const el = document.getElementById('generate-status');
        el.hidden = false;
        el.className = `status-message ${type}`;
        el.textContent = msg;
        setTimeout(() => { el.hidden = true; }, 3000);
    }

    function esc(s) { const d = document.createElement('div'); d.textContent = s; return d.innerHTML; }
});
