import argparse
import html
import json
import re
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
OPERATOR = "https://www.fzmtr.com/services/schedule"
AMAP = "https://map.amap.com/service/subway?_163=1&srhdata=3501_drw_fuzhou.json"
EXPECTED = {"1号线": 25, "2号线": 22, "4号线": 23, "5号线": 20, "6号线": 19, "滨海快线": 12}


def read(local, url):
    if local:
        return Path(local).read_text(encoding="utf-8")
    with urlopen(url, timeout=20) as response:
        return response.read().decode("utf-8")


def unwrap(value):
    if isinstance(value, dict):
        return {key: unwrap(item) for key, item in value.items()}
    if len(value) == 1:
        return None
    if value[0] == 1:
        return [unwrap(item) for item in value[1]]
    return unwrap(value[1]) if isinstance(value[1], dict) else value[1]


def clock(value):
    if not value:
        return None
    match = re.fullmatch(r"(次日)?(\d{1,2}):(\d{2})(?::\d{2})?", value.strip())
    if not match:
        raise ValueError(f"Unrecognized schedule time: {value}")
    next_day, hour, minute = match.groups()
    return int(hour) * 60 + int(minute) + (1440 if next_day else 0)


def make_network(operator, amap, date):
    props = next(p for p in re.findall(r' props="([^"]+)"', operator) if 'fastFirstTime1' in p)
    lines = unwrap(json.loads(html.unescape(props)))["lines"]
    geo = {line["ln"]: line for line in amap["l"]}
    assert {line["name"]: len(line["stationList"]) for line in lines} == EXPECTED
    stations = {}
    network = []
    for line in lines:
        name = line["name"]
        source = geo[name]
        by_name = {s["n"]: s for s in source["st"] if s["su"] == "1"}
        assert set(by_name) == {s["name"] for s in line["stationList"]}, name
        mapped_order = list(by_name)
        official_order = [s["name"] for s in line["stationList"]]
        assert official_order in (mapped_order, mapped_order[::-1]), name
        stops = []
        for s in line["stationList"]:
            loc = by_name[s["name"]]
            point = [float(v) for v in loc["sl"].split(",")]
            assert 118.9 < point[0] < 120 and 25.6 < point[1] < 26.4
            sid = loc["sid"]
            if sid in stations:
                assert stations[sid]["name"] == s["name"] and stations[sid]["point"] == point
            station = stations.setdefault(sid, {"id": sid, "name": s["name"], "point": point, "lines": []})
            station["lines"].append(source["ls"])
            calls = []
            for direction, first, last in (
                ("start", "startDirectionFirstTime", "startDirectionLastTime"),
                ("end", "flipDirectionFirstTime", "flipDirectionLastTime"),
            ):
                notes = s[direction + "DirectionTimeLines"]
                calls.append({"first": clock(s[first]), "last": clock(s[last]), "notes": notes})
            stops.append({
                "station": sid, "operatorId": s["id"], "calls": calls,
                "shortFirst": clock(s.get("midSectionFirstTime")),
                "shortLast": clock(s.get("midSectionLastTime")),
            })
        network.append({
            "id": source["ls"], "name": name, "color": line["color"],
            "directions": [line["startDirection"], line["endDirection"]],
            "shortTerminal": line.get("midStation"),
            "frequency": [line[k] for k in ("peakHour", "offPeakHour", "lowPeakHour") if line[k]],
            "stops": stops,
        })
    return {
        "checked": date, "timezone": "Asia/Shanghai", "coordinateSystem": "GCJ-02",
        "sources": {"schedule": OPERATOR, "geography": AMAP},
        "lines": network, "stations": stations,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--operator")
    parser.add_argument("--amap")
    parser.add_argument("--checked", required=True)
    args = parser.parse_args()
    network = make_network(read(args.operator, OPERATOR), json.loads(read(args.amap, AMAP)), args.checked)
    out = ROOT / "web/data/network.json"
    out.write_text(json.dumps(network, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{len(network['lines'])} lines, {sum(len(l['stops']) for l in network['lines'])} calls, "
          f"{len(network['stations'])} stations, "
          f"{sum(len(s['lines']) > 1 for s in network['stations'].values())} interchanges")


if __name__ == "__main__":
    main()
