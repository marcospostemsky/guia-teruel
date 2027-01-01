"""Baja de OpenStreetMap (ODbL) la base de cada ciudad y genera web/data/<viaje>/city.json: calles y agua, sin edificios."""
import json, pathlib, urllib.parse, urllib.request
ROOT = pathlib.Path(__file__).resolve().parent.parent
# sur, oeste, norte, este
BOXES = {"amsterdam": (52.335, 4.830, 52.405, 4.955), "teruel": (40.320, -1.135, 40.370, -1.075)}
MAIN = {"motorway", "trunk", "primary", "secondary", "tertiary"}

def light(pts, tol):
    return [[round(a, 5), round(b, 5)] for a, b in simplify(pts, tol)]

src = (ROOT / "tools/build_data.py").read_text()
exec("import math\n" + src[src.index("def simplify"):src.index("def light")] + src[src.index("def area_m2"):src.index("MARGIN =")])

for trip, box in BOXES.items():
    raw = ROOT / f"tools/raw/{trip}-city.json"
    if not raw.exists():
        b = ",".join(map(str, box))
        q = f"""[out:json][timeout:180];(
 way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|pedestrian)$"]({b});
 way["natural"="water"]({b}); relation["natural"="water"]({b}); way["waterway"~"^(canal|river)$"]({b});
 way["leisure"="park"]({b}); way["railway"="rail"]["service"!~"."]({b});
);out body geom;"""
        req = urllib.request.Request("https://overpass-api.de/api/interpreter",
                                     urllib.parse.urlencode({"data": q}).encode(), {"User-Agent": "guia-viajes-build"})
        raw.write_bytes(urllib.request.urlopen(req, timeout=200).read())
    names, out = [""], {"box": box, "streets": [], "water": [], "canals": [], "parks": [], "rails": []}
    for e in json.loads(raw.read_text())["elements"]:
        t, g = e.get("tags", {}), e.get("geometry", [])
        line = [[p["lat"], p["lon"]] for p in g]
        if t.get("natural") == "water" and t.get("tunnel") != "yes":
            parts = [line] if e["type"] == "way" else [[[p["lat"], p["lon"]] for p in m["geometry"]] for m in e.get("members", []) if m.get("geometry")]
            shape = [light(r, 5) for r in (parts if e["type"] == "way" else rings(parts))]
            if shape and (e["type"] == "relation" or area_m2(line) > 800):
                out["water"].append(shape)
        elif len(line) < 2:
            continue
        elif "highway" in t:
            name = t.get("name", "")
            if name not in names:
                names.append(name)
            out["streets"].append(["main" if t["highway"] in MAIN else "street", names.index(name), light(line, 5)])
        elif t.get("waterway") and t.get("tunnel") not in ("yes", "culvert"):
            out["canals"].append(light(line, 5))
        elif t.get("leisure") == "park":
            out["parks"].append(light(line, 5))
        elif t.get("railway"):
            out["rails"].append(light(line, 8))
    out["names"] = names
    path = ROOT / f"web/data/{trip}/city.json"
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(trip, path.stat().st_size // 1024, "KB", len(out["streets"]), "calles")
