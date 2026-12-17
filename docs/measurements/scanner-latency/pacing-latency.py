# Point latency alone, abort versus wait for a cursor moving 6 s then stopping,
# and the delay that aborted requests leave on the tiler.
# Runs in the tile container against the point instance:
# docker exec -i planetcantile-planetcantile-1 python - < pacing-latency.py
import http.client, json, time, threading, statistics as st, random
H=("planetcantile-point",8000)
ITEM="/data/index/point-index.json"
COARSE=["iron5d","calcium5d","magnesium5d","aluminum5d","oxygen5d","potassium2d","titanium5d","silicon5d","thorium5d","uranium5d","samarium2d","gadolinium2d"]
FINE=["feo_kaguya_mi_shi2026","tio2_kaguya_mi_shi2026","al2o3_kaguya_mi_shi2026","cao_kaguya_mi_shi2026","mgo_kaguya_mi_shi2026","sio2_kaguya_mi_shi2026"]
def path(a,lon,lat): return f"/stac/point/{lon:.6f},{lat:.6f}?url={ITEM}&"+"&".join("assets="+k for k in a)+"&asset_as_band=true&coord_crs=IAU:30100"
def get(a,lon,lat,reg=None):
    c=http.client.HTTPConnection(*H,timeout=30)
    if reg is not None: reg.append(c)
    t=time.perf_counter(); c.request("GET",path(a,lon,lat)); r=c.getresponse(); b=r.read(); c.close()
    return (time.perf_counter()-t)*1000,r.status,b
rnd=random.Random(1)
def pt(): return rnd.uniform(-170,170),rnd.uniform(-45,45)
for k in (COARSE,FINE): get(k[:6],10,10)
print("== latency, alone, 20 samples (median / min / max ms)")
for name,a in [("1 coarse",COARSE[:1]),("3 coarse",COARSE[:3]),("6 coarse",COARSE[:6]),("12 coarse",COARSE),("1 fine",FINE[:1]),("6 fine",FINE)]:
    s=[]
    for _ in range(20):
        ms,code,b=get(a,*pt()); assert code==200,(code,b); s.append(ms)
    print(f"{name:10} {st.median(s):6.0f} {min(s):6.0f} {max(s):6.0f}")
def move(a,mode,interval,dur=6.0):
    """Cursor moves for dur s, then stops. Returns updates/s while moving, age of the values shown, delay of the final value."""
    lat=10.0; t0=time.perf_counter(); done=[]; seq=0; lock=threading.Lock(); applied=[-1]; sent=0
    pos=lambda: -60+min(time.perf_counter()-t0,dur)*5
    cur={"c":None,"id":None}; live=[0]
    def run(i,lon,ts,cell):
        c=http.client.HTTPConnection(*H,timeout=60); cell["c"]=c
        try:
            c.request("GET",path(a,lon,lat)); r=c.getresponse(); r.read()
            with lock:
                if not cell.get("x") and i>applied[0]: applied[0]=i; done.append((time.perf_counter()-t0,ts-t0))
        except Exception: pass
        finally:
            c.close()
            with lock: live[0]-=1
    last=None; final=False
    while True:
        now=time.perf_counter()-t0
        if now>=dur: final=True
        if mode=="wait":
            while live[0]>0: time.sleep(.002)
        if mode=="abort" and cur["id"]:
            cell=cur["id"]; cell["x"]=True
            try: cell["c"].sock.shutdown(2)
            except Exception: pass
        cell={"c":None}; cur["id"]=cell
        if time.perf_counter()-t0>=dur: final=True
        with lock: live[0]+=1
        ts=time.perf_counter(); th=threading.Thread(target=run,args=(seq,pos(),ts,cell)); th.start(); seq+=1
        if final:
            th.join(); break
        nxt=ts+interval
        time.sleep(max(0,nxt-time.perf_counter()))
    mv=[d for d in done if d[0]<dur]; fin=[d for d in done if d[1]>=dur-0.001]
    age=[(x-y)*1000 for x,y in mv]
    return len(mv)/dur, (st.median(age) if age else None), ((fin[0][0]-dur)*1000 if fin else None), seq
print("== moving cursor: updates/s while moving | median delay of shown value ms | final value after stop ms | requests sent")
for name,a in [("1 coarse",COARSE[:1]),("3 coarse",COARSE[:3]),("6 coarse",COARSE[:6]),("6 fine",FINE)]:
    for mode,iv in [("abort",.1),("abort",.2),("wait",.1),("wait",.2),("overlap",.2)]:
        r=move(a,mode,iv); time.sleep(1.5)
        print(f"{name:9} {mode:8}{int(iv*1000):4}ms  {r[0]:5.1f}/s  {('%.0f'%r[1]) if r[1] else '-':>5}  {('%.0f'%r[2]) if r[2] else '-':>5}  {r[3]}")
print("== does an aborted request keep the worker busy? lone 1-layer request after 10 aborted 12-layer requests")
base=st.median([get(COARSE[:1],*pt())[0] for _ in range(8)])
out=[]
for _ in range(5):
    cs=[]
    for _ in range(10):
        c=http.client.HTTPConnection(*H); c.request("GET",path(COARSE,*pt())); cs.append(c)
    time.sleep(.05)
    for c in cs: c.sock.shutdown(2); c.close()
    out.append(get(COARSE[:1],*pt())[0]); time.sleep(3)
print(f"baseline {base:.0f} ms, after aborts {st.median(out):.0f} ms")
