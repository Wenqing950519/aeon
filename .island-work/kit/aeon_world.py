"""AEON • public archipelago, Blender 4.3. Run from this folder:
blender -b -t 8 -P aeon_world.py -- 2200 12
"""
import bpy as B, math, sys, random, os, json
from math import pi,cos,sin,radians as rad
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view
B.ops.wm.read_factory_settings(use_empty=True)
S=B.context.scene
opt=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
W=int(opt[0]) if opt else 2200
S.render.engine='CYCLES'
S.cycles.samples=int(opt[1]) if len(opt)>1 else 12
S.cycles.max_bounces=3
S.cycles.use_denoising=False
S.render.resolution_percentage=100
S.render.resolution_x=W
S.render.resolution_y=round(W*9/16)
S.view_settings.view_transform='AgX'
S.view_settings.look='AgX - Medium High Contrast'
S.world=B.data.worlds.new('Daylight')
S.world.use_nodes=True
bg=S.world.node_tree.nodes['Background']
bg.inputs[0].default_value=(.72,.83,1,1)
bg.inputs[1].default_value=1.1
B.ops.object.light_add(type='SUN',rotation=(rad(28),rad(-32),rad(-14)))
sun=B.context.object.data
sun.energy=3.15
sun.angle=.15
sun.color=(1,.906,.77)
B.ops.object.camera_add()
cam=B.context.object; S.camera=cam
cam.location=(0,-36,1+36*math.tan(rad(34)))
cam.rotation_euler=(rad(56),0,0)
cam.data.type='ORTHO';cam.data.ortho_scale=28
random.seed(912)
R=random.uniform;pick=random.choice; V=Vector
white='fff8e9';milk='fffcf5';blue='3149da';navy='203560';sky='74a6ed';black='162742';glass='35678c';orange='ff7135';yellow='ffc350';wood='b97045';sand='ffdb9a';gray='acbbc4';teal='0a8586'
mat={}
def material(c):
 if c not in mat:
  m=B.data.materials.new(c);m.use_nodes=True
  rgba=[(int(c[k:k+2],16)/255)**2.2 for k in (0,2,4)]+[1]
  m.diffuse_color=rgba
  bs=m.node_tree.nodes['Principled BSDF']
  bs.inputs['Base Color'].default_value=rgba
  bs.inputs['Roughness'].default_value=.74
  bs.inputs['Specular IOR Level'].default_value=.13
  mat[c]=m
 return mat[c]
def layer(n):
 global group
 group=B.data.collections.new(n)
 S.collection.children.link(group)
layer('Ocean')
cache={}
def mesh(verts,faces,c,loc=(0,0,0),key=None,rot=None,bevel=0):
 if key and key in cache:m=cache[key]
 else:
  m=B.data.meshes.new('Geometry');m.from_pydata(verts,[],faces);m.materials.append(material(c))
  if key:cache[key]=m
 o=B.data.objects.new(group.name,m);group.objects.link(o);o.location=loc
 if rot:o.rotation_euler=rot
 if bevel:
  b=o.modifiers.new('Soft edges','BEVEL');b.width=bevel;b.segments=2
 return o
def rings(x,y,z,steps,c,n=32,rot=None,b=0):
 vs=[];fs=[]
 for i,(r,h) in enumerate(steps):
  for j in range(n):
   t=j*2*pi/n;vs.append((r*cos(t),r*sin(t),h))
   if i:
    a=i*n+j;d=i*n+(j+1)%n;fs.append((a-n,d-n,d,a))
 fs.extend([tuple(reversed(range(n))),tuple(range(len(vs)-n,len(vs)))])
 return mesh(vs,fs,c,(x,y,z),(tuple(steps),n,c),rot,b)
def cyl(x,y,z,r,h,c,n=32,b=0):
 return rings(x,y,z,[(r,0),(r,h)],c,n,b=b)
def box(x,y,z,l,w,h,c,a=0,b=0,rx=0):
 return mesh([(i*l/2,j*w/2,k*h/2) for k in (-1,1) for i,j in ((-1,-1),(1,-1),(1,1),(-1,1))],[(3,2,1,0),(4,5,6,7),(0,1,5,4),(1,2,6,5),(2,3,7,6),(3,0,4,7)],c,(x,y,z),('block',c,l,w,h),(rx,0,a),b)
def stick(a,b,r,c,n=10):
 v=V(b)-V(a)
 return rings(*a,[(r,0),(r,v.length)],c,n,v.to_track_quat('Z','Y').to_euler())
def ball(x,y,z,r,c,sz=1,n=10):
 o=rings(x,y,z,[(max(.005,cos(pi*i/8)*r),sin(pi*i/8)*r) for i in range(-4,5)],c,n)
 o.scale.z=sz
 return o
def arc(x,y,z,r,a,t,c,width,count=30,sy=1):
 vs=[]
 for i in range(count+1):
  th=a+(t-a)*i/count
  for k in (r,r+width):vs.append((x+k*cos(th),y+k*sin(th)*sy,z))
 mesh(vs,[(i,i+1,i+3,i+2) for i in range(0,count*2,2)],c)
box(0,0,-.12,200,200,.24,'54c3e1')
for i in range(270):
 x=R(-15,15);y=R(-14,15)
 box(x,y,.008,R(.04,.43),R(.012,.047),.005,pick(['a4eafa','83d7ea','b2f6ff','72cee8']))
def shore(x,y,r,h,grass='8ac765',sy=1):
 n=24; f=[R(.94,1.05) for j in range(n)]
 def pts(k,z):
  return [(x+k*r*e*cos(j*2*pi/n),y+k*r*sy*e*sin(j*2*pi/n),z) for j,e in enumerate(f)]
 for k,z,k2,z2,c in [(1.19,.017,1.18,.021,'6cdbe6'),(1.08,.024,1.07,.027,'9aede9'),(1.018,.035,1.004,.066,'ddffed'),(1.0,.062,.95,h*.42,sand),(.935,h*.4,.9,h-.08,'d49e6d'),(.903,h-.08,.88,h,grass)]:
  mesh(pts(k,z)+pts(k2,z2),[(i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n)]+[tuple(range(n,2*n))],c)
 for i in range(int(5*r)+3):
  a=R(0,2*pi);d=R(1.06,1.27)*r
  arc(x,y,.034,d,a,a+R(.08,.49),'eaffff',R(.014,.04),8,sy)
 for i in range(int(3.7*r)):
  t=R(0,pi*2);d=R(.99,1.14)*r;s=R(.055,.24)
  ball(x+d*cos(t),y+sy*d*sin(t),.055,s,pick(['90a6aa','94aab7','f3dec0','79909b']),R(.6,1.3),6)
def tree(x,y,z,s,conifer=None):
 col=pick(['118968','37ae71','57b55c','147c65','69bc53','9ed649','319e67'])
 cyl(x,y,z-.04,.068*s,.6*s,wood,7)
 if conifer if conifer!=None else R(0,1)<.64:
  for h in [.27,.57,.84]:
   r=(.55-h*.23)*s
   rings(x,y,z+h*s,[(r*.74,0),(r,.08*s),(.018,.76*s)],col,8)
 else:
  ball(x,y,z+s*.82,s*.47,col,1.23,8)
def grove(x,y,z,r,start=0,end=2*pi,n=20):
 for i in range(n):
  a=R(start,end);d=R(.76,.99)*r;p=x+d*cos(a);q=y+d*sin(a)
  if (i%3): tree(p,q,z,R(.51,1.19))
  else:ball(p,q,z+.135,R(.14,.35),pick(['68b336','409e69','abce40']),.88,8)
def flag(x,y,z,c,h=1.45):
 cyl(x,y,z,.027,h,white,8);ball(x,y,z+h,.055,yellow)
 mesh([(x,y,z+h-.035),(x+.55,y-.09,z+h-.17),(x,y,z+h-.34)],[(0,1,2)],c)
def bridge(a,b):
 p=V(a);d=V(b)-p;length=d.length
 ang=math.atan2(d.y,d.x);per=V((-sin(ang),cos(ang),0));up=V((0,0,1))
 box(*(p+d*.5-up*.09),length,.72,.17,wood,ang,.02)
 for i in range(28):box(*(p+d*(i+.5)/28),length/28-.012,.79,.062,pick(['f5c998','ecc391','f4cca7']),ang,.007)
 for k in (-1,1):
  v=p+per*.353*k;stick(v+up*.26,v+d+up*.26,.031,white)
  for i in range(9):
   t=v+d*i/8
   cyl(t.x,t.y,-.02,.062 if i%2 else .087,t.z+.34,navy,8)
   cyl(t.x,t.y,t.z+.29,.074,.065,white,8)
layer('Causeways')
for i in (1,-1):bridge((i*2.25,.68,.64),(i*5.64,-1.72,.64))
layer('01 • Observatory')
shore(0,2.4,3.94,.625,'84c766')
cyl(0,2.4,.625,2.68,.038,'ffdfac',48)
cyl(0,2.4,.664,2.31,.11,white,48,.03)
grove(0,2.4,.61,3.26,.08,3.07,27)
for i in [-1,1]:
 for xx,yy in [(2.8,1.67),(3.04,2.025),(1.91,.07),(1.49,-.3),(1.32,-.43)]:
  tree(i*xx,yy,.62,R(.55,.93))
 flag(i*2.27,1.56,.62,orange)
for j in range(6):box(0,.35-j*.219,.64+j*-.003,1.04,.174,.03,white)
for r,z,h,c in [(1.98,.77,.15,navy),(1.92,.92,.94,white),(1.95,1.86,.1,blue),(2,1.96,.13,white),(1.61,2.09,.58,glass),(1.73,2.67,.17,milk),(1.64,2.84,.13,blue)]:
 cyl(0,2.4,z,r,h,c,56,.024)
for j in range(36):
 a=j*2*pi/36
 box(1.616*cos(a),2.4+1.616*sin(a),2.38,.09,.066,.58,white,a)
 if j%2==0:
  box(1.925*cos(a),2.4+1.925*sin(a),1.38,.09,.36,.44,glass,a,.04)
box(0,.48,1.34,.91,.19,1.04,navy,b=.095)
box(0,.355,1.295,.62,.15,.91,glass,b=.055)
box(0,.245,1.81,1.19,.62,.11,blue,b=.05)
for x in [-.36,.36]:box(x,.249,1.29,.062,.085,.86,white)
# Split observatory dome, meridian ribs and a protruding telescope.
A=rad(31)
def local(x,y,z):return(x*cos(A)-y*sin(A),2.4+x*sin(A)+y*cos(A),z)
for k in (-1,1):
 for start,end,c in [(0,.23,black),(.23,.31,sky),(.31,1.006,blue)]:
  vs=[];fs=[]
  for j in range(17):
   dx=start+(end-start)*j/16
   rr=1.567*math.sqrt(max(0,1-dx**2))*(.935 if c==black else 1)
   for i in range(33):
    t=i*pi/32;vs.append(local(dx*1.56*k,-rr*cos(t),2.96+rr*sin(t)))
    a=j*33+i
    if j and i:fs.append((a-34,a-33,a,a-1)[::k])
  mesh(vs,fs,c)
 for j in range(20):
  t=pi*j/20;u=t+pi/20
  stick(local(k*.36,-1.52*cos(t),2.96+1.52*sin(t)),local(k*.36,-1.52*cos(u),2.96+1.52*sin(u)),.06,white)
def tube(t):return local(0,-.79*t,3.05+.61*t)
for a,b,r,c in [(.94,2.18,.28,milk),(1.64,1.74,.30,navy),(2.05,2.41,.34,navy),(2.32,2.42,.351,yellow),(2.421,2.44,.284,black),(2.44,2.45,.207,teal)]:stick(tube(a),tube(b),r,c,28)
layer('02 • Exchange')
shore(-7.4,-2.8,3.58,.625,'a8cf64')
grove(-7.4,-2.8,.615,2.99,.99,3.44,16)
grove(-7.4,-2.8,.615,2.87,4.97,5.66,7)
cyl(-7.4,-2.8,.63,2.22,.031,'f4ce93',40)
def hut(x,y,s,a,roof):
 def part(i,j,h,l,d,w,c,rx=0):
  box(x+s*(i*cos(a)-j*sin(a)),y+s*(i*sin(a)+j*cos(a)),.66+h*s,l*s,d*s,w*s,c,a,.018,rx)
 part(0,0,.578,1.57,1.38,1.156,white)
 for k in (-1,1):
  part(0,k*.392,1.309,1.814,.953,.149,roof,-k*.47)
  for j in [-.26,.26]:
   part(k*.79,j,.59,.06,.32,.5,glass)
 part(0,0,1.52,1.93,.15,.138,roof)
 part(0,-.704,.545,1.18,.1,.85,navy)
 for i in range(9):part((i-4)*.18,-.947,1.014,.18,.62,.114,roof if i%2==0 else white,.32)
 part(0,-.938,.226,1.38,.376,.45,wood)
 for i in range(6):part((i-2.5)*.20,-.923,.513,.18,.219,.141,pick([yellow,'e44332','7cb834']))
hut(-8.42,-2.18,1.13,-.28,'ef5531')
hut(-6.67,-1.83,.84,.22,yellow)
hut(-8.15,-3.91,.76,-.12,teal)
for i in range(4):
 box(-6.9+.4*i,-3.648,.675,.31,.67,.048,white)
def tower(x,y,z):
 for r,rr,h,c in [(.518,.435,.34,white),(.435,.375,.58,orange),(.375,.322,.56,white),(.322,.287,.59,orange),(.49,.49,.11,navy),(.309,.31,.41,glass),(.445,.04,.31,orange)]:
  rings(x,y,z,[(r,0),(rr,h)],c,16,b=.015)
  if c==glass:
   for i in range(8):cyl(x+.31*cos(i*pi/4),y+.31*sin(i*pi/4),z,.032,.42,white,8)
  z+=h
 cyl(x,y,z,.026,.33,navy);ball(x,y,z+.36,.069,yellow)
tower(-9.54,-3.48,.619)
flag(-7.62,-1.07,.62,blue,2.16)
layer('03 • Signal')
shore(7.4,-2.8,3.58,.625,'7bc778')
grove(7.4,-2.8,.615,2.99,-.24,2.13,19)
grove(7.4,-2.8,.615,2.93,3.7,4.4,6)
cyl(7.4,-2.8,.627,2.24,.038,'f5dfb5',40)
def antenna(x,y,s,ang):
 for r,h,z,c in [(1.02,.18,.0,navy),(.97,.68,.18,milk),(.99,.12,.86,blue),(.58,.43,.98,navy),(.32,.6,1.35,white)]:
  cyl(x,y,.66+z*s,r*s,h*s,c,28,.035)
 for j in range(12):
  a=j*pi/6;box(x+.96*s*cos(a),y+.96*s*sin(a),.66+.54*s,.064*s,.29*s,.286*s,glass,a,.028)
 def P(u,v,z):
  return V((x,y,.66+1.68*s))+V((u,v,z))*s
 D=V((ang,-.5,.77)).normalized();q=D.to_track_quat('Z','Y')
 rings(x,y,.66+1.68*s,[(r*s,z*s) for r,z in [(.19,-.12),(.55,0),(.91,.16),(1.21,.43),(1.3,.56),(1.3,.63),(1.22,.63),(.89,.29),(.56,.151),(.02,.075)]],milk,36,q.to_euler())
 for j in range(3):
  a=j*pi*2/3;stick(P(*(q@V((1.25*cos(a),1.25*sin(a),.61)))),P(*(D*1.35)),.026*s,navy)
 stick(P(*(D*1.29)),P(*(D*1.62)),.115*s,orange)
antenna(7.7,-2.23,1.07,-.69)
antenna(9.17,-3.92,.548,.62)
for i in range(2):
 for j in range(2):
  x=6.71+i*.95;y=-4.58+j*.76
  cyl(x,y,.64,.063,.44,gray)
  box(x,y,1.046,.88,.69,.062,milk,rx=.44)
  for k in range(4):
   for l in [-1,1]:box(x+(k-1.5)*.205,y+.147*l,1.086+.069*l,.187,.29,.03,'26558e',rx=.44)
for z in range(6):cyl(8.835,-1.9,.64+z*.52,.095-z*.012,.52,orange if z%2==1 else white,10)
ball(8.835,-1.9,3.81,.103,orange)
flag(6.29,-1.32,.64,blue)
layer('Marine details')
def dock(x,y):
 for j in range(11):box(x,y-.158*j,.296,.89,.146,.082,pick(['d48b52','d88e59','e5a36c']))
 for i in (-.378,.378):
  for j in [0,.787,1.58]:cyl(x+i,y-j,.015,.073,.46,wood,9)
dock(-7.5,-5.71);dock(8.13,-5.73)
def boat(x,y,s,c):
 rings(x,y,.031,[(s*.51,0),(.65*s,.223*s),(.61*s,.29*s)],milk,12).scale.y=.48
 cyl(x,y,.102,.027*s,1.44*s,wood,8)
 for i,t,col in [(-1,1,c),(1,.76,white)]:
  mesh([(x+.027*i,y,.39*s),(x+.534*i*s,y-.037,.39*s),(x+.026*i,y,.39*s+t*s),(x+.162*s*i,y-.19*s,.595*s)],[(0,1,3),(1,2,3),(2,0,3)],col)
 arc(x,y,.025,.8*s,.69,5.43,'c4fbff',.041,16,.51)
boat(-5.96,-6.81,.8,orange);boat(4.29,-5.29,.7,blue);boat(-6.24,3.43,.63,yellow);boat(9.38,2.85,.76,orange)
for x,y,r in [(-10,3.1,1.19),(5.86,4.65,1.12),(11.52,.94,.63),(-2.72,-4.97,.71),(1.4,-6.21,.42),(12.14,-5.24,.594),(-12.23,-2,.57)]:
 shore(x,y,r,.268,'9acc59')
 for j in range(3):tree(x+r*R(-.39,.39),y+r*R(-.31,.31),.267,R(.58,1.13)*r)
for x,y in [(-4.99,1.37),(4.49,.96),(3.21,-3.47),(-4.05,-4.19),(11.13,-4.89),(-8.968,-6.53)]:
 cyl(x,y,0,.098,.18,orange);cyl(x,y,.18,.072,.125,milk);cyl(x,y,.305,.056,.09,orange);arc(x,y,.021,.24,.16,5.57,'d5ffff',.018)
layer('Boardwalks & details')
for i in (-1,1):
 for j in range(5):
  t=-.99+j*.21
  x=i*2.46*cos(t);y=2.4+2.46*sin(t)
  cyl(x,y,.67,.026,.43,navy,10);ball(x,y,1.15,.076,yellow)
 for j in range(4):
  x=i*(.69+.14*j);y=-.37+.089*j
  ball(x,y,.68,.148,teal,1.06)
  ball(x,y,.816,.065,pick([milk,yellow,orange]))
for x,y in [(-7.72,-6.63),(-7.34,-6.63),(7.95,-6.33),(7.95,-6.71),(8.32,-6.71),(-6.53,-3.18),(-6.89,-3.18)]:
 z=.36 if y<-6 else .67
 box(x,y,z+.182,.345,.345,.345,pick([orange,wood,yellow]),b=.022)
 for k in [-1,1]:box(x+k*.107,y,z+.182,.023,.356,.356,sand)
for j in range(3):
 x=-7.39+j*.5
 cyl(x,-4.44,.627,.054,.41,wood,8)
 ball(x,-4.44,1.045,.075,milk)
for i in range(2):
 x=6.28-i*.34;y=-3.79+i*.36
 cyl(x,y,.63,.163,.45,white,12);cyl(x,y,1.08,.17,.084,orange,12)
# White rim along the telescope barrel, dark seams on the rotunda.
for i in [-1,1]:
 for j in [1,2,3]:
  a=-pi/2+i*(.35+.345*j)
  box(1.955*cos(a),2.4+1.955*sin(a),1.679,.118,.39,.061,blue,a)
B.context.view_layer.update()
S.render.filepath="//islands.png"
B.ops.wm.save_as_mainfile(filepath=os.path.abspath('AEON-Islands.blend'),compress=True)
B.ops.render.render(write_still=True)
