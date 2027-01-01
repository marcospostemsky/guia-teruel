"""Genera web/data/<viaje>/day{N}.json a partir de tools/raw/<viaje>.json (OpenStreetMap, ODbL)."""
import json, math, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent

def simplify(pts, tol=2.0):
    """Douglas-Peucker en metros, para aligerar edificios y agua."""
    if len(pts) < 3:
        return pts
    k = math.cos(math.radians(pts[0][0]))
    xy = [((p[1] - pts[0][1]) * k * 111320, (p[0] - pts[0][0]) * 111320) for p in pts]
    ax, ay = xy[0]
    dx, dy = xy[-1][0] - ax, xy[-1][1] - ay
    n = math.hypot(dx, dy)
    far = [abs(dy * (x - ax) - dx * (y - ay)) / n if n else math.hypot(x - ax, y - ay) for x, y in xy]
    i = max(range(len(pts)), key=far.__getitem__)
    if far[i] <= tol:
        return [pts[0], pts[-1]]
    return simplify(pts[:i + 1], tol)[:-1] + simplify(pts[i:], tol)

def light(line):
    return [[round(a, 5), round(b, 5)] for a, b in simplify(line)]

def area_m2(line):
    k = math.cos(math.radians(line[0][0]))
    xy = [(p[1] * k * 111320, p[0] * 111320) for p in line]
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(xy, xy[1:] + xy[:1]))) / 2

def rings(parts):
    """Une los tramos de un multipolígono en anillos cerrados."""
    parts = [list(p) for p in parts if len(p) > 1]
    out = []
    while parts:
        ring = parts.pop()
        while ring[0] != ring[-1]:
            for i, p in enumerate(parts):
                if p[0] == ring[-1] or p[-1] == ring[-1]:
                    ring += (p if p[0] == ring[-1] else p[::-1])[1:]
                    parts.pop(i)
                    break
            else:
                break
        out.append(ring)
    return out

MARGIN = 0.0028  # grados alrededor de las paradas (unos 300 m)
NO_WALK = {"motorway", "motorway_link", "trunk", "trunk_link", "construction", "proposed", "raceway"}
AMENITY = {"restaurant": "Restaurante", "cafe": "Café", "bar": "Bar",
           "fast_food": "Comida rápida", "ice_cream": "Heladería"}
SHOP = {"bakery": "Panadería", "pastry": "Pastelería"}

def pt(p):
    return [round(p["lat"], 6), round(p["lon"], 6)]

def center(e):
    if "lat" in e:
        return e["lat"], e["lon"]
    g = e.get("geometry") or [p for m in e.get("members", []) for p in m.get("geometry", [])]
    if not g:
        return None
    return sum(p["lat"] for p in g) / len(g), sum(p["lon"] for p in g) / len(g)

def inside(lat, lon, b):
    return b[0] <= lat <= b[2] and b[1] <= lon <= b[3]

def largest_component(nodes, edges):
    parent = list(range(len(nodes)))
    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for a, b, _ in edges:
        parent[find(a)] = find(b)
    size = {}
    for i in range(len(nodes)):
        size[find(i)] = size.get(find(i), 0) + 1
    main = max(size, key=size.get)
    keep = {}
    for i in range(len(nodes)):
        if find(i) == main:
            keep[i] = len(keep)
    return [nodes[i] for i in keep], [[keep[a], keep[b], n] for a, b, n in edges if a in keep]

for folder in sorted(p for p in (ROOT / "web/data").iterdir() if p.is_dir()):
  osm = json.loads((ROOT / f"tools/raw/{folder.name}.json").read_text())
  trip = json.loads((folder / "trip.json").read_text())
  seen = set()
  osm["elements"] = [e for e in osm["elements"] if not ((e["type"], e["id"]) in seen or seen.add((e["type"], e["id"])))]
  for i, day in enumerate(trip["days"], 1):
    lats = [s["lat"] for s in day["stops"]]
    lons = [s["lon"] for s in day["stops"]]
    box = (min(lats) - MARGIN, min(lons) - MARGIN * 1.3, max(lats) + MARGIN, max(lons) + MARGIN * 1.3)
    names, streets, buildings, parks, rails, food = [""], [], [], [], [], []
    water, canals = [], []
    index, nodes, edges = {}, [], []

    def name_id(n):
        if n not in names:
            names.append(n)
        return names.index(n)

    def node_id(p):
        k = (p[0], p[1])
        if k not in index:
            index[k] = len(nodes)
            nodes.append(p)
        return index[k]

    for e in osm["elements"]:
        t = e.get("tags", {})
        g = e.get("geometry", [])
        touches = any(inside(p["lat"], p["lon"], box) for p in g)
        if t.get("natural") == "water" and t.get("tunnel") != "yes":
            if e["type"] == "way" and touches:
                water.append([light([pt(p) for p in g])])
            elif e["type"] == "relation":
                parts = [[pt(p) for p in m["geometry"]] for m in e.get("members", []) if m.get("geometry")]
                shape = [light(r) for r in rings(parts)]
                if any(inside(a, b, box) for r in shape for a, b in r):
                    water.append(shape)
        if t.get("waterway") in ("canal", "river") and t.get("tunnel") not in ("yes", "culvert") and touches:
            canals.append(light([pt(p) for p in g]))
        if e["type"] == "way" and touches:
            line = [pt(p) for p in g]
            hw = t.get("highway")
            if hw and hw not in NO_WALK:
                kind = "main" if hw in ("primary", "secondary", "tertiary") else \
                       "steps" if hw == "steps" else \
                       "path" if hw in ("footway", "path", "cycleway", "track") else "street"
                nid = name_id(t.get("name", ""))
                streets.append([kind, nid, line])
                bikes_only = hw == "cycleway" and t.get("foot") not in ("yes", "designated")
                if t.get("access") not in ("private", "no") and t.get("foot") != "no" and not bikes_only:
                    for a, b in zip(line, line[1:]):
                        edges.append([node_id(a), node_id(b), nid])
            elif "building" in t:
                if area_m2(line) > 60:
                    buildings.append(light(line))
            elif t.get("leisure") in ("park", "garden") or t.get("landuse") in ("grass", "forest"):
                parks.append(line)
            elif t.get("railway") == "rail":
                rails.append(line)
        kind = AMENITY.get(t.get("amenity")) or SHOP.get(t.get("shop"))
        c = center(e)
        repeated = c and any(f["name"] == t.get("name") and abs(f["lat"] - c[0]) + abs(f["lon"] - c[1]) < 0.0008 for f in food)
        if kind and "name" in t and c and not repeated and inside(c[0], c[1], box):
            street = " ".join(x for x in (t.get("addr:street"), t.get("addr:housenumber")) if x)
            food.append({"name": t["name"], "lat": round(c[0], 6), "lon": round(c[1], 6), "kind": kind,
                         "addr": street, "hours": t.get("opening_hours", "")})

    for name, info in trip["curated"].items():
        hit = next((f for f in food if f["name"] == name), None)
        if hit is None:
            if "lat" not in info:
                raise SystemExit(f"{name}: no está en OSM y no tiene coordenadas")
            hit = {"name": name, "hours": "", "lat": info["lat"], "lon": info["lon"]}
            food.append(hit)
        hit.update(kind=info["kind"], addr=info["addr"], note=info["note"], pick=True)

    nodes, edges = largest_component(nodes, edges)
    out = {"box": box, "names": names, "streets": streets, "buildings": buildings, "parks": parks,
           "rails": rails, "water": water, "canals": canals, "food": food, "graph": {"nodes": nodes, "edges": edges}}
    path = folder / f"day{i}.json"
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(folder.name, path.name, f"{path.stat().st_size // 1024} KB", len(streets), "calles", len(food), "comida",
          len(nodes), "nodos")
