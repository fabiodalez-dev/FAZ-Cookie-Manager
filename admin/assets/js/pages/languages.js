/**
 * FAZ Cookie Manager - Languages Page JS
 * Searchable language selector with tag-based UI.
 */
(function () {
	'use strict';

	// i18n helper — looks up fazConfig.i18n.<key> with dot-notation, falls back to provided string.
	// Not named `__`: this is a key lookup into the PHP-provided fazConfig.i18n
	// map, not gettext. Under the gettext name, translate.wordpress.org harvests
	// the dotted keys below as if they were translatable English text.
	function fazI18n(key, fallback) {
		var parts = key.split('.');
		var obj = (window.fazConfig && window.fazConfig.i18n) || {};
		for (var i = 0; i < parts.length; i++) {
			if (!obj || typeof obj !== 'object') { return fallback; }
			obj = obj[parts[i]];
		}
		return typeof obj === 'string' ? obj : fallback;
	}

	var allLangs = window.fazAllLanguages || {};
	var selected = [];
	var defaultLang = 'en';
	var detection = 'browser';

	FAZ.ready(function () {
		// Editing and saving wait for the stored settings: a choice made
		// before they arrive would otherwise be overwritten by them.
		setControlsEnabled(false);
		loadLanguages();
		initSearch();
		document.getElementById('faz-lang-save').addEventListener('click', saveLanguages);
	});

	function setControlsEnabled(enabled) {
		['faz-lang-save', 'faz-lang-search', 'faz-default-lang', 'faz-lang-detection'].forEach(function (id) {
			var el = document.getElementById(id);
			if (el) el.disabled = !enabled;
		});
	}

	function loadLanguages() {
		FAZ.get('settings').then(function (data) {
			var langs = data.languages || {};
			selected = langs.selected || langs.selected_languages || ['en'];
			defaultLang = langs['default'] || langs.default_language || 'en';
			detection = langs.language_detection === 'page' ? 'page' : 'browser';
			var detectionSel = document.getElementById('faz-lang-detection');
			if (detectionSel) detectionSel.value = detection;

			// Ensure default is in selected
			if (selected.indexOf(defaultLang) === -1) {
				selected.unshift(defaultLang);
			}

			renderTags();
			renderDefaultSelect();
			setControlsEnabled(true);
			removeRetry();
		}).catch(function () {
			FAZ.notify(fazI18n('languages.loadFailed', 'Failed to load languages.'), 'error');
			// Saving stays disabled (it would store values never loaded); a
			// retry is offered so the page does not need a reload.
			showRetry();
		});
	}

	function showRetry() {
		var existing = document.getElementById('faz-lang-retry');
		if (existing) {
			existing.disabled = false;
			return;
		}
		var save = document.getElementById('faz-lang-save');
		if (!save || !save.parentNode) return;
		var retry = document.createElement('button');
		retry.type = 'button';
		retry.id = 'faz-lang-retry';
		retry.className = 'faz-btn faz-btn-secondary';
		retry.textContent = fazI18n('languages.retryLoad', 'Try loading again');
		retry.addEventListener('click', function () {
			retry.disabled = true;
			loadLanguages();
		});
		save.parentNode.insertBefore(retry, save);
	}

	function removeRetry() {
		var retry = document.getElementById('faz-lang-retry');
		if (retry && retry.parentNode) retry.parentNode.removeChild(retry);
	}

	function renderTags() {
		var container = document.getElementById('faz-lang-tags');
		container.textContent = '';

		if (!selected.length) {
			var empty = document.createElement('span');
			empty.className = 'faz-text-muted';
			empty.textContent = fazI18n('languages.noLanguages', 'No languages selected. Add one below.');
			container.appendChild(empty);
			return;
		}

		selected.forEach(function (code) {
			var tag = document.createElement('span');
			tag.className = 'faz-lang-tag';

			var name = allLangs[code] || code.toUpperCase();
			var text = document.createElement('span');
			text.textContent = name + ' (' + code + ')';
			tag.appendChild(text);

			var removeBtn = document.createElement('button');
			removeBtn.type = 'button';
			removeBtn.className = 'faz-lang-tag-remove';
			removeBtn.textContent = '\u00D7'; // multiplication sign ×
			removeBtn.title = fazI18n('languages.removeLanguage', 'Remove %s').replace('%s', name);
			removeBtn.addEventListener('click', function () {
				removeLanguage(code);
			});
			tag.appendChild(removeBtn);

			container.appendChild(tag);
		});
	}

	function renderDefaultSelect() {
		var sel = document.getElementById('faz-default-lang');
		sel.textContent = '';

		selected.forEach(function (code) {
			var opt = document.createElement('option');
			opt.value = code;
			opt.textContent = (allLangs[code] || code) + ' (' + code + ')';
			if (code === defaultLang) opt.selected = true;
			sel.appendChild(opt);
		});
	}

	function addLanguage(code) {
		if (selected.indexOf(code) > -1) return;
		selected.push(code);
		renderTags();
		renderDefaultSelect();
		document.getElementById('faz-lang-search').value = '';
		hideDropdown();
	}

	function removeLanguage(code) {
		if (selected.length <= 1) {
			FAZ.notify(fazI18n('languages.atLeastOne', 'At least one language must be selected.'), 'error');
			return;
		}
		selected = selected.filter(function (c) { return c !== code; });

		if (defaultLang === code) {
			defaultLang = selected[0] || 'en';
		}

		renderTags();
		renderDefaultSelect();
	}

	// ── Search / Dropdown ──

	function initSearch() {
		var input = document.getElementById('faz-lang-search');

		input.addEventListener('input', function () {
			var q = input.value.trim().toLowerCase();
			if (q.length < 1) {
				hideDropdown();
				return;
			}
			showResults(q);
		});

		input.addEventListener('focus', function () {
			if (input.value.trim().length >= 1) {
				showResults(input.value.trim().toLowerCase());
			}
		});

		document.addEventListener('click', function (e) {
			if (!e.target.closest('.faz-lang-search-wrap')) {
				hideDropdown();
			}
		});
	}

	function showResults(query) {
		var dropdown = document.getElementById('faz-lang-dropdown');
		dropdown.textContent = '';
		var count = 0;

		var codes = Object.keys(allLangs);
		for (var i = 0; i < codes.length && count < 12; i++) {
			var code = codes[i];
			var name = allLangs[code];

			if (
				name.toLowerCase().indexOf(query) > -1 ||
				code.toLowerCase().indexOf(query) > -1
			) {
				var already = selected.indexOf(code) > -1;
				var item = document.createElement('div');
				item.className = 'faz-lang-dropdown-item' + (already ? ' disabled' : '');

				var label = document.createElement('span');
				label.textContent = name + ' (' + code + ')';
				item.appendChild(label);

				if (already) {
					var badge = document.createElement('span');
					badge.className = 'faz-badge faz-badge-muted';
					badge.textContent = fazI18n('languages.added', 'Added');
					item.appendChild(badge);
				} else {
					(function (c) {
						item.addEventListener('click', function () {
							addLanguage(c);
						});
					})(code);
				}

				dropdown.appendChild(item);
				count++;
			}
		}

		if (count === 0) {
			var noResult = document.createElement('div');
			noResult.className = 'faz-lang-dropdown-item disabled';
			noResult.textContent = fazI18n('languages.noResults', 'No languages found.');
			dropdown.appendChild(noResult);
		}

		dropdown.style.display = 'block';
	}

	function hideDropdown() {
		document.getElementById('faz-lang-dropdown').style.display = 'none';
	}

	// ── Save ──

	function saveLanguages() {
		var btn = document.getElementById('faz-lang-save');
		FAZ.btnLoading(btn, true);

		defaultLang = document.getElementById('faz-default-lang').value || selected[0] || 'en';
		var detectionSel = document.getElementById('faz-lang-detection');
		if (detectionSel) detection = detectionSel.value === 'page' ? 'page' : 'browser';

		// The default language is always one of the selected ones, also in
		// what is saved: guard first, then snapshot.
		if (selected.indexOf(defaultLang) === -1) {
			selected.unshift(defaultLang);
		}

		// Taken now, before the request below: nothing that resolves while it
		// is in flight can change what this click saves.
		var payload = {
			selected: selected.slice(),
			'default': defaultLang,
			language_detection: detection,
		};

		FAZ.get('settings').then(function (current) {
			current.languages = payload;
			return FAZ.post('settings', current);
		}).then(function () {
			FAZ.btnLoading(btn, false);
			FAZ.notify(fazI18n('languages.saved', 'Languages saved successfully.'));
		}).catch(function () {
			FAZ.btnLoading(btn, false);
			FAZ.notify(fazI18n('languages.saveFailed', 'Failed to save languages.'), 'error');
		});
	}

})();
