# Redesign, 22 October 2026

The owner's brief: the site looks old and is laptop-only; make the design as modern as it can be
without disturbing any content or any link.

## The guarantee

`scripts/snapshot-content.mjs` records every built page's visible words and every link, and
compares a later build with the recording. Before this redesign it recorded 267 pages; after it,
the comparison reported "267 pages, words and links identical". Run it again before any further
visual change:

```
npm run build
node scripts/snapshot-content.mjs save before.json     # on the old build
node scripts/snapshot-content.mjs compare before.json  # on the new one
```

Style, script and font files are ignored by the link comparison, since they are how a page is drawn
and not places a reader goes.

## What changed

- **Type.** Bricolage Grotesque (headings) and Figtree (text), self-hosted in `public/fonts/`
  (SIL Open Font License, licences alongside), so the content-security policy is unchanged.
  Both are Latin only. Hindi, Bengali, Tamil, Telugu, Arabic and Chinese use each system's own
  font; the stacks in `src/styles/i18n.css` are unchanged. The dyslexia-friendly setting still
  overrides both faces.
- **Colour.** Brand colours unchanged. Neutrals moved from warm paper to a cool indigo-tinted
  paper; dark mode is a deep indigo-black. All contrast tests still pass.
- **Size and space are fluid.** Type, spacing and radii scale with the screen (`clamp()` tokens in
  `tokens.css`), so inline-styled pages that used the large steps no longer waste a phone's width.
- **Header.** Sticky, translucent. Two rows: brand and tools, then the destinations as one row of
  pills that scrolls sideways on a phone. Only the destinations row stays pinned. One row on
  screens wider than 1580px. The current page is marked with `aria-current`. Search, Accessibility
  and Account become icons on a phone; their labels stay for screen readers.
- **Footer.** A deep band with rounded top, in every theme.
- **Landing, roadmap, lesson.** New hero, stat cards, track cards with a progress bar, roadmap rows
  that wrap on a phone, lesson headings with section rules.
- **Components.** Pill buttons, rounded cards with layered shadows, form fields with a focus ring.
- **Navigation.** Pages crossfade (`@view-transition`, 120 ms) and the header and Sky keep their
  place. Off for anyone who asked for less motion. There are no entrance fades: content is
  readable the moment it arrives.
- **Phone safety net.** Rules in `design.css` section 7 stop older inline-styled pages from
  overflowing a phone (grid minimums, tables, scroll boxes).

## Where the code is

`src/styles/design.css` holds presentation; `src/styles/tokens.css` holds theme colours (which the
Sky contrast test parses, so they stay plain hex). `src/layouts/Base.astro` has the header and
footer; `src/components/LessonView.astro` and `src/pages/index.astro` have the page layouts.

## How it was checked

A script drove Edge at 320, 390, 820 and 1440 px, light and dark, over 33 pages, and measured
sideways overflow: none. The same pages were checked with large text, the readable font, loose
spacing, high contrast and reduced motion switched on, at three widths: none.

## Not done

- Pages not individually redesigned (account, certification, admin, quiz and others) get the new
  tokens, type, buttons, cards and the overflow rules, but keep their own layouts.
- Sky's panel keeps its own styling, which already used the tokens.
- Tested in Chromium (Edge) only. Safari and iPhone, where `backdrop-filter`, `mask-image`, view
  transitions and dynamic viewport units behave a little differently, need a pass on a real device.
