# Redesign review: design, motion and animation (2026-12-25)

Passes run: impeccable detector on the served pages (0 findings), Playwright accessibility audit (light and dark), design-motion-principles (weighted to restraint, for a productivity tool), find-animation-opportunities, review-animations and improve-animations (Emil Kowalski), and a frame-by-frame look at a recording of the real extension.

## Fixed

| Finding | Fix |
|---|---|
| Changing titles overlapped mid-transition ("Declare your intent." under "How hard should the lock be?") | Title and kicker hand over in sequence; only the statement is carried |
| Selected segment's text had no background of its own, so contrast depended on a pseudo-element | The chosen label takes the fill once the thumb arrives |
| "Advanced" and "How this is counted" popped open | 160ms settle |

## Looked at and left alone

| Item | Why |
|---|---|
| Enter locks in and morphs the screen, though it starts from the keyboard | It happens a few times a day and the morph is the point of the design |
| Screen morph (420ms) is over the usual 300ms | Large movement, rare, and clicks are not blocked |
| Ruler handle animates `left`; section marker animates `width` | One tiny absolutely placed element each |
| Some hover colour changes are not gated to hover devices | Desktop extension |
| Reduced motion removes fades as well as movement | Instant is predictable, and existing tests expect it |
