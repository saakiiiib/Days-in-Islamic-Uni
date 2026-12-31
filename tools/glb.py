import json,struct,io,numpy as np
from PIL import Image,ImageDraw
from scipy.spatial.transform import Rotation as R
CT={5120:'i1',5121:'u1',5122:'<i2',5123:'<u2',5125:'<u4',5126:'<f4'}
NC={'SCALAR':1,'VEC2':2,'VEC3':3,'VEC4':4,'MAT4':16}
class G:
    def __init__(s,p):
        d=open(p,'rb').read(); n=struct.unpack('<I',d[12:16])[0]
        s.j=json.loads(d[20:20+n]); o=20+n; m=struct.unpack('<I',d[o:o+4])[0]; s.bin=d[o+8:o+8+m]
        s.N=s.j['nodes']; s.name={x.get('name'):i for i,x in enumerate(s.N)}
        s.par={c:i for i,x in enumerate(s.N) for c in x.get('children',[])}
        s.order=[]
        def walk(i):
            s.order.append(i); [walk(c) for c in s.N[i].get('children',[])]
        for r in s.j['scenes'][0]['nodes']: walk(r)
        s.anim={a['name']:a for a in s.j['animations']}
    def acc(s,i):
        a=s.j['accessors'][i]; v=s.j['bufferViews'][a['bufferView']]; nc=NC[a['type']]; dt=np.dtype(CT[a['componentType']])
        off=v.get('byteOffset',0)+a.get('byteOffset',0); st=v.get('byteStride',nc*dt.itemsize)
        r=np.stack([np.frombuffer(s.bin,dt,nc,off+k*st) for k in range(a['count'])]).astype(float)
        if a.get('normalized'): r/=np.iinfo(dt).max
        return r
    def local(s,clip,t):
        L=[[np.array(x.get('translation',[0,0,0]),float),np.array(x.get('rotation',[0,0,0,1]),float),np.array(x.get('scale',[1,1,1]),float)] for x in s.N]
        if clip:
            a=s.anim[clip]
            for c in a['channels']:
                sm=a['samplers'][c['sampler']]; ti=s.acc(sm['input'])[:,0]; v=s.acc(sm['output'])
                k=int(np.clip(np.searchsorted(ti,t,'right')-1,0,len(ti)-1)); k2=min(k+1,len(ti)-1)
                f=0 if k2==k else np.clip((t-ti[k])/(ti[k2]-ti[k]),0,1)
                q0,q1=v[k],v[k2]; p=c['target']['path']
                if p=='rotation' and np.dot(q0,q1)<0: q1=-q1
                val=q0*(1-f)+q1*f
                if p=='rotation': val/=np.linalg.norm(val)
                L[c['target']['node']][{'translation':0,'rotation':1,'scale':2}[p]]=val
        return L
    def world(s,L):
        W=[np.eye(4)]*len(s.N)
        for i in s.order:
            t,q,sc=L[i]; M=np.eye(4); M[:3,:3]=R.from_quat(q).as_matrix()*sc; M[:3,3]=t
            W[i]=W[s.par[i]]@M if i in s.par else M
        return W
    def meshes(s):
        if hasattr(s,'_m'): return s._m
        out=[]
        for i,n in enumerate(s.N):
            if 'mesh' not in n: continue
            for p in s.j['meshes'][n['mesh']]['primitives']:
                A=p['attributes']; pos=s.acc(A['POSITION']); idx=s.acc(p['indices'])[:,0].astype(int).reshape(-1,3)
                mat=s.j['materials'][p.get('material',0)]; pbr=mat.get('pbrMetallicRoughness',{})
                col=np.array(pbr.get('baseColorFactor',[1,1,1,1])[:3])**(1/2.2)*255
                if 'baseColorTexture' in pbr:
                    tx=s.j['textures'][pbr['baseColorTexture']['index']]; src=tx.get('source',tx.get('extensions',{}).get('EXT_texture_webp',{}).get('source'))
                    bv=s.j['bufferViews'][s.j['images'][src]['bufferView']]; o=bv.get('byteOffset',0)
                    im=np.array(Image.open(io.BytesIO(s.bin[o:o+bv['byteLength']])).convert('RGB').resize((32,32)))
                    col=col/255*im.reshape(-1,3).mean(0)
                out.append((i,pos,idx,col,s.acc(A['JOINTS_0']).astype(int) if 'JOINTS_0' in A else None,s.acc(A['WEIGHTS_0']) if 'WEIGHTS_0' in A else None,n.get('skin')))
        s._m=out; return out
    def render(s,W,az=60,size=(260,420),scale=200):
        V=[];F=[];C=[];base=0
        for i,pos,idx,col,J,Wt,sk in s.meshes():
            h=np.c_[pos,np.ones(len(pos))]
            if sk is not None:
                skin=s.j['skins'][sk]; ib=s.acc(skin['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1)
                JM=np.stack([W[n]@ib[k] for k,n in enumerate(skin['joints'])])
                v=np.einsum('nk,nkab,nb->na',Wt,JM[J],h)[:,:3]
            else: v=(h@W[i].T)[:,:3]
            V.append(v);F.append(idx+base);C+= [col]*len(idx);base+=len(v)
        V=np.vstack(V);F=np.vstack(F);C=np.array(C)
        a=np.radians(az); Rm=R.from_euler('y',a).as_matrix(); P=V@Rm.T
        x=size[0]/2+P[:,0]*scale; y=size[1]-25-P[:,1]*scale
        tri=P[F]; nr=np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0]); nr/=np.linalg.norm(nr,axis=1,keepdims=True)+1e-9
        sh=0.45+0.55*np.abs(nr@np.array([0.3,0.5,0.81]))
        im=Image.new('RGB',size,(188,200,210)); d=ImageDraw.Draw(im)
        d.line([0,size[1]-25,size[0],size[1]-25],fill=(90,90,90),width=2)
        for f in np.argsort(tri[:,:,2].mean(1)):
            d.polygon([(x[k],y[k]) for k in F[f]],fill=tuple((C[f]*sh[f]).astype(int)))
        return im
def sheet(rows,path):
    w,h=rows[0][0].size; s=Image.new('RGB',(w*len(rows[0]),h*len(rows)))
    for r,row in enumerate(rows):
        for c,im in enumerate(row): s.paste(im,(c*w,r*h))
    s.save(path)
