"""Глина: общие формы, лепка и запись деталей в файл. Нужна people.py и things.py."""
import bpy, sys, math, json, struct, numpy as np, openvdb
OUT,*ONLY=sys.argv[sys.argv.index('--')+1:]   # после имени файла можно назвать детали: пересоберёт только их
OLD={}
if ONLY:
    raw=open(OUT,'rb').read(); n0=struct.unpack('<I',raw[:4])[0]; at0=4+n0
    for i in json.loads(raw[4:4+n0]):
        pad=lambda x:x+(-x)%4; size=pad(i['n']*6)+pad(i['n']*3)+pad(i['n']*4)+pad(i['t']*6)+(pad(i['n']*3) if 'color' in i else 0)+(pad(i['n']*5) if 'skin' in i else 0); OLD[i['name']]=(i,raw[at0:at0+size]); at0+=size
bpy.ops.wm.read_factory_settings(use_empty=True)
S=bpy.context.scene; V=lambda *a: np.array(a,float)
rng=np.random.default_rng(3)
# ---------- формы
ln=lambda q: np.sqrt((q*q).sum(-1))
def ell(p,c,r):
    r=V(*r); q=(p-V(*c)); k0=ln(q/r); k1=ln(q/(r*r)); return k0*(k0-1)/np.maximum(k1,1e-6)
def cap(p,a,b,ra,rb=None):
    rb=ra if rb is None else rb; a=np.asarray(a,float); b=np.asarray(b,float); d=b-a; t=np.clip(((p-a)@d)/max(d@d,1e-9),0,1)
    return ln(p-a-t[...,None]*d)-(ra+(rb-ra)*t)
def su(a,b,k): h=np.maximum(k-np.abs(a-b),0)/k; return np.minimum(a,b)-h*h*k*.25
def ss(a,b,k): return -su(-a,b,k)
def ring(p,c,R,r,tilt=0,sy=1,sz=1):
    q=p-V(*c); ca,sa=math.cos(tilt),math.sin(tilt); y=q[...,1]*ca+q[...,2]*sa; z=-q[...,1]*sa+q[...,2]*ca
    return np.sqrt((np.sqrt(q[...,0]**2+(y/sy)**2)-R)**2+(z/sz)**2)-r
def rbox(p,c,h,r): q=np.abs(p-V(*c))-(V(*h)-r); return ln(np.maximum(q,0))+np.minimum(q.max(-1),0)-r
def bez(a,b,c,n=12):
    a,b,c=map(lambda v:np.asarray(v,float),(a,b,c)); t=np.linspace(0,1,n)[:,None]; return (1-t)**2*a+2*t*(1-t)*b+t*t*c
def chain(p,pts,rad):
    d=None
    for i in range(len(pts)-1):
        e=cap(p,pts[i],pts[i+1],rad[i],rad[i+1]); d=e if d is None else np.minimum(d,e)
    return d
_w=rng.normal(size=(24,3)); _w/=ln(_w)[:,None]; _ph=rng.uniform(0,6.28,24)
def noise(p,f): return sum(np.sin((p@_w[i])*f*(1+i%4*.45)+_ph[i]) for i in range(10))/5

def step(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
PARTS=[]
def part(name,fn,lo,hi,tris,vox=.0085,at=(0,0,0),uv=None,color=None,skin=None):
    """Лепит форму, упрощает до tris треугольников; наклон поверхности берёт точно из формулы."""
    if ONLY and name not in ONLY and name in OLD: PARTS.append(OLD[name]); return
    lo=V(*lo); hi=V(*hi); n=np.ceil((hi-lo)/vox).astype(int); xs=[lo[i]+np.arange(n[i])*vox for i in range(3)]
    arr=np.empty(n,np.float32); yy,zz=np.meshgrid(xs[1],xs[2],indexing='ij')
    for i in range(0,n[0],8):
        x=xs[0][i:i+8]; sh=(len(x),*yy.shape); arr[i:i+8]=fn(np.stack([np.broadcast_to(x[:,None,None],sh),np.broadcast_to(yy,sh),np.broadcast_to(zz,sh)],-1))
    g=openvdb.FloatGrid(1.0); g.copyFromArray(arr); pts,tri,quad=g.convertToPolygons(isovalue=0.0,adaptivity=0.0)
    m=bpy.data.meshes.new(name); m.from_pydata((pts*vox+lo).tolist(),[],[tuple(map(int,f)) for f in quad]+[tuple(map(int,f)) for f in tri]); m.update()
    o=bpy.data.objects.new(name,m); S.collection.objects.link(o); s=o.modifiers.new('s','SMOOTH'); s.factor=.5; s.iterations=1
    t=o.modifiers.new('t','TRIANGULATE'); d=o.modifiers.new('d','DECIMATE'); d.ratio=min(1,tris/(len(quad)*2+len(tri)))
    e=o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); p=np.empty(len(e.vertices)*3); e.vertices.foreach_get('co',p); p=p.reshape(-1,3)
    f=np.array([list(q.vertices) for q in e.polygons if len(q.vertices)==3]); bpy.data.objects.remove(o)
    h=.003; nn=np.stack([fn(p+V(*(h*(k==j) for j in range(3))))-fn(p-V(*(h*(k==j) for j in range(3)))) for k in range(3)],-1); nn/=np.maximum(ln(nn),1e-9)[:,None]
    c=np.cross(p[f[:,1]]-p[f[:,0]],p[f[:,2]]-p[f[:,0]])
    if (c*nn[f[:,0]]).sum()<0: f=f[:,::-1]
    pid=np.repeat(np.arange(len(f)),3); idx=f.ravel(); P=p[idx]; w=np.zeros((len(idx),2)) if uv is None else uv(P,p[f].mean(1)[pid])
    if uv is not None and len(w[0])==3:   # третье число: период развёртки, чтобы треугольник не рвался на стыке
        per=w[:,2]; mx=np.full(len(f),-1e9); np.maximum.at(mx,pid,w[:,0]); w=np.c_[w[:,0]+np.where(mx[pid]-w[:,0]>per/2,per,0),w[:,1]]
    key,first,inv=np.unique(np.c_[idx,np.round(w*2048).astype(np.int64)],axis=0,return_index=True,return_inverse=True); q=P[first]; N=nn[idx][first]; w=w[first]; f=inv.reshape(-1,3).astype(np.uint16); assert len(q)<65536
    turn=lambda a: np.stack([a[:,0],a[:,2],-a[:,1]],-1)
    g=turn(q-V(*at)); a0=g.min(0); sz=np.maximum(g.max(0)-a0,1e-6); u0=w.min(0); us=np.maximum(w.max(0)-u0,1e-6)
    blobs=[np.round((g-a0)/sz*65535).astype('<u2').tobytes(),np.round(turn(N)*127).astype('i1').tobytes(),np.round((w-u0)/us*65535).astype('<u2').tobytes(),f.astype('<u2').tobytes()]
    info=dict(name=name,n=len(q),t=len(f),lo=[round(float(x),5) for x in a0],size=[round(float(x),5) for x in sz],uv=[round(float(x),5) for x in(*u0,*us)])
    if color is not None: info['color']=1; blobs.append(np.round(np.clip(color(q),0,1)*255).astype('u1').tobytes())
    if skin is not None: info['skin']=1; W=skin(q); W/=W.sum(1)[:,None]; blobs.append(np.round(W*255).astype('u1').tobytes())   # пять весов на точку
    PARTS.append((info,b''.join(b+b'\0'*(-len(b)%4) for b in blobs))); print('часть',name,len(q),len(f))
def lin(h): c=[int(h[i:i+2],16)/255 for i in (1,3,5)]; return np.array([x/12.92 if x<.04045 else ((x+.055)/1.055)**2.4 for x in c])
def around(p,c=(0,0)): return np.arctan2(p[:,0]-c[0],p[:,1]-c[1])/(2*math.pi)+.5
def wrap(turns,down=1,c=(0,0)): return lambda p,g: np.c_[around(p,c)*turns,p[:,2]*down,np.full(len(p),turns)]
def save():
    book=json.dumps([i for i,_ in PARTS],separators=(',',':')).encode(); book+=b' '*(-len(book)%4)
    open(OUT,'wb').write(struct.pack('<I',len(book))+book+b''.join(b for _,b in PARTS)); print('ИТОГО байт',4+len(book)+sum(len(b) for _,b in PARTS),'граней',sum(i['t'] for i,_ in PARTS))
