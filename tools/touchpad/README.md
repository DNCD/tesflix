# Touch controller drawing

`bake.mjs` turns a 3D model of a controller into the line drawing the app shows as its
on-screen touch controller. It needs only Node. There are two drawings:

| Drawing | Shown for | Config | Output |
| --- | --- | --- | --- |
| DualSense | a PlayStation | `dualsense.json` | `public/touchpad-model.js` |
| Xbox controller | Xbox, PC games, GeForce NOW | `xbox.json` | `public/touchpad-model-xbox.js` |

## Re-bake

1. Download the models as **GLB, 1k textures** into `model/` (the folder is not in git):
   - [Playstation 5 Dualsense](https://sketchfab.com/3d-models/playstation-5-dualsense-878c1f882808477ab81c2fe86d5a3936)
     by AHarmlessPotato (CC BY 4.0), as `model/playstation_5_dualsense.glb`
   - [Xbox Inalambric Controller (Black)](https://sketchfab.com/3d-models/xbox-inalambric-controller-black-29cc9624894a4f2cae7d2a675044db45)
     by Chistodrako._. (CC BY 4.0), as `model/xbox_inalambric_controller_black.glb`
2. Run:

   ```
   node bake.mjs --config dualsense.json --pitch 94 --yaw 0 --fov 5.5 --js ../../public/touchpad-model.js
   node bake.mjs --config xbox.json --pitch 94 --yaw 0 --fov 5.5 --js ../../public/touchpad-model-xbox.js
   ```

`--pitch` tilts the camera from the player's side over the top: 90 is straight down, and more
shows the triggers. `--yaw` turns it about the face. `--fov` is the lens: small means flat and
large means strong perspective. Add `--out check.svg` to look at the drawing on its own.

## How it works

The bake renders a label image, where each pixel records which part it shows. It then traces
the border of every named region and smooths each border into curves:

- the outline
- each button
- the touchpad
- the side-panel seams

So there are no stray lines from the mesh.

Each config holds everything specific to its model:

| Key | What it sets |
| --- | --- |
| `up` / `front` | the model's axes: a name (`-z`), or `x,y,z` for a model that sits at an angle |
| `parts` | which piece is which button. `"x+1"` adds lines to button `x`; `"name*"` matches a name prefix. |
| `features` | the body regions to outline, each a mesh or points on the shell |
| `featureParts` | the regions that are buttons (bumpers and triggers moulded into the shell) |
| `sticks` | the stick pieces, one or a list per stick. The bake measures their axis and profile so the app can draw them live. |
| `symbols` | where the face symbols go; `keys` names the four face buttons |
| `outlineSmooth` | outline stretches to iron flat |
| `credit` | the credit line |

## Using a different model

1. Run `--split --info` to list the pieces.
2. Run `--patchpng map.png` to see the body's surface patches.
3. Run `--probe "x,y,z"` to find a patch under a point.
4. Write a new config.
5. Add the baked file to `MODELS` in `public/touchpad.js`. Part names the app doesn't send as they are go in its `ALIAS` table.
