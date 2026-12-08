/**
 * FAZ Cookie Manager - Cookie Banner Settings Page JS
 * Loads and saves deeply nested banner settings + per-language contents.
 * Fixed-position live preview + WordPress media uploader for brand logo.
 */
(function () {
	'use strict';

	// i18n helper — looks up fazConfig.i18n.<key> with dot-notation, falls back to provided string.
	// Not named `__`: this is a key lookup into the PHP-provided fazConfig.i18n
	// map, not gettext. Under the gettext name, translate.wordpress.org harvests
	// the dotted keys below as if they were translatable English text.
	function fazI18n(key, fallback) {
		var obj = (window.fazConfig && window.fazConfig.i18n) || {};
		// Read-only dot-path lookup via reduce (not a mutating for-loop) — a
		// pure traversal that returns the localized string or the fallback.
		var val = String(key).split('.').reduce(function (acc, part) {
			return (acc && typeof acc === 'object') ? acc[part] : undefined;
		}, obj);
		return typeof val === 'string' ? val : fallback;
	}

	// Banner the page is currently editing. Read from the ?banner_id= query
	// string so the multi-banner switcher (1.14.0+) can deep-link to a
	// specific row. On a bare editor URL PHP supplies the current default row;
	// this matters after deletion/import flows where the surviving default no
	// longer has the original ID 1.
	var bannerId = (function () {
		try {
			var match = (window.location.search || '').match(/[?&]banner_id=(\d+)/);
			var parsed = match ? parseInt(match[1], 10) : NaN;
			var fallback = parseInt((window.fazConfig && window.fazConfig.bannerId) || 0, 10);
			if (isFinite(parsed) && parsed > 0) return parsed;
			return isFinite(fallback) && fallback > 0 ? fallback : 1;
		} catch (e) { return 1; }
	})();
	var bannerData = null; // full API response
	var currentLang = 'en';
	var previewVisible = true;
	// Default per-law notice copy is localized at page load for EVERY selected
	// language (fazConfig.lawNoticeDescriptions = { lang: { gdpr, ccpa } }), so
	// switching the law reloads the law-appropriate description across all
	// translations — synchronously, no REST round-trip. Drives
	// syncLawNoticeContent, which stops e.g. CCPA copy (which names the "Do Not
	// Sell" link) from stranding on a GDPR banner that no longer renders it.
	var fazPrevLaw = null;
	var previewRequestId = 0; // race-condition guard for preview requests
	var previewFrameReady = false;
	var previewFrameHandlersBound = false;
	var pendingPreviewState = null;
	var previewLayoutTimers = [];
	var DEFAULT_PREVIEW_FRAME_HEIGHT = 280;
	var MIN_PREVIEW_FRAME_HEIGHT = 72;
	var MAX_PREVIEW_FRAME_HEIGHT = 640;

	// ── Colour-contrast checker (WCAG AA) — hoisted to module scope so
	// loadBanner()'s on-load check (outside FAZ.ready) can reach it; the
	// in-FAZ.ready colour-change handlers call it too. Self-contained:
	// only dependency is the module-level fazI18n() i18n helper.
	// Colour fields whose empty value means "no setting", not a colour.
	var FAZ_OPTIONAL_COLORS = {
		hover: ['accept', 'reject', 'settings'],
		ids: ['faz-b-detail-save-bg', 'faz-b-detail-save-text', 'faz-b-detail-save-border', 'faz-b-detail-save-hover-bg', 'faz-b-detail-save-hover-text',
			'faz-b-accept-hover-bg', 'faz-b-accept-hover-text', 'faz-b-reject-hover-bg', 'faz-b-reject-hover-text', 'faz-b-settings-hover-bg', 'faz-b-settings-hover-text',
			'faz-b-accept-hover-border', 'faz-b-reject-hover-border', 'faz-b-settings-hover-border', 'faz-b-detail-save-hover-border']
	};
	var FAZ_CONTRAST_PAIRS = [
		{ fg: 'faz-b-title-color',       bg: 'faz-b-notice-bg',       min: 4.5, label: fazI18n('banner.cTitle', 'Title vs banner background') },
		{ fg: 'faz-b-desc-color',        bg: 'faz-b-notice-bg',       min: 4.5, label: fazI18n('banner.cDesc', 'Description vs banner background') },
		{ fg: 'faz-b-link-color',        bg: 'faz-b-notice-bg',       min: 4.5, label: fazI18n('banner.cLink', 'Link vs banner background') },
		{ fg: 'faz-b-accept-text',       bg: 'faz-b-accept-bg',       min: 4.5, label: fazI18n('banner.cAccept', 'Accept button text vs its background') },
		{ fg: 'faz-b-reject-text',       bg: 'faz-b-reject-bg',       min: 4.5, label: fazI18n('banner.cReject', 'Reject button text vs its background') },
		{ fg: 'faz-b-settings-text',     bg: 'faz-b-settings-bg',      min: 4.5, label: fazI18n('banner.cSettings', 'Settings button text vs its background'), fallbackBg: 'faz-b-notice-bg' },
		{ fg: 'faz-b-catprev-save-text', bg: 'faz-b-catprev-save-bg',  min: 4.5, label: fazI18n('banner.cSave', 'Save button text vs its background') },
		{ fg: 'faz-b-detail-save-text',  bg: 'faz-b-detail-save-bg',   min: 4.5, label: fazI18n('banner.cDetailSave', 'Preference center Save button text vs its background'), optional: true, inModal: true, fallbackFg: 'faz-b-settings-text', baseBg: 'faz-b-settings-bg' },
		{ fg: 'faz-b-accept-hover-text', bg: 'faz-b-accept-hover-bg',  min: 4.5, label: fazI18n('banner.cAcceptHover', 'Accept button text vs its hover background'), optional: true, fallbackFg: 'faz-b-accept-text', baseBg: 'faz-b-accept-bg' },
		{ fg: 'faz-b-reject-hover-text', bg: 'faz-b-reject-hover-bg',  min: 4.5, label: fazI18n('banner.cRejectHover', 'Reject button text vs its hover background'), optional: true, fallbackFg: 'faz-b-reject-text', baseBg: 'faz-b-reject-bg' },
		{ fg: 'faz-b-settings-hover-text', bg: 'faz-b-settings-hover-bg', min: 4.5, label: fazI18n('banner.cSettingsHover', 'Settings button text vs its hover background'), optional: true, fallbackFg: 'faz-b-settings-text', baseBg: 'faz-b-settings-bg' },
		{ fg: 'faz-b-detail-save-hover-text', bg: 'faz-b-detail-save-hover-bg', min: 4.5, label: fazI18n('banner.cSaveHover', 'Save button text vs its hover background'), optional: true, inModal: true, fallbackFg: 'faz-b-detail-save-text', fallbackFg2: 'faz-b-settings-text', baseBg: 'faz-b-detail-save-bg', baseBg2: 'faz-b-settings-bg' },
		{ fg: 'faz-b-catprev-label',     bg: 'faz-b-notice-bg',        min: 4.5, label: fazI18n('banner.cCatLabel', 'Category label vs banner background') },
		{ fg: 'faz-b-donotsell-text',    bg: 'faz-b-notice-bg',        min: 4.5, label: fazI18n('banner.cDoNotSell', 'Do Not Sell text vs banner background') }
	];
	function fazReadColor(id) {
		// The -hex text input is the canonical value (can hold "transparent"
		// or any string); fall back to the <input type=color> swatch.
		var hex = document.getElementById(id + '-hex');
		var col = document.getElementById(id);
		var v = (hex && hex.value) || (col && col.value) || '';
		return String(v).trim().toLowerCase();
	}
	function fazHexToRgb(hex) {
		if (!/^#?[0-9a-f]{6}$/i.test(hex)) return null;
		hex = hex.replace('#', '');
		return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
	}
	function fazRelLuminance(rgb) {
		var a = rgb.map(function (v) {
			v /= 255;
			return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
		});
		return 0.2126 * a[0] + 0.7152 * a[1] + 0.0722 * a[2];
	}
	/**
	 * Background the preference centre is shown on: the stored one, else the
	 * one of the preset selected in the form, else the banner background.
	 *
	 * @return {string} A colour as stored, or as read from a colour field.
	 */
	function fazPreferenceCentreBg() {
		var pc = bannerData && bannerData.properties && bannerData.properties.config && bannerData.properties.config.preferenceCenter;
		if (pc && pc.styles && pc.styles['background-color']) return pc.styles['background-color'];
		// A theme switch strips the stored styles and the template then takes
		// the preset's, so read the preset selected in the form.
		var presets = (typeof fazConfig !== 'undefined' && fazConfig.themePresets) || [];
		var theme = getVal('faz-b-theme');
		for (var i = 0; i < presets.length; i++) {
			var ppc = presets[i].name === theme && presets[i].settings && presets[i].settings.preferenceCenter;
			if (ppc && ppc.styles && ppc.styles['background-color']) return ppc.styles['background-color'];
		}
		return fazReadColor('faz-b-notice-bg');
	}
	function fazContrastRatio(fg, bg) {
		var l1 = fazRelLuminance(fg), l2 = fazRelLuminance(bg);
		return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
	}
	function fazResolveBg(pair) {
		var v = fazReadColor(pair.bg);
		if ((v === 'transparent' || v === '') && pair.fallbackBg) v = fazReadColor(pair.fallbackBg);
		if ((v === 'transparent' || v === '') && pair.fallbackValue) v = String(pair.fallbackValue).trim().toLowerCase();
		// A transparent banner sits on the page, which we can't read here —
		// assume white, the overwhelmingly common page background.
		if (v === 'transparent' || v === '') v = '#ffffff';
		return fazHexToRgb(v);
	}
	function fazCheckContrast() {
		var panel = document.getElementById('tab-colours');
		if (!panel) return;
		var box = document.getElementById('faz-contrast-warnings');
		if (!box) {
			box = document.createElement('div');
			box.id = 'faz-contrast-warnings';
			box.setAttribute('role', 'status');
			box.setAttribute('aria-live', 'polite');
			box.style.margin = '0 0 16px';
			panel.insertBefore(box, panel.firstChild);
		}
		var issues = [];
		FAZ_CONTRAST_PAIRS.forEach(function (pair) {
			// An optional pair with both fields empty adds nothing to judge. With
			// one of them set, the other is the colour the visitor sees in its
			// place: the button's own, then the Settings one. The swatch of an
			// empty field still holds a value, so the text field is the one read.
			if (pair.optional && !getColor(pair.fg) && !getColor(pair.bg)) return;
			var fgId = [pair.fg, pair.fallbackFg, pair.fallbackFg2].filter(function (id) { return id && (!pair.optional || getColor(id)); })[0] || pair.fallbackFg;
			var bgId = [pair.bg, pair.baseBg, pair.baseBg2].filter(function (id) { return id && (!pair.optional || getColor(id)); })[0] || pair.baseBg;
			var fg = fazHexToRgb(fazReadColor(fgId));
			var bg = fazResolveBg({ bg: bgId, fallbackBg: pair.optional && !pair.inModal ? 'faz-b-notice-bg' : pair.fallbackBg,
				// A transparent Save button shows the preference centre, whose
				// background comes from the theme preset and has no field here.
				fallbackValue: pair.inModal ? fazPreferenceCentreBg() : '' });
			if (!fg || !bg) return; // transparent/unknown foreground — can't judge
			var ratio = fazContrastRatio(fg, bg);
			if (ratio < pair.min) issues.push({ label: pair.label, ratio: ratio, min: pair.min });
		});
		box.textContent = '';
		// A translucent notice background lets the page show through, so the
		// ratios above, measured on the solid colour, are not the ones a
		// visitor sees. Say so instead of reporting a pass that may not hold.
		var opacity = parseInt(getVal('faz-b-notice-opacity'), 10);
		var translucent = opacity >= 50 && opacity < 100;
		if (!issues.length && !translucent) { box.style.display = 'none'; return; }
		box.style.display = 'block';
		// Built with DOM nodes (no innerHTML) — labels are localized/static
		// and ratios are numbers, but textContent keeps it injection-proof.
		var card = document.createElement('div');
		card.style.cssText = 'border-left:4px solid var(--faz-warning,#b86900);background:#fff8e6;padding:10px 14px;border-radius:4px;font-size:13px';
		var h = document.createElement('strong');
		h.textContent = fazI18n('banner.contrastTitle', 'Accessibility: low colour contrast');
		var p = document.createElement('p');
		p.style.margin = '6px 0 4px';
		p.textContent = fazI18n('banner.contrastIntro', 'These colour pairs fall below the WCAG AA 4.5:1 minimum and may be hard to read:');
		var ul = document.createElement('ul');
		ul.style.cssText = 'margin:0;padding-left:18px';
		issues.forEach(function (i) {
			var li = document.createElement('li');
			li.textContent = i.label + ' — ' + i.ratio.toFixed(2) + ':1 (min ' + i.min + ':1)';
			ul.appendChild(li);
		});
		if (issues.length) {
			card.appendChild(h);
			card.appendChild(p);
			card.appendChild(ul);
		}
		if (translucent) {
			var note = document.createElement('p');
			note.style.margin = issues.length ? '6px 0 0' : '0';
			note.textContent = fazI18n('banner.contrastOpacity', 'The notice background is translucent: the contrast of the title, description and buttons also depends on the page behind the banner, so check it on your site.');
			card.appendChild(note);
		}
		box.appendChild(card);
	}

	// Toggle "Do Not Sell" colour row when law changes
	var lawEl = document.getElementById('faz-b-law');
	if (lawEl) {
		lawEl.addEventListener('change', function () {
			// Only here is clamping legitimate: the admin just changed the
			// regulation, so a value outside the new bounds has to move — and
			// the helper announces it rather than rewriting in silence.
			syncConsentExpiryConstraints(lawEl.value, true);
			toggleDoNotSellColorRow(lawEl.value);
			syncClassicLawCompat();
			syncLawNoticeContent(lawEl.value);
		});
	}

	// Typing a lifetime the runtime will not honour must say so at the moment it
	// is typed, not only on the next page load. clamp stays false here: the
	// admin's number is left exactly as entered.
	var expiryFieldEl = document.getElementById('faz-b-expiry');
	if (expiryFieldEl) {
		expiryFieldEl.addEventListener('change', function () {
			syncConsentExpiryConstraints(lawEl ? lawEl.value : 'gdpr', false);
		});
	}

	// Keep the editor and the runtime on the same law-aware consent lifetime.
	// The bounds must match Frontend::normalize_consent_expiry() exactly.
	//
	// GDPR-family has a CAP and no floor: six months is a maximum, and asking
	// again sooner is more protective, so 30 days is a legitimate choice the
	// editor must not overwrite. CCPA has a floor, because a consumer who opted
	// out may not be re-asked for twelve months.
	//
	// `clamp` is only ever true for a user-initiated law change. On page load
	// and on every form sync the bounds are refreshed but the VALUE is left
	// alone — rewriting it there made the field show 180 while the database
	// still held 30, so the form lied about persisted state until an unrelated
	// save destroyed the admin's number.
	function syncConsentExpiryConstraints(law, clamp) {
		var expiryEl = document.getElementById('faz-b-expiry');
		if (!expiryEl) return;
		var isCcpa = law === 'ccpa';
		var min = isCcpa ? 365 : 1;
		var max = isCcpa ? 3650 : 182;
		expiryEl.min = String(min);
		expiryEl.max = String(max);
		expiryEl.step = '1';
		var hint = document.getElementById('faz-b-expiry-hint');
		if (!clamp) {
			// Leaving the VALUE alone is right — but staying silent about it is
			// not. Frontend::normalize_consent_expiry() applies these same bounds
			// when the banner is served, so a stored CCPA lifetime of 30 shows 30
			// here and reaches visitors as 365. Not clamping avoided one lie
			// (about what is stored) by telling another (about what is served);
			// saying both numbers is the only version that is true.
			if (!hint) return;
			var stored = parseInt(expiryEl.value, 10);
			var served = isFinite(stored) ? Math.max(min, Math.min(max, stored)) : stored;
			if (isFinite(stored) && served !== stored) {
				hint.textContent = fazI18n('banner.expiryRuntimeBounded', 'This banner stores %1$d days, but visitors are served %2$d days: the selected regulation bounds the lifetime when the banner is served.')
					.replace('%1$d', String(stored))
					.replace('%2$d', String(served));
				hint.style.display = '';
				// Tagged so this branch only ever clears its OWN message: the clamp
				// notice below is managed by the clamp path, and a runtime notice
				// wiping it would delete the explanation of a rewrite the admin has
				// just watched happen.
				hint.setAttribute('data-notice', 'runtime');
			} else if ('runtime' === hint.getAttribute('data-notice')) {
				hint.style.display = 'none';
				hint.textContent = '';
				hint.removeAttribute('data-notice');
			}
			return;
		}

		var value = parseInt(expiryEl.value, 10);
		if (!isFinite(value)) return;
		var clamped = Math.max(min, Math.min(max, value));
		if (clamped === value) {
			// Nothing moved this time. The notice must go: left standing it keeps
			// reporting an older clamp, with two numbers that no longer describe
			// the field — a stale explanation is worse than none.
			if (hint) { hint.style.display = 'none'; hint.textContent = ''; hint.removeAttribute('data-notice'); }
			return;
		}

		expiryEl.value = String(clamped);
		if (hint) {
			// Say what changed and from what — a silent rewrite under the cursor
			// is how an admin loses a deliberate setting without noticing. The
			// template is translated server-side and carries %1$d / %2$d.
			var tpl = hint.getAttribute('data-template') || '';
			hint.textContent = tpl
				? tpl.replace('%1$d', String(value)).replace('%2$d', String(clamped))
				: '';
			hint.style.display = '';
			hint.setAttribute('data-notice', 'clamp');
		}
	}

	FAZ.ready(function () {
		// Serialize visible TinyMCE content into bannerData BEFORE FAZ.tabs
		// hides the outgoing panel. Registered first so it fires first.
		document.querySelectorAll('#faz-banner .faz-tab').forEach(function (btn) {
			btn.addEventListener('click', function () {
				storeCurrentLangContents();
			});
		});

		FAZ.tabs('#faz-banner');

		// TinyMCE editors initialized in hidden containers may not visually
		// render their content (iframe had 0 dimensions when setContent ran).
		// When their tab becomes visible, force a re-render:
		//  - content in data model but not painted → re-set to force paint
		//  - content lost entirely (iframe content gone) → restore from bannerData
		var tabEditors = {
			content: ['faz-b-notice-desc'],
			preferences: ['faz-b-pref-desc', 'faz-b-optout-desc']
		};
		document.querySelectorAll('#faz-banner .faz-tab').forEach(function (btn) {
			btn.addEventListener('click', function () {
				var ids = tabEditors[btn.dataset.tab];
				if (!ids) return;
				if (typeof tinyMCE === 'undefined' || !bannerData) return;
				var contents = bannerData.contents || {};
				var c = contents[currentLang] || contents[Object.keys(contents)[0]] || {};
				var notice = (c.notice && c.notice.elements) || {};
				var pref = (c.preferenceCenter && c.preferenceCenter.elements) || {};
				var stored = {
					'faz-b-notice-desc': notice.description || '',
					'faz-b-pref-desc': pref.description || '',
					'faz-b-optout-desc': ((c.optoutPopup && c.optoutPopup.elements) || {}).description || ''
				};
				ids.forEach(function (id) {
					var editor = tinyMCE.get(id);
					if (!editor) return;
					var current = editor.getContent();
					// Re-set to force the iframe to paint the content now that
					// the panel is visible. Falls back to bannerData if lost.
					editor.setContent(current || stored[id] || '');
				});
			});
		});

		// Recompute the law/content mismatch hint as the user edits the notice
		// copy (e.g. typing "Do Not Sell" into a GDPR banner). Bind the raw
		// textarea (covers Text/Quicktags mode) immediately, and the TinyMCE
		// editor once it has initialised (Visual mode).
		var noticeTa = document.getElementById('faz-b-notice-desc');
		if (noticeTa) {
			noticeTa.addEventListener('input', function () { fazUpdateLawContentHint(); });
		}
		if (typeof tinyMCE !== 'undefined') {
			var noticeHintBound = false;
			var bindNoticeHint = function (ed) {
				if (noticeHintBound || !ed) return;
				noticeHintBound = true;
				ed.on('input keyup change Undo Redo', function () { fazUpdateLawContentHint(); });
			};
			// Bind now if the editor already exists; otherwise bind when TinyMCE
			// creates it — event-driven, so it works no matter how long init takes.
			bindNoticeHint(tinyMCE.get('faz-b-notice-desc'));
			if (!noticeHintBound && typeof tinyMCE.on === 'function') {
				tinyMCE.on('AddEditor', function (e) {
					if (e && e.editor && e.editor.id === 'faz-b-notice-desc') bindNoticeHint(e.editor);
				});
			}
			// Poll fallback (≈20s) for environments where the global event doesn't fire.
			if (!noticeHintBound) {
				var noticeBindTries = 0;
				var noticeBindTimer = setInterval(function () {
					var ed = tinyMCE.get('faz-b-notice-desc');
					if (ed) { bindNoticeHint(ed); clearInterval(noticeBindTimer); }
					else if (++noticeBindTries > 80) { clearInterval(noticeBindTimer); }
				}, 250);
			}
		}

		loadBanner();
		loadDesignPresets();
		loadBannerEnabledToggle();
		syncPreviewSpacer(DEFAULT_PREVIEW_FRAME_HEIGHT);

		document.getElementById('faz-b-save').addEventListener('click', saveBanner);
		document.getElementById('faz-b-refresh-preview').addEventListener('click', function () {
			syncFormToBannerData();
			ensurePreviewFrame(true);
			refreshPreview();
		});

		// Preview toggle
		var toggleBtn = document.getElementById('faz-b-toggle-preview');
		if (toggleBtn) {
			toggleBtn.addEventListener('click', function () {
				previewVisible = !previewVisible;
				toggleBtn.textContent = previewVisible ? 'Hide Preview' : 'Show Preview';
				var panel = document.getElementById('faz-b-preview-panel');
				if (panel) {
					panel.classList.toggle('hidden', !previewVisible);
				}
				if (previewVisible) {
					ensurePreviewFrame(false);
					syncFormToBannerData();
					refreshPreview();
					schedulePreviewFrameLayoutSync([0, 120]);
				}
				syncPreviewSpacer();
			});
		}

		window.addEventListener('resize', function () {
			schedulePreviewFrameLayoutSync([0, 120]);
		});

		// Language selectors (content + preferences tabs share same banner)
		['faz-b-content-lang', 'faz-b-pref-lang'].forEach(function (id) {
			var el = document.getElementById(id);
			if (el) {
				el.addEventListener('change', function () {
					storeCurrentLangContents();
					currentLang = el.value;
					syncLangSelects(currentLang);
					populateContents(currentLang);
					// Re-evaluate the law/content mismatch hint for the now-visible
					// language (its copy may name Do-Not-Sell under a GDPR banner).
					fazUpdateLawContentHint();
				});
			}
		});

		// Auto-refresh preview on any form change (debounced)
		var previewTimer = null;
		var bannerEl = document.getElementById('faz-banner');
		if (bannerEl) {
			bannerEl.addEventListener('change', function () {
				clearTimeout(previewTimer);
				previewTimer = setTimeout(function () {
					syncFormToBannerData();
					refreshPreview();
					fazCheckContrast();
				}, 600);
			});
			bannerEl.addEventListener('input', function (e) {
				// Only auto-refresh for color inputs (instant feedback)
				if (e.target && e.target.type === 'color') {
					clearTimeout(previewTimer);
					previewTimer = setTimeout(function () {
						syncFormToBannerData();
						refreshPreview();
						fazCheckContrast();
					}, 300);
				}
			});
		}

		// --- WCAG colour-contrast checker (SC 1.4.3) -------------------------
		// The banner colours are admin-configurable, so the shipped AA-clean
		// defaults are no guarantee — a custom palette can drop key text/
		// background pairs below the 4.5:1 minimum. This is a non-blocking
		// advisory rendered at the top of the Colours tab; it never prevents
		// saving (the admin is the data controller and may have a reason).

		// ── Brand Logo Media Uploader ──
		initBrandLogoUploader();

		// ── Theme switch: reset colours to new preset ──
		var themeEl = document.getElementById('faz-b-theme');
		if (themeEl) {
			themeEl.addEventListener('change', function () {
				applyThemePreset(themeEl.value);
			});
		}

		// ── Hide irrelevant position options based on banner type ──
		var typeEl = document.getElementById('faz-b-type');
		if (typeEl) {
			typeEl.addEventListener('change', function () {
				updatePositionOptions();
				syncClassicLawCompat();
			});
		}
		var prefTypeEl = document.getElementById('faz-b-pref-type');
		if (prefTypeEl) {
			prefTypeEl.addEventListener('change', syncClassicLawCompat);
		}

		// ── Hide the Read More link colour picker when the Read More button is
		// toggled off (its colour would style an element that never renders). ──
		var readmoreToggle = document.querySelector('#faz-b-readmore-toggle input[type="checkbox"]');
		if (readmoreToggle) {
			readmoreToggle.addEventListener('change', syncReadmoreColorVisibility);
		}
		syncReadmoreColorVisibility();
	});

	// Show/hide the Read More colour control to match the Read More button toggle.
	function syncReadmoreColorVisibility() {
		var group = document.getElementById('faz-readmore-color-group');
		if (!group) return;
		var cb = document.querySelector('#faz-b-readmore-toggle input[type="checkbox"]');
		group.style.display = (cb && cb.checked) ? '' : 'none';
	}

	// Compliance guard: CCPA and "Both" render the Do-Not-Sell control, whose
	// toggle lives in the optout-popup. Classic and the legacy Full-width +
	// Pushdown combination both use the classic template, which has no popup.
	function syncClassicLawCompat() {
		var lawEl = document.getElementById('faz-b-law');
		var typeEl = document.getElementById('faz-b-type');
		var prefEl = document.getElementById('faz-b-pref-type');
		if (!lawEl || !typeEl) return;
		var lawShowsDoNotSell = lawEl.value === 'ccpa' || lawEl.value === 'gdpr_ccpa';
		var classicOpt = null;
		for (var i = 0; i < typeEl.options.length; i++) {
			if (typeEl.options[i].value === 'classic') { classicOpt = typeEl.options[i]; break; }
		}
		if (classicOpt) {
			classicOpt.disabled = lawShowsDoNotSell;
			fazSetOptionUnavailable(classicOpt, lawShowsDoNotSell);
		}

		var pushdownOpt = null;
		if (prefEl) {
			for (var j = 0; j < prefEl.options.length; j++) {
				if (prefEl.options[j].value === 'pushdown') { pushdownOpt = prefEl.options[j]; break; }
			}
			if (pushdownOpt) {
				var pushdownDisabled = lawShowsDoNotSell && (typeEl.value === 'banner' || typeEl.value === 'box');
				pushdownOpt.disabled = pushdownDisabled;
				fazSetOptionUnavailable(pushdownOpt, pushdownDisabled);
			}
		}

		// Migrate an existing Classic selection to Box. For the old Full-width +
		// Pushdown combination, preserving Full-width and switching only the
		// preference center to Popup is the least destructive compatible change.
		// Toast on an ACTUAL migration so the admin knows their layout changed.
		var migrated = false;
		if (lawShowsDoNotSell && typeEl.value === 'classic') {
			typeEl.value = 'box';
			// Classic forces pushdown; Box needs a popup-capable preference
			// center for the opt-out popup. Mirror the PHP runtime fix
			// (apply_runtime_layout_compatibility) so the stored value matches.
			if (prefEl) prefEl.value = 'popup';
			updatePositionOptions();
			migrated = true;
		} else if (lawShowsDoNotSell && (typeEl.value === 'banner' || typeEl.value === 'box') && prefEl && prefEl.value === 'pushdown') {
			prefEl.value = 'popup';
			migrated = true;
		}
		if (migrated && typeof FAZ !== 'undefined' && FAZ.notify) {
			FAZ.notify(fazI18n('banner.layoutMigrated', 'Classic / Pushdown has no opt-out popup, which a CCPA "Do Not Sell" banner requires — switched to a compatible layout.'), 'warning');
		}
		var hint = document.getElementById('faz-b-type-ccpa-hint');
		if (hint) hint.style.display = lawShowsDoNotSell ? '' : 'none';
	}

	// Append/remove a "not available for CCPA" suffix on a disabled <option> so
	// the reason is visible in the dropdown itself, not only in the hint below.
	function fazSetOptionUnavailable(opt, unavailable) {
		if (!opt) return;
		if (!opt.dataset.baseLabel) opt.dataset.baseLabel = opt.textContent;
		opt.textContent = unavailable
			? opt.dataset.baseLabel + ' — ' + fazI18n('banner.notAvailCcpa', 'not available for CCPA / US State Laws')
			: opt.dataset.baseLabel;
	}

	// Maps a law dropdown value ('ccpa' | 'gdpr' | 'gdpr_ccpa') to a default-copy
	// key. Pure CCPA → CCPA copy (names the Do-Not-Sell link). GDPR and "Both"
	// (the function receives 'gdpr_ccpa') → GDPR copy. This is a deliberate choice
	// for "Both": that banner is served to a mixed EU+US audience, so the neutral
	// GDPR copy is the safer default — the CCPA copy's "sale of personal
	// information" wording reads wrong for EU visitors, and the Do-Not-Sell button
	// is rendered and self-evident regardless. The bug this guards against is a
	// CCPA description stranded on a pure-GDPR banner (it promises a link that
	// isn't there); a Both banner always has the link, so GDPR copy is fine.
	function fazLawToDescKey(law) {
		return law === 'ccpa' ? 'ccpa' : 'gdpr';
	}

	// Per-law default notice copy for a language, localized at page load. Falls
	// back to empty defaults for an unknown language (its copy is then treated as
	// customised, so it's never clobbered).
	function fazLawDescsFor(lang) {
		var all = (typeof fazConfig !== 'undefined' && fazConfig.lawNoticeDescriptions) || {};
		return all[lang] || { gdpr: '', ccpa: '' };
	}

	// Every language the banner carries copy for. Keep stored translations in the
	// scan even if they are no longer selected; they may be re-enabled later.
	function fazAllBannerLangs() {
		var sel = (typeof fazConfig !== 'undefined' && fazConfig.languages && fazConfig.languages.selected) || [];
		var contents = (bannerData && bannerData.contents) || {};
		var langs = (sel || []).concat(Object.keys(contents), [currentLang]);
		return langs.filter(function (lang, index) {
			return lang && langs.indexOf(lang) === index;
		});
	}

	// Collapse whitespace so a description that only differs in formatting still
	// compares equal to its bundled default.
	function fazNormText(s) {
		return String(s === null || s === undefined ? '' : s).replace(/\s+/g, ' ').trim();
	}

	// Read the notice description for a language. For the visible (current)
	// language prefer the live editor; for any other language read the stored
	// state — getVal returns undefined for a TinyMCE editor on a hidden tab.
	function fazGetNoticeDescriptionFor(lang) {
		if (lang === currentLang) {
			var v = getVal('faz-b-notice-desc');
			if (v !== undefined) return v;
		}
		var c = (bannerData && bannerData.contents && bannerData.contents[lang]) || {};
		return (c.notice && c.notice.elements && c.notice.elements.description) || '';
	}

	// Convenience: the visible language's description (drives the hint).
	function fazGetNoticeDescription() {
		return fazGetNoticeDescriptionFor(currentLang);
	}

	// Write the notice description for a language into the stored state, and into
	// the live editor too when it's the visible language.
	function fazSetNoticeDescriptionFor(lang, text) {
		if (!bannerData) return;
		if (!bannerData.contents) bannerData.contents = {};
		if (!bannerData.contents[lang]) bannerData.contents[lang] = {};
		var c = bannerData.contents[lang];
		if (!c.notice) c.notice = { elements: {} };
		if (!c.notice.elements) c.notice.elements = {};
		c.notice.elements.description = text;
		if (lang === currentLang) setVal('faz-b-notice-desc', text);
	}

	// The opt-out link label named in a language's bundled CCPA copy — the text
	// inside the first double-quote pair (straight, curly, low or guillemets).
	// ASCII apostrophes are intentionally excluded so contractions cannot be
	// mistaken for a quoted control label. Lets the
	// mismatch check recognise the named link in ANY language instead of relying
	// on a hardcoded English phrase. '' when the default has no quoted label.
	// Reduce editor HTML to searchable text without parsing it into a DOM. Only
	// the separators and quote entities needed by the mismatch detector are
	// normalised; notably, &amp; is left encoded so a value cannot be decoded
	// twice into new markup or another entity.
	function fazHtmlToText(html) {
		if (html === null || html === undefined) return '';
		return String(html)
			.replace(/<!--[\s\S]*?-->/g, ' ')
			.replace(/<[^>]*>/g, ' ')
			.replace(/&(?:nbsp|ensp|emsp|thinsp);|&#(?:0*160|x0*a0);/gi, ' ')
			.replace(/&(?:quot|ldquo|rdquo|bdquo|laquo|raquo);|&#(?:0*34|x0*22|0*171|0*187|0*8220|0*8221|0*8222);/gi, '"')
			.replace(/&(?:apos|lsquo|rsquo|sbquo|lsaquo|rsaquo);|&#(?:0*39|x0*27|0*8216|0*8217|0*8218|0*8249|0*8250);/gi, "'");
	}

	function fazCcpaLinkLabel(lang) {
		var ccpa = fazNormText(fazHtmlToText(fazLawDescsFor(lang).ccpa));
		var m = ccpa.match(/["“”„‟«»‘’‚‹›]([^"“”„‟«»‘’‚‹›]{6,})["“”„‟«»‘’‚‹›]/);
		return m ? fazNormText(m[1]) : '';
	}

	// True when a notice description "promises" the Do-Not-Sell control. Layered,
	// data-derived detection (most → least precise) so it isn't English-only,
	// run against the plain-text form so inline HTML/entities can't hide it:
	//  1. the [faz_do_not_sell] (or [faz_donot_sell]) shortcode — an inline opt-out control;
	//  2. the quoted opt-out link label taken from THIS language's CCPA default;
	//  3. an English "do not sell" phrase, as a last-resort fallback.
	function fazCopyPromisesDoNotSell(rawCopy, lang) {
		var text = fazHtmlToText(rawCopy);
		if (/\[faz_do_?not_sell\b/i.test(text)) return true;
		var norm = fazNormText(text);
		var label = fazCcpaLinkLabel(lang);
		if (label && norm.toLowerCase().indexOf(label.toLowerCase()) !== -1) return true;
		return /do\s*not\s*sell/i.test(norm);
	}

	// Show the non-blocking mismatch hint when the VISIBLE language's copy still
	// promises the Do-Not-Sell link but the chosen law no longer renders it. The
	// per-language reload in syncLawNoticeContent already fixes untouched copy in
	// every language; this only flags a CUSTOMISED copy the editor is showing.
	// Safe to call repeatedly (read-only).
	function fazUpdateLawContentHint(law) {
		var hint = document.getElementById('faz-b-law-content-hint');
		if (!hint) return;
		var lawEl = document.getElementById('faz-b-law');
		var lawVal = law || (lawEl && lawEl.value) || fazPrevLaw || 'gdpr';
		var shows = (lawVal === 'ccpa' || lawVal === 'gdpr_ccpa');
		var promises = fazCopyPromisesDoNotSell(fazGetNoticeDescription(), currentLang);
		hint.style.display = (!shows && promises) ? '' : 'none';
	}

	// Every language whose stored notice copy promises the Do-Not-Sell link while
	// the current law won't render it — including translations that are not the
	// open tab. The live hint only watches the visible language; this is the
	// save-time safety net so a hidden mismatch can't ship silently.
	function fazLangsWithDoNotSellMismatch() {
		var lawEl = document.getElementById('faz-b-law');
		var lawVal = (lawEl && lawEl.value) || fazPrevLaw || 'gdpr';
		if (lawVal === 'ccpa' || lawVal === 'gdpr_ccpa') return [];
		var contents = (bannerData && bannerData.contents) || {};
		var out = [];
		fazAllBannerLangs().forEach(function (lang) {
			var c = contents[lang];
			var desc = (c && c.notice && c.notice.elements && c.notice.elements.description) || '';
			if (desc && fazCopyPromisesDoNotSell(desc, lang)) out.push(lang);
		});
		return out;
	}

	// When the law changes, reload the law-appropriate default description for
	// EVERY language whose copy is still the previous law's untouched default
	// (so a customised description is never clobbered, in any language). A
	// customised copy is left intact; the hint flags the visible-language
	// mismatch. Mirrors the Classic guard's philosophy.
	function syncLawNoticeContent(newLaw) {
		var prevLaw = fazPrevLaw;
		fazPrevLaw = newLaw;
		var langs = fazAllBannerLangs();
		var newKey = fazLawToDescKey(newLaw);
		var prevKey = fazLawToDescKey(prevLaw || 'gdpr');
		for (var i = 0; i < langs.length; i++) {
			var lang = langs[i];
			var descs = fazLawDescsFor(lang);
			var prevDefault = fazNormText(descs[prevKey]);
			var newDefault = descs[newKey] || '';
			var current = fazNormText(fazGetNoticeDescriptionFor(lang));
			// Non-customised (empty or still the previous law's default) → reload.
			if (current === '' || current === prevDefault) {
				if (newDefault && fazNormText(newDefault) !== current) {
					fazSetNoticeDescriptionFor(lang, newDefault);
				}
			}
		}
		fazUpdateLawContentHint(newLaw);
	}

	// Repair a pre-existing law/default mismatch on editor load. This is the
	// same non-destructive rule as a law change, except the comparison baseline
	// is explicitly the other law's default. Custom copy never matches and is
	// left untouched for the hint to flag.
	function syncLoadedLawNoticeContent(law) {
		var newKey = fazLawToDescKey(law);
		var oldKey = newKey === 'ccpa' ? 'gdpr' : 'ccpa';
		fazAllBannerLangs().forEach(function (lang) {
			var descs = fazLawDescsFor(lang);
			var current = fazNormText(fazGetNoticeDescriptionFor(lang));
			var oldDefault = fazNormText(descs[oldKey]);
			var newDefault = descs[newKey] || '';
			if ((current === '' || current === oldDefault) && newDefault && fazNormText(newDefault) !== current) {
				fazSetNoticeDescriptionFor(lang, newDefault);
			}
		});
		fazUpdateLawContentHint(law);
	}

	function updatePositionOptions() {
		var type = getVal('faz-b-type') || 'box';
		var posEl = document.getElementById('faz-b-position');
		var posGroup = posEl && posEl.closest('.faz-form-group');
		if (!posEl) return;
		// Centered popup has no position choice — hide the whole group
		if (posGroup) posGroup.style.display = (type === 'popup') ? 'none' : '';
		var opts = posEl.options;
		for (var i = 0; i < opts.length; i++) {
			var v = opts[i].value;
			if (type === 'box') {
				// Box: only bottom-left / bottom-right make sense
				opts[i].hidden = (v === 'top' || v === 'bottom');
			} else {
				// Banner/Classic: only top / bottom make sense
				opts[i].hidden = (v === 'bottom-left' || v === 'bottom-right');
			}
		}
		// If current selection is now hidden, switch to a visible default
		if (posEl.options[posEl.selectedIndex] && posEl.options[posEl.selectedIndex].hidden) {
			posEl.value = (type === 'box') ? 'bottom-right' : 'bottom';
		}

		// Show category preview colours only for classic type
		var catPrevCard = document.getElementById('faz-catprev-colors-card');
		if (catPrevCard) {
			catPrevCard.style.display = (type === 'classic') ? '' : 'none';
		}

		// Classic forces pushdown preference center; other types allow free choice.
		var prefEl = document.getElementById('faz-b-pref-type');
		if (prefEl) {
			if (type === 'classic') {
				prefEl.value = 'pushdown';
				prefEl.disabled = true;
			} else {
				prefEl.disabled = false;
				// Box + pushdown opens the preferences inside the box (#392);
				// only the centred popup has no pushdown layout.
				if (type === 'popup' && prefEl.value === 'pushdown') {
					prefEl.value = 'popup';
				}
				// Popup has no sidebar template — disable the option and fall back
				// to popup if it was previously selected.
				var sidebarOpt = prefEl.querySelector('option[value="sidebar"]');
				if (sidebarOpt) {
					sidebarOpt.disabled = (type === 'popup');
				}
				if (type === 'popup' && prefEl.value === 'sidebar') {
					prefEl.value = 'popup';
				}
			}
		}

		// Soft cookie wall toggle: only relevant for box/popup/banner types
		var wallGroup = document.getElementById('faz-soft-cookie-wall-group');
		var wallEl = document.getElementById('faz-b-soft-cookie-wall');
		if (wallGroup) {
			if (type === 'classic') {
				wallGroup.style.display = 'none';
				if (wallEl) {
					wallEl.checked = false;
					wallEl.disabled = true;
				}
			} else {
				wallGroup.style.display = '';
				if (wallEl) {
					wallEl.disabled = false;
				}
			}
		}
	}

		function loadBanner() {
			FAZ.get('banners/' + bannerId).then(function (data) {
				bannerData = data;
				normalizeBannerConfig(bannerData.properties);
				populateSettings();
				showImageHostWarnings();
				populateContents(currentLang);
				// Repair untouched copy stranded under the other law. Custom copy
				// remains unchanged and is surfaced by the mismatch hint.
				syncLoadedLawNoticeContent(fazPrevLaw || 'gdpr');
				populateGeoTargeting();
			// Init color pickers after populating values
			FAZ.initColorPickers();
			// Filter position options for current type
			updatePositionOptions();
			// Gate the Classic layout for a CCPA / Both banner on initial load
			// too — an existing Classic banner saved before this guard must be
			// migrated to Box when it opens in the editor, not only on a later
			// law change or preset apply. Without this the admin could re-save
			// the invalid (opt-out-less) combination unknowingly.
			syncClassicLawCompat();
			ensurePreviewFrame(false);
			// Render live preview
			refreshPreview();
			// Surface any below-AA colour pairs already saved on this banner.
			fazCheckContrast();
			// Multi-banner switcher (1.14.0+) — list every banner row so
			// the admin can jump between them via ?banner_id=N.
			populateSwitcher();
		}).catch(function (err) {
			// Distinguish "the requested ?banner_id= row doesn't exist" (the
			// /banners/{id} endpoint returns 404 with code=fazcookie_rest_invalid_id)
			// from generic load failures (5xx, network). The former is the
			// common case after a banner deletion or an old bookmark from
			// before the 1.14.1 auto-increment fix — surface it in-page with
			// a recoverable CTA instead of a transient toast.
			var isMissing = !!err && (
				err.code === 'fazcookie_rest_invalid_id'
				|| err.code === 'rest_no_route'
				|| (err.data && err.data.status === 404)
			);
			if ( isMissing ) {
				showMissingBannerNotice(bannerId);
				return;
			}
			FAZ.notify(fazI18n('banner.loadFailed', 'Failed to load banner settings.'), 'error');
		});
	}

	// Render the "this banner does not exist" notice and hide the editor.
	// Looks up the actual default banner so the recovery link can deep-link
	// to a row that exists, instead of guessing id=1.
	function showMissingBannerNotice(badId) {
		var notice  = document.getElementById('faz-banner-missing');
		var body    = document.getElementById('faz-banner-body');
		var idEl    = document.getElementById('faz-banner-missing-id');
		var tabs    = document.getElementById('faz-banner-tabs');
		var switcher = document.getElementById('faz-b-switcher');
		var cta     = document.getElementById('faz-banner-missing-default');
		if (!notice) return;

		notice.style.display = '';
		if (body)    body.style.display = 'none';
		if (tabs)    tabs.style.display = 'none';
		if (switcher) switcher.style.display = 'none';
		if (idEl) idEl.textContent = '#' + String(badId);

		// Build the recovery link. Default target: the existing banner_default=1
		// row. Falls back to the first available banner. Final fallback: the
		// page without banner_id so the server-side default kicks in.
		var base = window.location.href.split('?')[0];
		var page = (window.location.search.match(/page=([^&]+)/) || [null, 'faz-cookie-manager-banner'])[1];
		var fallbackUrl = base + '?page=' + encodeURIComponent(page);
		if (cta) cta.href = fallbackUrl;
		FAZ.get('banners').then(function (rows) {
			if (!Array.isArray(rows) || !rows.length) return;
			var pick = rows.filter(function (b) { return Number(b['default']) === 1; })[0] || rows[0];
			if (pick && cta) cta.href = fallbackUrl + '&banner_id=' + Number(pick.id);
		}).catch(function () { /* keep the bare-page fallback */ });
	}

	// ── Multi-banner switcher (1.14.0+) ─────────────────────────────────
	// Populates #faz-b-switcher with every banner row, lets the admin
	// jump between banners via ?banner_id=N, create a new banner cloned
	// from the current one, and delete the current banner (except the
	// last remaining row).
	function populateSwitcher() {
		var wrap    = document.getElementById('faz-b-switcher');
		var chips   = document.getElementById('faz-b-switcher-chips');
		var newBtn  = document.getElementById('faz-b-switcher-new');
		var delBtn  = document.getElementById('faz-b-switcher-delete');
		if (!wrap || !chips || !newBtn) return;

		// Build a single chip element. Stored in a local helper so the
		// render call site stays narrative — we lay out the chip once,
		// then iterate once and append.
		function renderChip(b) {
			var btn = document.createElement('button');
			btn.type = 'button';
			btn.className = 'faz-switcher-chip';
			btn.dataset.bannerId = String(b.id);
			var isActive = Number(b.id) === Number(bannerId);
			btn.style.padding = '.25rem .65rem';
			btn.style.fontSize = '13px';
			btn.style.lineHeight = '1.4';
			btn.style.borderRadius = '999px';
			btn.style.border = '1px solid ' + (isActive ? '#1f2937' : '#d1d5db');
			btn.style.background = isActive ? '#1f2937' : '#fff';
			btn.style.color = isActive ? '#fff' : '#374151';
			btn.style.cursor = isActive ? 'default' : 'pointer';
			btn.style.fontWeight = isActive ? '600' : '400';
			btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
			var label = b.name || ('Banner #' + b.id);
			if (Number(b['default']) === 1) label = '★ ' + label;
			if (Number(b.status) !== 1) label += ' (' + fazI18n('banner.inactive', 'inactive') + ')';
			btn.textContent = label;
			if (!isActive) {
				btn.addEventListener('click', function () {
					var base = window.location.href.split('?')[0];
					var page = (window.location.search.match(/page=([^&]+)/) || [null, 'faz-cookie-manager-banner'])[1];
					window.location.href = base + '?page=' + encodeURIComponent(page) + '&banner_id=' + Number(b.id);
				});
			}
			return btn;
		}

		FAZ.get('banners').then(function (data) {
			var rows = Array.isArray(data) ? data : [];
			while (chips.firstChild) { chips.removeChild(chips.firstChild); }
			rows.forEach(function (b) { chips.appendChild(renderChip(b)); });
			if (delBtn) {
				var current = rows.filter(function (b) { return Number(b.id) === Number(bannerId); })[0];
				var canDelete = rows.length > 1 && current && Number(current['default']) !== 1;
				delBtn.style.display = canDelete ? '' : 'none';
			}
		}).catch(function () { /* network glitch — switcher just doesn't appear */ });

		// In-page rename: the input now lives in the General tab as
		// #faz-b-name (1.14.1+). Bind once per page load. On commit we PUT
		// the new name, then re-render the chip row so the visible label
		// updates without a page reload.
		var nameIn = document.getElementById('faz-b-name');
		if (nameIn && !nameIn.dataset.fazNameBound) {
			var commitName = function () {
				if (!bannerData) return;
				var next = (nameIn.value || '').trim();
				if (!next) { nameIn.value = bannerData.name || ''; return; }
				if (next === bannerData.name) return;
				FAZ.put('banners/' + bannerId, {
					name: next,
					status: bannerData.status,
					'default': bannerData['default'],
					properties: bannerData.properties,
					contents: bannerData.contents
				}).then(function () {
					bannerData.name = next;
					FAZ.notify(fazI18n('banner.renamed', 'Banner renamed.'));
					// Re-render the chip row so the new name is reflected.
					populateSwitcher();
				}).catch(function () {
					FAZ.notify(fazI18n('banner.renameFailed', 'Failed to save the new name.'), 'error');
					nameIn.value = bannerData.name || '';
				});
			};
			nameIn.addEventListener('blur', commitName);
			nameIn.addEventListener('keydown', function (e) {
				if (e.key === 'Enter') { e.preventDefault(); nameIn.blur(); }
				if (e.key === 'Escape') { nameIn.value = bannerData ? (bannerData.name || '') : ''; nameIn.blur(); }
			});
			nameIn.dataset.fazNameBound = '1';
		}
		// Seed the in-tab rename input from the loaded bannerData.
		if (nameIn && bannerData && typeof bannerData.name === 'string') {
			nameIn.value = bannerData.name;
		}
		if (!newBtn.dataset.fazSwitcherBound) {
			newBtn.addEventListener('click', openNewBannerModal);
			newBtn.dataset.fazSwitcherBound = '1';
		}
		if (delBtn && !delBtn.dataset.fazSwitcherBound) {
			delBtn.addEventListener('click', function () {
				if (!window.confirm(fazI18n('banner.deleteConfirm', 'Delete this banner permanently? This cannot be undone.'))) return;
				delBtn.disabled = true;
				// Helper: navigate back to the page-without-banner-id so the
				// editor mounts on the default banner. Used by both the
				// happy-path post-delete reload and the "already gone"
				// recovery path triggered by a 404 from a stale tab.
				// CodeRabbit feedback: use location.replace() so the back
				// button doesn't return to a dead banner_id state.
				var redirectToDefault = function () {
					var base = window.location.href.split('?')[0];
					var page = (window.location.search.match(/page=([^&]+)/) || [null, 'faz-cookie-manager-banner'])[1];
					window.location.replace(base + '?page=' + encodeURIComponent(page));
				};
				// "Already gone" recovery: longer delay than the happy-path
				// reload so the admin has time to perceive the toast, and
				// the user can cancel by interacting (mouse/keyboard).
				// Doubles further when prefers-reduced-motion is set.
				var redirectWithGrace = function () {
					var delay = 1500;
					try {
						if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
							delay = 2000;
						}
					} catch (e) { /* matchMedia unavailable on very old IE; keep default */ }
					var timer = setTimeout(redirectToDefault, delay);
					var cancelOnce = function () {
						clearTimeout(timer);
						window.removeEventListener('pointermove', cancelOnce);
						window.removeEventListener('keydown', cancelOnce);
					};
					window.addEventListener('pointermove', cancelOnce, { once: true });
					window.addEventListener('keydown', cancelOnce, { once: true });
				};
				FAZ.del('banners/' + bannerId).then(function (resp) {
					// REST returns the deleted row count from $wpdb->delete.
					// With the 1.14.1+ server-side existence probe a non-
					// existent id reaches us as a 404 (handled in .catch),
					// not as 0-affected — so a 0 here means the row was
					// gone between the probe and the DELETE statement
					// (race condition on a concurrent admin session). Treat
					// it as "already deleted" rather than a hard failure.
					var n = (typeof resp === 'number') ? resp : (resp && typeof resp.deleted === 'number' ? resp.deleted : 1);
					if (!n) {
						FAZ.notify(fazI18n('banner.alreadyDeleted', 'This banner was already removed. Reloading…'));
						redirectWithGrace();
						return;
					}
					// Verify with a second GET so we don't reload to a
					// cached page that still shows the deleted banner.
					return FAZ.get('banners').then(function (rows) {
						var still = Array.isArray(rows) && rows.some(function (b) { return Number(b.id) === Number(bannerId); });
						if (still) {
							delBtn.disabled = false;
							FAZ.notify(fazI18n('banner.deleteFailed', 'Failed to delete banner.') + ' (server still lists id=' + bannerId + ')', 'error');
							return;
						}
						FAZ.notify(fazI18n('banner.deleted', 'Banner deleted.'));
						redirectToDefault();
					});
				}).catch(function (err) {
					// "Already gone" path: 404 from the existence probe in
					// the REST DELETE handler. Happens when the tab is
					// stale (e.g. another admin already deleted this
					// banner, or it was the phantom id=2513570-style
					// orphan left over from the pre-1.14.1 auto-increment
					// leak). Quiet the error, tell the admin what
					// happened, reload onto the default banner.
					var alreadyGone = err && (
						err.code === 'fazcookie_rest_invalid_id'
						|| err.code === 'rest_no_route'
						|| (err.data && err.data.status === 404)
					);
					if ( alreadyGone ) {
						FAZ.notify(fazI18n('banner.alreadyDeleted', 'This banner was already removed. Reloading…'));
						redirectWithGrace();
						return;
					}
					delBtn.disabled = false;
					var detail = '';
					if (err && err.code) detail = ' [' + err.code + ']';
					else if (err && err.message) detail = ' [' + err.message + ']';
					FAZ.notify(fazI18n('banner.deleteFailed', 'Failed to delete banner.') + detail, 'error');
					if (window.console && console.error) console.error('FAZ delete banner failed', err);
				});
			});
			delBtn.dataset.fazSwitcherBound = '1';
		}
	}

	// ── "+ New banner" modal — collects the minimum info needed to spin
	// up a meaningful banner row instead of silently cloning the current
	// one. Asks for: name, applicable law (GDPR/CCPA — drives the default
	// config seed), optional region presets + custom country codes, optional
	// priority, optional "use as default fallback" flag.
	function openNewBannerModal() {
		var form = document.createElement('div');
		form.style.cssText = 'display:flex;flex-direction:column;gap:1rem;min-width:480px;';

		// Name
		var nameWrap = document.createElement('div');
		var nameLabel = document.createElement('label');
		nameLabel.textContent = fazI18n('banner.new.name', 'Banner name');
		nameLabel.style.cssText = 'display:block;font-weight:500;margin-bottom:.25rem;';
		var nameInput = document.createElement('input');
		nameInput.type = 'text';
		nameInput.className = 'faz-input';
		nameInput.style.width = '100%';
		nameInput.placeholder = fazI18n('banner.new.namePlaceholder', 'e.g. CCPA US visitors');
		nameInput.value = fazI18n('banner.new.defaultName', 'New banner');
		nameWrap.appendChild(nameLabel);
		nameWrap.appendChild(nameInput);
		form.appendChild(nameWrap);

		// Law
		var lawWrap = document.createElement('div');
		var lawLabel = document.createElement('label');
		lawLabel.textContent = fazI18n('banner.new.law', 'Consent model');
		lawLabel.style.cssText = 'display:block;font-weight:500;margin-bottom:.25rem;';
		var lawHelp = document.createElement('div');
		lawHelp.className = 'faz-help';
		lawHelp.style.cssText = 'margin-bottom:.4rem;';
		lawHelp.innerHTML = fazI18n(
			'banner.new.lawHelp',
			'Pick the legal paradigm, not the country — language, "Do not sell" copy and country targeting live in the Content + Geo Targeting tabs after creation.<br><strong>Opt-in</strong> covers GDPR, UK-GDPR, ePrivacy, LGPD (Brazil), Swiss nFADP, PIPEDA (Canada), KVKK (Turkey) and similar consent-first regimes. <strong>Opt-out</strong> covers CCPA/CPRA (California), Virginia CDPA, Colorado CPA, Connecticut CTDPA, Utah UCPA and other US state laws.'
		);
		var lawSelect = document.createElement('select');
		lawSelect.className = 'faz-input';
		lawSelect.style.width = '100%';
		[
			{ value: 'gdpr', label: fazI18n('banner.new.lawOptionGdpr', 'Opt-in — GDPR, UK-GDPR, ePrivacy, LGPD, nFADP, PIPEDA, …') },
			{ value: 'ccpa', label: fazI18n('banner.new.lawOptionCcpa', 'Opt-out — CCPA/CPRA, Virginia, Colorado, Connecticut, Utah, …') }
		].forEach(function (opt) {
			var o = document.createElement('option');
			o.value = opt.value;
			o.textContent = opt.label;
			lawSelect.appendChild(o);
		});
		lawWrap.appendChild(lawLabel);
		lawWrap.appendChild(lawHelp);
		lawWrap.appendChild(lawSelect);
		form.appendChild(lawWrap);

		// Region preset chips — quick targets for the new banner. The same
		// REGION_PRESETS map the Geo Targeting tab uses, so toggling
		// "EU/EEA" here produces the same target_countries the tab does.
		var regWrap = document.createElement('div');
		var regLabel = document.createElement('label');
		regLabel.textContent = fazI18n('banner.new.regions', 'Target regions (optional)');
		regLabel.style.cssText = 'display:block;font-weight:500;margin-bottom:.25rem;';
		var regHelp = document.createElement('div');
		regHelp.className = 'faz-help';
		regHelp.style.cssText = 'margin-bottom:.4rem;';
		regHelp.textContent = fazI18n('banner.new.regionsHelp', 'Tick the regions this banner should target. Leave all unchecked to make this a match-all / fallback banner.');
		var regGrid = document.createElement('div');
		regGrid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:.4rem;';
		var REGION_LABELS = {
			EU: fazI18n('banner.new.regionEu', 'EU / EEA (27 + IS, LI, NO)'),
			UK: fazI18n('banner.new.regionUk', 'United Kingdom (UK-GDPR)'),
			US: fazI18n('banner.new.regionUs', 'United States'),
			CA: fazI18n('banner.new.regionCa', 'Canada'),
			BR: fazI18n('banner.new.regionBr', 'Brazil (LGPD)'),
			AU: fazI18n('banner.new.regionAu', 'Australia'),
			JP: fazI18n('banner.new.regionJp', 'Japan'),
			CH: fazI18n('banner.new.regionCh', 'Switzerland (nFADP)'),
			ZA: fazI18n('banner.new.regionZa', 'South Africa (POPIA)'),
			TR: fazI18n('banner.new.regionTr', 'Türkiye (KVKK)')
		};
		Object.keys(REGION_PRESETS).forEach(function (key) {
			var lbl = document.createElement('label');
			lbl.className = 'faz-toggle';
			lbl.innerHTML = ''; // build child nodes safely
			var input = document.createElement('input');
			input.type = 'checkbox';
			input.className = 'faz-b-new-region';
			input.value = key;
			var track = document.createElement('span');
			track.className = 'faz-toggle-track';
			var txt = document.createElement('span');
			txt.textContent = REGION_LABELS[key] || key;
			lbl.appendChild(input);
			lbl.appendChild(track);
			lbl.appendChild(txt);
			regGrid.appendChild(lbl);
		});
		regWrap.appendChild(regLabel);
		regWrap.appendChild(regHelp);
		regWrap.appendChild(regGrid);
		form.appendChild(regWrap);

		// Custom country codes
		var customWrap = document.createElement('div');
		var customLabel = document.createElement('label');
		customLabel.textContent = fazI18n('banner.new.customCountries', 'Additional country codes (optional)');
		customLabel.style.cssText = 'display:block;font-weight:500;margin-bottom:.25rem;';
		var customInput = document.createElement('input');
		customInput.type = 'text';
		customInput.className = 'faz-input';
		customInput.style.width = '100%';
		customInput.placeholder = fazI18n('banner.new.customCountriesPlaceholder', 'NZ, SG, KR');
		customWrap.appendChild(customLabel);
		customWrap.appendChild(customInput);
		form.appendChild(customWrap);

		// Priority + default-fallback (compact row)
		var rowWrap = document.createElement('div');
		rowWrap.style.cssText = 'display:flex;gap:1rem;align-items:flex-end;';
		var prioWrap = document.createElement('div');
		var prioLabel = document.createElement('label');
		prioLabel.textContent = fazI18n('banner.new.priority', 'Priority');
		prioLabel.style.cssText = 'display:block;font-weight:500;margin-bottom:.25rem;font-size:13px;';
		var prioInput = document.createElement('input');
		prioInput.type = 'number';
		prioInput.className = 'faz-input';
		prioInput.min = '0'; prioInput.max = '9999'; prioInput.step = '1'; prioInput.value = '0';
		prioInput.style.width = '120px';
		prioWrap.appendChild(prioLabel);
		prioWrap.appendChild(prioInput);
		var defWrap = document.createElement('div');
		defWrap.style.cssText = 'flex:1;';
		var defLbl = document.createElement('label');
		defLbl.className = 'faz-toggle';
		var defInput = document.createElement('input');
		defInput.type = 'checkbox';
		var defTrack = document.createElement('span');
		defTrack.className = 'faz-toggle-track';
		var defText = document.createElement('span');
		defText.textContent = fazI18n('banner.new.useAsDefault', 'Use as default fallback');
		defLbl.appendChild(defInput);
		defLbl.appendChild(defTrack);
		defLbl.appendChild(defText);
		defWrap.appendChild(defLbl);
		rowWrap.appendChild(prioWrap);
		rowWrap.appendChild(defWrap);
		form.appendChild(rowWrap);

		// Footer buttons
		var footer = document.createElement('div');
		var cancelBtn = document.createElement('button');
		cancelBtn.type = 'button';
		cancelBtn.className = 'faz-btn faz-btn-secondary';
		cancelBtn.textContent = fazI18n('banner.new.cancel', 'Cancel');
		var createBtn = document.createElement('button');
		createBtn.type = 'button';
		createBtn.className = 'faz-btn faz-btn-primary';
		createBtn.textContent = fazI18n('banner.new.create', 'Create banner');
		footer.appendChild(cancelBtn);
		footer.appendChild(createBtn);

		var m = FAZ.modal({
			title: fazI18n('banner.new.title', 'Create a new banner'),
			body: form,
			footer: footer,
			size: 'lg'
		});

		cancelBtn.addEventListener('click', function () { m.close(); });

		createBtn.addEventListener('click', function () {
			var name = (nameInput.value || '').trim();
			if (!name) { nameInput.focus(); return; }
			var law = lawSelect.value === 'ccpa' ? 'ccpa' : 'gdpr';

			// Collect target countries: region preset codes + custom codes,
			// deduped + normalised by the helper the Geo Targeting tab uses.
			var targets = [];
			form.querySelectorAll('.faz-b-new-region:checked').forEach(function (cb) {
				targets = targets.concat(REGION_PRESETS[cb.value] || []);
			});
			if (customInput.value) {
				targets = targets.concat(customInput.value.split(/[,\s]+/));
			}
			targets = normaliseCountryCodes(targets);

			var priority = parseInt(prioInput.value, 10);
			if (!isFinite(priority) || priority < 0) priority = 0;

			createBtn.disabled = true;
			cancelBtn.disabled = true;
			createBtn.textContent = fazI18n('banner.new.creating', 'Creating…');

			// Pull the law-appropriate default config so the new banner
			// starts with sane content/translations/colours instead of an
			// empty shell.
			FAZ.get('banners/configs').then(function (configs) {
				var properties = (configs && configs[law]) ? configs[law] : (bannerData ? bannerData.properties : {});
				return FAZ.post('banners', {
					name: name,
					status: true,
					'default': !!defInput.checked,
					properties: properties,
					contents: bannerData ? bannerData.contents : {},
					target_countries: targets,
					priority: priority
				});
			}).then(function (created) {
				var newId = created && created.id ? Number(created.id) : 0;
				if (newId <= 0) {
					FAZ.notify(fazI18n('banner.new.failed', 'Failed to create banner.'), 'error');
					createBtn.disabled = false;
					cancelBtn.disabled = false;
					createBtn.textContent = fazI18n('banner.new.create', 'Create banner');
					return;
				}
				var base = window.location.href.split('?')[0];
				var page = (window.location.search.match(/page=([^&]+)/) || [null, 'faz-cookie-manager-banner'])[1];
				window.location.href = base + '?page=' + encodeURIComponent(page) + '&banner_id=' + newId;
			}).catch(function () {
				FAZ.notify(fazI18n('banner.new.failed', 'Failed to create banner.'), 'error');
				createBtn.disabled = false;
				cancelBtn.disabled = false;
				createBtn.textContent = fazI18n('banner.new.create', 'Create banner');
			});
		});
	}

	// ── Geo Targeting (multi-banner geo-routing, 1.14.0+) ────────────────
	//
	// Region presets group ISO-3166 alpha-2 codes into clickable bundles
	// used by the multi-banner picker.
	//
	// EU = 27 EU + 3 EEA (Iceland, Liechtenstein, Norway) — 30 countries,
	// deliberately WITHOUT GB. UK is a separate preset because UK-GDPR is
	// a distinct regime and admins that want different copy / cookie text
	// for UK-vs-EU visitors need to be able to target them independently.
	// (The legacy server-side region_map in Settings → Geolocation does
	// include GB in 'eu' for backward compat with installs that only have
	// the single-banner global geo-targeting setting, but multi-banner
	// geo-routing keeps the two paradigms separate by design.)
	var REGION_PRESETS = {
		EU: ['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE','IS','LI','NO'],
		UK: ['GB'],
		US: ['US'],
		CA: ['CA'],
		BR: ['BR'],
		AU: ['AU'],
		JP: ['JP'],
		CH: ['CH'],
		ZA: ['ZA'],
		TR: ['TR']
	};

	function normaliseCountryCodes(input) {
		var out = [];
		var seen = {};
		var list = Array.isArray(input) ? input : String(input || '').split(/[,\s]+/);
		for (var i = 0; i < list.length; i++) {
			var code = String(list[i] || '').trim().toUpperCase();
			if (/^[A-Z]{2}$/.test(code) && !seen[code]) {
				seen[code] = true;
				out.push(code);
			}
		}
		out.sort();
		return out;
	}

	function populateGeoTargeting() {
		if (!bannerData) return;
		var targets = normaliseCountryCodes(bannerData.target_countries || []);
		// Region checkboxes: tick a preset only when ALL of its countries are
		// in the target list. When SOME (but not all) are present, leave the
		// checkbox unchecked AND set the HTML5 `indeterminate` flag so the
		// admin sees the partial-match state. collectGeoTargeting() inspects
		// the same indeterminate flag to avoid re-adding the missing
		// countries on save — fixes issue #105 (lossy round-trip).
		// `indeterminate` is purely visual; on user-click the browser clears
		// it automatically, switching the preset to the explicit "all in"
		// or "none in" semantic the admin just expressed.
		var regionInputs = document.querySelectorAll('.faz-b-geo-region');
		for (var i = 0; i < regionInputs.length; i++) {
			var key = regionInputs[i].value;
			var preset = REGION_PRESETS[key] || [];
			var inSet = preset.filter(function (c) { return targets.indexOf(c) !== -1; });
			var allIn = preset.length > 0 && inSet.length === preset.length;
			var someIn = !allIn && inSet.length > 0;
			regionInputs[i].checked = allIn;
			regionInputs[i].indeterminate = someIn;
			// Bind a one-time change handler that flips indeterminate off when
			// the admin actually clicks the checkbox — the browser does this
			// natively but explicit is safer across older webview engines.
			if (!regionInputs[i].dataset.fazTriBound) {
				regionInputs[i].addEventListener('change', function () { this.indeterminate = false; });
				regionInputs[i].dataset.fazTriBound = '1';
			}
		}
		// Custom field: codes that are NOT covered by any ticked region
		// preset AND not covered by any indeterminate-preset partial match
		// (those countries already represent the admin's manual selection,
		// so they don't need to be duplicated in the custom field).
		var coveredByRegion = {};
		for (var j = 0; j < regionInputs.length; j++) {
			if (!regionInputs[j].checked) continue;
			var p = REGION_PRESETS[regionInputs[j].value] || [];
			for (var k = 0; k < p.length; k++) coveredByRegion[p[k]] = true;
		}
		var leftover = targets.filter(function (c) { return !coveredByRegion[c]; });
		var customInput = document.getElementById('faz-b-geo-custom');
		if (customInput) customInput.value = leftover.join(', ');
		// Priority + default flag.
		var priorityInput = document.getElementById('faz-b-geo-priority');
		if (priorityInput) priorityInput.value = (bannerData.priority != null ? bannerData.priority : 0);
		var defaultInput = document.getElementById('faz-b-geo-default');
		if (defaultInput) defaultInput.checked = !!bannerData['default'];

		// Default-flag impact preview. When the admin ticks this toggle on
		// a banner that's NOT currently the default, list the names of the
		// peer banners whose default flag the save will clear. Gives the
		// admin visibility into the destructive side-effect documented in
		// the help text, before they hit Save.
		(function bindDefaultImpactPreview() {
			var toggle = document.getElementById('faz-b-geo-default');
			var impact = document.getElementById('faz-b-geo-default-impact');
			if (!toggle || !impact) return;
			var refresh = function () {
				if (!toggle.checked) { impact.style.display = 'none'; impact.textContent = ''; return; }
				FAZ.get('banners').then(function (data) {
					var rows = Array.isArray(data) ? data : [];
					var others = rows
						.filter(function (b) { return Number(b.id) !== Number(bannerId) && Number(b['default']) === 1; })
						.map(function (b) { return b.name || ('Banner #' + b.id); });
					if (others.length === 0) {
						impact.style.display = 'none';
						impact.textContent = '';
						return;
					}
					impact.textContent = fazI18n(
						'banner.defaultImpact',
						'Saving will clear the default flag on: '
					) + others.join(', ') + '.';
					impact.style.display = '';
				}).catch(function () { /* network glitch — silent, will be caught on save */ });
			};
			refresh();
			if (!toggle.dataset.fazDefaultImpactBound) {
				toggle.addEventListener('change', refresh);
				toggle.dataset.fazDefaultImpactBound = '1';
			}
		})();
	}

	function collectGeoTargeting() {
		var collected = [];
		var regionInputs = document.querySelectorAll('.faz-b-geo-region');
		for (var i = 0; i < regionInputs.length; i++) {
			// Tri-state semantics (issue #105): only checked presets
			// contribute their full country list. Indeterminate presets
			// (partial-match populated by populateGeoTargeting) stay out —
			// their already-present countries are in the custom field, so
			// adding the full preset back would re-introduce the missing
			// ones the admin had removed.
			if (!regionInputs[i].checked || regionInputs[i].indeterminate) continue;
			var preset = REGION_PRESETS[regionInputs[i].value] || [];
			collected = collected.concat(preset);
		}
		var customInput = document.getElementById('faz-b-geo-custom');
		if (customInput && customInput.value) {
			collected = collected.concat(customInput.value.split(/[,\s]+/));
		}
		var priorityInput = document.getElementById('faz-b-geo-priority');
		var priority = priorityInput ? parseInt(priorityInput.value, 10) : 0;
		if (!isFinite(priority) || priority < 0) priority = 0;
		var defaultInput = document.getElementById('faz-b-geo-default');
		return {
			target_countries: normaliseCountryCodes(collected),
			priority: priority,
			'default': defaultInput ? !!defaultInput.checked : false
		};
	}

	/**
	 * Load the "Enable cookie banner" toggle state from /settings and wire
	 * up a live change handler that writes back to the same option. The
	 * setting is also available on the Settings page (Banner Control card);
	 * we mirror it here so users have an obvious entry-point on the Cookie
	 * Banner page (publisher feedback, 2026-05).
	 */
	function loadBannerEnabledToggle() {
		var toggle = document.getElementById('faz-b-enabled');
		if (!toggle) return;
		FAZ.get('settings').then(function (settings) {
			var enabled = !!(settings && settings.banner_control && settings.banner_control.status);
			toggle.checked = enabled;
			toggle.addEventListener('change', function () {
				var newValue = !!toggle.checked;
				// Optimistic UI — revert on failure.
				FAZ.post('settings', {
					banner_control: { status: newValue }
				}).then(function () {
					FAZ.notify(newValue
						? fazI18n('banner.enabled', 'Cookie banner enabled.')
						: fazI18n('banner.disabled', 'Cookie banner disabled.'));
				}).catch(function () {
					toggle.checked = !newValue;
					FAZ.notify(fazI18n('banner.toggleFailed', 'Failed to update banner status.'), 'error');
				});
			});
		}).catch(function () {
			// Quiet failure — the Settings page remains as the source of truth.
			toggle.disabled = true;
		});
	}

	// ── Populate Settings (non-language fields) ──

	function populateSettings() {
		if (!bannerData) return;
		var props = bannerData.properties || {};
		var s = props.settings || {};
		var b = props.behaviours || {};
		var config = props.config || {};

		// General tab - type is stored directly (classic is its own type since v1.6).
		var displayType = s.type || 'box';
		setVal('faz-b-type', displayType);
		setVal('faz-b-position', s.position || 'bottom-right');
		setVal('faz-b-theme', s.theme || 'light');
		// Empty means "keep the shipped 2px" (issue #191): the template only emits
		// --faz-btn-border-radius when this is set, so a blank field leaves every
		// existing banner byte-identical.
		setVal('faz-b-border-radius', s.borderRadius || '');
		// Same contract for the notice opacity and text alignment: empty emits
		// nothing, so an untouched banner renders exactly as before.
		setVal('faz-b-notice-opacity', s.noticeOpacity || '');
		setVal('faz-b-text-align', s.textAlign || '');
		setVal('faz-b-pref-type', s.preferenceCenterType || 'popup');
		var wallEl = document.getElementById('faz-b-soft-cookie-wall');
		if (wallEl) wallEl.checked = !!s.softCookieWall;
		// Fallback expiry when the banner has no stored consentExpiry.value
		// (newly cloned/migrated banners). Law-aware to match the JSON config
		// defaults: opt-in (GDPR-family) banners default to 180 days — the
		// Garante caps consent validity at 6 months, so the old blanket 365
		// fallback silently exceeded it; opt-out (CCPA) banners default to 365.
		setVal('faz-b-expiry', (s.consentExpiry && s.consentExpiry.value) || ((s.applicableLaw === 'ccpa') ? 365 : 180));
		// Detect regulation mode: gdpr + donotSell.status=true → "Both" mode
		var lawVal = s.applicableLaw || 'gdpr';
		var noticeElements = (config.notice && config.notice.elements) || {};
		// donotSell lives on the canonical nested buttons branch; the legacy direct
		// notice.donotSell key is dropped by the PHP sanitizer, so it never reaches
		// the API response and reading it would be dead.
		var buttonDoNotSell = (noticeElements.buttons && noticeElements.buttons.elements && noticeElements.buttons.elements.donotSell) || {};
		if (lawVal === 'gdpr' && buttonDoNotSell.status === true) lawVal = 'gdpr_ccpa';
		setVal('faz-b-law', lawVal);
		syncConsentExpiryConstraints(lawVal);
		// Seed the law-change baseline so the first law change can compare against
		// the right previous default. The per-law defaults themselves are already
		// in fazConfig.lawNoticeDescriptions (localized for every language).
		fazPrevLaw = lawVal;

		// Determine languages - prefer global config (Languages page) over banner's stale copy
		var globalLangs = (typeof fazConfig !== 'undefined' && fazConfig.languages) || {};
		var langs = (globalLangs.selected && globalLangs.selected.length) ? globalLangs.selected : ((s.languages && s.languages.selected) || ['en']);
		currentLang = globalLangs['default'] || (s.languages && s.languages['default']) || langs[0] || 'en';
		populateLangSelects(langs, currentLang);

		// Colours - notice
		var noticeStyles = (config.notice && config.notice.styles) || {};
		setColor('faz-b-notice-bg', noticeStyles['background-color'] || '#FFFFFF');
		setColor('faz-b-notice-border', noticeStyles['border-color'] || '#F4F4F4');

		var titleStyles = (config.notice && config.notice.elements && config.notice.elements.title && config.notice.elements.title.styles) || {};
		setColor('faz-b-title-color', titleStyles.color || '#1e293b');

		var descStyles = (config.notice && config.notice.elements && config.notice.elements.description && config.notice.elements.description.styles) || {};
		setColor('faz-b-desc-color', descStyles.color || '#64748b');

		var ao = config.accessibilityOverrides || {};
		var linkStyles = (ao.elements && ao.elements.manualLinks && ao.elements.manualLinks.styles) || {};
		setColor('faz-b-link-color', linkStyles.color || '#1863DC');

		// Preference center: Show More/Less link + Read More/Cookie Policy link colours.
		var aoPC = (ao.elements && ao.elements.preferenceCenter && ao.elements.preferenceCenter.elements) || {};
		var showMoreStyles = (aoPC.showMore && aoPC.showMore.styles) || {};
		setColor('faz-b-showdesc-color', showMoreStyles.color || '#1863DC');
		var readMoreStyles = (config.notice && config.notice.elements && config.notice.elements.buttons
			&& config.notice.elements.buttons.elements && config.notice.elements.buttons.elements.readMore
			&& config.notice.elements.buttons.elements.readMore.styles) || {};
		setColor('faz-b-readmore-color', readMoreStyles.color || '#1863DC');

		// Colours - buttons
		var buttons = (config.notice && config.notice.elements && config.notice.elements.buttons && config.notice.elements.buttons.elements) || {};
		populateButtonColors('accept', buttons.accept);
		populateButtonColors('reject', buttons.reject);
		populateButtonColors('settings', buttons.settings);
		// Do Not Sell text colour (single picker, not full button trio)
		var donotSellStyles = (buttons.donotSell && buttons.donotSell.styles) || {};
		setColor('faz-b-donotsell-text', donotSellStyles.color || '#1863DC');
		toggleDoNotSellColorRow(lawVal);

		// Category preview colours
		var catPreview = (config.categoryPreview && config.categoryPreview.elements) || {};
		var catTitle = (catPreview.title && catPreview.title.styles) || {};
		setColor('faz-b-catprev-label', catTitle.color || '#212121');
		var catToggle = catPreview.toggle || {};
		var catToggleActive = (catToggle.states && catToggle.states.active && catToggle.states.active.styles) || {};
		var catToggleInactive = (catToggle.states && catToggle.states.inactive && catToggle.states.inactive.styles) || {};
		setColor('faz-b-catprev-toggle-active', catToggleActive['background-color'] || '#1863DC');
		setColor('faz-b-catprev-toggle-inactive', catToggleInactive['background-color'] || '#D0D5D2');
		var catSave = (catPreview.buttons && catPreview.buttons.elements && catPreview.buttons.elements.save && catPreview.buttons.elements.save.styles) || {};
		setColor('faz-b-catprev-save-text', catSave.color || '#1863DC');
		var catSaveBg = catSave['background-color'] || 'transparent';
		setColor('faz-b-catprev-save-bg', catSaveBg);
		setColor('faz-b-catprev-save-border', catSave['border-color'] || '#1863DC');

		// Button toggles
		setChecked('faz-b-accept-toggle', getStatus(buttons.accept));
		setChecked('faz-b-reject-toggle', getStatus(buttons.reject));
		setChecked('faz-b-settings-toggle', getStatus(buttons.settings));
		setChecked('faz-b-readmore-toggle', getStatus(buttons.readMore));
		// Reflect the just-loaded Read More toggle state on its colour control.
		syncReadmoreColorVisibility();

		var closeBtn = (config.notice && config.notice.elements && config.notice.elements.closeButton) || {};
		setChecked('faz-b-close-toggle', typeof closeBtn === 'object' ? getStatus(closeBtn) : true);

		// Per-banner override of the Garante/EDPB dark-pattern auto-hide
		// (1.14.0+). The flag lives at properties.settings.allowCloseButtonWithReject.
		var bannerSettings = (bannerData.properties && bannerData.properties.settings) || {};
		setChecked('faz-b-close-with-reject-toggle', !!bannerSettings.allowCloseButtonWithReject);

		// Notice button order (#367). An unknown stored value shows the default,
		// which is also what the server renders for it (sanitize_button_order).
		var orderEl = document.getElementById('faz-b-button-order');
		if (orderEl) {
			var storedOrder = typeof bannerSettings.buttonOrder === 'string' ? bannerSettings.buttonOrder : '';
			var knownOrder = Array.prototype.some.call(orderEl.options, function (opt) { return opt.value === storedOrder; });
			orderEl.value = knownOrder ? storedOrder : 'settings-reject-accept';
		}

		// The sub-toggle is only meaningful when the parent "Show Close Button"
		// is on — a ticked override on an OFF parent is a no-op that
		// misleadingly suggests something is active. Bind disabled state to
		// the parent and re-run the binding any time the parent changes.
		(function bindCloseSubToggle() {
			// F001 fix: `faz-b-close-toggle` is the wrapping <label>,
			// not the <input>. Reading `label.checked` returns undefined,
			// so the sub-toggle was unconditionally disabled regardless
			// of parent state. Query the underlying checkbox via a
			// descendant selector so .checked is a real boolean.
			var parentLabel = document.getElementById('faz-b-close-toggle');
			var parent = parentLabel ? parentLabel.querySelector('input[type="checkbox"]') : null;
			var sub = document.getElementById('faz-b-close-with-reject');
			var group = document.getElementById('faz-b-close-with-reject-group');
			if (!parent || !sub) return;
			var sync = function () {
				var enabled = !!parent.checked;
				sub.disabled = !enabled;
				if (group) {
					group.style.opacity = enabled ? '1' : '0.5';
					group.style.pointerEvents = enabled ? '' : 'none';
					group.setAttribute('aria-disabled', enabled ? 'false' : 'true');
				}
				if (!enabled) sub.checked = false; // can't override when X isn't shown.
			};
			sync();
			// Avoid double-binding on populate re-runs.
			if (!parent.dataset.fazCloseSubBound) {
				parent.addEventListener('change', sync);
				parent.dataset.fazCloseSubBound = '1';
			}
		})();

		// Audit table
		var auditTable = config.auditTable || {};
		setChecked('faz-b-audit-toggle', getStatus(auditTable));

		// Revisit consent
		var revisit = config.revisitConsent || {};
		setChecked('faz-b-revisit-toggle', getStatus(revisit));
		setVal('faz-b-revisit-position', revisit.position || 'bottom-left');
		var revisitStyles = revisit.styles || {};
		setColor('faz-b-revisit-bg', revisitStyles['background-color'] || '#0056A7');
		setColor('faz-b-revisit-icon', revisitStyles['color'] || '#FFFFFF');
		var revisitImage = (revisit.meta && revisit.meta.url) || '';
		if (revisitImage === '#') revisitImage = '';
		setVal('faz-b-revisit-image-url', revisitImage);
		updateImagePreview('faz-b-revisit-image', revisitImage);
		setOptionalColor('faz-b-revisit-border', revisitStyles['border-color']);
		setVal('faz-b-revisit-widget-size', revisit.widgetSize || '');
		setVal('faz-b-revisit-image-size', revisit.imageSize || '');
		var hoverButtons = (config.notice && config.notice.elements && config.notice.elements.buttons && config.notice.elements.buttons.elements) || {};
		var detailSave = (config.preferenceCenter && config.preferenceCenter.elements && config.preferenceCenter.elements.buttons
			&& config.preferenceCenter.elements.buttons.elements && config.preferenceCenter.elements.buttons.elements.save) || {};
		FAZ_OPTIONAL_COLORS.hover.forEach(function (name) {
			var styles = (hoverButtons[name] && hoverButtons[name].styles) || {};
			setOptionalColor('faz-b-' + name + '-hover-bg', styles['hover-background-color']);
			setOptionalColor('faz-b-' + name + '-hover-text', styles['hover-color']);
			setOptionalColor('faz-b-' + name + '-hover-border', styles['hover-border-color']);
		});
		var detailSaveStyles = detailSave.styles || {};
		setOptionalColor('faz-b-detail-save-bg', detailSaveStyles['custom-background-color']);
		setOptionalColor('faz-b-detail-save-text', detailSaveStyles['custom-color']);
		setOptionalColor('faz-b-detail-save-border', detailSaveStyles['custom-border-color']);
		setOptionalColor('faz-b-detail-save-hover-bg', detailSaveStyles['hover-background-color']);
		setOptionalColor('faz-b-detail-save-hover-text', detailSaveStyles['hover-color']);
		setOptionalColor('faz-b-detail-save-hover-border', detailSaveStyles['hover-border-color']);

		// Behaviours
		setChecked('faz-b-reload-toggle', b.reloadBannerOnAccept && b.reloadBannerOnAccept.status);
		setChecked('faz-b-gpc-toggle', b.respectGPC && b.respectGPC.status);

		// Custom CSS field removed from the admin UI in 1.13.11 for wp.org
		// compliance. Legacy values stay in props.meta.customCSS but no
		// textarea exposes them; see admin/views/banner.php.

		// Brand logo
		var brandLogo = (config.notice && config.notice.elements && config.notice.elements.brandLogo) || {};
		setChecked('faz-b-brandlogo-toggle', getStatus(brandLogo));
		var logoUrl = (brandLogo.meta && brandLogo.meta.url) || '';
		if (logoUrl === '#') logoUrl = '';
		// Fallback to default cookie.png if no custom logo
		if (!logoUrl && typeof fazConfig !== 'undefined' && fazConfig.defaultLogo) {
			logoUrl = fazConfig.defaultLogo;
		}
		setVal('faz-b-brandlogo-url', logoUrl);
		updateBrandLogoPreview(logoUrl);
		setVal('faz-b-brandlogo-placement', (brandLogo.meta && brandLogo.meta.placement === 'beside') ? 'beside' : '');
	}

	function toggleDoNotSellColorRow(law) {
		var row = document.getElementById('faz-donotsell-color-row');
		var shows = (law === 'ccpa' || law === 'gdpr_ccpa');
		if (row) row.style.display = shows ? '' : 'none';
		// The opt-out (Do Not Sell) modal only exists on CCPA / US State Laws
		// banners, so its text card is only relevant there. #187
		var optoutCard = document.getElementById('faz-optout-text-card');
		if (optoutCard) {
			optoutCard.style.display = shows ? '' : 'none';
			// A TinyMCE editor initialised inside a hidden card paints into a
			// zero-size iframe; re-set its content once the card is revealed so
			// the description is visible (mirrors the tab-switch re-render).
			if (shows && typeof tinyMCE !== 'undefined') {
				var ed = tinyMCE.get('faz-b-optout-desc');
				if (ed) ed.setContent(ed.getContent() || '');
			}
		}
	}

	function populateButtonColors(name, btnData) {
		if (!btnData || !btnData.styles) return;
		var st = btnData.styles;
		setColor('faz-b-' + name + '-bg', st['background-color'] || '#1863DC');
		setColor('faz-b-' + name + '-text', st.color || '#FFFFFF');
		setColor('faz-b-' + name + '-border', st['border-color'] || '#1863DC');
	}

	// ── Populate Contents (per-language) ──

	function populateLangSelects(langs, defaultLang) {
		['faz-b-content-lang', 'faz-b-pref-lang'].forEach(function (id) {
			var sel = document.getElementById(id);
			if (!sel) return;
			sel.textContent = '';
			langs.forEach(function (code) {
				var opt = document.createElement('option');
				opt.value = code;
				opt.textContent = code.toUpperCase();
				if (code === defaultLang) opt.selected = true;
				sel.appendChild(opt);
			});
		});
	}

	function syncLangSelects(lang) {
		['faz-b-content-lang', 'faz-b-pref-lang'].forEach(function (id) {
			var sel = document.getElementById(id);
			if (sel) sel.value = lang;
		});
	}

	function populateContents(lang) {
		if (!bannerData) return;
		var allContents = bannerData.contents || {};
		var c = allContents[lang] || allContents[Object.keys(allContents)[0]] || {};

		// Notice
		var notice = (c.notice && c.notice.elements) || {};
		setVal('faz-b-notice-title', notice.title || '');
		setVal('faz-b-notice-desc', notice.description || '');
		setVal('faz-b-close-label', notice.closeButton || '');

		var btnLabels = (notice.buttons && notice.buttons.elements) || {};
		setVal('faz-b-btn-accept-label', btnLabels.accept || '');
		setVal('faz-b-btn-reject-label', btnLabels.reject || '');
		setVal('faz-b-btn-settings-label', btnLabels.settings || '');
		setVal('faz-b-btn-readmore-label', btnLabels.readMore || '');

		// Cookie policy link
		var privacyLink = (notice.privacyLink || '').trim();
		setVal('faz-b-privacy-link', privacyLink || '/cookie-policy');

		// Revisit consent title (tooltip / aria-label)
		var revisitContent = (c.revisitConsent && c.revisitConsent.elements) || {};
		setVal('faz-b-revisit-title', revisitContent.title || '');

		// Preference center
		var pref = (c.preferenceCenter && c.preferenceCenter.elements) || {};
		setVal('faz-b-pref-title', pref.title || '');
		setVal('faz-b-pref-desc', pref.description || '');
		var prefBtns = (pref.buttons && pref.buttons.elements) || {};
		setVal('faz-b-pref-accept', prefBtns.accept || '');
		setVal('faz-b-pref-save', prefBtns.save || '');
		setVal('faz-b-pref-reject', prefBtns.reject || '');

		// Opt-out (Do Not Sell) popup text — CCPA / US State Laws only. The card
		// itself is shown/hidden by toggleDoNotSellColorRow(). #187
		var optout = (c.optoutPopup && c.optoutPopup.elements) || {};
		setVal('faz-b-optout-title', optout.title || '');
		setVal('faz-b-optout-desc', optout.description || '');
		var optOption = (optout.optOption && optout.optOption.elements) || {};
		setVal('faz-b-optout-option-title', optOption.title || '');
	}

	// Helper: only overwrite field if the value is readable (not undefined).
	// getVal returns undefined when a TinyMCE editor is on a hidden tab.
	function storeField(obj, key, id) {
		var v = getVal(id);
		if (v !== undefined) obj[key] = v;
	}

	function storeCurrentLangContents() {
		if (!bannerData) return;
		var contents = bannerData.contents || {};
		if (!contents[currentLang]) contents[currentLang] = {};
		var c = contents[currentLang];

		// Notice
		if (!c.notice) c.notice = { elements: {} };
		if (!c.notice.elements) c.notice.elements = {};
		storeField(c.notice.elements, 'title', 'faz-b-notice-title');
		storeField(c.notice.elements, 'description', 'faz-b-notice-desc');
		storeField(c.notice.elements, 'closeButton', 'faz-b-close-label');
		if (!c.notice.elements.buttons) c.notice.elements.buttons = { elements: {} };
		if (!c.notice.elements.buttons.elements) c.notice.elements.buttons.elements = {};
		storeField(c.notice.elements.buttons.elements, 'accept', 'faz-b-btn-accept-label');
		storeField(c.notice.elements.buttons.elements, 'reject', 'faz-b-btn-reject-label');
		storeField(c.notice.elements.buttons.elements, 'settings', 'faz-b-btn-settings-label');
		storeField(c.notice.elements.buttons.elements, 'readMore', 'faz-b-btn-readmore-label');

		// Cookie policy link (fallback to /cookie-policy if empty)
		var privacyLinkVal = getVal('faz-b-privacy-link');
		if (privacyLinkVal !== undefined) {
			c.notice.elements.privacyLink = (privacyLinkVal || '').trim() || '/cookie-policy';
		}

		// Revisit consent title
		if (!c.revisitConsent) c.revisitConsent = { elements: {} };
		if (!c.revisitConsent.elements) c.revisitConsent.elements = {};
		storeField(c.revisitConsent.elements, 'title', 'faz-b-revisit-title');

		// Preference center
		if (!c.preferenceCenter) c.preferenceCenter = { elements: {} };
		if (!c.preferenceCenter.elements) c.preferenceCenter.elements = {};
		storeField(c.preferenceCenter.elements, 'title', 'faz-b-pref-title');
		storeField(c.preferenceCenter.elements, 'description', 'faz-b-pref-desc');
		if (!c.preferenceCenter.elements.buttons) c.preferenceCenter.elements.buttons = { elements: {} };
		if (!c.preferenceCenter.elements.buttons.elements) c.preferenceCenter.elements.buttons.elements = {};
		storeField(c.preferenceCenter.elements.buttons.elements, 'accept', 'faz-b-pref-accept');
		storeField(c.preferenceCenter.elements.buttons.elements, 'save', 'faz-b-pref-save');
		storeField(c.preferenceCenter.elements.buttons.elements, 'reject', 'faz-b-pref-reject');

		// Opt-out (Do Not Sell) popup text — persisted for every language even
		// when the card is hidden (a GDPR-only banner keeps any copy the admin
		// entered before switching law). storeField() no-ops on hidden TinyMCE. #187
		if (!c.optoutPopup) c.optoutPopup = { elements: {} };
		if (!c.optoutPopup.elements) c.optoutPopup.elements = {};
		storeField(c.optoutPopup.elements, 'title', 'faz-b-optout-title');
		storeField(c.optoutPopup.elements, 'description', 'faz-b-optout-desc');
		if (!c.optoutPopup.elements.optOption) c.optoutPopup.elements.optOption = { elements: {} };
		if (!c.optoutPopup.elements.optOption.elements) c.optoutPopup.elements.optOption.elements = {};
		storeField(c.optoutPopup.elements.optOption.elements, 'title', 'faz-b-optout-option-title');

		bannerData.contents = contents;
	}

	// ── Theme switch: apply preset colours ──

	function applyThemePreset(themeName) {
		var presets = (typeof fazConfig !== 'undefined' && fazConfig.themePresets) || [];
		var preset = null;
		for (var i = 0; i < presets.length; i++) {
			if (presets[i].name === themeName) { preset = presets[i].settings; break; }
		}
		if (!preset) return;

		// Strip all styles from bannerData.properties.config so preset applies fresh
		if (bannerData && bannerData.properties && bannerData.properties.config) {
			stripStyles(bannerData.properties.config);
		}

		// Update colour pickers from preset values
		var n = preset.notice || {};
		var ns = n.styles || {};
		setColor('faz-b-notice-bg', ns['background-color'] || '#FFFFFF');
		setColor('faz-b-notice-border', ns['border-color'] || '#F4F4F4');

		var ne = n.elements || {};
		setColor('faz-b-title-color', (ne.title && ne.title.styles && ne.title.styles.color) || '#212121');
		setColor('faz-b-desc-color', (ne.description && ne.description.styles && ne.description.styles.color) || '#212121');

		var presetAo = preset.accessibilityOverrides || {};
		var presetLink = (presetAo.elements && presetAo.elements.manualLinks && presetAo.elements.manualLinks.styles) || {};
		setColor('faz-b-link-color', presetLink.color || '#1863DC');
		var presetPC = (presetAo.elements && presetAo.elements.preferenceCenter && presetAo.elements.preferenceCenter.elements) || {};
		setColor('faz-b-showdesc-color', (presetPC.showMore && presetPC.showMore.styles && presetPC.showMore.styles.color) || '#1863DC');
		setColor('faz-b-readmore-color', (ne.buttons && ne.buttons.elements && ne.buttons.elements.readMore && ne.buttons.elements.readMore.styles && ne.buttons.elements.readMore.styles.color) || '#1863DC');

		var btns = (ne.buttons && ne.buttons.elements) || {};
		populateButtonColors('accept', btns.accept);
		populateButtonColors('reject', btns.reject);
		populateButtonColors('settings', btns.settings);
		// Presets carry no Save or hover colours: empty them, or the sync below
		// writes the previous ones back onto the new theme.
		FAZ_OPTIONAL_COLORS.ids.forEach(function (id) { setOptionalColor(id, ''); });
		var presetDns = (btns.donotSell && btns.donotSell.styles) || {};
		setColor('faz-b-donotsell-text', presetDns.color || '#1863DC');

		// Category preview colours from preset
		var catPrev = (preset.categoryPreview && preset.categoryPreview.elements) || {};
		var cpTitle = (catPrev.title && catPrev.title.styles) || {};
		setColor('faz-b-catprev-label', cpTitle.color || '#212121');
		var cpToggle = catPrev.toggle || {};
		var cpActive = (cpToggle.states && cpToggle.states.active && cpToggle.states.active.styles) || {};
		var cpInactive = (cpToggle.states && cpToggle.states.inactive && cpToggle.states.inactive.styles) || {};
		setColor('faz-b-catprev-toggle-active', cpActive['background-color'] || '#1863DC');
		setColor('faz-b-catprev-toggle-inactive', cpInactive['background-color'] || '#D0D5D2');
		var cpSave = (catPrev.buttons && catPrev.buttons.elements && catPrev.buttons.elements.save && catPrev.buttons.elements.save.styles) || {};
		setColor('faz-b-catprev-save-text', cpSave.color || '#1863DC');
		var cpSaveBg = cpSave['background-color'] || 'transparent';
		setColor('faz-b-catprev-save-bg', cpSaveBg);
		setColor('faz-b-catprev-save-border', cpSave['border-color'] || '#1863DC');

		// Re-init color pickers (update swatch display)
		FAZ.initColorPickers();

		// Theme changes should reflect immediately in the live preview.
		syncFormToBannerData();
		refreshPreview();
	}

	function stripStyles(obj) {
		if (!obj || typeof obj !== 'object') return;
		if (Array.isArray(obj)) {
			obj.forEach(function (item) { stripStyles(item); });
			return;
		}
		if (obj.styles && typeof obj.styles === 'object') {
			delete obj.styles;
		}
		Object.keys(obj).forEach(function (key) {
			if (key !== 'styles') stripStyles(obj[key]);
		});
	}

	// ── Design Presets ──

	function loadDesignPresets() {
		FAZ.get('banners/design-presets').then(function (presets) {
			var grid = document.getElementById('faz-presets-grid');
			if (!grid || !presets || !presets.length) return;

			// Clear loading text safely
			while (grid.firstChild) grid.removeChild(grid.firstChild);

			presets.forEach(function (preset) {
				var card = document.createElement('button');
				card.type = 'button';
				card.className = 'faz-preset-card';
				card.style.cssText = 'padding:16px;border:2px solid var(--faz-border);border-radius:8px;cursor:pointer;text-align:center;transition:border-color 0.2s;background:none;display:block;width:100%;';
				card.onmouseenter = function () { card.style.borderColor = 'var(--faz-primary)'; };
				card.onmouseleave = function () { card.style.borderColor = 'var(--faz-border)'; };

				// Color preview dots
				var dots = document.createElement('div');
				dots.style.cssText = 'display:flex;gap:4px;justify-content:center;margin-bottom:8px;';
				var bg = preset.config.notice.styles['background-color'];
				var accent = preset.config.notice.elements.buttons.elements.accept.styles['background-color'];
				var text = preset.config.notice.elements.title.styles.color;
				[bg, accent, text].forEach(function (c) {
					var dot = document.createElement('span');
					dot.style.cssText = 'width:16px;height:16px;border-radius:50%;border:1px solid #ccc;display:inline-block;background:' + c;
					dots.appendChild(dot);
				});
				card.appendChild(dots);

				var name = document.createElement('div');
				name.style.cssText = 'font-weight:600;font-size:13px;';
				name.textContent = preset.name;
				card.appendChild(name);

				var desc = document.createElement('div');
				desc.style.cssText = 'font-size:11px;color:var(--faz-text-muted);margin-top:4px;';
				desc.textContent = preset.description;
				card.appendChild(desc);

				card.addEventListener('click', function () {
					applyDesignPreset(preset);
				});

				grid.appendChild(card);
			});
		}).catch(function () {
			var grid = document.getElementById('faz-presets-grid');
			if (grid) {
				while (grid.firstChild) grid.removeChild(grid.firstChild);
			}
		});
	}

	function applyDesignPreset(preset) {
		var c = preset.config;
		// Type, position, theme
		if (c.type) setVal('faz-b-type', c.type);
		if (c.position) setVal('faz-b-position', c.position);
		if (c.preferenceCenterType) setVal('faz-b-pref-type', c.preferenceCenterType);
		if (c.theme) {
			setVal('faz-b-theme', c.theme);
		}

		// Update position options for the new type
		updatePositionOptions();
		// Gate the Classic layout for CCPA / Both banners (and migrate an
		// existing Classic selection to Box) once both type and law are loaded.
		syncClassicLawCompat();

		// Notice colours
		var n = c.notice;
		if (n && n.styles) {
			setColorPair('faz-b-notice-bg', n.styles['background-color']);
			setColorPair('faz-b-notice-border', n.styles['border-color']);
		}
		if (n && n.elements) {
			if (n.elements.title) setColorPair('faz-b-title-color', n.elements.title.styles.color);
			if (n.elements.description) setColorPair('faz-b-desc-color', n.elements.description.styles.color);

			var btns = n.elements.buttons && n.elements.buttons.elements;
			if (btns) {
				if (btns.accept) {
					setColorPair('faz-b-accept-bg', btns.accept.styles['background-color']);
					setColorPair('faz-b-accept-text', btns.accept.styles.color);
					setColorPair('faz-b-accept-border', btns.accept.styles['border-color']);
				}
				if (btns.reject) {
					setColorPair('faz-b-reject-bg', btns.reject.styles['background-color']);
					setColorPair('faz-b-reject-text', btns.reject.styles.color);
					setColorPair('faz-b-reject-border', btns.reject.styles['border-color']);
				}
				if (btns.settings) {
					setColorPair('faz-b-settings-bg', btns.settings.styles['background-color']);
					setColorPair('faz-b-settings-text', btns.settings.styles.color);
					setColorPair('faz-b-settings-border', btns.settings.styles['border-color']);
				}
			}
		}

		// Category preview colours (form inputs exist)
		var catPrev = (c.categoryPreview && c.categoryPreview.elements) || {};
		if (catPrev.title && catPrev.title.styles) {
			setColorPair('faz-b-catprev-label', catPrev.title.styles.color);
		}
		var cpToggle = catPrev.toggle || {};
		if (cpToggle.states) {
			if (cpToggle.states.active && cpToggle.states.active.styles) {
				setColorPair('faz-b-catprev-toggle-active', cpToggle.states.active.styles['background-color']);
			}
			if (cpToggle.states.inactive && cpToggle.states.inactive.styles) {
				setColorPair('faz-b-catprev-toggle-inactive', cpToggle.states.inactive.styles['background-color']);
			}
		}
		var cpSaveBtns = (catPrev.buttons && catPrev.buttons.elements && catPrev.buttons.elements.save && catPrev.buttons.elements.save.styles) || {};
		if (cpSaveBtns.color) setColorPair('faz-b-catprev-save-text', cpSaveBtns.color);
		if (cpSaveBtns['background-color']) setColorPair('faz-b-catprev-save-bg', cpSaveBtns['background-color']);
		if (cpSaveBtns['border-color']) setColorPair('faz-b-catprev-save-border', cpSaveBtns['border-color']);

		if (c.preferenceCenter && bannerData && bannerData.properties) {
			applyPresetSection('preferenceCenter', c.preferenceCenter, [
				'elements.closeButton',
				'elements.poweredBy'
			]);
		}

		if (c.auditTable && bannerData && bannerData.properties) {
			applyPresetSection('auditTable', c.auditTable);
		}

		// Accessibility overrides are a shared config section. Overlay only the
		// Always Active styles supplied by a preset so unrelated user choices
		// (manual links and Show More/Less) are not replaced.
		var alwaysActiveStyles = getPathValue(
			c,
			'accessibilityOverrides.elements.preferenceCenter.elements.alwaysActive.styles'
		);
		if (isPlainObject(alwaysActiveStyles) && bannerData && bannerData.properties) {
			var alwaysActivePath = 'config.accessibilityOverrides.elements.preferenceCenter.elements.alwaysActive.styles';
			ensureObj(bannerData.properties, alwaysActivePath);
			var currentAlwaysActiveStyles = getPathValue(bannerData.properties, alwaysActivePath);
			Object.keys(alwaysActiveStyles).forEach(function (property) {
				currentAlwaysActiveStyles[property] = alwaysActiveStyles[property];
			});
		}

		if (c.optoutPopup && bannerData && bannerData.properties) {
			applyPresetSection('optoutPopup', c.optoutPopup, [
				'elements.closeButton',
				'elements.gpcOption',
				'elements.poweredBy'
			]);
		}

		// Re-init color pickers so swatches update
		FAZ.initColorPickers();

		// Sync to bannerData and refresh preview
		syncFormToBannerData();
		refreshPreview();

		FAZ.notify(fazI18n('banner.presetApplied', 'Preset applied: %s').replace('%s', preset.name), 'success');
	}

	function setColorPair(baseId, value) {
		if (!value) return;
		var colorEl = document.getElementById(baseId);
		var hexEl = document.getElementById(baseId + '-hex');
		if (colorEl) {
			// <input type="color"> only accepts #rrggbb; skip "transparent"
			if (/^#[0-9a-fA-F]{6}$/.test(value)) {
				colorEl.value = value;
			}
		}
		if (hexEl) {
			hexEl.value = value;
		}
	}

	function applyPresetSection(sectionKey, source, preservePaths) {
		if (!source || !bannerData || !bannerData.properties) return;
		ensureObj(bannerData.properties, 'config');
		var current = bannerData.properties.config[sectionKey] || {};
		var next = cloneJson(source);
		preserveStructuralKeys(next, current);
		(preservePaths || []).forEach(function (path) {
			preserveMissingBranch(next, current, path);
		});
		if (sectionKey === 'preferenceCenter') {
			syncPreferenceCenterToggle(next, current);
		}
		bannerData.properties.config[sectionKey] = next;
	}

	function cloneJson(value) {
		return JSON.parse(JSON.stringify(value));
	}

	function isPlainObject(value) {
		return !!value && typeof value === 'object' && !Array.isArray(value);
	}

	function preserveStructuralKeys(target, source) {
		if (!isPlainObject(target) || !isPlainObject(source)) return;
		['status', 'tag', 'type'].forEach(function (key) {
			if (source[key] !== undefined && target[key] === undefined) {
				target[key] = source[key];
			}
		});
		if (source.meta !== undefined && target.meta === undefined) {
			target.meta = cloneJson(source.meta);
		}
		Object.keys(target).forEach(function (key) {
			if (key === 'styles') return;
			if (isPlainObject(target[key]) && isPlainObject(source[key])) {
				preserveStructuralKeys(target[key], source[key]);
			}
		});
	}

	function preserveMissingBranch(target, source, path) {
		if (!isPlainObject(target) || !isPlainObject(source)) return;
		var existing = getPathValue(source, path);
		if (!isPlainObject(existing) || getPathValue(target, path) !== undefined) return;
		setPathValue(target, path, cloneJson(existing));
	}

	function getPathValue(obj, path) {
		return String(path || '').split('.').reduce(function (acc, key) {
			return acc && acc[key] !== undefined ? acc[key] : undefined;
		}, obj);
	}

	function setPathValue(obj, path, value) {
		var parts = String(path || '').split('.');
		// Reject any prototype-pollution segment up front (paths come from
		// trusted data-path attributes, but guard defensively).
		if (parts.some(function (k) { return k === '__proto__' || k === 'constructor' || k === 'prototype'; })) return;
		var last = parts.pop();
		if (last === undefined) return;
		// Traverse-or-create the parent via reduce (a pure walk, not a
		// mutating for-loop); the only write is the single assignment below.
		var parent = parts.reduce(function (ref, key) {
			if (!isPlainObject(ref[key])) ref[key] = {};
			return ref[key];
		}, obj);
		parent[last] = value;
	}

		function syncPreferenceCenterToggle(section, current) {
			if (!isPlainObject(section)) return;
			var presetToggle = getPathValue(section, 'elements.categories.elements.toggle');
		if (!isPlainObject(presetToggle)) return;
		if (!isPlainObject(section.toggle)) section.toggle = {};
		if (isPlainObject(current && current.toggle)) {
			preserveStructuralKeys(section.toggle, current.toggle);
		}
			if (presetToggle.states !== undefined) {
				section.toggle.states = cloneJson(presetToggle.states);
			}
		}

		function normalizeBannerConfig(props) {
			if (!props || !props.config || !props.config.preferenceCenter) return;
			syncPreferenceCenterToggle(props.config.preferenceCenter, props.config.preferenceCenter);
		}

	// ── Sync form → bannerData (used by save and live preview) ──

	function syncFormToBannerData() {
		if (!bannerData) return;
		storeCurrentLangContents();

		if (!bannerData.properties || typeof bannerData.properties !== 'object') bannerData.properties = {};
		var props = bannerData.properties;
		if (!props.settings || typeof props.settings !== 'object') props.settings = {};
		if (!props.config || typeof props.config !== 'object') props.config = {};
		if (!props.config.categoryPreview || typeof props.config.categoryPreview !== 'object') props.config.categoryPreview = {};

		// Settings - save type directly; classic is its own type (not banner+pushdown).
		var formType = getVal('faz-b-type');
		props.settings.type = formType;
		if (formType === 'classic') {
			// Classic always uses pushdown preference center + inline toggles
			props.settings.preferenceCenterType = 'pushdown';
			props.config.categoryPreview.status = true;
		} else {
			props.settings.preferenceCenterType = getVal('faz-b-pref-type');
			// Non-classic: disable inline category preview
			props.config.categoryPreview.status = false;
		}
		props.settings.position = getVal('faz-b-position');
		props.settings.theme = getVal('faz-b-theme');
		props.settings.borderRadius = getVal('faz-b-border-radius');
		// The server keeps only a whole number from 50 to 100 and stores
		// anything else as empty; bring the field to what will be stored, so
		// it does not keep showing a value that was dropped on save.
		var opacityRaw = String(getVal('faz-b-notice-opacity') || '').trim();
		var opacityNum = Number(opacityRaw);
		var opacity = '';
		if (opacityRaw !== '' && isFinite(opacityNum)) {
			opacity = String(Math.min(100, Math.max(50, Math.round(opacityNum))));
		}
		if (opacity !== opacityRaw) setVal('faz-b-notice-opacity', opacity);
		props.settings.noticeOpacity = opacity;
		props.settings.textAlign = getVal('faz-b-text-align');
		var wallEl = document.getElementById('faz-b-soft-cookie-wall');
		props.settings.softCookieWall = wallEl ? wallEl.checked : false;
		var law = getVal('faz-b-law') || 'gdpr';
		syncConsentExpiryConstraints(law);
		if (!props.settings.consentExpiry) props.settings.consentExpiry = {};
		props.settings.consentExpiry.status = true;
		props.settings.consentExpiry.value = getVal('faz-b-expiry');

		// Sync global languages into banner settings
		var globalLangs = (typeof fazConfig !== 'undefined' && fazConfig.languages) || {};
		if (globalLangs.selected && globalLangs.selected.length) {
			props.settings.languages = {
				selected: globalLangs.selected,
				'default': globalLangs['default'] || globalLangs.selected[0]
			};
		}

		// Applicable law
		props.settings.applicableLaw = law === 'gdpr_ccpa' ? 'gdpr' : law;

		// "Do Not Sell" button: on for ccpa/both, off for gdpr-only
		ensureObj(props, 'config.notice.elements.donotSell');
		props.config.notice.elements.donotSell.tag = 'donotsell-button';
		props.config.notice.elements.donotSell.status = (law === 'ccpa' || law === 'gdpr_ccpa');
		// GDPR defaults deliberately omit the US opt-out modal. When an existing
		// GDPR banner is switched to CCPA/Both, explicitly enable that container
		// so the Do-Not-Sell entry point never targets missing UI.
		ensureObj(props, 'config.optoutPopup');
		props.config.optoutPopup.status = (law === 'ccpa' || law === 'gdpr_ccpa');

		// Colours - notice
		ensureObj(props, 'config.notice.styles');
		props.config.notice.styles['background-color'] = getColor('faz-b-notice-bg');
		props.config.notice.styles['border-color'] = getColor('faz-b-notice-border');

		ensureObj(props, 'config.notice.elements.title.styles');
		props.config.notice.elements.title.styles.color = getColor('faz-b-title-color');
		ensureObj(props, 'config.notice.elements.description.styles');
		props.config.notice.elements.description.styles.color = getColor('faz-b-desc-color');

		ensureObj(props, 'config.accessibilityOverrides.elements.manualLinks.styles');
		props.config.accessibilityOverrides.elements.manualLinks.styles.color = getColor('faz-b-link-color');

		// Preference center Show More/Less link colour (applied to both showMore and
		// the symmetric showLess so the pair always matches) + Read More/Cookie
		// Policy link colour.
		ensureObj(props, 'config.accessibilityOverrides.elements.preferenceCenter.elements.showMore.styles');
		props.config.accessibilityOverrides.elements.preferenceCenter.elements.showMore.styles.color = getColor('faz-b-showdesc-color');
		ensureObj(props, 'config.accessibilityOverrides.elements.preferenceCenter.elements.showLess.styles');
		props.config.accessibilityOverrides.elements.preferenceCenter.elements.showLess.styles.color = getColor('faz-b-showdesc-color');
		ensureObj(props, 'config.notice.elements.buttons.elements.readMore.styles');
		props.config.notice.elements.buttons.elements.readMore.styles.color = getColor('faz-b-readmore-color');

		// Colours + status - buttons
		ensureObj(props, 'config.notice.elements.buttons.elements');
		var btns = props.config.notice.elements.buttons.elements;
		ensureObj(btns, 'accept.styles');
		ensureObj(btns, 'reject.styles');
		ensureObj(btns, 'settings.styles');
		readButtonColors('accept', btns.accept);
		readButtonColors('reject', btns.reject);
		readButtonColors('settings', btns.settings);
		// Do Not Sell text colour + mirror status for consistency
		ensureObj(btns, 'donotSell.styles');
		btns.donotSell.tag = 'donotsell-button';
		btns.donotSell.status = (law === 'ccpa' || law === 'gdpr_ccpa');
		btns.donotSell.styles.color = getColor('faz-b-donotsell-text');

		btns.accept.status = isChecked('faz-b-accept-toggle');
		btns.reject.status = isChecked('faz-b-reject-toggle');
		btns.settings.status = isChecked('faz-b-settings-toggle');
		if (btns.readMore) btns.readMore.status = isChecked('faz-b-readmore-toggle');

		// Close button
		if (!props.config.notice.elements.closeButton) props.config.notice.elements.closeButton = {};
		if (typeof props.config.notice.elements.closeButton !== 'object') props.config.notice.elements.closeButton = {};
		props.config.notice.elements.closeButton.status = isChecked('faz-b-close-toggle');

		// Per-banner override of the Garante/EDPB dark-pattern auto-hide.
		// Lives under properties.settings so it travels with the banner row.
		if (!props.settings || typeof props.settings !== 'object') props.settings = {};
		props.settings.allowCloseButtonWithReject = isChecked('faz-b-close-with-reject-toggle');
		props.settings.buttonOrder = getVal('faz-b-button-order') || 'settings-reject-accept';

		// Brand logo
		ensureObj(props, 'config.notice.elements.brandLogo');
		props.config.notice.elements.brandLogo.status = isChecked('faz-b-brandlogo-toggle');
		props.config.notice.elements.brandLogo.tag = 'brand-logo';
		if (!props.config.notice.elements.brandLogo.meta) props.config.notice.elements.brandLogo.meta = {};
		var logoUrl = getVal('faz-b-brandlogo-url');
		props.config.notice.elements.brandLogo.meta.url = logoUrl || '#';
		props.config.notice.elements.brandLogo.meta.placement = getVal('faz-b-brandlogo-placement') === 'beside' ? 'beside' : '';

		// Category preview colours
		ensureObj(props, 'config.categoryPreview.elements.title.styles');
		props.config.categoryPreview.elements.title.styles.color = getColor('faz-b-catprev-label');
		ensureObj(props, 'config.categoryPreview.elements.toggle.states.active.styles');
		props.config.categoryPreview.elements.toggle.states.active.styles['background-color'] = getColor('faz-b-catprev-toggle-active');
		ensureObj(props, 'config.categoryPreview.elements.toggle.states.inactive.styles');
		props.config.categoryPreview.elements.toggle.states.inactive.styles['background-color'] = getColor('faz-b-catprev-toggle-inactive');
		ensureObj(props, 'config.categoryPreview.elements.buttons.elements.save.styles');
		props.config.categoryPreview.elements.buttons.elements.save.styles.color = getColor('faz-b-catprev-save-text');
		props.config.categoryPreview.elements.buttons.elements.save.styles['background-color'] = getColor('faz-b-catprev-save-bg');
		props.config.categoryPreview.elements.buttons.elements.save.styles['border-color'] = getColor('faz-b-catprev-save-border');

		// Preference center toggles must always be enabled (GDPR granular consent)
		ensureObj(props, 'config.preferenceCenter.toggle');
		props.config.preferenceCenter.toggle.status = true;

		// Audit table
		if (!props.config.auditTable) props.config.auditTable = {};
		props.config.auditTable.status = isChecked('faz-b-audit-toggle');

		// Revisit consent
		if (!props.config.revisitConsent) props.config.revisitConsent = {};
		props.config.revisitConsent.status = isChecked('faz-b-revisit-toggle');
		props.config.revisitConsent.position = getVal('faz-b-revisit-position');
		if (!props.config.revisitConsent.styles) props.config.revisitConsent.styles = {};
		props.config.revisitConsent.styles['background-color'] = getColor('faz-b-revisit-bg');
		props.config.revisitConsent.styles['color'] = getColor('faz-b-revisit-icon');
		if (!props.config.revisitConsent.meta) props.config.revisitConsent.meta = {};
		props.config.revisitConsent.meta.url = getVal('faz-b-revisit-image-url') || '#';
		props.config.revisitConsent.styles['border-color'] = getColor('faz-b-revisit-border');
		props.config.revisitConsent.widgetSize = readPixelSize('faz-b-revisit-widget-size', 30, 100);
		// The image is drawn inside the widget and its 1px border, so the field
		// shows the size that is actually rendered (class-template.php).
		var revisitInner = (Number(props.config.revisitConsent.widgetSize) || 45)
			- (props.config.revisitConsent.styles['border-color'] ? 2 : 0);
		props.config.revisitConsent.imageSize = readPixelSize('faz-b-revisit-image-size', 12, revisitInner);
		FAZ_OPTIONAL_COLORS.hover.forEach(function (name) {
			ensureObj(btns, name + '.styles');
			btns[name].styles['hover-background-color'] = getColor('faz-b-' + name + '-hover-bg');
			btns[name].styles['hover-color'] = getColor('faz-b-' + name + '-hover-text');
			btns[name].styles['hover-border-color'] = getColor('faz-b-' + name + '-hover-border');
		});
		ensureObj(props, 'config.preferenceCenter.elements.buttons.elements.save.styles');
		var detailSaveOut = props.config.preferenceCenter.elements.buttons.elements.save.styles;
		detailSaveOut['custom-background-color'] = getColor('faz-b-detail-save-bg');
		detailSaveOut['custom-color'] = getColor('faz-b-detail-save-text');
		detailSaveOut['custom-border-color'] = getColor('faz-b-detail-save-border');
		detailSaveOut['hover-background-color'] = getColor('faz-b-detail-save-hover-bg');
		detailSaveOut['hover-color'] = getColor('faz-b-detail-save-hover-text');
		detailSaveOut['hover-border-color'] = getColor('faz-b-detail-save-hover-border');

		// Behaviours
		if (!props.behaviours) props.behaviours = {};
		if (!props.behaviours.reloadBannerOnAccept) props.behaviours.reloadBannerOnAccept = {};
		props.behaviours.reloadBannerOnAccept.status = isChecked('faz-b-reload-toggle');
		if (!props.behaviours.respectGPC) props.behaviours.respectGPC = {};
		props.behaviours.respectGPC.status = isChecked('faz-b-gpc-toggle');

			// Custom CSS field removed from the admin UI in 1.13.11 for
			// wp.org compliance — we no longer write props.meta.customCSS
			// from the editor. Legacy DB values are preserved but inert.
			if (!props.meta) props.meta = {};
			normalizeBannerConfig(props);
		}

	// ── Save ──

	function saveBanner() {
		if (!bannerData) return;
		var btn = document.getElementById('faz-b-save');
		FAZ.btnLoading(btn, true);

		syncFormToBannerData();

		// Safety net across ALL languages (not just the open tab): warn — but do
		// not block — when a translation still promises the Do-Not-Sell link under
		// a law that no longer renders it. The admin may keep it intentionally.
		var dnsMismatch = fazLangsWithDoNotSellMismatch();
		if (dnsMismatch.length) {
			var dnsHint = document.getElementById('faz-b-law-content-hint');
			if (dnsHint) dnsHint.style.display = '';
			FAZ.notify(
				fazI18n('banner.dnsMismatch', 'Heads up: the banner text still promises the "Do Not Sell" link under a law that no longer shows it (languages: %s). Saved anyway — update the Content tab to match.').replace('%s', dnsMismatch.join(', ')),
				'warning'
			);
		}

		var geo = collectGeoTargeting();
		bannerData.target_countries = geo.target_countries;
		bannerData.priority = geo.priority;
		bannerData['default'] = geo['default'];

		var payload = {
			name: bannerData.name,
			status: bannerData.status,
			'default': bannerData['default'],
			properties: bannerData.properties,
			contents: bannerData.contents,
			target_countries: bannerData.target_countries,
			priority: bannerData.priority,
		};

			FAZ.put('banners/' + bannerId, payload).then(function (updated) {
				bannerData = updated;
				normalizeBannerConfig(bannerData.properties);
				showImageHostWarnings();
				FAZ.btnLoading(btn, false);
				FAZ.notify(fazI18n('banner.saved', 'Banner settings saved.'));
			refreshPreview();
		}).catch(function () {
			FAZ.btnLoading(btn, false);
			FAZ.notify(fazI18n('banner.saveFailed', 'Failed to save banner settings.'), 'error');
		});
	}

	function readButtonColors(name, btnObj) {
		if (!btnObj) return;
		if (!btnObj.styles) btnObj.styles = {};
		btnObj.styles['background-color'] = getColor('faz-b-' + name + '-bg');
		btnObj.styles.color = getColor('faz-b-' + name + '-text');
		btnObj.styles['border-color'] = getColor('faz-b-' + name + '-border');
	}

	// ── Fixed-Position Live Preview ──

	function refreshPreview() {
		if (!bannerData) return;
		if (!previewVisible) return;
		var host = document.getElementById('faz-b-preview-host');
		if (!host) return;

		var payload = {
			id: bannerId,
			name: bannerData.name,
			status: bannerData.status,
			'default': bannerData['default'],
			properties: bannerData.properties || {},
			contents: bannerData.contents || {},
		};

		// Preview the effective UI state. isChecked() deliberately returns the
		// stored baseline for serialization, which differs from the visible ON
		// state of controls that jurisdiction routing locks at runtime.
		var hiddenTags = [];
		if (!isVisuallyChecked('faz-b-accept-toggle')) hiddenTags.push('accept-button');
		if (!isVisuallyChecked('faz-b-reject-toggle')) hiddenTags.push('reject-button');
		if (!isVisuallyChecked('faz-b-settings-toggle')) hiddenTags.push('settings-button');
		if (!isVisuallyChecked('faz-b-close-toggle')) hiddenTags.push('close-button');
		if (!isVisuallyChecked('faz-b-readmore-toggle')) hiddenTags.push('readmore-button');
		if (!isVisuallyChecked('faz-b-revisit-toggle')) hiddenTags.push('revisit-consent');
		if (!isVisuallyChecked('faz-b-audit-toggle')) hiddenTags.push('audit-table');
		if (!isVisuallyChecked('faz-b-brandlogo-toggle')) hiddenTags.push('brand-logo');

		// Legislation: hide "do not sell" button for GDPR-only
		var law = getVal('faz-b-law') || 'gdpr';
		if (law === 'gdpr') hiddenTags.push('donotsell-button');

		var thisRequestId = ++previewRequestId;
		pendingPreviewState = null;
		FAZ.post('banners/preview', payload).then(function (result) {
			if (thisRequestId !== previewRequestId) return; // stale response
			renderPreview(result.html || '', result.styles || '', hiddenTags);
		}).catch(function () {
			if (thisRequestId !== previewRequestId) return;
			pendingPreviewState = null;
			showPreviewMessage('Preview unavailable', 'error');
		});
	}

	function sanitizeHttpUrl(raw, allowRelativePath) {
		if (typeof raw !== 'string') return '';
		var value = raw.trim();
		if (!value) return '';
		try {
			var parsed;
			if (allowRelativePath && value.charAt(0) === '/' && value.charAt(1) !== '/') {
				parsed = new URL(value, window.location.origin);
				if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
				return parsed.pathname + parsed.search + parsed.hash;
			}
			parsed = new URL(value);
			if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
			return parsed.href;
		} catch (_unused) {
			return '';
		}
	}

	function showPreviewMessage(message, type) {
		var el = document.getElementById('faz-b-preview-message');
		if (!el) return;
		if (!message) {
			el.textContent = '';
			el.classList.remove('is-error');
			el.classList.add('is-hidden');
			return;
		}
		el.textContent = message;
		el.classList.toggle('is-error', type === 'error');
		el.classList.remove('is-hidden');
	}

	function clearPreviewLayoutTimers() {
		previewLayoutTimers.forEach(function (timer) {
			window.clearTimeout(timer);
		});
		previewLayoutTimers = [];
	}

	function clampPreviewFrameHeight(height) {
		var numeric = Number(height) || 0;
		if (!numeric) return DEFAULT_PREVIEW_FRAME_HEIGHT;
		return Math.max(MIN_PREVIEW_FRAME_HEIGHT, Math.min(MAX_PREVIEW_FRAME_HEIGHT, Math.ceil(numeric)));
	}

	function syncPreviewSpacer(frameHeight) {
		var spacer = document.getElementById('faz-b-spacer');
		if (!spacer) return;
		var saveBar = document.querySelector('#faz-b-fixed-bottom .faz-save-bar');
		var saveBarHeight = saveBar ? Math.ceil(saveBar.getBoundingClientRect().height) : 80;
		var previewHeight = previewVisible ? clampPreviewFrameHeight(frameHeight || getCurrentPreviewFrameHeight()) : 0;
		spacer.style.height = (saveBarHeight + previewHeight + 20) + 'px';
	}

	function getCurrentPreviewFrameHeight() {
		var frame = document.getElementById('faz-b-preview-frame');
		if (!frame) return DEFAULT_PREVIEW_FRAME_HEIGHT;
		return Math.ceil(frame.getBoundingClientRect().height) || DEFAULT_PREVIEW_FRAME_HEIGHT;
	}

	function setPreviewFrameHeight(height) {
		var frame = document.getElementById('faz-b-preview-frame');
		var host = document.getElementById('faz-b-preview-host');
		var safeHeight = clampPreviewFrameHeight(height);
		if (host) {
			host.style.height = safeHeight + 'px';
			host.style.minHeight = safeHeight + 'px';
		}
		if (frame) {
			frame.style.height = safeHeight + 'px';
			frame.style.minHeight = safeHeight + 'px';
		}
		syncPreviewSpacer(safeHeight);
	}

	function isPreviewNodeVisible(node) {
		if (!node || !node.ownerDocument || !node.ownerDocument.defaultView) return false;
		var style = node.ownerDocument.defaultView.getComputedStyle(node);
		return style.display !== 'none'
			&& style.visibility !== 'hidden'
			&& style.opacity !== '0';
	}

	function measurePreviewFrameHeight() {
		var doc = getPreviewFrameDocument();
		if (!doc) return DEFAULT_PREVIEW_FRAME_HEIGHT;
		var root = doc.getElementById('faz-b-preview-root');
		if (!root) return DEFAULT_PREVIEW_FRAME_HEIGHT;

		var candidates = [
			root.querySelector('.faz-modal.faz-modal-open .faz-preference-center'),
			root.querySelector('.faz-consent-container:not(.faz-hide) .faz-consent-bar'),
			root.querySelector('.faz-consent-container:not(.faz-hide)'),
			root.querySelector('[data-faz-tag="revisit-consent"]:not(.faz-revisit-hide)')
		];

		for (var i = 0; i < candidates.length; i++) {
			var node = candidates[i];
			if (!isPreviewNodeVisible(node)) continue;
			var rect = node.getBoundingClientRect();
			if (rect && rect.height > 0) {
				return rect.height + 12;
			}
		}

		var fallbackHeight = Math.max(
			root.scrollHeight || 0,
			doc.body ? doc.body.scrollHeight || 0 : 0,
			doc.documentElement ? doc.documentElement.scrollHeight || 0 : 0
		);
		return fallbackHeight || DEFAULT_PREVIEW_FRAME_HEIGHT;
	}

	function syncPreviewFrameLayout() {
		if (!previewVisible) {
			syncPreviewSpacer(0);
			return;
		}
		setPreviewFrameHeight(measurePreviewFrameHeight());
	}

	function schedulePreviewFrameLayoutSync(delays) {
		clearPreviewLayoutTimers();
		var waits = Array.isArray(delays) ? delays : [0];
		waits.forEach(function (delay) {
			previewLayoutTimers.push(window.setTimeout(function () {
				syncPreviewFrameLayout();
			}, Math.max(0, Number(delay) || 0)));
		});
	}

	function addPreviewCacheBust(urlString) {
		try {
			var url = new URL(urlString, window.location.origin);
			url.searchParams.set('faz_preview_t', String(Date.now()));
			return url.toString();
		} catch (_unused2) {
			return urlString;
		}
	}

	function getPreviewFrameUrl(forceReload) {
		var raw = (window.fazConfig && fazConfig.site && (fazConfig.site.previewUrl || fazConfig.site.url)) || window.location.origin;
		var url;
		try {
			url = new URL(raw, window.location.origin);
		} catch (_unused3) {
			url = new URL('/', window.location.origin);
		}
		if (!url.searchParams.get('faz_banner_preview')) {
			url.searchParams.set('faz_banner_preview', '1');
		}
		return forceReload ? addPreviewCacheBust(url.toString()) : url.toString();
	}

	function ensurePreviewFrame(forceReload) {
		var frame = document.getElementById('faz-b-preview-frame');
		if (!frame) return null;

		if (!previewFrameHandlersBound) {
			frame.addEventListener('load', function () {
				previewFrameReady = true;
				setPreviewFrameHeight(DEFAULT_PREVIEW_FRAME_HEIGHT);
				renderPreviewIntoFrame();
			});
			frame.addEventListener('error', function () {
				previewFrameReady = false;
				showPreviewMessage('Unable to load the real site preview.', 'error');
			});
			previewFrameHandlersBound = true;
		}

		if (!frame.getAttribute('src') || forceReload) {
			previewFrameReady = false;
			setPreviewFrameHeight(DEFAULT_PREVIEW_FRAME_HEIGHT);
			frame.setAttribute('src', getPreviewFrameUrl(forceReload));
			showPreviewMessage('Loading real site preview...');
		}

		return frame;
	}

	function getPreviewFrameDocument() {
		var frame = document.getElementById('faz-b-preview-frame');
		if (!frame || !previewFrameReady) return null;
		try {
			var doc = frame.contentDocument || (frame.contentWindow && frame.contentWindow.document);
			return doc && doc.body ? doc : null;
		} catch (_unused4) {
			showPreviewMessage('Preview unavailable: cross-origin restriction.', 'error');
			previewFrameReady = false;
			return null;
		}
	}

	function renderPreview(html, css, hiddenTags) {
		pendingPreviewState = {
			html: html || '',
			css: css || '',
			hiddenTags: hiddenTags || [],
		};
		ensurePreviewFrame(false);
		renderPreviewIntoFrame();
	}

	function renderPreviewIntoFrame() {
		if (!pendingPreviewState) return;

		var doc = getPreviewFrameDocument();
		if (!doc || !doc.body) return;

		var state = pendingPreviewState;
		var parsed = new DOMParser().parseFromString(state.html || '', 'text/html');
		var head = doc.head || doc.getElementsByTagName('head')[0] || doc.body;
		var root = doc.getElementById('faz-b-preview-root');

		if (!root) {
			root = doc.createElement('div');
			root.id = 'faz-b-preview-root';
			doc.body.appendChild(root);
		}
		while (root.firstChild) root.removeChild(root.firstChild);
		var sourceContainer = parsed.querySelector('.faz-consent-container');
		if (!sourceContainer) {
			showPreviewMessage('Preview unavailable', 'error');
			return;
		}
		root.appendChild(doc.importNode ? doc.importNode(sourceContainer, true) : sourceContainer.cloneNode(true));

		var previewStyle = doc.getElementById('faz-preview-css');
		if (!previewStyle) {
			previewStyle = doc.createElement('style');
			previewStyle.id = 'faz-preview-css';
			head.appendChild(previewStyle);
		}
		previewStyle.textContent = String(state.css || '');

		var previewRuntimeStyle = doc.getElementById('faz-preview-runtime');
		if (!previewRuntimeStyle) {
			previewRuntimeStyle = doc.createElement('style');
			previewRuntimeStyle.id = 'faz-preview-runtime';
			head.appendChild(previewRuntimeStyle);
		}
		previewRuntimeStyle.textContent =
			'html,body{margin:0!important;padding:0!important;overflow:hidden!important;background:transparent!important;height:auto!important;min-height:0!important;}' +
			'#faz-b-preview-root{position:relative;z-index:2147483640;display:flex!important;width:100%!important;min-height:0!important;justify-content:flex-start;align-items:flex-start;}' +
			'#faz-b-preview-root[data-faz-preview-type="box"]{padding:0 16px!important;}' +
			'#faz-b-preview-root[data-faz-preview-type="box"][data-faz-preview-position$="right"]{justify-content:flex-end!important;}' +
			'#faz-b-preview-root[data-faz-preview-type="box"][data-faz-preview-position$="left"]{justify-content:flex-start!important;}' +
			'#faz-b-preview-root .faz-consent-container{position:relative!important;top:auto!important;right:auto!important;bottom:auto!important;left:auto!important;inset:auto!important;margin:0!important;z-index:auto!important;}' +
			'#faz-b-preview-root[data-faz-preview-type="banner"] .faz-consent-container,' +
			'#faz-b-preview-root[data-faz-preview-type="classic"] .faz-consent-container{width:100%!important;max-width:none!important;}' +
			'#faz-b-preview-root [data-faz-tag]{visibility:visible!important;}' +
			'#faz-b-preview-root .faz-consent-bar button,' +
			'#faz-b-preview-root .faz-consent-bar a,' +
			'#faz-b-preview-root .faz-category-direct-preview-btn-wrapper .faz-btn,' +
			'#faz-b-preview-root .faz-prefrence-btn-wrapper .faz-btn,' +
			'#faz-b-preview-root .faz-banner-btn-close,' +
			'#faz-b-preview-root .faz-btn-close{pointer-events:none!important;cursor:default!important;}';

		var container = root.querySelector('.faz-consent-container');
		if (!container) {
			showPreviewMessage('Preview unavailable', 'error');
			return;
		}

		var type = getVal('faz-b-type') || 'box';
		var position = getVal('faz-b-position') || 'bottom-right';
		var ptype = getVal('faz-b-pref-type') || 'popup';
		var positionType = type;
		if (type === 'popup') {
			positionType = 'popup';
		} else if (type !== 'box' && ptype === 'pushdown') {
			positionType = 'classic';
		}
		var positionForClass = (positionType === 'popup') ? 'center' : position;
		if (positionType !== 'box' && positionType !== 'popup') {
			positionForClass = (position.indexOf('top') !== -1) ? 'top' : 'bottom';
		}
		var positionClass = 'faz-' + positionType + '-' + positionForClass;
		root.setAttribute('data-faz-preview-type', positionType);
		root.setAttribute('data-faz-preview-position', position);

		container.classList.add(positionClass);
		container.classList.remove('faz-hide');
		container.style.opacity = '1';
		container.style.visibility = 'visible';

		state.hiddenTags.forEach(function (tag) {
			root.querySelectorAll('[data-faz-tag="' + tag + '"]').forEach(function (el) {
				el.style.display = 'none';
			});
		});

		attachPreviewReadMore(root);

		var logoUrlRaw = (getVal('faz-b-brandlogo-url') || '').trim();
		var logoUrlSafe = '';
		try {
			if (logoUrlRaw) {
				var parsedLogoUrl = new URL(logoUrlRaw, window.location.origin);
				if (parsedLogoUrl.protocol === 'http:' || parsedLogoUrl.protocol === 'https:') {
					logoUrlSafe = parsedLogoUrl.href;
				}
			}
		} catch (_unused5) {
			logoUrlSafe = '';
		}
		if (logoUrlSafe) {
			root.querySelectorAll('[data-faz-tag="brand-logo"] img').forEach(function (img) {
				img.src = logoUrlSafe;
			});
		}

		initPreviewToggles(root);

		var linkColor = getColor('faz-b-link-color') || '#1863DC';
		root.querySelectorAll('.faz-link, a.faz-link, [data-faz-tag="detail"] a, [data-faz-tag="optout-popup"] a, [data-faz-tag="notice"] a').forEach(function (a) {
			a.style.color = linkColor;
			a.style.textDecorationColor = linkColor;
		});
		var dnsColor = getColor('faz-b-donotsell-text') || '#1863DC';
		root.querySelectorAll('[data-faz-tag="donotsell-button"]').forEach(function (el) {
			el.style.color = dnsColor;
			if (el.tagName === 'A') el.style.textDecorationColor = dnsColor;
		});

		syncPreviewFrameLayout();
		schedulePreviewFrameLayoutSync([80, 240]);
		showPreviewMessage('', 'clear');

		var panel = document.getElementById('faz-b-preview-panel');
		if (panel) panel.classList.toggle('hidden', !previewVisible);
	}

	function attachPreviewReadMore(host) {
		if (!bannerData) return;
		var doc = host && host.ownerDocument ? host.ownerDocument : document;
		var config = bannerData.properties && bannerData.properties.config || {};
		var readMoreCfg = config.notice && config.notice.elements
			&& config.notice.elements.buttons && config.notice.elements.buttons.elements
			&& config.notice.elements.buttons.elements.readMore;
		if (!readMoreCfg || readMoreCfg.status !== true) return;

		// Get label text and privacy link for current language
		var contents = bannerData.contents || {};
		var c = contents[currentLang] || contents[Object.keys(contents)[0]] || {};
		var noticeEl = (c.notice && c.notice.elements) || {};
		var label = (noticeEl.buttons && noticeEl.buttons.elements && noticeEl.buttons.elements.readMore) || '';
		var href = (noticeEl.privacyLink || getVal('faz-b-privacy-link') || '').trim() || '/cookie-policy';
		if (!label) return;

		// Build readmore element via DOM API (avoids XSS from unescaped values)
		var el;
		if (readMoreCfg.type === 'link') {
			el = doc.createElement('a');
			var hrefRaw = String(href || '').trim();
			var safeHref = '/cookie-policy';
			try {
				if (hrefRaw) {
					var parsedHref = new URL(hrefRaw, window.location.origin);
					var isHttpHref = parsedHref.protocol === 'http:' || parsedHref.protocol === 'https:';
					var isRelativePath = hrefRaw.charAt(0) === '/' && hrefRaw.charAt(1) !== '/';
					if (isHttpHref) {
						if (isRelativePath && parsedHref.origin === window.location.origin) {
							safeHref = parsedHref.pathname + parsedHref.search + parsedHref.hash;
						} else if (hrefRaw.indexOf('http://') === 0 || hrefRaw.indexOf('https://') === 0) {
							safeHref = parsedHref.href;
						}
					}
				}
			} catch (_unused3) {
				safeHref = '/cookie-policy';
			}
			el.href = safeHref;
			el.target = '_blank';
			el.rel = 'noopener';
		} else {
			el = doc.createElement('button');
		}
		el.className = 'faz-policy';
		el.setAttribute('aria-label', label);
		el.setAttribute('data-faz-tag', 'readmore-button');
		el.textContent = label;

		// Append to description element (same as frontend _fazAttachReadMore)
		var descEl = host.querySelector('[data-faz-tag="description"]');
		if (!descEl) return;
		var lastP = descEl.querySelector('p:last-child');
		var target = lastP || descEl;
		target.appendChild(doc.createTextNode('\u00A0'));
		target.appendChild(el);

		// Apply styles from config
		var styles = readMoreCfg.styles || {};
		var keys = Object.keys(styles);
		host.querySelectorAll('[data-faz-tag="readmore-button"]').forEach(function (rmEl) {
			keys.forEach(function (s) {
				if (styles[s]) rmEl.style[s] = styles[s];
			});
		});
	}

	function initPreviewToggles(host) {
		// Get toggle colors from banner data (preference center toggles)
		var activeColor = '#2563eb';
		var inactiveColor = '#cbd5e1';
		try {
			var toggle =
				bannerData.properties &&
				bannerData.properties.config &&
				bannerData.properties.config.preferenceCenter &&
				bannerData.properties.config.preferenceCenter.toggle;
			if (toggle && toggle.states) {
				var active = toggle.states.active && toggle.states.active.styles;
				var inactive = toggle.states.inactive && toggle.states.inactive.styles;
				activeColor = (active && active['background-color']) || activeColor;
				inactiveColor = (inactive && inactive['background-color']) || inactiveColor;
			}
		} catch (_unused) { /* fallback to defaults */ }

		var disabledColor = '#94a3b8';

		function applyPreviewToggleState(cb, isNecessary, onColor, offColor) {
			cb.checked = true;
			if (isNecessary) {
				cb.disabled = true;
				cb.style.backgroundColor = disabledColor;
				cb.style.opacity = '0.6';
				cb.style.cursor = 'not-allowed';
				return;
			}
			cb.style.backgroundColor = onColor;
			cb.style.pointerEvents = 'auto';
			cb.style.cursor = 'pointer';
			cb.addEventListener('change', function () {
				cb.style.backgroundColor = cb.checked ? onColor : offColor;
			});
		}

		// Preference center toggles
		// NOTE: In admin preview, .faz-always-active is on ALL categories in the
		// template, so we detect "necessary" by element ID instead. If the slug
		// changes or multiple necessary categories are added, update the ID checks below.
		host.querySelectorAll('.faz-switch input[type="checkbox"]').forEach(function (cb) {
			applyPreviewToggleState(cb, cb.id === 'fazSwitchnecessary', activeColor, inactiveColor);
		});

		// Inline category preview toggles (same ID-based detection)
		var catActiveColor = getColor('faz-b-catprev-toggle-active') || activeColor;
		var catInactiveColor = getColor('faz-b-catprev-toggle-inactive') || inactiveColor;
		host.querySelectorAll('input[id^="fazCategoryDirect"]').forEach(function (cb) {
			applyPreviewToggleState(cb, cb.id === 'fazCategoryDirectnecessary', catActiveColor, catInactiveColor);
		});
	}

	// ── Brand Logo Media Uploader ──
	// Cascade: wp.media (WordPress) → FilePond (ClassicPress) → native file input.

	function initBrandLogoUploader() {
		initImagePicker('faz-b-brandlogo', {
			mediaTitle: fazI18n('banner.logoMediaTitle', 'Select Brand Logo'),
			uploading: fazI18n('banner.logoUploading', 'Uploading logo\u2026'),
			uploaded: fazI18n('banner.logoUploaded', 'Logo uploaded successfully.'),
			dropLabel: fazI18n('banner.logoDropLabel', 'Drag & drop a logo image or browse'),
			fileName: 'logo'
		});
		initImagePicker('faz-b-revisit-image', {
			mediaTitle: fazI18n('banner.revisitMediaTitle', 'Select Revisit Widget Image'),
			uploading: fazI18n('banner.imageUploading', 'Uploading image\u2026'),
			uploaded: fazI18n('banner.imageUploaded', 'Image uploaded successfully.'),
			dropLabel: fazI18n('banner.imageDropLabel', 'Drag & drop an image or browse'),
			fileName: 'revisit-image'
		});
	}

	/**
	 * Wire an image field: media library or upload, preview and Remove.
	 * Shared by the brand logo and the revisit widget image.
	 *
	 * @param {string} prefix Id prefix of the field's elements (`<prefix>-url`, `-upload`, `-remove`, `-file`, `-preview`).
	 * @param {Object} text   Translated strings for the status line and the media frame.
	 * @return {void}
	 */
	function initImagePicker(prefix, text) {
		var uploadBtn = document.getElementById(prefix + '-upload');
		var removeBtn = document.getElementById(prefix + '-remove');
		var fileInput = document.getElementById(prefix + '-file');
		var uploadInFlight = false;
		// Bumped by every choice; an upload that finishes after a newer choice
		// (Remove, or a pick from the media library) is dropped.
		var choice = 0;

		function applyLogoUrl(url) {
			setVal(prefix + '-url', url || '');
			updateImagePreview(prefix, url || '');
			showImageStatus(prefix, '', 'clear');
			syncFormToBannerData();
			refreshPreview();
		}

		function uploadFile(file, done, pond) {
			if (uploadInFlight) {
				if (typeof done === 'function') done(false);
				return;
			}
			if (!file || !window.fetch || !window.fazConfig || !fazConfig.api || !fazConfig.upload || !fazConfig.upload.mediaEndpoint) {
				showImageStatus(prefix, fazI18n('banner.uploadUnavailable', 'Upload is not available.'), 'error');
				if (fileInput) fileInput.value = '';
				if (typeof done === 'function') done(false);
				return;
			}
			var maxBytes = fazConfig.upload.maxSize || (2 * 1024 * 1024);
			if (file.size > maxBytes) {
				var maxMB = Math.floor(maxBytes / (1024 * 1024));
				showImageStatus(prefix, fazI18n('banner.uploadTooLarge', 'File too large (max %s MB).').replace('%s', maxMB), 'error');
				if (fileInput) fileInput.value = '';
				if (typeof done === 'function') done(false);
				return;
			}
			uploadInFlight = true;
			var mine = ++choice;
			showImageStatus(prefix, text.uploading);
			window.fetch(fazConfig.upload.mediaEndpoint, {
				method: 'POST',
				credentials: 'same-origin',
				headers: {
					'X-WP-Nonce': (fazConfig.api.nonce || ''),
					'Content-Disposition': 'attachment; filename="' + encodeURIComponent(file.name || text.fileName) + '"',
					'Content-Type': file.type || 'application/octet-stream',
				},
				body: file,
			}).then(function (response) {
				return response.json().catch(function () { return {}; }).then(function (payload) {
					if (!response.ok) {
						throw new Error((payload && payload.message) || fazI18n('banner.uploadFailedShort', 'Upload failed'));
					}
					return payload;
				});
			}).then(function (payload) {
				var url = payload && (payload.source_url || (payload.guid && payload.guid.rendered)) || '';
				if (!url) throw new Error(fazI18n('banner.uploadNoUrl', 'Upload succeeded but no media URL was returned.'));
				if (mine !== choice) {
					if (pond && typeof pond.removeFiles === 'function') pond.removeFiles();
					if (fileInput) fileInput.value = '';
					if (typeof done === 'function') done(false);
					return;
				}
				applyLogoUrl(url);
				showImageStatus(prefix, text.uploaded, 'success');
				if (pond && typeof pond.removeFiles === 'function') pond.removeFiles();
				if (fileInput) fileInput.value = '';
				if (typeof done === 'function') done(true);
			}).catch(function (err) {
				if (fileInput) fileInput.value = '';
				if (mine !== choice) {
					if (typeof done === 'function') done(false);
					return;
				}
				showImageStatus(prefix, fazI18n('banner.uploadFailed', 'Upload failed: %s').replace('%s', err.message || err), 'error');
				if (fileInput) fileInput.value = '';
				if (typeof done === 'function') done(false);
			}).then(function () {
				uploadInFlight = false;
			});
		}

		if (uploadBtn) {
			uploadBtn.addEventListener('click', function (e) {
				e.preventDefault();
				// 1. WordPress media library (standard WP).
				if (window.wp && window.wp.media && typeof window.wp.media === 'function') {
					var frame = wp.media({
						title: text.mediaTitle,
						button: { text: fazI18n('banner.useImage', 'Use this image') },
						multiple: false,
						library: { type: 'image' },
					});
					frame.on('select', function () {
						var attachment = frame.state().get('selection').first().toJSON();
						choice++;
						applyLogoUrl(attachment.url || '');
					});
					frame.open();
					return;
				}
				// 2. Fallback: trigger file input (ClassicPress / no media library).
				if (fileInput) {
					fileInput.click();
				} else {
					showImageStatus(prefix, fazI18n('banner.mediaUnavailable', 'Media library unavailable.'), 'error');
				}
			});
		}

		// File input handler — uses FilePond if available, else native.
		if (fileInput) {
			if (window.FilePond && typeof window.FilePond.create === 'function') {
				try {
					var pond = window.FilePond.create(fileInput, {
						allowMultiple: false,
						credits: false,
						acceptedFileTypes: ['image/*'],
						labelIdle: text.dropLabel,
					});
					if (pond && typeof pond.on === 'function') {
						pond.on('addfile', function (error, item) {
							if (error || !item || !item.file) return;
							uploadFile(item.file, null, pond);
						});
					}
					} catch (_unused6) {
						fileInput.addEventListener('change', function () {
							if (fileInput.files && fileInput.files[0]) uploadFile(fileInput.files[0]);
						});
					}
			} else {
				fileInput.addEventListener('change', function () {
					if (fileInput.files && fileInput.files[0]) uploadFile(fileInput.files[0]);
				});
			}
		}

		if (removeBtn) {
			removeBtn.addEventListener('click', function (e) {
				e.preventDefault();
				choice++;
				applyLogoUrl('');
				showImageStatus(prefix, '', 'clear');
			});
		}
	}

	/**
	 * Show or clear the status line under an image field.
	 *
	 * @param {string} prefix  Id prefix of the field.
	 * @param {string} message Text to show; empty clears the line.
	 * @param {string} type    'error', 'success', 'info' or 'clear'.
	 * @return {void}
	 */
	function showImageStatus(prefix, message, type) {
		var status = document.getElementById(prefix + '-upload-status');
		if (!status) return;
		// Whatever is shown next replaces a not-on-this-site warning; the
		// caller that shows one marks the line again (showImageHostWarnings).
		status.removeAttribute('data-faz-image-warning');
		if (!message || type === 'clear') {
			status.textContent = '';
			status.style.display = 'none';
			return;
		}
		status.textContent = message;
		status.style.display = 'block';
		status.style.color = type === 'error' ? '#dc2626' : (type === 'success' ? '#16a34a' : '#64748b');
	}

	/**
	 * Warn under each custom image the server reports as stored but not shown.
	 *
	 * The banner template renders a brand logo or a revisit widget image only
	 * when this site serves it (Template::is_first_party_image_url() in PHP):
	 * an image on another host would be requested from it before the visitor
	 * has chosen anything. A URL saved before that check existed is left out
	 * of the template, so the REST response names the affected fields in
	 * `image_warnings` and the reason is shown here instead of the image just
	 * vanishing from the site. Picking or removing an image clears the line
	 * (initImagePicker), and the answer to the next save sets it again.
	 *
	 * @return {void}
	 */
	function showImageHostWarnings() {
		var reported = (bannerData && Array.isArray(bannerData.image_warnings)) ? bannerData.image_warnings : [];
		var fields = [
			['brandLogo', 'faz-b-brandlogo', fazI18n('banner.logoNotOnSite', 'This logo is not shown to visitors: it is on another site and is not an image of this site\'s Media Library, so it would be requested from that site before the visitor has made a choice. Select the logo again from the Media Library.')],
			['revisitConsent', 'faz-b-revisit-image', fazI18n('banner.revisitImageNotOnSite', 'This image is not shown to visitors, who get the default icon: it is on another site and is not an image of this site\'s Media Library, so it would be requested from that site before the visitor has made a choice. Select the image again from the Media Library.')]
		];
		fields.forEach(function (field) {
			var status = document.getElementById(field[1] + '-upload-status');
			if (!status) return;
			if (reported.indexOf(field[0]) !== -1) {
				showImageStatus(field[1], field[2], 'error');
				status.setAttribute('data-faz-image-warning', '1');
			} else if (status.getAttribute('data-faz-image-warning') === '1') {
				// Only a warning this function set is cleared: an upload
				// result shown in the same line stays.
				showImageStatus(field[1], '', 'clear');
			}
		});
	}

	function updateBrandLogoPreview(url) {
		updateImagePreview('faz-b-brandlogo', url);
	}

	/**
	 * Show the preview and the Remove button for an http(s) URL, hide both otherwise.
	 *
	 * @param {string} prefix Id prefix of the field.
	 * @param {string} url    Image URL, or empty.
	 * @return {void}
	 */
	function updateImagePreview(prefix, url) {
		var preview = document.getElementById(prefix + '-preview');
		var removeBtn = document.getElementById(prefix + '-remove');
		var safeUrl = sanitizeHttpUrl(url, false);
		if (preview) {
			if (safeUrl) {
				preview.src = safeUrl;
				preview.style.display = 'block';
				if (removeBtn) removeBtn.style.display = '';
			} else {
				preview.src = '';
				preview.style.display = 'none';
				if (removeBtn) removeBtn.style.display = 'none';
			}
		}
	}

	// ── Helpers ──

	// List of fields that use wp_editor (TinyMCE)
	var wpEditorIds = ['faz-b-notice-desc', 'faz-b-pref-desc', 'faz-b-optout-desc'];

	function isWpEditorTextMode(editor) {
		return editor && typeof editor.isHidden === 'function' && editor.isHidden();
	}

	function getVal(id) {
		// For wp_editor fields, read from TinyMCE
		if (wpEditorIds.indexOf(id) > -1 && typeof tinyMCE !== 'undefined') {
			var editor = tinyMCE.get(id);
			if (editor) {
				// TinyMCE on a hidden tab can return empty; guard against it.
				var panel = editor.getContainer();
				if (panel) panel = panel.closest('.faz-tab-panel');
				if (panel && !panel.classList.contains('active')) {
					return undefined; // Signal: field not readable right now.
				}
				// In Text/Quicktags mode the TinyMCE instance still exists but its
				// content is stale; the textarea is the source of truth.
				if (isWpEditorTextMode(editor)) {
					var textEl = document.getElementById(id);
					return textEl ? textEl.value : '';
				}
				return editor.getContent();
			}
		}
		var el = document.getElementById(id);
		return el ? el.value : '';
	}
	function setVal(id, val) {
		val = val !== undefined && val !== null ? val : '';
		// For wp_editor fields, set via TinyMCE
		if (wpEditorIds.indexOf(id) > -1 && typeof tinyMCE !== 'undefined') {
			var editor = tinyMCE.get(id);
			if (editor) {
				if (isWpEditorTextMode(editor)) {
					var textEl = document.getElementById(id);
					if (textEl) textEl.value = val;
					return;
				}
				editor.setContent(val);
				return;
			}
		}
		var el = document.getElementById(id);
		if (el) el.value = val;
	}
	function setColor(baseId, hex) {
		var picker = document.getElementById(baseId);
		var text = document.getElementById(baseId + '-hex');
		hex = hex || '#000000';
		if (text) text.value = hex;
		// <input type="color"> only accepts #rrggbb format
		if (picker) {
			picker.value = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#FFFFFF';
		}
	}
	/**
	 * Fill a colour field where empty means unset: the text field keeps the
	 * empty value, and the picker only moves for a valid #rrggbb colour.
	 *
	 * @param {string} baseId Id of the picker; the text field is `<baseId>-hex`.
	 * @param {string} hex    Stored value, possibly empty.
	 * @return {void}
	 */
	function setOptionalColor(baseId, hex) {
		var picker = document.getElementById(baseId);
		var text = document.getElementById(baseId + '-hex');
		if (text) text.value = hex || '';
		if (picker && /^#[0-9a-fA-F]{6}$/.test(hex || '')) picker.value = hex;
	}
	/**
	 * Read a size in whole pixels, '' when the field is empty.
	 *
	 * A number outside the range is brought into it and written back, like the
	 * notice opacity, so the field shows the size the banner will use.
	 *
	 * @param {string} id  Field id.
	 * @param {number} min Smallest size.
	 * @param {number} max Largest size.
	 * @return {string}
	 */
	function readPixelSize(id, min, max) {
		var raw = String(getVal(id) || '').trim();
		var num = Number(raw);
		var size = '';
		if (raw !== '' && isFinite(num)) {
			size = String(Math.min(max, Math.max(min, Math.round(num))));
		}
		if (size !== raw) setVal(id, size);
		return size;
	}
	function getColor(baseId) {
		var text = document.getElementById(baseId + '-hex');
		return text ? text.value.trim() : '';
	}
	function isChecked(id) {
		var el = document.getElementById(id);
		if (!el) return false;
		var cb = el.querySelector('input[type="checkbox"]');
		// Runtime-locked controls display the effective ON state, while their
		// stored baseline must survive unchanged for the day jurisdiction routing
		// is disabled. setChecked() records that baseline during hydration; every
		// serialization path already comes through isChecked(), so return it here
		// instead of persisting the forced visual state.
		if (cb && cb.dataset.fazRuntimeLocked === '1' && cb.dataset.fazStoredChecked !== undefined) {
			return cb.dataset.fazStoredChecked === '1';
		}
		return cb ? cb.checked : false;
	}
	function isVisuallyChecked(id) {
		var el = document.getElementById(id);
		if (!el) return false;
		var cb = el.querySelector('input[type="checkbox"]');
		return cb ? cb.checked : false;
	}
	function setChecked(id, val) {
		var el = document.getElementById(id);
		if (!el) return;
		var cb = el.querySelector('input[type="checkbox"]');
		if (!cb) return;
		if (cb.dataset.fazRuntimeLocked === '1') {
			cb.dataset.fazStoredChecked = val ? '1' : '0';
			cb.checked = true;
			return;
		}
		cb.checked = !!val;
	}
	function getStatus(obj) {
		if (!obj) return false;
		return obj.status === true || obj.status === 'true';
	}
	function ensureObj(obj, path) {
		if (!obj || typeof obj !== 'object' || !path) return;
		var keys = String(path).split('.');
		// Reject any prototype-pollution segment up front.
		if (keys.some(function (k) { return k === '__proto__' || k === 'constructor' || k === 'prototype'; })) return;
		// Traverse-or-create each segment via reduce (a pure walk, not a
		// mutating for-loop); every container is a null-prototype object.
		keys.reduce(function (cur, key) {
			if (!Object.prototype.hasOwnProperty.call(cur, key) || !cur[key] || typeof cur[key] !== 'object') {
				cur[key] = Object.create(null);
			}
			return cur[key];
		}, obj);
	}

})();
