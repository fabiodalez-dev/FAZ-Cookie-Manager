/**
 * FAZ Cookie Manager - Consent Logs Page JS
 * Paginated table with filters, statistics, and CSV export.
 */
(function () {
	'use strict';

	// Log timestamps follow the administrative language rather than whatever
	// the browser is set to. FAZ.locale() converts the WordPress user locale
	// into a tag Intl accepts; this file used to read fazConfig.locale raw and
	// hand 'de_DE' to toLocaleDateString(), which throws (issue #284).
	function getLocale() {
		return (window.FAZ && FAZ.locale) ? FAZ.locale() : undefined;
	}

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

	var page = 1;
	var perPage = 15;
	var totalPages = 1;
	var totalItems = 0;

	FAZ.ready(function () {
		var consentId = new URLSearchParams(window.location.search).get('consent_id');
		if (consentId) document.getElementById('faz-log-search').value = consentId;
		loadStats();
		loadLogs();

		document.getElementById('faz-log-filter').addEventListener('click', function () {
			page = 1;
			loadLogs();
		});

		// Enter key in search triggers filter
		document.getElementById('faz-log-search').addEventListener('keydown', function (e) {
			if (e.key === 'Enter') {
				page = 1;
				loadLogs();
			}
		});

		document.getElementById('faz-log-status').addEventListener('change', function () {
			page = 1;
			loadLogs();
		});

		document.getElementById('faz-log-export').addEventListener('click', exportCsv);
	});

	function loadStats() {
		FAZ.get('consent_logs/statistics').then(function (data) {
			var stats = {};
			var total = 0;
			if (Array.isArray(data)) {
				data.forEach(function (item) {
					stats[item.type] = parseInt(item.count, 10) || 0;
					total += stats[item.type];
				});
			}
			document.getElementById('faz-stat-total').textContent = total.toLocaleString();
			document.getElementById('faz-stat-accepted').textContent = (stats.accepted || 0).toLocaleString();
			document.getElementById('faz-stat-rejected').textContent = (stats.rejected || 0).toLocaleString();
			document.getElementById('faz-stat-partial').textContent = (stats.partial || 0).toLocaleString();
		}).catch(function () {
			// Leave as --
		});
	}

	function getFilterParams() {
		var params = { paged: page, per_page: perPage };
		var search = document.getElementById('faz-log-search').value.trim();
		var status = document.getElementById('faz-log-status').value;
		if (search) params.search = search;
		if (status) params.status = status;
		return params;
	}

	function loadLogs() {
		var params = getFilterParams();

		FAZ.getWithHeaders('consent_logs', params).then(function (result) {
			var items = result.data;
			totalItems = result.total;
			totalPages = result.pages;

			renderTable(items);
			renderPagination();
		}).catch(function () {
			var tbody = document.getElementById('faz-logs-body');
			tbody.textContent = '';
			var tr = document.createElement('tr');
			var td = document.createElement('td');
			td.colSpan = 7;
			td.className = 'faz-text-center faz-text-muted';
			td.style.padding = '40px';
			td.textContent = fazI18n('consentLogs.loadFailed', 'Failed to load consent logs.');
			tr.appendChild(td);
			tbody.appendChild(tr);
		});
	}

	function renderTable(items) {
		var tbody = document.getElementById('faz-logs-body');
		tbody.textContent = '';

		if (!items || !items.length) {
			var tr = document.createElement('tr');
			var td = document.createElement('td');
			td.colSpan = 7;
			td.className = 'faz-text-center faz-text-muted';
			td.style.padding = '40px';
			td.textContent = fazI18n('consentLogs.noLogs', 'No consent logs found.');
			tr.appendChild(td);
			tbody.appendChild(tr);
			document.getElementById('faz-log-footer').style.display = 'none';
			return;
		}

		items.forEach(function (item) {
			var tr = document.createElement('tr');

			// Date
			var tdDate = document.createElement('td');
			tdDate.style.fontSize = '13px';
			if (item.created_at) {
				// created_at is the site's wall clock with no offset; parsed bare,
				// the browser reads it as ITS OWN local time, so an administrator
				// in another timezone saw the right digits for the wrong instant.
				// The API now sends created_at_gmt (RFC 3339, UTC) beside it:
				// parse that when present so the cell shows the real instant in
				// the viewer's zone, and keep the UTC value in the title.
				var d = item.created_at_gmt ? new Date(item.created_at_gmt) : new Date(item.created_at.replace(' ', 'T'));
				if (isNaN(d.getTime())) { d = new Date(item.created_at.replace(' ', 'T')); }
				var logLocale = getLocale();
				tdDate.textContent = d.toLocaleDateString(logLocale) + ' ' + d.toLocaleTimeString(logLocale, { hour: '2-digit', minute: '2-digit' });
				if (item.created_at_gmt) { tdDate.title = item.created_at_gmt; }
			} else {
				tdDate.textContent = '--';
			}
			tr.appendChild(tdDate);

			// Consent ID
			var tdConsent = document.createElement('td');
			var consentCode = document.createElement('code');
			consentCode.className = 'faz-code';
			consentCode.textContent = (item.consent_id || '--').substring(0, 20);
			consentCode.title = item.consent_id || '';
			tdConsent.appendChild(consentCode);
			tr.appendChild(tdConsent);

			// Status badge
			var tdStatus = document.createElement('td');
			var badge = document.createElement('span');
			var status = item.status || 'unknown';
			var badgeClass = status === 'accepted' ? 'success' : status === 'rejected' ? 'danger' : 'warning';
			badge.className = 'faz-badge faz-badge-' + badgeClass;
			badge.textContent = status.charAt(0).toUpperCase() + status.slice(1);
			tdStatus.appendChild(badge);
			tr.appendChild(tdStatus);

			// Categories
			var tdCats = document.createElement('td');
			tdCats.style.fontSize = '12px';
			var cats = item.categories;
			if (cats && typeof cats === 'string') {
				try { cats = JSON.parse(cats); } catch (_unused) { /* keep as string */ }
			}
			if (cats && typeof cats === 'object' && !Array.isArray(cats)) {
				// One pill per GPC exception. The row stores the visitor's claim
				// (meta.gpc_exception.<id>) AND the server's verdict on it
				// (_served.<id> or _carried.<id>); painting both showed every
				// audited exception twice. The verdict is the pill; the bare
				// claim shows only when no verdict was recorded (rows written
				// before verdicts existed). A served verdict outranks a carried
				// one for the same id.
				var gpcServed = {};
				var gpcVerdict = {};
				Object.keys(cats).forEach(function (k) {
					if (k.indexOf('meta.gpc_exception_served.') === 0) {
						gpcServed[k.slice('meta.gpc_exception_served.'.length)] = true;
						gpcVerdict[k.slice('meta.gpc_exception_served.'.length)] = true;
					} else if (k.indexOf('meta.gpc_exception_carried.') === 0) {
						gpcVerdict[k.slice('meta.gpc_exception_carried.'.length)] = true;
					}
				});
				var catKeys = Object.keys(cats).filter(function (k) {
					if (k.indexOf('meta.gpc_exception.') === 0) {
						return !gpcVerdict[k.slice('meta.gpc_exception.'.length)];
					}
					if (k.indexOf('meta.gpc_exception_carried.') === 0) {
						return !gpcServed[k.slice('meta.gpc_exception_carried.'.length)];
					}
					return true;
				});
				catKeys.forEach(function (k, i) {
					var catBadge = document.createElement('span');
					if (k.indexOf('meta.') === 0) {
						// Reserved audit keys (e.g. meta.age_affirmed) are folded into
						// the categories map for GDPR accountability. Render them as a
						// distinct, human-labelled audit pill instead of the raw
						// internal key — the persisted JSON and the CSV export keep
						// the raw key (machine-readable evidence); only the display
						// here is humanized. Unknown future meta.* keys degrade to an
						// auto-humanized label.
						var metaKey = k.slice(5);
						var metaLabel;
						var metaClass = 'faz-cat-audit';
						if (metaKey === 'age_affirmed') {
							metaLabel = fazI18n('consentLogs.metaAgeAffirmed', 'Age affirmed');
						} else if (metaKey.indexOf('gpc_exception.') === 0) {
							// A service accepted on its own blocked embed while the
							// visitor's browser sent Global Privacy Control.
							// Function replacement: with a string, `$&`, `$'` and friends
							// inside a service id would be re-interpreted by replace()
							// and mangle the label.
							metaLabel = fazI18n('consentLogs.metaGpcException', 'GPC exception: %s')
								.replace('%s', function () { return metaKey.slice('gpc_exception.'.length); });
							catBadge.title = fazI18n('consentLogs.metaGpcExceptionTitle', 'The visitor\'s browser recorded this exception to Global Privacy Control; the server recorded no verdict on it in this row.');
						} else if (metaKey.indexOf('gpc_exception_served.') === 0) {
							// The server records whether a GPC exception was actually
							// honoured (verified) or not (unverified) for this service.
							var servedId = metaKey.slice('gpc_exception_served.'.length);
							if (cats[k] === 'yes') {
								metaLabel = fazI18n('consentLogs.metaGpcExceptionVerified', 'GPC exception: %s — verified')
									.replace('%s', function () { return servedId; });
								catBadge.title = fazI18n('consentLogs.metaGpcExceptionVerifiedTitle', 'The server found every circumstance this exception needs: the GPC signal, the grant in the consent cookie, and a blocked placeholder for this service on the page.');
							} else {
								metaLabel = fazI18n('consentLogs.metaGpcExceptionUnverified', 'GPC exception: %s — unverified')
									.replace('%s', function () { return servedId; });
								catBadge.title = fazI18n('consentLogs.metaGpcExceptionUnverifiedTitle', 'The server could not corroborate the circumstances this exception needs. This does not prove it was forged, only that it could not be confirmed.');
								metaClass = 'faz-cat-no';
							}
						} else if (metaKey.indexOf('gpc_exception_carried.') === 0) {
							// Already on record for this visitor in an earlier row and
							// not judged again; the value carries that row's verdict —
							// 'yes', 'no', or '' for a legacy claim written before the
							// server judged anything — so an unverified exception
							// stays red on later pages and an unjudged one stays
							// neutral, never inheriting a verdict it never got.
							var carriedId = metaKey.slice('gpc_exception_carried.'.length);
							if (cats[k] === 'yes') {
								metaLabel = fazI18n('consentLogs.metaGpcExceptionCarried', 'GPC exception: %s — carried')
									.replace('%s', function () { return carriedId; });
								catBadge.title = fazI18n('consentLogs.metaGpcExceptionCarriedTitle', 'Already recorded for this visitor in an earlier row and verified there; carried forward, not judged again.');
							} else if (cats[k] === 'no') {
								metaLabel = fazI18n('consentLogs.metaGpcExceptionCarriedUnverified', 'GPC exception: %s — carried, unverified')
									.replace('%s', function () { return carriedId; });
								catBadge.title = fazI18n('consentLogs.metaGpcExceptionCarriedUnverifiedTitle', 'Already recorded for this visitor in an earlier row the server could not corroborate; carried forward with that verdict, not judged again.');
								metaClass = 'faz-cat-no';
							} else {
								metaLabel = fazI18n('consentLogs.metaGpcExceptionCarriedNeutral', 'GPC exception: %s — carried, not judged')
									.replace('%s', function () { return carriedId; });
								catBadge.title = fazI18n('consentLogs.metaGpcExceptionCarriedNeutralTitle', 'Already recorded for this visitor in an earlier row written before the server judged exceptions; carried forward with no verdict.');
							}
						} else if (metaKey === 'gpc_override') {
							metaLabel = fazI18n('consentLogs.metaGpcOverride', 'GPC overridden by the visitor');
							catBadge.title = fazI18n('consentLogs.metaGpcOverrideTitle', 'The visitor\'s browser sends Global Privacy Control. The notice shown after Accept All named the categories the signal keeps closed, and the visitor chose to turn them on.');
						} else if (metaKey === 'signal_only') {
							// The record was created by GPC or a Do Not Sell request
							// and the visitor never answered the banner.
							metaLabel = fazI18n('consentLogs.metaSignalOnly', 'Privacy signal, banner unanswered');
						} else {
							metaLabel = metaKey.replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
						}
						catBadge.className = 'faz-cat-pill ' + metaClass;
						catBadge.textContent = metaLabel;
					} else {
						var accepted = cats[k] === 'yes' || cats[k] === true || cats[k] === 'true';
						catBadge.className = 'faz-cat-pill ' + (accepted ? 'faz-cat-yes' : 'faz-cat-no');
						catBadge.textContent = k;
					}
					tdCats.appendChild(catBadge);
					if (i < catKeys.length - 1) {
						tdCats.appendChild(document.createTextNode(' '));
					}
				});
			} else {
				tdCats.textContent = '--';
			}
			tr.appendChild(tdCats);

			// IP Hash
			var tdIp = document.createElement('td');
			var ipCode = document.createElement('code');
			ipCode.className = 'faz-code';
			ipCode.textContent = (item.ip_hash || '--').substring(0, 12) + '\u2026';
			ipCode.title = item.ip_hash || '';
			tdIp.appendChild(ipCode);
			tr.appendChild(tdIp);

			// Page URL
			var tdUrl = document.createElement('td');
			tdUrl.style.fontSize = '12px';
			tdUrl.style.maxWidth = '200px';
			tdUrl.style.overflow = 'hidden';
			tdUrl.style.textOverflow = 'ellipsis';
			tdUrl.style.whiteSpace = 'nowrap';
			tdUrl.textContent = item.url || '--';
			tdUrl.title = item.url || '';
			tr.appendChild(tdUrl);

			// Context: the Migration_V2 audit columns. The REST list returned
			// them all along and the table showed none, so the TC string a TCF
			// site has to evidence, or the "GPC header was present" bit a CPRA
			// complaint turns on, were visible only in the raw JSON. One pill
			// per datum; the long strings go in the title so they can be copied
			// out whole. A row written before the migration has none and reads
			// '--'. Labels are codes and acronyms (country, ruleset id, GPC, DNT,
			// TCF, GPP), so there is nothing to translate but the tooltips.
			var tdCtx = document.createElement('td');
			tdCtx.style.fontSize = '12px';
			var ctxPills = [];
			function ctxPill(label, title) {
				var p = document.createElement('span');
				p.className = 'faz-cat-pill faz-cat-audit faz-ctx-pill';
				p.textContent = label;
				if (title) { p.title = title; }
				ctxPills.push(p);
			}
			var region = typeof item.region_at_consent === 'string' ? item.region_at_consent : '';
			var country = typeof item.country_at_consent === 'string' ? item.country_at_consent : '';
			if (region) {
				ctxPill(region, fazI18n('consentLogs.ctxRegionTitle', 'Region the consent was enforced under (ISO 3166-2).'));
			} else if (country) {
				ctxPill(country, fazI18n('consentLogs.ctxCountryTitle', 'Country the consent was enforced under (ISO 3166-1).'));
			}
			if (typeof item.ruleset_id_at_consent === 'string' && item.ruleset_id_at_consent) {
				ctxPill(item.ruleset_id_at_consent, fazI18n('consentLogs.ctxRulesetTitle', 'Jurisdiction ruleset applied at consent time.'));
			}
			if (parseInt(item.signal_gpc_received, 10) === 1) {
				ctxPill('GPC', fazI18n('consentLogs.ctxGpcTitle', 'The request carried a Global Privacy Control signal (Sec-GPC: 1).'));
			}
			if (parseInt(item.signal_dnt_received, 10) === 1) {
				ctxPill('DNT', fazI18n('consentLogs.ctxDntTitle', 'The request carried a Do Not Track signal (DNT: 1).'));
			}
			if (typeof item.tc_string === 'string' && item.tc_string) {
				ctxPill('TCF', fazI18n('consentLogs.ctxTcTitle', 'IAB TCF TC String recorded with this consent:') + ' ' + item.tc_string);
			}
			if (typeof item.gpp_string === 'string' && item.gpp_string) {
				ctxPill('GPP', fazI18n('consentLogs.ctxGppTitle', 'IAB GPP string recorded with this consent:') + ' ' + item.gpp_string);
			}
			if (ctxPills.length) {
				ctxPills.forEach(function (p, i) {
					tdCtx.appendChild(p);
					if (i < ctxPills.length - 1) {
						tdCtx.appendChild(document.createTextNode(' '));
					}
				});
			} else {
				tdCtx.textContent = '--';
			}
			tr.appendChild(tdCtx);

			tbody.appendChild(tr);
		});

		document.getElementById('faz-log-footer').style.display = '';
	}

	function renderPagination() {
		var container = document.getElementById('faz-log-pagination');
		var info = document.getElementById('faz-log-info');
		container.textContent = '';

		// Info text
		var start = (page - 1) * perPage + 1;
		var end = Math.min(page * perPage, totalItems);
		info.textContent = fazI18n('consentLogs.showing', 'Showing %1$s\u2013%2$s of %3$s').replace('%1$s', start).replace('%2$s', end).replace('%3$s', totalItems);

		if (totalPages <= 1) return;

		// Prev button
		var prev = document.createElement('button');
		prev.className = 'faz-btn faz-btn-sm faz-btn-outline';
		prev.textContent = fazI18n('consentLogs.prev', '← Prev');
		prev.disabled = page <= 1;
		prev.addEventListener('click', function () { page--; loadLogs(); });
		container.appendChild(prev);

		// Page numbers
		var pages = getPaginationRange(page, totalPages);
		pages.forEach(function (p) {
			if (p === '...') {
				var dots = document.createElement('span');
				dots.className = 'faz-page-dots';
				dots.textContent = '\u2026';
				container.appendChild(dots);
			} else {
				var btn = document.createElement('button');
				btn.className = 'faz-btn faz-btn-sm' + (p === page ? ' faz-btn-primary' : ' faz-btn-outline');
				btn.textContent = p;
				(function (num) {
					btn.addEventListener('click', function () { page = num; loadLogs(); });
				})(p);
				container.appendChild(btn);
			}
		});

		// Next button
		var next = document.createElement('button');
		next.className = 'faz-btn faz-btn-sm faz-btn-outline';
		next.textContent = fazI18n('consentLogs.next', 'Next →');
		next.disabled = page >= totalPages;
		next.addEventListener('click', function () { page++; loadLogs(); });
		container.appendChild(next);
	}

	function getPaginationRange(current, total) {
		if (total <= 7) {
			var arr = [];
			for (var i = 1; i <= total; i++) arr.push(i);
			return arr;
		}
		var pages = [1];
		if (current > 3) pages.push('...');
		for (var j = Math.max(2, current - 1); j <= Math.min(total - 1, current + 1); j++) {
			pages.push(j);
		}
		if (current < total - 2) pages.push('...');
		pages.push(total);
		return pages;
	}

	function exportCsv() {
		var params = getFilterParams();
		delete params.paged;
		delete params.per_page;

		var qs = [];
		Object.keys(params).forEach(function (k) {
			if (params[k]) qs.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
		});

		// Use wp.apiFetch with parse:false to get raw response for download
		wp.apiFetch({ path: 'faz/v1/consent_logs/export' + (qs.length ? '?' + qs.join('&') : ''), parse: false })
			.then(function (response) {
				return response.text();
			})
			.then(function (csv) {
				var blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
				var link = document.createElement('a');
				link.href = URL.createObjectURL(blob);
				link.download = 'consent-logs-' + new Date().toISOString().slice(0, 10) + '.csv';
				document.body.appendChild(link);
				link.click();
				document.body.removeChild(link);
				URL.revokeObjectURL(link.href);
				FAZ.notify(fazI18n('consentLogs.exportOk', 'CSV exported successfully.'));
			})
			.catch(function () {
				FAZ.notify(fazI18n('consentLogs.exportFailed', 'Failed to export CSV.'), 'error');
			});
	}

})();
