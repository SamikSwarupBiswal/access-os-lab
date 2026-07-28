# Access OS Lab Design System

## Product character

Access OS should feel like a premium education SaaS product built for real classrooms:
calm, direct, trustworthy, and operationally precise. The interface relies on typography,
spacing, and real product state rather than decorative effects.

## Visual principles

- Use true white and pale cool-gray surfaces. Avoid dark cyber styling, mesh gradients,
  glassmorphism, glows, and decorative background objects.
- Keep one clear primary action per view.
- Show the real workflow as the visual proof. Do not add fake metrics, testimonials,
  dashboards, or customer logos.
- Prefer open bands, framed product surfaces, and list rows over generic card grids.
- Use color semantically and never as the only state indicator.

## Color tokens

| Token | Value | Role |
|---|---:|---|
| Canvas | `#F7F8FA` | Page and app background |
| Surface | `#FFFFFF` | Primary working surfaces |
| Ink | `#111318` | Headlines and primary text |
| Muted ink | `#5E6470` | Supporting copy |
| Quiet ink | `#7C828D` | Tertiary labels |
| Border | `#D9DDE5` | Rules and component outlines |
| Strong border | `#BBC2CE` | Hovered and emphasized outlines |
| Primary | `#0B57F0` | Primary actions and focus |
| Primary hover | `#0848C9` | Primary hover/pressed state |
| Primary soft | `#EEF4FF` | Selected and focused backgrounds |
| Success | `#087A42` | Connected and safe states |
| Success soft | `#ECF8F1` | Safe-state background |
| Warning | `#A84B08` | Paused and attention states |
| Warning soft | `#FFF5E8` | Paused-state background |
| Danger | `#D92D20` | Stop/end/deny actions |
| Danger hover | `#B42318` | Destructive hover/pressed state |
| Danger soft | `#FFF1F0` | Destructive supporting surface |

## Typography

- Font stack: `"Segoe UI Variable", "Inter", "Segoe UI", system-ui, sans-serif`.
- Display headings: 700 weight, tight but readable tracking, 0.98–1.08 line height.
- Product headings: 650–700 weight, 1.15 line height.
- Body: 16–18px, 1.55–1.7 line height, 60–72 character measure.
- UI labels: 13–14px, 600 weight. Avoid tiny uppercase labels.
- Room codes and timers: `"Cascadia Mono", "SFMono-Regular", Consolas, monospace`,
  tabular figures.

## Geometry and spacing

- Use a 4px/8px spacing rhythm.
- Core spacing: 8, 12, 16, 24, 32, 48, 64, 80px.
- Inputs and buttons are at least 48px high.
- Standard radius: 10px. Large product surfaces: 14px. Do not make every element pill-shaped.
- Use crisp 1px borders. Elevation is restrained: `0 16px 48px rgb(17 24 39 / 8%)`.

## Interaction

- Focus rings use a 3px soft-primary halo plus the primary border.
- Hover and pressed states must not change layout bounds.
- Micro-interactions run 150–220ms and animate only opacity, color, border, and transform.
- Respect `prefers-reduced-motion`.
- All icon-only controls have accessible names and at least a 44px hit target.
- Errors use `role="alert"`; passive notices use `aria-live="polite"`.

## Icon system

- Use one 1.8px rounded-stroke SVG family with `currentColor`.
- Default sizes: 18px inline, 22px controls, 28–32px state illustrations.
- No emoji or raster icons.
