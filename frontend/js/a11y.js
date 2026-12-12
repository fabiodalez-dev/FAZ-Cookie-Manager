/**
 * @file Native accessibility enhancements for the faz-cookie-manager banner and modal.
 *
 * Handles all accessibility improvements applied after the banner is injected into the DOM:
 *
 * Structural fixes (run first in init; title tags configurable, defaults below):
 *   - Banner title element replaced with <h2 id="faz-banner-title">
 *   - Modal title element replaced with <h2 id="faz-modal-title">
 *   - Accordion category buttons wrapped in <h3 class="faz-accordion-heading">
 *   - Category toggle checkboxes get role="switch"
 *   - Description wrapper gets id="faz-desc-content"
 *
 * ARIA attribute and behaviour fixes (run after structural fixes):
 *   - Banner container role overridden to "dialog" with aria-labelledby
 *   - Modal preference center gets aria-labelledby
 *   - State-aware aria-label sync on category toggle checkboxes
 *   - aria-controls on the show/hide description button
 *
 * Translatable strings are passed via wp_localize_script as window.fazA11yConfig.
 */
( function () {
    'use strict';

    // The banner can be rebuilt in place after a browser-language swap. Keep
    // the identity of the DOM instance already enhanced so a replacement gets
    // the same semantics without applying the transforms twice to one banner.
    var currentBanner = null;

	/**
     * Run all accessibility enhancements on the current banner DOM instance.
     * Called after the initial banner is shown and again when that instance is
     * replaced by the client-side language renderer.
     */
    function init() {
        var banner = document.querySelector( '.faz-consent-container' );
        if ( ! banner || banner === currentBanner ) return;
        currentBanner = banner;

        // Structural fixes
        transformBannerTitle();
        transformModalTitle();
        wrapAccordionButtons();
        addRoleSwitchToCheckboxes();
        addDescriptionWrapperId();
        // ARIA attribute and behavior fixes.
        fixBannerRole();
        fixModalLabelledby();
        initCheckboxAriaLabels();
        initShowHideAriaControls();
    }

    // ---------------------------------------------------------------------------
    // Structural DOM fixes — replace/wrap/annotate elements before ARIA work runs.
    // ---------------------------------------------------------------------------

    /**
     * Replace a DOM element with a new element of a different tag, copying all
     * attributes across, removing specified ones, and moving all child nodes.
     *
     * @param {Element} node      The element to replace.
     * @param {string}  newTag    Tag name for the replacement (e.g. 'h2').
     * @param {Object}  options
     * @param {string}  [options.id]     Optional id to set on the new element.
     * @param {Array}   [options.remove] Attribute names to strip.
     */
    function replaceTag( node, newTag, options ) {
        var newEl = document.createElement( newTag );
        // Copy all existing attributes to the new element.
        Array.from( node.attributes ).forEach( function ( attr ) {
            newEl.setAttribute( attr.name, attr.value );
        } );
        // Remove semantically incorrect attributes that should not carry over.
        ( options.remove || [] ).forEach( function ( attrName ) {
            newEl.removeAttribute( attrName );
        } );
        // Set the stable id used by aria-labelledby references.
        if ( options.id ) {
            newEl.setAttribute( 'id', options.id );
        }
        // Move all child nodes from the original to the new element.
        while ( node.firstChild ) {
            newEl.appendChild( node.firstChild );
        }
        // Swap the original node out of the tree.
        node.parentNode.replaceChild( newEl, node );
    }

    // Validate again in the browser so malformed/stale configuration cannot
    // turn a title into an executable or interactive element.
    function titleTag(key, fallback) {
        var config = window.fazA11yConfig || {};
        var tag = typeof config[key] === 'string' ? config[key].trim().toLowerCase() : '';
        return /^(h[1-6]|p|div|span)$/.test(tag) ? tag : fallback;
    }

    /**
     * Give the banner title a stable id and configured tag (H2 by default).
     * The tag is configurable; aria-labelledby works with any visible title.
     */
    function transformBannerTitle() {
        var node = document.querySelector( '[data-faz-tag="title"]' );
        if ( ! node ) return;
        replaceTag( node, titleTag('bannerTitleTag', 'h2'), { id: 'faz-banner-title', remove: [ 'role', 'aria-level' ] } );
    }

    /**
     * Give the preferences title a stable id and configured tag (H2 by default).
     * Keep a stable id for labelledby regardless of the configured tag.
     */
    function transformModalTitle() {
        var node = document.querySelector( '[data-faz-tag="detail-title"]' );
        if ( ! node ) return;
        replaceTag( node, titleTag('preferenceTitleTag', 'h2'), { id: 'faz-modal-title', remove: [ 'role', 'aria-level' ] } );
    }

    /**
     * Wrap category buttons in the configured tag (H3 by default). Moving the
     * existing button preserves its listeners, focus behaviour and ARIA state.
     */
    function wrapAccordionButtons() {
        var buttons = document.querySelectorAll( '[data-faz-tag="detail-category-title"]' );
        buttons.forEach( function ( button ) {
            var wrapper = document.createElement( titleTag('categoryTitleTag', 'h3') );
            wrapper.className = 'faz-accordion-heading';
            button.parentNode.insertBefore( wrapper, button );
            wrapper.appendChild( button );
        } );
    }

    /**
     * Add role="switch" to all category toggle checkboxes.
     * Combined with the state-aware aria-label set at runtime, this communicates
     * toggle semantics to switch-aware screen readers.
     */
    function addRoleSwitchToCheckboxes() {
        var checkboxes = document.querySelectorAll(
			'[data-faz-tag="detail-category-toggle"] input[type="checkbox"], [data-faz-tag="detail-category-preview-toggle"] input[type="checkbox"]'
		);
        checkboxes.forEach( function ( checkbox ) {
            checkbox.setAttribute( 'role', 'switch' );
        } );
    }

    /**
     * Add a stable id to the modal description wrapper so the show/hide button's
     * aria-controls attribute always has a valid target element.
     */
    function addDescriptionWrapperId() {
        var wrapper = document.querySelector(
			'[data-faz-tag="detail-description"], [data-faz-tag="optout-description"]'
		);
        if ( ! wrapper ) return;
        wrapper.setAttribute( 'id', 'faz-desc-content' );
    }

    /**
     * Override role="region" with role="dialog" on the banner container and add
     * aria-labelledby pointing to the <h2 id="faz-banner-title"> set by transformBannerTitle().
     * script.js sets role="region"; we override it here after banner_loaded fires.
     */
    function fixBannerRole() {
        var banner = document.querySelector( '.faz-consent-container' );
        if ( ! banner ) return;
        banner.setAttribute( 'role', 'dialog' );
        banner.setAttribute( 'aria-modal', 'true' );
        // An empty title is not rendered; the aria-label set by script.js names the dialog then.
        if ( document.getElementById( 'faz-banner-title' ) ) {
            banner.setAttribute( 'aria-labelledby', 'faz-banner-title' );
        }
    }

    /**
     * Add aria-labelledby to the preference center dialog element, pointing to
     * <h2 id="faz-modal-title"> set by transformModalTitle(). script.js sets aria-label on this
     * element; aria-labelledby takes precedence per the ARIA spec.
     */
    function fixModalLabelledby() {
        var prefCenter = document.querySelector( '.faz-preference-center' );
        if ( ! prefCenter ) return;
        prefCenter.setAttribute( 'aria-labelledby', 'faz-modal-title' );
    }

    /**
     * Set a state-aware aria-label on each category toggle checkbox.
     * Labels reflect whether the category is currently enabled or disabled so
     * screen reader users know what will happen when they activate the switch.
     * Re-syncs on every change event.
     */
    function initCheckboxAriaLabels() {
        // Read once per banner instance: the labels belong to the language
        // this DOM was rendered in. A language swap that is not applied (the
        // visitor answered while it was in flight) still updates the store,
        // and reading it on every change would put that language into an
        // interface that never switched.
        var templates = checkboxLabelTemplates( currentBanner );
        var accordions = document.querySelectorAll( '.faz-accordion' );
        accordions.forEach( function ( accordion ) {
            var button   = accordion.querySelector( '[data-faz-tag="detail-category-title"]' );
            var checkbox = accordion.querySelector( '[data-faz-tag="detail-category-toggle"] input[type="checkbox"], [data-faz-tag="detail-category-preview-toggle"] input[type="checkbox"]' );
            if ( ! button || ! checkbox ) return;

            syncCheckboxAriaLabel( button, checkbox, templates );

            // Update the label whenever the checkbox state changes.
            checkbox.addEventListener( 'change', function () {
                syncCheckboxAriaLabel( button, checkbox, templates );
            } );
        } );
    }

    /**
     * The enabled/disabled label templates for the banner being initialised.
     * The banner store's strings first: a client-side language swap (browser
     * or page language, #424) replaces them before it renders the swapped
     * banner, while fazA11yConfig stays in the server's language.
     */
    function checkboxLabelTemplates( banner ) {
        var config = window.fazA11yConfig || {};
        // The templates script.js stored on the banner when it rendered it
        // first: a11y.js can run after a swap that changed the store but not
        // this banner. The store is the fallback for a script.js that does
        // not store them.
        var own    = banner && banner._fazA11yLabels ? banner._fazA11yLabels : null;
        var store  = own ? { a11y_checkbox_enabled: own.enabled, a11y_checkbox_disabled: own.disabled }
            : ( window._fazConfig && window._fazConfig._i18n ? window._fazConfig._i18n : {} );
        return {
            enabled:  store.a11y_checkbox_enabled  || config.checkboxEnabled  || '{name} enabled, disable {name}',
            disabled: store.a11y_checkbox_disabled || config.checkboxDisabled || '{name} disabled, enable {name}'
        };
    }

    /**
     * Update a single checkbox's aria-label based on its current checked state.
     * Uses the translatable LABEL_ENABLED / LABEL_DISABLED templates from fazA11yConfig.
     */
    function syncCheckboxAriaLabel( button, checkbox, templates ) {
        var name     = ( button.getAttribute( 'aria-label' ) || button.textContent || '' ).trim();
        var template = checkbox.checked ? templates.enabled : templates.disabled;
        checkbox.setAttribute( 'aria-label', template.replace( /\{name\}/g, name ) );
    }

    /**
     * Set aria-controls="faz-desc-content" on the show/hide description button.
     * The id "faz-desc-content" is added to the wrapper by addDescriptionWrapperId().
     * A MutationObserver re-applies the attribute when the plugin swaps between
     * the "show more" and "show less" button variants.
     */
    function initShowHideAriaControls() {
        var wrapper = document.querySelector('[data-faz-tag="detail-description"], [data-faz-tag="optout-description"]' );
        if ( ! wrapper ) return;

        function applyAriaControls() {
            var btn = wrapper.querySelector(
				'[data-faz-tag="show-desc-button"], [data-faz-tag="hide-desc-button"], [data-faz-tag="optout-show-desc-button"], [data-faz-tag="optout-hide-desc-button"]'
			);
            if ( btn ) btn.setAttribute( 'aria-controls', 'faz-desc-content' );
        }

        applyAriaControls();

        // This observer belongs to the current description wrapper. If a
        // language swap replaces the banner, observeBannerReplacements() runs
        // init() for the new wrapper and its old detached observer becomes inert.
        new MutationObserver( applyAriaControls ).observe( wrapper, { childList: true, subtree: true } );
    }

    /**
     * Re-apply the enhancements when script.js replaces the top-level banner.
     *
     * Browser-language detection renders the server-default banner first, then
     * asynchronously inserts a localized replacement and removes the original.
     * fazcookie_banner_loaded is intentionally emitted only once, so listening
     * to that event alone leaves the replacement with its template <p>/<span>
     * headings and without the runtime ARIA attributes.
     *
     * The renderer inserts top-level nodes directly under <body>; observing only
     * that child list avoids a page-wide subtree observer. Comparing node
     * identity also makes unrelated body mutations and batched insert/remove
     * records no-ops.
     */
    function observeBannerReplacements() {
        var root = document.body || document.documentElement;
        if ( ! root ) return;

        new MutationObserver( function () {
            var banner = document.querySelector( '.faz-consent-container' );
            if ( banner && banner !== currentBanner ) {
                init();
            }
        } ).observe( root, { childList: true } );
    }

    // Track replacements before resolving the initial-load ordering, so a
    // localized banner cannot slip through between the initial init() and the
    // observer registration.
    observeBannerReplacements();

    // fazcookie_banner_loaded is dispatched once by script.js. Normally this
    // listener is registered before DOMContentLoaded; the recorded state is a
    // fallback for script optimizers or alternate loading paths that execute
    // a11y.js after the one-shot event has already fired.
    if ( window._fazBannerLoaded ) {
        init();
    } else {
        document.addEventListener( 'fazcookie_banner_loaded', init, { once: true } );
    }
} )();
