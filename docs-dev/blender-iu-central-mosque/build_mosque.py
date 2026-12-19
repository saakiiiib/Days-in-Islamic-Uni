import bpy, math, os, random
from mathutils import Vector
random.seed(7)
OUT=os.path.dirname(os.path.abspath(__file__))
bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete()

def mat(name,color,rough=0.9,metal=0.0,noise_scale=0,bump=0.0,brick=False):
    m=bpy.data.materials.new(name); m.use_nodes=True
    nt=m.node_tree; bs=nt.nodes['Principled BSDF']
    bs.inputs['Base Color'].default_value=(*color,1)
    bs.inputs['Roughness'].default_value=rough
    bs.inputs['Metallic'].default_value=metal
    if noise_scale or brick:
        tc=nt.nodes.new('ShaderNodeTexCoord'); mp=nt.nodes.new('ShaderNodeMapping')
        mp.inputs['Scale'].default_value=(noise_scale or 1,)*3
        nt.links.new(tc.outputs['Object'],mp.inputs['Vector'])
        if brick:
            tx=nt.nodes.new('ShaderNodeTexBrick')
            tx.inputs['Scale'].default_value=14.0; tx.inputs['Mortar Size'].default_value=0.012
            tx.inputs['Brick Width'].default_value=0.45; tx.inputs['Row Height'].default_value=0.22
            nt.links.new(mp.outputs['Vector'],tx.inputs['Vector']); src=tx.outputs['Color']
        else:
            tx=nt.nodes.new('ShaderNodeTexNoise')
            tx.inputs['Scale'].default_value=1.0; tx.inputs['Detail'].default_value=6.0
            tx.inputs['Roughness'].default_value=0.75
            nt.links.new(mp.outputs['Vector'],tx.inputs['Vector']); src=tx.outputs['Fac']
        bp=nt.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=bump
        bp.inputs['Distance'].default_value=0.08
        nt.links.new(src,bp.inputs['Height']); nt.links.new(bp.outputs['Normal'],bs.inputs['Normal'])
    return m

PLASTER =mat('plaster_white',(0.70,0.73,0.75),0.94,noise_scale=0.55,bump=0.30)
PLASTER2=mat('plaster_wing',(0.66,0.70,0.72),0.95,noise_scale=0.7,bump=0.34)
TRIM    =mat('trim_bluegrey',(0.10,0.16,0.21),0.85)
TRIM_LT =mat('trim_light',(0.62,0.68,0.72),0.9)
GLASS   =mat('glass_dark',(0.008,0.016,0.02),0.3,metal=0.2)
DARK_IN =mat('interior_dark',(0.004,0.005,0.006),1.0)
DOME_W  =mat('dome_white_tile',(0.46,0.47,0.48),0.62,noise_scale=1.0,bump=0.45,brick=True)
DOME_DK =mat('dome_dark_greengrey',(0.025,0.04,0.035),0.5,metal=0.3,noise_scale=2.0,bump=0.3)
DOME_LT =mat('dome_light_grey',(0.42,0.44,0.45),0.7,noise_scale=2.0,bump=0.35)
ROOF    =mat('roof_weathered',(0.38,0.35,0.31),0.98,noise_scale=0.35,bump=0.55)
MARBLE  =mat('marble_stairs',(0.62,0.63,0.64),0.82,noise_scale=1.6,bump=0.25)
PLAZA   =mat('plaza_concrete',(0.50,0.51,0.51),0.97,noise_scale=0.45,bump=0.5,brick=True)
LAWN    =mat('lawn',(0.10,0.22,0.06),1.0,noise_scale=1.4,bump=0.7)
LEAF    =mat('leaf_dark',(0.045,0.13,0.035),1.0,noise_scale=3.5,bump=0.8)
BARK    =mat('bark',(0.23,0.16,0.11),1.0,noise_scale=3.0,bump=0.5)
STEEL   =mat('steel_rail',(0.45,0.48,0.50),0.4,metal=0.8)
DARKWALL=mat('dark_side_wall',(0.08,0.09,0.09),0.95)
GOLD    =mat('finial_brass',(0.42,0.32,0.14),0.45,metal=0.7)

def colour_variation(material,c1,c2,scale=0.5):
    nt=material.node_tree; bs=nt.nodes['Principled BSDF']
    tc=nt.nodes.new('ShaderNodeTexCoord'); mp=nt.nodes.new('ShaderNodeMapping')
    mp.inputs['Scale'].default_value=(scale,)*3
    nz=nt.nodes.new('ShaderNodeTexNoise'); nz.inputs['Detail'].default_value=7.0
    nz.inputs['Roughness'].default_value=0.8
    ramp=nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position=0.32; ramp.color_ramp.elements[0].color=(*c1,1)
    ramp.color_ramp.elements[1].position=0.72; ramp.color_ramp.elements[1].color=(*c2,1)
    nt.links.new(tc.outputs['Object'],mp.inputs['Vector'])
    nt.links.new(mp.outputs['Vector'],nz.inputs['Vector'])
    nt.links.new(nz.outputs['Fac'],ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'],bs.inputs['Base Color'])
colour_variation(PLASTER,(0.34,0.38,0.41),(0.50,0.53,0.54),0.45)
colour_variation(PLASTER2,(0.31,0.36,0.39),(0.47,0.50,0.51),0.55)
colour_variation(ROOF,(0.09,0.08,0.065),(0.19,0.17,0.14),0.30)
colour_variation(MARBLE,(0.25,0.26,0.27),(0.40,0.41,0.42),1.1)
colour_variation(PLAZA,(0.17,0.18,0.18),(0.29,0.29,0.28),0.35)
colour_variation(LAWN,(0.010,0.040,0.008),(0.034,0.090,0.018),0.22)
colour_variation(LEAF,(0.004,0.018,0.004),(0.016,0.052,0.012),1.6)
DIRT=mat('dirt_edge',(0.32,0.25,0.16),1.0,noise_scale=1.8,bump=0.6)
colour_variation(DIRT,(0.10,0.07,0.04),(0.22,0.16,0.09),0.8)
render_only=[]
def tag(o): render_only.append(o); return o
def bevel(o,w=0.02):
    if o.type=='MESH' and w>0:
        md=o.modifiers.new('bev','BEVEL'); md.width=w; md.segments=2
    return o
def box(name,loc,dims,material,rot=(0,0,0),bev=0.02):
    bpy.ops.mesh.primitive_cube_add(location=loc,rotation=rot); o=bpy.context.object; o.name=name
    o.dimensions=dims; bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    if material: o.data.materials.append(material)
    return bevel(o,bev)
def cyl(name,loc,r,depth,material,verts=28,rot=(0,0,0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts,radius=r,depth=depth,location=loc,rotation=rot)
    o=bpy.context.object; o.name=name
    if material: o.data.materials.append(material)
    bpy.ops.object.shade_smooth(); return o
def tube(name,p1,p2,r,material,verts=8):
    p1,p2=Vector(p1),Vector(p2); d=p2-p1
    bpy.ops.mesh.primitive_cylinder_add(vertices=verts,radius=r,depth=d.length,location=(p1+p2)/2)
    o=bpy.context.object; o.name=name; o.rotation_mode='QUATERNION'
    o.rotation_quaternion=Vector((0,0,1)).rotation_difference(d.normalized())
    if material: o.data.materials.append(material)
    bpy.ops.object.shade_smooth(); return o

def arch_points(w,h,spring=0.68,n=10):
    hs=h*spring; hw=w/2; pts=[(-hw,0),(-hw,hs)]
    for i in range(1,n+1):
        t=i/n; pts.append((-hw*(1-t)**1.35, hs+(h-hs)*(1-(1-t)**2.1)))
    for i in range(1,n+1):
        t=i/n; pts.append((hw*(t**1.35), h-(h-hs)*(t**2.1)))
    pts.append((hw,0)); return pts
def arch(name,loc,w,h,material,rot_z=0.0,depth=0.06,spring=0.68):
    pts=arch_points(w,h,spring)
    verts=[(x,0,z) for x,z in pts]+[(x,depth,z) for x,z in pts]
    n=len(pts); faces=[tuple(range(n-1,-1,-1)),tuple(range(n,2*n))]
    for i in range(n):
        j=(i+1)%n; faces.append((i,j,n+j,n+i))
    me=bpy.data.meshes.new(name); me.from_pydata(verts,[],faces); me.update()
    o=bpy.data.objects.new(name,me); bpy.context.collection.objects.link(o)
    o.location=loc; o.rotation_euler=(0,0,rot_z)
    if material: me.materials.append(material)
    return o
def arch_bay(name,loc,w,h,rot_z=0.0,bands=0):
    dx,dy=math.sin(rot_z),-math.cos(rot_z)
    def off(d): return (loc[0]+dx*d,loc[1]+dy*d,loc[2]-0.09)
    arch(name+'_frame',off(0.03),w+0.34,h+0.30,TRIM,rot_z,depth=0.05)
    arch(name+'_glass',off(0.07),w,h,GLASS,rot_z,depth=0.05)
    for i in range(bands):
        z=loc[2]+h*(i+1)/(bands+1)
        box(name+f'_band{i}',(loc[0]+dx*0.11,loc[1]+dy*0.11,z),(w*0.92,0.07,0.16),PLASTER,rot=(0,0,rot_z),bev=0.005)
    box(name+'_mull',(loc[0]+dx*0.11,loc[1]+dy*0.11,loc[2]+h*0.34),(0.09,0.07,h*0.62),TRIM_LT,rot=(0,0,rot_z),bev=0.005)

def lathe(name,loc,profile,material,segments=40):
    verts=[]; faces=[]
    for r,z in profile:
        for i in range(segments):
            a=2*math.pi*i/segments; verts.append((r*math.cos(a),r*math.sin(a),z))
    for j in range(len(profile)-1):
        for i in range(segments):
            k=(i+1)%segments
            faces.append((j*segments+i,j*segments+k,(j+1)*segments+k,(j+1)*segments+i))
    me=bpy.data.meshes.new(name); me.from_pydata(verts,[],faces); me.update()
    o=bpy.data.objects.new(name,me); bpy.context.collection.objects.link(o); o.location=loc
    if material: me.materials.append(material)
    bpy.context.view_layer.objects.active=o; o.select_set(True)
    bpy.ops.object.shade_smooth(); o.select_set(False); return o
def finial(name,loc,scale=1.0):
    x,y,z=loc
    cyl(name+'_rod',(x,y,z+0.45*scale),0.035*scale,0.9*scale,GOLD,verts=8)
    for i,(dz,r) in enumerate([(0.25,0.13),(0.62,0.10)]):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16,ring_count=12,radius=r*scale,location=(x,y,z+dz*scale))
        o=bpy.context.object; o.name=name+f'_ball{i}'; o.data.materials.append(GOLD); bpy.ops.object.shade_smooth()
    bpy.ops.mesh.primitive_cone_add(vertices=12,radius1=0.07*scale,radius2=0.0,depth=0.55*scale,location=(x,y,z+1.15*scale))
    o=bpy.context.object; o.name=name+'_spike'; o.data.materials.append(GOLD)

# ---- body ----
box('plinth',(0,2,0.55),(55,36,1.1),PLASTER2,bev=0.03)
box('main_body',(0,2,6.55),(52,32,11.9),PLASTER2,bev=0.03)
box('roof_slab',(0,2,12.65),(52.6,32.6,0.35),ROOF,bev=0.02)
box('cornice_front',(0,-14.15,12.35),(52.6,0.35,0.5),TRIM_LT,bev=0.01)
for s in (-1,1): box(f'cornice_side{s}',(s*26.15,2,12.35),(0.35,32.6,0.5),TRIM_LT,bev=0.01)

box('central_block',(0,-15,7.1),(20,2.2,13.0),PLASTER,bev=0.03)
box('central_roof',(0,-15,13.75),(20.6,2.8,0.35),ROOF,bev=0.02)
for sx in (-1,1): box(f'central_trim_v{sx}',(sx*8.6,-16.16,7.6),(0.16,0.1,10.6),TRIM,bev=0.005)
box('central_trim_top',(0,-16.16,12.85),(17.4,0.1,0.16),TRIM,bev=0.005)
box('central_trim_bot',(0,-16.16,2.45),(17.4,0.1,0.16),TRIM,bev=0.005)

arch('entrance_frame',(0,-16.14,2.2),6.1,9.0,TRIM,depth=0.08,spring=0.62)
arch('entrance_dark',(0,-16.22,2.2),5.5,8.55,DARK_IN,depth=0.08,spring=0.62)
for i in range(7): box(f'grille{i}',(-2.1+i*0.7,-16.32,4.4),(0.06,0.06,4.4),STEEL,bev=0.002)
box('grille_rail',(0,-16.32,6.55),(4.9,0.07,0.09),STEEL,bev=0.002)
box('entrance_step',(0,-16.7,2.05),(8,1.4,0.3),MARBLE,bev=0.01)

for s in (-1,1):
    cx=s*18.6
    for i,dx in enumerate((-3.1,3.1)): arch_bay(f'wing{s}_upper{i}',(cx+dx,-14.02,8.15),2.7,3.15)
    for i,dx in enumerate((-4.15,0,4.15)): arch_bay(f'wing{s}_lower{i}',(cx+dx,-14.02,1.35),2.15,6.15,bands=3)
    for dx in (-6.3,6.3): box(f'wing{s}_trim{dx}',(cx+dx,-14.08,6.4),(0.14,0.08,10.6),TRIM,bev=0.005)

for s in (-1,1):
    rot=math.radians(90) if s>0 else math.radians(-90)
    for i,y in enumerate((-8.5,-2.5,3.5,9.5,15.0)):
        arch_bay(f'side{s}_upper{i}',(s*26.02,y,8.15),2.6,3.1,rot_z=rot)
        arch_bay(f'side{s}_lower{i}',(s*26.02,y,1.35),2.1,6.1,rot_z=rot,bands=3)
for i,x in enumerate((-18,-9,0,9,18)):
    arch_bay(f'rear{i}',(x,18.02,2.2),2.4,6.4,rot_z=math.radians(180),bands=3)

def tower(name,x,y,shaft_w,shaft_top,lantern_r,dome_mat,dome_r,dome_h,front_windows=True):
    box(name+'_shaft',(x,y,shaft_top/2+0.3),(shaft_w,shaft_w,shaft_top-0.3),PLASTER,bev=0.04)
    for sx in (-1,1):
        box(name+f'_corner{sx}',(x+sx*(shaft_w/2-0.09),y-shaft_w/2-0.03,shaft_top/2+0.3),(0.15,0.08,shaft_top-0.6),TRIM,bev=0.005)
    if front_windows:
        arch_bay(name+'_win_top',(x,y-shaft_w/2-0.02,shaft_top-3.4),1.25,2.1)
        for i in range(3):
            box(name+f'_winf{i}',(x,y-shaft_w/2-0.03,shaft_top-5.3-i*2.45),(1.3,0.06,1.5),TRIM,bev=0.01)
            box(name+f'_win{i}',(x,y-shaft_w/2-0.06,shaft_top-5.3-i*2.45),(1.05,0.1,1.25),GLASS,bev=0.01)
    cyl(name+'_balcony',(x,y,shaft_top+0.18),lantern_r+0.42,0.36,TRIM_LT,verts=8)
    cyl(name+'_lantern',(x,y,shaft_top+1.45),lantern_r,2.2,PLASTER,verts=8)
    for i in range(8):
        a=math.radians(i*45+22.5)
        ox,oy=x+math.sin(a)*(lantern_r-0.02),y-math.cos(a)*(lantern_r-0.02)
        arch(name+f'_open{i}',(ox,oy,shaft_top+0.75),0.72,1.55,GLASS,rot_z=a,depth=0.05,spring=0.6)
    cyl(name+'_ring',(x,y,shaft_top+2.68),lantern_r+0.22,0.28,TRIM,verts=8)
    prof=[]
    for i in range(11):
        t=i/10; ang=t*math.pi/2
        prof.append((max(dome_r*math.cos(ang)**0.82,0.001),dome_h*(math.sin(ang)**0.92)))
    lathe(name+'_dome',(x,y,shaft_top+2.8),prof,dome_mat,segments=32)
    finial(name+'_fin',(x,y,shaft_top+2.8+dome_h-0.05),scale=0.85)

tower('tower_outer_L',-26.2,-13.2,4.3,14.6,1.85,DOME_LT,2.05,2.5)
tower('tower_outer_R', 26.2,-13.2,4.3,14.6,1.85,DOME_LT,2.05,2.5)
tower('tower_inner_L',-11.6,-15.6,3.1,13.9,1.35,DOME_DK,1.55,2.0,front_windows=False)
tower('tower_inner_R', 11.6,-15.6,3.1,13.9,1.35,DOME_DK,1.55,2.0,front_windows=False)
for s in (-1,1):
    arch_bay(f'inner{s}_panel',(s*11.6,-17.18,2.0),1.5,9.6)
    for i in range(2): box(f'inner{s}_win{i}',(s*11.6,-17.3,5.2+i*3.4),(0.62,0.08,0.85),GLASS,bev=0.01)

DX,DY=0,7.5
cyl('dome_drum',(DX,DY,14.1),9.0,3.4,PLASTER,verts=48)
cyl('dome_drum_base',(DX,DY,12.55),9.35,0.4,TRIM_LT,verts=48)
cyl('dome_drum_top',(DX,DY,15.85),9.3,0.35,TRIM,verts=48)
for i in range(20):
    a=2*math.pi*i/20
    ox,oy=DX+math.sin(a)*9.02,DY-math.cos(a)*9.02
    arch(f'drum_archf{i}',(ox-math.sin(a)*0.03,oy+math.cos(a)*0.03,13.06),1.85,2.55,TRIM,rot_z=a,depth=0.04,spring=0.6)
    arch(f'drum_arch{i}',(ox,oy,13.15),1.55,2.35,GLASS,rot_z=a,depth=0.06,spring=0.6)
prof=[]
for i in range(17):
    t=i/16; ang=t*math.pi/2
    prof.append((max(9.15*(math.cos(ang)**0.78),0.001),8.6*(math.sin(ang)**0.88)))
lathe('central_dome',(DX,DY,16.0),prof,DOME_W,segments=56)
finial('dome_fin',(DX,DY,24.55),scale=1.25)

prof=[]
for i in range(11):
    t=i/10; ang=t*math.pi/2
    prof.append((max(5.6*math.cos(ang),0.001),2.0*math.sin(ang)))
lathe('small_dome',(0,-7.5,12.8),prof,DOME_W,segments=40)
finial('small_fin',(0,-7.5,14.75),scale=0.6)

SW=27.0; STEPS=15; TOP_Z=2.2; TOP_Y=-16.6; RUN=10.5
for i in range(STEPS):
    z=TOP_Z*(i+1)/STEPS; y=TOP_Y-RUN+RUN*(i+0.5)/STEPS
    box(f'step{i}',(0,y,z/2),(SW,RUN/STEPS+0.06,z),MARBLE,bev=0.008)
    box(f'step_edge{i}',(0,y-RUN/STEPS/2,z-0.015),(SW,0.05,0.035),TRIM,bev=0.002)
for s in (-1,1): box(f'stair_cheek{s}',(s*(SW/2+0.35),TOP_Y-RUN/2,0.85),(0.7,RUN+0.6,1.7),PLASTER2,bev=0.02)
box('dark_wall_R',(SW/2+3.4,TOP_Y-RUN+1.2,1.15),(6.2,0.5,2.3),DARKWALL,bev=0.02)
for rx in (-4.6,4.6):
    tube(f'rail{rx}',(rx,TOP_Y-0.3,TOP_Z+0.95),(rx,TOP_Y-RUN+0.2,0.95),0.035,STEEL)
    for i in range(6):
        t=i/5; y=TOP_Y-0.4-t*(RUN-0.8); z=TOP_Z*(1-t)+0.45
        tube(f'railpost{rx}_{i}',(rx,y,z-0.45),(rx,y,z+0.5),0.028,STEEL)

tag(box('plaza',(0,-33,0.06),(64,16,0.12),PLAZA,bev=0))
tag(box('lawn',(0,4,-0.06),(520,420,0.1),LAWN,bev=0))
tag(box('path',(0,-46,0.03),(10,12,0.06),PLAZA,bev=0))
def tree(x,y,s=1.0):
    tag(cyl(f'trunk{x}_{y}',(x,y,1.6*s),0.16*s,3.2*s,BARK,verts=8))
    for j in range(4):
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3,radius=(2.1-j*0.32)*s,
            location=(x+random.uniform(-0.9,0.9)*s,y+random.uniform(-0.9,0.9)*s,(3.6+j*0.95)*s))
        o=bpy.context.object; o.name=f'canopy{x}_{y}_{j}'
        for v in o.data.vertices:
            n=1+random.uniform(-0.16,0.16); v.co.x*=n; v.co.y*=n; v.co.z*=random.uniform(0.82,1.05)
        o.data.materials.append(LEAF); bpy.ops.object.shade_smooth(); tag(o)
tag(box('dirt_front',(0,-41.6,0.045),(64,1.6,0.09),DIRT,bev=0))
tag(box('dirt_left',(-32.6,-33,0.045),(1.4,16,0.09),DIRT,bev=0))
tag(box('dirt_right',(32.6,-33,0.045),(1.4,16,0.09),DIRT,bev=0))
for i in range(26):  # worn lawn patches / dirt spots, clear of plaza
    px=random.uniform(-70,70); py=random.uniform(-24,34)
    if abs(px)<34 and -42<py<-24: continue
    bpy.ops.mesh.primitive_circle_add(vertices=18,radius=random.uniform(1.2,3.6),fill_type='NGON',location=(px,py,0.04))
    o=bpy.context.object; o.name=f'patch{i}'; o.scale.y=random.uniform(0.5,0.85)
    o.data.materials.append(DIRT if i%3==0 else LAWN); tag(o)
for i in range(30):  # distant hazy tree line for depth
    px=-95+i*6.5+random.uniform(-2,2); py=random.choice([58,66,74])+random.uniform(-3,3)
    tree(px,py,random.uniform(1.5,2.1))
for x,y,s in [(-38,-24,1.25),(38,-22,1.15),(-42,-4,1.4),(43,2,1.3),(-36,18,1.2),(37,20,1.35),(-30,-36,0.95),(31,-37,1.0),(-52,-16,1.5),(53,-12,1.45)]:
    tree(x,y,s)

world=bpy.data.worlds.new('World'); bpy.context.scene.world=world; world.use_nodes=True
bg=world.node_tree.nodes['Background']
sky=world.node_tree.nodes.new('ShaderNodeTexSky'); sky.sky_type='NISHITA'
sky.sun_elevation=math.radians(52); sky.sun_rotation=math.radians(140)
sky.altitude=80; sky.air_density=1.15; sky.dust_density=0.7; sky.ozone_density=1.2
world.node_tree.links.new(sky.outputs['Color'],bg.inputs['Color'])
bg.inputs['Strength'].default_value=0.14
bpy.ops.object.light_add(type='SUN',location=(60,-70,90)); sun=bpy.context.object
sun.data.energy=1.25; sun.data.angle=math.radians(3.0)
sun.rotation_euler=(math.radians(52),math.radians(-18),math.radians(105)); tag(sun)
scene=bpy.context.scene
scene.render.engine='CYCLES'; scene.cycles.samples=32; scene.cycles.device='CPU'; scene.cycles.use_denoising=True
scene.render.resolution_x=1280; scene.render.resolution_y=960
scene.view_settings.view_transform='Filmic'; scene.view_settings.look='Medium Contrast'; scene.view_settings.exposure=-0.65

def camera(name,loc,target,lens=42):
    bpy.ops.object.camera_add(location=loc); c=bpy.context.object; c.name=name; c.data.lens=lens
    d=Vector(target)-Vector(loc); c.rotation_euler=d.to_track_quat('-Z','Y').to_euler(); tag(c); return c
cams={'preview':camera('cam_preview',(64,-76,30),(0,-2,8),50),
      'front':camera('cam_front',(0,-98,8),(0,-6,9.5),50),
      'side':camera('cam_side',(90,-42,10),(4,2,9),50),
      'aerial':camera('cam_aerial',(8,-108,64),(0,0,7),50)}
for key,cam in cams.items():
    scene.camera=cam; scene.render.filepath=os.path.join(OUT,f'iu_central_mosque_{key}.png')
    bpy.ops.render.render(write_still=True); print('RENDERED',key)

bpy.ops.object.select_all(action='DESELECT')
export_objs=[o for o in bpy.context.scene.objects if o not in render_only and o.type=='MESH']
for o in export_objs: o.select_set(True)
bpy.context.view_layer.objects.active=export_objs[0]
pts=[]
for o in export_objs:
    for c in o.bound_box: pts.append(o.matrix_world @ Vector(c))
xs=[p.x for p in pts]; ys=[p.y for p in pts]; zs=[p.z for p in pts]
print(f'BBOX x {min(xs):.2f}..{max(xs):.2f} ({max(xs)-min(xs):.2f}) y {min(ys):.2f}..{max(ys):.2f} ({max(ys)-min(ys):.2f}) z {min(zs):.2f}..{max(zs):.2f} ({max(zs)-min(zs):.2f})')
tris=0; dg=bpy.context.evaluated_depsgraph_get()
for o in export_objs:
    eo=o.evaluated_get(dg); me=eo.to_mesh(); me.calc_loop_triangles(); tris+=len(me.loop_triangles); eo.to_mesh_clear()
print(f'EXPORT meshes={len(export_objs)} tris={tris}')
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT,'iu_central_mosque.blend'))
# glTF cannot carry noise colour mixes (exports white): strip to mid-tone base colours for export only
GLB_TONES={'plaster_white':(0.42,0.46,0.49),'plaster_wing':(0.39,0.43,0.45),
 'roof_weathered':(0.14,0.125,0.10),'marble_stairs':(0.33,0.34,0.35)}
for mname,tone in GLB_TONES.items():
    m=bpy.data.materials.get(mname)
    if m and m.use_nodes:
        bs=m.node_tree.nodes['Principled BSDF']
        for link in list(bs.inputs['Base Color'].links): m.node_tree.links.remove(link)
        bs.inputs['Base Color'].default_value=(*tone,1)
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT,'iu_central_mosque_game.glb'),export_format='GLB',use_selection=True,export_apply=True)
print('DONE v2')
