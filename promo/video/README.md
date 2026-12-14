# Video source (HyperFrames)

`index.html` is the ad, written as a HyperFrames composition (HTML rendered to MP4, 1080x1920, 30 fps, 39 s).

Render (needs Node 22.19+ and FFmpeg):

```
mkdir work && cd work
npx hyperframes init . --non-interactive
# replace index.html with ../video/index.html
npx hyperframes render -o ../out/good-roommate-promo.mp4
```

Rendered files go in `../out/` (not tracked by git). The scene timing and the word-by-word captions in `index.html` are timed to one recorded voiceover (about 39 s). The recording itself is not in the repo: to use a different voice, add it as an `<audio id="vo" src="assets/vo.m4a" data-start="0" data-duration="39.2" data-track-index="2">` clip and retime the scenes and the `CAPS` list to its word timings (`npx hyperframes transcribe` gives them).
