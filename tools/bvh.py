import numpy as np
from scipy.spatial.transform import Rotation as R
def load(path):
    tok=open(path).read().split(); i=0; J=[]; stack=[]; end=False
    while tok[i]!='MOTION':
        t=tok[i]
        if t in('ROOT','JOINT'): J.append({'n':tok[i+1],'p':stack[-1] if stack else -1}); cur=len(J)-1; i+=2; continue
        if t=='End': end=True; i+=2; continue
        if t=='{': stack.append(None if end else cur)
        elif t=='}': 
            if stack.pop() is None: end=False
        elif t=='OFFSET':
            if not end: J[cur]['o']=np.array(tok[i+1:i+4],float)
            i+=4; continue
        elif t=='CHANNELS':
            n=int(tok[i+1]); J[cur]['ch']=tok[i+2:i+2+n]; i+=2+n; continue
        i+=1
    nf=int(tok[i+2]); dt=float(tok[i+5]); D=np.array(tok[i+6:],float).reshape(nf,-1)
    G={};P={};c=0
    for k,j in enumerate(J):
        ch=j['ch']; v=D[:,c:c+len(ch)]; c+=len(ch)
        rot=[x for x in ch if 'rot' in x]
        q=R.from_euler(''.join(x[0] for x in rot),v[:,[ch.index(x) for x in rot]],degrees=True)
        if j['p']<0: G[k]=q; P[k]=v[:,:3]
        else: G[k]=G[j['p']]*q; P[k]=P[j['p']]+G[j['p']].apply(j['o'])
    names=[j['n'] for j in J]
    # drop frame 0 (T-pose)
    return {n:G[k][1:] for k,n in enumerate(names)},{n:P[k][1:] for k,n in enumerate(names)},{j['n']:j['o'] for j in J},dt
