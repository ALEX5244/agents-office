"""Вещи объёмного офиса: кот, кресла, кружка, лампы. Складывает их в src/renderer/things.bin.
Запуск: /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P art/things.py -- src/renderer/things.bin
Начало координат у каждой вещи на полу или на столе, лицом к -Y."""
import sys, os
sys.dont_write_bytecode=True; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from clay import *
def union(ds,k=0):
    d=ds[0]
    for e in ds[1:]: d=su(d,e,k) if k else np.minimum(d,e)
    return d
def slabby(p,c,h,r): return rbox(p,c,h,r)
def turned(p,line,c=(0,0),r=.006):
    """Точёная вещь: line это (радиус, высота) снизу вверх, получается сплошное тело."""
    q=np.hypot(p[...,0]-c[0],p[...,1]-c[1]); z=p[...,2]; zs=[v[1] for v in line]; R=np.interp(z,zs,[v[0] for v in line]); return np.maximum((q-R)*.85,np.maximum(zs[0]-z,z-zs[-1]))-r
# ---------- кот
GINGER,DARKER,CREAM,PINK=map(lin,('#f0a04b','#b9601f','#fff1dc','#f2a08e'))
def blend(c,to,k): k=np.clip(k,0,1)[:,None]; return c*(1-k)+to*k
def coat(p): return np.tile(GINGER,(len(p),1))
fluff=lambda p: .004*noise(p,55)+.003*noise(p*V(1,1,.5),95)
def catbody(p):
    d=su(ell(p,(0,.13,.20),(.205,.235,.20)),cap(p,(0,.06,.28),(0,-.09,.50),.175,.125),.10)
    for s in(-1,1):
        d=su(d,ell(p,(s*.150,.06,.155),(.095,.175,.15)),.05); d=su(d,ell(p,(s*.165,-.115,.040),(.056,.105,.044)),.03)
        d=su(d,cap(p,(s*.075,-.13,.38),(s*.075,-.190,.06),.066,.047),.05); d=su(d,ell(p,(s*.075,-.222,.040),(.054,.072,.042)),.03)
        for k in(-1,1):
            for x,y in((.075,-.292),(.165,-.217)): d=ss(d,cap(p,(s*x+k*.018,y-.01,.03),(s*x+k*.018,y+.035,.066),.005),.012)
    return np.maximum(d-fluff(p),-p[...,2])
def bodycol(p):
    c=coat(p); x,y,z=p.T; w=.5+.5*np.sin(y*44+z*26+1.6*np.sin(np.abs(x)*9)); c=blend(c,DARKER,step(.60,.86,w)*step(.14,.24,z)*step(-.10,.02,y)*.85)
    leg=.5+.5*np.sin(z*70); c=blend(c,DARKER,step(.7,.9,leg)*step(.0,.05,-.12-y)*step(.14,.18,z)*step(.36,.30,z)*step(.05,.075,np.abs(x))*.7)
    c=blend(c,CREAM,step(.075,.035,np.abs(x))*step(-.13,-.18,y)*step(.22,.30,z)); return blend(c,CREAM,step(.085,.060,z)*step(.02,-.06,y))
part('cat',catbody,(-.34,-.36,-.02),(.34,.44,.70),4600,.0075,color=bodycol,uv=lambda p,g:np.c_[around(p)*1.6,p[:,2],np.full(len(p),1.6)])
KH=V(0,-.165,.690); NECK=V(0,-.10,.53)
def skull(p):
    d=ell(p,KH,(.212,.178,.168))
    for s in(-1,1): d=su(d,ell(p,(s*.098,-.255,.632),(.095,.085,.072)),.06)
    return d
def catsurf(x,z,f): return surfer(f,x,z)
def surfer(f,x,z):
    y=-.6
    for _ in range(80): y+=float(f(V(x,y,z)))*.8
    return y
CE=[V(s*.088,surfer(skull,s*.088,.700)+.041,.700) for s in(-1,1)]; CR=.056
def catface(p):
    d=skull(p)
    for s in(-1,1):
        ear=cap(p*V(1,1.0,1),(s*.122,-.135,.800),(s*.158,-.120,.925),.076,.016); ear=np.maximum(ear,np.abs(p[...,1]+.128-(p[...,2]-.80)*.1)-.040); ear=ss(ear,cap(p,(s*.128,-.185,.805),(s*.156,-.165,.895),.046,.008),.02); d=su(d,ear,.03)
        d=ss(d,ln((p-CE[s>0])/V(1,1,1.1))-CR*.97,.02); d=su(d,ell(p,(s*.036,-.345,.628),(.050,.044,.040)),.018)
    return su(d,ell(p,(0,-.338,.600),(.036,.032,.026)),.02)-fluff(p)*.7
def facecol(p):
    c=coat(p); x,y,z=p.T; a=np.abs(x)
    c=blend(c,DARKER,step(.55,.85,.5+.5*np.cos(x*88))*step(.755,.79,z)*step(.115,.09,a)*step(.02,-.10,y)*.9)
    c=blend(c,DARKER,step(.6,.86,.5+.5*np.sin(z*85+a*20))*step(.135,.17,a)*step(.80,.76,z)*.8); c=blend(c,DARKER,step(.6,.86,.5+.5*np.sin(y*60))*step(-.12,-.06,y)*step(.62,.68,z)*step(.86,.82,z)*.8)
    c=blend(c,CREAM,step(.095,.055,np.hypot(x*.9,(z-.612)*1.15))*step(-.27,-.31,y)); c=blend(c,CREAM,step(.60,.55,z)*step(-.05,-.12,y))
    for s in(-1,1): c=blend(c,PINK,step(.034,.020,np.hypot(x-s*(.128+(z-.80)*.24),(z-.850)*.5))*step(-.133,-.150,y)*step(.80,.82,z))
    return c
part('cathead',catface,(-.30,-.42,.46),(.30,.06,.97),4600,.006,at=NECK,color=facecol,uv=lambda p,g:np.c_[around(p,(0,-.165))*1.6,p[:,2],np.full(len(p),1.6)])
def lids(p): return np.maximum(np.min([ln((p-c)/V(1,1,1.1)) for c in CE],0)-(CR+.006),p[...,1]-CE[0][1]-.02)
part('catlids',lids,(-.17,-.42,.61),(.17,-.2,.79),500,.004,at=NECK)
part('catnose',lambda p:su(ell(p,(0,-.385,.655),(.021,.012,.013)),ell(p,(0,-.386,.645),(.010,.010,.012)),.01),(-.04,-.41,.62),(.04,-.36,.68),160,.0028,at=NECK)
def onface(x,z,out=.001): return V(x,surfer(lambda p:catface(p),x,z)-out,z)
MO=[[onface(s*x,z) for x,z in((0,.640),(.002,.628),(.006,.617),(.016,.609),(.029,.607),(.041,.612),(.049,.621))] for s in(-1,1)]
part('catmouth',lambda p:union([chain(p,m,[.0036,.0038,.0042,.0044,.0044,.0040,.0028]) for m in MO]),(-.08,-.42,.58),(.08,-.32,.66),300,.0028,at=NECK)
def shut(c): R=CR+.0065; return [c+V(R*math.sin(u),-math.sqrt(max(0,R*R-(R*math.sin(u))**2-(z/1.1)**2)),z) for u in np.linspace(-.95,.95,11) for z in [-.004-.020*math.cos(u*1.45)]]
part('catnap',lambda p:union([chain(p,shut(c),np.interp(np.linspace(0,1,11),[0,.5,1],[.0026,.0052,.0026])) for c in CE]),(-.17,-.45,.63),(.17,-.20,.73),320,.0028,at=NECK)
# хвост: четыре сустава, лежит на полу дугой
TL=np.concatenate([bez(V(0,.29,.085),V(.05,.50,.062),V(.24,.50,.058),9),bez(V(.24,.50,.058),V(.43,.49,.058),V(.44,.27,.075),9)[1:],bez(V(.44,.27,.075),V(.445,.15,.09),V(.40,.07,.135),6)[1:]]); TR=np.interp(np.linspace(0,1,len(TL)),[0,.1,.6,.92,1],[.046,.050,.050,.043,.028]); JO=[0,5,10,15]
def along(p):
    d=np.stack([ln(p-t) for t in TL],-1); w=np.exp(-(d/.03)**2)+1e-9; return (w*np.arange(len(TL))).sum(-1)/w.sum(-1)
def tailskin(p):
    a=along(p); W=np.zeros((len(p),5)); up=[step(j-2,j+2,a) if j else np.ones(len(p)) for j in JO]+[np.zeros(len(p))]
    for i in range(4): W[:,1+i]=up[i]-up[i+1]
    return np.maximum(W,0)
def tailcol(p): a=along(p); c=blend(coat(p),DARKER,step(.55,.8,.5+.5*np.sin(a*2.1))*.85); return blend(c,CREAM,step(17.4,18.6,a))
part('cattail',lambda p:chain(p,TL,TR)-fluff(p)*.7,(-.1,.0,-.01),(.52,.60,.21),1500,.0075,color=tailcol,skin=tailskin,uv=lambda p,g:np.c_[along(p)*.05,p[:,2]])
print('СУСТАВЫ',[[round(float(x),4) for x in TL[j]] for j in JO],'ШЕЯ',NECK,'ГЛАЗА',CE[1])
# спит клубком
AR=[V(.165*math.cos(t),.05+.150*math.sin(t),.150) for t in np.linspace(math.radians(-150),math.radians(100),14)][::-1]; AW=np.interp(np.linspace(0,1,14),[0,.25,.6,1],[.125,.165,.150,.110])
WR_=[V(.300*math.cos(t),.05+.272*math.sin(t),.062+.0*t) for t in np.linspace(math.radians(118),math.radians(-88),18)]; WW=np.interp(np.linspace(0,1,18),[0,.1,.85,1],[.05,.052,.046,.028])
WR_=[V(-q[0],q[1],q[2]) for q in WR_]; AR=[V(-q[0],q[1],q[2]) for q in AR]
def curled(p):
    d=chain(p*V(1,1,1.08),[a*V(1,1,1.08) for a in AR],AW); d=su(d,ell(p,(0,.06,.13),(.20,.18,.13)),.08); d=su(d,ell(p,(-.17,-.02,.12),(.13,.15,.13)),.05)
    d=su(d,ell(p,(.07,-.235,.045),(.052,.085,.045)),.02); d=su(d,chain(p,WR_,WW),.012); return np.maximum(d-fluff(p),-p[...,2])
def curlcol(p):
    x,y,z=p.T; t=np.arctan2(y-.05,x); r=np.hypot(x,y-.05); c=blend(coat(p),DARKER,step(.55,.85,.5+.5*np.sin(t*13+z*9))*step(.10,.17,r)*.85); k=np.min([ln(p-q) for q in WR_[-3:]],0); c=blend(c,CREAM,step(.07,.05,k)); return blend(c,CREAM,step(.10,.07,ln((p-V(.07,-.25,.045))/V(.6,1,.6))))
part('catsleep',curled,(-.40,-.40,-.02),(.40,.42,.36),4200,.0075,color=curlcol,uv=lambda p,g:np.c_[(np.arctan2(p[:,0],p[:,1]-.05)/(2*math.pi)+.5)*1.6,p[:,2]+np.hypot(p[:,0],p[:,1]),np.full(len(p),1.6)])
# ---------- кресло: мягкое и твёрдое отдельно, чтобы красить в разное
def pillow(p,c,h,r,puff): q=p-V(*c); return rbox(p,c,h,r)-puff*np.clip(1-(q[...,0]/h[0])**2,0,1)*np.clip(1-(q[...,1]/h[1])**2,0,1)*np.clip(1-(q[...,2]/h[2])**2,0,1)
def bow(p,k): return np.stack([p[...,0],p[...,1]+k*p[...,0]**2,p[...,2]],-1)
def seatpad(p): q=p+V(0,0,1)*(.10*np.clip(-p[...,1]-.20,0,1)**1.0)[...,None]; return pillow(q,(0,-.02,.470),(.330,.320,.052),.050,.0)
def quilt(d,p,k=.006): return d+k*(np.exp(-(((p[...,2]*10)%1-.5)/.09)**2))
def back(p): q=bow(p,.45); q=q-V(0,1,0)*(.10*(q[...,2]-.95))[...,None]; return quilt(pillow(q,(0,.40,.985),(.290,.045,.290),.044,.022),p)
puv=lambda p,g:np.where((np.abs(g[:,2]-.47)<.08)[:,None],p[:,[0,1]],p[:,[0,2]])
part('chairsoft',lambda p:np.minimum(seatpad(p),back(p)),(-.42,-.44,.36),(.42,.56,1.36),3600,.009,uv=puv)
def highback(p): q=bow(p,.55); q=q-V(0,1,0)*(.10*(q[...,2]-.95))[...,None]; d=su(pillow(q,(0,.40,1.05),(.330,.055,.370),.054,.030),pillow(q,(0,.385,1.50),(.205,.060,.100),.058,.020),.05); u,v=p[...,0]*7,p[...,2]*7; b=np.exp(-((np.abs((u+v)%1-.5)-.0)/.07)**2)+np.exp(-((np.abs((u-v)%1-.5)-.0)/.07)**2); return d+.007*b*step(1.42,1.36,p[...,2])
part('bosssoft',lambda p:np.minimum(seatpad(p),highback(p)),(-.46,-.44,.36),(.46,.60,1.70),6500,.009,uv=puv)
STAR=[math.radians(90+72*i) for i in range(5)]
def frame_(p):
    d=union([turned(p,[(.036,.10),(.036,.30),(.028,.301),(.028,.42)]),turned(p,[(.062,.075),(.050,.145)]),rbox(p,(0,.0,.405),(.13,.15,.018),.015)])
    d=su(d,union([cap(p,(0,0,.115),(.30*math.cos(a),.30*math.sin(a),.078),.034,.022) for a in STAR]),.02)
    b=bez(V(0,.10,.405),V(0,.46,.40),V(0,.475,.80),9); d=np.minimum(d,chain(p*V(.6,1,1),b*V(.6,1,1),[.022]*9))
    for s in(-1,1):
        a=np.concatenate([bez(V(s*.12,.05,.405),V(s*.43,.05,.40),V(s*.425,.06,.60),8),[V(s*.425,.06,.70)]]); d=np.minimum(d,chain(p*V(1,.7,1),a*V(1,.7,1),[.017]*9))
    return d
part('chairhard',frame_,(-.50,-.36,.03),(.50,.56,.90),3600,.008)
def pads(p):
    d=union([rbox(p,(s*.425,.045,.722),(.042,.150,.020),.018) for s in(-1,1)])
    for a in STAR:
        c=V(.30*math.cos(a),.30*math.sin(a),.040); t=a+.6; ax=V(-math.sin(t),math.cos(t),0); q=p-c; h=q@ax; r=np.sqrt(np.maximum((q*q).sum(-1)-h*h,0)); w=np.hypot(np.maximum(r-.026,0),np.maximum(np.abs(np.abs(h)-.022)-.006,0))-.012; d=np.minimum(d,np.minimum(w,cap(p,c,c+V(0,0,.045),.012)))
    return d
part('chairpads',pads,(-.50,-.38,-.01),(.50,.38,.78),2200,.007)
# ---------- кружка, лампы, книга, горшок
def cup(p):
    r=np.hypot(p[...,0],p[...,1]); z=p[...,2]; o=np.maximum(r-(.108+.012*step(.02,.09,z)),np.abs(z-.12)-.112)-.007; o=ss(o,np.maximum(r-(.098+.012*step(.02,.09,z)),.032-z),.010)
    h=chain(p*V(1,.75,1),bez(V(.108,0,.185),V(.235,0,.215),V(.205,0,.115),8)*V(1,.75,1),[.0155]*8); h=np.minimum(h,chain(p*V(1,.75,1),bez(V(.205,0,.115),V(.185,0,.045),V(.108,0,.062),8)*V(1,.75,1),[.0155]*8)); return su(o,np.maximum(h,.112-r),.014)
part('mug',cup,(-.15,-.15,-.01),(.25,.15,.26),2600,.0055)
part('mugband',lambda p:np.hypot(np.hypot(p[...,0],p[...,1])-.1262,np.maximum(np.abs(p[...,2]-.115)-.030,0))-.0035,(-.15,-.15,.06),(.15,.15,.17),900,.004)
def shade(p):
    z=p[...,2]; r=np.hypot(p[...,0],p[...,1]); R=np.interp(z,[0,.27],[.245,.135])+.004*np.sin(np.arctan2(p[...,1],p[...,0])*44); return np.maximum(np.abs((r-R)*.9)-.006,np.abs(z-.135)-.135)-.003
part('shade',shade,(-.28,-.28,-.02),(.28,.28,.30),5200,.007)
part('vase',lambda p:turned(p,[(.115,.004),(.118,.02),(.070,.045),(.050,.075),(.092,.16),(.112,.25),(.098,.34),(.045,.42),(.024,.45),(.024,.52)]),(-.15,-.15,-.01),(.15,.15,.55),1800,.007)
def worklamp(p): return union([turned(p,[(.095,.004),(.095,.022),(.03,.032)]),chain(p,[V(0,0,.03),V(0,.10,.27),V(0,-.02,.47)],[.0095]*3),ln(p-V(0,.10,.27))-.019,ln(p-V(0,-.02,.47))-.017,cap(p,V(0,-.02,.47),V(0,-.07,.455),.014)])
part('worklamp',worklamp,(-.13,-.13,-.01),(.13,.16,.52),1700,.0055)
def bell(p):
    ax=V(0,-.55,-.835); q=p-V(0,-.055,.468); t=q@ax; r=np.sqrt(np.maximum((q*q).sum(-1)-t*t,0)); R=np.interp(t,[0,.03,.09,.15],[.022,.045,.088,.104]); return np.maximum(np.abs((r-R)*.75)-.005,np.abs(t-.075)-.075)-.002
part('bell',bell,(-.14,-.26,.28),(.14,.06,.50),1800,.0055)
# книга 1 x 1 x 1 корешком к -Y, растягивается в игре: обложка и страницы
part('bookcover',lambda p:np.minimum(union([rbox(p,(s*.44,0,.5),(.06,.5,.5),.03) for s in(-1,1)]),ss(rbox(p,(0,-.46,.5),(.5,.05,.5),.045),rbox(p,(0,.0,.5),(.36,.44,.6),.01),.01)),(-.55,-.56,-.05),(.55,.55,1.05),700,.018)
part('bookpages',lambda p:rbox(p,(0,.0,.5),(.39,.45,.465),.01),(-.45,-.5,0),(.45,.5,1),60,.02)
def pot(p): r=np.hypot(p[...,0],p[...,1]); z=p[...,2]; d=np.maximum((r-np.interp(z,[0,.50,.501,.60],[.25,.345,.375,.385]))*.95,np.abs(z-.30)-.295)-.006; return ss(d,np.maximum(r-.325,.52-z),.015)
part('pot',pot,(-.42,-.42,-.01),(.42,.42,.63),1500,.012)
def cactus(p):
    t=np.arctan2(p[...,1],p[...,0]); d=ell(p,(0,0,.20),(.115,.115,.20)); d=d+.010*np.cos(t*12)*np.clip(np.hypot(p[...,0],p[...,1])/.08,0,1)
    a=np.concatenate([bez(V(.09,0,.17),V(.20,0,.16),V(.20,0,.27),7)]); b=np.concatenate([bez(V(-.09,0,.21),V(-.18,0,.21),V(-.18,0,.30),7)]); return su(d,np.minimum(chain(p,a,[.036]*7),chain(p,b,[.031]*7)),.02)
part('cactus',cactus,(-.25,-.16,-.02),(.26,.16,.42),2200,.008)
save()
