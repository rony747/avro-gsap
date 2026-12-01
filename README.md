# Avro GSAP Motion

A Bricks Builder addon that adds a **GSAP Motion** panel to every element, so you can build GSAP animations without writing code.

## Features

- Presets plus From / To / FromTo / Set animations
- ScrollTrigger: scrub, pin, markers and playback modes
- Triggers: page load, scroll, hover, click, or manual (JS API)
- SplitText (lines, words, chars), typewriter, scramble text, counters, marquee and horizontal scroll
- Stagger and multi-step timelines with a visual editor
- Turn animations off per breakpoint; respects reduced-motion settings
- Site-wide Motion Library, plus export/import and code generation

GSAP 3.15 and its plugins are bundled. Each page only loads the plugins it uses.

## Requirements

- WordPress 6.0+
- PHP 7.4+
- The Bricks Builder theme (tested with 2.5)

## Usage

1. Install the plugin folder in `wp-content/plugins/` and activate it.
2. In Bricks, select an element and open **Content → GSAP Motion**.
3. Pick a preset or set up your own animation, choose a trigger, and save.

Settings are under **Settings → Avro GSAP Motion**.

### JavaScript API

```js
AvroMotion.play('brxe-abc123');
AvroMotion.reverse('brxe-abc123');
AvroMotion.restart('brxe-abc123');
AvroMotion.get('brxe-abc123');   // the GSAP timeline
AvroMotion.refresh();            // ScrollTrigger.refresh()
```

## License

GPL-2.0-or-later
