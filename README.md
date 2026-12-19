# Shape Studio

Shape Studio has 35 independent stages. Stage 1 uses `stages/colors-shapes`; Stages 2–35 use `stages/shape-stage-02` through `stages/shape-stage-35`.

Teachers sign in, choose a stage, and create a one-hour link for up to two guests. The first two guests occupy spots A and B. A third guest is blocked while both spots are occupied. Guests share one board and can move any shape anywhere on it; the center line labels the two guest spots. Both spots free automatically when the link expires.

## Firestore rules

The rules preserve Picture Stage access and add expiring, two-guest Shape Studio seats. Deploy them to the shared Firebase project before creating student links:

```powershell
firebase deploy --only firestore:rules --project picture-stage
```

## GitHub Pages

The `ayeenalt/shape-studio` repository is published from `main` and `/(root)`: <https://ayeenalt.github.io/shape-studio/>.
