# Video source (HyperFrames)

`index.html` is the same ad as `../ad.html`, written as a HyperFrames composition (HTML rendered to MP4, 1080x1920, 30 fps, 39 s).

Render (needs Node 22.19+ and FFmpeg):

```
mkdir work && cd work
npx hyperframes init . --non-interactive
# replace index.html with ../video/index.html
npx hyperframes render -o ../out/good-roommate-promo.mp4
```

Rendered files go in `../out/` (not tracked by git). Add the voiceover as an audio track afterwards, or as an `<audio id="vo" ...>` clip in `index.html`.
