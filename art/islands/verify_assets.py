"""Check the contract shared by the Blender export and the browser."""

from array import array
from gzip import decompress
from json import loads
from math import isfinite
from pathlib import Path
from struct import unpack_from


ROOT = Path(__file__).resolve().parents[2]
ART = ROOT / 'public' / 'islands' / 'art'
GROUPS = ['static', 'boat-1', 'boat-2', 'boat-3', 'boat-4', 'dome', 'dish-1', 'dish-2']


def read_model():
    compressed = (ART / 'world.bin').read_bytes()
    assert len(compressed) < 3_000_000, 'Model exceeds the download budget.'
    payload = decompress(compressed)
    header_size = unpack_from('<I', payload)[0]
    header = loads(payload[4:4 + header_size])
    vertex_offset = (4 + header_size + 3) & ~3
    index_offset = vertex_offset + header['vertexCount'] * header['stride'] * 4
    assert len(payload) == index_offset + header['indexCount'] * 4

    vertices = array('f')
    vertices.frombytes(payload[vertex_offset:index_offset])
    indices = array('I')
    indices.frombytes(payload[index_offset:])
    return header, vertices, indices


def check_layout(header, vertices, indices):
    assert header['stride'] == 11 and all(map(isfinite, vertices))
    assert max(indices) < header['vertexCount']
    assert [group['name'] for group in header['groups']] == GROUPS
    assert header['waterZ'] == 0 and len(header['shoreline']) == 10
    assert all(len(ring) == 48 for ring in header['shoreline'])
    assert header['camera']['orthoScale'] == 28

    end = 0
    for group in header['groups']:
        start, count = group['start'], group['count']
        assert start == end and count > 0 and count % 3 == 0, group['name']
        if group['name'].startswith('boat-'):
            assert group['forward'] == [1, 0]
            assert abs(sum(axis ** 2 for axis in group['direction']) - 1) < 0.00001
        end = start + count
    assert end == len(indices)


def check_shading(vertices, stride):
    assert min(vertices[9::stride]) < 0.9
    for offset in range(0, len(vertices), stride):
        assert 0.995 < sum(value ** 2 for value in vertices[offset + 3:offset + 6]) < 1.005
        assert all(0 <= value <= 1 for value in vertices[offset + 6:offset + stride])


def check_shore_materials(vertices, stride):
    colors = set(zip(vertices[6::stride], vertices[7::stride], vertices[8::stride]))

    def present(hex_color):
        linear = [(int(hex_color[start:start + 2], 16) / 255) ** 2.2 for start in (0, 2, 4)]
        target = [1.055 * channel ** (1 / 2.4) - 0.055 for channel in linear]
        return any(all(abs(a - b) < 1e-5 for a, b in zip(rgb, target)) for rgb in colors)

    assert present('ffdb9a'), 'The sand mesh should remain in the model.'
    for ring_color in ('6cdbe6', '9aede9', 'ddffed', 'eaffff'):
        assert not present(ring_color), f'The painted shoreline {ring_color} is still in the model.'


def check_fallback():
    image = (ART / 'islands.webp').read_bytes()
    assert image[:4] == b'RIFF' and image[8:16] == b'WEBPVP8X'
    assert image[20] & 0x10, 'The fallback needs an alpha channel.'
    width = int.from_bytes(image[24:27], 'little') + 1
    height = int.from_bytes(image[27:30], 'little') + 1
    assert (width, height) == (1920, 1080)


if __name__ == '__main__':
    metadata, vertex_data, index_data = read_model()
    check_layout(metadata, vertex_data, index_data)
    check_shading(vertex_data, metadata['stride'])
    check_shore_materials(vertex_data, metadata['stride'])
    check_fallback()
    print('Verified model geometry, groups, shading, size and transparent fallback.')
