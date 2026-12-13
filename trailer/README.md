# Code City trailer

`code-city-trailer.mp4`: 47.7 s, 1920x1080, 30 fps, H.264 video + AAC music (plays on X, Reddit, anywhere). Not committed (48 MB); `code-city-theme.m4a` is the music alone. Regenerate:

```bash
# with a city running (any repo): records real frames with a fake clock, one 1/30 s step per frame, on the GPU
node scripts/trailer.mjs http://127.0.0.1:4300/ /tmp/frames 30 1280 720 1.5
swift scripts/encode.swift /tmp/frames /tmp/silent.mp4 30
python3 -I scripts/music.py /tmp/music.wav 47.7 && afconvert -f m4af -d aac -b 192000 /tmp/music.wav /tmp/music.m4a
swift scripts/mux.swift /tmp/silent.mp4 /tmp/music.m4a trailer/code-city-trailer.mp4
```

The music is synthesised by `scripts/music.py` (standard library only, no samples, so no licensing issue): a calm A-minor ambient pad, soft bass and sparse plucks at 72 bpm. The trace segment shows only the first 3 hops at 2 s each.

Everything on screen is the real city of the repo (here: recall-agent). The "128 files depend on it" caption is read from the page (blast radius of the most-imported product file), not typed in.

## Post text

**X** (video + one line):
I built Code City: point it at any repo and it becomes a live 3D night city. File = building, function = window, import = road. It traces requests through the call graph, shows blast radius, and time-travels from an empty repo to today. Read-only, runs locally. github.com/Shivansh-Raj/Code_City

**Reddit** (r/programming, r/coolgithubprojects, r/webdev; check each sub's self-promotion rules first):
Title: I made a tool that turns a git repo into a live 3D night city (files = buildings, imports = roads)
Body: Code City analyzes a repo (Python exact via ast; JS/TS, Go, Java, Rust and more via tree-sitter), lays it out as a city, and lets you: follow a request through the static call graph (unknown calls are shown as unknown, never invented), see the blast radius of any file, spot import cycles and risky files, and scrub through the git history from an empty city to today. It only reads your repo, never runs its code, and serves on localhost. Limits I know about: trace is static (dynamic dispatch shows as "?"), trace covers Python and JS/TS only. Source: github.com/Shivansh-Raj/Code_City
