# Sakura garden

A Japanese garden at dusk, made in Blender with the add-on in [`../../blender`](../../blender). It plays at
https://mpeg-sd.org/viewer/?scene=garden.

- `japanese_garden.blend` is the finished working file. Open it in Blender 4.5 with the add-on installed to see how each part is set up.
- `build/` holds the Python scripts that make the garden from nothing: plants, buildings, ground, textures, baked light, movement and sound.
- `sounds/` and `textures/` are written by these scripts. The melody is "Sakura Sakura", a folk song of the Edo period, played by
  synthesised instruments.

## Build it

```
build/all.sh            # scene, baked light and the finished files
build/all.sh assemble   # the same with the light that was baked before
build/all.sh author     # only the MPEG-I features and the scene file
```

The script runs in Git Bash on Windows and expects Blender 4.5 in its standard folder. It also writes the smaller versions for phones and
televisions, for which it needs Python with Pillow and NumPy.

The visitor is the scan of a real person. Please don't use the figure or its textures outside of this garden.

It comes from an avatar container (ARF, ISO/IEC 23090-39) that is not in this repository. To build the garden again, put
your own `.arfz` file into `avatar/`, and enter the names of its meshes in the tables `PARTS` and `HEAD` of `build/arf.py`. Everything else can
be tried out in the `.blend` file.
