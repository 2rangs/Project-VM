# User model packs (local-only)

The team cams render **original, procedurally-built models** by default. This folder is an **optional,
local-only** drop-in point for your own glTF models — like a football manager's face/kit packs: the
app ships **no models**, downloads nothing, and distributes nothing. Whatever you put here is loaded
at runtime into generic slots and is **never committed** to the repo.

## How to use

1. Put your models and a `pack.json` here (dev) or in the app's user-data folder `mods/models/`
   (installed app). Copy `pack.example.json` → `pack.json` and edit it.
2. Fill the slots you want: 3rd-person characters (by agent id or role), first-person arms, weapons,
   and the spike / ability props. Any slot you leave out falls back to the original procedural model.
3. The app validates the pack at load. Errors are shown per slot and field (in Korean) in the dev
   model-pack viewer; one broken entry never breaks the others.

## What you put here is your responsibility

This is local content you install yourself. The app does not check or distribute it. Use models you
have the right to use — your own original work, or properly-licensed models. See `docs/MODEL_PACKS.md`
for how to export from Blender (glTF 2.0, +Y up, skin included) and map bones/clips.

**Nothing in this folder except this README and `pack.example.json` is committed** (see `.gitignore`).
