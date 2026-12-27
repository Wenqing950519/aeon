"""Export the AEON Islands Kit scene to WebGL-ready world coordinates."""

from array import array
from gzip import GzipFile
from json import dumps
from math import cos, pi, radians, sin, sqrt
from pathlib import Path
from struct import pack
from sys import byteorder

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree


DOME = '01 • Observatory'
DISHES = '03 • Signal'
MARINE = 'Marine details'
LAND = [DOME, '02 • Exchange', DISHES, 'Causeways', MARINE, 'Boardwalks & details']
PAINTED_OCEAN = {'6cdbe6', '9aede9', 'ddffed', 'eaffff'}
Z_UP = Vector((0, 0, 1))
RAY_COUNT = 12
GOLDEN_ANGLE = pi * (3 - sqrt(5))
OCCLUSION_DIRECTIONS = [
    (sqrt(fraction) * cos(index * GOLDEN_ANGLE), sqrt(fraction) * sin(index * GOLDEN_ANGLE), sqrt(1 - fraction))
    for index in range(RAY_COUNT)
    for fraction in [(index + 0.5) / RAY_COUNT]
]


def object_name(collection, index):
    return collection if index == 0 else f'{collection}.{index:03d}'


def objects(collection, start, count):
    by_name = bpy.data.collections[collection].objects
    return [by_name[object_name(collection, index)] for index in range(start, start + count)]


def xyz(vector, precision=6):
    return [round(float(value), precision) for value in vector]


def make_groups():
    boat_parts = [objects(MARINE, start, 5) for start in (34, 39, 44, 49)]
    azimuths = [radians(angle) for angle in (13, -61, -62, 17)]
    dishes = [objects(DISHES, start, 5) for start in (118, 140)]
    dome = objects(DOME, 223, 52)
    assert [obj.data.materials[0].name for obj in (dome[0], dome[-1])] == ['162742', '0a8586']
    assert all(parts[0].data.materials[0].name == 'fffcf5' for parts in dishes)
    assert all(parts[-1].data.materials[0].name == 'c4fbff' for parts in boat_parts)

    movable = {obj for parts in (*boat_parts, *dishes, dome) for obj in parts}
    still = [obj for name in LAND for obj in bpy.data.collections[name].objects
             if obj not in movable and obj.data.materials[0].name not in PAINTED_OCEAN]
    groups = [({'name': 'static', 'pivot': [0, 0, 0]}, still)]
    for index, (parts, azimuth) in enumerate(zip(boat_parts, azimuths, strict=True), start=1):
        metadata = {
            'name': f'boat-{index}',
            'pivot': xyz(parts[0].location),
            'forward': [1, 0],
            'direction': xyz([cos(azimuth), sin(azimuth)]),
        }
        groups.append((metadata, parts[:-1]))
    groups.append(({'name': 'dome', 'pivot': [0, 2.4, 2.96]}, dome))
    for index, parts in enumerate(dishes, start=1):
        axis = parts[0].rotation_euler.to_matrix() @ Z_UP
        groups.append(({'name': f'dish-{index}', 'pivot': xyz(parts[0].location), 'axis': xyz(axis)}, parts))
    return groups


def shoreline():
    sand_meshes = [obj for group in (DOME, '02 • Exchange', DISHES, MARINE)
                   for obj in bpy.data.collections[group].objects
                   if obj.data.materials[0].name == 'ffdb9a' and len(obj.data.vertices) == 48]
    assert len(sand_meshes) == 10, 'The expected sand rings are missing.'
    rings = []
    for obj in sand_meshes:
        outer = [obj.matrix_world @ vertex.co for vertex in obj.data.vertices[:24]]
        subdivided = []
        for index, vertex in enumerate(outer):
            midpoint = (vertex + outer[(index + 1) % len(outer)]) / 2
            subdivided.extend([xyz(vertex[:2], 4), xyz(midpoint[:2], 4)])
        rings.append(subdivided)
    return rings


def color_channel(linear):
    return min(1, max(0, 1.055 * linear ** (1 / 2.4) - 0.055 if linear > 0.0031308 else 12.92 * linear))


def material_values(material):
    shader = material.node_tree.nodes['Principled BSDF']
    return (*map(color_channel, shader.inputs['Base Color'].default_value[:3]), shader.inputs['Roughness'].default_value)


def read_mesh(obj, graph):
    evaluated = obj.evaluated_get(graph)
    mesh = evaluated.to_mesh()
    try:
        transform = evaluated.matrix_world
        normal_transform = transform.to_3x3().inverted().transposed()
        positions = [transform @ vertex.co for vertex in mesh.vertices]
        normals = [(normal_transform @ corner.vector).normalized() for corner in mesh.corner_normals]
        materials = [material_values(material) for material in mesh.materials]
        mesh.calc_loop_triangles()
        faces = []
        for triangle in mesh.loop_triangles:
            corners = tuple((positions[index], normals[loop]) for index, loop in zip(triangle.vertices, triangle.loops, strict=True))
            first, second, third = (corner[0] for corner in corners)
            if (second - first).cross(third - first).length_squared <= 1e-16:
                continue
            faces.append((corners, materials[triangle.material_index]))
        return faces
    finally:
        evaluated.to_mesh_clear()


def ambient_occlusion(tree, position, normal):
    tangent = normal.orthogonal().normalized()
    bitangent = normal.cross(tangent)
    start = position + normal * 0.004
    occlusion = 0
    distance_limit = 0.85
    for x, y, z in OCCLUSION_DIRECTIONS:
        direction = x * tangent + y * bitangent + z * normal
        _, _, _, distance = tree.ray_cast(start, direction, distance_limit)
        if distance is not None:
            occlusion += 1 - distance / distance_limit
    return 1 - 0.68 * occlusion / RAY_COUNT


def mesh_group(group_objects, graph):
    points = []
    normals = []
    colors = []
    triangles = []
    seen = {}
    for obj in group_objects:
        for corners, color in read_mesh(obj, graph):
            face = []
            for position, normal in corners:
                key = (*xyz(position), *xyz(normal), *color)
                if key not in seen:
                    seen[key] = len(points)
                    points.append(position)
                    normals.append(normal)
                    colors.append(color)
                face.append(seen[key])
            triangles.append(face)

    tree = BVHTree.FromPolygons(points, triangles, all_triangles=True)
    vertex_data = array('f')
    for position, normal, (r, g, b, roughness) in zip(points, normals, colors, strict=True):
        ao = ambient_occlusion(tree, position, normal)
        vertex_data.extend((*position, *normal, r, g, b, ao, roughness))
    return points, vertex_data, triangles


def lighting(scene):
    camera = scene.camera
    assert camera.data.type == 'ORTHO'
    sun = next(obj for obj in scene.objects if obj.type == 'LIGHT' and obj.data.type == 'SUN')
    rotation = sun.matrix_world.to_quaternion()
    return {
        'camera': {'position': xyz(camera.location), 'target': [0, 0, 1], 'orthoScale': camera.data.ortho_scale},
        'sunDirection': xyz(rotation @ Z_UP),
        'waterZ': 0,
    }


def build():
    graph = bpy.context.evaluated_depsgraph_get()
    vertex_data = array('f')
    index_data = array('I')
    groups = []
    all_points = []
    stride = 11
    for metadata, group_objects in make_groups():
        points, vertices, faces = mesh_group(group_objects, graph)
        all_points.extend(points)
        base = len(vertex_data) // stride
        groups.append({**metadata, 'start': len(index_data), 'count': len(faces) * 3})
        vertex_data.extend(vertices)
        index_data.extend(base + index for triangle in faces for index in triangle)
        print(f"{metadata['name']}: {len(points)} vertices, {len(faces)} triangles", flush=True)

    limits = list(zip(*all_points))
    bounds = {'min': xyz([min(axis) for axis in limits]), 'max': xyz([max(axis) for axis in limits])}
    header = {
        'stride': stride,
        'vertexCount': len(vertex_data) // stride,
        'indexCount': len(index_data),
        'groups': groups,
        'shoreline': shoreline(),
        'bounds': bounds,
        **lighting(bpy.context.scene),
    }
    return header, vertex_data, index_data


def write_world(output):
    header, vertex_data, index_data = build()
    if byteorder != 'little':
        vertex_data.byteswap()
        index_data.byteswap()
    encoded = dumps(header, separators=(',', ':'), allow_nan=False).encode('utf-8')
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix('.tmp')
    with temporary.open('wb') as handle, GzipFile(filename='', fileobj=handle, mode='wb', mtime=0) as model:
        model.write(pack('<I', len(encoded)))
        model.write(encoded)
        model.write(bytes(-len(encoded) % 4))
        vertex_data.tofile(model)
        index_data.tofile(model)
    temporary.replace(output)
    print(f'Wrote {output.stat().st_size:,} bytes to {output}')


if __name__ == '__main__':
    root = Path(__file__).resolve().parents[2]
    write_world(root / 'public' / 'islands' / 'art' / 'world.bin')
