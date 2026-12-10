# UI Design System
- Professional university/engineering dashboard, not sci-fi decoration.
- Tablet-first responsive `/door` and `/dashboard`.
- Large status typography; critical state never conveyed by color alone.
- Critical controls show immediate confirmation/feedback.
- Arabic/English layout-safe; implementation may begin English-first if schedule requires.
- Prefer semantic HTML/native accessible controls and avoid decorative delays.
- Shared semantic states: success, warning, danger, neutral, offline.

## F-05 theme

The source of truth is `apps/web/app/theme.css`. Reuse these semantic properties across tablet and dashboard surfaces. `@theme inline` exposes the same properties as Tailwind utilities.

| Role | Initial value |
| --- | --- |
| Canvas, panel, raised surface | `#0B1220`, `#141E2D`, `#1C2839` |
| Primary and muted text | `#F3F6FC`, `#A8B4C7` |
| Brand accent | `#F97316` |
| Neutral, success, warning, danger, offline | `#93C5FD`, `#4ADE80`, `#FACC15`, `#FB7185`, `#94A3B8` |

Use the interface font stack, a `0.25rem` spacing unit, `1rem` panel corners, and `0.625rem` control corners. A panel uses one offset shadow for depth. Controls have a minimum `3rem` block size and a visible focus outline. Status changes can use one brief transition when reduced motion is off.

The door screen pairs an icon with a visible headline and instruction. Card recognition, confirmed passage, and attendance credit each have their own copy. Keep copy centralized and use logical spacing and alignment so another locale can supply its own language and direction.

## Orfio logo

The approved A1.1 SVG exports in `apps/web/public/brand` are available to all web routes under `/brand/`. Use `orfio-horizontal-dark.svg` on dark surfaces and `orfio-horizontal-light.svg` on light surfaces. Use the corresponding `orfio-symbol-*.svg` when only the compact mark fits. Preserve the artwork's proportions and use “Orfio” as the accessible name when the logo stands alone.

The app-wide favicon in `apps/web/app/icon.svg` uses the same approved symbol paths and follows the browser's light or dark color scheme.
