"""Персонажи объёмного офиса. Лепит их в Blender и складывает в src/renderer/people.bin.
Запуск: /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P art/people.py -- src/renderer/people.bin
Фигура задана формулами (расстояние до поверхности), поэтому всё цельное и без швов. Высота человека около двух метров, лицом к -Y.
В игре оси другие: (x, y, z) здесь это (x, z, -y) там."""
import sys, os
sys.dont_write_bytecode=True; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from clay import *
from clay import _w,_ph
SKIN='#f1b993'
both=((-1,'L'),(1,'R'))
# ---------- голова
HC=V(0,0,1.66); HR=V(.405,.375,.395); EY=.158; EZ=1.625; ER=.122; EC=lambda s:V(s*EY,-.258,EZ)
def head0(p):
    d=ell(p,HC,HR); 
    for s in(-1,1): d=su(d,ell(p,(s*.2,-.17,1.5),(.17,.17,.15)),.12)
    d=su(d,ell(p,(0,-.19,1.405),(.14,.13,.095)),.12)
    return d
def surf(x,z,f=head0):
    y=-.8
    for _ in range(80): y+=float(f(V(x,y,z)))*.8
    return y
smile=[(x,1.437+1.5*x*x+ .1*x) for x in np.linspace(-.125,.125,15)]
smile=[(x,1.425+1.9*x*x+.12*x) for x in np.linspace(-.12,.12,15)]
def eyeq(p,s): return (p-EC(s))/V(1,1,1.2)
def head1(p):
    d=head0(p)
    for s in(-1,1):
        q=eyeq(p,s); r=ln(q); d=ss(d,r-ER*.98,.03)
        top=q[...,2]*.93-q[...,1]*-.36+s*q[...,0]*.03   # верхнее веко
        lid=np.maximum(np.maximum(r-(ER+.013),-(r-ER*.96)),-(top-.046)); d=su(d,lid,.02)
        low=-q[...,2]*.9+q[...,1]*-.0; lid=np.maximum(np.maximum(r-(ER+.009),-(r-ER*.96)),-(low-.085)); d=su(d,lid,.025)
        e=ell(p,(s*.41,.02,1.6),(.052,.082,.105)); e=ss(e,ell(p,(s*.462,-.005,1.605),(.03,.05,.068)),.03); d=su(d,e,.03)
    d=su(d,ell(p,(0,-.405,1.535),(.05,.05,.043)),.05)
    d=su(d,cap(p,(0,.02,1.12),(0,.01,1.36),.115,.12),.06)
    return d
smile=[V(x,surf(x,z,head1),z) for x,z in smile]
def head(p):
    d=head1(p)
    for s in(-1,1): d=ss(d,ell(p,smile[0 if s<0 else -1]+V(s*.004,-.004,.004),(.012,.014,.016)),.03)
    return d
def skincol(p):
    c=np.tile(lin(SKIN),(len(p),1)); red=lin('#e9785e')
    k=np.zeros(len(p))
    for s in(-1,1): k=np.maximum(k,.55*np.exp(-(ln((p-V(s*.245,-.31,1.49))/V(1,1.4,.75))/.082)**2)); k=np.maximum(k,.4*np.exp(-(ln(p-V(s*.45,0,1.6))/.075)**2))
    k=np.maximum(k,.38*np.exp(-(ln(p-V(0,-.45,1.535))/.05)**2)); lip=np.min([ln(p-q) for q in smile],0); k2=np.exp(-(lip/.012)**2)*.85
    c=c*(1-k[:,None])+red*k[:,None]; return c*(1-k2[:,None])+lin('#8c3a2c')*k2[:,None]

NECK=V(0,0,1.22); HD=dict(at=NECK)
part('head',head,(-.5,-.52,1.12),(.5,.42,2.1),6500,.007,color=lambda p:skincol(p)/lin(SKIN),uv=wrap(1),**HD)
def tubes(name,lines,tris,vox=.004,**k):
    pts=np.concatenate([np.array(l[0]) for l in lines]); part(name,lambda p:np.min([chain(p,np.array(l),r) for l,r in lines],0),pts.min(0)-.05,pts.max(0)+.05,tris,vox,**k)
tubes('mouth',[([q+V(0,.004,0) for q in smile],[.004+.0055*math.sin(math.pi*i/14) for i in range(15)])],260,.003,**HD)
lash,brow,frame=[],[],[]
for s in(-1,1):
    L=[]
    for u in np.linspace(-1.25,1.25,40):
        for v in np.linspace(-.2,1.5,200):
            q=V(math.sin(u)*math.cos(v),-math.cos(u)*math.cos(v),math.sin(v))*(ER+.010)
            if q[2]*.93+q[1]*.36+s*q[0]*.03>.046 or v>1.45: break
        if q[2]<ER*.98: L.append(EC(s)+q*V(1,1,1.2))
    lash.append((L,[.0035+.0065*math.sin(math.pi*i/(len(L)-1))**.6 for i in range(len(L))]))
    B=[]
    for t in np.linspace(0,1,9): x=s*(.065+.185*t); z=1.825+.042*math.sin(math.pi*(t*.8+.1))-.02*t; B.append(V(x,surf(x,z)-.006,z))
    brow.append((B,[.008+.0095*math.sin(math.pi*min(1,.25+.75*t)) for t in np.linspace(0,1,9)]))
    c=lambda f:s*.172+.158*math.cos(f)
    frame+=[([V(c(f),-.425+.3*c(f)**2,1.615+.158*math.sin(f)) for f in np.linspace(0,2*math.pi,41)],[.0125]*41),([V(s*.33,-.392,1.65),V(s*.398,-.24,1.66),V(s*.395,-.06,1.67)],[.010]*3)]
tubes('lash',lash,500,**HD); tubes('brow',brow,500,**HD)
tubes('glasses',frame+[(bez(V(-.026,-.425,1.64),V(0,-.45,1.675),V(.026,-.425,1.64),6),[.011]*6)],2600,**HD)
part('blink',lambda p:np.maximum(np.minimum(ln(eyeq(p,-1)),ln(eyeq(p,1)))-(ER+.012),p[...,1]+.24),(-.32,-.42,1.44),(.32,-.2,1.81),900,.006,**HD)
part('spark',lambda p:np.min([ell(p,EC(s)+V(dx,-math.sqrt(ER**2-dx*dx-(dz/1.2)**2),dz),(r,.007,r*1.15)) for s in(-1,1) for dx,dz,r in((.034,.05,.021),(-.035,-.045,.010))],0),(-.25,-.41,1.54),(.25,-.33,1.72),260,.003,**HD)
# ---------- волосы
def sph(az,el,s=1.04): a,e=math.radians(az),math.radians(el); return HC+HR*s*V(math.sin(a)*math.cos(e),-math.cos(a)*math.cos(e),math.sin(e))
locks=[]
def lock(pts,r,s=1.06):
    q=[sph(*k[:2],k[2] if len(k)>2 else s) for k in pts]; P=bez(q[0],2*q[1]-.5*q[0]-.5*q[2],q[2],14); t=np.linspace(0,1,14); locks.append((P,r*(np.sin(np.pi*np.clip(.18+.82*t,0,1))**.75*.95+.05)))
def fringe(r=.056):
    for a0,a1,a2,e2 in((30,14,-2,36),(29,10,-12,32),(28,4,-22,30),(27,-3,-32,27),(26,-10,-42,23),(25,-18,-52,18),(24,-26,-62,11),(23,-36,-71,2),(33,36,33,33),(34,42,44,28),(35,50,54,21),(36,58,64,13),(37,66,73,3)): lock([(a0,70,1.04),(a1,54,1.10),(a2,e2,1.075)],r)
def crown(r=.066,puff=1.08):
    for a in range(0,360,24): lock([(28,86,1.03),(a+8,70,puff),(a+20,36,1.05)],r)
def sides(e=-14):
    for a in(80,87,94): 
        for s in(-1,1): lock([(s*a*.9,45),(s*a,20,1.08),(s*a*.98,e-(a==87)*4,1.065)],.046)
def nape(low=-32,r=.052,flare=1.09):
    for i,a in enumerate(range(-104,-257,-10)): lock([(a,55),(a+4,10,1.08),(a+(-5 if i%2 else 5),low-(i%3)*5,flare)],r)
def curtain(z0,front=68):
    """Длинные пряди: от макушки по голове и вниз до высоты z0."""
    for i,a in enumerate(range(front,361-front,9)):
        top=[sph(a,70,1.04),sph(a,40,1.09),sph(a,5,1.12)]; e=top[-1]; end=V(e[0]*.93,max(e[1],-.17)*.93+.02,z0-(i%3)*.03); P=np.concatenate([bez(*top,9),bez(e,V(e[0]*1.04,e[1]*1.03+.01,(e[2]+z0)/2),end,9)[1:]]); t=np.linspace(0,1,len(P)); locks.append((P,.062*(np.sin(np.pi*np.clip(.2+.8*t,0,1))**.5*.9+.1)))
LINE=[.24,.20,.10,.02,.03,-.17,-.24]
def style(name,tris,line=LINE,k=.010,puff=1.045,extra=None,hi=(.62,.66,2.36),lo=(-.62,-.6,1.0)):
    ls=[(P,r,P.min(0)-.16,P.max(0)+.16) for P,r in locks]; locks.clear()
    def fn(p):
        q=p-HC; d=ell(p,HC+V(0,.015,.01),HR*puff); a=np.abs(np.degrees(np.arctan2(q[...,0],-q[...,1]))); d=np.maximum(d,(np.interp(a,[0,45,70,85,100,118,180],line)-q[...,2])*.8)
        if extra: d=su(d,extra(p),.03)
        for P,r,a0,a1 in ls:
            near=((p>a0)&(p<a1)).all(-1)
            if near.any(): d[near]=su(d[near],chain(p[near],P,r),k)
        return d
    part(name,fn,lo,hi,tris,.0085,uv=lambda p,g:np.c_[around(p)*2.4,p[:,2]+np.hypot(p[:,0],p[:,1])*-.5,np.full(len(p),2.4)],color=lambda p:np.repeat((.62+.38*step(1.3,2.0,p[:,2]))[:,None],3,1),**HD)
fringe(); crown(); sides(); nape(); lock([(10,84,1.04),(-20,89,1.18),(-60,74,1.25)],.034); lock([(200,80,1.04),(190,88,1.17),(150,74,1.24)],.030); style('short',5200)
# Ёжик: короткие пряди торчат вверх и вперёд
for ring_,(e,m) in enumerate(((84,5),(68,9),(50,13),(33,15))):
    for i in range(m):
        a=i*360/m+ring_*17
        if e<40 and abs((a+180)%360-180)<62: continue
        lock([(a,e,1.0),(a+3,e+5,1.13),(a+9,e+15,1.25 if e>40 else 1.19)],.075)
for a in range(-56,57,14): lock([(a,60,1.03),(a+3,46,1.14),(a+8,41,1.22)],.066)
sides(-10); nape(-24,.050,1.06); style('spiky',5200)
fringe(.052); crown(.07,1.10); curtain(1.33,70); style('bob',5600,[.24,.20,.10,.02,-.02,-.2,-.26])
fringe(); crown(); curtain(.98,72); style('long',6200,[.24,.20,.10,.02,-.02,-.2,-.26],lo=(-.62,-.6,.86))
# Гладко назад, пучок сверху
for a in range(0,360,12):
    f=abs((a+180)%360-180); lock([(a,np.interp(f,[0,45,70,90,110,180],[36,30,16,2,-14,-30]),1.045),(a*1.0,52,1.085),(180,80,1.05)],.05)
BUN=V(0,.10,2.17); style('bun',5600,k=.007,extra=lambda p:np.minimum(ln((p-BUN)/V(1,1,.86))-.150-.010*np.sin(np.arctan2(p[...,0],p[...,1]-.10)*7+(p[...,2]-2.17)*22),ring(p,(0,.09,2.065),.095,.03,tilt=.1)))
CURL=[]
for n,(e,m) in enumerate(((88,1),(68,7),(50,11),(33,15),(16,16),(-1,16),(-18,15),(-33,12))):
    for a in np.arange(m)*360/m+n*13:
        if abs((a+180)%360-180)>np.interp(e,[-33,-18,-1,16,33,40],[122,106,82,66,56,0]) or e>=33: CURL.append((sph(a,e if e<33 or abs((a+180)%360-180)>60 else e+7,1.09+rng.uniform(-.015,.03)),rng.uniform(.078,.098)))
def curls(p):
    d=None
    for c,r in CURL: q=p-c; e=ln(q)-r-.012*np.sin(ln(q*V(1,1,.6)+V(.03,.02,0))*95+c[0]*30); d=e if d is None else su(d,e,.018)
    return d
style('curly',6500,extra=curls,hi=(.7,.72,2.42),lo=(-.7,-.62,1.1))
# ---------- тело: руки разведены, в игре их опускают суставы
FI=math.radians(38); SH={s:V(s*.235,.0,1.165) for s in(-1,1)}; AX={s:V(s*math.sin(FI),0,-math.cos(FI)) for s in(-1,1)}; UP,FORE=.245,.225; EL={s:SH[s]+AX[s]*UP for s in(-1,1)}; WR={s:EL[s]+AX[s]*FORE for s in(-1,1)}
def sleeve(p,s):
    d=cap(p,SH[s],WR[s],.116,.092); t=(p-SH[s])@AX[s]; return d-.007*np.exp(-((t-UP)/.09)**2)*np.sin(t*75)-.006*noise(p,16)
def torso(p):
    q=p*V(1,1.2,1); d=cap(q,(0,0,.80),(0,0,1.06),.295,.235); d=su(d,cap(q,(-.17,0,1.15),(.17,0,1.15),.105),.12)
    z=p[...,2]; pouf=.022*np.exp(-((z-.70)/.07)**2); return np.maximum((d-pouf)*.88-.006*noise(p*V(1,1,1.6),12)-.005*np.sin(z*46+3*p[...,0]+noise(p,6))*np.exp(-((z-.76)/.12)**2),.60-z)
def sweater(p): d=torso(p); d=su(d,sleeve(p,-1),.045); d=su(d,sleeve(p,1),.045); return ss(d,cap(p,(0,.0,1.2),(0,.0,1.5),.135),.02)
def arm_uv(p,s): 
    q=p-SH[s]; f=np.cross(AX[s],V(0,1,0)); return np.arctan2(q[:,1],q@f)/(2*math.pi)+.5,q@AX[s]
def body_uv(p,g):
    out=np.c_[around(p)*1.2,p[:,2]*.78,np.full(len(p),1.2)]; dT=torso(g)
    for s in(-1,1): k=sleeve(g,s)<dT+.004; a,t=arm_uv(p,s); out[k]=np.c_[a*.6,t*-.78,np.full(len(p),.6)][k]
    return out
def body_skin(p):
    W=np.zeros((len(p),5)); dT=torso(p)
    for i,s in enumerate((-1,1)):
        t=(p-SH[s])@AX[s]; a=step(-.05,.04,dT-sleeve(p,s))*step(-.06,.10,t); e=step(UP-.055,UP+.055,t); W[:,1+2*i]=a*(1-e); W[:,2+2*i]=a*e
    W[:,0]=np.maximum(0,1-W.sum(1)); return W
part('sweater',sweater,(-.68,-.42,.55),(.68,.42,1.42),5200,.0085,uv=body_uv,skin=body_skin)
part('hem',lambda p:ring(p,(0,0,.64),.262,.034,sy=.84,sz=1.55),(-.4,-.4,.5),(.4,.4,.8),900,.0075,uv=wrap(1.6))
part('collar',lambda p:su(ring(p,(0,-.004,1.235),.146,.040,sz=1.25,tilt=.12),ring(p,(0,-.004,1.29),.140,.036,sz=1.1,tilt=.12),.02),(-.3,-.3,1.1),(.3,.3,1.42),900,.0075,uv=wrap(1.4))
def hand(p,w,d,palm,s,curl):
    """w запястье, d куда смотрят пальцы, palm наружу от тыльной стороны."""
    d=d/np.linalg.norm(d); palm=palm-(palm@d)*d; palm/=np.linalg.norm(palm); side=np.cross(d,palm)*s
    q=np.stack([(p-w)@side,(p-w)@palm,(p-w)@d],-1)
    h=su(cap(q,(0,0,.0),(0,0,.05),.055,.062),ell(q,(0,0,.105),(.082,.045,.078)),.04)
    for i,(x,l) in enumerate(((-.060,.105),(-.021,.128),(.020,.124),(.059,.096))):
        a=V(x,.0,.150-.012*abs(i-1.5)); b=a+V(x*.38,.02+curl*.045,l*.55*(1-curl*.35)); c=b+V(x*.2,.012+curl*.085,l*.5*(1-curl*1.3)); h=su(h,su(cap(q,a,b,.0265,.0255),cap(q,b,c,.0245,.0215),.012),.006)
    a=V(.05,.012,.06); b=V(.108,.035,.115); c=V(.118,.05+curl*.05,.165-curl*.02); return su(h,su(cap(q,a,b,.031,.028),cap(q,b,c,.028,.024),.012),.03)
for s,n in both:   # кисть и манжета: начало в запястье, рука висит вниз
    part('hand'+n,lambda p:hand(p,V(0,0,-.03),V(0,0,-1),V(-s,0,0),-s,.38),(-.2,-.22,-.36),(.2,.2,.06),1500,.006)
    part('cuff'+n,lambda p:np.sqrt((np.hypot(p[...,0],p[...,1])-.066)**2+((p[...,2]+.012)/1.35)**2)-.030,(-.12,-.12,-.08),(.12,.12,.06),360,.006,uv=wrap(.6))
# ---------- ноги
HP={s:V(s*.125,0,.62) for s in(-1,1)}; KN={s:V(s*.142,-.02,.36) for s in(-1,1)}; AN={s:V(s*.15,.0,.16) for s in(-1,1)}
def pants(p):
    d=ell(p,(0,0,.62),(.262,.215,.13))
    for s in(-1,1):
        l=su(cap(p,HP[s],KN[s],.136,.110),cap(p,KN[s],AN[s],.110,.106),.04); z=p[...,2]
        d=su(d,l-.010*np.sin(z*70+p[...,0]*9+noise(p,7))*(np.exp(-((z-.19)/.07)**2)+.45*np.exp(-((z-.37)/.05)**2)),.035)
    return np.maximum(d,.150-p[...,2])
def legs_skin(p):
    W=np.zeros((len(p),5)); z=p[:,2]; thigh=step(.66,.52,z); k=step(.42,.30,z)
    for i,s in enumerate((-1,1)): side=step(-.03,.03,p[:,0]*s); W[:,1+2*i]=thigh*side*(1-k); W[:,2+2*i]=thigh*side*k
    W[:,0]=np.maximum(0,1-W.sum(1)); return W
def legs_uv(p,g): s=np.where(g[:,0]>0,1,-1); return np.c_[(np.arctan2(p[:,0]-s*.14,p[:,1])/(2*math.pi)+.5)*.6,p[:,2],np.full(len(p),.6)]
part('pants',pants,(-.36,-.32,.08),(.36,.32,.82),3200,.0085,uv=legs_uv,skin=legs_skin)
for s,n in both:
    KNEE=dict(at=KN[s]); c=AN[s]
    part('turnup'+n,lambda p:ring(p,(c[0],c[1],.178),.104,.021,sz=1.7),c-.18,c+.18,420,.007,uv=wrap(.6,1,c),**KNEE)
    a=s*.16; ca,sa=math.cos(a),math.sin(a)
    def loc(p): q=p-V(s*.155,0,0); return np.stack([q[...,0]*ca+q[...,1]*sa,-q[...,0]*sa+q[...,1]*ca,q[...,2]],-1)
    def foot(q,g=0): 
        x=q[...,0]; y=q[...,1]; r=.098+g+.022*np.clip((-y)/.2,0,1); cy=np.clip(y,-.17,.05); return np.sqrt(x*x+(y-cy)**2)-r
    def upper(p):
        q=loc(p); d=su(ell(q,(0,-.15,.075),(.112,.135,.088)),ell(q,(0,.02,.10),(.098,.115,.115)),.07); return np.maximum(d,.035-q[...,2])
    def sole(p):
        q=loc(p); f=foot(q); h=np.abs(q[...,2]-.030)-.026; return np.sqrt(np.maximum(f+.012,0)**2+np.maximum(h+.012,0)**2)+np.minimum(np.maximum(f+.012,h+.012),0)-.012
    def toe(p): q=loc(p); return np.maximum(np.maximum(ell(q,(0,-.158,.070),(.118,.142,.088)),q[...,1]+.215+ -.0),.035-q[...,2])
    lo,hi=(s*.155-.2,-.36,-.02),(s*.155+.2,.2,.3)
    part('shoe'+n,upper,lo,hi,700,.007,uv=wrap(.6,1,(s*.155,0)),**KNEE); part('sole'+n,lambda p:np.minimum(sole(p),toe(p)),lo,hi,1000,.007,**KNEE)
    def laces(p):
        q=loc(p); d=None
        for y,z in((-.172,.150),(-.140,.162),(-.108,.174)):
            for e in(-1,1): k=cap(q,(-.048*e,y-.012,z-.017),(.048*e,y+.012,z-.017),.0085); k=su(k,cap(q,(0,y,z-.004),(0,y,z-.004),.009),.02); d=k if d is None else np.minimum(d,k)
        return d
    part('laces'+n,laces,lo,hi,420,.0045,**KNEE)
# ---------- колпак
HB=V(0,.045,1.93); T=-.24
part('band',lambda p:ring(p,HB,.385,.074,tilt=T,sy=.95,sz=1.12)-.013*noise(p,42)-.006*noise(p,95),(-.6,-.6,1.65),(.6,.65,2.25),2000,uv=wrap(2.7),**HD)
HP_=bez(HB+V(0,.02,.02),HB+V(.04,.10,.66),HB+V(.47,.10,.30),18); hr=np.interp(np.linspace(0,1,18),[0,.2,.5,.8,1],[.385,.305,.18,.085,.045])
def hat(p):
    d=None
    for i in range(17): e=cap(p,HP_[i],HP_[i+1],hr[i],hr[i+1]); d=e if d is None else su(d,e,.03)
    n=V(0,-math.sin(T),math.cos(T)); n=V(0,--math.sin(T),math.cos(T)); 
    d=d-.011*np.sin(p[...,2]*42+p[...,0]*-26+noise(p,5))*np.clip((p[...,2]-2.1)/.2,0,1)-.004*noise(p,14)
    return np.maximum(d,-((p-HB)@V(0,-math.sin(T),math.cos(T))+.03))
part('hat',hat,(-.6,-.6,1.6),(.8,.75,2.75),2000,.010,uv=wrap(1.8),**HD)
PM=HP_[-1]+V(.05,0,-.04); part('pom',lambda p:ln(p-PM)-.092-.014*noise(p,50)-.006*noise(p,100),PM-.2,PM+.2,700,uv=wrap(.9,1,PM),**HD)
# ---------- наушники и шарф
EAR=lambda s:V(s*.452,-.005,1.605)
def arch(p): q=p-V(0,.0,1.62); r=np.hypot(q[...,0]/.98,q[...,2]); return np.maximum(np.sqrt((np.maximum(np.abs(r-.478)-.010,0))**2+(np.maximum(np.abs(q[...,1])-.026,0))**2)-.012,-q[...,2])
def disc(p,s,x,r,h,k): q=p-EAR(s)-V(s*x,0,0); a=np.hypot(q[...,1],q[...,2]*.9)-(r-k); b=np.abs(q[...,0])-(h-k); return np.hypot(np.maximum(a,0),np.maximum(b,0))+np.minimum(np.maximum(a,b),0)-k
part('phones',lambda p:np.minimum(arch(p),np.min([su(disc(p,s,.038,.112,.034,.026),disc(p,s,.070,.062,.012,.010),.01) for s in(-1,1)],0)),(-.62,-.2,1.4),(.62,.2,2.18),2600,.007,**HD)
part('pads',lambda p:np.min([disc(p,s,-.006,.106,.022,.02) for s in(-1,1)],0),(-.52,-.2,1.4),(.52,.2,1.8),900,.007,**HD)
TAIL=[V(.10,-.215,1.20),V(.125,-.30,1.10),V(.135,-.325,.96),V(.14,-.315,.80)]
def scarf(p):
    q=p-V(0,-.01,0); d=su(ring(q,(0,0,1.205),.185,.062,tilt=.16,sz=.95),ring(q,(0,-.005,1.275),.165,.055,tilt=.10,sz=.95),.02)
    e=None
    for a,b in zip(TAIL,TAIL[1:]): f=cap(p*V(.42,1,1),a*V(.42,1,1),b*V(.42,1,1),.034,.034); e=f if e is None else su(e,f,.02)
    return su(d,e,.03)-.004*noise(p,18)
part('scarf',scarf,(-.36,-.42,.70),(.36,.32,1.42),2400,.0085,uv=lambda p,g:np.where((g[:,1]<-.24)[:,None]&(g[:,2]<1.13)[:,None],np.c_[p[:,0],p[:,2],np.full(len(p),9.)],np.c_[around(p)*1.2,p[:,2],np.full(len(p),1.2)]))
part('tassels',lambda p:np.min([cap(p,TAIL[-1]+V(x,0,-.02),TAIL[-1]+V(x*1.12,.004,-.105),.013,.010) for x in np.linspace(-.066,.066,6)],0),(.0,-.38,.62),(.28,-.25,.85),500,.005)
save()
