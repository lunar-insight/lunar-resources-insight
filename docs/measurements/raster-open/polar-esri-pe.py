# The 8 polar rasters over HTTP: values and times, compared between two runs (labels).
# Read-only on /data; writes nothing.
#   docker exec -i planetcantile-planetcantile-1 python - files LABEL < polar-esri-pe.py
#   docker exec -i planetcantile-planetcantile-point-1 python - points LABEL < polar-esri-pe.py
# files (main instance): for each polar raster, /cog/info (crs apart), 10 points with each coord_crs form
#   (the app's WKT and IAU:30100), 20 tiles as the app requests them (PNG, colormap, rescale) and as .npy,
#   whole-file statistics, a local-shape statistic (LAEA coord_crs and dst_crs, as the Inspector).
# points (point instance): /stac/point on the real index, 6 coarse + 4 north polar (62 to 85 N) and
#   6 coarse + 4 south polar (62 to 85 S), 20 positions each, the app's WKT.
# Prints one JSON object per line: hashes of the values (*_sha) and median times.
import hashlib, json, math, random, statistics as st, sys, time, urllib.error, urllib.parse, urllib.request

PART, LABEL = sys.argv[1], sys.argv[2]
H = "http://localhost:8000"
INDEX = "/data/index/point-index.json"
WKT = ('GEOGCS["Moon (2015) - Sphere - Ocentric",'
       'DATUM["Moon (2015) - Sphere",SPHEROID["Moon (2015) - Sphere",1737400,0]],'
       'PRIMEM["Reference Meridian",0],'
       'UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]],'
       'AXIS["Latitude",NORTH],AXIS["Longitude",EAST]]')
FORMS = {"wkt": urllib.parse.quote(WKT), "code": "IAU:30100"}
COARSE = ["hydrogen_abundance_lawrence", "thorium_grs_wilson", "thorium5d",
          "uranium_2d_prettyman2006", "titanium5d", "silicon_ch2_class"]
MINERALS = ("clinopyroxene", "olivine", "orthopyroxene", "plagioclase")
POLAR = {pole: [f"{m}_kaguya_sp_lemelin2022_{pole}_pole" for m in MINERALS] for pole in ("north", "south")}
index = json.load(open(INDEX))


def get(path, body=None):
    req = urllib.request.Request(H + path, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json"} if body is not None else {})
    t = time.perf_counter()
    with urllib.request.urlopen(req, timeout=300) as r:
        data = r.read()
    return (time.perf_counter() - t) * 1000, data


def sha(x):
    return hashlib.sha256(x if isinstance(x, bytes) else json.dumps(x, sort_keys=True).encode()).hexdigest()[:16]


def med(xs):
    return round(st.median(xs), 1) if xs else None


def emit(**kw):
    print(json.dumps(dict(kw, label=LABEL)), flush=True)


def laea_shape(lon0, lat0, km=60):
    crs = f"+proj=laea +lat_0={lat0} +lon_0={lon0} +R=1737400 +units=m +no_defs"
    r = km * 1000
    ring = [[r * math.cos(a / 12 * 2 * math.pi), r * math.sin(a / 12 * 2 * math.pi)] for a in range(12)]
    return crs, {"type": "Feature", "properties": {}, "geometry": {"type": "Polygon", "coordinates": [ring + [ring[0]]]}}


def files():
    import morecantile
    tms = morecantile.TileMatrixSet.model_validate(json.loads(get("/tileMatrixSets/MoonGeographicSphere")[1]))
    for pole, keys in POLAR.items():
        sign = 1 if pole == "north" else -1
        for k in keys:
            p = index["assets"][k]["href"]
            q = urllib.parse.quote(p)
            rng = random.Random(f"42-{k}")
            pts = [(round(rng.uniform(-179, 179), 4), round(sign * rng.uniform(62, 85), 4)) for _ in range(10)]
            tiles = [tms.tile(rng.uniform(-179, 179), sign * rng.uniform(62, 88), rng.choice((2, 3, 4, 5, 6)))
                     for _ in range(20)]
            # Warm-up: the worker's thread and the file in the OS cache.
            for _ in range(3):
                get(f"/cog/info?url={q}")
                get(f"/cog/point/{pts[0][0]},{pts[0][1]}?url={q}&coord_crs={FORMS['wkt']}")
            ms_info, body = get(f"/cog/info?url={q}")
            info = json.loads(body)
            info_ms = [ms_info] + [get(f"/cog/info?url={q}")[0] for _ in range(9)]
            values, times = {}, {}
            for form, c in FORMS.items():
                vals, ms = [], []
                for lon, lat in pts:
                    try:
                        t, b = get(f"/cog/point/{lon},{lat}?url={q}&coord_crs={c}")
                        vals.append([lon, lat, json.loads(b)["values"]])
                        ms.append(t)
                    except urllib.error.HTTPError as err:
                        vals.append([lon, lat, err.code])
                values[form], times[f"point_{form}"] = vals, med(ms)
            tile_out = {}
            for fmt, suffix in (("png", f"?url={q}&colormap_name=viridis&rescale=0,40"), ("npy", f".npy?url={q}")):
                out, ms = [], []
                for t in tiles:
                    path = f"/cog/tiles/MoonGeographicSphere/{t.z}/{t.x}/{t.y}{suffix}"
                    try:
                        tm, b = get(path)
                        out.append([t.z, t.x, t.y, sha(b)])
                        ms.append(tm)
                    except urllib.error.HTTPError as err:
                        out.append([t.z, t.x, t.y, err.code])
                tile_out[fmt], times[f"tile_{fmt}"] = out, med(ms)
            tm, b = get(f"/cog/statistics?url={q}&p=2&p=98&histogram_bins=12")
            whole, times["whole_statistics"] = json.loads(b), round(tm, 1)
            crs, shape = laea_shape(*pts[0])
            cq = urllib.parse.quote(crs)
            local_ms, local = [], None
            for _ in range(3):
                tm, b = get(f"/cog/statistics?url={q}&bidx=1&p=15&p=85&coord_crs={cq}&dst_crs={cq}"
                            f"&max_size=1024&histogram_bins=20", body=shape)
                local_ms.append(tm)
                local = json.loads(b)
            times["local_statistics"] = med(local_ms)
            times["info"] = med(info_ms)
            emit(part="file", file=p, crs=str(info.get("crs"))[:90],
                 info_sha=sha({x: v for x, v in info.items() if x != "crs"}),
                 points_wkt_sha=sha(values["wkt"]), points_code_sha=sha(values["code"]),
                 points_forms_equal=[v[2] for v in values["wkt"]] == [v[2] for v in values["code"]],
                 point_errors=sum(isinstance(v[2], int) for v in values["wkt"]),
                 tiles_png_sha=sha(tile_out["png"]), tiles_npy_sha=sha(tile_out["npy"]),
                 tiles_with_data=sum(isinstance(t[3], str) for t in tile_out["npy"]),
                 whole_sha=sha(whole), local_sha=sha(local), times_ms=times)


def points():
    for pole, keys in POLAR.items():
        sign = 1 if pole == "north" else -1
        assets = "".join(f"&assets={k}" for k in COARSE + keys)

        def url(lon, lat):
            return f"/stac/point/{lon},{lat}?url={INDEX}{assets}&asset_as_band=true&coord_crs={FORMS['wkt']}"

        for _ in range(4):
            try:
                get(url(0, sign * 80))
            except urllib.error.HTTPError:
                pass
        rng = random.Random(f"42-points-{pole}")
        values, ms, outside = [], [], 0
        while len(values) < 20:
            lon, lat = round(rng.uniform(-179, 179), 4), round(sign * rng.uniform(62, 85), 4)
            try:
                t, b = get(url(lon, lat))
            except urllib.error.HTTPError:
                outside += 1
                continue
            values.append([lon, lat, json.loads(b)["values"]])
            ms.append(t)
        emit(part="points", set=f"6 coarse + 4 {pole}", values_sha=sha(values), positions_outside=outside,
             times_ms={"median": med(ms), "p90": round(sorted(ms)[int(0.9 * len(ms))], 1), "n": len(ms)})


{"files": files, "points": points}[PART]()
