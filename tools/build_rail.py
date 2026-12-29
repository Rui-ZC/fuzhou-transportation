import argparse
import json
import math
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
BBOX = '25.45,118.75,26.50,119.95'
OVERPASS = 'https://overpass.openstreetmap.fr/api/interpreter'
QUERY = (
    '[out:json][timeout:35];('
    f'way["railway"="rail"][!"service"]({BBOX});'
    f'node["railway"="station"]["name"]({BBOX}););out geom;'
)
STATION_CODES = {
    '福州': 'FZS', '福州南': 'FYS', '福清': 'FQS', '连江': 'LKS', '罗源': 'LVS',
    '闽清北': 'MBS', '永泰': 'YTS', '长乐': 'CAS', '长乐东': 'CIS', '长乐南': 'CVS', '平潭': 'PIS',
}


def gcj(lon, lat):
    x, y = lon - 105, lat - 35
    root = math.sqrt(abs(x))
    common = (20 * math.sin(6*x*math.pi) + 20 * math.sin(2*x*math.pi)) * 2/3
    dlat = -100 + 2*x + 3*y + .2*y*y + .1*x*y + .2*root + common
    dlat += (20*math.sin(y*math.pi) + 40*math.sin(y*math.pi/3)) * 2/3
    dlat += (160*math.sin(y*math.pi/12) + 320*math.sin(y*math.pi/30)) * 2/3
    dlon = 300 + x + 2*y + .1*x*x + .1*x*y + .1*root + common
    dlon += (20*math.sin(x*math.pi) + 40*math.sin(x*math.pi/3)) * 2/3
    dlon += (150*math.sin(x*math.pi/12) + 300*math.sin(x*math.pi/30)) * 2/3
    rad = math.radians(lat)
    eccentricity = .006693421622965943
    magic = 1 - eccentricity * math.sin(rad)**2
    a = 6378245
    lat += math.degrees(dlat / (a * (1 - eccentricity) / (magic ** 1.5)))
    lon += math.degrees(dlon / (a / math.sqrt(magic) * math.cos(rad)))
    return [round(lon, 6), round(lat, 6)]


def build(source):
    grouped = defaultdict(list)
    stations = []
    for item in source['elements']:
        tags = item.get('tags', {})
        name = tags.get('name')
        if item['type'] == 'node':
            if tags.get('station') != 'subway' and tags.get('public_transport') == 'station':
                stations.append({
                    'id': f'osm-{item["id"]}', 'name': name, 'code': STATION_CODES.get(name),
                    'point': gcj(item['lon'], item['lat']),
                })
        elif name and not any(word in name for word in ('滨海快线', '动车所')):
            geometry = item.get('geometry', [])
            if len(geometry) >= 2:
                grouped[name].append([gcj(p['lon'], p['lat']) for p in geometry])
    if len(grouped) < 10 or not {'FZS', 'FYS'}.issubset({s['code'] for s in stations}):
        raise ValueError('Missing railway data for Fuzhou')
    return {
        'source': 'OpenStreetMap contributors', 'license': 'ODbL-1.0',
        'attribution': 'https://www.openstreetmap.org/copyright',
        'snapshot': source['osm3s']['timestamp_osm_base'],
        'bounds': [float(v) for v in BBOX.split(',')], 'coordinateSystem': 'GCJ-02',
        'lines': [{'name': name, 'paths': paths} for name, paths in sorted(grouped.items())],
        'stations': sorted(stations, key=lambda s: s['name']),
    }


parser = argparse.ArgumentParser()
parser.add_argument('--input', type=Path)
args = parser.parse_args()
if args.input:
    source = json.loads(args.input.read_text(encoding='utf-8'))
else:
    with urlopen(OVERPASS + '?' + urlencode({'data': QUERY}), timeout=180) as response:
        source = json.load(response)
network = build(source)
(ROOT / 'web/data/rail-network.json').write_text(
    json.dumps(network, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8'
)
print(f"{len(network['lines'])} corridors, {len(network['stations'])} railway stations")
