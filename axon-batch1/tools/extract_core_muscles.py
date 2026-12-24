"""Export the trunk muscles used by the core series from the pinned Z-Anatomy muscle FBX.

Usage: python -I extract_core_muscles.py MuscularSystem.fbx assets/core-muscles.glb   (needs the `bpy` package)
"""
import hashlib
import sys
from pathlib import Path

import bpy

source, dest = map(Path, sys.argv[-2:])
with source.open('rb') as handle:
    if hashlib.file_digest(handle, 'sha256').hexdigest() != '4c19df534d5d84aabbce08604306aa0485b43e8a2483c72a95b569e1dfea2279':
        raise ValueError('Unexpected Z-Anatomy source revision')

names = {'Diaphragm': ('diaphragm', 7000)}
for side in 'lr':
    names |= {
        f'Gluteus maximus muscle.{side}': (f'gluteus_{side}', 3500),
        f'Longissimus thoracis muscle.{side}': (f'erector_lon_{side}', 2500),
        f'Iliocostalis lumborum muscle.{side}': (f'erector_ill_{side}', 1800),
        f'Iliocostalis thoracis muscle.{side}': (f'erector_ilt_{side}', 1800),
        f'Spinalis thoracis muscle.{side}': (f'erector_spi_{side}', 1200),
        f'Quadratus lumborum muscle.{side}': (f'quadratus_{side}', 2500),
        f'Multifidus lumborum muscle.{side}': (f'multifidus_lum_{side}', 2820),
        f'Multifidus thoracis muscle.{side}': (f'multifidus_tho_{side}', 2500),
        f'Transversus abdominis muscle.{side}': (f'tva_{side}', 3500),
        f'Rectus abdominis muscle.{side}': (f'rectus_{side}', 3500),
        f'External abdominal oblique muscle.{side}': (f'obliques_ext_{side}', 3500),
        f'Internal abdominal oblique muscle.{side}': (f'obliques_int_{side}', 2500),
    }

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.fbx(filepath=str(source.resolve()))
bpy.ops.object.select_all(action='DESELECT')
for source_name, (name, faces) in names.items():
    original = bpy.data.objects[source_name]
    mesh = original.data.copy()
    mesh.transform(original.matrix_world)
    mesh.materials.clear()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    if len(mesh.polygons) > faces:
        modifier = obj.modifiers.new('Decimate', 'DECIMATE')
        modifier.ratio = faces / len(mesh.polygons)
        bpy.ops.object.modifier_apply(modifier=modifier.name)
    for face in obj.data.polygons:
        face.use_smooth = True
dest.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(dest.resolve()), export_format='GLB', use_selection=True,
                          export_materials='NONE', export_texcoords=False, export_yup=True)
