/**
 * Avro GSAP Motion - animation engine.
 *
 * Reads the JSON config that the plugin prints in data-avro-motion on every
 * animated Bricks element and builds ONE paused GSAP timeline per element:
 *
 *   main tween (the element's own From/To)  +  optional timeline steps
 *
 * The timeline is then driven by the element's trigger:
 *   load     play on page load
 *   scroll   ScrollTrigger (toggleActions or scrub, pin, markers ...)
 *   hover    play on mouseenter, reverse/restart on mouseleave
 *   click    toggle / play / restart on click
 *   manual   only via the JS API: AvroMotion.play('brxe-id')
 *
 * Everything is created inside gsap.matchMedia() so responsive toggles and
 * prefers-reduced-motion revert cleanly to the untouched, static layout.
 *
 * In the builder canvas nothing auto-runs; the Motion tab calls
 * AvroMotion.preview(el, config) which is fully reverted afterwards.
 */
(function (root, factory) {
	var api = factory(root);

	if (typeof module === 'object' && module.exports) {
		module.exports = api;
	}

	root.AvroMotion = api;
})(typeof window !== 'undefined' ? window : this, function (root) {
	'use strict';

	var ATTR = 'data-avro-motion';
	var HIDE = 'data-avro-fouc';
	var SHAPES = 'path,line,polyline,polygon,rect,circle,ellipse';
	var TRANSFORM_PROPS = /^(x|y|z|xPercent|yPercent|scale|scaleX|scaleY|rotation|rotate|rotationX|rotationY|rotationZ|rotateX|rotateY|skewX|skewY|transformPerspective)$/;

	var data = root.AvroMotionData || { bps: [], mobileFirst: false, reducedMotion: true };
	var registry = {};
	var autoId = 0;
	var booted = false;

	/* ------------------------------------------------------------------ */
	/* Small helpers                                                       */
	/* ------------------------------------------------------------------ */

	function gsapLib() {
		return root.gsap;
	}

	function isNumeric(v) {
		return typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && !isNaN(Number(v)));
	}

	/*
	 * Property safety. GSAP sets any name that is not a CSS property directly
	 * on the element (el.href, el.innerHTML ...), so animation configs must
	 * never reach those sinks. Mirrors Avro_GSAP_Config::UNSAFE_PROPS (PHP),
	 * plus an allowlist applied per target in safeVars().
	 */
	var UNSAFE_PROPS = ['innerhtml', 'outerhtml', 'innertext', 'outertext', 'textcontent', 'nodevalue',
		'href', 'src', 'srcset', 'srcdoc', 'action', 'formaction', 'data', 'xlinkhref',
		'poster', 'codebase', 'cite', 'value', 'style', 'csstext',
		'attr', 'modifiers', 'keyframes', 'startat', 'callbackscope', 'id', 'classname'];

	// GSAP transform aliases / plugin vars that are not keys of element.style.
	var GSAP_PROPS = ['x', 'y', 'z', 'xPercent', 'yPercent', 'scale', 'scaleX', 'scaleY', 'scaleZ',
		'rotation', 'rotationX', 'rotationY', 'rotationZ', 'rotate', 'rotateX', 'rotateY', 'rotateZ',
		'skewX', 'skewY', 'autoAlpha', 'transformPerspective', 'svgOrigin', 'smoothOrigin', 'force3D',
		'text', 'scrambleText', 'drawSVG'];

	// Tween settings the engine itself puts into the vars object.
	var TWEEN_KEYS = ['duration', 'ease', 'delay', 'repeat', 'repeatDelay', 'yoyo', 'overwrite', 'stagger',
		'transformOrigin', 'immediateRender', 'clearProps'];

	function isUnsafeProp(p) {
		var k = String(p).replace(/-/g, '').toLowerCase();
		return k.indexOf('on') === 0 || UNSAFE_PROPS.indexOf(k) > -1;
	}

	/** Drop every key that is not a tween setting, GSAP alias, CSS var or CSS property of all targets. */
	function safeVars(vars, targets) {
		Object.keys(vars).forEach(function (k) {
			if (TWEEN_KEYS.indexOf(k) > -1 || GSAP_PROPS.indexOf(k) > -1) {
				return;
			}
			var ok = !isUnsafeProp(k) && (k.indexOf('--') === 0 || targets.every(function (t) {
				return t && t.style && (k in t.style);
			}));
			if (!ok) {
				delete vars[k];
			}
		});
		return vars;
	}

	function coerce(v) {
		return isNumeric(v) ? Number(v) : v;
	}

	function num(v, d) {
		return isNumeric(v) ? Number(v) : d;
	}

	function toArray(list) {
		return Array.prototype.slice.call(list || []);
	}

	function assign(target) {
		for (var i = 1; i < arguments.length; i++) {
			var src = arguments[i] || {};
			for (var k in src) {
				if (Object.prototype.hasOwnProperty.call(src, k)) {
					target[k] = src[k];
				}
			}
		}
		return target;
	}

	function escapeHtml(s) {
		return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
	}

	function query(scope, selector) {
		try {
			return toArray(scope.querySelectorAll(selector));
		} catch (e) {
			return [];
		}
	}

	/** Neutral counterpart of a CSS filter value, e.g. blur(8px) -> blur(0px). */
	function neutralFilter(v) {
		return String(v).replace(/([a-z-]+)\(([^)]*)\)/g, function (m, fn) {
			if (/^(brightness|contrast|saturate|opacity)$/.test(fn)) {
				return fn + '(1)';
			}
			if (fn === 'drop-shadow') {
				return 'drop-shadow(0px 0px 0px rgba(0,0,0,0))';
			}
			if (fn === 'hue-rotate') {
				return 'hue-rotate(0deg)';
			}
			return fn + '(0' + (fn === 'blur' ? 'px' : '') + ')';
		});
	}

	/** Neutral counterpart of a clip-path value (inset / circle only). */
	function neutralClip(v) {
		if (/^\s*inset\(/.test(v)) {
			return 'inset(0% 0% 0% 0%)';
		}
		if (/^\s*circle\(/.test(v)) {
			return String(v).replace(/circle\(\s*[^\s)]+/, 'circle(150%');
		}
		return null;
	}

	/* ------------------------------------------------------------------ */
	/* Compile: config -> plain description (pure, no DOM)                 */
	/* ------------------------------------------------------------------ */

	/**
	 * Property rows -> GSAP vars + engine specials.
	 */
	function rowsToVars(rows) {
		var vars = {};
		var special = {};
		var count = 0;

		(rows || []).forEach(function (row) {
			if (!row || !row.p) {
				return;
			}

			var p = row.p;
			var v = row.v === undefined || row.v === null ? '' : String(row.v);

			count++;

			switch (p) {
				case 'blur':
					vars.filter = 'blur(' + (isNumeric(v) ? v + 'px' : v) + ')';
					break;
				case 'counter':
					special.counter = num(v, 0);
					break;
				case 'scrollX':
					special.scrollX = true;
					break;
				case 'marquee':
					special.marquee = num(v, 20) || 20;
					break;
				case 'text':
					vars.text = v === '{text}' ? '{text}' : v;
					break;
				case 'scrambleText':
					vars.scrambleText = v === '' ? '{text}' : v;
					break;
				default:
					if (isUnsafeProp(p)) {
						count--;
						return;
					}
					vars[p] = coerce(v);
			}
		});

		return { vars: vars, special: special, count: count };
	}

	function compileTween(s, opts) {
		var method = s.method || 'fromTo';
		var f = rowsToVars(s.from);
		var t = rowsToVars(s.to);

		// The side the method needs is empty: use the other side.
		if (method === 'from' && !f.count && t.count) {
			f = t;
			t = rowsToVars([]);
		}
		if ((method === 'to' || method === 'set') && !t.count && f.count) {
			t = f;
			f = rowsToVars([]);
		}

		var vars = {
			duration: num(s.duration, 0.8),
			ease: s.ease || 'power3.out'
		};

		if (opts.delay) {
			vars.delay = opts.delay;
		}

		var adv = opts.adv || {};

		if (adv.origin) {
			vars.transformOrigin = adv.origin;
		}
		if (adv.perspective) {
			vars.transformPerspective = adv.perspective;
		}
		if (adv.repeat) {
			vars.repeat = adv.repeat;
		}
		if (adv.repeatDelay) {
			vars.repeatDelay = adv.repeatDelay;
		}
		if (adv.yoyo) {
			vars.yoyo = true;
		}
		if (adv.overwrite) {
			vars.overwrite = adv.overwrite === 'auto' ? 'auto' : true;
		}

		var fromVars = f.vars;
		var toVars = t.vars;

		// Filter / clip-path need explicit counterparts to interpolate.
		var pre = {};
		['filter', 'clipPath'].forEach(function (p) {
			var neutral = p === 'filter' ? neutralFilter : neutralClip;

			if (fromVars[p] !== undefined && toVars[p] === undefined) {
				var n = neutral(fromVars[p]);
				if (n) {
					if (method === 'fromTo') {
						toVars[p] = n;
					} else {
						pre[p] = n;
					}
				}
			} else if (toVars[p] !== undefined && fromVars[p] === undefined) {
				var n2 = neutral(toVars[p]);
				if (n2) {
					if (method === 'fromTo') {
						fromVars[p] = n2;
					} else {
						pre[p] = n2;
					}
				}
			}
		});

		if (adv.clearProps) {
			var keys = {};
			Object.keys(fromVars).concat(Object.keys(toVars)).forEach(function (k) {
				if (k === 'text' || k === 'scrambleText' || k === 'drawSVG') {
					return;
				}
				keys[TRANSFORM_PROPS.test(k) ? 'transform' : k === 'autoAlpha' ? 'opacity,visibility' : k] = true;
			});
			if (Object.keys(keys).length) {
				vars.clearProps = Object.keys(keys).join(',');
			}
		}

		var special = assign({}, f.special, t.special);

		if (f.special.counter !== undefined) {
			special.counter = { from: f.special.counter };
		} else if (t.special.counter !== undefined) {
			special.counter = { to: t.special.counter };
		}

		return {
			method: method,
			from: fromVars,
			to: toVars,
			pre: pre,
			vars: vars,
			special: special,
			count: f.count + t.count
		};
	}

	function compileStagger(st, split) {
		if (st) {
			var out = { each: num(st.each, 0.1) };
			if (st.from && st.from !== 'start') {
				out.from = st.from;
			}
			if (st.grid) {
				out.grid = 'auto';
			}
			if (st.ease) {
				out.ease = st.ease;
			}
			return out;
		}

		if (split) {
			return { each: split.type === 'chars' ? 0.025 : split.type === 'words' ? 0.06 : 0.12 };
		}

		return null;
	}

	/**
	 * Normalize a (sanitized) config into a build plan.
	 */
	function compile(cfg) {
		cfg = cfg || {};

		var plan = {
			trigger: cfg.trigger || 'load',
			target: cfg.target || { type: 'self' },
			split: cfg.split || null,
			scroll: cfg.scroll || null,
			interaction: cfg.trigger === 'hover' ? (cfg.hover || {}) : cfg.trigger === 'click' ? (cfg.click || {}) : null,
			off: cfg.off || [],
			main: null,
			steps: [],
			tl: { repeat: 0, yoyo: false }
		};

		var main = compileTween(cfg, { delay: num(cfg.delay, 0), adv: cfg.adv });

		if (main.count) {
			var stagger = compileStagger(cfg.stagger, cfg.split);
			if (stagger) {
				main.vars.stagger = stagger;
			}
			main.at = cfg.tl ? (cfg.tl.mainAt === '' || cfg.tl.mainAt === undefined ? 0 : coerce(cfg.tl.mainAt)) : 0;
			plan.main = main;
		}

		if (cfg.tl && Array.isArray(cfg.tl.steps)) {
			plan.tl.repeat = cfg.tl.repeat || 0;
			plan.tl.yoyo = !!cfg.tl.yoyo;

			cfg.tl.steps.forEach(function (step) {
				if (!step || step.hidden) {
					return;
				}
				var t = compileTween(step, {});
				if (!t.count) {
					return;
				}
				if (step.stagger) {
					t.vars.stagger = { each: num(step.stagger, 0.1) };
				}
				t.target = step.target || { type: 'self' };
				t.at = step.at === '' || step.at === undefined ? '>' : coerce(step.at);
				plan.steps.push(t);
			});
		}

		return plan;
	}

	/* ------------------------------------------------------------------ */
	/* Build: plan + element -> paused timeline                            */
	/* ------------------------------------------------------------------ */

	function resolveTargets(el, target) {
		target = target || { type: 'self' };

		if (target.type === 'children') {
			return toArray(el.children);
		}

		if (target.type === 'selector' && target.selector) {
			// scope: 'inside' = only inside this element, 'page' = whole page,
			// 'auto' (configs saved before 2.1) = inside first, then the page.
			if (target.scope === 'page') {
				return query(document, target.selector);
			}
			var inside = query(el, target.selector);
			return inside.length || target.scope === 'inside' ? inside : query(document, target.selector);
		}

		return [el];
	}

	function resolveTriggerEl(el, opt) {
		opt = opt || {};

		if (opt.el === 'parent' && el.parentElement) {
			return el.parentElement;
		}

		if (opt.el === 'selector' && opt.selector) {
			var found = query(document, opt.selector);
			return found[0] || el;
		}

		return el;
	}

	function svgShapes(targets) {
		var out = [];
		targets.forEach(function (t) {
			if (t.matches && t.matches(SHAPES)) {
				out.push(t);
			} else {
				out = out.concat(query(t, SHAPES));
			}
		});
		return out.length ? out : targets;
	}

	/** Resolve "{text}" tokens + escape text plugin values. */
	function resolveTextVars(vars) {
		if (vars.text !== undefined) {
			var text = vars.text;
			vars.text = function (i, t) {
				return escapeHtml(text === '{text}' ? t.textContent : text);
			};
		}

		if (vars.scrambleText !== undefined) {
			var scramble = vars.scrambleText;
			vars.scrambleText = function (i, t) {
				return {
					text: escapeHtml(scramble === '{text}' ? t.textContent : scramble),
					chars: 'upperAndLowerCase',
					speed: 0.4,
					revealDelay: 0.15
				};
			};
		}

		return vars;
	}

	/** Parse "1,250+" -> { prefix, value, suffix, decimals, sep }. */
	function parseNumberText(text) {
		var m = String(text).match(/-?\d+(?:[.,]\d+)*/);

		if (!m) {
			return null;
		}

		var raw = m[0].trim();
		var sep = /\d,\d{3}/.test(raw) ? ',' : /\d\.\d{3}(\D|$)/.test(raw) && raw.indexOf(',') > -1 ? '.' : '';
		var clean = sep === ',' ? raw.replace(/,/g, '') : sep === '.' ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(/\s/g, '');
		var decimals = (clean.split('.')[1] || '').length;

		return {
			prefix: text.slice(0, m.index),
			suffix: text.slice(m.index + m[0].length),
			value: parseFloat(clean) || 0,
			decimals: decimals,
			sep: sep
		};
	}

	function formatNumber(n, info) {
		var s = n.toFixed(info.decimals);

		if (info.sep) {
			var parts = s.split('.');
			parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, info.sep);
			s = parts.join(info.sep === ',' ? '.' : ',');
		}

		return info.prefix + s + info.suffix;
	}

	var easeCache = {};

	/**
	 * "cubic-bezier(a,b,c,d)" or an SVG path -> CustomEase; names pass through.
	 */
	function resolveEase(ease) {
		if (typeof ease !== 'string') {
			return ease;
		}

		var bezier = ease.match(/^cubic-bezier\(([^)]+)\)$/);
		var isPath = /^M/.test(ease);

		if ((!bezier && !isPath) || !root.CustomEase) {
			return bezier || isPath ? 'power3.out' : ease;
		}

		if (!easeCache[ease]) {
			easeCache[ease] = root.CustomEase.create('avroEase' + Object.keys(easeCache).length, bezier ? bezier[1] : ease);
		}

		return easeCache[ease];
	}

	/**
	 * Add one compiled tween to the timeline.
	 */
	function addTween(g, tl, t, targets, position, cleanups) {
		var vars = assign({}, t.vars);
		vars.ease = resolveEase(vars.ease);
		if (vars.stagger && vars.stagger.ease) {
			vars.stagger = assign({}, vars.stagger, { ease: resolveEase(vars.stagger.ease) });
		}
		var from = resolveTextVars(assign({}, t.from));
		var to = resolveTextVars(assign({}, t.to));

		if (from.drawSVG !== undefined || to.drawSVG !== undefined) {
			targets = svgShapes(targets);
		}

		// Only CSS properties / GSAP aliases may reach the targets (never DOM sinks).
		from = safeVars(from, targets);
		to = safeVars(to, targets);

		// Text plugins rewrite content: remember it for revert.
		if (from.text !== undefined || to.text !== undefined || from.scrambleText !== undefined || to.scrambleText !== undefined || t.special.counter) {
			targets.forEach(function (target) {
				var html = target.innerHTML;
				cleanups.push(function () {
					target.innerHTML = html;
				});
			});
		}

		if (Object.keys(t.pre).length) {
			g.set(targets, safeVars(assign({}, t.pre), targets));
		}

		// Horizontal scroll: move the track by its overflow width.
		if (t.special.scrollX) {
			to.x = function (i, target) {
				var parent = target.parentElement || target;
				return -Math.max(0, target.scrollWidth - parent.clientWidth);
			};
			vars.ease = vars.ease || 'none';
		}

		// Marquee: duplicate content once and loop it seamlessly.
		if (t.special.marquee) {
			var dur = Math.abs(t.special.marquee);
			var dir = t.special.marquee < 0 ? 1 : -1;

			targets.forEach(function (target) {
				var clones = toArray(target.children).map(function (child) {
					var c = child.cloneNode(true);
					c.setAttribute('aria-hidden', 'true');
					c.removeAttribute('id');
					target.appendChild(c);
					return c;
				});

				g.set(target, { display: 'flex', flexWrap: 'nowrap', width: 'max-content' });
				if (target.parentElement) {
					g.set(target.parentElement, { overflow: 'hidden' });
				}

				cleanups.push(function () {
					clones.forEach(function (c) {
						if (c.parentNode) {
							c.parentNode.removeChild(c);
						}
					});
				});

				var shift = function () {
					var gap = parseFloat(getComputedStyle(target).columnGap) || 0;
					return (target.scrollWidth + gap) / 2;
				};

				tl.fromTo(target, { x: dir < 0 ? 0 : function () { return -shift(); } }, {
					x: dir < 0 ? function () { return -shift(); } : 0,
					duration: dur,
					ease: 'none',
					repeat: -1
				}, position);
			});
		}

		// Count-up numbers (each target keeps its own prefix/suffix/format).
		if (t.special.counter) {
			targets.forEach(function (target) {
				var info = parseNumberText(target.textContent);

				if (!info) {
					return;
				}

				var start = t.special.counter.from !== undefined ? t.special.counter.from : info.value;
				var end = t.special.counter.to !== undefined ? t.special.counter.to : info.value;
				var proxy = { n: start };
				var sync = function () {
					target.textContent = formatNumber(proxy.n, info);
				};

				target.textContent = formatNumber(start, info);

				tl.to(proxy, {
					n: end,
					duration: vars.duration,
					ease: vars.ease,
					delay: vars.delay || 0,
					onUpdate: sync
				}, position);

				// ScrollTrigger.refresh() (resize) re-renders the timeline at its
				// start and restores it with callbacks suppressed: re-sync the text
				// afterwards, or a finished counter would show its start value.
				var ST = root.ScrollTrigger;
				if (ST && ST.addEventListener) {
					ST.addEventListener('refresh', sync);
					cleanups.push(function () {
						ST.removeEventListener('refresh', sync);
					});
				}
			});
		}

		var hasFrom = Object.keys(from).length > 0;
		var hasTo = Object.keys(to).length > 0;

		if (t.method === 'set') {
			if (hasTo) {
				// A set() at the start of a paused timeline would only apply on its
				// first render (scroll / play): apply it now so nothing flashes.
				var atStart = position === 0 || position === '0' || ((position === '' || position === undefined || position === '>' || position === '<') && tl.duration() === 0);
				tl.set(targets, assign(to, vars.transformOrigin ? { transformOrigin: vars.transformOrigin } : {}, atStart ? { immediateRender: true } : {}), position);
			}
			return;
		}

		if (t.method === 'from' && hasFrom) {
			tl.from(targets, assign(vars, from), position);
		} else if (t.method === 'to' && hasTo) {
			tl.to(targets, assign(vars, to), position);
		} else if (t.method === 'fromTo' && (hasFrom || hasTo)) {
			tl.fromTo(targets, from, assign(vars, to), position);
		}
	}

	/**
	 * Split text targets (SplitText) and return the pieces to animate.
	 */
	function splitTargets(g, targets, split, cleanups) {
		var SplitText = root.SplitText;

		if (!split || !SplitText) {
			return targets;
		}

		if (g.registerPlugin) {
			g.registerPlugin(SplitText);
		}

		var pieces = [];
		var type = split.type === 'chars' ? 'words,chars' : split.type === 'lines' ? 'lines' : 'words';
		var opts = { type: type, aria: 'auto' };

		if (split.mask) {
			opts.mask = split.type;
		}

		targets.forEach(function (target) {
			var s = SplitText.create ? SplitText.create(target, opts) : new SplitText(target, opts);
			pieces = pieces.concat(s[split.type] || []);
			cleanups.push(function () {
				s.revert();
			});
		});

		return pieces.length ? pieces : targets;
	}

	function scrollConfig(el, plan, tl) {
		var s = plan.scroll || {};
		var trigger = resolveTriggerEl(el, s);
		var out = {
			trigger: trigger,
			start: s.start || 'top 85%',
			animation: tl,
			invalidateOnRefresh: true
		};

		// A refresh (fonts loaded, window load, resize) reverts + invalidates the
		// timeline and re-renders it at time 0, which only restores tweens that
		// start at 0: staggered / later steps lose their start state and flash
		// their final state until their turn. Re-apply every start state for a
		// timeline that has not started yet (end -> start, events suppressed).
		if (!s.scrub) {
			out.onRefresh = function () {
				if (tl.progress() === 0 && !tl.isActive()) {
					tl.progress(1, true).progress(0, true);
				}
			};
		}

		if (s.end) {
			out.end = s.end;
		} else if (plan.main && plan.main.special.scrollX) {
			out.end = function () {
				var parent = el.parentElement || el;
				return '+=' + Math.max(0, el.scrollWidth - parent.clientWidth);
			};
		}

		if (s.scrub) {
			out.scrub = s.smooth ? s.smooth : true;
		} else {
			out.toggleActions = s.actions || 'play none none none';
			if (s.once) {
				out.once = true;
			}
		}

		if (s.pin) {
			out.pin = true;
			out.pinSpacing = s.pinSpacing !== false;
			out.anticipatePin = 1;
		}

		if (s.markers) {
			out.markers = true;
		}

		return out;
	}

	function attachInteraction(el, plan, tl, cleanups) {
		var opt = plan.interaction || {};
		var target = resolveTriggerEl(el, opt);
		var handlers = {};

		var toggle = function () {
			if (tl.progress() === 0 || tl.reversed()) {
				tl.play();
			} else {
				tl.reverse();
			}
		};

		if (plan.trigger === 'hover' && canHover()) {
			handlers.mouseenter = function () {
				if (opt.mode === 'restart') {
					tl.restart();
				} else {
					tl.play();
				}
			};
			if (opt.mode !== 'play' && opt.mode !== 'restart') {
				handlers.mouseleave = function () {
					tl.reverse();
				};
			}
			handlers.focusin = handlers.mouseenter;
			if (handlers.mouseleave) {
				handlers.focusout = handlers.mouseleave;
			}
		} else if (plan.trigger === 'hover') {
			// Touch screens have no reliable "leave": a tap toggles (or replays) instead,
			// so hover effects never get stuck in their hovered state.
			handlers.click = opt.mode === 'restart' || opt.mode === 'play' ? function () {
				tl.restart();
			} : toggle;
		} else {
			handlers.click = function () {
				if (opt.mode === 'play') {
					tl.play();
				} else if (opt.mode === 'restart') {
					tl.restart();
				} else {
					toggle();
				}
			};
			makeKeyboardClickable(target, handlers, cleanups);
		}

		Object.keys(handlers).forEach(function (ev) {
			target.addEventListener(ev, handlers[ev]);
		});

		cleanups.push(function () {
			Object.keys(handlers).forEach(function (ev) {
				target.removeEventListener(ev, handlers[ev]);
			});
		});
	}

	/** True on devices with a real hover pointer (mouse / trackpad). */
	function canHover() {
		return !root.matchMedia || root.matchMedia('(hover: hover)').matches;
	}

	var NATIVE_INTERACTIVE = 'a[href],button,input,select,textarea,summary,label';

	/**
	 * Click triggers on non-interactive elements (div, img ...): make them
	 * reachable and operable by keyboard (tabindex, role, Enter / Space).
	 * Added attributes are removed again on cleanup.
	 */
	function makeKeyboardClickable(target, handlers, cleanups) {
		if (!target.setAttribute || (target.matches && target.matches(NATIVE_INTERACTIVE))) {
			return;
		}

		var added = [];

		if (!target.hasAttribute('tabindex')) {
			target.setAttribute('tabindex', '0');
			added.push('tabindex');
		}
		if (!target.hasAttribute('role')) {
			target.setAttribute('role', 'button');
			added.push('role');
		}

		handlers.keydown = function (e) {
			if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
				e.preventDefault();
				handlers.click(e);
			}
		};

		cleanups.push(function () {
			added.forEach(function (a) {
				target.removeAttribute(a);
			});
		});
	}

	/**
	 * Build the timeline for one element. Must run inside a gsap context /
	 * matchMedia so everything it creates can be reverted.
	 *
	 * @return {{tl: object, st: object|null, cleanups: Function[]}}
	 */
	function buildCore(el, plan, opts) {
		var g = gsapLib();
		var cleanups = [];
		var preview = opts && opts.preview;

		var tl = g.timeline({
			paused: true,
			repeat: plan.tl.repeat || 0,
			yoyo: !!plan.tl.yoyo
		});

		if (plan.main) {
			var targets = resolveTargets(el, plan.target);
			targets = splitTargets(g, targets, plan.split, cleanups);

			if (targets.length) {
				addTween(g, tl, plan.main, targets, plan.main.at || 0, cleanups);
			}
		}

		plan.steps.forEach(function (step) {
			var targets = resolveTargets(el, step.target);
			if (targets.length) {
				addTween(g, tl, step, targets, step.at, cleanups);
			}
		});

		var st = null;

		if (!preview) {
			if (plan.trigger === 'scroll' && root.ScrollTrigger) {
				g.registerPlugin(root.ScrollTrigger);
				st = root.ScrollTrigger.create(scrollConfig(el, plan, tl));
			} else if (plan.trigger === 'hover' || plan.trigger === 'click') {
				attachInteraction(el, plan, tl, cleanups);
			} else if (plan.trigger === 'load') {
				tl.play();
				if (isInfinite(plan)) {
					pauseWhenOffscreen(el, tl, cleanups);
				}
			}
		}

		return { tl: tl, st: st, cleanups: cleanups };
	}

	/** Loops that never end (repeat -1, marquee) on the main tween, a step or the timeline. */
	function isInfinite(plan) {
		var tweens = (plan.main ? [plan.main] : []).concat(plan.steps);

		return plan.tl.repeat === -1 || tweens.some(function (t) {
			return t.vars.repeat === -1 || !!t.special.marquee;
		});
	}

	/** Infinite loops only run while visible (saves CPU / battery). */
	function pauseWhenOffscreen(el, tl, cleanups) {
		if (typeof root.IntersectionObserver !== 'function') {
			return;
		}

		var io = new root.IntersectionObserver(function (entries) {
			entries.forEach(function (entry) {
				if (entry.isIntersecting) {
					tl.resume();
				} else {
					tl.pause();
				}
			});
		}, { rootMargin: '100px' });

		io.observe(el);
		cleanups.push(function () {
			io.disconnect();
		});
	}

	function runCleanups(list) {
		for (var i = list.length - 1; i >= 0; i--) {
			try {
				list[i]();
			} catch (e) {
				/* ignore */
			}
		}
		list.length = 0;
	}

	/* ------------------------------------------------------------------ */
	/* Responsive                                                          */
	/* ------------------------------------------------------------------ */

	/**
	 * Media query where the animation is allowed (Bricks breakpoints).
	 * Returns "all" when enabled everywhere, "" when disabled everywhere.
	 */
	function enabledQuery(off) {
		if (!off || !off.length || !data.bps || !data.bps.length) {
			return 'all';
		}

		var mobileFirst = !!data.mobileFirst;

		// Order from the base breakpoint outwards: desktop-first = widest first.
		var bps = data.bps.slice().sort(function (a, b) {
			return mobileFirst ? a.width - b.width : b.width - a.width;
		});
		var ranges = [];

		bps.forEach(function (bp, i) {
			if (off.indexOf(bp.key) > -1) {
				return;
			}

			var next = bps[i + 1];
			var q = [];

			if (mobileFirst) {
				// Applies from its own width (base: from 0) up to the next larger breakpoint.
				if (i > 0) {
					q.push('(min-width: ' + bp.width + 'px)');
				}
				if (next) {
					q.push('(max-width: ' + (next.width - 1) + 'px)');
				}
			} else {
				// Applies up to its own width (base: no limit) down to the next smaller one.
				if (i > 0) {
					q.push('(max-width: ' + bp.width + 'px)');
				}
				if (next) {
					q.push('(min-width: ' + (next.width + 1) + 'px)');
				}
			}

			ranges.push(q.length ? q.join(' and ') : 'all');
		});

		if (!ranges.length) {
			return '';
		}

		return ranges.indexOf('all') > -1 ? 'all' : ranges.join(', ');
	}

	/* ------------------------------------------------------------------ */
	/* Frontend init                                                       */
	/* ------------------------------------------------------------------ */

	function elementKey(el) {
		if (!el.__avroMotionId) {
			el.__avroMotionId = el.id || el.getAttribute('data-id') || 'avro-motion-' + ++autoId;
		}
		return el.__avroMotionId;
	}

	function reveal(el) {
		if (el.hasAttribute && el.hasAttribute(HIDE)) {
			el.removeAttribute(HIDE);
		}
	}

	/**
	 * Live instances: { el, key, plan, mm, built, trigger }. Lets us rebuild
	 * (line splits after resize), restart (popups) and destroy (elements
	 * removed by Bricks AJAX) without touching other elements.
	 */
	var instances = [];

	function inClosedPopup(el) {
		return !!(el.closest && el.closest('.brx-popup.hide'));
	}

	function initElement(el, opts) {
		var g = gsapLib();
		var cfg;

		opts = opts || {};

		if (el.__avroMotionInit) {
			return;
		}

		try {
			cfg = JSON.parse(el.getAttribute(ATTR));
		} catch (e) {
			el.__avroMotionInit = true;
			reveal(el);
			return;
		}

		var plan = compile(cfg);

		// Load animations inside a closed Bricks popup would play while nobody
		// can see them: keep them hidden and build when the popup opens.
		if (plan.trigger === 'load' && !opts.force && inClosedPopup(el)) {
			return;
		}

		el.__avroMotionInit = true;

		var q = enabledQuery(plan.off);
		var key = elementKey(el);

		if (!q || (!plan.main && !plan.steps.length)) {
			reveal(el);
			return;
		}

		var inst = { el: el, key: key, plan: plan, mm: null, built: null, trigger: plan.trigger };
		var conditions = { ok: q, reduce: '(prefers-reduced-motion: reduce)' };

		inst.build = function () {
			inst.mm = g.matchMedia();
			inst.mm.add(conditions, function (ctx) {
				var c = ctx.conditions;

				if (!c.ok || (data.reducedMotion && c.reduce)) {
					reveal(el);
					return;
				}

				var built;

				try {
					built = buildCore(el, plan, {});
				} catch (e) {
					if (root.console) {
						root.console.warn('[Avro Motion]', key, e);
					}
					reveal(el);
					return;
				}

				inst.built = built;
				registry[key] = built;
				reveal(el);

				return function () {
					runCleanups(built.cleanups);
					inst.built = null;
					if (registry[key] === built) {
						delete registry[key];
					}
				};
			});
		};

		inst.destroy = function () {
			if (inst.mm) {
				inst.mm.revert();
				inst.mm = null;
			}
		};

		instances.push(inst);
		inst.build();
	}

	/**
	 * Line splits depend on the element width: re-split + rebuild after the
	 * viewport width changes, keeping the animation where it was.
	 */
	function rebuildLineSplits() {
		instances.forEach(function (inst) {
			if (!inst.plan.split || inst.plan.split.type !== 'lines' || !inst.mm) {
				return;
			}

			var scrubbed = inst.plan.trigger === 'scroll' && inst.plan.scroll && inst.plan.scroll.scrub;
			var progress = inst.built ? inst.built.tl.progress() : 0;

			inst.destroy();
			inst.build();

			if (inst.built && !scrubbed) {
				inst.built.tl.progress(progress);
			}
		});

		if (root.ScrollTrigger) {
			root.ScrollTrigger.refresh();
		}
	}

	/** Forget (and revert) instances whose element Bricks removed from the page. */
	function pruneDetached() {
		instances = instances.filter(function (inst) {
			if (inst.el.isConnected === false) {
				inst.destroy();
				return false;
			}
			return true;
		});
	}

	/** Popup opened: build its deferred elements, replay its load animations. */
	function onPopupOpen(popup) {
		if (!popup) {
			return;
		}

		initAll(popup, { force: true });

		instances.forEach(function (inst) {
			if (inst.trigger === 'load' && inst.built && popup.contains(inst.el)) {
				inst.built.tl.restart();
			}
		});

		if (root.ScrollTrigger) {
			root.ScrollTrigger.refresh();
		}
	}

	function registerPlugins(g) {
		['ScrollTrigger', 'SplitText', 'TextPlugin', 'ScrambleTextPlugin', 'DrawSVGPlugin', 'CustomEase'].forEach(function (name) {
			if (root[name]) {
				g.registerPlugin(root[name]);
			}
		});
	}

	function hasSplit(el) {
		return (el.getAttribute(ATTR) || '').indexOf('"split"') > -1;
	}

	function initAll(scope, opts) {
		var g = gsapLib();

		if (!g) {
			// GSAP missing: never leave content hidden.
			query(document, '[' + HIDE + ']').forEach(reveal);
			return;
		}

		registerPlugins(g);

		var els = query(scope || document, '[' + ATTR + ']');
		var later = [];

		// Build in DOM order (the order ScrollTriggers should be created in).
		els.forEach(function (el) {
			if (hasSplit(el)) {
				later.push(el);
			} else {
				initElement(el, opts);
			}
		});

		// Text splitting needs final fonts to measure lines correctly.
		if (later.length) {
			var done = false;
			var run = function () {
				if (done) {
					return;
				}
				done = true;
				later.forEach(function (el) {
					initElement(el, opts);
				});
				if (root.ScrollTrigger) {
					root.ScrollTrigger.refresh();
				}
			};

			if (document.fonts && document.fonts.ready) {
				document.fonts.ready.then(run);
				setTimeout(run, 1500);
			} else {
				run();
			}
		}
	}

	function isBuilderCanvas() {
		return /[?&]bricks=run/.test(root.location ? root.location.search : '') ||
			!!(document.body && document.body.classList && document.body.classList.contains('bricks-is-builder'));
	}

	function boot() {
		if (booted) {
			return;
		}
		booted = true;

		if (isBuilderCanvas()) {
			return;
		}

		initAll(document);

		if (root.ScrollTrigger) {
			root.addEventListener('load', function () {
				root.ScrollTrigger.refresh();
			});
		}

		// Content Bricks adds later (load more, infinite scroll, AJAX filters /
		// pagination, AJAX popups): build new elements, drop removed ones.
		var refreshTimer = null;
		var onNewContent = function () {
			clearTimeout(refreshTimer);
			refreshTimer = setTimeout(function () {
				pruneDetached();
				initAll(document);
				if (root.ScrollTrigger) {
					root.ScrollTrigger.refresh();
				}
			}, 50);
		};

		['bricks/ajax/nodes_added', 'bricks/ajax/query_result/displayed', 'bricks/ajax/load_page/completed',
			'bricks/ajax/pagination/completed', 'bricks/ajax/popup/loaded'].forEach(function (ev) {
			document.addEventListener(ev, onNewContent);
		});

		document.addEventListener('bricks/popup/open', function (e) {
			onPopupOpen(e && e.detail && e.detail.popupElement);
		});

		// Re-split line animations when the width changes (not on mobile URL-bar height changes).
		var lastWidth = root.innerWidth;
		var resizeTimer = null;
		root.addEventListener('resize', function () {
			if (root.innerWidth === lastWidth) {
				return;
			}
			lastWidth = root.innerWidth;
			clearTimeout(resizeTimer);
			resizeTimer = setTimeout(rebuildLineSplits, 250);
		});

		if (typeof CustomEvent === 'function') {
			document.dispatchEvent(new CustomEvent('avro-motion:ready', { detail: api }));
		}
	}

	/* ------------------------------------------------------------------ */
	/* Builder preview                                                     */
	/* ------------------------------------------------------------------ */

	/**
	 * Play a config on an element without triggers; everything is reverted
	 * by handle.revert() (and automatically after playing unless hold).
	 *
	 * @param {Element} el
	 * @param {object}  cfg   Raw builder config.
	 * @param {object}  opts  { hold, onUpdate(time, duration), onComplete, paused }
	 */
	function preview(el, cfg, opts) {
		var g = gsapLib();
		opts = opts || {};

		if (!g || !el) {
			return null;
		}

		registerPlugins(g);

		var built = null;
		var timer = null;
		var plan = compile(sanitizeLoose(cfg));
		var ctx = g.context(function () {
			built = buildCore(el, plan, { preview: true });
		});

		var handle = {
			tl: built ? built.tl : null,
			duration: built ? built.tl.duration() : 0,
			reverted: false,
			revert: function () {
				if (handle.reverted) {
					return;
				}
				handle.reverted = true;
				clearTimeout(timer);
				if (built) {
					built.tl.kill();
				}
				ctx.revert();
				if (built) {
					runCleanups(built.cleanups);
				}
			}
		};

		if (!built) {
			return handle;
		}

		var tl = built.tl;

		if (opts.onUpdate) {
			tl.eventCallback('onUpdate', function () {
				opts.onUpdate(tl.time(), tl.duration());
			});
		}

		tl.eventCallback('onComplete', function () {
			if (opts.onComplete) {
				opts.onComplete();
			}
			if (!opts.hold) {
				timer = setTimeout(handle.revert, 700);
			}
		});

		if (!opts.paused) {
			tl.play(0);
		}

		return handle;
	}

	/**
	 * Builder configs are unsanitized: drop disabled sections the way the
	 * PHP sanitizer does, so previews match the frontend.
	 */
	function sanitizeLoose(raw) {
		var c = assign({}, raw || {});

		if (c.split && !c.split.on) {
			delete c.split;
		}
		if (c.stagger && !c.stagger.on) {
			delete c.stagger;
		}
		if (c.tl && !c.tl.on) {
			delete c.tl;
		}
		return c;
	}

	/* ------------------------------------------------------------------ */
	/* Public API                                                          */
	/* ------------------------------------------------------------------ */

	function find(idOrEl) {
		if (!idOrEl) {
			return null;
		}
		if (typeof idOrEl !== 'string') {
			return registry[elementKey(idOrEl)] || null;
		}
		return registry[idOrEl] || registry['brxe-' + idOrEl] || null;
	}

	function control(method) {
		return function (idOrEl) {
			var b = find(idOrEl);
			if (b && b.tl) {
				b.tl[method]();
			}
			return b ? b.tl : null;
		};
	}

	var api = {
		version: data.version || '',
		compile: compile,
		enabledQuery: enabledQuery,
		parseNumberText: parseNumberText,
		formatNumber: formatNumber,
		neutralFilter: neutralFilter,
		preview: preview,
		init: initAll,
		get: function (idOrEl) {
			var b = find(idOrEl);
			return b ? b.tl : null;
		},
		play: control('play'),
		pause: control('pause'),
		reverse: control('reverse'),
		restart: control('restart'),
		/** Play if at the start or reversed, otherwise reverse (for buttons). */
		toggle: function (idOrEl) {
			var b = find(idOrEl);
			if (b && b.tl) {
				if (b.tl.progress() === 0 || b.tl.reversed()) {
					b.tl.play();
				} else {
					b.tl.reverse();
				}
			}
			return b ? b.tl : null;
		},
		refresh: function () {
			if (root.ScrollTrigger) {
				root.ScrollTrigger.refresh();
			}
		},
		_registry: registry,
		_setData: function (d) {
			data = d;
		}
	};

	if (typeof document !== 'undefined' && root.addEventListener) {
		if (document.readyState === 'loading') {
			document.addEventListener('DOMContentLoaded', boot);
		} else {
			boot();
		}
	}

	return api;
});
