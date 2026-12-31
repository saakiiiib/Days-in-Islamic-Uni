import json,struct,numpy as np
from scipy.spatial.transform import Rotation as R
from glb import G, sheet
from bvh import load
g=G('../hero-movement/public/assets/models/hujur-hero.glb')
N=g.name; rest=g.local(None,0); W0=g.world(rest)
def q_of(M): 
    u,_,vt=np.linalg.svd(M[:3,:3]); return R.from_matrix(u@vt)
rq={i:q_of(W0[i]) for i in range(len(g.N))}; rp={i:W0[i][:3,3] for i in range(len(g.N))}
def arc(a,b):
    a=a/np.linalg.norm(a); b=b/np.linalg.norm(b); c=np.cross(a,b); s=np.linalg.norm(c)
    return R.identity() if s<1e-8 else R.from_rotvec(c/s*np.arctan2(s,a@b))
# target bone, target child, source bone, source child (None = no rest alignment)
MAP=[('Spine',None,'LowerBack'),('Chest',None,'Spine1'),('Neck',None,'Neck1'),('Head',None,'Head')]
for s,side in (('L','Left'),('R','Right')):
    MAP+=[('UpperArm_'+s,'Forearm_'+s,side+'Arm',side+'ForeArm'),
          ('Forearm_'+s,'Hand_'+s,side+'ForeArm',side+'Hand'),
          ('Thigh_'+s,'Shin_'+s,side+'UpLeg',side+'Leg'),
          ('Shin_'+s,'Foot_'+s,side+'Leg',side+'Foot'),
          ('Foot_'+s,None,side+'Foot')]
LEG=rp[N['Thigh_L']]-rp[N['Shin_L']]; 
TL=np.linalg.norm(rp[N['Shin_L']]-rp[N['Thigh_L']])+np.linalg.norm(rp[N['Foot_L']]-rp[N['Shin_L']])
takes={}
def take(f):
    if f not in takes: takes[f]=load(f'bvh/{f}.bvh')
    return takes[f]
def heading(q):  # yaw of hips forward
    f=q.apply([0,0,1.0]); return np.arctan2(f[...,0],f[...,2])

def retarget(f,frames,yaw,arm_out=0.0,arm_gain=1.0):
    """returns dict node->(n,4) local quats and hips translation (n,3) in parent space"""
    Gs,Ps,O,dt=take(f); n=len(frames); fix=R.from_euler('y',-yaw)
    srcleg=np.linalg.norm(O['LeftLeg'])+np.linalg.norm(O['LeftFoot']); sc=TL/srcleg
    tw={}
    local={}
    tw[N['Hips']]=(fix*Gs['Hips'][frames])*rq[N['Hips']]
    for m in MAP:
        t,tc,s=m[:3]; i=N[t]; Q=fix*Gs[s][frames]
        if tc:
            A=arc(rp[N[tc]]-rp[i], O[m[3]])
            tq=Q*A*rq[i]
            if t.startswith(('UpperArm','Forearm')) and arm_out:
                tq=(fix*Gs['Spine1'][frames])*R.from_euler('z',arm_out if t.endswith('L') else -arm_out,degrees=True)*(fix*Gs['Spine1'][frames]).inv()*tq
        else: tq=Q*rq[i]
        tw[i]=tq
    # forward kinematics in target hierarchy, unmapped bones keep their rest local rotation
    W={}
    for i in g.order:
        p=g.par.get(i); pq=W[p] if p is not None else R.identity(n)
        if i in tw: W[i]=tw[i]; local[i]=(pq.inv()*tw[i]).as_quat()
        else:
            l=R.from_quat(np.tile(rest[i][1],(n,1))); W[i]=pq*l; local[i]=l.as_quat()
    # relaxed hands: wrists straight, fingers gently curled toward the palm
    for s,sg in (('L',1),('R',-1)):
        local[N['Hand_'+s]]=np.tile(R.identity().as_quat(),(n,1))
        for fg in ('Index','Middle','Ring','Pinky','Thumb'):
            for k,amt in (('01',32),('02',48)):
                i=N[f'{fg}_{k}_{s}']; a=amt*(0.5 if fg=='Thumb' else 1)
                local[i]=np.tile((R.from_quat(rest[i][1])*R.from_euler('z',sg*a*(fg!='Thumb'),degrees=True)).as_quat(),(n,1))
    srch=Ps['Hips'][frames]
    hips=np.tile(rp[N['Hips']],(n,1))
    hips[:,1]+= (srch[:,1]-srch[:,1].mean())*sc
    lat=fix.apply(srch-srch.mean(0)); hips[:,0]+= (lat[:,0]-np.linspace(lat[0,0],lat[-1,0],n))*sc*0.6
    return local,hips
