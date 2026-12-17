# Shortest interval the point instance sustains: a request every N ms along a
# moving path, none aborted, idle and while the tile instance renders tiles.
# Runs in the tile container against the point instance:
# docker exec -i planetcantile-planetcantile-1 python - < interval-sweep.py
import http.client, time, threading, statistics as st, urllib.request, json
H=("planetcantile-point",8000); ITEM="/data/index/point-index.json"
COARSE=["iron5d","calcium5d","magnesium5d","aluminum5d","oxygen5d","potassium2d"]
FINE=["feo_kaguya_mi_shi2026","tio2_kaguya_mi_shi2026","al2o3_kaguya_mi_shi2026","cao_kaguya_mi_shi2026","mgo_kaguya_mi_shi2026","sio2_kaguya_mi_shi2026"]
def get(a,lon,lat=10.0):
    c=http.client.HTTPConnection(*H,timeout=60); t=time.perf_counter()
    c.request("GET",f"/stac/point/{lon:.6f},{lat:.6f}?url={ITEM}&"+"&".join("assets="+k for k in a)+"&asset_as_band=true&coord_crs=IAU:30100")
    r=c.getresponse(); r.read(); c.close(); assert r.status==200
    return (time.perf_counter()-t)*1000
p95=lambda s: sorted(s)[int(len(s)*.95)]
def alone(a,step,n=40):
    get(a,-60); s=[get(a,-60+i*step) for i in range(n)]
    return st.median(s),p95(s),max(s)
def sweep(a,iv,step_per_s=5,n=40):
    out=[None]*n; th=[]
    def run(i,lon): out[i]=get(a,lon)
    t0=time.perf_counter()
    for i in range(n):
        time.sleep(max(0,t0+i*iv/1000-time.perf_counter()))
        t=threading.Thread(target=run,args=(i,-60+step_per_s*i*iv/1000)); t.start(); th.append(t)
    for t in th: t.join()
    time.sleep(1)
    return st.median(out[:10]),st.median(out[-10:]),p95(out),100*sum(x<iv for x in out)/n
print("== one at a time along a path, 40 requests: median / p95 / max ms")
for name,a,s in [("1 coarse",COARSE[:1],1),("2 coarse",COARSE[:2],1),("3 coarse",COARSE[:3],1),("4 coarse",COARSE[:4],1),("6 coarse",COARSE,1),("6 fine slow (1 deg/request)",FINE,1),("6 fine fast (5 deg/request)",FINE,4.4),("3 coarse + 3 fine",COARSE[:3]+FINE[:3],1)]:
    print(f"{name:28} %5.0f %5.0f %5.0f"%alone(a,s),flush=True)
print("== fixed interval, none cancelled: median of first 10 / last 10 (grows = backlog) / p95 ms / answered within the interval %")
for name,a in [("6 coarse",COARSE),("6 fine",FINE)]:
    for iv in (200,175,160,150,140,125,100):
        print(f"{name:9} {iv:4} ms  %5.0f %5.0f %5.0f  %3.0f%%"%sweep(a,iv),flush=True)
print("== 6 coarse at 200 and 160 ms while the tile instance renders 4 tiles at a time")
stop=[False]; href=json.load(open("/data/index/point-index.json"))["assets"]["feo_kaguya_mi_shi2026"]["href"]
def tiles(k):
    i=0
    while not stop[0]:
        try: urllib.request.urlopen(f"http://localhost:8000/cog/tiles/MoonGeographicSphere/6/{(k*16+i)%120}/{20+i%20}?url={href}&rescale=0,20",timeout=30).read()
        except Exception: pass
        i+=1
ts=[threading.Thread(target=tiles,args=(k,)) for k in range(4)]; [t.start() for t in ts]; time.sleep(1)
for iv in (200,160): print(f"6 coarse  {iv:4} ms  %5.0f %5.0f %5.0f  %3.0f%%"%sweep(COARSE,iv),flush=True)
stop[0]=True; [t.join() for t in ts]
