"""Render the kit scene at its original camera without the background ocean."""

from pathlib import Path

import bpy


scene = bpy.context.scene
assert scene.camera and scene.camera.data.type == 'ORTHO'
bpy.data.collections['Ocean'].hide_render = True
scene.render.film_transparent = True
scene.render.resolution_x = 1920
scene.render.resolution_y = 1080
scene.render.resolution_percentage = 100
scene.cycles.samples = 32
scene.cycles.use_denoising = True
scene.render.image_settings.file_format = 'WEBP'
scene.render.image_settings.color_mode = 'RGBA'
scene.render.image_settings.quality = 91

root = Path(__file__).resolve().parents[2]
output = root / 'public' / 'islands' / 'art' / 'islands.webp'
output.parent.mkdir(parents=True, exist_ok=True)
scene.render.filepath = str(output)
bpy.ops.render.render(write_still=True)
