# Shape Studio

Shape Studio has 35 independent stages. Stage 1 uses `stages/colors-shapes`; Stages 2–35 use `stages/shape-stage-02` through `stages/shape-stage-35`.

Teachers sign in and create one one-hour link for all 35 stages. The host can manage stages from the visible 35-stage list. Both host and guests see each stage's current seat count; a full stage is marked 2/2. Guests choose a stage from the link; each stage has two shared guest spots, A and B. A third guest is blocked while both spots are occupied, but can choose another stage. An active guest renews their spot every 30 seconds; if they close the tab, the spot expires automatically after about two minutes. Reopening the same link in the same browser can reclaim the same spot during that grace period. Hosts can also reset guest spots for the selected stage. Guests share the stage's shapes on a large 6,000 × 4,000 canvas, with horizontal/vertical scrolling, drag-to-pan, pinch or button zoom, and a center divider.

## Firestore rules

The rules preserve Picture Stage access and add expiring, two-guest Shape Studio seats. Deploy them to the shared Firebase project before creating student links:

```powershell
firebase deploy --only firestore:rules --project picture-stage
```

## GitHub Pages

The `ayeenalt/shape-studio` repository is published from `main` and `/(root)`: <https://ayeenalt.github.io/shape-studio/>.
