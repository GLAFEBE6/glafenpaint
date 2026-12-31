# GlafenPaint v14.8

GlafenPaint is a free, offline pixel and sprite paint tool by GlafenTech LLC.
It runs in your web browser straight from a single HTML file. There is nothing
to install, it works with no internet connection, and your files stay on your
own computer.

- **Try it online:** <https://glafebe6.github.io/glafenpaint/>
- **Download for offline use:** [Releases](https://github.com/GLAFEBE6/glafenpaint/releases) (get `GlafenPaint-v14.8.zip`)
- **Website:** <https://glafentech.com>

## Run it offline

1. Download `GlafenPaint-v14.8.zip` from the [Releases](https://github.com/GLAFEBE6/glafenpaint/releases) page.
2. Unzip it. Right-click the zip and choose "Extract All...".
3. Open the `GlafenPaint-v14.8` folder and double-click `GlafenPaint.html`.
4. It opens in your default web browser: Chrome, Edge, Brave, or Firefox.

The zip also includes the app icons and a README with beginner steps for making
a Windows desktop shortcut with the GlafenPaint icon.

## Files in this repository

| File | What it is |
| --- | --- |
| `index.html` | GlafenPaint, served as the live editor. |
| `GlafenPaint.html` | The same program, under its original file name. |
| `icons/` | App icons: `GlafenPaint_icon_B.ico`, `GlafenPaint_icon_B_256.png`, `GlafenPaint_icon_B_512.png`. |
| `LICENSE.txt` | The GlafenPaint license. |

## Quick start

- Pick a tool from the left column. Left-click draws with the primary color, and right-click draws with the secondary color.
- Main tools: Pencil (P), Eraser (E), Fill (F), Eyedropper (I), Brush (B), Airbrush (K), Text (T), Rectangle select (M), and Measure (D).
- Rectangle and circle tools have a Square or Circle checkbox to keep a true square or true circle. The line tool has an "Adjust ends" checkbox: when checked, drag the handles on a line's ends before it is set (modern Paint); unchecked, the line is set on mouse-up, like classic MS Paint.
- Line, Curve, Rectangle, and Circle have a Size slider for stroke thickness, matching the Brush tool (1 to 16).
- Below the tools are Flip H, Flip V, Rotate +90, Rotate -90, Copy, Cut, Paste, and Del.
- While you drag a line, rectangle, circle, selection, or text box, the bottom bar shows its size (w and h) and the x and y of where the drag started and where it ends.
- The right side pane holds Layers, Animation, Preview, Frame grid, Palette, Measure, and Sprite check.
- Layers can add drawing layers, choose the layer you paint on, change opacity, and hide or show a layer. A visible layer shows On; a hidden layer shows Off. Click Canvas to leave Measure and paint again. Click Measurements to use the Measure tool.
- Zoom goes from 0.1× to 16×, including the slider, +/− buttons, keyboard, and Ctrl+wheel.
- Measure (D) is non-destructive. Calibrate with two clicks on a known length, then measure Distance, Circle, Arc, Angle, or a polyline. Hold Shift to snap to horizontal, vertical, or 45 degrees. Snap nodes is on by default and pulls to nearby endpoints and circle or arc centers. Hold Alt to bypass node snap. The Measurements overlay can be shown or hidden from the Layers pane or the Measure pane. Copy CSV or TSV, or export an annotated PNG or a 1:1 SVG without changing the canvas. Include labels can be turned off for bare CAD geometry.
- Click the "Shortcuts" button at the top to see every keyboard shortcut.

## What's new

- Airbrush Light and Shadow no longer leave a dark halo on transparent layers. Soft edges keep the light or shadow color, and the fade is in the alpha.

## Version

GlafenPaint v14.8, December 31, 2026.

## License

Free to use; not for resale. See [LICENSE.txt](LICENSE.txt) for the full license.

(c) 2026 GlafenTech LLC
