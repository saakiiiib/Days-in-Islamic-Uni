from retarget import *
BONES=None
def pose_vec(f):
    Gs,Ps,O,dt=take(f); h=Gs['Hips']; inv=R.from_euler('y',-heading(h)[:,None])
    return np.hstack([(inv*Gs[b]).as_matrix().reshape(len(h),9) for b in ('LeftUpLeg','LeftLeg','RightUpLeg','RightLeg','LeftArm','RightArm','LeftForeArm','RightForeArm')])
def cycle(f,lo,hi):
    V=pose_vec(f); dV=np.diff(V,axis=0); best=None
    for p in range(lo,min(hi,len(V)-2)):
        for s in range(2,len(V)-p-2):
            e=((V[s]-V[s+p])**2).sum()+4*((dV[s]-dV[s+p])**2).sum()
            if best is None or e<best[0]: best=(e,s,p)
    return best[1],best[2]
def qfix(a):
    for k in range(1,len(a)):
        if a[k]@a[k-1]<0: a[k]=-a[k]
    return a
def close(q,p):
    q=R.from_quat(q); err=(q[0]*q[p].inv()).as_rotvec()
    return (R.from_rotvec(np.outer(np.arange(p)/p,err))*q[:p]).as_quat()
def resample(a,n_out,quat,loop):
    n=len(a); x=np.linspace(0,n if loop else n-1,n_out)
    i=np.floor(x).astype(int); f=(x-i)[:,None]; j=(i+1)%n if loop else np.minimum(i+1,n-1); i=i%n if loop else i
    b=a[j].copy()
    if quat: b*=np.sign((a[i]*b).sum(1,keepdims=True)+1e-12)
    r=a[i]*(1-f)+b*f
    if quat: r/=np.linalg.norm(r,axis=1,keepdims=True); r=qfix(r)
    return r
PINV=np.linalg.inv(W0[g.par[N['Hips']]])
def to_local(p): return (PINV@np.r_[p,1])[:3]
def worlds(local,hips):
    out=[]
    for k in range(len(hips)):
        L=[[rest[i][0],local[i][k],rest[i][2]] for i in range(len(g.N))]; L[N['Hips']][0]=to_local(hips[k]); out.append(g.world(L))
    return out
FEET=['Foot_L','Foot_R','Toe_L','Toe_R']
def ground(local,hips,per_frame=False):
    W=worlds(local,hips)
    d=np.array([min(w[N[b]][1,3]-rp[N[b]][1] for b in FEET) for w in W])
    hips[:,1]-= d if per_frame else d.min()
def thobe(local,hips):
    W=worlds(local,hips); n=len(hips)
    pit=np.zeros((n,2))
    for k,w in enumerate(W):
        for c,s in enumerate('LR'):
            d=w[N['Shin_'+s]][:3,3]-w[N['Thigh_'+s]][:3,3]; pit[k,c]=np.arctan2(d[2],-d[1])
    delta=R.from_quat(local[N['Hips']])*rq[N['Hips']].inv() if g.par[N['Hips']] not in () else None
    parent=R.from_quat(np.array([q_of(w[g.par[N['Hips']]]).as_quat() for w in W]))
    hw=parent*R.from_quat(local[N['Hips']]); delta=hw*rq[N['Hips']].inv()
    for name,th in (('F',np.maximum(pit.max(1),0)*.85),('B',np.minimum(pit.min(1),0)*.85),('L',pit[:,0]*.55),('R',pit[:,1]*.55)):
        i=N['Thobe_Hem_'+name]; tw=delta*R.from_rotvec(np.outer(-th,[1,0,0]))*rq[i]
        local[i]=(hw.inv()*tw).as_quat()
def gait(f,lo,hi,arm_out,fps=30,plant=False):
    s,p=cycle(f,lo,hi); Gs,Ps,O,dt=take(f); h=Ps['Hips']
    d=h[s+p]-h[s]; yaw=np.arctan2(d[0],d[2])
    local,hips=retarget(f,np.arange(s,s+p+1),yaw,arm_out)
    local={i:close(qfix(v),p) for i,v in local.items()}
    hips=hips[:p]-np.outer(np.arange(p)/p,hips[p]-hips[0])
    W=worlds(local,hips); sep=[w[N['Foot_L']][2,3]-w[N['Foot_R']][2,3] for w in W]; r=int(np.argmax(sep))
    local={i:np.roll(v,-r,0) for i,v in local.items()}; hips=np.roll(hips,-r,0)
    dur=p*dt; n=int(round(dur*fps))+1
    local={i:resample(v,n,True,True) for i,v in local.items()}; hips=resample(hips,n,False,True)
    ground(local,hips); thobe(local,hips)
    speed=np.linalg.norm(d[[0,2]])*(TL/(np.linalg.norm(O['LeftLeg'])+np.linalg.norm(O['LeftFoot'])))/dur
    print(f,'cycle',s,p,'dur %.3f natural speed %.2f'%(dur,speed))
    return local,hips,dur
def idle():
    local,hips=retarget('16_01',np.arange(20,21),heading(take('16_01')[0]['Hips'][20:21])[0],6)
    n=74; t=np.linspace(0,2*np.pi,n)
    local={i:np.tile(v[0],(n,1)) for i,v in local.items()}; hips=np.tile(hips[0],(n,1))
    for b,amp in (('Spine',.008),('Chest',.014),('Neck',-.012)):
        i=N[b]; local[i]=(R.from_quat(local[i])*R.from_rotvec(np.outer(np.sin(t)*amp,[1,0,0]))).as_quat()
    ground(local,hips,True); thobe(local,hips)
    return local,hips,2.433
def jumps(run):
    # airborne pose: the running stride's flight phase, as action games do for a moving jump
    local,hips,dur=run; W=worlds(local,hips)
    h=[min(w[N[b]][1,3] for b in ('Foot_L','Foot_R')) for w in W]; k=int(np.argmax(h)); n=len(hips)
    I=idle()[0]
    def blend(v,i,m):
        ref=I[i][:len(v)].copy(); ref*=np.sign((v*ref).sum(1,keepdims=True)+1e-12)
        o=v*(1-m)+ref*m; return o/np.linalg.norm(o,axis=1,keepdims=True)
    fr=np.arange(k-3,k+4)%n
    jl={i:resample(qfix(v[fr].copy()),20,True,False) for i,v in local.items()}
    jl={i:blend(v,i,np.clip((np.linspace(0,1,20)-.6)/.4,0,1)[:,None]*.45) for i,v in jl.items()}
    jh=np.tile(rp[N['Hips']],(20,1)); thobe(jl,jh)
    Gs,Ps,O,dt=take('16_05'); yaw=heading(Gs['Hips'][180:181])[0]
    ll,_=retarget('16_05',np.arange(178,214),yaw,8)
    ll={i:blend(resample(qfix(v),14,True,False),i,np.linspace(.4,1,14)[:,None]) for i,v in ll.items()}
    lh=np.tile(rp[N['Hips']],(14,1)); ground(ll,lh,True); thobe(ll,lh)
    return (jl,jh,.64),(ll,lh,.3)
def write(clips,path):
    j=json.loads(json.dumps(g.j)); blob=bytearray(g.bin)
    def add(arr,typ,mm=False):
        while len(blob)%4: blob.append(0)
        a=np.asarray(arr,'<f4'); off=len(blob); blob.extend(a.tobytes())
        j['bufferViews'].append({'buffer':0,'byteOffset':off,'byteLength':a.nbytes})
        x={'bufferView':len(j['bufferViews'])-1,'componentType':5126,'count':len(a),'type':typ}
        if mm: x['min']=[float(a.min())]; x['max']=[float(a.max())]
        j['accessors'].append(x); return len(j['accessors'])-1
    bones=g.j['skins'][0]['joints']
    for name,(local,hips,dur) in clips.items():
        n=len(hips); loop=name in ('Walk','Run','Idle')
        if loop:  # repeat the first frame at the end so the loop is seamless
            local={i:np.vstack([v,v[:1]]) for i,v in local.items()}; hips=np.vstack([hips,hips[:1]]); n+=1
        t=add(np.linspace(0,dur,n),'SCALAR',True); ch=[];sm=[]
        def chan(i,path,acc):
            sm.append({'input':t,'output':acc,'interpolation':'LINEAR'}); ch.append({'sampler':len(sm)-1,'target':{'node':i,'path':path}})
        for i in bones:
            chan(i,'rotation',add(qfix(local[i].copy()),'VEC4'))
            if i==N['Hips']: chan(i,'translation',add(np.array([to_local(h) for h in hips]),'VEC3'))
        an={'name':name,'channels':ch,'samplers':sm}
        for k,a in enumerate(j['animations']):
            if a['name']==name: j['animations'][k]=an; break
        else: j['animations'].append(an)
    # drop data no longer referenced by any mesh, skin, image or animation
    used=set()
    for a in j['animations']:
        for s in a['samplers']: used|={s['input'],s['output']}
    for m in j['meshes']:
        for p in m['primitives']:
            used|=set(p['attributes'].values())|{p['indices']}
            for tg in p.get('targets',[]): used|=set(tg.values())
    used|={s['inverseBindMatrices'] for s in j['skins']}
    amap={o:k for k,o in enumerate(sorted(used))}; acc=[j['accessors'][o] for o in sorted(used)]
    bvs={a['bufferView'] for a in acc}|{i['bufferView'] for i in j['images']}
    out=bytearray(); vmap={}; views=[]
    for o in sorted(bvs):
        v=dict(j['bufferViews'][o])
        while len(out)%4: out.append(0)
        s=v.get('byteOffset',0); v['byteOffset']=len(out); out.extend(blob[s:s+v['byteLength']]); vmap[o]=len(views); views.append(v)
    for a in acc: a['bufferView']=vmap[a['bufferView']]
    for i in j['images']: i['bufferView']=vmap[i['bufferView']]
    for a in j['animations']:
        for s in a['samplers']: s['input']=amap[s['input']]; s['output']=amap[s['output']]
    for m in j['meshes']:
        for p in m['primitives']:
            p['attributes']={k:amap[v] for k,v in p['attributes'].items()}; p['indices']=amap[p['indices']]
    for s in j['skins']: s['inverseBindMatrices']=amap[s['inverseBindMatrices']]
    j['accessors']=acc; j['bufferViews']=views
    while len(out)%4: out.append(0)
    j['buffers']=[{'byteLength':len(out)}]
    js=json.dumps(j,separators=(',',':')).encode(); js+=b' '*(-len(js)%4)
    open(path,'wb').write(struct.pack('<4sII',b'glTF',2,28+len(js)+len(out))+struct.pack('<I4s',len(js),b'JSON')+js+struct.pack('<I4s',len(out),b'BIN\0')+out)
run=gait('09_01',68,100,7)
jump,land=jumps(run)
clips={'Idle':idle(),'Walk':gait('08_01',95,150,5),'Run':run,'Jump':jump,'Land':land}
write(clips,'hujur-hero.glb')
n=G('hujur-hero.glb'); rows=[]
for c,az in [('Walk',90),('Run',90),('Walk',0),('Run',20),('Jump',60),('Land',60),('Idle',25)]:
    d=clips[c][2]; rows.append([n.render(n.world(n.local(c,d*k/6 if c in('Walk','Run') else d*k/5)),az) for k in range(6)])
sheet(rows[:3],'after1.png'); sheet(rows[3:],'after2.png')
