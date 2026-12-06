/**
 * Avro GSAP Motion - builder UI.
 *
 * Renders the Motion panel inside the "GSAP Motion" control group (Content
 * tab) that PHP registers on every element (an info control whose HTML is
 * the mount point).
 * The tab edits ONE setting per element (settings.avro_motion) by writing
 * to Bricks' reactive Vue state, so undo/redo, unsaved-changes tracking,
 * copy/paste of elements, templates and saving all work natively.
 *
 * Previews run in the canvas iframe through AvroMotion.preview() and are
 * always reverted, so the canvas keeps showing the static layout.
 */
(function () {
	'use strict';

	var B = window.AvroMotionBuilder || {};
	var KEY = B.setting || 'avro_motion';
	var ENGINE = window.AvroMotion;
	var STORE = 'avroMotionUI';

	/* ================================================================== */
	/* Bricks bridge                                                       */
	/* ================================================================== */

	function globals() {
		var root = document.querySelector('.brx-body');
		var app = root && root.__vue_app__;
		return app && app.config && app.config.globalProperties;
	}

	function bState() {
		var g = globals();
		return g && g.$_state;
	}

	function activeElement() {
		var s = bState();
		return s && s.activeElement ? s.activeElement : null;
	}

	function canvasWin() {
		var f = document.getElementById('bricks-builder-iframe');
		return f && f.contentWindow;
	}

	function canvasEl(id) {
		var w = canvasWin();

		if (!w || !w.document || !id) {
			return null;
		}

		return w.document.querySelector('[data-id="' + id + '"]') || w.document.getElementById('brxe-' + id);
	}

	/** All page elements (content + header + footer areas). */
	function allElements() {
		var s = bState() || {};
		var out = [];

		['header', 'content', 'footer'].forEach(function (area) {
			if (Array.isArray(s[area])) {
				out = out.concat(s[area]);
			}
		});

		return out;
	}

	function elementLabel(el) {
		var defs = (window.bricksData && window.bricksData.elements) || {};
		return el.label || (defs[el.name] && defs[el.name].label) || el.name || el.id;
	}

	function elementSelector(el) {
		var cssId = el.settings && el.settings._cssId;
		return cssId ? '#' + cssId : '#brxe-' + el.id;
	}

	/** Descendants of an element id, depth-first with depth for indentation. */
	function descendants(id) {
		var list = allElements();
		var byId = {};
		var out = [];

		list.forEach(function (el) {
			byId[el.id] = el;
		});

		(function walk(parentId, depth) {
			var parent = byId[parentId];
			(parent && parent.children ? parent.children : []).forEach(function (childId) {
				var child = byId[childId];
				if (child) {
					out.push({ el: child, depth: depth });
					walk(childId, depth + 1);
				}
			});
		})(id, 0);

		return out;
	}

	/* ================================================================== */
	/* Config model                                                        */
	/* ================================================================== */

	function clone(o) {
		return o === undefined ? undefined : JSON.parse(JSON.stringify(o));
	}

	function defaults() {
		return {
			v: 2,
			on: true,
			preset: '',
			method: 'fromTo',
			from: [{ p: 'opacity', v: '0' }, { p: 'y', v: '40' }],
			to: [{ p: 'opacity', v: '1' }, { p: 'y', v: '0' }],
			duration: 0.8,
			delay: 0,
			ease: 'power3.out',
			target: { type: 'self', selector: '', scope: 'inside' },
			split: { on: false, type: 'lines', mask: true },
			trigger: 'scroll',
			scroll: { el: 'self', selector: '', start: 'top 85%', end: '', scrub: false, smooth: 0.5, pin: false, pinSpacing: true, markers: false, actions: 'play none none none', once: false },
			hover: { el: 'self', selector: '', mode: 'reverse' },
			click: { el: 'self', selector: '', mode: 'toggle' },
			stagger: { on: false, each: 0.1, from: 'start', grid: false, ease: '' },
			adv: { origin: '', repeat: 0, repeatDelay: 0, yoyo: false, clearProps: false, perspective: '', overwrite: '' },
			tl: { on: false, steps: [], mainAt: '0', repeat: 0, yoyo: false },
			resp: { off: [] }
		};
	}

	function normalize(raw) {
		var d = defaults();

		if (!raw || typeof raw !== 'object') {
			return d;
		}

		Object.keys(raw).forEach(function (k) {
			var v = raw[k];
			if (v && typeof v === 'object' && !Array.isArray(v) && d[k] && typeof d[k] === 'object' && !Array.isArray(d[k])) {
				for (var kk in v) {
					d[k][kk] = v[kk];
				}
			} else {
				d[k] = v;
			}
		});

		// Configs saved before 2.1 searched selectors inside, then page-wide.
		if (raw.target && typeof raw.target === 'object' && raw.target.scope === undefined) {
			d.target.scope = 'auto';
		}

		if (!Array.isArray(d.from)) {
			d.from = [];
		}
		if (!Array.isArray(d.to)) {
			d.to = [];
		}
		if (!Array.isArray(d.tl.steps)) {
			d.tl.steps = [];
		}
		if (!Array.isArray(d.resp.off)) {
			d.resp.off = [];
		}

		return d;
	}

	/** Mirror of the PHP sanitizer for previews (drop empty rows/sections). */
	function forEngine(cfg) {
		var c = clone(cfg);
		var clean = function (rows) {
			return (rows || []).filter(function (r) {
				return r && r.p && (String(r.v === undefined ? '' : r.v).trim() !== '' || r.p === 'text' || r.p === 'scrambleText');
			});
		};

		c.from = clean(c.from);
		c.to = clean(c.to);

		if (!c.split || !c.split.on) {
			delete c.split;
		}
		if (!c.stagger || !c.stagger.on) {
			delete c.stagger;
		}

		if (c.tl && c.tl.on) {
			c.tl.steps = (c.tl.steps || []).filter(function (s) {
				return !s.hidden;
			}).map(function (s) {
				s.from = clean(s.from);
				s.to = clean(s.to);
				return s;
			});
		} else {
			delete c.tl;
		}

		if (c.resp && c.resp.off && c.resp.off.length) {
			c.off = c.resp.off;
		}

		if (c.target && c.target.type === 'selector' && !c.target.selector) {
			c.target = { type: 'self' };
		}

		return c;
	}

	/* ================================================================== */
	/* Catalog: properties, eases, presets                                 */
	/* ================================================================== */

	var PROPS = [
		{ g: 'Transform', items: [
			['x', 'X (translate)', 'px'], ['y', 'Y (translate)', 'px'], ['xPercent', 'X percent', '%'], ['yPercent', 'Y percent', '%'],
			['z', 'Z (translate)', 'px'], ['scale', 'Scale', ''], ['scaleX', 'Scale X', ''], ['scaleY', 'Scale Y', ''],
			['rotation', 'Rotate', 'deg'], ['rotationX', 'Rotate X', 'deg'], ['rotationY', 'Rotate Y', 'deg'],
			['skewX', 'Skew X', 'deg'], ['skewY', 'Skew Y', 'deg']
		] },
		{ g: 'Appearance', items: [
			['opacity', 'Opacity', ''], ['autoAlpha', 'Auto alpha (opacity + visibility)', ''], ['blur', 'Blur', 'px'],
			['filter', 'Filter (CSS)', 'text'], ['clipPath', 'Clip path', 'text'], ['backgroundColor', 'Background color', 'color'],
			['color', 'Text color', 'color'], ['borderColor', 'Border color', 'color'], ['borderRadius', 'Border radius', 'px'],
			['boxShadow', 'Box shadow', 'text']
		] },
		{ g: 'Size & type', items: [
			['width', 'Width', 'px'], ['height', 'Height', 'px'], ['padding', 'Padding', 'px'], ['margin', 'Margin', 'px'],
			['fontSize', 'Font size', 'px'], ['letterSpacing', 'Letter spacing', 'px'], ['lineHeight', 'Line height', '']
		] },
		{ g: 'Plugins & effects', items: [
			['text', 'Typewriter text (TextPlugin)', 'text'], ['scrambleText', 'Scramble text', 'text'],
			['drawSVG', 'Draw SVG stroke', 'text'], ['counter', 'Count number', ''],
			['scrollX', 'Horizontal scroll (track)', 'none'], ['marquee', 'Marquee (seconds / loop)', 's']
		] },
		{ g: 'Other', items: [['__custom', 'Custom property…', 'text']] }
	];

	var PROP_INDEX = {};
	PROPS.forEach(function (grp) {
		grp.items.forEach(function (it) {
			PROP_INDEX[it[0]] = { label: it[1], unit: it[2] };
		});
	});

	var UNITS = {
		px: ['px', '%', 'em', 'rem', 'vw', 'vh'],
		'%': ['%', 'px'],
		deg: ['deg', 'turn', 'rad'],
		s: ['s']
	};

	var PROP_HINTS = {
		text: 'Leave empty: types in the current text',
		scrambleText: 'Empty or {text}: scrambles the current text',
		drawSVG: 'e.g. 0% / 100% / 20% 80%',
		counter: 'Number to count from (From) or to (To)',
		clipPath: 'e.g. inset(0 100% 0 0)',
		filter: 'e.g. brightness(1.4) saturate(0)'
	};

	var EASES = [
		['none', 'Linear (none)'],
		['power1.out', 'power1.out'], ['power2.out', 'power2.out'], ['power3.out', 'power3.out'], ['power4.out', 'power4.out'],
		['power1.in', 'power1.in'], ['power2.in', 'power2.in'], ['power3.in', 'power3.in'], ['power4.in', 'power4.in'],
		['power1.inOut', 'power1.inOut'], ['power2.inOut', 'power2.inOut'], ['power3.inOut', 'power3.inOut'], ['power4.inOut', 'power4.inOut'],
		['sine.out', 'sine.out'], ['sine.in', 'sine.in'], ['sine.inOut', 'sine.inOut'],
		['expo.out', 'expo.out'], ['expo.in', 'expo.in'], ['expo.inOut', 'expo.inOut'],
		['circ.out', 'circ.out'], ['circ.in', 'circ.in'], ['circ.inOut', 'circ.inOut'],
		['back.out(1.7)', 'back.out(1.7)'], ['back.in(1.7)', 'back.in(1.7)'], ['back.inOut(1.7)', 'back.inOut(1.7)'],
		['elastic.out(1,0.4)', 'elastic.out(1, 0.4)'], ['elastic.in(1,0.4)', 'elastic.in(1, 0.4)'],
		['bounce.out', 'bounce.out'], ['bounce.in', 'bounce.in'], ['bounce.inOut', 'bounce.inOut'],
		['steps(6)', 'steps(6)'],
		['__custom', 'Custom (cubic-bezier / name)…']
	];

	var ICONS = {
		bolt: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
		dockBottom: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 14h18"/>',
		dockLeft: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
		arrowUp: '<path d="M12 19V5M5 12l7-7 7 7"/>',
		arrowDown: '<path d="M12 5v14M5 12l7 7 7-7"/>',
		arrowLeft: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
		arrowRight: '<path d="M5 12h14M12 5l7 7-7 7"/>',
		circle: '<circle cx="12" cy="12" r="8"/>',
		dashed: '<circle cx="12" cy="12" r="8" stroke-dasharray="3 3"/>',
		expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
		shrink: '<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>',
		rotate: '<path d="M20 12a8 8 0 1 1-3-6.2"/><path d="M20 4v4h-4"/>',
		flip: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M12 5v14"/>',
		clip: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M14 5v14" stroke-dasharray="2 2"/><path d="M4 5h10v14H4z" fill="currentColor" opacity=".35"/>',
		text: '<path d="M4 7V5h16v2M9 19h6M12 5v14"/>',
		type: '<path d="M5 18 10 6l5 12M7 14h6M17 10h3v8h-3z"/>',
		cursor: '<path d="M4 4l7 17 2.5-7.5L21 11z"/>',
		hash: '<path d="M5 9h14M5 15h14M10 4 8 20M16 4l-2 16"/>',
		scramble: '<path d="M4 6h4l8 12h4M4 18h4l2-3M14 9l2-3h4"/>',
		layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
		parallax: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 15l3-4 3 3 2-2 3 3"/>',
		horizontal: '<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>',
		pen: '<path d="M4 20s3-9 8-12 8-4 8-4-1 4-4 8-12 8-12 8z"/>',
		hover: '<path d="M9 11V5a2 2 0 0 1 4 0v6M13 10a2 2 0 0 1 4 0v3M9 11a2 2 0 0 0-4 0v3a7 7 0 0 0 14 0v-1"/>',
		click: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/>',
		scroll: '<rect x="7" y="3" width="10" height="18" rx="5"/><path d="M12 7v4"/>',
		load: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
		code: '<path d="m8 8-5 4 5 4M16 8l5 4-5 4M14 4l-4 16"/>',
		play: '<path d="M7 4v16l13-8z" fill="currentColor"/>',
		stop: '<rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor"/>',
		restart: '<path d="M4 12a8 8 0 1 0 2.3-5.6"/><path d="M4 4v5h5"/>',
		trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
		plus: '<path d="M12 5v14M5 12h14"/>',
		minus: '<path d="M5 12h14"/>',
		chevron: '<path d="m6 9 6 6 6-6"/>',
		eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
		eyeOff: '<path d="M3 3l18 18M10.6 6.1A10 10 0 0 1 12 6c6 0 10 6 10 6a17 17 0 0 1-3.2 3.7M6.6 6.6C3.9 8.4 2 12 2 12s4 7 10 7a9.6 9.6 0 0 0 5.4-1.6"/>',
		dots: '<circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/>',
		copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
		library: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/><path d="m3 17 9 5 9-5" opacity=".5"/>',
		upload: '<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>',
		device: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
		pulse: '<path d="M3 12h4l3-7 4 14 3-7h4"/>',
		float: '<path d="M12 4v10M8 10l4 4 4-4M6 20h12" />',
		spin: '<path d="M12 3a9 9 0 1 1-9 9"/><path d="M12 7a5 5 0 1 1-5 5"/>',
		marquee: '<path d="M3 8h18M3 16h18M7 12h10"/>',
		shake: '<path d="M7 5l-3 7 3 7M17 5l3 7-3 7M12 4v16"/>',
		wand: '<path d="m15 4 1 2 2 1-2 1-1 2-1-2-2-1 2-1zM4 20 14 10"/>',
		info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
		target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/>',
		clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
		stagger: '<rect x="3" y="14" width="4" height="6"/><rect x="10" y="9" width="4" height="11"/><rect x="17" y="4" width="4" height="16"/>',
		sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
		film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
		inspect: '<path d="M3 12h3l3-8 4 16 3-8h5"/>'
	};

	function icon(name, cls) {
		var span = document.createElement('span');
		span.className = 'am-icon' + (cls ? ' ' + cls : '');
		span.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[name] || '') + '</svg>';
		return span;
	}

	function rows(obj) {
		return Object.keys(obj).map(function (k) {
			return { p: k, v: String(obj[k]) };
		});
	}

	var ENTRANCE = { trigger: 'keep-entrance', adv: { repeat: 0, yoyo: false } };

	function P(id, label, cat, ico, def) {
		return { id: id, label: label, cat: cat, icon: ico, def: def };
	}

	var PRESETS = [
		// Entrance
		P('fadeUp', 'Fade Up', 'entrance', 'arrowUp', { method: 'fromTo', from: rows({ opacity: 0, y: 40 }), to: rows({ opacity: 1, y: 0 }), duration: 0.8, ease: 'power3.out' }),
		P('fadeIn', 'Fade In', 'entrance', 'circle', { method: 'fromTo', from: rows({ opacity: 0 }), to: rows({ opacity: 1 }), duration: 0.8, ease: 'power2.out' }),
		P('fadeDown', 'Fade Down', 'entrance', 'arrowDown', { method: 'fromTo', from: rows({ opacity: 0, y: -40 }), to: rows({ opacity: 1, y: 0 }), duration: 0.8, ease: 'power3.out' }),
		P('slideLeft', 'Slide Left', 'entrance', 'arrowLeft', { method: 'fromTo', from: rows({ opacity: 0, x: 80 }), to: rows({ opacity: 1, x: 0 }), duration: 0.9, ease: 'power3.out' }),
		P('slideRight', 'Slide Right', 'entrance', 'arrowRight', { method: 'fromTo', from: rows({ opacity: 0, x: -80 }), to: rows({ opacity: 1, x: 0 }), duration: 0.9, ease: 'power3.out' }),
		P('scaleIn', 'Scale In', 'entrance', 'expand', { method: 'fromTo', from: rows({ opacity: 0, scale: 0.85 }), to: rows({ opacity: 1, scale: 1 }), duration: 0.8, ease: 'power3.out' }),
		P('zoomOut', 'Zoom Out', 'entrance', 'shrink', { method: 'fromTo', from: rows({ opacity: 0, scale: 1.2 }), to: rows({ opacity: 1, scale: 1 }), duration: 1, ease: 'power3.out' }),
		P('rotateIn', 'Rotate In', 'entrance', 'rotate', { method: 'fromTo', from: rows({ opacity: 0, rotation: -12, scale: 0.9 }), to: rows({ opacity: 1, rotation: 0, scale: 1 }), duration: 0.9, ease: 'back.out(1.7)' }),
		P('flipIn', 'Flip In', 'entrance', 'flip', { method: 'fromTo', from: rows({ opacity: 0, rotationX: -80 }), to: rows({ opacity: 1, rotationX: 0 }), duration: 1, ease: 'power3.out', adv: { perspective: 800, origin: '50% 0%' } }),
		P('blurReveal', 'Blur Reveal', 'entrance', 'dashed', { method: 'fromTo', from: rows({ opacity: 0, blur: 12, y: 20 }), to: rows({ opacity: 1, blur: 0, y: 0 }), duration: 1, ease: 'power2.out' }),
		P('clipReveal', 'Clip Reveal', 'entrance', 'clip', { method: 'fromTo', from: [{ p: 'clipPath', v: 'inset(0% 100% 0% 0%)' }], to: [{ p: 'clipPath', v: 'inset(0% 0% 0% 0%)' }], duration: 1.1, ease: 'power4.inOut' }),
		P('clipUp', 'Clip Up', 'entrance', 'arrowUp', { method: 'fromTo', from: [{ p: 'clipPath', v: 'inset(100% 0% 0% 0%)' }], to: [{ p: 'clipPath', v: 'inset(0% 0% 0% 0%)' }], duration: 1.1, ease: 'power4.inOut' }),
		P('popIn', 'Pop In', 'entrance', 'expand', { method: 'fromTo', from: rows({ opacity: 0, scale: 0.4 }), to: rows({ opacity: 1, scale: 1 }), duration: 0.9, ease: 'elastic.out(1,0.5)' }),
		P('staggerUp', 'Stagger Children', 'entrance', 'stagger', { method: 'fromTo', from: rows({ opacity: 0, y: 40 }), to: rows({ opacity: 1, y: 0 }), duration: 0.7, ease: 'power3.out', target: { type: 'children' }, stagger: { on: true, each: 0.12, from: 'start' } }),

		// Text (SplitText / TextPlugin / ScrambleText)
		P('textReveal', 'Text Reveal', 'text', 'text', { method: 'fromTo', from: rows({ yPercent: 110 }), to: rows({ yPercent: 0 }), duration: 0.9, ease: 'power4.out', split: { on: true, type: 'lines', mask: true } }),
		P('charsUp', 'Chars Up', 'text', 'type', { method: 'fromTo', from: rows({ opacity: 0, y: 24 }), to: rows({ opacity: 1, y: 0 }), duration: 0.6, ease: 'power3.out', split: { on: true, type: 'chars', mask: false } }),
		P('wordsBlur', 'Words Blur', 'text', 'dashed', { method: 'fromTo', from: rows({ opacity: 0, blur: 8 }), to: rows({ opacity: 1, blur: 0 }), duration: 0.8, ease: 'power2.out', split: { on: true, type: 'words', mask: false } }),
		P('charsRotate', 'Chars 3D', 'text', 'rotate', { method: 'fromTo', from: rows({ opacity: 0, rotationX: -90, yPercent: 50 }), to: rows({ opacity: 1, rotationX: 0, yPercent: 0 }), duration: 0.8, ease: 'back.out(1.6)', split: { on: true, type: 'chars', mask: false }, adv: { perspective: 600, origin: '50% 100%' } }),
		P('typewriter', 'Typewriter', 'text', 'cursor', { method: 'from', from: [{ p: 'text', v: '' }], to: [], duration: 1.6, ease: 'none' }),
		P('scramble', 'Scramble', 'text', 'scramble', { method: 'to', from: [], to: [{ p: 'scrambleText', v: '{text}' }], duration: 1.4, ease: 'none' }),
		P('counter', 'Counter', 'text', 'hash', { method: 'from', from: [{ p: 'counter', v: '0' }], to: [], duration: 2, ease: 'power1.out' }),

		// Scroll (scrub)
		P('parallax', 'Parallax', 'scroll', 'parallax', { method: 'fromTo', from: rows({ y: -60 }), to: rows({ y: 60 }), ease: 'none', duration: 1, trigger: 'scroll', scroll: { scrub: true, smooth: 0.5, start: 'top bottom', end: 'bottom top', pin: false, el: 'self' } }),
		P('scrubFade', 'Scrub Fade', 'scroll', 'circle', { method: 'fromTo', from: rows({ opacity: 0.1, scale: 0.92 }), to: rows({ opacity: 1, scale: 1 }), ease: 'none', duration: 1, trigger: 'scroll', scroll: { scrub: true, smooth: 0.5, start: 'top 95%', end: 'top 45%', pin: false, el: 'self' } }),
		P('scrubText', 'Scrub Words', 'scroll', 'text', { method: 'fromTo', from: rows({ opacity: 0.15 }), to: rows({ opacity: 1 }), ease: 'none', duration: 1, split: { on: true, type: 'words', mask: false }, stagger: { on: true, each: 0.1, from: 'start' }, trigger: 'scroll', scroll: { scrub: true, smooth: 0.5, start: 'top 80%', end: 'bottom 40%', pin: false, el: 'self' } }),
		P('horizontal', 'Horizontal', 'scroll', 'horizontal', { method: 'to', from: [], to: [{ p: 'scrollX', v: 'auto' }], ease: 'none', duration: 1, trigger: 'scroll', scroll: { el: 'parent', scrub: true, smooth: 1, start: 'top top', end: '', pin: true } }),
		P('drawSvg', 'Draw SVG', 'scroll', 'pen', { method: 'fromTo', from: [{ p: 'drawSVG', v: '0%' }], to: [{ p: 'drawSVG', v: '100%' }], ease: 'none', duration: 1, trigger: 'scroll', scroll: { scrub: true, smooth: 0.5, start: 'top 80%', end: 'bottom 30%', pin: false, el: 'self' } }),
		P('scrollRotate', 'Scroll Rotate', 'scroll', 'rotate', { method: 'fromTo', from: rows({ rotation: 0 }), to: rows({ rotation: 360 }), ease: 'none', duration: 1, trigger: 'scroll', scroll: { scrub: true, smooth: 0.5, start: 'top bottom', end: 'bottom top', pin: false, el: 'self' } }),
		P('scrollScale', 'Zoom on Scroll', 'scroll', 'expand', { method: 'fromTo', from: rows({ scale: 0.8, borderRadius: 40 }), to: rows({ scale: 1, borderRadius: 0 }), ease: 'none', duration: 1, trigger: 'scroll', scroll: { scrub: true, smooth: 0.5, start: 'top bottom', end: 'top 20%', pin: false, el: 'self' } }),

		// Hover
		P('hoverGrow', 'Grow', 'hover', 'expand', { method: 'to', from: [], to: rows({ scale: 1.05 }), duration: 0.3, ease: 'power2.out', trigger: 'hover', hover: { mode: 'reverse' } }),
		P('hoverLift', 'Lift', 'hover', 'arrowUp', { method: 'to', from: [], to: [{ p: 'y', v: '-6' }, { p: 'boxShadow', v: '0px 16px 32px rgba(0,0,0,0.18)' }], duration: 0.3, ease: 'power2.out', trigger: 'hover', hover: { mode: 'reverse' } }),
		P('hoverTilt', 'Tilt', 'hover', 'rotate', { method: 'to', from: [], to: rows({ rotation: -3, scale: 1.03 }), duration: 0.35, ease: 'back.out(2)', trigger: 'hover', hover: { mode: 'reverse' } }),
		P('hoverShrink', 'Press', 'hover', 'shrink', { method: 'to', from: [], to: rows({ scale: 0.95 }), duration: 0.2, ease: 'power2.out', trigger: 'hover', hover: { mode: 'reverse' } }),
		P('hoverBright', 'Brighten', 'hover', 'wand', { method: 'to', from: [], to: [{ p: 'filter', v: 'brightness(1.2)' }], duration: 0.3, ease: 'power1.out', trigger: 'hover', hover: { mode: 'reverse' } }),
		P('hoverScramble', 'Scramble', 'hover', 'scramble', { method: 'to', from: [], to: [{ p: 'scrambleText', v: '{text}' }], duration: 0.6, ease: 'none', trigger: 'hover', hover: { mode: 'restart' } }),

		// Loop
		P('float', 'Float', 'loop', 'float', { method: 'to', from: [], to: rows({ y: -14 }), duration: 2, ease: 'sine.inOut', trigger: 'load', adv: { repeat: -1, yoyo: true } }),
		P('pulse', 'Pulse', 'loop', 'pulse', { method: 'to', from: [], to: rows({ scale: 1.06 }), duration: 0.9, ease: 'sine.inOut', trigger: 'load', adv: { repeat: -1, yoyo: true } }),
		P('spin', 'Spin', 'loop', 'spin', { method: 'to', from: [], to: rows({ rotation: 360 }), duration: 6, ease: 'none', trigger: 'load', adv: { repeat: -1, yoyo: false } }),
		P('bounce', 'Bounce', 'loop', 'arrowDown', { method: 'to', from: [], to: rows({ y: -20 }), duration: 0.5, ease: 'power1.out', trigger: 'load', adv: { repeat: -1, yoyo: true } }),
		P('wiggle', 'Wiggle', 'loop', 'shake', { method: 'fromTo', from: rows({ rotation: -4 }), to: rows({ rotation: 4 }), duration: 0.15, ease: 'sine.inOut', trigger: 'load', adv: { repeat: -1, yoyo: true } }),
		P('marquee', 'Marquee', 'loop', 'marquee', { method: 'to', from: [], to: [{ p: 'marquee', v: '20' }], duration: 1, ease: 'none', trigger: 'load', adv: { repeat: 0, yoyo: false } })
	];

	var CATS = [
		['entrance', 'Entrance'], ['text', 'Text'], ['scroll', 'Scroll'], ['hover', 'Hover'], ['loop', 'Loop'], ['recipes', 'Recipes'], ['mine', 'My Library']
	];

	/* ================================================================== */
	/* UI state                                                            */
	/* ================================================================== */

	var ui = loadUI();
	var cfg = null;
	var elId = null;
	var active = false;
	var mount = null;
	var previewHandle = null;
	var playhead = { time: 0, duration: 0 };
	var library = Array.isArray(B.library) ? B.library : [];
	var saveTimer = null;
	var autoTimer = null;
	var lastWritten = null;
	var liveMatchers = [];
	var CLS = B.classes || {};
	var classMap = CLS.map && !Array.isArray(CLS.map) ? CLS.map : {};
	var editClass = null; // global class id whose animation is being edited
	var inherited = null; // { id, name } of the class animating the selected element
	var classSaveTimer = null;
	// Targets the user switched to "CSS selector…": always show the text input.
	var freeTextTargets = typeof WeakSet === 'function' ? new WeakSet() : { has: function () { return false; }, add: function () {}, delete: function () {} };

	function loadUI() {
		var d = { open: { presets: true, type: true, from: true, to: true, timing: true, trigger: true, target: false, stagger: false, adv: false, tl: true, resp: false, inspect: false }, cat: 'entrance', auto: true, zoom: 1, step: -1, mode: 'simple', dock: true, dockH: 340, dockMin: false };
		try {
			var s = JSON.parse(localStorage.getItem(STORE) || '{}');
			for (var k in s) {
				d[k] = s[k];
			}
		} catch (e) { /* ignore */ }
		return d;
	}

	function saveUI() {
		try {
			localStorage.setItem(STORE, JSON.stringify(ui));
		} catch (e) { /* ignore */ }
	}

	/* ================================================================== */
	/* Persistence                                                         */
	/* ================================================================== */

	function readFromElement() {
		var el = activeElement();
		elId = el ? el.id : null;

		var raw = el && el.settings ? el.settings[KEY] : null;

		lastWritten = JSON.stringify(raw || null);

		cfg = raw && typeof raw === 'object' ? normalize(clone(raw)) : null;
		inherited = !cfg && el ? classAnimationFor(el) : null;
		ui.step = -1;
	}

	function writeToElement() {
		if (editClass) {
			if (cfg) {
				saveClassAnimation(editClass, cfg);
			}
			return;
		}

		var el = activeElement();

		if (!el || el.id !== elId) {
			// Selection already moved on: write to the element that was edited.
			el = elId ? allElements().filter(function (x) {
				return x && x.id === elId;
			})[0] : null;
			if (!el) {
				return;
			}
		}

		if (!el.settings || Array.isArray(el.settings)) {
			el.settings = {};
		}

		lastWritten = JSON.stringify(cfg || null);

		if (cfg) {
			el.settings[KEY] = clone(cfg);
		} else if (Object.prototype.hasOwnProperty.call(el.settings, KEY)) {
			delete el.settings[KEY];
		}

		updateTabIndicator();
	}

	/**
	 * Commit the working config to Bricks (debounced) and auto-preview.
	 *
	 * @param {boolean} rerender Re-render the panel (structural changes).
	 * @param {boolean} noPreview Skip auto preview.
	 */
	function commit(rerender, noPreview) {
		clearTimeout(saveTimer);
		saveTimer = setTimeout(writeToElement, rerender ? 0 : 250);

		if (rerender) {
			render();
		} else {
			refreshDerived();
		}

		if (ui.auto && !noPreview && cfg && cfg.on) {
			clearTimeout(autoTimer);
			autoTimer = setTimeout(function () {
				preview();
			}, 650);
		}
	}

	/* ================================================================== */
	/* Preview                                                             */
	/* ================================================================== */

	function stopPreview() {
		if (previewHandle) {
			previewHandle.revert();
			previewHandle = null;
		}
		setPlayhead(0, playhead.duration);
	}

	function preview(opts) {
		opts = opts || {};
		stopPreview();

		if (!cfg) {
			return null;
		}

		var blocked = previewBlocker();
		if (blocked) {
			toast(blocked);
			return null;
		}

		var w = canvasWin();
		var el = canvasEl(elId);

		if (!w || !w.AvroMotion) {
			toast('Canvas is still loading. Try again in a second.');
			return null;
		}

		if (!el) {
			toast('This element is not visible in the canvas.');
			return null;
		}

		try {
			previewHandle = w.AvroMotion.preview(el, forEngine(cfg), {
				hold: !!opts.hold,
				paused: !!opts.paused,
				onUpdate: function (t, d) {
					setPlayhead(t, d);
				},
				onComplete: function () {
					if (!opts.hold) {
						setTimeout(function () {
							setPlayhead(0, playhead.duration);
						}, 700);
					}
				}
			});
		} catch (e) {
			toast('Preview failed: ' + e.message);
			previewHandle = null;
		}

		if (previewHandle && previewHandle.tl) {
			setPlayhead(0, previewHandle.tl.duration());
		}

		return previewHandle;
	}

	function seek(time) {
		if (!previewHandle || previewHandle.reverted || !previewHandle.tl || !previewHandle.hold) {
			previewHandle = preview({ hold: true, paused: true });
			if (previewHandle) {
				previewHandle.hold = true;
			}
		}
		if (previewHandle && previewHandle.tl) {
			previewHandle.tl.pause();
			previewHandle.tl.seek(time);
			setPlayhead(time, previewHandle.tl.duration());
		}
	}

	function setPlayhead(t, d) {
		playhead.time = t || 0;
		playhead.duration = d || playhead.duration || 0;

		if (!mount) {
			return;
		}

		var label = mount.querySelector('.am-tl-time');
		if (label) {
			label.textContent = playhead.time.toFixed(2) + 's / ' + timelineSpan().toFixed(2) + 's';
		}

		var line = mount.querySelector('.am-tl-playhead');
		if (line) {
			line.style.left = (playhead.time * pxPerSec()) + 'px';
		}
	}

	/* ================================================================== */
	/* DOM helpers                                                         */
	/* ================================================================== */

	function h(tag, props) {
		var el = document.createElement(tag);
		props = props || {};

		Object.keys(props).forEach(function (k) {
			var v = props[k];
			if (v === undefined || v === null || v === false) {
				return;
			}
			if (k === 'class') {
				el.className = v;
			} else if (k === 'text') {
				el.textContent = v;
			} else if (k === 'on') {
				Object.keys(v).forEach(function (ev) {
					el.addEventListener(ev, v[ev]);
				});
			} else if (k === 'style') {
				el.setAttribute('style', v);
			} else if (k === 'value') {
				el.value = v;
			} else if (k === 'checked') {
				el.checked = !!v;
			} else {
				el.setAttribute(k, v === true ? '' : v);
			}
		});

		for (var i = 2; i < arguments.length; i++) {
			append(el, arguments[i]);
		}

		return el;
	}

	function append(parent, child) {
		if (child === null || child === undefined || child === false) {
			return;
		}
		if (Array.isArray(child)) {
			child.forEach(function (c) {
				append(parent, c);
			});
			return;
		}
		parent.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
	}

	function get(path) {
		var o = cfg;
		path.split('.').forEach(function (k) {
			o = o === undefined || o === null ? undefined : o[k];
		});
		return o;
	}

	function set(path, value) {
		var parts = path.split('.');
		var o = cfg;
		for (var i = 0; i < parts.length - 1; i++) {
			if (!o[parts[i]] || typeof o[parts[i]] !== 'object') {
				o[parts[i]] = {};
			}
			o = o[parts[i]];
		}
		o[parts[parts.length - 1]] = value;
	}

	function bindObj(obj, key) {
		return {
			get: function () {
				return obj[key];
			},
			set: function (v) {
				obj[key] = v;
			}
		};
	}

	function bindPath(path) {
		return {
			get: function () {
				return get(path);
			},
			set: function (v) {
				set(path, v);
			}
		};
	}

	function toNum(v) {
		var n = parseFloat(String(v).replace(',', '.'));
		return isNaN(n) ? '' : n;
	}

	/* ---------- inputs ---------- */

	function inputText(b, o) {
		o = o || {};
		var input = h('input', {
			type: 'text',
			class: 'am-input' + (o.mono ? ' am-mono' : ''),
			value: b.get() === undefined || b.get() === null ? '' : String(b.get()),
			placeholder: o.placeholder || '',
			spellcheck: 'false',
			on: {
				input: function () {
					b.set(o.number ? toNum(input.value) : input.value);
					commit(false);
				},
				change: function () {
					if (o.rerender) {
						commit(true, true);
					}
				}
			}
		});

		if (!o.unit) {
			return input;
		}

		return h('div', { class: 'am-input-wrap' }, input, h('span', { class: 'am-unit', text: o.unit }));
	}

	function inputNumber(b, o) {
		o = o || {};
		return inputText(b, { placeholder: o.placeholder, unit: o.unit, number: true, mono: true });
	}

	function select(options, b, o) {
		o = o || {};
		var sel = h('select', {
			class: 'am-select',
			on: {
				change: function () {
					b.set(sel.value);
					commit(o.rerender !== false);
				}
			}
		});

		options.forEach(function (opt) {
			if (opt.group) {
				var og = h('optgroup', { label: opt.group });
				opt.items.forEach(function (it) {
					og.appendChild(h('option', { value: it[0], text: it[1] }));
				});
				sel.appendChild(og);
			} else {
				sel.appendChild(h('option', { value: opt[0], text: opt[1] }));
			}
		});

		sel.value = b.get() === undefined ? '' : String(b.get());

		if (sel.value !== String(b.get()) && o.fallback !== undefined) {
			sel.value = o.fallback;
		}

		return sel;
	}

	function toggle(b, o) {
		o = o || {};
		var btn = h('button', {
			type: 'button',
			class: 'am-toggle' + (b.get() ? ' on' : ''),
			'aria-pressed': b.get() ? 'true' : 'false',
			title: o.title || '',
			on: {
				click: function (e) {
					e.stopPropagation();
					b.set(!b.get());
					commit(o.rerender !== false);
				}
			}
		}, h('span', { class: 'am-toggle-knob' }));

		return btn;
	}

	function segmented(options, b, o) {
		o = o || {};
		return h('div', { class: 'am-seg' + (o.small ? ' am-seg-sm' : '') }, options.map(function (opt) {
			return h('button', {
				type: 'button',
				class: 'am-seg-btn' + (String(b.get()) === String(opt[0]) ? ' active' : ''),
				title: opt[3] || '',
				on: {
					click: function () {
						b.set(opt[0]);
						commit(true);
					}
				}
			}, opt[2] ? icon(opt[2]) : null, h('span', { text: opt[1] }));
		}));
	}

	function field(label, control, o) {
		o = o || {};
		return h('label', { class: 'am-field' + (o.full ? ' am-full' : '') + (o.inline ? ' am-inline' : '') },
			h('span', { class: 'am-label', text: label, title: o.help || '' }),
			control
		);
	}

	function grid() {
		var g = h('div', { class: 'am-grid' });
		for (var i = 0; i < arguments.length; i++) {
			append(g, arguments[i]);
		}
		return g;
	}

	function btn(label, onClick, o) {
		o = o || {};
		return h('button', {
			type: 'button',
			class: 'am-btn' + (o.cls ? ' ' + o.cls : ''),
			title: o.title || '',
			on: { click: onClick }
		}, o.icon ? icon(o.icon) : null, label ? h('span', { text: label }) : null);
	}

	function note(text, cls) {
		return h('p', { class: 'am-note' + (cls ? ' ' + cls : '') }, text);
	}

	/**
	 * Collapsible section.
	 *
	 * @param {string}   id
	 * @param {string}   title
	 * @param {string}   ico
	 * @param {Function} body   Returns content nodes.
	 * @param {object}   o      { toggle: binding, badge }
	 */
	function section(id, title, ico, body, o) {
		o = o || {};
		var open = ui.open[id] !== false;
		var enabled = o.toggle ? !!o.toggle.get() : true;

		var flip = function () {
			ui.open[id] = !open;
			saveUI();
			render();
		};

		var head = h('div', {
			class: 'am-sec-head',
			role: 'button',
			tabindex: '0',
			'aria-expanded': open ? 'true' : 'false',
			on: {
				click: flip,
				keydown: function (e) {
					if (e.target === head && (e.key === 'Enter' || e.key === ' ')) {
						e.preventDefault();
						flip();
					}
				}
			}
		},
		icon(ico, 'am-sec-icon'),
		h('span', { class: 'am-sec-title', text: title }),
		o.badge ? h('span', { class: 'am-badge', text: o.badge }) : null,
		o.toggle ? toggle({
			get: o.toggle.get,
			set: function (v) {
				o.toggle.set(v);
				// Switching a section on opens it, so its settings are visible.
				if (v) {
					ui.open[id] = true;
					saveUI();
				}
			}
		}) : null,
		icon('chevron', 'am-chevron' + (open ? ' open' : ''))
		);

		var sec = h('section', { class: 'am-sec' + (open ? ' open' : '') + (enabled ? '' : ' am-disabled'), 'data-sec': id }, head);

		if (open) {
			sec.appendChild(h('div', { class: 'am-sec-body' }, body()));
		}

		return sec;
	}

	/* ================================================================== */
	/* Property rows editor                                                */
	/* ================================================================== */

	function propOptions() {
		return PROPS.map(function (grp) {
			return { group: grp.g, items: grp.items };
		});
	}

	function splitValue(v, units) {
		if (v === undefined || v === null || String(v) === '') {
			return { n: '', unit: units[0] };
		}
		var m = String(v === undefined ? '' : v).match(/^(-?\d*\.?\d+)([a-z%]*)$/i);
		if (!m) {
			return null;
		}
		var unit = m[2] || units[0];
		return { n: m[1], unit: units.indexOf(unit) > -1 ? unit : null };
	}

	function propRow(list, index, onChange) {
		var row = list[index];
		var known = PROP_INDEX[row.p] && row.p !== '__custom';
		var isCustom = row.c || (!known && row.p !== undefined && row.p !== '');
		var meta = known ? PROP_INDEX[row.p] : { unit: 'text' };
		var units = UNITS[meta.unit];

		var sel = select(propOptions(), {
			get: function () {
				return isCustom ? '__custom' : row.p;
			},
			set: function (v) {
				if (v === '__custom') {
					row.c = 1;
					row.p = '';
				} else {
					delete row.c;
					row.p = v;
				}
			}
		});
		sel.classList.add('am-prop-select');

		var valueCtl;

		if (meta.unit === 'none') {
			valueCtl = h('span', { class: 'am-auto', text: 'auto' });
			row.v = row.v || 'auto';
		} else if (units) {
			var parts = splitValue(row.v, units);

			if (parts && parts.unit) {
				var num = h('input', {
					type: 'text',
					class: 'am-input am-mono',
					value: parts.n,
					on: {
						input: function () {
							row.v = num.value === '' ? '' : num.value + (unitSel.value === units[0] ? '' : unitSel.value);
							onChange();
						}
					}
				});
				var unitSel = h('select', {
					class: 'am-unit-select',
					on: {
						change: function () {
							row.v = num.value === '' ? '' : num.value + (unitSel.value === units[0] ? '' : unitSel.value);
							onChange();
						}
					}
				}, units.map(function (u) {
					return h('option', { value: u, text: u });
				}));
				unitSel.value = parts.unit;
				valueCtl = h('div', { class: 'am-input-wrap am-has-unit' }, num, unitSel);
			} else {
				valueCtl = inputText(bindObj(row, 'v'), { mono: true, placeholder: '0' });
			}
		} else if (meta.unit === 'color') {
			var txt = inputText(bindObj(row, 'v'), { mono: true, placeholder: '#ffffff' });
			var picker = h('input', {
				type: 'color',
				class: 'am-color',
				value: /^#[0-9a-f]{6}$/i.test(row.v || '') ? row.v : '#ffffff',
				on: {
					input: function () {
						row.v = picker.value;
						txt.value = picker.value;
						onChange();
					}
				}
			});
			valueCtl = h('div', { class: 'am-input-wrap' }, txt, picker);
		} else {
			valueCtl = inputText(bindObj(row, 'v'), { mono: true, placeholder: PROP_HINTS[row.p] ? '' : 'value' });
		}

		var children = [
			sel,
			valueCtl,
			h('button', {
				type: 'button',
				class: 'am-icon-btn',
				title: 'Remove',
				on: {
					click: function () {
						list.splice(index, 1);
						commit(true);
					}
				}
			}, icon('trash'))
		];

		var wrap = h('div', { class: 'am-prop' + (isCustom ? ' am-prop-custom' : '') }, children);

		if (isCustom) {
			var name = h('input', {
				type: 'text',
				class: 'am-input am-mono am-prop-name',
				value: row.p || '',
				placeholder: 'property (e.g. letterSpacing, --my-var)',
				spellcheck: 'false',
				on: {
					input: function () {
						row.p = name.value.trim();
						onChange();
					}
				}
			});
			wrap.insertBefore(name, wrap.children[1]);
		}

		var hint = PROP_HINTS[row.p];

		return [wrap, hint ? h('div', { class: 'am-prop-hint', text: hint }) : null];
	}

	function propList(list) {
		var out = h('div', { class: 'am-props' });

		list.forEach(function (row, i) {
			append(out, propRow(list, i, function () {
				commit(false);
			}));
		});

		out.appendChild(h('button', {
			type: 'button',
			class: 'am-add',
			on: {
				click: function () {
					var used = list.map(function (r) {
						return r.p;
					});
					var next = ['opacity', 'y', 'x', 'scale', 'rotation'].filter(function (p) {
						return used.indexOf(p) < 0;
					})[0] || 'opacity';
					list.push({ p: next, v: next === 'opacity' || next === 'scale' ? '1' : '0' });
					commit(true);
				}
			}
		}, icon('plus'), h('span', { text: 'Add property' })));

		return out;
	}

	/* ================================================================== */
	/* Ease curve                                                          */
	/* ================================================================== */

	function easeFn(name) {
		var bez = String(name).match(/^cubic-bezier\(([^)]+)\)$/);

		if (bez) {
			var p = bez[1].split(',').map(parseFloat);
			if (p.length === 4 && p.every(function (n) { return !isNaN(n); })) {
				return { bezier: p };
			}
			return null;
		}

		if (window.gsap && window.gsap.parseEase) {
			try {
				var fn = window.gsap.parseEase(name);
				return fn ? { fn: fn } : null;
			} catch (e) {
				return null;
			}
		}

		return null;
	}

	function easeCurve(name) {
		var W = 100;
		var H = 36;
		var pad = 6;
		var e = easeFn(name);
		var pts = [];

		if (!e) {
			return h('div', { class: 'am-ease-curve am-empty' });
		}

		for (var i = 0; i <= 48; i++) {
			var t = i / 48;
			var x;
			var y;

			if (e.bezier) {
				var b = e.bezier;
				var mt = 1 - t;
				x = 3 * mt * mt * t * b[0] + 3 * mt * t * t * b[2] + t * t * t;
				y = 3 * mt * mt * t * b[1] + 3 * mt * t * t * b[3] + t * t * t;
			} else {
				x = t;
				y = e.fn(t);
			}

			pts.push((x * W).toFixed(1) + ',' + (H - pad - y * (H - pad * 2)).toFixed(1));
		}

		var wrap = h('div', { class: 'am-ease-curve' });
		wrap.innerHTML = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none"><line x1="0" y1="' + (H - pad) + '" x2="' + W + '" y2="' + (H - pad) + '" class="am-ease-base"/><polyline points="' + pts.join(' ') + '" class="am-ease-line"/></svg>';

		return wrap;
	}

	function easeControl(b) {
		var value = b.get() || 'power3.out';
		var known = EASES.some(function (e) {
			return e[0] === value;
		});
		var custom = !known || ui.customEase === elId;

		var sel = select(EASES, {
			get: function () {
				return custom ? '__custom' : value;
			},
			set: function (v) {
				if (v === '__custom') {
					ui.customEase = elId;
				} else {
					ui.customEase = null;
					b.set(v);
				}
			}
		});

		var nodes = [h('div', { class: 'am-ease-row' }, sel, easeCurve(value))];

		if (custom) {
			nodes.push(inputText(b, { mono: true, placeholder: 'cubic-bezier(0.65, 0, 0.35, 1) or expo.out', rerender: true }));
		}

		return h('div', { class: 'am-ease' }, nodes);
	}

	/* ================================================================== */
	/* Timeline maths (visual schedule)                                    */
	/* ================================================================== */

	/** Number of targets a tween would hit in the canvas (for stagger). */
	/**
	 * Where a selector matches in the canvas, resolved exactly like the
	 * engine: scope 'inside' | 'page' | 'auto' (inside first, then page).
	 *
	 * @return {{count: number, where: string, invalid: boolean, ready: boolean}}
	 */
	function selectorMatches(selector, scope) {
		var el = canvasEl(elId);
		var out = { count: 0, where: 'none', invalid: false, ready: !!el };

		selector = String(selector || '').trim();
		if (!el || !selector) {
			return out;
		}

		try {
			var doc = el.ownerDocument;
			var inside = scope === 'page' ? 0 : el.querySelectorAll(selector).length;
			if (inside || scope === 'inside') {
				out.count = inside;
				out.where = inside ? 'inside' : 'none';
			} else {
				out.count = doc.querySelectorAll(selector).length;
				out.where = out.count ? 'page' : 'none';
			}
		} catch (e) {
			out.invalid = true;
		}
		return out;
	}

	/** Live "N found" badge for a selector input; updates while typing. */
	function matchBadge(getSelector, getScope, o) {
		o = o || {};
		var badge = h('div', { class: 'am-match' });
		var update = function () {
			var m = selectorMatches(getSelector(), getScope());
			var text = '';
			var cls = '';
			if (!String(getSelector() || '').trim() || !m.ready) {
				badge.style.display = 'none';
				return;
			}
			badge.style.display = '';
			if (m.invalid) {
				text = 'Invalid selector';
				cls = 'bad';
			} else if (!m.count) {
				text = o.trigger ? '0 found: this element is used instead' : (getScope() === 'inside' ? '0 found inside this element' : '0 found: nothing will animate');
				cls = 'bad';
			} else if (o.trigger) {
				text = m.count === 1 ? 'Found' : m.count + ' found (the first one is used)';
				cls = m.count === 1 ? 'ok' : 'warn';
			} else if (m.where === 'page' && getScope() !== 'page') {
				text = 'None inside: ' + m.count + ' on the page will animate';
				cls = 'warn';
			} else {
				text = m.count + (m.count === 1 ? ' element' : ' elements') + ' found' + (m.where === 'page' ? ' on the page' : '');
				cls = 'ok';
			}
			badge.className = 'am-match am-match-' + cls;
			badge.textContent = text;
		};
		liveMatchers.push(update);
		update();
		return badge;
	}

	function canvasTargetCount(target, split) {
		var el = canvasEl(elId);
		if (!el) {
			return 1;
		}
		var t = target || { type: 'self' };
		var n = 1;
		if (t.type === 'children') {
			n = el.children.length;
		} else if (t.type === 'selector' && t.selector) {
			var m = selectorMatches(t.selector, t.scope || 'auto');
			n = m.invalid ? 1 : m.count;
		}
		if (split && split.on) {
			var text = (el.textContent || '').trim();
			n = split.type === 'chars' ? text.replace(/\s/g, '').length : split.type === 'words' ? text.split(/\s+/).length : Math.max(1, Math.round(el.offsetHeight / 30));
		}
		return Math.max(1, n);
	}

	function tlItems() {
		if (!cfg) {
			return [];
		}

		var items = [];
		var hasMain = cfg.from.length || cfg.to.length;

		if (hasMain) {
			var each = cfg.stagger.on ? Number(cfg.stagger.each) || 0 : cfg.split.on ? (cfg.split.type === 'chars' ? 0.025 : cfg.split.type === 'words' ? 0.06 : 0.12) : 0;
			var count = canvasTargetCount(cfg.target, cfg.split);
			var rep = Number(cfg.adv.repeat) || 0;
			var dur = (Number(cfg.duration) || 0) * (rep > 0 ? rep + 1 : 1);

			items.push({
				main: true,
				label: 'This element',
				at: cfg.tl.mainAt === '' ? '0' : cfg.tl.mainAt,
				delay: Number(cfg.delay) || 0,
				duration: dur + each * (count - 1),
				infinite: rep < 0,
				name: cfg.preset ? presetLabel(cfg.preset) : methodLabel(cfg.method)
			});
		}

		cfg.tl.steps.forEach(function (s, i) {
			var count = s.stagger ? canvasTargetCount(s.target) : 1;
			items.push({
				index: i,
				label: s.label || targetLabel(s.target),
				at: s.at === undefined ? '' : s.at,
				delay: 0,
				duration: (Number(s.duration) || 0) + (Number(s.stagger) || 0) * (count - 1),
				hidden: !!s.hidden,
				name: s.preset ? presetLabel(s.preset) : methodLabel(s.method)
			});
		});

		return schedule(items);
	}

	/** Resolve GSAP position parameters into start times. */
	function schedule(items) {
		var end = 0;
		var prevStart = 0;
		var prevEnd = 0;

		items.forEach(function (it) {
			var at = String(it.at === undefined ? '' : it.at).trim();
			var start;
			var m;

			if (at === '' || at === '>') {
				start = prevEnd;
			} else if (at === '<') {
				start = prevStart;
			} else if ((m = at.match(/^([<>])(-?\d*\.?\d+)$/))) {
				start = (m[1] === '<' ? prevStart : prevEnd) + parseFloat(m[2]);
			} else if ((m = at.match(/^([+-])=(\d*\.?\d+)$/))) {
				start = end + (m[1] === '+' ? 1 : -1) * parseFloat(m[2]);
			} else if (!isNaN(parseFloat(at))) {
				start = parseFloat(at);
			} else {
				start = prevEnd;
			}

			start = Math.max(0, start);
			it.start = start + (it.delay || 0);
			it.end = it.start + (it.infinite ? 2 : it.duration);

			if (!it.hidden) {
				prevStart = start;
				prevEnd = it.end;
				end = Math.max(end, it.end);
			}
		});

		return items;
	}

	function timelineSpan() {
		var items = tlItems();
		var max = 0;
		items.forEach(function (it) {
			max = Math.max(max, it.end || 0);
		});
		return Math.max(max, playhead.duration || 0);
	}

	function pxPerSec() {
		return 110 * (ui.zoom || 1);
	}

	function methodLabel(m) {
		return { from: 'From', to: 'To', fromTo: 'From To', set: 'Set' }[m] || m;
	}

	function presetLabel(id) {
		var p = PRESETS.filter(function (x) {
			return x.id === id;
		})[0];
		return p ? p.label : id;
	}

	function targetLabel(t) {
		t = t || {};
		if (t.type === 'children') {
			return 'Children';
		}
		if (t.type === 'selector' && t.selector) {
			var m = t.selector.match(/^#brxe-([a-z0-9]+)$/i);
			if (m) {
				var found = allElements().filter(function (e) {
					return e.id === m[1];
				})[0];
				if (found) {
					return elementLabel(found);
				}
			}
			return t.selector;
		}
		return 'This element';
	}

	/* ================================================================== */
	/* Presets                                                             */
	/* ================================================================== */

	function applyPreset(def, id) {
		if (!cfg) {
			cfg = defaults();
		}

		var d = clone(def);
		var keepTrigger = !d.trigger;
		var prev = PRESETS.filter(function (p) {
			return p.id === cfg.preset;
		})[0];

		// Undo what the previously applied preset changed (not user choices).
		if (prev && prev.def.target && !d.target) {
			cfg.target = { type: 'self', selector: '' };
			cfg.stagger.on = false;
		}
		if (prev && prev.def.scroll && !d.scroll) {
			var sd = defaults().scroll;
			sd.markers = cfg.scroll.markers;
			cfg.scroll = sd;
		}

		cfg.on = true;
		cfg.preset = id || '';
		cfg.method = d.method || cfg.method;
		cfg.from = d.from || [];
		cfg.to = d.to || [];
		cfg.duration = d.duration !== undefined ? d.duration : cfg.duration;
		cfg.ease = d.ease || cfg.ease;

		// Entrance-type presets keep the user's load/scroll trigger.
		if (keepTrigger) {
			if (cfg.trigger !== 'load' && cfg.trigger !== 'scroll') {
				cfg.trigger = 'scroll';
			}
			if (cfg.trigger === 'scroll') {
				cfg.scroll.scrub = false;
				cfg.scroll.pin = false;
			}
		} else {
			cfg.trigger = d.trigger;
		}

		['scroll', 'hover', 'click'].forEach(function (k) {
			if (d[k]) {
				for (var kk in d[k]) {
					cfg[k][kk] = d[k][kk];
				}
			}
		});

		cfg.split = { on: false, type: cfg.split.type || 'lines', mask: cfg.split.mask };
		if (d.split) {
			cfg.split = d.split;
		}

		if (d.target) {
			cfg.target = { type: d.target.type, selector: d.target.selector || '' };
		}

		if (d.stagger) {
			cfg.stagger = normalize({ stagger: d.stagger }).stagger;
		} else if (d.target === undefined && cfg.target.type === 'self') {
			cfg.stagger.on = false;
		}

		cfg.adv.repeat = d.adv && d.adv.repeat !== undefined ? d.adv.repeat : 0;
		cfg.adv.yoyo = d.adv && d.adv.yoyo !== undefined ? d.adv.yoyo : false;
		cfg.adv.perspective = d.adv && d.adv.perspective ? d.adv.perspective : '';
		cfg.adv.origin = d.adv && d.adv.origin ? d.adv.origin : '';

		commit(true, true);
		preview();
	}

	/* ================================================================== */
	/* Bricks Interactions: play this animation from another element       */
	/* ================================================================== */

	var LINK_METHODS = [['restart', 'Replay from the start'], ['play', 'Play'], ['toggle', 'Toggle (play / reverse)'], ['reverse', 'Reverse']];
	var LINK_TRIGGERS = [['click', 'Click'], ['mouseenter', 'Mouse enter (hover)'], ['enterView', 'Enter viewport']];

	function rid() {
		return Math.random().toString(36).slice(2, 8);
	}

	/** The DOM id the engine registers the element under. */
	function domId(el) {
		var cssId = el && el.settings && el.settings._cssId;
		return cssId ? String(cssId) : 'brxe-' + el.id;
	}

	/** Interactions on any element that control the given element's animation. */
	function linkedInteractions(target) {
		var want = domId(target);
		var out = [];
		allElements().forEach(function (el) {
			var list = el.settings && Array.isArray(el.settings._interactions) ? el.settings._interactions : [];
			list.forEach(function (it) {
				var m = it && it.action === 'javascript' && /^AvroMotion\.(play|restart|reverse|toggle|pause)$/.exec(it.jsFunction || '');
				var args = it && Array.isArray(it.jsFunctionArgs) ? it.jsFunctionArgs : [];
				if (m && args.some(function (a) {
					return a && a.jsFunctionArg === want;
				})) {
					out.push({ source: el, item: it, method: m[1] });
				}
			});
		});
		return out;
	}

	function removeLinked(link) {
		var list = link.source.settings._interactions || [];
		link.source.settings._interactions = list.filter(function (it) {
			return it !== link.item && it.id !== link.item.id;
		});
	}

	function linkedList() {
		var el = activeElement();
		var links = el ? linkedInteractions(el) : [];
		if (!links.length) {
			return null;
		}
		var trig = {};
		LINK_TRIGGERS.forEach(function (t) {
			trig[t[0]] = t[1].replace(/ \(.*\)$/, '').toLowerCase();
		});
		return h('div', { class: 'am-links' },
			h('small', { text: 'Played by Bricks Interactions' }),
			links.map(function (l) {
				return h('div', { class: 'am-link-row' },
					icon('click'),
					h('span', { text: elementLabel(l.source) + ': ' + (trig[l.item.trigger] || l.item.trigger) + ' → ' + l.method }),
					btn('', function () {
						removeLinked(l);
						render();
						toast('Interaction removed from ' + elementLabel(l.source));
					}, { icon: 'trash', title: 'Remove this interaction', cls: 'am-danger' })
				);
			})
		);
	}

	function linkFromElement() {
		var target = activeElement();
		if (!target || !cfg) {
			return toast('Create an animation first');
		}
		var all = allElements().filter(function (el) {
			return el.id !== target.id;
		});
		var isButton = function (el) {
			return /^(button|text-link|link|icon|image)$/.test(el.name || '');
		};
		var options = [
			{ group: 'Buttons & links', items: all.filter(isButton).map(function (el) {
				return [el.id, elementLabel(el)];
			}) },
			{ group: 'Other elements', items: all.filter(function (el) {
				return !isButton(el);
			}).map(function (el) {
				return [el.id, elementLabel(el)];
			}) }
		].filter(function (g) {
			return g.items.length;
		});
		if (!options.length) {
			return toast('No other elements on this page');
		}

		var choice = { source: options[0].items[0][0], trigger: 'click', method: 'restart', manual: cfg.trigger === 'load' || cfg.trigger === 'scroll' };
		var close = modal('Play from another element', [
			note('Adds a Bricks Interaction (JavaScript action) to the chosen element. You can see and edit it in that element\'s Interactions panel.'),
			field('Element', select(options, bindObj(choice, 'source'), { rerender: false }), { full: true }),
			grid(
				field('When', select(LINK_TRIGGERS, bindObj(choice, 'trigger'), { rerender: false })),
				field('Do', select(LINK_METHODS, bindObj(choice, 'method'), { rerender: false }))
			),
			cfg.trigger === 'load' || cfg.trigger === 'scroll' ? h('label', { class: 'am-check-row' },
				h('input', { type: 'checkbox', checked: true, on: { change: function (e) {
					choice.manual = e.target.checked;
				} } }),
				h('span', { text: 'Don\'t play by itself (set this animation\'s trigger to JS)' })
			) : null
		], function () {
			return [btn('Add interaction', function () {
				var source = allElements().filter(function (el) {
					return el.id === choice.source;
				})[0];
				if (!source) {
					return;
				}
				if (!source.settings || Array.isArray(source.settings)) {
					source.settings = {};
				}
				var item = {
					id: rid(),
					trigger: choice.trigger,
					action: 'javascript',
					target: 'self',
					jsFunction: 'AvroMotion.' + choice.method,
					jsFunctionArgs: [{ id: rid(), jsFunctionArg: domId(target) }]
				};
				source.settings._interactions = (Array.isArray(source.settings._interactions) ? source.settings._interactions : []).concat([item]);
				if (choice.manual) {
					cfg.trigger = 'manual';
				}
				close();
				commit(true, true);
				toast(elementLabel(source) + ' now ' + (choice.method === 'restart' ? 'replays' : choice.method + 's') + ' this animation');
			}, { icon: 'plus', cls: 'am-btn-primary' })];
		});
	}

	/* ================================================================== */
	/* Preview context: device (builder breakpoint) and reduced motion     */
	/* ================================================================== */

	function runtimeData() {
		return B.runtime || {};
	}

	/** Builder's active breakpoint: { key, label }. */
	function currentBreakpoint() {
		var s = bState() || {};
		var b = s.breakpointActive;
		var key = typeof b === 'string' ? b : b && b.key ? b.key : '';
		var bps = runtimeData().bps || [];
		var found = bps.filter(function (x) {
			return x.key === key;
		})[0];
		if (!key && bps.length) {
			found = bps.slice().sort(function (a, z) {
				return z.width - a.width;
			})[0];
			key = found.key;
		}
		return { key: key || 'desktop', label: found ? found.label || found.key : 'Desktop' };
	}

	function offOnCurrentBreakpoint() {
		var bp = currentBreakpoint();
		return !!(cfg && cfg.resp && Array.isArray(cfg.resp.off) && cfg.resp.off.indexOf(bp.key) > -1);
	}

	/**
	 * What a preview should do in the current context.
	 *
	 * @return {string} '' to play, or a message explaining why it stays static.
	 */
	function previewBlocker() {
		if (offOnCurrentBreakpoint()) {
			return 'Off on ' + currentBreakpoint().label + ': this element stays static here (Advanced → Responsive).';
		}
		if (ui.reducedPreview && runtimeData().reducedMotion) {
			return 'Reduced motion: these visitors see the static layout, no animation.';
		}
		return '';
	}

	function previewBar() {
		var bp = currentBreakpoint();
		var off = offOnCurrentBreakpoint();
		var touch = cfg && cfg.trigger === 'hover';
		return h('div', { class: 'am-preview-bar' },
			h('span', { class: 'am-pv-label', text: 'Preview' }),
			h('span', { class: 'am-pv-chip' + (off ? ' is-off' : ''), title: 'Change the device with the Bricks breakpoint switcher' }, icon('device'), h('span', { text: bp.label + (off ? ' (off)' : '') })),
			h('button', {
				type: 'button',
				class: 'am-pv-chip am-pv-toggle' + (ui.reducedPreview ? ' active' : ''),
				title: 'Preview what visitors with "reduce motion" turned on see',
				on: {
					click: function () {
						ui.reducedPreview = !ui.reducedPreview;
						saveUI();
						render();
						if (ui.reducedPreview && !runtimeData().reducedMotion) {
							toast('Site setting "Respect reduced motion" is off: these visitors still see the animation.');
						}
					}
				}
			}, icon(ui.reducedPreview ? 'eyeOff' : 'eye'), h('span', { text: 'Reduced motion' })),
			touch ? h('small', { class: 'am-pv-note', text: 'On touch screens visitors tap to play / reverse hover animations.' }) : null
		);
	}

	/* ================================================================== */
	/* Checks: common mistakes, explained                                  */
	/* ================================================================== */

	var LAYOUT_FIX = {
		width: 'scaleX', height: 'scaleY', top: 'y', bottom: 'y', left: 'x', right: 'x',
		margin: 'x / y', marginTop: 'y', marginBottom: 'y', marginLeft: 'x', marginRight: 'x',
		padding: 'scale', paddingTop: 'y', paddingBottom: 'y', paddingLeft: 'x', paddingRight: 'x',
		fontSize: 'scale'
	};

	/** Every property row of the main tween and visible timeline steps. */
	function allPropRows(c) {
		var out = [];
		var push = function (list, where) {
			(list || []).forEach(function (r) {
				if (r && r.p) {
					out.push({ p: r.p, v: r.v, where: where });
				}
			});
		};
		push(c.from, 'from');
		push(c.to, 'to');
		if (c.tl && c.tl.on) {
			c.tl.steps.forEach(function (st) {
				if (st && !st.hidden) {
					push(st.from, 'step');
					push(st.to, 'step');
				}
			});
		}
		return out;
	}

	/** Nearest canvas ancestor that breaks position: fixed (and so pinning). */
	function pinBreakingAncestor(el) {
		var w = canvasWin();
		if (!w || !el) {
			return null;
		}
		for (var p = el.parentElement; p && p !== w.document.body && p !== w.document.documentElement; p = p.parentElement) {
			var cs = w.getComputedStyle(p);
			var reason = cs.transform !== 'none' ? 'transform' : cs.filter !== 'none' ? 'filter' : cs.perspective !== 'none' ? 'perspective' : /paint|layout|strict|content/.test(cs.contain || '') ? 'contain' : /transform|filter|perspective/.test(cs.willChange || '') ? 'will-change' : '';
			if (reason) {
				return { node: p, reason: reason };
			}
		}
		return null;
	}

	/**
	 * @return {Array<{level: string, text: string}>} level: warn | tip
	 */
	function runChecks(c) {
		var out = [];
		if (!c || !c.on) {
			return out;
		}

		// Layout properties: re-layout every frame.
		var seen = {};
		allPropRows(c).forEach(function (r) {
			var base = String(r.p);
			if (LAYOUT_FIX[base] && !seen[base]) {
				seen[base] = true;
				out.push({ level: 'tip', text: '"' + base + '" makes the browser re-layout the page on every frame (can stutter). For smooth motion use ' + LAYOUT_FIX[base] + ' instead.' });
			}
		});

		var scroll = c.trigger === 'scroll' ? c.scroll || {} : {};

		if (scroll.pin) {
			var canvasNode = canvasEl(elId);
			var pinNode = canvasNode;
			if (scroll.el === 'parent' && canvasNode) {
				pinNode = canvasNode.parentElement;
			} else if (scroll.el === 'selector' && scroll.selector && canvasNode) {
				try {
					pinNode = canvasNode.ownerDocument.querySelector(scroll.selector) || canvasNode;
				} catch (e) { /* invalid selector: reported by the match badge */ }
			}
			var bad = pinBreakingAncestor(pinNode);
			if (bad) {
				var label = bad.node.getAttribute('data-id') ? elementLabel(allElements().filter(function (x) {
					return x.id === bad.node.getAttribute('data-id');
				})[0] || { id: bad.node.getAttribute('data-id') }) : bad.node.tagName.toLowerCase();
				out.push({ level: 'warn', text: 'Pinning will not work here: the parent "' + label + '" has a CSS ' + bad.reason + '. Remove it, or pin a higher element.' });
			}

			var movesSelf = (!c.target || c.target.type === 'self') && (c.scroll.el || 'self') === 'self' && allPropRows(c).some(function (r) {
				return r.where !== 'step' && /^(x|y|xPercent|yPercent|top|left|scale|scaleX|scaleY)$/.test(r.p);
			});
			if (movesSelf) {
				out.push({ level: 'warn', text: 'This element is pinned and moves itself at the same time; they fight each other. Animate the elements inside it (Target) and keep the pinned one still.' });
			}
		}

		// Ends invisible on an entrance trigger.
		if ((c.trigger === 'load' || c.trigger === 'scroll') && !scroll.scrub && (c.method === 'to' || c.method === 'fromTo')) {
			var endsHidden = (c.to || []).some(function (r) {
				return r && (r.p === 'opacity' || r.p === 'autoAlpha') && String(r.v).trim() !== '' && Number(r.v) === 0;
			});
			var loops = c.adv && (c.adv.yoyo || c.adv.repeat);
			if (endsHidden && !loops) {
				out.push({ level: 'warn', text: 'This animation ends at opacity 0, so the element disappears and stays hidden. Swap From/To, or use "From" for entrances.' });
			}
		}

		// Very long one-off timings.
		var infinite = c.adv && c.adv.repeat < 0;
		var isLoop = infinite || allPropRows(c).some(function (r) {
			return r.p === 'marquee';
		});
		if (!scroll.scrub && !isLoop) {
			if (Number(c.duration) > 5) {
				out.push({ level: 'tip', text: 'Duration ' + c.duration + 's is long for a one-off animation. Most feel right between 0.4s and 1.2s.' });
			}
			if (Number(c.delay) > 3) {
				out.push({ level: 'tip', text: 'Delay ' + c.delay + 's: visitors may scroll past before it starts.' });
			}
		}

		return out;
	}

	function checksBox() {
		var box = h('div', { class: 'am-checks' });
		var fill = function () {
			var list = runChecks(cfg);
			box.innerHTML = '';
			box.style.display = list.length ? '' : 'none';
			list.forEach(function (item) {
				box.appendChild(h('div', { class: 'am-check am-check-' + item.level }, icon(item.level === 'warn' ? 'info' : 'wand'), h('span', { text: item.text })));
			});
		};
		liveMatchers.push(fill);
		fill();
		return box;
	}

	/* ================================================================== */
	/* Page overview: every animation on the page                          */
	/* ================================================================== */

	var TRIGGER_LABELS = { load: 'Load', scroll: 'Scroll', hover: 'Hover', click: 'Click', manual: 'JS' };

	function pageAnimations() {
		var out = [];
		allElements().forEach(function (el) {
			var st = el.settings && !Array.isArray(el.settings) ? el.settings : {};
			var own = st[KEY] && typeof st[KEY] === 'object' ? st[KEY] : null;
			var cls = own ? null : classAnimationFor(el);
			if (!own && !cls) {
				return;
			}
			var c = normalize(clone(own || classMap[cls.id]));
			out.push({ el: el, cfg: c, own: !!own, cls: cls, on: own ? !!own.on : true });
		});
		return out;
	}

	function selectElement(id) {
		var s = bState();
		if (!s) {
			return;
		}
		s.activeId = id;
		s.activePanel = 'element';
		s.scrollToElementId = id;
	}

	function previewOnCanvas(id, c) {
		var w = canvasWin();
		var el = canvasEl(id);
		if (!w || !w.AvroMotion || !el) {
			return toast('Element not visible in the canvas');
		}
		stopPreview();
		previewHandle = w.AvroMotion.preview(el, forEngine(c), {});
	}

	function pageOverview() {
		var query = '';
		var list = h('div', { class: 'am-ov-list' });
		var stats = h('div', { class: 'am-ov-stats' });
		var closeModal = null;

		var draw = function () {
			var all = pageAnimations();
			var q = query.toLowerCase();
			var rowsOut = all.filter(function (a) {
				var hay = [elementLabel(a.el), summarize(a.cfg), a.cls ? a.cls.name : '', a.cfg.preset ? presetLabel(a.cfg.preset) : '', TRIGGER_LABELS[a.cfg.trigger] || ''].join(' ');
				return !q || hay.toLowerCase().indexOf(q) > -1;
			});
			var off = all.filter(function (a) {
				return !a.on;
			}).length;
			var viaClass = all.filter(function (a) {
				return !a.own;
			}).length;

			stats.textContent = all.length + ' animation' + (all.length === 1 ? '' : 's') + (off ? ' · ' + off + ' off' : '') + (viaClass ? ' · ' + viaClass + ' from classes' : '');
			list.innerHTML = '';

			if (!rowsOut.length) {
				list.appendChild(note(all.length ? 'No match.' : 'No animations on this page yet.'));
				return;
			}

			rowsOut.forEach(function (a) {
				var id = a.el.id;
				list.appendChild(h('div', { class: 'am-ov-row' + (a.on ? '' : ' is-off') + (id === elId ? ' is-current' : ''), 'data-id': id },
					a.own ? h('button', {
						type: 'button',
						class: 'am-toggle' + (a.on ? ' on' : ''),
						'aria-pressed': a.on ? 'true' : 'false',
						title: a.on ? 'Turn off' : 'Turn on',
						on: {
							click: function () {
								// Only this row's element; reactive so Bricks tracks it (undo, unsaved).
								a.el.settings[KEY].on = !a.on;
								decorateStructure();
								draw();
							}
						}
					}, h('span', { class: 'am-toggle-knob' })) : h('span', { class: 'am-ov-class-dot', title: 'From class .' + a.cls.name }, icon('layers')),
					h('button', {
						type: 'button',
						class: 'am-ov-main',
						title: 'Select this element',
						on: {
							click: function () {
								selectElement(id);
								if (closeModal) {
									closeModal();
								}
							}
						}
					},
					h('strong', { text: elementLabel(a.el) }),
					h('small', { text: summarize(a.cfg) })
					),
					h('span', { class: 'am-badge', text: TRIGGER_LABELS[a.cfg.trigger] || a.cfg.trigger }),
					a.cls ? h('span', { class: 'am-badge am-ov-cls', text: '.' + a.cls.name }) : null,
					btn('', function () {
						previewOnCanvas(id, a.cfg);
					}, { icon: 'play', title: 'Preview in canvas' })
				));
			});
		};

		var search = h('input', {
			type: 'search',
			class: 'am-input',
			placeholder: 'Filter by name, property or class…',
			on: {
				input: function () {
					query = search.value;
					draw();
				}
			}
		});

		draw();
		closeModal = modal('Animations on this page', [h('div', { class: 'am-ov-top' }, stats, search), list]);
	}

	/* ================================================================== */
	/* Recipes: multi-element timelines built from the selected element    */
	/* ================================================================== */

	function selList(list) {
		return list.map(elementSelector).join(', ');
	}

	function recipeStep(label, list, from, to, o) {
		o = o || {};
		return {
			id: 's' + Math.random().toString(36).slice(2, 8),
			label: label,
			target: { type: 'selector', selector: selList(list), scope: 'inside' },
			method: 'fromTo',
			from: rows(from),
			to: rows(to),
			duration: o.duration || 0.6,
			ease: o.ease || 'power3.out',
			at: o.at === undefined ? '>' : String(o.at),
			stagger: list.length > 1 ? (o.stagger || 0.1) : 0
		};
	}

	/** Base config for a recipe: no main tween, timeline driven by scroll. */
	function recipeBase(steps, scroll) {
		var c = defaults();
		c.from = [];
		c.to = [];
		c.trigger = 'scroll';
		c.scroll = assignObj(c.scroll, scroll || { start: 'top 80%', actions: 'play none none reverse' });
		c.tl = { on: true, steps: steps, mainAt: '0', repeat: 0, yoyo: false };
		return c;
	}

	function assignObj(a, b) {
		for (var k in b) {
			a[k] = b[k];
		}
		return a;
	}

	var TYPE_GROUPS = {
		heading: /^(heading|post-title)$/,
		text: /^(text-basic|text|rich-text|post-excerpt)$/,
		button: /^(button|text-link)$/,
		media: /^(image|video|svg|icon|logo)$/
	};

	var RECIPES = [
		{
			id: 'sequence', label: 'Sequence children', icon: 'stagger',
			desc: 'Each child fades up after the previous one.',
			build: function (id) {
				var kids = descendants(id).filter(function (d) {
					return d.depth === 0;
				}).map(function (d) {
					return d.el;
				}).slice(0, 12);
				if (kids.length < 2) {
					return 'Needs 2+ child elements';
				}
				return recipeBase(kids.map(function (k, i) {
					return recipeStep(elementLabel(k), [k], { opacity: 0, y: 40 }, { opacity: 1, y: 0 }, { at: i ? '>' : '0' });
				}));
			}
		},
		{
			id: 'overlap', label: 'Overlap children', icon: 'layers',
			desc: 'Same, but each child starts 0.3s early. Smoother.',
			build: function (id) {
				var c = RECIPES[0].build(id);
				if (typeof c === 'string') {
					return c;
				}
				c.tl.steps.forEach(function (st, i) {
					st.at = i ? '-=0.3' : '0';
				});
				return c;
			}
		},
		{
			id: 'hero', label: 'Hero intro', icon: 'text',
			desc: 'Headings rise, then text, then buttons pop and images settle.',
			build: function (id) {
				var all = descendants(id).map(function (d) {
					return d.el;
				});
				var pick = function (re) {
					return all.filter(function (e) {
						return re.test(e.name || '');
					}).slice(0, 12);
				};
				var g = { heading: pick(TYPE_GROUPS.heading), text: pick(TYPE_GROUPS.text), button: pick(TYPE_GROUPS.button), media: pick(TYPE_GROUPS.media) };
				var steps = [];
				if (g.heading.length) {
					steps.push(recipeStep('Headings', g.heading, { opacity: 0, y: 60 }, { opacity: 1, y: 0 }, { duration: 0.9, ease: 'power4.out', at: '0', stagger: 0.12 }));
				}
				if (g.text.length) {
					steps.push(recipeStep('Text', g.text, { opacity: 0, y: 30 }, { opacity: 1, y: 0 }, { duration: 0.7, at: steps.length ? '-=0.5' : '0' }));
				}
				if (g.button.length) {
					steps.push(recipeStep('Buttons', g.button, { opacity: 0, scale: 0.8 }, { opacity: 1, scale: 1 }, { duration: 0.6, ease: 'back.out(1.8)', at: steps.length ? '-=0.3' : '0' }));
				}
				if (g.media.length) {
					steps.push(recipeStep('Images', g.media, { opacity: 0, scale: 1.1 }, { opacity: 1, scale: 1 }, { duration: 1, at: steps.length ? '<' : '0' }));
				}
				if (steps.length < 2) {
					return 'Needs at least two of: heading, text, button, image';
				}
				return recipeBase(steps, { start: 'top 85%', actions: 'play none none none' });
			}
		},
		{
			id: 'stack', label: 'Pinned card stack', icon: 'film',
			desc: 'Pins this section; its cards fly in one by one as you scroll.',
			build: function (id) {
				// The busiest container (self or inside) holds the cards.
				var cands = [{ el: (allElements().filter(function (e) {
					return e.id === id;
				})[0]) }].concat(descendants(id));
				var best = null;
				cands.forEach(function (d) {
					var n = d.el && d.el.children ? d.el.children.length : 0;
					if (n >= 2 && (!best || n > best.children.length)) {
						best = d.el;
					}
				});
				if (!best) {
					return 'Needs a container with 2+ cards inside';
				}
				var byId = {};
				allElements().forEach(function (e) {
					byId[e.id] = e;
				});
				var cards = best.children.map(function (cid) {
					return byId[cid];
				}).filter(Boolean).slice(0, 8);
				var steps = cards.map(function (card, i) {
					return recipeStep(elementLabel(card), [card], { opacity: 0, y: 140, rotation: i % 2 ? 6 : -6 }, { opacity: 1, y: 0, rotation: 0 }, { duration: 1, at: String(i), ease: 'power2.out' });
				});
				return recipeBase(steps, { start: 'top top', end: '+=' + (cards.length * 80) + '%', scrub: true, smooth: 0.6, pin: true, pinSpacing: true, actions: 'play none none none' });
			}
		}
	];

	function applyRecipe(r) {
		var built = r.build(elId);
		if (typeof built === 'string') {
			toast(built);
			return;
		}
		stopPreview();
		cfg = normalize(built);
		cfg.on = true;
		cfg.preset = 'recipe:' + r.id;
		commit(true, true);
		preview();
		toast(r.label + ' applied (' + cfg.tl.steps.length + ' timeline steps)');
	}

	function recipesGrid() {
		return h('div', { class: 'am-recipes' }, RECIPES.map(function (r) {
			var check = r.build(elId);
			var ok = typeof check !== 'string';
			return h('button', {
				type: 'button',
				class: 'am-recipe' + (cfg && cfg.preset === 'recipe:' + r.id ? ' active' : '') + (ok ? '' : ' is-disabled'),
				title: ok ? r.desc : check,
				disabled: ok ? undefined : true,
				on: {
					click: function () {
						applyRecipe(r);
					}
				}
			}, icon(r.icon), h('span', { class: 'am-recipe-text' },
				h('strong', { text: r.label }),
				h('small', { text: ok ? r.desc + ' (' + check.tl.steps.length + ' steps)' : check })
			));
		}));
	}

	/** Plain text of an element's content setting (for number detection). */
	function elementText(el) {
		var t = el && el.settings ? el.settings.text : '';
		return typeof t === 'string' ? t.replace(/<[^>]*>/g, '').trim() : '';
	}

	/**
	 * Presets that suit the selected element type, best first.
	 *
	 * @return {{label: string, ids: string[]}}
	 */
	function suggestions() {
		var el = activeElement();
		if (!el) {
			return { label: '', ids: [] };
		}
		var name = el.name || '';
		var kids = el.children ? el.children.length : 0;
		var text = elementText(el);
		var isNumber = /^[^\d]{0,3}\d[\d.,\s]*[^\d]{0,6}$/.test(text) && text.length <= 12;
		var ids;

		if (name === 'heading') {
			ids = ['textReveal', 'charsRotate', 'charsUp', 'wordsBlur', 'scramble'];
		} else if (/^(text-basic|text|rich-text|post-title|post-excerpt)$/.test(name)) {
			ids = isNumber ? ['counter', 'popIn', 'fadeUp', 'scaleIn'] : ['wordsBlur', 'textReveal', 'typewriter', 'fadeUp', 'blurReveal'];
		} else if (/^(image|video|svg|logo|image-gallery|carousel)$/.test(name)) {
			ids = ['clipReveal', 'clipUp', 'zoomOut', 'scrollScale', 'parallax'];
		} else if (name === 'icon' || name === 'icon-box') {
			ids = ['popIn', 'float', 'pulse', 'spin', 'rotateIn'];
		} else if (/^(button|text-link|link|nav-menu|nav-nested)$/.test(name)) {
			ids = ['hoverGrow', 'hoverLift', 'hoverTilt', 'pulse', 'fadeUp'];
		} else if (/^(section|container|block|div)$/.test(name)) {
			ids = kids >= 2 ? ['staggerUp', 'fadeUp', 'scrubFade', 'scaleIn', 'blurReveal'] : ['fadeUp', 'scaleIn', 'blurReveal', 'clipUp', 'scrubFade'];
		} else {
			ids = ['fadeUp', 'fadeIn', 'scaleIn', 'blurReveal', 'slideRight'];
		}

		var defs = (window.bricksData && window.bricksData.elements) || {};
		var typeLabel = (defs[name] && defs[name].label) || name;

		return { label: typeLabel, ids: ids.filter(function (id) {
			return PRESETS.some(function (p) {
				return p.id === id;
			});
		}) };
	}

	function presetButton(p, o) {
		o = o || {};
		return h('button', {
			type: 'button',
			class: 'am-preset' + (o.cls ? ' ' + o.cls : '') + (cfg && cfg.preset === p.id ? ' active' : ''),
			title: p.label,
			on: {
				click: function () {
					applyPreset(p.def, p.id);
				}
			}
		}, icon(p.icon), h('span', { text: p.label }));
	}

	function suggestedRow() {
		var sug = suggestions();
		if (!sug.ids.length) {
			return null;
		}
		var byId = {};
		PRESETS.forEach(function (p) {
			byId[p.id] = p;
		});
		return h('div', { class: 'am-suggest' },
			h('div', { class: 'am-suggest-head' }, icon('wand'), h('span', { text: 'Suggested for ' + sug.label })),
			h('div', { class: 'am-presets am-presets-suggest' }, sug.ids.map(function (id) {
				return presetButton(byId[id], { cls: 'am-preset-suggest' });
			}))
		);
	}

	function presetsSection() {
		var cat = ui.cat || 'entrance';
		var tabs = h('div', { class: 'am-cats' }, CATS.map(function (c) {
			return h('button', {
				type: 'button',
				class: 'am-cat' + (cat === c[0] ? ' active' : ''),
				on: {
					click: function () {
						ui.cat = c[0];
						saveUI();
						render();
					}
				}
			}, c[1]);
		}));

		var gridEl = h('div', { class: 'am-presets' });

		if (cat === 'recipes') {
			return [suggestedRow(), tabs, note('Builds a timeline on this element from the elements inside it. Replaces its current animation (undo with Ctrl/Cmd+Z).'), recipesGrid()];
		}

		if (cat === 'mine') {
			if (!library.length) {
				gridEl.appendChild(note('No saved animations yet. Use "Save to library" in the Inspector or the ⋯ menu.', 'am-span'));
			} else {
				gridEl.appendChild(h('button', { type: 'button', class: 'am-link am-span', on: { click: function () {
					manageLibrary();
				} } }, 'Manage library…'));
			}
			library.forEach(function (item) {
				gridEl.appendChild(h('button', {
					type: 'button',
					class: 'am-preset',
					title: item.name,
					on: {
						click: function () {
							cfg = normalize(clone(item.config));
							cfg.on = true;
							commit(true, true);
							preview();
						}
					}
				}, icon('library'), h('span', { text: item.name })));
			});
		} else {
			PRESETS.filter(function (p) {
				return p.cat === cat;
			}).forEach(function (p) {
				gridEl.appendChild(presetButton(p));
			});
		}

		return [suggestedRow(), tabs, gridEl];
	}

	/* ================================================================== */
	/* Sections                                                            */
	/* ================================================================== */

	function headerCard() {
		var on = cfg ? !!cfg.on : !!(inherited && !editClass);

		var bar = h('div', { class: 'am-header' + (on ? ' is-on' : '') },
			icon('bolt', 'am-brand'),
			h('strong', { class: 'am-title', text: 'GSAP Motion' }),
			toggle({
				get: function () {
					return on;
				},
				set: function (v) {
					if (!cfg && inherited && classMap[inherited.id]) {
						// Following a class: switching off = own copy turned off here.
						cfg = normalize(clone(classMap[inherited.id]));
						inherited = null;
					}
					if (!cfg) {
						cfg = defaults();
					}
					cfg.on = v;
				}
			}, { title: on ? 'Animation on (click to disable)' : 'Animation off (click to enable)' }),
			h('span', { class: 'am-flex' }),
			cfg ? h('button', {
				type: 'button',
				class: 'am-icon-btn am-play',
				title: 'Preview in canvas',
				on: {
					click: function () {
						preview();
					}
				}
			}, icon('play')) : null,
			dockButtons(),
			menuButton()
		);

		return [bar, cfg && !cfg.on ? note('Off: nothing is output on the frontend. Turn it on to edit the animation (its settings are kept).', 'am-warn') : null];
	}

	/** Header buttons that move the panel between the sidebar and the bottom dock. */
	function dockButtons() {
		var docked = isDocked();
		var out = [];

		if (docked) {
			var el = activeElement();
			if (el && !editClass) {
				out.push(h('span', { class: 'am-dock-el', title: 'Selected element', text: elementLabel(el) }));
			}
			out.push(h('button', {
				type: 'button',
				class: 'am-icon-btn am-dock-min' + (ui.dockMin ? ' is-min' : ''),
				title: ui.dockMin ? 'Expand panel' : 'Collapse panel',
				on: {
					click: function () {
						ui.dockMin = !ui.dockMin;
						saveUI();
						placeDock();
						render();
					}
				}
			}, icon('chevron')));
		}

		out.push(h('button', {
			type: 'button',
			class: 'am-icon-btn',
			title: docked ? 'Show in the sidebar' : 'Show in a bottom panel under the canvas',
			on: {
				click: function () {
					setDock(!docked);
				}
			}
		}, icon(docked ? 'dockLeft' : 'dockBottom')));

		return out;
	}

	function menuButton() {
		var wrap = h('div', { class: 'am-menu-wrap' });
		var menu = h('div', { class: 'am-menu' });

		var close = function () {
			wrap.classList.remove('open');
			document.removeEventListener('click', close, true);
		};

		var b = h('button', {
			type: 'button',
			class: 'am-icon-btn',
			title: 'More',
			on: {
				click: function (e) {
					e.stopPropagation();
					if (wrap.classList.contains('open')) {
						return close();
					}
					wrap.classList.add('open');
					// Fixed positioning: never clipped by the control group.
					var r = b.getBoundingClientRect();
					menu.style.top = (r.bottom + 4) + 'px';
					menu.style.left = Math.max(8, r.right - 200) + 'px';
					// Near the bottom of the window (bottom dock): open upwards.
					var mh = menu.offsetHeight;
					if (r.bottom + 4 + mh > window.innerHeight - 8) {
						menu.style.top = Math.max(8, r.top - 4 - mh) + 'px';
					}
					setTimeout(function () {
						document.addEventListener('click', close, true);
					}, 0);
				}
			}
		}, icon('dots'));

		var item = function (label, ico, fn, o) {
			o = o || {};
			return h('button', {
				type: 'button',
				class: 'am-menu-item' + (o.cls ? ' ' + o.cls : ''),
				on: {
					click: function (e) {
						e.stopPropagation();
						close();
						fn();
					}
				}
			}, icon(ico), h('span', { text: label }), o.check !== undefined ? h('span', { class: 'am-menu-check', text: o.check ? '✓' : '' }) : null);
		};

		var items = [
			item('All animations on this page…', 'inspect', pageOverview),
			h('div', { class: 'am-menu-sep' }),
			item('Auto preview on change', 'play', function () {
				ui.auto = !ui.auto;
				saveUI();
				toast('Auto preview ' + (ui.auto ? 'on' : 'off'));
			}, { check: !!ui.auto }),
			item('Stop preview', 'stop', stopPreview)
		];

		if (cfg) {
			items.push(
				h('div', { class: 'am-menu-sep' }),
				item('Copy animation', 'copy', copyAnimation),
				item('Paste animation', 'upload', pasteAnimation),
				item('Generate GSAP code', 'code', showCode),
				item('Export / Import JSON', 'upload', showExport),
				item('Save to library', 'library', saveToLibrary),
				!editClass ? item('Play from another element…', 'click', linkFromElement) : null,
				!editClass && CLS.canEdit && elementClassIds(activeElement()).length ? item('Share with class…', 'layers', shareWithClass) : null,
				editClass ? item('Remove class animation', 'trash', removeClassAnimation, { cls: 'am-danger' }) : null,
				h('div', { class: 'am-menu-sep' }),
				item('Remove animation', 'trash', function () {
					if (window.confirm('Remove the animation from this element?')) {
						stopPreview();
						cfg = null;
						commit(true, true);
					}
				}, { cls: 'am-danger' })
			);
		} else {
			items.push(item('Paste animation', 'upload', pasteAnimation), item('Export / Import JSON', 'upload', showExport));
		}

		append(menu, items);
		wrap.appendChild(b);
		wrap.appendChild(menu);

		return wrap;
	}

	function typeSection() {
		return section('type', 'Animation Type', 'sliders', function () {
			return [
				segmented([
					['from', 'From', null, 'Animate FROM these values to the element\'s current style'],
					['to', 'To', null, 'Animate from the current style TO these values'],
					['fromTo', 'From To', null, 'Define both start and end values'],
					['set', 'Set', null, 'Instantly set values (no tween)']
				], bindPath('method')),
				cfg.method === 'from' ? note('Animates from the values below to the element\'s own (Bricks) style.') : null,
				cfg.method === 'to' ? note('Animates from the element\'s own style to the values below.') : null
			];
		});
	}

	function fromSection() {
		if (cfg.method !== 'from' && cfg.method !== 'fromTo') {
			return null;
		}
		return section('from', 'From (initial state)', 'circle', function () {
			return propList(cfg.from);
		}, { badge: cfg.from.length ? String(cfg.from.length) : '' });
	}

	function toSection() {
		if (cfg.method === 'from') {
			return null;
		}
		return section('to', cfg.method === 'set' ? 'Values' : 'To (final state)', 'target', function () {
			return propList(cfg.to);
		}, { badge: cfg.to.length ? String(cfg.to.length) : '' });
	}

	function targetControl(t, o) {
		o = o || {};
		var opts = [['self', 'This element'], ['children', 'Direct children']];
		var desc = descendants(elId);

		var kids = desc.slice(0, 120).map(function (d) {
			return ['sel:' + elementSelector(d.el), new Array(d.depth + 1).join('  ') + '↳ ' + elementLabel(d.el)];
		});

		var options = [{ group: 'Target', items: opts.concat([['selector', 'CSS selector…']]) }];
		if (kids.length && o.elements !== false) {
			options.push({ group: 'Elements inside', items: kids });
		}

		var current = t.type === 'selector' ? (!freeTextTargets.has(t) && kids.some(function (k) {
			return k[0] === 'sel:' + t.selector;
		}) ? 'sel:' + t.selector : 'selector') : t.type;

		var sel = select(options, {
			get: function () {
				return current;
			},
			set: function (v) {
				if (v.indexOf('sel:') === 0) {
					freeTextTargets.delete(t);
					t.type = 'selector';
					t.selector = v.slice(4);
				} else {
					t.type = v;
					if (v === 'selector') {
						// Keep the picked element's selector, but edit it as text from now on.
						freeTextTargets.add(t);
						t.selector = t.selector || '';
					}
				}
			}
		});

		var nodes = [sel];

		if (current === 'selector') {
			nodes.push(inputText(bindObj(t, 'selector'), { mono: true, placeholder: '.card, h2, img', rerender: false }));
		}

		if (t.type === 'selector') {
			nodes.push(matchBadge(function () {
				return t.selector;
			}, function () {
				return t.scope || 'auto';
			}));
			nodes.push(field('Search in', select([
				['inside', 'Inside this element only'],
				['page', 'Whole page'],
				['auto', 'Inside first, then whole page (legacy)']
			], {
				get: function () {
					return t.scope || 'auto';
				},
				set: function (v) {
					t.scope = v;
				}
			}), { help: 'Where the selector is looked up. "Inside this element only" never animates matching elements elsewhere on the page.' }));
		}

		return h('div', { class: 'am-stack' }, nodes);
	}

	function targetSection() {
		return section('target', 'Target & Split Text', 'target', function () {
			return [
				field('Animate', targetControl(cfg.target), { full: true }),
				h('div', { class: 'am-subhead' }, h('span', { text: 'Split text (SplitText)' }), toggle(bindPath('split.on'))),
				cfg.split.on ? grid(
					field('Split into', select([['lines', 'Lines'], ['words', 'Words'], ['chars', 'Characters']], bindPath('split.type'))),
					field('Mask (reveal)', toggle(bindPath('split.mask')), { inline: true })
				) : note('Split a heading or paragraph into lines, words or characters and animate each piece (auto stagger).')
			];
		}, { badge: cfg.split.on ? cfg.split.type : (cfg.target.type !== 'self' ? targetLabel(cfg.target) : '') });
	}

	function timingSection() {
		return section('timing', 'Timing & Easing', 'clock', function () {
			return [
				grid(
					field('Duration', inputNumber(bindPath('duration'), { unit: 's', placeholder: '0.8' })),
					field('Delay', inputNumber(bindPath('delay'), { unit: 's', placeholder: '0' }))
				),
				field('Easing', easeControl(bindPath('ease')), { full: true })
			];
		});
	}

	function triggerElControl(obj) {
		var nodes = [select([['self', 'Self (this element)'], ['parent', 'Parent element'], ['selector', 'CSS selector…']], bindObj(obj, 'el'))];
		if (obj.el === 'selector') {
			nodes.push(inputText(bindObj(obj, 'selector'), { mono: true, placeholder: '#section-id' }));
			nodes.push(matchBadge(function () {
				return obj.selector;
			}, function () {
				return 'page';
			}, { trigger: true }));
		}
		return h('div', { class: 'am-stack' }, nodes);
	}

	var START_PRESETS = ['top bottom', 'top 90%', 'top 85%', 'top 75%', 'top center', 'top top', 'center center', 'bottom bottom'];
	var END_PRESETS = ['', 'bottom top', 'bottom center', 'bottom 20%', 'center center', 'top top', '+=100%', '+=200%', '+=500'];

	function comboInput(b, list, placeholder) {
		var id = 'am-dl-' + Math.random().toString(36).slice(2, 8);
		var input = inputText(b, { mono: true, placeholder: placeholder });
		var target = input.tagName === 'INPUT' ? input : input.querySelector('input');
		target.setAttribute('list', id);
		return h('div', {}, input, h('datalist', { id: id }, list.filter(Boolean).map(function (v) {
			return h('option', { value: v });
		})));
	}

	function triggerSection() {
		return section('trigger', 'Trigger', 'bolt', function () {
			var nodes = [segmented([
				['load', 'Load', 'load', 'Play when the page loads'],
				['scroll', 'Scroll', 'scroll', 'ScrollTrigger'],
				['hover', 'Hover', 'hover', 'Play on hover'],
				['click', 'Click', 'click', 'Play on click'],
				['manual', 'JS', 'code', 'Manual: AvroMotion.play(id)']
			], bindPath('trigger'), { small: true })];

			if (cfg.trigger === 'scroll') {
				var s = cfg.scroll;
				nodes.push(
					field('Trigger element', triggerElControl(s), { full: true }),
					grid(
						field('Start', comboInput(bindObj(s, 'start'), START_PRESETS, 'top 85%'), { help: 'element-edge viewport-edge' }),
						field('End', comboInput(bindObj(s, 'end'), END_PRESETS, 'auto'), { help: 'Used by scrub / pin / reverse actions' })
					),
					grid(
						field('Scrub (link to scroll)', toggle(bindObj(s, 'scrub')), { inline: true }),
						s.scrub ? field('Smoothing', inputNumber(bindObj(s, 'smooth'), { unit: 's', placeholder: '0' })) : field('Play once', toggle(bindObj(s, 'once')), { inline: true }),
						field('Pin element', toggle(bindObj(s, 'pin')), { inline: true }),
						field('Markers (debug)', toggle(bindObj(s, 'markers')), { inline: true })
					),
					s.pin ? field('Pin spacing', toggle(bindObj(s, 'pinSpacing')), { inline: true }) : null,
					!s.scrub ? field('Scroll behaviour', select([
						['play none none none', 'Play once on enter'],
						['play none none reverse', 'Play on enter, reverse when scrolling back up'],
						['play reverse play reverse', 'Play in view, reverse when leaving (both ways)'],
						['restart none none reverse', 'Restart every time it enters'],
						['play pause resume reset', 'Play / pause / resume / reset']
					], bindObj(s, 'actions'), { fallback: 'play none none none' }), { full: true }) : null,
					s.markers ? note('Markers are visible on the live page while enabled. Turn off before launch.', 'am-warn') : null,
					cfg.adv.repeat < 0 && s.scrub ? note('An infinite repeat cannot be scrubbed. Set Repeat to 0 in Advanced.', 'am-warn') : null
				);
			} else if (cfg.trigger === 'hover' || cfg.trigger === 'click') {
				var o = cfg[cfg.trigger];
				nodes.push(
					field(cfg.trigger === 'hover' ? 'Hover element' : 'Click element', triggerElControl(o), { full: true }),
					field('Behaviour', select(cfg.trigger === 'hover' ? [
						['reverse', 'Play on enter, reverse on leave'],
						['play', 'Play once on enter'],
						['restart', 'Restart on every enter']
					] : [
						['toggle', 'Toggle (play / reverse)'],
						['play', 'Play once'],
						['restart', 'Restart on every click']
					], bindObj(o, 'mode')), { full: true }),
					cfg.trigger === 'hover' && cfg.method === 'from' ? note('Tip: hover animations usually use "To".') : null
				);
			} else if (cfg.trigger === 'manual') {
				nodes.push(note('Not played automatically. Control it from a Bricks Interaction (JavaScript action) or custom code:'), h('pre', { class: 'am-code-inline', text: "AvroMotion.play('" + (elId ? 'brxe-' + elId : 'id') + "');\nAvroMotion.reverse('brxe-" + (elId || 'id') + "');" }));
			}

			return nodes;
		}, { badge: { load: 'Page load', scroll: cfg.scroll.scrub ? 'Scrub' : 'ScrollTrigger', hover: 'Hover', click: 'Click', manual: 'Manual' }[cfg.trigger] });
	}

	function staggerSection() {
		return section('stagger', 'Stagger (multiple elements)', 'stagger', function () {
			return [
				grid(
					field('Each', inputNumber(bindPath('stagger.each'), { unit: 's', placeholder: '0.1' })),
					field('From', select([['start', 'Start'], ['center', 'Center'], ['end', 'End'], ['edges', 'Edges'], ['random', 'Random']], bindPath('stagger.from'))),
					field('Grid (auto)', toggle(bindPath('stagger.grid')), { inline: true }),
					field('Ease', select([['', 'Default']].concat(EASES.slice(0, -1)), bindPath('stagger.ease')))
				),
				cfg.target.type === 'self' && !cfg.split.on ? note('Stagger needs several targets: set Target to "Direct children", a selector, or enable Split text.', 'am-warn') : null
			];
		}, { toggle: bindPath('stagger.on') });
	}

	function advancedSection() {
		return section('adv', 'Advanced', 'sliders', function () {
			return grid(
				field('Transform origin', comboInput(bindPath('adv.origin'), ['50% 50%', 'left top', 'center top', 'right top', 'left center', 'right center', 'left bottom', 'center bottom', 'right bottom'], '50% 50%')),
				field('Perspective', inputNumber(bindPath('adv.perspective'), { unit: 'px', placeholder: 'none' })),
				field('Repeat', inputNumber(bindPath('adv.repeat'), { placeholder: '0 (-1 = ∞)' })),
				field('Repeat delay', inputNumber(bindPath('adv.repeatDelay'), { unit: 's', placeholder: '0' })),
				field('Yoyo', toggle(bindPath('adv.yoyo')), { inline: true }),
				field('Clear props', toggle(bindPath('adv.clearProps')), { inline: true, help: 'Remove inline styles after the animation completes' }),
				field('Overwrite', select([['', 'Default (false)'], ['auto', 'Auto'], ['true', 'True']], bindPath('adv.overwrite')))
			);
		});
	}

	/* ---------- Timeline ---------- */

	function newStep() {
		var kids = descendants(elId);
		var used = cfg.tl.steps.map(function (s) {
			return s.target && s.target.selector;
		});
		var next = kids.filter(function (d) {
			return d.depth === 0 && used.indexOf(elementSelector(d.el)) < 0;
		})[0];

		return {
			id: 's' + Date.now().toString(36),
			label: next ? elementLabel(next.el) : '',
			target: next ? { type: 'selector', selector: elementSelector(next.el), scope: 'inside' } : { type: 'self', scope: 'inside' },
			method: 'fromTo',
			from: rows({ opacity: 0, y: 30 }),
			to: rows({ opacity: 1, y: 0 }),
			duration: 0.6,
			ease: 'power3.out',
			at: cfg.tl.steps.length || cfg.from.length || cfg.to.length ? '-=0.3' : '0',
			stagger: 0,
			preset: 'fadeUp'
		};
	}

	function timelineVisual() {
		var items = tlItems();
		var span = Math.max(1, Math.ceil(timelineSpan() * 2) / 2);
		var pps = pxPerSec();
		var widthPx = span * pps;

		var ruler = h('div', { class: 'am-tl-ruler', style: 'width:' + widthPx + 'px' });
		var step = pps < 80 ? 1 : 0.5;
		for (var t = 0; t <= span + 0.0001; t += step) {
			ruler.appendChild(h('span', { class: 'am-tl-tick', style: 'left:' + (t * pps) + 'px', text: t.toFixed(1) + 's' }));
		}

		ruler.addEventListener('pointerdown', function (e) {
			var rect = ruler.getBoundingClientRect();
			var move = function (ev) {
				seek(Math.max(0, (ev.clientX - rect.left) / pps));
			};
			move(e);
			window.addEventListener('pointermove', move);
			window.addEventListener('pointerup', function up() {
				window.removeEventListener('pointermove', move);
				window.removeEventListener('pointerup', up);
			});
		});

		var labels = h('div', { class: 'am-tl-labels' }, h('div', { class: 'am-tl-label am-tl-label-head' }));
		var tracks = h('div', { class: 'am-tl-tracks', style: 'width:' + widthPx + 'px' }, ruler);

		items.forEach(function (it, rowIdx) {
			var selected = it.main ? ui.step === -1 : ui.step === it.index;

			labels.appendChild(h('div', {
				class: 'am-tl-label' + (selected ? ' selected' : '') + (it.hidden ? ' muted' : ''),
				on: {
					click: function () {
						ui.step = it.main ? -1 : it.index;
						render();
					}
				}
			},
			h('span', { class: 'am-tl-name', text: it.label, title: it.label }),
			it.main ? null : h('button', {
				type: 'button',
				class: 'am-icon-btn',
				title: it.hidden ? 'Show step' : 'Hide step',
				on: {
					click: function (e) {
						e.stopPropagation();
						var s = cfg.tl.steps[it.index];
						s.hidden = !s.hidden;
						commit(true);
					}
				}
			}, icon(it.hidden ? 'eyeOff' : 'eye')),
			it.main ? null : h('button', {
				type: 'button',
				class: 'am-icon-btn am-tl-del',
				title: 'Delete step',
				on: {
					click: function (e) {
						e.stopPropagation();
						deleteStep(it.index);
					}
				}
			}, icon('trash'))
			));

			var bar = h('div', {
				class: 'am-tl-bar c' + (rowIdx % 5) + (selected ? ' selected' : '') + (it.hidden ? ' muted' : '') + (it.infinite ? ' infinite' : ''),
				style: 'left:' + (it.start * pps) + 'px;width:' + Math.max(8, (it.end - it.start) * pps) + 'px',
				title: it.name + ' · ' + it.start.toFixed(2) + 's → ' + it.end.toFixed(2) + 's'
			}, h('span', { text: it.name + ' (' + (it.end - it.start).toFixed(1) + 's)' }), h('i', { class: 'am-tl-resize' }));

			dragBar(bar, it, pps);

			tracks.appendChild(h('div', { class: 'am-tl-track' }, bar));
		});

		tracks.appendChild(h('div', { class: 'am-tl-playhead', style: 'left:' + (playhead.time * pps) + 'px' }));

		return h('div', { class: 'am-tl-view' }, labels, h('div', { class: 'am-tl-scroll' }, tracks));
	}

	function dragBar(bar, it, pps) {
		bar.addEventListener('pointerdown', function (e) {
			e.preventDefault();
			var resize = e.target.classList.contains('am-tl-resize');
			var x0 = e.clientX;
			var start0 = it.start - (it.delay || 0);
			var dur0 = it.main ? Number(cfg.duration) || 0 : Number(cfg.tl.steps[it.index].duration) || 0;
			var moved = false;

			ui.step = it.main ? -1 : it.index;

			var move = function (ev) {
				var dx = (ev.clientX - x0) / pps;
				if (Math.abs(ev.clientX - x0) > 2) {
					moved = true;
				}
				if (resize) {
					var d = Math.max(0.05, Math.round((dur0 + dx) * 20) / 20);
					bar.style.width = Math.max(8, (d + (it.duration - dur0)) * pps) + 'px';
					bar.dataset.v = d;
				} else {
					var s = Math.max(0, Math.round((start0 + dx) * 20) / 20);
					bar.style.left = ((s + (it.delay || 0)) * pps) + 'px';
					bar.dataset.v = s;
				}
			};

			var up = function () {
				window.removeEventListener('pointermove', move);
				window.removeEventListener('pointerup', up);

				if (moved && bar.dataset.v !== undefined) {
					var v = Number(bar.dataset.v);
					if (resize) {
						if (it.main) {
							cfg.duration = v;
						} else {
							cfg.tl.steps[it.index].duration = v;
						}
					} else if (it.main) {
						cfg.tl.mainAt = String(v);
					} else {
						cfg.tl.steps[it.index].at = String(v);
					}
				}

				commit(true, !moved);
			};

			window.addEventListener('pointermove', move);
			window.addEventListener('pointerup', up);
		});
	}

	/** Remove a timeline step (undo with Ctrl/Cmd+Z in Bricks). */
	function deleteStep(index) {
		if (!cfg || !cfg.tl.steps[index]) {
			return;
		}
		cfg.tl.steps.splice(index, 1);
		if (ui.step === index) {
			ui.step = -1;
		} else if (ui.step > index) {
			ui.step--;
		}
		stopPreview();
		commit(true);
		toast('Step deleted (undo with Ctrl/Cmd+Z)');
	}

	function stepSettings() {
		var s = cfg.tl.steps[ui.step];

		if (!s) {
			return note('Select a row to edit it. "This element" uses the animation configured above.');
		}

		var presetOpts = [['', 'Apply preset…']].concat(PRESETS.filter(function (p) {
			return p.cat === 'entrance' || (p.cat === 'text' && !p.def.split);
		}).map(function (p) {
			return [p.id, p.label];
		}));

		return h('div', { class: 'am-step' },
			h('div', { class: 'am-subhead' }, h('span', { text: 'Step: ' + (s.label || targetLabel(s.target)) }),
				h('div', { class: 'am-subhead-actions' },
					btn('', function () {
						var copy = clone(s);
						copy.id = 's' + Date.now().toString(36);
						cfg.tl.steps.splice(ui.step + 1, 0, copy);
						ui.step++;
						commit(true);
					}, { icon: 'copy', title: 'Duplicate step' }),
					btn('', function () {
						deleteStep(ui.step);
					}, { icon: 'trash', title: 'Delete step', cls: 'am-danger' })
				)
			),
			grid(
				field('Target', targetControl(s.target), { full: true }),
				field('Label', inputText(bindObj(s, 'label'), { placeholder: targetLabel(s.target) })),
				field('Quick preset', select(presetOpts, {
					get: function () {
						return '';
					},
					set: function (id) {
						var p = PRESETS.filter(function (x) {
							return x.id === id;
						})[0];
						if (p) {
							s.method = p.def.method;
							s.from = clone(p.def.from || []);
							s.to = clone(p.def.to || []);
							s.ease = p.def.ease || s.ease;
							s.duration = p.def.duration || s.duration;
							s.preset = p.id;
						}
					}
				})),
				field('Animation', select([['from', 'From'], ['to', 'To'], ['fromTo', 'From To'], ['set', 'Set']], bindObj(s, 'method'))),
				field('At (start)', comboInput(bindObj(s, 'at'), ['0', '>', '<', '-=0.3', '+=0.2', '<0.2'], '> (after previous)'), { help: 'Seconds, or GSAP position: > after previous, < with previous, -=0.3 overlap' }),
				field('Duration', inputNumber(bindObj(s, 'duration'), { unit: 's', placeholder: '0.6' })),
				field('Stagger', inputNumber(bindObj(s, 'stagger'), { unit: 's', placeholder: '0' })),
				field('Easing', easeControl(bindObj(s, 'ease')), { full: true })
			),
			s.method === 'from' || s.method === 'fromTo' ? h('div', { class: 'am-step-props' }, h('div', { class: 'am-mini-head', text: 'From' }), propList(s.from)) : null,
			s.method !== 'from' ? h('div', { class: 'am-step-props' }, h('div', { class: 'am-mini-head', text: s.method === 'set' ? 'Values' : 'To' }), propList(s.to)) : null
		);
	}

	function timelineSection() {
		return section('tl', 'Timeline', 'film', function () {
			if (!cfg.tl.on) {
				return note('Sequence several animations (this element + elements inside it) on one timeline, driven by the trigger above.');
			}

			var controls = h('div', { class: 'am-tl-controls' },
				btn('', function () {
					stopPreview();
					preview({ hold: true });
				}, { icon: 'play', cls: 'am-btn-primary', title: 'Play timeline' }),
				btn('', function () {
					stopPreview();
				}, { icon: 'stop', title: 'Stop & restore' }),
				btn('', function () {
					if (previewHandle && previewHandle.tl && !previewHandle.reverted) {
						previewHandle.tl.restart();
					} else {
						preview({ hold: true });
					}
				}, { icon: 'restart', title: 'Restart' }),
				h('span', { class: 'am-tl-time', text: playhead.time.toFixed(2) + 's / ' + timelineSpan().toFixed(2) + 's' }),
				h('span', { class: 'am-flex' }),
				btn('', function () {
					ui.zoom = Math.max(0.4, (ui.zoom || 1) / 1.4);
					saveUI();
					render();
				}, { icon: 'minus', title: 'Zoom out' }),
				btn('', function () {
					ui.zoom = Math.min(4, (ui.zoom || 1) * 1.4);
					saveUI();
					render();
				}, { icon: 'plus', title: 'Zoom in' })
			);

			var actions = h('div', { class: 'am-tl-actions' },
				btn('Add step', function () {
					cfg.tl.steps.push(newStep());
					ui.step = cfg.tl.steps.length - 1;
					commit(true);
				}, { icon: 'plus', cls: 'am-btn-primary' }),
				ui.step >= 0 && cfg.tl.steps[ui.step] ? btn('Delete step', function () {
					deleteStep(ui.step);
				}, { icon: 'trash', cls: 'am-danger', title: 'Delete the selected step' }) : null,
				h('span', { class: 'am-flex' }),
				btn('Sequence', function () {
					cfg.tl.steps.forEach(function (s) {
						s.at = '>';
					});
					commit(true);
				}, { icon: 'stagger', title: 'Play every step after the previous one' }),
				btn('Overlap', function () {
					cfg.tl.steps.forEach(function (s) {
						s.at = '-=0.3';
					});
					commit(true);
				}, { icon: 'layers', title: 'Overlap each step 0.3s with the previous' })
			);

			return [
				controls,
				timelineVisual(),
				actions,
				grid(
					field('Repeat timeline', inputNumber(bindPath('tl.repeat'), { placeholder: '0 (-1 = ∞)' })),
					field('Yoyo', toggle(bindPath('tl.yoyo')), { inline: true })
				),
				ui.step >= 0 ? stepSettings() : note('Drag bars to move them, drag the right edge to change the duration, click the ruler to scrub. Select a row to edit it.')
			];
		}, { toggle: bindPath('tl.on'), badge: cfg.tl.on && cfg.tl.steps.length ? cfg.tl.steps.length + ' steps' : '' });
	}

	function responsiveSection() {
		var bps = (B.runtime && B.runtime.bps) || [];
		return section('resp', 'Responsive', 'device', function () {
			if (!bps.length) {
				return note('No Bricks breakpoints found.');
			}
			return [
				note('Animate on these breakpoints (disabled ones show the static layout):'),
				h('div', { class: 'am-bps' }, bps.map(function (bp) {
					var off = cfg.resp.off.indexOf(bp.key) > -1;
					return h('button', {
						type: 'button',
						class: 'am-bp' + (off ? '' : ' on'),
						on: {
							click: function () {
								if (off) {
									cfg.resp.off = cfg.resp.off.filter(function (k) {
										return k !== bp.key;
									});
								} else {
									cfg.resp.off.push(bp.key);
								}
								commit(true, true);
							}
						}
					}, h('span', { class: 'am-check' }), h('span', { text: bp.label + ' ' }), h('small', { text: bp.width + 'px' }));
				}))
			];
		}, { badge: cfg.resp.off.length ? cfg.resp.off.length + ' off' : '' });
	}

	function pluginsUsed() {
		var c = forEngine(cfg);
		var props = c.from.concat(c.to);
		(c.tl ? c.tl.steps : []).forEach(function (s) {
			props = props.concat(s.from, s.to);
		});
		var names = props.map(function (r) {
			return r.p;
		});
		var out = [];
		if (c.trigger === 'scroll' || names.indexOf('scrollX') > -1) {
			out.push('ScrollTrigger');
		}
		if (c.split) {
			out.push('SplitText');
		}
		if (names.indexOf('text') > -1) {
			out.push('TextPlugin');
		}
		if (names.indexOf('scrambleText') > -1) {
			out.push('ScrambleTextPlugin');
		}
		if (names.indexOf('drawSVG') > -1) {
			out.push('DrawSVGPlugin');
		}
		if (/^(cubic-bezier|M)/.test(c.ease)) {
			out.push('CustomEase');
		}
		return out;
	}

	function inspectorSection() {
		return section('inspect', 'Animation Inspector', 'inspect', function () {
			var method = 'gsap.' + (cfg.tl.on ? 'timeline()' : cfg.method + '()');
			var trig = { load: 'Page load', scroll: cfg.scroll.scrub ? 'ScrollTrigger (scrub)' : 'ScrollTrigger', hover: 'Hover', click: 'Click', manual: 'Manual (JS)' }[cfg.trigger];
			var plugins = pluginsUsed();

			return [
				h('div', { class: 'am-inspect' },
					h('div', {}, h('small', { text: 'Method' }), h('code', { text: method })),
					h('div', {}, h('small', { text: 'Trigger' }), h('code', { text: trig })),
					h('div', {}, h('small', { text: 'Timeline' }), h('code', { text: cfg.tl.on ? cfg.tl.steps.length + 1 + ' rows' : 'No' })),
					h('div', { class: 'am-span' }, h('small', { text: 'Plugins loaded on the frontend' }), h('code', { text: plugins.length ? plugins.join(', ') : 'GSAP core only' }))
				),
				h('div', { class: 'am-inspect-actions' },
					btn('Generate code', showCode, { icon: 'code' }),
					btn('Export / Import', showExport, { icon: 'upload' }),
					btn('Save to library', saveToLibrary, { icon: 'library' })
				)
			];
		});
	}

	function emptyState() {
		return h('div', { class: 'am-card am-empty-state' },
			h('p', { text: 'Pick a preset to animate this element, or start from scratch.' }),
			btn('Start from scratch', function () {
				cfg = defaults();
				commit(true);
			}, { icon: 'plus', cls: 'am-btn-primary' })
		);
	}

	/* ================================================================== */
	/* Simple mode                                                         */
	/* ================================================================== */

	function setMode(mode) {
		ui.mode = mode;
		saveUI();
		render();
	}

	/** Simple | Advanced switch (UI only: never changes the animation). */
	function modeSwitch() {
		var mode = ui.mode === 'advanced' ? 'advanced' : 'simple';
		return h('div', { class: 'am-seg am-mode' }, [
			['simple', 'Simple', 'Preset, trigger and timing only'],
			['advanced', 'Advanced', 'Every setting: properties, targets, stagger, timeline, responsive…']
		].map(function (opt) {
			return h('button', {
				type: 'button',
				class: 'am-seg-btn' + (mode === opt[0] ? ' active' : ''),
				title: opt[2],
				on: {
					click: function () {
						if (mode !== opt[0]) {
							setMode(opt[0]);
						}
					}
				}
			}, h('span', { text: opt[1] }));
		}));
	}

	/** "Opacity 0 → 1 · Move Y 40 → 0" for the main tween. */
	function summarize(c) {
		var label = function (p) {
			var k = String(p);
			var map = { x: 'Move X', y: 'Move Y', xPercent: 'Move X %', yPercent: 'Move Y %', rotation: 'Rotate', scale: 'Scale' };
			return map[k] || (PROP_INDEX[k] ? PROP_INDEX[k].label.replace(/ \(.*\)$/, '') : k);
		};
		var byProp = {};
		var order = [];
		var add = function (rowsList, side) {
			(rowsList || []).forEach(function (r) {
				if (!r || !r.p) {
					return;
				}
				if (!byProp[r.p]) {
					byProp[r.p] = {};
					order.push(r.p);
				}
				var v = String(r.v === undefined ? '' : r.v);
				byProp[r.p][side] = v === '{text}' || (v === '' && (r.p === 'text' || r.p === 'scrambleText')) ? 'its own text' : v;
			});
		};
		add(c.from, 'from');
		add(c.to, 'to');

		var parts = order.map(function (p) {
			var f = byProp[p].from;
			var t = byProp[p].to;
			var useFrom = c.method === 'from' || c.method === 'fromTo';
			var useTo = c.method === 'to' || c.method === 'fromTo' || c.method === 'set';
			f = useFrom ? f : undefined;
			t = useTo ? t : undefined;
			if (f === undefined && t === undefined) {
				return null;
			}
			if (f !== undefined && t !== undefined) {
				return label(p) + ' ' + (f || '…') + ' → ' + (t || '…');
			}
			return label(p) + (f !== undefined ? ' from ' + (f || '…') : ' to ' + (t || '…'));
		}).filter(Boolean);

		if (parts.length) {
			return parts.join(' · ');
		}

		// Only timeline steps: name what they animate instead.
		var steps = c.tl && c.tl.on ? c.tl.steps.filter(function (st) {
			return st && !st.hidden;
		}) : [];
		if (steps.length) {
			var names = steps.slice(0, 4).map(function (st) {
				return st.label || targetLabel(st.target);
			});
			return 'Timeline: ' + names.join(' → ') + (steps.length > 4 ? ' → …' : '');
		}

		return 'No properties yet';
	}

	/** Settings only editable in Advanced mode that this animation uses. */
	function advancedInUse(c) {
		var list = [];
		if (c.tl && c.tl.on && c.tl.steps.length) {
			list.push('Timeline (' + c.tl.steps.length + ' step' + (c.tl.steps.length > 1 ? 's' : '') + ')');
		}
		if (c.split && c.split.on) {
			list.push('Split text (' + c.split.type + ')');
		}
		if (c.stagger && c.stagger.on) {
			list.push('Stagger');
		}
		if (c.target && c.target.type !== 'self') {
			list.push('Target: ' + (c.target.type === 'children' ? 'children' : c.target.selector || 'selector'));
		}
		if (c.trigger === 'scroll' && c.scroll) {
			if (c.scroll.scrub) {
				list.push('Scrub');
			}
			if (c.scroll.pin) {
				list.push('Pin');
			}
			if (c.scroll.el && c.scroll.el !== 'self') {
				list.push('Custom scroll trigger element');
			}
			if (c.scroll.markers) {
				list.push('Markers');
			}
		}
		var a = c.adv || {};
		if (a.repeat || a.yoyo || a.origin || a.perspective || a.clearProps) {
			list.push('Advanced options');
		}
		if (c.resp && c.resp.off && c.resp.off.length) {
			list.push('Off on ' + c.resp.off.length + ' breakpoint' + (c.resp.off.length > 1 ? 's' : ''));
		}
		return list;
	}

	/** Simple mode: one section with what most animations need. */
	function basicsSection() {
		ui.open.basics = true;

		return section('basics', 'Basics', 'bolt', function () {
			var nodes = [
				h('div', { class: 'am-summary' },
					h('small', { text: 'Animates' }),
					h('span', { text: summarize(cfg) })
				),
				field('Play when', segmented([
					['load', 'Load', 'load', 'Play when the page loads'],
					['scroll', 'Scroll', 'scroll', 'Play when scrolled into view'],
					['hover', 'Hover', 'hover', 'Play on hover'],
					['click', 'Click', 'click', 'Play on click'],
					['manual', 'JS', 'code', 'Played by a Bricks Interaction or your own code']
				], bindPath('trigger'), { small: true }), { full: true })
			];

			if (cfg.trigger === 'scroll' && !cfg.scroll.scrub) {
				nodes.push(field('Scroll behaviour', select([
					['play none none none', 'Play once'],
					['play none none reverse', 'Play, reverse when scrolling back up'],
					['restart none none reverse', 'Replay every time it enters']
				], bindObj(cfg.scroll, 'actions'), { fallback: 'play none none none' }), { full: true }));
			} else if (cfg.trigger === 'hover' || cfg.trigger === 'click') {
				var o = cfg[cfg.trigger];
				nodes.push(field('Behaviour', select(cfg.trigger === 'hover' ? [
					['reverse', 'Play on enter, reverse on leave'],
					['restart', 'Replay on every enter']
				] : [
					['toggle', 'Toggle (play / reverse)'],
					['restart', 'Replay on every click']
				], bindObj(o, 'mode')), { full: true }));
			} else if (cfg.trigger === 'manual') {
				nodes.push(note('Played by a Bricks Interaction or code (JS trigger). Add one with ⋯ → Play from another element.'));
			}

			var hasMain = (cfg.from || []).some(function (r) {
				return r && r.p;
			}) || (cfg.to || []).some(function (r) {
				return r && r.p;
			});

			if (hasMain || !(cfg.tl && cfg.tl.on && cfg.tl.steps.length)) {
				nodes.push(
					grid(
						field('Duration', inputNumber(bindPath('duration'), { unit: 's', placeholder: '0.8' })),
						field('Delay', inputNumber(bindPath('delay'), { unit: 's', placeholder: '0' }))
					),
					field('Easing', easeControl(bindPath('ease')), { full: true })
				);
			} else {
				nodes.push(note('Each timeline step has its own duration and easing (Advanced → Timeline).'));
			}

			var extra = advancedInUse(cfg);
			nodes.push(h('div', { class: 'am-advanced-hint' },
				h('span', { text: extra.length ? 'Also uses: ' + extra.join(', ') + '.' : 'Need custom properties, stagger, split text or a timeline?' }),
				btn(extra.length ? 'Edit in Advanced' : 'Advanced settings', function () {
					setMode('advanced');
				}, { icon: 'chevron' })
			));

			return nodes;
		});
	}

	/* ================================================================== */
	/* Render                                                              */
	/* ================================================================== */

	function render() {
		if (!mount) {
			return;
		}

		var scrollParent = mount.closest('.am-dock-body, .bricks-panel-scroll, #bricks-panel-inner, #bricks-panel') || null;
		var scrollTop = scrollParent ? scrollParent.scrollTop : 0;

		mount.innerHTML = '';
		liveMatchers = [];

		if (!elId) {
			mount.appendChild(note(watching ? 'Select an element to animate it.' : 'Connecting to the Bricks builder…'));
			return;
		}

		append(mount, headerCard());
		if (editClass) {
			mount.appendChild(classEditBanner());
		}

		// Switched off (or no animation yet): only the header (switch + menu)
		// stays. Settings are kept and come back when it is turned on again;
		// turning it on with no animation starts from the defaults.
		var isOn = cfg ? !!cfg.on : !!(inherited && !editClass);
		if (!isOn) {
			if (!cfg) {
				mount.appendChild(note('Turn on GSAP Motion to animate this element.'));
			}
			if (scrollParent) {
				scrollParent.scrollTop = scrollTop;
			}
			return;
		}

		mount.appendChild(modeSwitch());

		if (cfg) {
			mount.appendChild(previewBar());
			mount.appendChild(checksBox());
			append(mount, editClass ? null : linkedList());
		}

		if (!cfg && inherited && !editClass) {
			mount.appendChild(classCard());
		}

		mount.appendChild(section('presets', 'Animation Presets', 'wand', presetsSection));

		if (!cfg) {
			if (!inherited) {
				mount.appendChild(emptyState());
			}
		} else if (ui.mode !== 'advanced') {
			append(mount, basicsSection());
		} else {
			[
				typeSection(),
				fromSection(),
				toSection(),
				targetSection(),
				timingSection(),
				triggerSection(),
				staggerSection(),
				advancedSection(),
				timelineSection(),
				responsiveSection(),
				inspectorSection()
			].forEach(function (s) {
				append(mount, s);
			});
		}

		if (scrollParent) {
			scrollParent.scrollTop = scrollTop;
		}
	}

	/** Light refresh after typing (no full render: keeps input focus). */
	function refreshDerived() {
		if (!mount || !cfg) {
			return;
		}

		liveMatchers.forEach(function (fn) {
			fn();
		});

		var tlView = mount.querySelector('.am-tl-view');
		if (tlView && cfg.tl.on) {
			tlView.parentNode.replaceChild(timelineVisual(), tlView);
		}

		var main = mount.querySelector('[data-sec="timing"] .am-ease-row');
		if (main) {
			main.replaceChild(easeCurve(cfg.ease), main.lastChild);
		}
	}

	/* ================================================================== */
	/* Modals & tools                                                      */
	/* ================================================================== */

	function modal(title, body, actions) {
		var overlay = h('div', { class: 'am-modal-overlay' });
		var close = function () {
			overlay.remove();
		};

		overlay.addEventListener('click', function (e) {
			if (e.target === overlay) {
				close();
			}
		});

		overlay.appendChild(h('div', { class: 'am-modal' },
			h('div', { class: 'am-modal-head' }, h('strong', { text: title }), btn('', close, { icon: 'plus', cls: 'am-close', title: 'Close' })),
			h('div', { class: 'am-modal-body' }, body),
			actions ? h('div', { class: 'am-modal-actions' }, actions(close)) : null
		));

		document.body.appendChild(overlay);

		return close;
	}

	function toast(msg) {
		var t = h('div', { class: 'am-toast', text: msg });
		document.body.appendChild(t);
		setTimeout(function () {
			t.classList.add('out');
		}, 2200);
		setTimeout(function () {
			t.remove();
		}, 2600);
	}

	function copyText(text) {
		if (navigator.clipboard && navigator.clipboard.writeText) {
			navigator.clipboard.writeText(text).then(function () {
				toast('Copied to clipboard');
			}, function () {
				toast('Copy failed');
			});
		}
	}

	function copyAnimation() {
		if (!cfg) {
			return toast('Nothing to copy');
		}
		try {
			localStorage.setItem('avroMotionClipboard', JSON.stringify(cfg));
		} catch (e) { /* ignore */ }
		copyText(JSON.stringify(cfg));
	}

	function pasteAnimation() {
		var raw = null;
		try {
			raw = localStorage.getItem('avroMotionClipboard');
		} catch (e) { /* ignore */ }

		if (!raw) {
			return toast('Copy an animation first');
		}

		try {
			cfg = normalize(JSON.parse(raw));
			ui.step = -1;
			commit(true, true);
			preview();
			toast('Animation pasted');
		} catch (e) {
			toast('Clipboard content is not an animation');
		}
	}

	function showExport() {
		var ta = h('textarea', { class: 'am-textarea am-mono', spellcheck: 'false', rows: '14' });
		ta.value = cfg ? JSON.stringify(cfg, null, 2) : '';

		modal('Export / Import animation', [note('Copy this JSON to reuse the animation, or paste JSON and click Import.'), ta], function (close) {
			return [
				btn('Copy', function () {
					copyText(ta.value);
				}, { icon: 'copy' }),
				btn('Import', function () {
					try {
						var parsed = JSON.parse(ta.value);
						if (!parsed || typeof parsed !== 'object') {
							throw new Error('not an object');
						}
						cfg = normalize(parsed);
						ui.step = -1;
						commit(true, true);
						close();
						toast('Animation imported');
					} catch (e) {
						toast('Invalid JSON: ' + e.message);
					}
				}, { icon: 'upload', cls: 'am-btn-primary' })
			];
		});
	}

	function saveToLibrary() {
		if (!cfg) {
			return toast('Create an animation first');
		}

		var name = window.prompt('Name for this animation:', cfg.preset ? presetLabel(cfg.preset) + ' (custom)' : 'My animation');

		if (!name) {
			return;
		}

		libraryRequest({ op: 'save', name: name, config: JSON.stringify(cfg) }).then(function () {
			ui.cat = 'mine';
			ui.open.presets = true;
			saveUI();
			render();
			toast('Saved to library');
		});
	}

	function libraryRequest(params) {
		var body = new FormData();
		body.append('action', 'avro_motion_library');
		body.append('nonce', B.nonce || '');
		Object.keys(params).forEach(function (k) {
			body.append(k, params[k]);
		});

		return fetch(B.ajax, { method: 'POST', credentials: 'same-origin', body: body })
			.then(function (r) {
				return r.json();
			})
			.then(function (res) {
				if (!res || !res.success) {
					throw new Error('request failed');
				}
				library = res.data || [];
				return library;
			})
			.catch(function (e) {
				toast('Library error: ' + e.message);
				throw e;
			});
	}

	function manageLibrary() {
		var list = h('div', { class: 'am-lib-list' });
		var draw = function () {
			list.innerHTML = '';
			if (!library.length) {
				list.appendChild(note('Library is empty.'));
			}
			library.forEach(function (item) {
				list.appendChild(h('div', { class: 'am-lib-item' },
					h('span', { text: item.name }),
					btn('', function () {
						libraryRequest({ op: 'delete', id: item.id }).then(function () {
							draw();
							render();
						});
					}, { icon: 'trash', cls: 'am-danger', title: 'Delete' })
				));
			});
		};
		draw();
		modal('Motion Library', list);
	}

	/* ---------- Code generation ---------- */

	function js(v) {
		if (typeof v === 'string') {
			return "'" + v.replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
		}
		if (Array.isArray(v)) {
			return '[' + v.map(js).join(', ') + ']';
		}
		if (v && typeof v === 'object') {
			var keys = Object.keys(v);
			if (!keys.length) {
				return '{}';
			}
			return '{ ' + keys.map(function (k) {
				return (/^[a-zA-Z_$][\w$]*$/.test(k) ? k : js(k)) + ': ' + js(v[k]);
			}).join(', ') + ' }';
		}
		return String(v);
	}

	function generateCode() {
		var c = forEngine(cfg);
		var plan = ENGINE.compile(c);
		var sel = '#brxe-' + elId;
		var lines = [];
		var plugins = pluginsUsed();
		var targetsExpr = 'el';

		if (plugins.length) {
			lines.push('gsap.registerPlugin(' + plugins.join(', ') + ');', '');
		}

		lines.push("const el = document.querySelector('" + sel + "');");

		if (plan.target.type === 'children') {
			targetsExpr = 'el.children';
		} else if (plan.target.type === 'selector') {
			targetsExpr = "el.querySelectorAll('" + plan.target.selector + "')";
		}

		if (plan.split) {
			var type = plan.split.type === 'chars' ? 'words,chars' : plan.split.type;
			lines.push('const split = SplitText.create(' + targetsExpr + ', ' + js(assignObj({ type: type }, plan.split.mask ? { mask: plan.split.type } : {})) + ');');
			targetsExpr = 'split.' + plan.split.type;
		}

		var tlVars = {};
		if (plan.tl.repeat) {
			tlVars.repeat = plan.tl.repeat;
		}
		if (plan.tl.yoyo) {
			tlVars.yoyo = true;
		}

		var st = null;
		if (plan.trigger === 'scroll') {
			var s = plan.scroll;
			st = { trigger: s.el === 'parent' ? '@el.parentElement' : s.el === 'selector' && s.selector ? s.selector : '@el', start: s.start || 'top 85%' };
			if (s.end) {
				st.end = s.end;
			}
			if (s.scrub) {
				st.scrub = s.smooth ? Number(s.smooth) : true;
			} else {
				st.toggleActions = s.actions || 'play none none none';
				if (s.once) {
					st.once = true;
				}
			}
			if (s.pin) {
				st.pin = true;
				if (s.pinSpacing === false) {
					st.pinSpacing = false;
				}
			}
			if (s.markers) {
				st.markers = true;
			}
			tlVars.scrollTrigger = st;
		} else if (plan.trigger !== 'load') {
			tlVars.paused = true;
		}

		lines.push('const tl = gsap.timeline(' + js(tlVars).replace(/'@([^']+)'/g, '$1') + ');');

		var tweenLine = function (t, targets, pos) {
			var from = t.from;
			var to = assignObj({}, t.to, t.vars);
			var p = pos === undefined || pos === 0 ? '' : ', ' + js(pos);
			if (t.special.counter) {
				lines.push('// Counter: animates the number inside ' + targets + ' (see AvroMotion engine).');
			}
			if (t.special.marquee) {
				lines.push('// Marquee: duplicates children and loops x (see AvroMotion engine).');
			}
			if (t.special.scrollX) {
				to.x = '@() => -(' + targets + '.scrollWidth - ' + targets + '.parentElement.clientWidth)';
				to.ease = to.ease || 'none';
			}
			['text', 'scrambleText'].forEach(function (k) {
				if (from[k] === '{text}' || to[k] === '{text}') {
					(from[k] === '{text}' ? from : to)[k] = '@' + targets + '.textContent';
				}
			});
			var call;
			if (t.method === 'from') {
				call = 'tl.from(' + targets + ', ' + js(assignObj({}, from, t.vars)) + p + ');';
			} else if (t.method === 'to') {
				call = 'tl.to(' + targets + ', ' + js(to) + p + ');';
			} else if (t.method === 'set') {
				call = 'tl.set(' + targets + ', ' + js(t.to) + p + ');';
			} else {
				call = 'tl.fromTo(' + targets + ', ' + js(from) + ', ' + js(to) + p + ');';
			}
			lines.push(call.replace(/'@([^']+)'/g, '$1'));
		};

		if (plan.main) {
			tweenLine(plan.main, targetsExpr, plan.main.at);
		}

		plan.steps.forEach(function (stp) {
			var t = stp.target.type === 'self' ? 'el' : stp.target.type === 'children' ? 'el.children' : "'" + stp.target.selector + "'";
			tweenLine(stp, t, stp.at);
		});

		if (plan.trigger === 'hover') {
			var hm = (plan.interaction || {}).mode;
			lines.push('', "el.addEventListener('mouseenter', () => tl." + (hm === 'restart' ? 'restart' : 'play') + '());');
			if (hm !== 'play' && hm !== 'restart') {
				lines.push("el.addEventListener('mouseleave', () => tl.reverse());");
			}
		} else if (plan.trigger === 'click') {
			var cm = (plan.interaction || {}).mode;
			lines.push('', "el.addEventListener('click', () => " + (cm === 'play' ? 'tl.play()' : cm === 'restart' ? 'tl.restart()' : 'tl.reversed() || !tl.progress() ? tl.play() : tl.reverse()') + ');');
		}

		var q = ENGINE.enabledQuery ? ENGINE.enabledQuery(c.off || []) : 'all';
		var code = lines.join('\n');

		if (q && q !== 'all') {
			code = "gsap.matchMedia().add('" + q + "', () => {\n" + code.split('\n').map(function (l) {
				return l ? '  ' + l : l;
			}).join('\n') + '\n});';
		}

		return code;
	}

	function assignObj(target) {
		for (var i = 1; i < arguments.length; i++) {
			var src = arguments[i] || {};
			for (var k in src) {
				target[k] = src[k];
			}
		}
		return target;
	}

	function showCode() {
		if (!cfg) {
			return toast('Create an animation first');
		}
		var code = '';
		try {
			code = generateCode();
		} catch (e) {
			code = '// Could not generate code: ' + e.message;
		}
		var pre = h('pre', { class: 'am-code', text: code });
		modal('Generated GSAP code', [note('Equivalent vanilla GSAP for this animation (for learning or custom code).'), pre], function () {
			return [btn('Copy code', function () {
				copyText(code);
			}, { icon: 'copy', cls: 'am-btn-primary' })];
		});
	}

	/* ================================================================== */
	/* Mounting (inside the "GSAP Motion" control group, Content tab)      */
	/* ================================================================== */

	function updateTabIndicator() {
		decorateStructure();
	}

	/** Whether an element (Bricks state object) has an enabled animation. */
	function isAnimated(el) {
		var st = el && el.settings;
		if (!st || Array.isArray(st)) {
			return false;
		}
		var c = st[KEY];
		if (c && typeof c === 'object') {
			return !!c.on; // own animation (even switched off) wins over classes
		}
		return !!st.avro_gsap_enable || !!classAnimationFor(el);
	}

	/* ---------- Class animations ---------- */

	function globalClassList() {
		var s = bState() || {};
		return Array.isArray(s.globalClasses) ? s.globalClasses : [];
	}

	function className(id) {
		var c = globalClassList().filter(function (x) {
			return x.id === id;
		})[0];
		return c ? c.name : id;
	}

	function elementClassIds(el) {
		var ids = el && el.settings && el.settings._cssGlobalClasses;
		return Array.isArray(ids) ? ids : [];
	}

	/** First animated global class of an element: { id, name } or null. */
	function classAnimationFor(el) {
		var ids = elementClassIds(el);
		for (var i = 0; i < ids.length; i++) {
			var c = classMap[ids[i]];
			if (c && typeof c === 'object' && c.on) {
				return { id: ids[i], name: className(ids[i]) };
			}
		}
		return null;
	}

	function elementsWithClass(id) {
		return allElements().filter(function (el) {
			return elementClassIds(el).indexOf(id) > -1;
		});
	}

	function classRequest(params) {
		var body = new FormData();
		body.append('action', 'avro_motion_class');
		body.append('nonce', CLS.nonce || '');
		Object.keys(params).forEach(function (k) {
			body.append(k, params[k]);
		});
		return fetch(B.ajax, { method: 'POST', credentials: 'same-origin', body: body })
			.then(function (r) {
				return r.json();
			})
			.then(function (res) {
				if (!res || !res.success) {
					throw new Error(res && res.data && res.data.message ? res.data.message : 'request failed');
				}
				classMap = res.data && !Array.isArray(res.data) ? res.data : {};
				decorateStructure();
				return classMap;
			})
			.catch(function (e) {
				toast('Class animation not saved: ' + e.message);
				throw e;
			});
	}

	function saveClassAnimation(id, config) {
		classMap[id] = clone(config);
		decorateStructure();
		clearTimeout(classSaveTimer);
		classSaveTimer = setTimeout(function () {
			classRequest({ op: 'save', classId: id, config: JSON.stringify(config) });
		}, 400);
	}

	function startClassEdit(id) {
		stopPreview();
		editClass = id;
		cfg = normalize(clone(classMap[id] || defaults()));
		ui.step = -1;
		render();
	}

	function endClassEdit() {
		clearTimeout(classSaveTimer);
		if (editClass && cfg) {
			classRequest({ op: 'save', classId: editClass, config: JSON.stringify(cfg) });
		}
		editClass = null;
		stopPreview();
		readFromElement();
		render();
	}

	/** Element follows a class animation: explain and offer edit / override. */
	function classCard() {
		var count = elementsWithClass(inherited.id).length;
		return h('div', { class: 'am-class-card' },
			h('div', { class: 'am-class-card-head' }, icon('layers'), h('span', { text: 'Animated by class ' })),
			h('code', { class: 'am-class-name', text: '.' + inherited.name }),
			h('p', { text: 'Every element with this class uses the same animation (' + count + ' on this page).' }),
			h('div', { class: 'am-class-actions' },
				CLS.canEdit ? btn('Edit class animation', function () {
					startClassEdit(inherited.id);
				}, { icon: 'sliders', cls: 'am-btn-primary' }) : null,
				btn('Override on this element', function () {
					cfg = normalize(clone(classMap[inherited.id]));
					inherited = null;
					commit(true, true);
					toast('This element now has its own animation');
				}, { icon: 'copy' }),
				btn('Turn off here', function () {
					cfg = normalize(clone(classMap[inherited.id]));
					cfg.on = false;
					inherited = null;
					commit(true, true);
				}, { icon: 'eyeOff' })
			)
		);
	}

	function classEditBanner() {
		var count = elementsWithClass(editClass).length;
		return h('div', { class: 'am-class-banner' },
			h('div', {},
				h('strong', { text: 'Editing class animation ' }),
				h('code', { text: '.' + className(editClass) })
			),
			h('small', { text: 'Changes apply to every element with this class, site-wide (' + count + ' on this page). Saved immediately; not part of Bricks undo.' }),
			btn('Done', endClassEdit, { icon: 'chevron', cls: 'am-btn-primary' })
		);
	}

	/** Move this element's animation onto one of its global classes. */
	function shareWithClass() {
		var el = activeElement();
		var ids = elementClassIds(el);
		if (!cfg || !ids.length) {
			return toast('Add a global class to this element first');
		}
		var close = modal('Share animation with a class', [
			note('Every element with the class will use this animation. This element then follows the class (its own copy is removed).'),
			h('div', { class: 'am-class-pick' }, ids.map(function (id) {
				var n = elementsWithClass(id).length;
				return btn('.' + className(id) + '  (' + n + ' on this page' + (classMap[id] ? ', replaces its animation' : '') + ')', function () {
					var shared = clone(cfg);
					shared.on = true;
					classRequest({ op: 'save', classId: id, config: JSON.stringify(shared) }).then(function () {
						cfg = null;
						writeToElement();
						readFromElement();
						render();
						toast('Shared with .' + className(id));
					});
					close();
				}, { icon: 'layers' });
			}))
		]);
	}

	function removeClassAnimation() {
		var id = editClass;
		if (!id || !window.confirm('Remove the animation from class .' + className(id) + ' (all elements with this class)?')) {
			return;
		}
		clearTimeout(classSaveTimer);
		classRequest({ op: 'delete', classId: id }).then(function () {
			editClass = null;
			readFromElement();
			render();
		});
	}

	/**
	 * Structure panel badges: mark animated elements with data-avro-anim on
	 * their <li data-id>. Vue never touches unknown attributes, so the mark
	 * survives re-renders; the badge itself is CSS (builder.css).
	 */
	function decorateStructure() {
		var rows = document.querySelectorAll('#bricks-structure li[data-id]');

		if (!rows.length) {
			return;
		}

		var list = allElements();
		var byId = {};
		var animated = {};
		var inside = {};

		list.forEach(function (el) {
			byId[el.id] = el;
		});

		list.forEach(function (el) {
			if (!isAnimated(el)) {
				return;
			}
			animated[el.id] = true;
			// Mark ancestors so collapsed rows still hint at animated content.
			for (var p = byId[el.parent], guard = 0; p && guard < 100; p = byId[p.parent], guard++) {
				inside[p.id] = true;
			}
		});

		Array.prototype.forEach.call(rows, function (li) {
			var id = li.getAttribute('data-id');
			setFlag(li, 'data-avro-anim', !!animated[id]);
			setFlag(li, 'data-avro-anim-in', !animated[id] && !!inside[id]);
		});
	}

	function setFlag(node, attr, on) {
		if (on !== node.hasAttribute(attr)) {
			if (on) {
				node.setAttribute(attr, '');
			} else {
				node.removeAttribute(attr);
			}
		}
	}

	/* ================================================================== */
	/* Bottom dock                                                         */
	/* ================================================================== */

	var dock = null;
	var dockBody = null;

	function isDocked() {
		return ui.dock !== false && !!dock && !!mount && dock.contains(mount);
	}

	function setDock(on) {
		ui.dock = !!on;
		saveUI();
		ensureMount();
		render();
	}

	function buildDock() {
		if (dock) {
			return dock;
		}

		var handle = h('div', { class: 'am-dock-resize', title: 'Drag to resize' });
		dockBody = h('div', { class: 'am-dock-body' });
		dock = h('div', { id: 'avro-motion-dock', class: 'am-dock' }, handle, dockBody);

		handle.addEventListener('pointerdown', function (e) {
			if (ui.dockMin) {
				return;
			}
			e.preventDefault();
			handle.setPointerCapture(e.pointerId);
			dock.classList.add('is-resizing');

			var move = function (ev) {
				var bottom = dock.getBoundingClientRect().bottom;
				ui.dockH = Math.round(bottom - ev.clientY);
				placeDock();
			};
			var up = function () {
				handle.removeEventListener('pointermove', move);
				handle.removeEventListener('pointerup', up);
				handle.removeEventListener('pointercancel', up);
				dock.classList.remove('is-resizing');
				placeDock();
				saveUI();
			};

			handle.addEventListener('pointermove', move);
			handle.addEventListener('pointerup', up);
			handle.addEventListener('pointercancel', up);
		});

		document.body.appendChild(dock);
		window.addEventListener('resize', placeDock);

		var preview = document.getElementById('bricks-preview');
		if (preview && typeof ResizeObserver === 'function') {
			// Canvas resizes when the sidebar collapses / preview mode toggles.
			new ResizeObserver(function () {
				ensureMount();
				placeDock();
			}).observe(preview);
		}

		return dock;
	}

	/** Fit the dock to the bottom of the canvas column (#bricks-preview). */
	function placeDock() {
		if (!dock || dock.hidden) {
			return;
		}

		var preview = document.getElementById('bricks-preview');
		var r = preview ? preview.getBoundingClientRect() : null;

		if (!r || r.width < 50) {
			r = { left: 0, width: window.innerWidth, bottom: window.innerHeight, height: window.innerHeight };
		}

		dock.style.left = r.left + 'px';
		dock.style.width = r.width + 'px';
		dock.style.bottom = Math.max(0, window.innerHeight - r.bottom) + 'px';
		dock.classList.toggle('is-min', !!ui.dockMin);

		if (ui.dockMin) {
			dock.style.height = '';
		} else {
			var max = Math.max(160, r.height - 60);
			dock.style.height = Math.min(max, Math.max(160, Number(ui.dockH) || 340)) + 'px';
		}

		// Shrink the canvas instead of covering it (not while dragging: the
		// iframe would reflow on every pointer move; applied on release).
		if (!dock.classList.contains('is-resizing')) {
			reserveCanvas(dock.offsetHeight);
		}
	}

	/** Bottom padding on the canvas column so the dock never covers the page. */
	function reserveCanvas(px) {
		var preview = document.getElementById('bricks-preview');
		if (!preview) {
			return;
		}
		var value = px > 0 ? Math.round(px) + 'px' : '';
		if (preview.style.paddingBottom !== value) {
			preview.style.boxSizing = value ? 'border-box' : '';
			preview.style.paddingBottom = value;
		}
	}

	function showDock(show) {
		if (!dock) {
			return;
		}
		if (dock.hidden === !show) {
			return;
		}
		dock.hidden = !show;
		if (show) {
			placeDock();
		} else {
			reserveCanvas(0);
		}
	}

	/** Placeholder left in the sidebar group while the panel is docked. */
	function dockStub() {
		return h('div', { class: 'am-dock-stub' },
			h('span', { text: 'GSAP Motion is open in the panel under the canvas.' }),
			h('button', {
				type: 'button',
				class: 'am-link',
				on: {
					click: function () {
						setDock(false);
					}
				}
			}, 'Show here instead')
		);
	}

	/**
	 * Mount the panel whenever Bricks shows our info control
	 * (.avro-motion-mount): into the bottom dock (default) or into the
	 * control itself. Unmount / hide the dock when the control is gone.
	 */
	function ensureMount() {
		var host = document.querySelector('#bricks-panel .avro-motion-mount') || document.querySelector('.avro-motion-mount');

		if (!host) {
			showDock(false);
			if (active) {
				active = false;
				stopPreview();
			}
			return;
		}

		if (!mount) {
			mount = h('div', { id: 'avro-motion-panel' });
		}

		var target = host;
		// Sidebar hidden (Bricks preview mode, collapsed panel): hide the dock too.
		var g = globals();
		var hostVisible = host.getClientRects().length > 0 && !(g && g.$_state && g.$_state.isPreviewing);

		if (ui.dock !== false) {
			buildDock();
			showDock(hostVisible);
			target = dockBody;
			if (!host.querySelector('.am-dock-stub')) {
				host.textContent = '';
				host.appendChild(dockStub());
			}
		} else {
			showDock(false);
			if (host.querySelector('.am-dock-stub')) {
				host.textContent = '';
			}
		}

		host.classList.add('is-mounted');

		if (!active || mount.parentNode !== target) {
			if (target === host && mount.parentNode !== host) {
				host.textContent = '';
			}
			target.appendChild(mount);
			active = true;
			readFromElement();
			render();
		}
	}

	function onElementChange() {
		var el = activeElement();
		var id = el ? el.id : null;

		if (id === elId) {
			return;
		}

		// Flush a pending (debounced) write to the previous element first,
		// so the last edit is not lost when switching quickly.
		if (saveTimer) {
			clearTimeout(saveTimer);
			saveTimer = null;
			writeToElement();
		}
		clearTimeout(autoTimer);

		stopPreview();
		if (editClass) {
			clearTimeout(classSaveTimer);
			if (cfg) {
				classRequest({ op: 'save', classId: editClass, config: JSON.stringify(cfg) });
			}
			editClass = null;
		}

		if (active && mount && document.contains(mount)) {
			readFromElement();
			render();
		} else {
			elId = id;
		}
	}

	var watching = false;

	/** Hook Bricks' reactive state (retried until the builder app exists). */
	function connect() {
		var g = globals();

		if (watching || !g || !g.$_state || typeof g.$_watch !== 'function') {
			return watching;
		}

		watching = true;

		var s = g.$_state;

		g.$_watch(function () {
			return s.activeElement ? s.activeElement.id : null;
		}, onElementChange);

		// Bricks preview mode (eye icon): hide / show the bottom dock.
		g.$_watch(function () {
			return !!s.isPreviewing;
		}, function () {
			ensureMount();
		});

		// Builder device (breakpoint) switch: update the preview bar.
		g.$_watch(function () {
			var b = s.breakpointActive;
			return typeof b === 'string' ? b : b && b.key ? b.key : '';
		}, function () {
			if (active && mount && document.contains(mount)) {
				stopPreview();
				render();
			}
		});

		// External changes (undo/redo, paste) of our setting.
		g.$_watch(function () {
			var el = s.activeElement;
			return el && el.settings ? JSON.stringify(el.settings[KEY] || null) : 'null';
		}, function (json) {
			// Our own (debounced) write echoing back: ignore.
			if (!active || json === lastWritten || (s.activeElement && s.activeElement.id !== elId)) {
				return;
			}

			// External change (undo / redo / paste): drop pending writes, reload.
			clearTimeout(saveTimer);
			lastWritten = json;
			var step = ui.step;
			readFromElement();
			ui.step = cfg && cfg.tl.steps[step] ? step : -1;
			render();
		});

		// Re-read in case the panel mounted before we were connected.
		if (active) {
			readFromElement();
			render();
		}

		return true;
	}

	/** "2.6.1" vs "2.5" -> 1 when a is newer on major.minor. */
	function newerMinor(a, b) {
		var pa = String(a || '').split('.'), pb = String(b || '').split('.');
		for (var i = 0; i < 2; i++) {
			var x = parseInt(pa[i], 10) || 0, y = parseInt(pb[i], 10) || 0;
			if (x !== y) {
				return x > y;
			}
		}
		return false;
	}

	function boot() {
		var scheduled = false;

		if (B.bricks && B.tested && newerMinor(B.bricks, B.tested) && window.console) {
			window.console.info('[Avro GSAP Motion] Running on Bricks ' + B.bricks + ', panel last verified with Bricks ' + B.tested + '. If the GSAP Motion panel misbehaves, update the plugin.');
		}

		new MutationObserver(function () {
			if (scheduled) {
				return;
			}
			scheduled = true;
			requestAnimationFrame(function () {
				scheduled = false;
				ensureMount();
				decorateStructure();
			});
		}).observe(document.body, { childList: true, subtree: true });

		ensureMount();

		(function retry(tries) {
			if (connect() || tries <= 0) {
				if (!watching && mount) {
					mount.innerHTML = '';
					mount.appendChild(note('GSAP Motion could not connect to the Bricks builder state. Bricks ' + (B.bricks || '?') + ' may have changed its builder internals (panel last verified with Bricks ' + (B.tested || '?') + '). Your saved animations still work on the frontend; update Avro GSAP Motion to edit them here.', 'am-warn'));
				}
				return;
			}
			setTimeout(function () {
				retry(tries - 1);
			}, 500);
		})(120);

		window.AvroMotionUI = { preview: preview, generateCode: generateCode, manageLibrary: manageLibrary };
	}

	if (document.body) {
		boot();
	} else {
		document.addEventListener('DOMContentLoaded', boot);
	}
})();
